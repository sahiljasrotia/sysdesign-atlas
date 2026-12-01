"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

type Sync = "cdc" | "dual" | "none";
type Side = "old" | "new";
interface Chg { id: number; op: "up" | "del"; v: number }
interface MState {
  tick: number; log: LogLine[];
  sync: Sync; old: Map<number, number>; neu: Map<number, number>;
  snap: [number, number][] | null; cursor: number; backfillDoneAt: number | null;
  queue: Chg[]; rqueue: Chg[];
  connectorUp: boolean; reverse: boolean; bug: boolean; seqSync: boolean;
  writesTo: Side; readPct: number; shadow: boolean;
  pausing: { target: Side; ticks: number; held: number } | null;
  cutMode: "drain" | "flip"; touchedAfterCut: Set<number>;
  seqOld: number; seqNew: number; done: boolean;
  cfg: { writes: number; reads: number; backfill: number; cdcRate: number; dualFail: number };
  stats: { failed: number; stale: number; shadowMis: number; lost: number; dup: number; maxPause: number; maxLag: number; dualFailed: number };
  script: { at: number; run: (s: MState) => void }[];
}

const ROWS = 600;
const PAUSE_LIMIT = 8;
const PHASES = ["Prepare", "Backfill + sync", "Shadow reads", "Move reads", "Move writes", "Rollback window", "Done"];
const emit = (s: MState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };

function init(): MState {
  const old = new Map<number, number>();
  for (let i = 1; i <= ROWS; i++) old.set(i, 1);
  return {
    tick: 0,
    log: [{ t: 0, text: `MySQL (old DB) holds ${ROWS} orders and serves all traffic; MongoDB (new DB) is empty. Goal: move everything to the new DB with no failed requests and no lost data.`, kind: "ok" }],
    sync: "cdc", old, neu: new Map(), snap: null, cursor: 0, backfillDoneAt: null, queue: [], rqueue: [],
    connectorUp: true, reverse: true, bug: false, seqSync: true,
    writesTo: "old", readPct: 0, shadow: false, pausing: null, cutMode: "drain", touchedAfterCut: new Set(),
    seqOld: ROWS, seqNew: 0, done: false,
    cfg: { writes: 6, reads: 12, backfill: 25, cdcRate: 25, dualFail: 0 },
    stats: { failed: 0, stale: 0, shadowMis: 0, lost: 0, dup: 0, maxPause: 0, maxLag: 0, dualFailed: 0 },
    script: [],
  };
}

const backfillDone = (s: MState) => !!s.snap && s.cursor >= s.snap.length;
const transform = (s: MState, id: number, v: number) => (s.bug && id % 7 === 0 ? -v : v);
const fmt = (v: number | undefined) => (v == null ? "∅" : v < 0 ? "✗" : String(v));

function oldLoad(s: MState) {
  if (s.done) return 0;
  const writesOld = s.writesTo === "old" && !s.pausing ? s.cfg.writes : 0;
  const readsOld = s.cfg.reads * (1 - s.readPct / 100) + (s.shadow ? s.cfg.reads * (s.readPct / 100) : 0);
  const bf = s.snap && !backfillDone(s) ? s.cfg.backfill : 0;
  const rev = s.reverse && s.writesTo === "new" ? s.cfg.writes * 2 : 0;
  return Math.round(writesOld * 4 + readsOld * 1.5 + bf * 1.6 + rev);
}

function apply(db: Map<number, number>, c: Chg, v = c.v) { if (c.op === "del") db.delete(c.id); else db.set(c.id, v); }
const pick = (keys: number[]) => keys[Math.floor(Math.random() * keys.length)];

