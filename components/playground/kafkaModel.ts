/**
 * A small but faithful Kafka simulation: brokers, partitions with replicas/ISR/high-watermark,
 * leader election (clean and unclean), producers with acks/idempotence/retries, consumer groups
 * with eager rebalancing, commit modes, retention and dead-letter handling.
 * State is mutated in place for speed (10K+ messages); the React layer re-renders after each change.
 */
import { LogLine } from "./Shell";

export type Acks = "0" | "1" | "all";
export type KeyMode = "random" | "hot" | "none";
export type CommitMode = "after" | "before";

export interface Msg { id: number; key: string | null; poison?: boolean; acked: boolean; producer: string; seq: number; offset: number }
export interface Replica { broker: number; leo: number; caughtUpAt: number }
export interface Partition { id: number; leader: number | null; replicas: Replica[]; log: Msg[]; logStart: number; hw: number; seen: Map<string, number> }
export interface Broker { id: number; up: boolean }
export interface Producer {
  id: string; on: boolean; rate: number; keyMode: KeyMode; acks: Acks; idempotent: boolean; seq: number;
  rr: number; retry: { key: string | null; seq: number; poison?: boolean; tries: number }[]; sent: number; acked: number; failed: number;
}
export interface Consumer {
  id: string; alive: boolean; rate: number; assigned: number[];
  pos: Record<number, number>; done: Record<number, number>; buffer: { p: number; m: Msg }[]; stuckOn: number | null;
}
export interface Group {
  id: string; color: string; consumers: Consumer[]; committed: Record<number, number>;
  rebalancing: number; pendingRebalance: number; commitMode: CommitMode; commitEvery: number; sinceCommit: number;
  dlq: boolean; reset: "earliest" | "latest"; processed: Set<number>;
  stats: { processed: number; dupes: number; lost: number; dlq: number; skipped: number; stuckTicks: number };
}
export interface Config { rf: number; minIsr: number; retention: number; flaky: boolean; unclean: boolean; maxPoll: number; lagTicks: number }
export interface Stats { produced: number; acked: number; failed: number; lostAcked: number; dupWrites: number; orderingBreaks: number; poisonSent: number }

export interface KState {
  tick: number; brokers: Broker[]; partitions: Partition[]; producers: Producer[]; groups: Group[]; config: Config;
  nextId: number; log: LogLine[]; stats: Stats; keyLast: Record<string, number>; pendingAll: { p: number; offset: number; producer: string }[];
  script: { at: number; run: (s: KState) => void }[];
}

export const GROUP_COLORS = ["#e2654a", "#3b82c4", "#2f8f5b", "#8b5cf6", "#b8862b", "#d9467a"];

function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function emit(s: KState, text: string, kind: LogLine["kind"] = "info") {
  s.log.push({ t: s.tick, text, kind });
  if (s.log.length > 400) s.log.splice(0, s.log.length - 400);
}

const leo = (p: Partition) => p.logStart + p.log.length;
const brokerUp = (s: KState, id: number | null) => id != null && !!s.brokers.find((b) => b.id === id)?.up;

export function isr(s: KState, p: Partition) {
  if (p.leader == null) return [];
  const L = leo(p);
  return p.replicas.filter((r) => brokerUp(s, r.broker) && (r.broker === p.leader || r.leo >= L || s.tick - r.caughtUpAt <= s.config.lagTicks)).map((r) => r.broker);
}

/* ───────── Construction ───────── */
export function newProducer(id: string, o: Partial<Producer> = {}): Producer {
  return { id, on: true, rate: 3, keyMode: "random", acks: "all", idempotent: true, seq: 0, rr: 0, retry: [], sent: 0, acked: 0, failed: 0, ...o };
}

