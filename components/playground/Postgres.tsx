"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";
import { Db, Iso, Tx, Blocked, TxError, Row } from "./pgEngine";

type Template = "lost" | "skew" | "nonrep" | "phantom" | "deadlock";
type Tech = "app" | "atomic" | "forupdate" | "optimistic" | "ordered";
interface Step { tx: string; label: string; run: (db: Db, tx: Tx, all: Record<string, Tx>) => string | void; done?: boolean; result?: string; state?: "ok" | "blocked" | "error" | "skipped" }
interface PState {
  tick: number; db: Db; steps: Step[]; txs: Record<string, Tx>; log: LogLine[]; template: Template; iso: Iso; tech: Tech;
  verdict: { ok: boolean; text: string } | null; stats: { commits: number; aborts: number; waits: number; retries: number };
  replica: { primary: number; replica: number; queue: { v: number; at: number }[]; lag: number; ryw: boolean; lastWrite: number; stale: number; reads: number };
}

const emit = (s: PState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };
const ISO_NAME: Record<Iso, string> = { rc: "READ COMMITTED", rr: "REPEATABLE READ", ser: "SERIALIZABLE" };

/* ───────── Scenario templates ───────── */
function lostUpdate(tech: Tech, id1 = "T1", id2 = "T2"): Step[] {
  const dep = (tx: string, amt: number): Step[] => {
    if (tech === "atomic") return [{ tx, label: `UPDATE acct SET balance = balance + ${amt}`, run: (db, t) => `${db.update(t, "acct", (r) => ({ ...r, balance: (r.balance as number) + amt, version: (r.version as number) + 1 }))} row` }];
    if (tech === "forupdate") return [
      { tx, label: "SELECT balance FROM acct FOR UPDATE", run: (db, t) => { const r = db.selectForUpdate(t, (id) => id === "acct")[0].row; t.vars.bal = r.balance; return `balance = ${r.balance} (row locked)`; } },
      { tx, label: `UPDATE acct SET balance = :bal + ${amt}`, run: (db, t) => { db.update(t, "acct", (r) => ({ ...r, balance: (t.vars.bal as number) + amt })); return `balance := ${(t.vars.bal as number) + amt}`; } },
    ];
    if (tech === "optimistic") return [
      { tx, label: "SELECT balance, version FROM acct", run: (db, t) => { const r = db.select(t, (id) => id === "acct")[0].row; t.vars.bal = r.balance; t.vars.ver = r.version; return `balance = ${r.balance}, version = ${r.version}`; } },
      { tx, label: `UPDATE acct SET balance = :bal + ${amt}, version = version + 1 WHERE version = :ver`, run: (db, t) => {
        let n = db.update(t, "acct", (r) => ({ ...r, balance: (t.vars.bal as number) + amt, version: (r.version as number) + 1 }), (r) => r.version === t.vars.ver);
        if (n) return "1 row updated";
        // app retry loop: re-read and try again
        const r = db.select(t, (id) => id === "acct")[0].row; t.vars.bal = r.balance; t.vars.ver = r.version;
        n = db.update(t, "acct", (x) => ({ ...x, balance: (t.vars.bal as number) + amt, version: (x.version as number) + 1 }), (x) => x.version === t.vars.ver);
        return `0 rows (version changed) → app re-read balance ${r.balance} v${r.version} and retried → ${n} row`;
      } },
    ];
    return [
      { tx, label: "SELECT balance FROM acct", run: (db, t) => { const r = db.select(t, (id) => id === "acct")[0].row; t.vars.bal = r.balance; return `balance = ${r.balance}`; } },
      { tx, label: `UPDATE acct SET balance = :bal + ${amt}  -- computed in app`, run: (db, t) => { db.update(t, "acct", (r) => ({ ...r, balance: (t.vars.bal as number) + amt })); return `balance := ${(t.vars.bal as number) + amt}`; } },
    ];
  };
  const a = dep(id1, 50), b = dep(id2, 30);
  const commit = (tx: string): Step => ({ tx, label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } });
  if (tech === "forupdate" || tech === "optimistic") return [a[0], b[0], a[1], commit(id1), b[1], commit(id2)];
  if (tech === "atomic") return [a[0], b[0], commit(id1), commit(id2)];
  return [a[0], b[0], a[1], b[1], commit(id1), commit(id2)];
}