function appWrite(s: MState, target: Side, keys: number[]) {
  const db = target === "old" ? s.old : s.neu;
  const r = Math.random();
  let c: Chg;
  if (r < 0.18 || !keys.length) {
    const id = target === "old" ? ++s.seqOld : ++s.seqNew;
    if (db.has(id)) {
      s.stats.dup++; s.stats.failed++;
      if (s.stats.dup <= 3) emit(s, `INSERT failed on the ${target.toUpperCase()} DB: duplicate key id=${id}. Its ID sequence was never moved past the copied rows.`, "bad");
      return;
    }
    c = { id, op: "up", v: 1 };
  } else {
    const id = pick(keys);
    if (!db.has(id)) return;
    c = r < 0.24 ? { id, op: "del", v: 0 } : { id, op: "up", v: Math.abs(db.get(id)!) + 1 };
  }
  apply(db, c);
  if (target === "old") {
    if (!s.snap) return;
    if (s.sync === "cdc") s.queue.push(c);
    else if (s.sync === "dual") {
      if (Math.random() * 100 < s.cfg.dualFail) {
        s.stats.dualFailed++;
        if (s.stats.dualFailed <= 3) emit(s, `Dual write: old DB committed ${c.op === "del" ? "a delete of" : "an update to"} row ${c.id}, but the write to the new DB timed out. The app logged it and moved on, so the copies now differ.`, "bad");
      } else apply(s.neu, c, transform(s, c.id, c.v));
    }
  } else {
    s.touchedAfterCut.add(c.id);
    if (s.reverse && !s.done) s.rqueue.push(c);
  }
}

function startBackfill(s: MState) {
  if (s.snap) return;
  s.snap = Array.from(s.old.entries()).sort((a, b) => a[0] - b[0]);
  s.cursor = 0;
  emit(s, `Consistent SNAPSHOT of ${s.snap.length} rows taken at the current log position. Backfill starts copying it in chunks of ${s.cfg.backfill} rows per tick.`, "ok");
  if (s.sync === "cdc") emit(s, "CDC connector starts capturing every change after the snapshot position. Changes queue up until the backfill finishes, then replay in order.", "info");
  if (s.sync === "dual") emit(s, "App now writes to BOTH databases. Nothing captures a write if the second one fails.", "warn");
  if (s.sync === "none") emit(s, "One-time copy with no ongoing sync. Every write after the snapshot will be missing from the new DB.", "warn");
}

function cutover(s: MState, target: Side) {
  if (s.pausing || s.writesTo === target || s.done) return;
  if (target === "new" && !backfillDone(s)) { emit(s, "Can't move writes yet: the backfill hasn't finished.", "warn"); return; }
  const q = target === "new" ? s.queue : s.rqueue;
  if (target === "old" && !s.reverse) { flip(s, target); return; }
  if (s.cutMode === "flip") {
    if (q.length) emit(s, `Flipped writes to the ${target.toUpperCase()} DB instantly with ${q.length} changes still in flight. They will land AFTER newer writes.`, "warn");
    flip(s, target);
    return;
  }
  s.pausing = { target, ticks: 0, held: 0 };
  emit(s, `Writes PAUSED (held in the app, not failed) while ${q.length} pending changes drain into the ${target.toUpperCase()} DB. Abort if this takes over ${PAUSE_LIMIT} ticks.`, "warn");
}