export function newGroup(s: KState, id: string, o: Partial<Group> = {}, consumers = 2): Group {
  const g: Group = {
    id, color: GROUP_COLORS[s.groups.length % GROUP_COLORS.length], consumers: [], committed: {}, rebalancing: 0, pendingRebalance: 0,
    commitMode: "after", commitEvery: 3, sinceCommit: 0, dlq: false, reset: "earliest", processed: new Set(),
    stats: { processed: 0, dupes: 0, lost: 0, dlq: 0, skipped: 0, stuckTicks: 0 }, ...o,
  };
  for (let i = 0; i < consumers; i++) g.consumers.push(newConsumer(g));
  return g;
}

let cseq = 0;
export function newConsumer(g: Group, rate = 6): Consumer {
  cseq++;
  return { id: `c${cseq}`, alive: true, rate, assigned: [], pos: {}, done: {}, buffer: [], stuckOn: null };
}

export function initial(): KState {
  const s: KState = {
    tick: 0, brokers: [1, 2, 3].map((id) => ({ id, up: true })), partitions: [], producers: [], groups: [],
    config: { rf: 3, minIsr: 2, retention: 0, flaky: false, unclean: false, maxPoll: 20, lagTicks: 6 },
    nextId: 1, log: [], stats: { produced: 0, acked: 0, failed: 0, lostAcked: 0, dupWrites: 0, orderingBreaks: 0, poisonSent: 0 },
    keyLast: {}, pendingAll: [], script: [],
  };
  for (let i = 0; i < 4; i++) addPartition(s, true);
  s.producers.push(newProducer("producer-1"));
  s.groups.push(newGroup(s, "orders-svc"));
  rebalance(s, s.groups[0], "group created", 1);
  emit(s, "Cluster ready: 3 brokers, topic 'orders' with 4 partitions, RF=3, min.insync.replicas=2", "ok");
  return s;
}

/* ───────── Cluster operations ───────── */
export function addPartition(s: KState, silent = false) {
  const up = s.brokers.filter((b) => b.up);
  const id = s.partitions.length;
  const n = Math.max(1, up.length);
  const reps: Replica[] = [];
  for (let k = 0; k < Math.min(s.config.rf, up.length); k++) reps.push({ broker: up[(id + k) % n].id, leo: 0, caughtUpAt: s.tick });
  s.partitions.push({ id, leader: reps[0]?.broker ?? null, replicas: reps, log: [], logStart: 0, hw: 0, seen: new Map() });
  if (!silent) {
    emit(s, `Added partition P${id}. Keys now hash over ${s.partitions.length} partitions, so existing keys may move and per-key ordering can break.`, "warn");
    s.groups.forEach((g) => rebalance(s, g, "partition count changed"));
  }
}

export function addBroker(s: KState) {
  const id = Math.max(0, ...s.brokers.map((b) => b.id)) + 1;
  s.brokers.push({ id, up: true });
  emit(s, `Broker B${id} joined. It holds no partitions until you reassign replicas.`, "info");
}

export function setBroker(s: KState, id: number, up: boolean) {
  const b = s.brokers.find((x) => x.id === id);
  if (!b || b.up === up) return;
  b.up = up;
  if (!up) emit(s, `Broker B${id} went DOWN`, "bad");
  else {
    // A returning replica truncates to the leader's log end and catches up as a follower
    s.partitions.forEach((p) => p.replicas.forEach((r) => {
      if (r.broker === id) { r.leo = Math.min(r.leo, p.leader != null ? leo(p) : r.leo); }
    }));
    emit(s, `Broker B${id} is back UP and re-syncing its replicas`, "ok");
  }
}

export function reassign(s: KState) {
  const up = s.brokers.filter((b) => b.up);
  if (!up.length) return;
  const rf = Math.min(s.config.rf, up.length);
  s.partitions.forEach((p) => {
    const reps: Replica[] = [];
    for (let k = 0; k < rf; k++) {
      const bid = up[(p.id + k) % up.length].id;
      const old = p.replicas.find((r) => r.broker === bid);
      reps.push(old ?? { broker: bid, leo: p.logStart, caughtUpAt: -99 });
    }
    p.replicas = reps;
    if (p.leader == null || !reps.some((r) => r.broker === p.leader)) {
      const best = reps.filter((r) => brokerUp(s, r.broker)).sort((a, b) => b.leo - a.leo)[0];
      p.leader = best?.broker ?? null;
    }
  });
  emit(s, `Reassigned replicas across ${up.length} live brokers with RF=${rf}`, "ok");
}