function writeSkew(tech: Tech, id1 = "T1", id2 = "T2"): Step[] {
  const doc = (tx: string, who: string): Step[] => [
    tech === "forupdate"
      ? { tx, label: "SELECT * FROM doctors WHERE on_call FOR UPDATE", run: (db, t) => { const r = db.selectForUpdate(t, (_, x) => x.on_call === true); t.vars.n = r.length; return `${r.length} on call (rows locked)`; } }
      : { tx, label: "SELECT count(*) FROM doctors WHERE on_call", run: (db, t) => { const r = db.select(t, (_, x) => x.on_call === true); t.vars.n = r.length; return `${r.length} on call`; } },
    { tx, label: `IF count ≥ 2: UPDATE doctors SET on_call = false WHERE name = '${who}'`, run: (db, t) => ((t.vars.n as number) >= 2 ? (db.update(t, who, (r) => ({ ...r, on_call: false })), `${who} goes off call`) : `only ${t.vars.n} on call → ${who} stays`) },
    { tx, label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } },
  ];
  const a = doc(id1, "alice"), b = doc(id2, "bob");
  return tech === "forupdate" ? [a[0], b[0], a[1], a[2], b[1], b[2]] : [a[0], b[0], a[1], b[1], a[2], b[2]];
}

function nonRepeatable(): Step[] {
  return [
    { tx: "T1", label: "SELECT price FROM product", run: (db, t) => { t.vars.p1 = db.select(t, (id) => id === "product")[0].row.price; return `price = ${t.vars.p1}`; } },
    { tx: "T2", label: "UPDATE product SET price = 12", run: (db, t) => { db.update(t, "product", (r) => ({ ...r, price: 12 })); return "1 row"; } },
    { tx: "T2", label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } },
    { tx: "T1", label: "SELECT price FROM product  -- again", run: (db, t) => { t.vars.p2 = db.select(t, (id) => id === "product")[0].row.price; return `price = ${t.vars.p2}`; } },
    { tx: "T1", label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } },
  ];
}

function phantom(): Step[] {
  return [
    { tx: "T1", label: "SELECT count(*) FROM orders WHERE status = 'new'", run: (db, t) => { t.vars.c1 = db.select(t, (_, r) => r.status === "new").length; return `${t.vars.c1} rows`; } },
    { tx: "T2", label: "INSERT INTO orders VALUES (3, 'new')", run: (db, t) => { db.insert(t, "o3", { status: "new" }); return "1 row"; } },
    { tx: "T2", label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } },
    { tx: "T1", label: "SELECT count(*) FROM orders WHERE status = 'new'  -- again", run: (db, t) => { t.vars.c2 = db.select(t, (_, r) => r.status === "new").length; return `${t.vars.c2} rows`; } },
    { tx: "T1", label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } },
  ];
}

function deadlock(tech: Tech): Step[] {
  const up = (tx: string, row: string): Step => ({ tx, label: `UPDATE accounts SET v = v + 1 WHERE id = '${row}'`, run: (db, t) => `${db.update(t, row, (r) => ({ ...r, v: (r.v as number) + 1 }))} row` });
  const commit = (tx: string): Step => ({ tx, label: "COMMIT", run: (db, t) => { db.commit(t); return "committed"; } });
  if (tech === "ordered") return [up("T1", "A"), up("T2", "A"), up("T1", "B"), commit("T1"), up("T2", "B"), commit("T2")];
  return [up("T1", "A"), up("T2", "B"), up("T1", "B"), up("T2", "A"), commit("T1"), commit("T2")];
}

function seed(db: Db, t: Template) {
  if (t === "lost") db.seed("acct", { balance: 100, version: 1 });
  if (t === "skew") { db.seed("alice", { on_call: true }); db.seed("bob", { on_call: true }); }
  if (t === "nonrep") db.seed("product", { price: 10 });
  if (t === "phantom") { db.seed("o1", { status: "new" }); db.seed("o2", { status: "new" }); }
  if (t === "deadlock") { db.seed("A", { v: 0 }); db.seed("B", { v: 0 }); }
}

function build(template: Template, iso: Iso, tech: Tech): PState {
  const db = new Db(); seed(db, template);
  const steps = template === "lost" ? lostUpdate(tech) : template === "skew" ? writeSkew(tech) : template === "nonrep" ? nonRepeatable() : template === "phantom" ? phantom() : deadlock(tech);
  const txs: Record<string, Tx> = {};
  ["T1", "T2"].forEach((id) => (txs[id] = db.begin(id, iso)));
  const s: PState = {
    tick: 0, db, steps, txs, log: [], template, iso, tech, verdict: null, stats: { commits: 0, aborts: 0, waits: 0, retries: 0 },
    replica: { primary: 0, replica: 0, queue: [], lag: 4, ryw: false, lastWrite: -99, stale: 0, reads: 0 },
  };
  emit(s, `BEGIN ISOLATION LEVEL ${ISO_NAME[iso]} for T1 and T2`, "ok");
  return s;
}