function flip(s: MState, target: Side) {
  const held = s.pausing?.held ?? 0;
  if (s.pausing) { s.stats.maxPause = Math.max(s.stats.maxPause, s.pausing.ticks); emit(s, `Lag reached 0 after ${s.pausing.ticks} tick(s). Writes now go to the ${target.toUpperCase()} DB; releasing ${held} held writes.`, "ok"); }
  s.pausing = null;
  if (target === "new") {
    s.writesTo = "new";
    s.touchedAfterCut.clear();
    s.seqNew = s.seqSync ? s.seqOld + 100 : 0;
    if (s.seqSync) emit(s, `ID sequence on the new DB set to ${s.seqNew} (past the old DB's ${s.seqOld} plus a gap).`, "info");
    if (s.reverse) emit(s, "Reverse CDC (new → old) is ON: the old DB stays current, so rolling back is a flag flip.", "info");
  } else {
    if (!s.reverse) {
      let lost = 0;
      s.touchedAfterCut.forEach((id) => { if (s.neu.get(id) !== s.old.get(id)) lost++; });
      s.stats.lost += lost;
      emit(s, `ROLLED BACK without reverse sync: ${lost} rows written in the new DB since cutover don't exist (or are outdated) in the old DB. That data is lost.`, "bad");
    } else emit(s, "Rolled back to the old DB. Reverse sync kept it current: nothing lost.", "ok");
    s.writesTo = "old";
    s.readPct = 0;
    s.seqOld = s.seqSync ? Math.max(s.seqOld, s.seqNew) + 100 : s.seqOld;
    s.touchedAfterCut.clear();
    s.queue = [];
    s.neu = new Map(s.old);
    emit(s, "New DB re-seeded from the old one; you can retry the cutover later.", "info");
  }
  const keys = Array.from((target === "new" ? s.neu : s.old).keys());
  for (let i = 0; i < held; i++) appWrite(s, target, keys);
}

function decommission(s: MState) {
  if (s.writesTo !== "new" || s.pausing) { emit(s, "Move writes to the new DB first.", "warn"); return; }
  if (s.readPct < 100) { emit(s, `${100 - s.readPct}% of reads still hit the old DB. Move all reads first.`, "warn"); return; }
  s.done = true; s.reverse = false; s.rqueue = []; s.shadow = false;
  emit(s, "Old DB DECOMMISSIONED after the rollback window. Migration complete.", "ok");
}

function diff(s: MState) {
  const src = s.writesTo === "old" ? s.old : s.neu;
  const dst = s.writesTo === "old" ? s.neu : s.old;
  const pend = new Set((s.writesTo === "old" ? s.queue : s.rqueue).map((c) => c.id));
  let missing = 0, extra = 0, wrong = 0, inflight = 0;
  const bad: number[] = [];
  src.forEach((v, id) => {
    const d = dst.get(id);
    if (d === v) return;
    if (pend.has(id)) { inflight++; return; }
    if (d == null) missing++; else wrong++;
    if (bad.length < 6) bad.push(id);
  });
  dst.forEach((_, id) => { if (!src.has(id)) { if (pend.has(id)) inflight++; else { extra++; if (bad.length < 6) bad.push(id); } } });
  return { missing, extra, wrong, inflight, bad };
}

function verify(s: MState) {
  if (!s.snap) { emit(s, "Nothing to verify yet: start the backfill.", "warn"); return; }
  if (s.done) { emit(s, "Old DB is gone; nothing to compare against.", "info"); return; }
  if (!backfillDone(s)) { emit(s, `Backfill is ${Math.round((s.cursor / s.snap.length) * 100)}% done; verify after it finishes.`, "warn"); return; }
  const d = diff(s);
  if (d.missing + d.extra + d.wrong === 0) emit(s, `✓ Verification passed: row counts and chunk checksums match (${d.inflight} rows still in flight, excluded).`, "ok");
  else emit(s, `✗ Verification FAILED: ${d.missing} missing, ${d.extra} extra (e.g. deleted rows that came back), ${d.wrong} wrong values. Sample ids: ${d.bad.join(", ")}.`, "bad");
}