/* ───────── Producing ───────── */
function partitionFor(s: KState, pr: Producer, key: string | null) {
  if (key == null) return pr.rr++ % s.partitions.length;
  const p = hash(key) % s.partitions.length;
  if (s.keyLast[key] != null && s.keyLast[key] !== p) {
    s.stats.orderingBreaks++;
    if (s.stats.orderingBreaks <= 3) emit(s, `Key ${key} moved from P${s.keyLast[key]} to P${p}: messages for this key are no longer in one ordered log`, "warn");
  }
  s.keyLast[key] = p;
  return p;
}

function pickKey(pr: Producer): string | null {
  if (pr.keyMode === "none") return null;
  if (pr.keyMode === "hot" && Math.random() < 0.8) return "user-1";
  return `user-${1 + Math.floor(Math.random() * 40)}`;
}

/** Returns true when the write was accepted (or deduped). */
export function send(s: KState, pr: Producer, key: string | null, seq: number, poison = false): boolean {
  const p = s.partitions[partitionFor(s, pr, key)];
  const leaderOk = p.leader != null && brokerUp(s, p.leader);
  if (!leaderOk) {
    if (pr.acks === "0") { s.stats.lostAcked++; return true; } // fire-and-forget: silently lost
    pr.failed++; s.stats.failed++;
    return false;
  }
  if (pr.acks === "all" && isr(s, p).length < s.config.minIsr) {
    pr.failed++; s.stats.failed++;
    if (s.stats.failed % 25 === 1) emit(s, `P${p.id}: NotEnoughReplicas (ISR ${isr(s, p).length} < min.insync.replicas ${s.config.minIsr}); producer will retry`, "bad");
    return false;
  }
  const dedupeKey = `${pr.id}:${seq}`;
  if (p.seen.has(dedupeKey)) {
    if (pr.idempotent) { pr.acked++; s.stats.acked++; return true; } // broker drops the duplicate
    s.stats.dupWrites++;
    if (s.stats.dupWrites <= 3) emit(s, `Duplicate write: ${pr.id} retried seq ${seq} and P${p.id} stored it twice (idempotence off)`, "bad");
  }
  const m: Msg = { id: s.nextId++, key, poison, acked: false, producer: pr.id, seq, offset: leo(p) };
  p.log.push(m);
  p.seen.set(dedupeKey, m.offset);
  const lr = p.replicas.find((r) => r.broker === p.leader);
  if (lr) { lr.leo = leo(p); lr.caughtUpAt = s.tick; }
  s.stats.produced++; pr.sent++;
  if (pr.acks !== "all") { m.acked = true; pr.acked++; s.stats.acked++; }
  else s.pendingAll.push({ p: p.id, offset: m.offset, producer: pr.id });
  // Flaky network: the ack is lost, so the producer retries the same sequence number
  if (s.config.flaky && Math.random() < 0.25) pr.retry.push({ key, seq, poison, tries: 1 });
  return true;
}

export function produceBulk(s: KState, pr: Producer, n: number) {
  let ok = 0;
  for (let i = 0; i < n; i++) {
    const seq = pr.seq++;
    const key = pickKey(pr);
    if (send(s, pr, key, seq)) ok++; else pr.retry.push({ key, seq, tries: 1 });
  }
  emit(s, `${pr.id} sent a burst of ${n.toLocaleString("en-US")} messages (${ok.toLocaleString("en-US")} accepted immediately)`, "info");
}