function retrySteps(s: PState, failed: string) {
  const nid = `${failed}′`;
  s.txs[nid] = s.db.begin(nid, s.iso);
  let more: Step[] = [];
  if (s.template === "lost") more = lostUpdate(s.tech === "atomic" ? "atomic" : s.tech, "X", nid).filter((x) => x.tx === nid);
  if (s.template === "skew") more = writeSkew(s.tech, "X", nid).filter((x) => x.tx === nid);
  if (more.length) { s.steps.push(...more); s.stats.retries++; emit(s, `App catches the error and RETRIES the whole transaction as ${nid}`, "info"); }
}

function verdict(s: PState) {
  const d = s.db;
  if (s.template === "lost") { const b = d.committed("acct")!.balance as number; return { ok: b === 180, text: b === 180 ? `Final balance 180 = 100 + 50 + 30 ✓` : `Final balance ${b}, expected 180: LOST UPDATE ✗` }; }
  if (s.template === "skew") { const n = ["alice", "bob"].filter((x) => d.committed(x)!.on_call).length; return { ok: n >= 1, text: n >= 1 ? `${n} doctor(s) still on call ✓` : "Nobody is on call: WRITE SKEW ✗ (each transaction saw 2 and assumed it was safe)" }; }
  if (s.template === "nonrep") { const t = s.txs.T1.vars; return { ok: t.p1 === t.p2, text: t.p1 === t.p2 ? `T1 read ${t.p1} both times: repeatable ✓` : `T1 read ${t.p1} then ${t.p2}: NON-REPEATABLE READ` }; }
  if (s.template === "phantom") { const t = s.txs.T1.vars; return { ok: t.c1 === t.c2, text: t.c1 === t.c2 ? `T1 counted ${t.c1} both times: no phantom ✓` : `T1 counted ${t.c1} then ${t.c2}: PHANTOM row appeared` }; }
  const aborted = Object.values(s.txs).some((t) => t.error?.includes("deadlock"));
  return { ok: true, text: aborted ? "Deadlock detected: PostgreSQL aborted one transaction so the other could finish (the app must retry it) ✓" : "Both transactions committed: consistent lock order means no cycle ✓" };
}

function stepOnce(s: PState) {
  s.tick++;
  // replica lab ticks too
  const r = s.replica;
  r.queue = r.queue.filter((q) => { if (q.at <= s.tick) { r.replica = q.v; return false; } return true; });
  // pick the earliest pending step whose transaction can run
  const firstPending: Record<string, number> = {};
  s.steps.forEach((st, i) => { if (!st.done && firstPending[st.tx] == null) firstPending[st.tx] = i; });
  const candidates = Object.entries(firstPending).sort((a, b) => a[1] - b[1]);
  for (const [txId, i] of candidates) {
    const st = s.steps[i]; const tx = s.txs[txId];
    if (tx.status === "aborted" || tx.status === "committed") { st.done = true; st.state = "skipped"; st.result = "skipped (transaction ended)"; return; }
    if (tx.status === "blocked" && tx.waitingFor) continue;
    try {
      const res = st.run(s.db, tx, s.txs);
      st.done = true; st.state = "ok"; st.result = res || "ok";
      if (st.label === "COMMIT") s.stats.commits++;
      emit(s, `${txId}: ${st.label} → ${st.result}`, st.label === "COMMIT" ? "ok" : "info");
    } catch (e) {
      if (e instanceof Blocked) { st.state = "blocked"; st.result = `waiting for ${e.on}'s row lock…`; s.stats.waits++; emit(s, `${txId}: ${st.label} → BLOCKED, waiting for ${e.on} to commit or roll back`, "warn"); continue; }
      const msg = e instanceof TxError ? e.message : String(e);
      st.done = true; st.state = "error"; st.result = msg; s.db.abort(tx, msg); s.stats.aborts++;
      emit(s, `${txId}: ${st.label} → ${msg}. Transaction rolled back.`, "bad");
      if (!msg.includes("deadlock")) retrySteps(s, txId);
    }
    return;
  }
  if (!s.verdict && s.steps.every((x) => x.done)) { s.verdict = verdict(s); emit(s, s.verdict.text, s.verdict.ok ? "ok" : "bad"); }
}