function step(s: MState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const load = oldLoad(s);
  const failP = load > 100 ? (load - 100) / load : 0;

  // reads
  const truth = s.writesTo === "new" ? s.neu : s.old;
  const tkeys = Array.from(truth.keys());
  for (let i = 0; i < s.cfg.reads && tkeys.length; i++) {
    const id = pick(tkeys);
    const served: Side = s.done || Math.random() * 100 < s.readPct ? "new" : "old";
    if (served === "old" && Math.random() < failP) { s.stats.failed++; continue; }
    const sv = (served === "new" ? s.neu : s.old).get(id);
    if (served !== s.writesTo && sv !== truth.get(id)) {
      s.stats.stale++;
      if (s.stats.stale <= 3) emit(s, `User read row ${id} from the ${served.toUpperCase()} DB and got ${fmt(sv)} instead of ${fmt(truth.get(id))}: a wrong answer served to a real user.`, "bad");
    }
    if (s.shadow && !s.done) {
      const other = (served === "new" ? s.old : s.neu).get(id);
      if (other !== sv) {
        s.stats.shadowMis++;
        if (s.stats.shadowMis <= 3 || s.stats.shadowMis % 50 === 0) emit(s, `Shadow read mismatch on row ${id}: old=${fmt(s.old.get(id))} new=${fmt(s.neu.get(id))}. Logged only; the user still got the old DB's answer.`, "warn");
      }
    }
  }

  // writes
  if (s.pausing) { s.pausing.ticks++; s.pausing.held += s.cfg.writes; }
  else {
    const keys = Array.from((s.writesTo === "old" ? s.old : s.neu).keys());
    for (let i = 0; i < s.cfg.writes; i++) {
      if (s.writesTo === "old" && Math.random() < failP) { s.stats.failed++; continue; }
      appWrite(s, s.writesTo, keys);
    }
  }

  // backfill (insert-if-absent so it never overwrites newer data)
  if (s.snap && !backfillDone(s)) {
    const end = Math.min(s.snap.length, s.cursor + s.cfg.backfill);
    for (let i = s.cursor; i < end; i++) { const [id, v] = s.snap[i]; if (!s.neu.has(id)) s.neu.set(id, transform(s, id, v)); }
    s.cursor = end;
    if (backfillDone(s)) {
      s.backfillDoneAt = s.tick;
      emit(s, s.sync === "cdc" ? `Backfill complete in ${s.tick} ticks. CDC now replays the ${s.queue.length} changes captured since the snapshot.` : "Backfill complete.", "ok");
    }
  }

  // forward CDC (old → new)
  if (s.sync === "cdc" && s.connectorUp && backfillDone(s) && s.queue.length) {
    const batch = s.queue.splice(0, s.cfg.cdcRate);
    for (const c of batch) {
      if (s.writesTo === "new" && s.touchedAfterCut.has(c.id)) {
        s.stats.lost++;
        if (s.stats.lost <= 3) emit(s, `LOST UPDATE: an old change to row ${c.id} arrived after the cutover and overwrote a newer write made in the new DB.`, "bad");
      }
      apply(s.neu, c, transform(s, c.id, c.v));
    }
  }
  // reverse CDC (new → old)
  if (s.reverse && s.connectorUp && s.rqueue.length && !s.done) s.rqueue.splice(0, s.cfg.cdcRate).forEach((c) => apply(s.old, c));
  s.stats.maxLag = Math.max(s.stats.maxLag, s.queue.length);

  // finish or abort a paused cutover
  if (s.pausing) {
    const q = s.pausing.target === "new" ? s.queue : s.rqueue;
    if (q.length === 0) flip(s, s.pausing.target);
    else if (s.pausing.ticks >= PAUSE_LIMIT) {
      const held = s.pausing.held;
      s.stats.maxPause = Math.max(s.stats.maxPause, s.pausing.ticks);
      s.pausing = null;
      emit(s, `Cutover ABORTED: ${q.length} changes still pending after ${PAUSE_LIMIT} ticks. Releasing ${held} held writes to the ${s.writesTo.toUpperCase()} DB. Nothing lost; fix the pipeline and retry.`, "warn");
      const keys = Array.from((s.writesTo === "old" ? s.old : s.neu).keys());
      for (let i = 0; i < held; i++) appWrite(s, s.writesTo, keys);
    }
  }
}

function phaseOf(s: MState) {
  if (s.done) return 6;
  if (s.writesTo === "new") return 5;
  if (s.pausing) return 4;
  if (s.readPct > 0) return 3;
  if (s.shadow) return 2;
  if (s.snap) return 1;
  return 0;
}