export function sendPoison(s: KState) {
  const pr = s.producers.find((p) => p.on) ?? s.producers[0];
  if (!pr) return;
  const seq = pr.seq++;
  send(s, pr, `user-${1 + Math.floor(Math.random() * 40)}`, seq, true);
  s.stats.poisonSent++;
  emit(s, `${pr.id} produced a POISON message that will make consumers throw`, "warn");
}

/* ───────── Leader election & replication ───────── */
function truncate(s: KState, p: Partition, to: number, why: string) {
  if (to >= leo(p)) return;
  const cut = p.log.splice(Math.max(0, to - p.logStart));
  const lostAcked = cut.filter((m) => m.acked).length;
  cut.forEach((m) => p.seen.delete(`${m.producer}:${m.seq}`));
  s.stats.lostAcked += lostAcked;
  // Unacked acks=all writes are retried by their producers
  s.pendingAll = s.pendingAll.filter((x) => {
    if (x.p === p.id && x.offset >= to) {
      const pr = s.producers.find((q) => q.id === x.producer);
      const m = cut.find((c) => c.offset === x.offset);
      if (pr && m) pr.retry.push({ key: m.key, seq: m.seq, poison: m.poison, tries: 1 });
      return false;
    }
    return true;
  });
  p.replicas.forEach((r) => (r.leo = Math.min(r.leo, to)));
  p.hw = Math.min(p.hw, to);
  emit(s, `P${p.id}: log truncated to offset ${to} (${why}); ${cut.length} message(s) discarded${lostAcked ? `, ${lostAcked} of them were ALREADY ACKED → data loss` : ""}`, lostAcked ? "bad" : "warn");
}

function elect(s: KState, p: Partition) {
  if (p.leader != null && brokerUp(s, p.leader)) return;
  const old = p.leader;
  const lastIsr = p.replicas.filter((r) => brokerUp(s, r.broker) && r.broker !== old && (r.leo >= p.hw && s.tick - r.caughtUpAt <= s.config.lagTicks + 1));
  let next = lastIsr.sort((a, b) => b.leo - a.leo)[0];
  let unclean = false;
  if (!next && s.config.unclean) {
    next = p.replicas.filter((r) => brokerUp(s, r.broker)).sort((a, b) => b.leo - a.leo)[0];
    unclean = !!next;
  }
  if (!next) {
    if (p.leader != null) emit(s, `P${p.id} is OFFLINE: no in-sync replica is alive${s.config.unclean ? "" : " (unclean election disabled)"}`, "bad");
    p.leader = null;
    return;
  }
  p.leader = next.broker;
  emit(s, `P${p.id}: ${unclean ? "UNCLEAN " : ""}leader election B${old ?? "–"} → B${next.broker}`, unclean ? "bad" : "warn");
  truncate(s, p, next.leo, unclean ? "unclean leader was behind" : "new leader had not replicated the newest writes");
}

function replicate(s: KState) {
  s.partitions.forEach((p) => {
    elect(s, p);
    if (p.leader == null) return;
    const L = leo(p);
    p.replicas.forEach((r) => {
      if (!brokerUp(s, r.broker)) return;
      if (r.broker === p.leader) { r.leo = L; r.caughtUpAt = s.tick; return; }
      r.leo = Math.min(L, r.leo + 2000);
      if (r.leo >= L) r.caughtUpAt = s.tick;
    });
    const inSync = p.replicas.filter((r) => isr(s, p).includes(r.broker));
    p.hw = Math.max(p.hw, Math.min(...inSync.map((r) => r.leo)));
  });
  // acks=all: acknowledge once the high watermark passes the offset
  s.pendingAll = s.pendingAll.filter((x) => {
    const p = s.partitions[x.p];
    if (x.offset < p.hw) {
      const m = p.log[x.offset - p.logStart];
      if (m && !m.acked) { m.acked = true; const pr = s.producers.find((q) => q.id === x.producer); if (pr) pr.acked++; s.stats.acked++; }
      return false;
    }
    return true;
  });
}