type Preset = { template: Template; iso: Iso; tech: Tech };
const SCN: (Scenario & Preset)[] = [
  { id: "lost-rc", tag: "failure", title: "Lost update: read-modify-write in READ COMMITTED", template: "lost", iso: "rc", tech: "app", watch: "Both transactions read balance 100, then each writes its own computed value. T2's UPDATE waits for T1's lock, then overwrites it: final 130, not 180.", lesson: "Read-then-write in application code loses updates under the default isolation level." },
  { id: "lost-atomic", tag: "basics", title: "Fix 1: atomic UPDATE … SET balance = balance + x", template: "lost", iso: "rc", tech: "atomic", watch: "T2 blocks on the row lock; when T1 commits, READ COMMITTED re-reads the new row (150) and adds 30 → 180.", lesson: "Push the arithmetic into a single UPDATE so the database does the read-modify-write atomically." },
  { id: "lost-forupdate", tag: "basics", title: "Fix 2: SELECT … FOR UPDATE (pessimistic lock)", template: "lost", iso: "rc", tech: "forupdate", watch: "T2's SELECT FOR UPDATE waits until T1 commits, then reads 150 → 180.", lesson: "Lock the row you're about to change. Simple and safe, but holds locks across app logic: keep transactions short." },
  { id: "lost-occ", tag: "basics", title: "Fix 3: optimistic locking with a version column", template: "lost", iso: "rc", tech: "optimistic", watch: "T2's UPDATE … WHERE version = 1 matches 0 rows because T1 bumped the version. The app re-reads and retries → 180.", lesson: "Optimistic concurrency avoids holding locks; great when conflicts are rare (and how ORMs do it)." },
  { id: "lost-rr", tag: "failure", title: "Same race in REPEATABLE READ: serialization error", template: "lost", iso: "rr", tech: "app", watch: "T2 waits for T1, then fails with 'could not serialize access due to concurrent update'. The app retries as T2′ and gets 180.", lesson: "Higher isolation turns silent corruption into an error, so your code must retry on SQLSTATE 40001." },
  { id: "skew-rr", tag: "failure", title: "Write skew in REPEATABLE READ", template: "skew", iso: "rr", tech: "app", watch: "Both see 2 doctors on call, each takes a different one off call. Different rows, so no lock conflict: final state has nobody on call.", lesson: "Snapshot isolation doesn't prevent write skew: the invariant spans rows that neither transaction locks." },
  { id: "skew-ser", tag: "durability", title: "Write skew in SERIALIZABLE", template: "skew", iso: "ser", tech: "app", watch: "SSI notices each transaction read what the other wrote and aborts the second COMMIT. The retry sees only 1 on call, so Bob stays.", lesson: "SERIALIZABLE (SSI) catches write skew at commit time. Cost: more aborts, so you need retry logic." },
  { id: "skew-forupdate", tag: "basics", title: "Write skew fixed with FOR UPDATE", template: "skew", iso: "rc", tech: "forupdate", watch: "Locking the on-call rows makes T2 wait; it then sees only 1 doctor on call and backs off.", lesson: "Materialize the conflict: lock the rows the invariant depends on (or a parent row)." },
  { id: "nonrep-rc", tag: "gotcha", title: "Non-repeatable read in READ COMMITTED", template: "nonrep", iso: "rc", tech: "app", watch: "T1 reads 10, T2 commits 12, T1 reads again and gets 12 inside the same transaction.", lesson: "READ COMMITTED takes a fresh snapshot per statement." },
  { id: "nonrep-rr", tag: "basics", title: "Repeatable read keeps one snapshot", template: "nonrep", iso: "rr", tech: "app", watch: "Same interleaving in REPEATABLE READ: T1 sees 10 both times.", lesson: "REPEATABLE READ / SERIALIZABLE use one snapshot for the whole transaction, which is ideal for reports." },
  { id: "phantom-rc", tag: "gotcha", title: "Phantom rows in READ COMMITTED", template: "phantom", iso: "rc", tech: "app", watch: "T1 counts 2 new orders; T2 inserts one and commits; T1 counts 3.", lesson: "Range queries can change under you in READ COMMITTED." },
  { id: "phantom-rr", tag: "basics", title: "No phantoms in PostgreSQL REPEATABLE READ", template: "phantom", iso: "rr", tech: "app", watch: "Same steps, T1 counts 2 both times (Postgres' snapshot isolation is stricter than the SQL standard's RR).", lesson: "Know your database: PG's REPEATABLE READ prevents phantoms; MySQL's uses gap locks instead." },
  { id: "deadlock", tag: "failure", title: "Deadlock detection", template: "deadlock", iso: "rc", tech: "app", watch: "T1 locks A then wants B; T2 locks B then wants A. Postgres detects the cycle and aborts one transaction.", lesson: "Deadlocks are normal under contention. Detect, abort, retry, and reduce them by ordering." },
  { id: "ordered", tag: "basics", title: "Consistent lock ordering prevents deadlocks", template: "deadlock", iso: "rc", tech: "ordered", watch: "Both transactions update A before B. T2 simply waits for T1; no cycle, both commit.", lesson: "Always acquire locks in a global order (e.g. by primary key)." },
];