/* ── scenarios ── */
const at = (s: MState, tick: number, run: (s: MState) => void) => s.script.push({ at: tick, run });
const say = (text: string, kind: LogLine["kind"] = "info") => (s: MState) => emit(s, text, kind);
const reads = (pct: number) => (s: MState) => { s.readPct = pct; emit(s, `Reads → ${pct}% served by the new DB.`, "info"); };
const shadowOn = (s: MState) => { s.shadow = true; emit(s, "Shadow reads ON: every read is served by the old DB and compared with the new DB in the background.", "info"); };
function happyUntilReads(s: MState) {
  at(s, 1, startBackfill);
  at(s, 32, shadowOn);
  at(s, 36, verify);
  at(s, 38, reads(10));
  at(s, 41, reads(50));
  at(s, 44, reads(100));
}

const SCN: (Scenario & { setup: (s: MState) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Full migration, step by step",
    watch: "Snapshot + backfill (t1–t25) while CDC queues changes → CDC catches up → shadow reads → verification → reads 10/50/100% → short write pause → writes on new with reverse sync → decommission.",
    lesson: "Every step is gradual and reversible; the only write impact is a pause of a tick or two, with zero failed requests and zero data loss.",
    setup: (s) => { happyUntilReads(s); at(s, 48, (x) => cutover(x, "new")); at(s, 58, say("Rollback window: old DB kept current by reverse CDC. In real life this lasts days or weeks.")); at(s, 64, decommission); },
  },
  {
    id: "dual", tag: "failure", title: "App dual-write drifts silently",
    watch: "The app writes to both databases; 5% of second writes fail. Deletes also race the backfill and resurrect rows. Verification at t30 finds missing, extra and wrong rows.",
    lesson: "Dual writes without a transaction drift. Prefer CDC, or add a reconciliation job that repairs differences.",
    setup: (s) => { s.sync = "dual"; s.cfg.dualFail = 5; at(s, 1, startBackfill); at(s, 30, verify); at(s, 31, shadowOn); },
  },
  {
    id: "copy-only", tag: "gotcha", title: "One-time copy, no ongoing sync",
    watch: "The backfill copies a snapshot, but writes after it never reach the new DB. Verification fails and, once reads move, users get stale or missing rows.",
    lesson: "A copy is only a starting point. Something (CDC or dual writes) must carry every change made after the snapshot.",
    setup: (s) => { s.sync = "none"; at(s, 1, startBackfill); at(s, 28, verify); at(s, 30, reads(50)); },
  },
  {
    id: "overload", tag: "scale", title: "Backfill too fast: production slows down",
    watch: "The backfill copies 70 rows per tick. The old DB's load goes above 100% and real users' reads and writes start failing until the backfill finishes.",
    lesson: "Throttle the backfill (and run it off a replica if possible). Watch production latency, not just copy speed.",
    setup: (s) => { s.cfg.backfill = 70; at(s, 1, startBackfill); at(s, 6, say("Old DB is overloaded: throttle the backfill with the slider to stop the failures.", "warn")); },
  },
  {
    id: "flip", tag: "failure", title: "Flip writes without draining the lag",
    watch: "CDC is slow (12/tick for 10 writes/tick), so ~150 changes are still in flight when writes flip at t26. Those old changes then overwrite newer writes: lost updates. Reads moved to 100% while lag was high also return stale rows.",
    lesson: "Pause writes, wait for lag = 0, then flip. Seconds of waiting beat silently lost data.",
    setup: (s) => { s.cutMode = "flip"; s.cfg.writes = 10; s.cfg.cdcRate = 12; at(s, 1, startBackfill); at(s, 24, reads(100)); at(s, 26, (x) => cutover(x, "new")); },
  },
  {
    id: "sequence", tag: "gotcha", title: "Forgot to move the ID sequence",
    watch: "Rows were copied with their IDs, but the new DB's auto-increment counter still starts at 1. Right after cutover, inserts fail with duplicate-key errors.",
    lesson: "Set sequences past the old maximum (plus a gap) before cutover, or use IDs not tied to one database (UUID/Snowflake).",
    setup: (s) => { s.seqSync = false; happyUntilReads(s); at(s, 48, (x) => cutover(x, "new")); },
  },
  {
    id: "bug", tag: "gotcha", title: "Transformer bug caught by shadow reads",
    watch: "The rows → documents transformer writes wrong values for 1 in 7 orders (✗ in the grid), like a DECIMAL turned into a double or a DATETIME shifted by the time zone. Shadow reads flag mismatches while users still get correct answers from the old DB.",
    lesson: "Shadow reads and checksums catch mapping bugs before any user sees new-DB data. Don't move reads until mismatches are zero.",
    setup: (s) => { s.bug = true; at(s, 1, startBackfill); at(s, 32, shadowOn); at(s, 36, verify); at(s, 40, say("Mismatches found: keep reads on the old DB, fix the transformer, re-run the backfill for affected rows.", "warn")); },
  },
  {
    id: "connector", tag: "durability", title: "CDC connector dies during the cutover",
    watch: "Writes pause at t47, but the connector is down so lag can't reach zero. After 8 ticks the cutover aborts and held writes go back to the old DB. The connector recovers and the retry at t62 succeeds. Note the wrong reads: reads were already on the new DB, which went stale while CDC was down.",
    lesson: "Give the write pause a timeout with automatic abort. A failed cutover should be boring, not an outage.",
    setup: (s) => {
      happyUntilReads(s);
      at(s, 46, (x) => { x.connectorUp = false; emit(x, "CDC connector crashed", "bad"); });
      at(s, 47, (x) => cutover(x, "new"));
      at(s, 57, (x) => { x.connectorUp = true; emit(x, "CDC connector restarted from its last log position", "ok"); });
      at(s, 62, (x) => cutover(x, "new"));
    },
  },
  {
    id: "rollback", tag: "durability", title: "Roll back after cutover (reverse sync on)",
    watch: "Writes move to the new DB at t48. A problem shows up and at t56 we roll back. Reverse CDC kept the old DB current, so nothing is lost.",
    lesson: "Keep reverse replication running through the rollback window; rollback becomes a flag flip.",
    setup: (s) => { happyUntilReads(s); at(s, 48, (x) => cutover(x, "new")); at(s, 55, say("p99 latency on the new DB doubled: rolling back.", "warn")); at(s, 56, (x) => cutover(x, "old")); },
  },
  {
    id: "rollback-loss", tag: "failure", title: "Roll back without reverse sync",
    watch: "Same as before, but reverse sync is off. Every row written in the new DB since cutover is missing from the old DB when we roll back.",
    lesson: "Without reverse sync, 'rollback' means data loss, so in practice there is no rollback.",
    setup: (s) => { s.reverse = false; happyUntilReads(s); at(s, 48, (x) => cutover(x, "new")); at(s, 56, (x) => cutover(x, "old")); },
  },
];