function applyRetention(s: KState) {
  if (!s.config.retention) return;
  s.partitions.forEach((p) => {
    const extra = p.log.length - s.config.retention;
    if (extra > 0) {
      p.log.splice(0, extra);
      p.logStart += extra;
    }
  });
}

/* ───────── Consumer groups ───────── */
export function rebalance(s: KState, g: Group, why: string, ticks = 3) {
  // Survivors commit what they've processed before giving partitions up (graceful revoke)
  if (g.commitMode === "after") g.consumers.filter((c) => c.alive).forEach((c) => c.assigned.forEach((p) => { if (c.done[p] != null) g.committed[p] = c.done[p]; }));
  g.consumers.forEach((c) => { c.buffer = []; c.assigned = []; c.stuckOn = null; });
  g.rebalancing = ticks;
  emit(s, `${g.id}: rebalance started (${why}); consumption paused`, "warn");
}

function finishRebalance(s: KState, g: Group) {
  const alive = g.consumers.filter((c) => c.alive);
  alive.forEach((c) => (c.assigned = []));
  s.partitions.forEach((p, i) => { if (alive.length) alive[i % alive.length].assigned.push(p.id); });
  alive.forEach((c) => c.assigned.forEach((pid) => {
    const p = s.partitions[pid];
    const start = g.committed[pid] ?? (g.reset === "earliest" ? p.logStart : p.hw);
    g.committed[pid] = start;
    c.pos[pid] = start;
    c.done[pid] = start;
  }));
  const idle = alive.filter((c) => !c.assigned.length).length;
  emit(s, `${g.id}: rebalance done, ${alive.length} consumer(s) own ${s.partitions.length} partition(s)${idle ? `; ${idle} consumer(s) IDLE (more consumers than partitions)` : ""}`, idle ? "warn" : "ok");
}

export function addConsumer(s: KState, g: Group) {
  g.consumers.push(newConsumer(g));
  rebalance(s, g, "consumer joined");
}

export function removeConsumer(s: KState, g: Group, c: Consumer) {
  c.assigned.forEach((p) => { if (g.commitMode === "after" && c.done[p] != null) g.committed[p] = c.done[p]; });
  g.consumers = g.consumers.filter((x) => x !== c);
  emit(s, `${c.id} left ${g.id} gracefully (committed its offsets)`, "info");
  rebalance(s, g, "consumer left");
}

export function crashConsumer(s: KState, g: Group, c: Consumer) {
  if (!c.alive) return;
  c.alive = false;
  if (g.commitMode === "before" && c.buffer.length) {
    g.stats.lost += c.buffer.length;
    emit(s, `${c.id} CRASHED with ${c.buffer.length} fetched-but-unprocessed message(s). Offsets were committed on fetch, so they are LOST.`, "bad");
  } else {
    const unc = c.assigned.reduce((a, p) => a + Math.max(0, (c.done[p] ?? 0) - (g.committed[p] ?? 0)), 0);
    emit(s, `${c.id} CRASHED without committing. ${unc} processed-but-uncommitted message(s) will be processed AGAIN after the rebalance.`, "bad");
  }
  c.buffer = [];
  g.pendingRebalance = 4; // session timeout before the coordinator notices
}

export function replay(s: KState, g: Group) {
  s.partitions.forEach((p) => (g.committed[p.id] = p.logStart));
  g.processed.clear();
  emit(s, `${g.id}: offsets reset to EARLIEST; the group will re-read everything still retained`, "info");
  rebalance(s, g, "offset reset", 1);
}

