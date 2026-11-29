/**
 * A tiny MVCC engine that behaves like PostgreSQL for the classic concurrency anomalies:
 * snapshots (per statement in READ COMMITTED, per transaction in REPEATABLE READ / SERIALIZABLE),
 * row locks with blocking, EvalPlanQual re-checks in READ COMMITTED, "could not serialize access"
 * in REPEATABLE READ, SSI-style write-skew detection in SERIALIZABLE and deadlock detection.
 */
export type Iso = "rc" | "rr" | "ser";
export type Row = Record<string, number | string | boolean>;
interface Version { data: Row; by: string; commitSeq: number | null; deleted?: boolean }
export interface Tx {
  id: string; iso: Iso; status: "active" | "blocked" | "committed" | "aborted"; snapshot: number; startSeq: number;
  locks: Set<string>; reads: Set<string>; writes: Set<string>; vars: Record<string, unknown>; waitingFor: string | null; endSeq: number | null; error?: string;
}
export class Blocked extends Error { constructor(public on: string) { super("blocked"); } }
export class TxError extends Error { constructor(msg: string) { super(msg); } }

export class Db {
  rows = new Map<string, Version[]>();
  seq = 0;
  txs = new Map<string, Tx>();
  lockOwner = new Map<string, string>();

  seed(id: string, data: Row) { this.rows.set(id, [{ data, by: "seed", commitSeq: 0 }]); }

  begin(id: string, iso: Iso): Tx {
    const tx: Tx = { id, iso, status: "active", snapshot: this.seq, startSeq: this.seq, locks: new Set(), reads: new Set(), writes: new Set(), vars: {}, waitingFor: null, endSeq: null };
    this.txs.set(id, tx);
    return tx;
  }

  private snap(tx: Tx) { if (tx.iso === "rc") tx.snapshot = this.seq; return tx.snapshot; }
  private visible(v: Version, tx: Tx, snap: number) { return v.by === tx.id || (v.commitSeq != null && v.commitSeq <= snap); }
  private visibleVersion(id: string, tx: Tx, snap: number) {
    const vs = this.rows.get(id) ?? [];
    for (let i = vs.length - 1; i >= 0; i--) if (this.visible(vs[i], tx, snap)) return vs[i].deleted ? null : vs[i];
    return null;
  }
  private latestCommitted(id: string) {
    const vs = this.rows.get(id) ?? [];
    for (let i = vs.length - 1; i >= 0; i--) if (vs[i].commitSeq != null) return vs[i];
    return null;
  }

  /** Plain SELECT: never blocks, reads its snapshot. */
  select(tx: Tx, pred: (id: string, r: Row) => boolean): { id: string; row: Row }[] {
    const snap = this.snap(tx);
    const out: { id: string; row: Row }[] = [];
    this.rows.forEach((_, id) => { const v = this.visibleVersion(id, tx, snap); if (v && pred(id, v.data)) { out.push({ id, row: v.data }); tx.reads.add(id); } });
    tx.reads.add(`pred:${pred.toString().length}`); // predicate read marker (phantoms)
    return out;
  }

  private lock(tx: Tx, id: string) {
    const owner = this.lockOwner.get(id);
    if (owner && owner !== tx.id) {
      const o = this.txs.get(owner)!;
      if (o.status === "active" || o.status === "blocked") {
        // deadlock: does the owner (transitively) wait for us?
        let w: string | null = o.waitingFor; const seen = new Set<string>();
        while (w && !seen.has(w)) { if (w === tx.id) throw new TxError("ERROR: deadlock detected"); seen.add(w); w = this.txs.get(w)?.waitingFor ?? null; }
        tx.waitingFor = owner; tx.status = "blocked";
        throw new Blocked(owner);
      }
    }
    tx.waitingFor = null; if (tx.status === "blocked") tx.status = "active";
    this.lockOwner.set(id, tx.id); tx.locks.add(id);
  }

  /** SELECT … FOR UPDATE / UPDATE row lock, then return the row version to work from. */
  private lockedVersion(tx: Tx, id: string) {
    this.lock(tx, id);
    const snap = this.snap(tx);
    const mine = this.visibleVersion(id, tx, snap);
    const latest = this.latestCommitted(id);
    if (tx.iso !== "rc" && latest && latest.commitSeq! > tx.snapshot && latest.by !== tx.id) throw new TxError("ERROR: could not serialize access due to concurrent update");
    // READ COMMITTED re-reads the newest committed version after waiting (EvalPlanQual)
    const own = (this.rows.get(id) ?? []).filter((v) => v.by === tx.id).pop();
    return tx.iso === "rc" ? own ?? latest : mine;
  }

  selectForUpdate(tx: Tx, pred: (id: string, r: Row) => boolean) {
    const ids: string[] = [];
    this.rows.forEach((_, id) => { const v = this.latestCommitted(id); if (v && !v.deleted && pred(id, v.data)) ids.push(id); });
    const out: { id: string; row: Row }[] = [];
    for (const id of ids) { const v = this.lockedVersion(tx, id); if (v && pred(id, v.data)) { out.push({ id, row: v.data }); tx.reads.add(id); } }
    return out;
  }

  update(tx: Tx, id: string, fn: (r: Row) => Row | null, where?: (r: Row) => boolean): number {
    const base = this.lockedVersion(tx, id);
    if (!base || (where && !where(base.data))) return 0;
    const next = fn(base.data);
    if (!next) return 0;
    this.rows.get(id)!.push({ data: next, by: tx.id, commitSeq: null });
    tx.writes.add(id);
    return 1;
  }

  insert(tx: Tx, id: string, data: Row) {
    this.rows.set(id, [...(this.rows.get(id) ?? []), { data, by: tx.id, commitSeq: null }]);
    tx.writes.add(id); tx.writes.add("pred:*");
  }

  commit(tx: Tx) {
    if (tx.iso === "ser") {
      // SSI: two concurrent transactions each read something the other wrote → one must abort
      for (const o of this.txs.values()) {
        if (o === tx || o.status !== "committed" || (o.endSeq ?? 0) <= tx.startSeq) continue;
        const rw1 = [...tx.reads].some((r) => o.writes.has(r));
        const rw2 = [...o.reads].some((r) => tx.writes.has(r));
        if (rw1 && rw2) throw new TxError("ERROR: could not serialize access due to read/write dependencies among transactions");
      }
    }
    this.seq++;
    this.rows.forEach((vs) => vs.forEach((v) => { if (v.by === tx.id && v.commitSeq == null) v.commitSeq = this.seq; }));
    tx.status = "committed"; tx.endSeq = this.seq;
    this.release(tx);
  }

  abort(tx: Tx, why: string) {
    this.rows.forEach((vs, id) => this.rows.set(id, vs.filter((v) => !(v.by === tx.id && v.commitSeq == null))));
    tx.status = "aborted"; tx.error = why; tx.endSeq = this.seq;
    this.release(tx);
  }

  private release(tx: Tx) {
    tx.locks.forEach((id) => { if (this.lockOwner.get(id) === tx.id) this.lockOwner.delete(id); });
    this.txs.forEach((o) => { if (o.waitingFor === tx.id) { o.waitingFor = null; } });
  }

  committed(id: string) { return this.latestCommitted(id)?.data; }
}