export function MigrationPlayground() {
  const ref = useRef<MState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: MState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };

  const ph = phaseOf(s);
  const d = diff(s);
  const ld = oldLoad(s);
  const bfPct = s.snap ? Math.round((s.cursor / s.snap.length) * 100) : 0;
  const realDiff = s.snap && backfillDone(s) && !s.done ? d.missing + d.extra + d.wrong : 0;
  const metrics: Metric[] = [
    { label: "phase", value: PHASES[ph], tone: "accent" },
    { label: "backfill", value: `${bfPct}%` },
    { label: "CDC lag (changes)", value: s.sync === "cdc" ? s.queue.length : "—", tone: s.queue.length > 60 ? "bad" : undefined },
    { label: "old DB load", value: s.done ? "retired" : `${ld}%`, tone: ld > 100 ? "bad" : undefined },
    { label: "failed requests", value: s.stats.failed, tone: s.stats.failed ? "bad" : "ok" },
    { label: "rows differing", value: s.snap && backfillDone(s) && !s.done ? realDiff : "—", tone: realDiff ? "bad" : "ok" },
    { label: "wrong reads to users", value: s.stats.stale, tone: s.stats.stale ? "bad" : "ok" },
    { label: "shadow mismatches", value: s.stats.shadowMis, tone: s.stats.shadowMis ? "accent" : undefined },
    { label: "write pause (ticks)", value: s.pausing ? `${s.pausing.ticks}…` : s.stats.maxPause },
    { label: "lost updates", value: s.stats.lost, tone: s.stats.lost ? "bad" : "ok" },
    { label: "duplicate-key errors", value: s.stats.dup, tone: s.stats.dup ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Migration steps">
        <button className="btn btn-sm" disabled={!!s.snap} onClick={() => act(startBackfill)}>1 · Snapshot + backfill</button>
        <Toggle on={s.shadow} label="2 · Shadow reads (compare, serve old)" onChange={(v) => act((x) => { x.shadow = v; emit(x, v ? "Shadow reads ON" : "Shadow reads OFF", "info"); })} />
        <label className="pg-slider">3 · reads to new <input type="range" min={0} max={100} step={10} value={s.readPct} disabled={s.done} onChange={(e) => act((x) => { x.readPct = +e.target.value; })} /> <b>{s.readPct}%</b></label>
        <button className="btn btn-sm btn-primary" disabled={s.writesTo === "new" || !!s.pausing || s.done} onClick={() => act((x) => cutover(x, "new"))}>4 · Cut over writes → new</button>
        <button className="btn btn-sm" disabled={s.writesTo === "old" || !!s.pausing || s.done} onClick={() => act((x) => cutover(x, "old"))}>↩ Roll back writes → old</button>
        <button className="btn btn-sm" onClick={() => act(verify)}>Run verification</button>
        <button className="btn btn-sm" disabled={s.done} onClick={() => act(decommission)}>5 · Decommission old DB</button>
      </G>
      <G title="How changes reach the new DB">
        <Seg value={s.sync} options={[["cdc", "CDC"], ["dual", "app dual-write"], ["none", "copy only"]]} onChange={(v) => act((x) => { x.sync = v; emit(x, `Sync method: ${v}`, "info"); })} />
        {s.sync === "dual" && <label className="pg-slider">2nd write fails <input type="range" min={0} max={30} value={s.cfg.dualFail} onChange={(e) => act((x) => { x.cfg.dualFail = +e.target.value; })} /> <b>{s.cfg.dualFail}%</b></label>}
        <Seg value={s.cutMode} options={[["drain", "pause & drain"], ["flip", "flip instantly"]]} onChange={(v) => act((x) => { x.cutMode = v; })} />
      </G>
      <G title="Load">
        <label className="pg-slider">app writes <input type="range" min={0} max={20} value={s.cfg.writes} onChange={(e) => act((x) => { x.cfg.writes = +e.target.value; })} /> <b>{s.cfg.writes}/t</b></label>
        <label className="pg-slider">app reads <input type="range" min={0} max={30} value={s.cfg.reads} onChange={(e) => act((x) => { x.cfg.reads = +e.target.value; })} /> <b>{s.cfg.reads}/t</b></label>
        <label className="pg-slider">backfill speed <input type="range" min={5} max={80} step={5} value={s.cfg.backfill} onChange={(e) => act((x) => { x.cfg.backfill = +e.target.value; })} /> <b>{s.cfg.backfill}/t</b></label>
        <label className="pg-slider">CDC apply rate <input type="range" min={1} max={40} value={s.cfg.cdcRate} onChange={(e) => act((x) => { x.cfg.cdcRate = +e.target.value; })} /> <b>{s.cfg.cdcRate}/t</b></label>
      </G>
      <G title="Failures & safety nets">
        <Toggle on={s.connectorUp} label="CDC connectors running" onChange={(v) => act((x) => { x.connectorUp = v; emit(x, v ? "Connector up" : "Connector DOWN", v ? "ok" : "bad"); })} />
        <Toggle on={s.reverse} label="Reverse sync new → old after cutover" onChange={(v) => act((x) => { x.reverse = v; })} />
        <Toggle on={s.seqSync} label="Move ID sequence at cutover" onChange={(v) => act((x) => { x.seqSync = v; })} />
        <Toggle on={s.bug} label="Transformer bug (1 in 7 rows wrong)" onChange={(v) => act((x) => { x.bug = v; })} />
      </G>
    </>
  );

  const syncLabel = s.sync === "cdc" ? (s.connectorUp ? `CDC · lag ${s.queue.length}` : "CDC · DOWN") : s.sync === "dual" ? "App dual-write" : "No sync";
  const stage = [
    { n: "App + router", v: `writes → ${s.pausing ? "PAUSED" : s.writesTo.toUpperCase()} · reads ${s.done ? 100 : s.readPct}% new`, hot: !!s.pausing },
    { n: "MySQL (old)", v: s.done ? "retired" : `${s.old.size} rows · load ${ld}%`, hot: ld > 100 },
    { n: "Sync", v: syncLabel, hot: (s.sync === "cdc" && !s.connectorUp) || s.sync === "none" },
    { n: "Transformer", v: s.bug ? "BUG: wrong values" : "rows → documents OK", hot: s.bug },
    { n: "MongoDB (new)", v: `${s.neu.size} documents`, hot: false },
    { n: "Reverse sync", v: s.done ? "stopped" : s.reverse ? (s.writesTo === "new" ? `lag ${s.rqueue.length}` : "armed") : "OFF", hot: !s.reverse && s.writesTo === "new" },
  ];
  const ids = Array.from({ length: 50 }, (_, i) => 1 + i * 12);
  const pend = new Set((s.writesTo === "old" ? s.queue : s.rqueue).map((c) => c.id));

  return (
    <Shell name="migration" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="mig-steps">
        {PHASES.map((p, i) => <div key={p} className={`mig-step ${i < ph ? "is-done" : ""} ${i === ph ? "is-now" : ""}`}><b>{i}</b><span>{p}</span></div>)}
      </div>
      <div className="gw-pipeline">{stage.map((x) => <div key={x.n} className={`gw-stage ${x.hot ? "is-hot" : ""}`}><b>{x.n}</b><span className="small">{x.v}</span></div>)}</div>
      <div className="mig-bar" title="backfill progress"><span style={{ width: `${bfPct}%` }} /><em>backfill {bfPct}%{s.snap ? ` · ${s.cursor}/${s.snap.length} rows` : " · not started"}</em></div>
      <div className="panel-label">Old vs new (every 12th row)</div>
      <div className="cdc-grid">
        {ids.map((id) => {
          const a = s.old.get(id), b = s.neu.get(id);
          const src = s.writesTo === "old" ? a : b;
          const notCopied = !s.snap || (!backfillDone(s) && id > (s.snap[s.cursor - 1]?.[0] ?? 0));
          let cls: string;
          if (s.done) cls = b == null ? "is-none" : "is-ok";
          else if (a == null && b == null) cls = "is-none";
          else if (a === b) cls = "is-ok";
          else if (pend.has(id)) cls = "is-stale";
          else if (b == null && notCopied) cls = "is-none";
          else if (src == null) cls = "is-extra";
          else cls = "is-missing";
          return <div key={id} className={`cdc-cell ${cls}`} title={`row ${id}: old ${fmt(a)} · new ${fmt(b)}`}><b>{id}</b><span>{s.done ? "—" : fmt(a)}|{fmt(b)}</span></div>;
        })}
      </div>
      <div className="small muted">old | new version · green in sync · amber in flight (CDC lag) · red missing or wrong (✗ = bad transform) · purple extra (e.g. deleted row brought back) · faded not copied yet</div>
    </Shell>
  );
}