function consume(s: KState, g: Group) {
  if (g.pendingRebalance > 0) {
    g.pendingRebalance--;
    if (g.pendingRebalance === 0) { g.consumers = g.consumers.filter((c) => c.alive); rebalance(s, g, "session timeout: crashed consumer evicted"); }
  }
  if (g.rebalancing > 0) {
    g.rebalancing--;
    if (g.rebalancing === 0) finishRebalance(s, g);
    return;
  }
  for (const c of g.consumers) {
    if (!c.alive) continue;
    // 1. process from the local buffer
    let budget = c.rate;
    while (budget > 0 && c.buffer.length) {
      const { p, m } = c.buffer[0];
      if (m.poison) {
        if (g.dlq) {
          g.stats.dlq++;
          emit(s, `${c.id}: message #${m.id} failed; sent to dead-letter topic and moved on`, "warn");
        } else {
          g.stats.stuckTicks++;
          if (c.stuckOn !== m.id) emit(s, `${c.id}: message #${m.id} on P${p} throws every time; partition is STUCK (head-of-line blocking)`, "bad");
          c.stuckOn = m.id;
          break;
        }
      } else {
        if (g.processed.has(m.id)) g.stats.dupes++;
        else g.processed.add(m.id);
        g.stats.processed++;
      }
      c.stuckOn = null;
      c.buffer.shift();
      c.done[p] = m.offset + 1;
      budget--;
    }
    // 2. fetch more when the buffer runs dry
    if (!c.buffer.length) {
      for (const pid of c.assigned) {
        const p = s.partitions[pid];
        if (c.pos[pid] < p.logStart) {
          const gap = p.logStart - c.pos[pid];
          g.stats.skipped += gap;
          emit(s, `${g.id} on P${pid}: offset ${c.pos[pid]} was deleted by retention; jumped to ${p.logStart} and SKIPPED ${gap} message(s)`, "bad");
          c.pos[pid] = p.logStart; c.done[pid] = p.logStart;
          if (g.commitMode === "after") g.committed[pid] = p.logStart;
        }
        const end = Math.min(p.hw, c.pos[pid] + s.config.maxPoll);
        for (let o = c.pos[pid]; o < end; o++) { const m = p.log[o - p.logStart]; if (m) c.buffer.push({ p: pid, m }); }
        c.pos[pid] = Math.max(c.pos[pid], end);
        if (g.commitMode === "before") g.committed[pid] = c.pos[pid];
      }
    }
  }
  // 3. periodic commit (at-least-once)
  if (g.commitMode === "after" && ++g.sinceCommit >= g.commitEvery) {
    g.sinceCommit = 0;
    g.consumers.filter((c) => c.alive).forEach((c) => c.assigned.forEach((p) => { if (c.done[p] != null) g.committed[p] = c.done[p]; }));
  }
}

export function lag(s: KState, g: Group) {
  return s.partitions.reduce((a, p) => a + Math.max(0, p.hw - (g.committed[p.id] ?? p.logStart)), 0);
}

/* ───────── One simulation tick ───────── */
export function step(s: KState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  // Followers fetch what the leader had at the end of the previous tick; writes made during this
  // tick stay leader-only until the next fetch. That window is what makes acks=1 lossy.
  replicate(s);
  for (const pr of s.producers) {
    // retries first (same sequence number)
    const retries = pr.retry.splice(0, 50);
    retries.forEach((r) => { if (!send(s, pr, r.key, r.seq, r.poison) && r.tries < 50) pr.retry.push({ ...r, tries: r.tries + 1 }); });
    if (!pr.on) continue;
    for (let i = 0; i < pr.rate; i++) {
      const seq = pr.seq++;
      const key = pickKey(pr);
      if (!send(s, pr, key, seq)) pr.retry.push({ key, seq, tries: 1 });
    }
  }
  applyRetention(s);
  s.groups.forEach((g) => consume(s, g));
}

export function underReplicated(s: KState) {
  return s.partitions.filter((p) => p.leader != null && isr(s, p).length < Math.min(s.config.rf, p.replicas.length)).length;
}
export const offline = (s: KState) => s.partitions.filter((p) => p.leader == null).length;
export { leo };