export function PostgresPlayground() {
  const ref = useRef<PState>(build("lost", "rc", "app"));
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [rows, setRows] = useState(1_000_000);
  const [sel, setSel] = useState(1);
  const [idx, setIdx] = useState(true);
  const s = ref.current;
  const act = (fn: (s: PState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(stepOnce));
  const rebuild = (t: Template, i: Iso, tech: Tech) => { const keep = ref.current.replica; const n = build(t, i, tech); n.replica = keep; ref.current = n; setActive(null); force(); };
  const load = (id: string) => { const p = SCN.find((x) => x.id === id)!; ref.current = build(p.template, p.iso, p.tech); setActive(id); setRunning(true); force(); };

  const metrics: Metric[] = [
    { label: "isolation", value: ISO_NAME[s.iso] },
    { label: "commits", value: s.stats.commits, tone: "ok" },
    { label: "aborts", value: s.stats.aborts, tone: s.stats.aborts ? "accent" : undefined },
    { label: "lock waits", value: s.stats.waits },
    { label: "app retries", value: s.stats.retries },
    { label: "result", value: s.verdict ? (s.verdict.ok ? "✓ correct" : "✗ anomaly") : "running…", tone: s.verdict ? (s.verdict.ok ? "ok" : "bad") : undefined },
    { label: "replica stale reads", value: `${s.replica.stale}/${s.replica.reads}`, tone: s.replica.stale ? "bad" : undefined },
  ];

  // index planner (rough cost model: pages for seq scan vs tree depth + random heap fetches)
  const matching = Math.max(1, Math.round((rows * sel) / 100));
  const seqCost = rows / 100;
  const idxCost = Math.log2(rows) * 2 + matching * 4;
  const plan = !idx ? "Seq Scan" : idxCost < seqCost ? (sel < 0.1 ? "Index Scan" : "Bitmap Heap Scan") : "Seq Scan";

  const controls = (
    <>
      <G title="Transaction lab">
        <div className="pg-row"><span>race</span><Seg value={s.template} options={[["lost", "lost update"], ["skew", "write skew"], ["nonrep", "non-rep."], ["phantom", "phantom"], ["deadlock", "deadlock"]]} onChange={(v) => rebuild(v, s.iso, v === "deadlock" ? "app" : s.tech)} /></div>
        <div className="pg-row"><span>isolation</span><Seg value={s.iso} options={[["rc", "RC"], ["rr", "RR"], ["ser", "SERIAL."]]} onChange={(v) => rebuild(s.template, v, s.tech)} /></div>
        <div className="pg-row"><span>technique</span>
          <Seg value={s.tech} options={s.template === "lost" ? [["app", "app RMW"], ["atomic", "atomic"], ["forupdate", "FOR UPDATE"], ["optimistic", "version"]] : s.template === "skew" ? [["app", "check+write"], ["forupdate", "FOR UPDATE"]] : s.template === "deadlock" ? [["app", "any order"], ["ordered", "ordered"]] : [["app", "plain"]]} onChange={(v) => rebuild(s.template, s.iso, v)} />
        </div>
        <button className="btn btn-sm" onClick={() => rebuild(s.template, s.iso, s.tech)}>↺ Restart transactions</button>
      </G>
      <G title="Read replica lab">
        <label className="pg-slider">replication lag <input type="range" min={0} max={10} value={s.replica.lag} onChange={(e) => act((x) => { x.replica.lag = +e.target.value; })} /> <b>{s.replica.lag} ticks</b></label>
        <Toggle on={s.replica.ryw} label="Read-your-writes: route to primary after a write" onChange={(v) => act((x) => { x.replica.ryw = v; })} />
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act((x) => { const r = x.replica; r.primary++; r.lastWrite = x.tick; r.queue.push({ v: r.primary, at: x.tick + r.lag }); emit(x, `User updated profile → primary v${r.primary}`, "info"); })}>User writes</button>
          <button className="btn btn-sm" onClick={() => act((x) => { const r = x.replica; r.reads++; const usePrimary = r.ryw && x.tick - r.lastWrite <= 10; const v = usePrimary ? r.primary : r.replica; if (v < r.primary) { r.stale++; emit(x, `User refreshes → read from replica: v${v} but they just wrote v${r.primary}. "My change disappeared!"`, "bad"); } else emit(x, `User refreshes → read from ${usePrimary ? "primary" : "replica"}: v${v} ✓`, "ok"); })}>User reads</button>
        </div>
        <div className="small muted">primary v{s.replica.primary} · replica v{s.replica.replica}</div>
      </G>
      <G title="Index planner">
        <label className="pg-slider">rows <input type="range" min={3} max={8} step={1} value={Math.log10(rows)} onChange={(e) => setRows(Math.pow(10, +e.target.value))} /> <b>{rows.toLocaleString("en-US")}</b></label>
        <label className="pg-slider">selectivity <input type="range" min={0.001} max={60} step={0.001} value={sel} onChange={(e) => setSel(+e.target.value)} /> <b>{sel < 1 ? sel.toFixed(3) : sel.toFixed(0)}%</b></label>
        <Toggle on={idx} label="B-tree index on the filter column" onChange={setIdx} />
        <div className="w-stack-bar">
          <div className="w-seg-a" style={{ width: `${(seqCost / (seqCost + idxCost)) * 100}%` }}>seq {Math.round(seqCost).toLocaleString("en-US")}</div>
          <div className="w-seg-b" style={{ width: `${(idxCost / (seqCost + idxCost)) * 100}%` }}>index {Math.round(idxCost).toLocaleString("en-US")}</div>
        </div>
        <div className="small"><b>Planner picks: {plan}</b> · {matching.toLocaleString("en-US")} matching rows</div>
        <div className="small muted">Low selectivity → index wins; above ~5–10% of the table, random heap fetches cost more than a sequential scan.</div>
      </G>
    </>
  );

  const txIds = Array.from(new Set(s.steps.map((x) => x.tx)));
  const allRows = [...s.db.rows.keys()];

  return (
    <Shell name="postgres" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(stepOnce)} onReset={() => rebuild(s.template, s.iso, s.tech)}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="pgx-timeline" style={{ gridTemplateColumns: `repeat(${txIds.length}, minmax(0, 1fr))` }}>
        {txIds.map((id, c) => (
          <div key={id} className={`pgx-col-head is-${s.txs[id]?.status}`} style={{ gridColumn: c + 1, gridRow: 1 }}>
            <b>{id}</b><span className="small">{s.txs[id]?.status}{s.txs[id]?.waitingFor ? ` → waits for ${s.txs[id].waitingFor}` : ""}</span>
          </div>
        ))}
        {s.steps.map((st, i) => (
          <div key={i} className={`pgx-step is-${st.state ?? "pending"}`} style={{ gridColumn: txIds.indexOf(st.tx) + 1, gridRow: i + 2 }}>
            <span className="pgx-n">{i + 1}</span>
            <code>{st.label}</code>
            {st.result && <span className="pgx-res">→ {st.result}</span>}
          </div>
        ))}
      </div>
      <div className="w-row">
        <div className="w-col">
          <div className="panel-label">Committed table state</div>
          <div className="table-wrap"><table className="cs-table"><tbody>
            {allRows.map((id) => { const r = s.db.committed(id); return <tr key={id}><td><b>{id}</b></td><td>{r ? JSON.stringify(r as Row) : "—"}</td><td className="small muted">{s.db.lockOwner.get(id) ? `🔒 ${s.db.lockOwner.get(id)}` : ""}</td></tr>; })}
          </tbody></table></div>
        </div>
        <div className="w-col">
          {s.verdict ? <div className={`w-msgline ${s.verdict.ok ? "is-hit" : "is-evict"}`}>{s.verdict.text}</div> : <div className="w-hint">Press Step to run one statement at a time, or Run to play the interleaving.</div>}
        </div>
      </div>
    </Shell>
  );
}
