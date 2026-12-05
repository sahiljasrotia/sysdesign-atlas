"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* A 50M-row `users` table behind 20 app pods, 1 tick = 1 minute. The goal is to rename `name` → `full_name`
   (and, separately, widen `id` to BIGINT) while 300K requests/min keep flowing. Pods run code versions:
   v1 uses `name`; v2 writes both columns and reads either one behind a flag; v3 uses only `full_name`.
   DDL needs a metadata lock; a backfill and table copies replicate to read replicas that apply 150K rows/s. */

const ROWS = 50, PODS = 20, REQ = 300, WRITES = 0.2, EDITS = 2, REPL = 150, BF_SAFE = 120, BF_FAST = 5000, COPY_LOCKED = 150, COPY_GHOST = 120;
// ROWS in millions, REQ in thousands/min, EDITS = thousand name edits/min, rates in thousand rows/s

type K = "add" | "deploy" | "backfill" | "verify" | "flip" | "bake" | "drop" | "rename" | "retype";
interface Step { k: K; v?: number; n?: number }
interface Ddl { name: string; run: (s: St) => void }
interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  lockTimeout: boolean; ghost: boolean; throttle: boolean; dualWrite: boolean; bake: boolean;
  pods: number[]; cols: string[]; readNew: boolean; idBig: boolean; filled: number; backfilling: boolean; stale: number;
  deployTo: number | null; copy: { mode: "inplace" | "ghost"; done: number; binlog: number; mins: number } | null;
  longQ: number; waiting: Ddl | null; retry: Ddl | null; blip: boolean; lag: number; plan: Step[]; bakeLeft: number; stepName: string;
  errNow: number; errTotal: number; downtime: number; maxLag: number; p99: number; alan: "orig" | "ok" | "stale"; bfNow: number;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (t: number) => { const m = 14 * 60 + t; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const has = (s: St, c: string) => s.cols.includes(c);

function init(): St {
  return {
    tick: 0, log: [], flags: {}, script: [],
    lockTimeout: true, ghost: true, throttle: true, dualWrite: true, bake: true,
    pods: Array(PODS).fill(1), cols: ["name"], readNew: false, idBig: false, filled: 0, backfilling: false, stale: 0,
    deployTo: null, copy: null, longQ: 0, waiting: null, retry: null, blip: false, lag: 0, plan: [], bakeLeft: 0, stepName: "idle",
    errNow: 0, errTotal: 0, downtime: 0, maxLag: 0, p99: 45, alan: "orig", bfNow: 0,
  };
}

/** Put the table and the fleet back to "before the migration" (used to replay a change with a fix applied). */
function rewind(s: St) {
  Object.assign(s, { pods: Array(PODS).fill(1), cols: ["name"], readNew: false, idBig: false, filled: 0, backfilling: false, stale: 0, deployTo: null, copy: null, waiting: null, retry: null, lag: 0, plan: [], bakeLeft: 0, alan: "orig", stepName: "idle" });
}

function makePlan(s: St): Step[] {
  const head: Step[] = s.dualWrite
    ? [{ k: "add" }, { k: "deploy", v: 2 }, { k: "backfill" }, { k: "verify" }, { k: "flip" }]
    : [{ k: "add" }, { k: "backfill" }, { k: "deploy", v: 2 }, { k: "flip" }];
  const tail: Step[] = s.bake ? [{ k: "deploy", v: 3 }, { k: "bake", n: 2 }, { k: "drop" }] : [{ k: "drop" }, { k: "deploy", v: 3 }];
  return [...head, ...tail];
}

function ddl(s: St, name: string, run: (s: St) => void) {
  if (s.longQ > 0) {
    if (s.lockTimeout) { s.retry = { name, run }; s.blip = true; emit(s, `${name}: waits for the metadata lock held by a long query. lock_timeout = 2s, so it gives up and retries next minute. Traffic waits 2 s at most.`, "warn"); }
    else { s.waiting = { name, run }; emit(s, `${name}: waits for the metadata lock held by the analytics query. Every new query on users now queues behind the waiting ALTER; the connection pool fills in about a second.`, "bad"); }
  } else run(s);
}

const DESC: Record<number, string> = { 1: "uses name", 2: "writes name + full_name, reads behind a flag", 3: "uses only full_name" };

function startStep(s: St, st: Step) {
  const v1 = s.pods.filter((p) => p === 1).length, v2 = s.pods.filter((p) => p === 2).length;
  switch (st.k) {
    case "add":
      s.stepName = "expand: add column";
      ddl(s, "ALTER TABLE users ADD COLUMN full_name", (x) => { x.cols = ["name", "full_name"]; emit(x, "Expand: full_name added as a nullable column with no default: metadata only, no table rewrite.", "ok"); });
      break;
    case "deploy":
      s.stepName = `rolling deploy v${st.v}`; s.deployTo = st.v!;
      emit(s, `Rolling deploy of v${st.v} (${DESC[st.v!]}), 5 pods a minute. Old and new code run side by side until it finishes.`);
      break;
    case "backfill":
      s.stepName = "backfill"; s.backfilling = true;
      emit(s, s.throttle ? "Backfill: copy name → full_name in 5K-row batches, pausing whenever replica lag passes 1 s." : "Backfill: UPDATE users SET full_name = name in 1M-row chunks, as fast as the primary will go.", s.throttle ? "info" : "warn");
      if (v1 > 0) emit(s, `${v1} pods still run v1, which writes only name: edits to rows already copied won't reach full_name.`, "bad");
      break;
    case "verify":
      s.stepName = "verify";
      if (s.stale > 0) emit(s, `Verify: ${Math.round(s.stale).toLocaleString()}K rows differ between name and full_name.`, "bad");
      else emit(s, "Verify: chunk checksums of name and full_name match across all 50M rows.", "ok");
      break;
    case "flip":
      s.stepName = "switch reads"; s.readNew = true;
      emit(s, "Feature flag: reads now come from full_name.", "ok");
      if (s.stale > 0) emit(s, `${(s.stale * 1000).toLocaleString()} users now see an old name: edits made by v1 pods after their row was copied never reached full_name.`, "bad");
      break;
    case "bake":
      s.stepName = "bake period"; s.bakeLeft = st.n!;
      emit(s, "All pods run v3. Keep name for a bake period (7 days, shortened here) so rolling back to v2 stays possible.");
      break;
    case "drop":
      s.stepName = "contract: drop column";
      ddl(s, "ALTER TABLE users DROP COLUMN name", (x) => {
        x.cols = ["full_name"];
        if (v1 + v2 > 0) emit(x, `Contract: name dropped while ${v1 + v2} pods still run code that writes it. Every write from those pods fails.`, "bad");
        else emit(x, "Contract: name dropped. No running code references it.", "ok");
      });
      break;
    case "rename":
      s.stepName = "rename in place";
      ddl(s, "ALTER TABLE users RENAME COLUMN name TO full_name", (x) => { x.cols = ["full_name"]; x.filled = ROWS; x.readNew = true; emit(x, "Column renamed in place (instant). Every pod still on v1 queries name, which no longer exists.", "bad"); });
      break;
    case "retype":
      s.stepName = "widen id to BIGINT";
      if (s.ghost) { s.copy = { mode: "ghost", done: 0, binlog: 0, mins: 0 }; emit(s, "gh-ost creates _users_gho with id BIGINT, copies rows in chunks (throttled on replica lag) and tails the binlog to apply writes made meanwhile."); }
      else ddl(s, "ALTER TABLE users MODIFY id BIGINT", (x) => { x.copy = { mode: "inplace", done: 0, binlog: 0, mins: 0 }; emit(x, "In-place ALTER rebuilds the table with the COPY algorithm: reads continue, but writes are blocked until all 50M rows are rewritten.", "bad"); });
      break;
  }
}

function step(s: St) {
  s.tick++;
  s.blip = false;

  /* long query and DDL waiting on the metadata lock */
  if (s.longQ > 0) {
    s.longQ--;
    if (s.longQ === 0) {
      emit(s, "The analytics query finishes and releases its lock.");
      if (s.waiting) { const w = s.waiting; s.waiting = null; emit(s, `${w.name} finally gets the lock and runs in milliseconds; the queue drains.`, "warn"); w.run(s); }
    }
  }
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (s.retry) {
    const r = s.retry;
    if (s.longQ > 0) s.blip = true;
    else { s.retry = null; emit(s, `${r.name}: retry gets the lock immediately.`, "ok"); r.run(s); }
  }

  /* rolling deploy */
  if (s.deployTo != null) {
    let moved = 0;
    for (let i = 0; i < PODS && moved < 5; i++) if (s.pods[i] !== s.deployTo) { s.pods[i] = s.deployTo; moved++; }
    if (s.pods.every((p) => p === s.deployTo)) { emit(s, `All ${PODS} pods run v${s.deployTo}.`, "ok"); s.deployTo = null; }
  }

  /* backfill */
  s.bfNow = 0;
  let applySec = 0;
  if (s.backfilling) {
    const rate = s.throttle ? (s.lag > 1 ? 0 : BF_SAFE) : BF_FAST;
    if (rate === 0) once(s, "throttle", "Replica lag > 1 s: the backfill pauses until replicas catch up.", "info");
    const rows = Math.min(ROWS - s.filled, (rate * 60) / 1000);
    s.filled += rows; s.bfNow = rate; applySec += (rows * 1000) / REPL;
    if (s.filled >= ROWS - 1e-9) { s.filled = ROWS; s.backfilling = false; emit(s, "Backfill complete: every row has full_name.", "ok"); }
  }
  /* edits from v1 pods to rows that were already copied go stale */
  const v1Frac = s.pods.filter((p) => p === 1).length / PODS;
  if (has(s, "name") && has(s, "full_name") && s.filled > 0 && v1Frac > 0) s.stale += EDITS * v1Frac * (s.filled / ROWS);
  if (s.alan === "orig" && has(s, "name") && has(s, "full_name") && s.filled / ROWS >= 0.6) s.alan = v1Frac > 0 ? "stale" : "ok";

  /* table copy (type change) */
  if (s.copy) {
    const c = s.copy;
    const rate = c.mode === "inplace" ? COPY_LOCKED : s.lag > 1 ? 0 : COPY_GHOST;
    const rows = Math.min(ROWS - c.done, (rate * 60) / 1000);
    c.done += rows; c.mins++;
    if (c.mode === "ghost") { c.binlog += REQ * WRITES * 1000; applySec += (rows * 1000) / REPL; }
    if (c.mode === "inplace" && c.mins === 1) emit(s, "Writes to users are blocked: signups, profile edits and logins that update last_seen all time out.", "bad");
    if (c.done >= ROWS - 1e-9) {
      s.copy = null; s.idBig = true;
      if (c.mode === "inplace") {
        emit(s, `The ALTER finishes after ${c.mins} minutes of blocked writes. On a 2-billion-row table it would take hours.`, "bad");
        s.lag += c.mins * 60;
        emit(s, `Replicas now replay the same ALTER serially and fall ~${c.mins} minutes behind.`, "bad");
      } else {
        emit(s, `Copy done; ${c.binlog.toLocaleString()} binlog events applied to the shadow table. Cutover: one atomic RENAME swaps users and _users_gho in under a second. Writes never stopped.`, "ok");
      }
    }
  }
  s.lag = Math.max(0, s.lag + applySec - 60);
  s.maxLag = Math.max(s.maxLag, s.lag);
  if (s.lag > 30) once(s, "lag", `Replica lag ${Math.round(s.lag)} s: replicas serve minutes-old data (users don't see their own edits) and a failover now would lose writes.`, "bad");

  /* bake */
  if (s.bakeLeft > 0) { s.bakeLeft--; if (s.bakeLeft === 0) emit(s, "Bake period over: no rollback needed."); }

  /* plan */
  const busy = s.deployTo != null || s.backfilling || s.waiting || s.retry || s.copy || s.bakeLeft > 0;
  if (!busy) {
    if (s.plan.length) startStep(s, s.plan.shift()!);
    else if (s.stepName !== "idle" && s.stepName !== "done") { s.stepName = "done"; emit(s, `Migration finished. ${s.downtime ? `${s.downtime} minute(s) with errors.` : "Zero failed requests."}${s.maxLag > 5 ? ` Replicas fell up to ${Math.round(s.maxLag)} s behind.` : ""}${s.stale > 0 && s.readNew ? ` ${Math.round(s.stale * 1000).toLocaleString()} users see a stale name.` : ""}`, s.downtime || s.maxLag > 5 || (s.stale > 0 && s.readNew) ? "bad" : "ok"); }
  }

  /* traffic */
  const perPod = REQ / PODS;
  let err = 0;
  if (s.waiting) err = REQ;
  else {
    for (const v of s.pods) {
      const readCol = v === 1 ? "name" : v === 3 ? "full_name" : s.readNew ? "full_name" : "name";
      const writeCols = v === 1 ? ["name"] : v === 3 ? ["full_name"] : ["name", "full_name"];
      const readOk = has(s, readCol), writeOk = writeCols.every((c) => has(s, c));
      err += perPod * (readOk ? (writeOk ? 0 : WRITES) : 1);
    }
    if (s.copy?.mode === "inplace") err = Math.min(REQ, err + REQ * WRITES);
  }
  s.errNow = err; s.errTotal += err;
  if (err / REQ > 0.01) s.downtime++;
  s.p99 = s.waiting || s.copy?.mode === "inplace" ? 30000 : s.blip ? 2050 : err > 0 ? 45 : s.bfNow > 1000 ? 420 : s.copy || s.bfNow ? 60 : 45;
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });
const before = (x: St) => emit(x, `Before: ${x.downtime} minute(s) with errors, ${Math.round(x.errTotal).toLocaleString()}K failed requests, max replica lag ${Math.round(x.maxLag)} s, ${Math.round(x.stale).toLocaleString()}K rows out of sync.`, x.downtime || x.maxLag > 5 || x.stale > 0 ? "bad" : "info");
const replay = (x: St) => { before(x); rewind(x); x.errTotal = 0; x.downtime = 0; x.maxLag = 0; x.flags = {}; };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Rename a column with expand/contract",
    watch: "Rename name → full_name on a live 50M-row table with 20 pods serving 300K requests a minute. Expand (add the new column), deploy code that writes both, backfill in throttled batches, verify, switch reads behind a flag, deploy code that uses only the new column, wait, then contract (drop the old one). Watch the pods change version and the sample rows fill in; failed requests stay at zero. (1 tick = 1 minute.)",
    lesson: "Every step is backward compatible with the code that's running, so each one is safe and reversible.",
    setup: (s) => { at(s, 1, (x) => { x.plan = makePlan(x); }); },
  },
  {
    id: "inplace", tag: "failure", title: "Rename in place",
    watch: "At 14:02 the column is renamed directly and v3 (which reads full_name) is deployed right after. For the four minutes the rolling deploy takes, every pod still on v1 fails every request. At 14:12 the clock is rewound and the same rename is done with expand/contract.",
    lesson: "During a rolling deploy old and new code run together; the schema must work for both.",
    setup: (s) => {
      at(s, 2, (x) => { x.plan = [{ k: "rename" }, { k: "deploy", v: 3 }]; });
      fix(s, 12, "Rewind. Same rename with expand/contract.", (x) => { replay(x); x.plan = makePlan(x); });
    },
  },
  {
    id: "mdl", tag: "gotcha", title: "A fast ALTER causes an outage",
    watch: "Adding a nullable column is instant, but it still needs a brief exclusive metadata lock. At 14:02 an 8-minute analytics query starts reading users; at 14:03 the ALTER queues behind it, and every normal query then queues behind the ALTER. The site is down until the analytics query ends. At 14:14 the same happens with lock_timeout = 2s and retries.",
    lesson: "Set a short lock timeout on DDL and retry, so a waiting ALTER never blocks traffic.",
    setup: (s) => {
      s.lockTimeout = false;
      at(s, 2, (x) => { x.longQ = 8; emit(x, "An analytics job starts an 8-minute query on users.", "warn"); });
      at(s, 3, (x) => { x.plan = [{ k: "add" }]; });
      fix(s, 14, "Rewind. DDL now runs with lock_timeout = 2s and retries every minute.", (x) => { replay(x); x.lockTimeout = true; });
      at(s, 15, (x) => { x.longQ = 8; emit(x, "The analytics job starts its 8-minute query again.", "warn"); });
      at(s, 16, (x) => { x.plan = [{ k: "add" }]; });
    },
  },
  {
    id: "rewrite", tag: "scale", title: "Widening id to BIGINT",
    watch: "user ids are approaching 2.1 billion, the INT limit, so id must become BIGINT. That's a full table rewrite. At 14:02 a plain ALTER rebuilds the table and blocks writes until it's done, then replicas replay it and fall behind. At 14:14 the same change runs through gh-ost: a shadow table, chunked copy, binlog catch-up and an atomic rename.",
    lesson: "For changes that rewrite a big table, copy to a shadow table online and swap it in.",
    setup: (s) => {
      s.ghost = false;
      at(s, 2, (x) => { x.plan = [{ k: "retype" }]; });
      fix(s, 14, "Rewind. Table rewrites go through gh-ost.", (x) => { replay(x); x.ghost = true; });
      at(s, 15, (x) => { x.plan = [{ k: "retype" }]; });
    },
  },
  {
    id: "backfill", tag: "scale", title: "An unthrottled backfill",
    watch: "The column and dual-write code are in place; at 14:02 the backfill runs as fast as the primary allows. The primary copes, but replicas apply 150K rows/s and fall ~5 minutes behind: users don't see their own edits and a failover would lose data. At 14:12 the backfill runs in 5K-row batches that pause whenever lag passes 1 s.",
    lesson: "Throttle backfills on replica lag, not on how fast the primary can go.",
    setup: (s) => {
      s.throttle = false;
      const ready = (x: St) => { x.cols = ["name", "full_name"]; x.pods = Array(PODS).fill(2); };
      ready(s);
      at(s, 2, (x) => { x.plan = [{ k: "backfill" }]; });
      fix(s, 12, "Rewind. Backfill throttled on replica lag.", (x) => { replay(x); ready(x); x.throttle = true; });
      at(s, 13, (x) => { x.plan = [{ k: "backfill" }]; });
    },
  },
  {
    id: "missed", tag: "durability", title: "Backfill before dual writes",
    watch: "The team backfills first and deploys dual-write code afterwards. Users keep editing their profiles on v1 pods, which only write name, so rows copied earlier go stale (watch Alan Turing's row). Reads switch to full_name at 14:13 and thousands of users see an old name. At 14:18 the rename is replayed with dual writes deployed before the backfill and a verification step.",
    lesson: "Start writing both columns before you copy, then verify before switching reads.",
    setup: (s) => {
      s.dualWrite = false;
      at(s, 1, (x) => { x.plan = makePlan(x).slice(0, 4); });
      fix(s, 18, "Rewind. Dual-write code first, then backfill, then verify.", (x) => { replay(x); x.dualWrite = true; x.plan = makePlan(x).slice(0, 5); });
    },
  },
  {
    id: "early", tag: "failure", title: "Contract too early",
    watch: "The backfill is done and all pods run v2. Reads switch to full_name, and the team drops name straight away, before deploying v3. v2 pods still write name, so every write fails until v3 rolls out. At 14:12 the clock is rewound: v3 rolls out first, the old column stays for a bake period, then it's dropped with nothing referencing it.",
    lesson: "Contract only after no running code (and no rollback target) uses the old column.",
    setup: (s) => {
      s.bake = false;
      const ready = (x: St) => { x.cols = ["name", "full_name"]; x.pods = Array(PODS).fill(2); x.filled = ROWS; x.alan = "ok"; };
      ready(s);
      at(s, 1, (x) => { x.plan = [{ k: "verify" }, { k: "flip" }, { k: "drop" }, { k: "deploy", v: 3 }]; });
      fix(s, 12, "Rewind. v3 everywhere, bake period, then drop.", (x) => { replay(x); ready(x); x.bake = true; x.plan = [{ k: "verify" }, { k: "flip" }, { k: "deploy", v: 3 }, { k: "bake", n: 2 }, { k: "drop" }]; });
    },
  },
];

const SAMPLE = [
  { id: 1042, name: "Ada Lovelace", pos: 0.1 },
  { id: 2077, name: "Grace Hopper", pos: 0.3 },
  { id: 3301, name: "Alan Turing", pos: 0.5 },
  { id: 4410, name: "Edsger Dijkstra", pos: 0.9 },
];

export function SchemaPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "users: 50M rows. 20 pods on v1, 300K requests/min.", "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { lockTimeout: o.lockTimeout, ghost: o.ghost, throttle: o.throttle, dualWrite: o.dualWrite, bake: o.bake });
    hello(n); ref.current = n; setActive(null); force();
  };

  const count = (v: number) => s.pods.filter((p) => p === v).length;
  const pct = (s.errNow / REQ) * 100;
  const copyPct = s.copy ? (s.copy.done / ROWS) * 100 : null;
  const metrics: Metric[] = [
    { label: "failed requests/min", value: s.errNow ? `${Math.round(s.errNow)}K (${pct.toFixed(0)}%)` : "0", tone: s.errNow ? "bad" : "ok" },
    { label: "minutes with errors", value: `${s.downtime}`, tone: s.downtime ? "bad" : "ok" },
    { label: "p99 latency", value: s.p99 >= 30000 ? "timeout" : s.p99 >= 1000 ? `${(s.p99 / 1000).toFixed(1)} s` : `${s.p99} ms`, tone: s.p99 > 1000 ? "bad" : "ok" },
    { label: "replica lag", value: `${s.lag < 10 ? s.lag.toFixed(1) : Math.round(s.lag)} s`, tone: s.lag > 5 ? "bad" : "ok" },
    { label: copyPct != null ? (s.copy!.mode === "ghost" ? "gh-ost copy" : "ALTER rebuild") : "backfill", value: copyPct != null ? `${copyPct.toFixed(0)}%` : `${((s.filled / ROWS) * 100).toFixed(0)}%${s.backfilling && s.throttle && s.lag > 1 ? " (paused: lag)" : ""}` },
    { label: "rows out of sync", value: s.stale ? `${Math.round(s.stale).toLocaleString()}K` : "0", tone: s.stale ? "bad" : "ok" },
    { label: "pods by version", value: [1, 2, 3].filter((v) => count(v)).map((v) => `v${v}×${count(v)}`).join(" · ") },
    { label: `columns · id ${s.idBig ? "BIGINT" : "INT"}`, value: s.cols.join(" + ") },
  ];

  const controls = (
    <>
      <G title="Guardrails">
        <Toggle on={s.lockTimeout} label="DDL lock_timeout 2s + retry" onChange={(v) => act((x) => { x.lockTimeout = v; })} />
        <Toggle on={s.ghost} label="Rewrites via gh-ost (shadow table)" onChange={(v) => act((x) => { x.ghost = v; })} />
        <Toggle on={s.throttle} label="Backfill in batches, throttle on lag" onChange={(v) => act((x) => { x.throttle = v; })} />
        <Toggle on={s.dualWrite} label="Dual-write before backfill + verify" onChange={(v) => act((x) => { x.dualWrite = v; })} />
        <Toggle on={s.bake} label="Contract after v3 + bake period" onChange={(v) => act((x) => { x.bake = v; })} />
      </G>
      <G title="Run">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => act((x) => { rewind(x); x.plan = makePlan(x); })}>Rename (expand/contract)</button>
          <button className="btn btn-sm" onClick={() => act((x) => { rewind(x); x.plan = [{ k: "rename" }, { k: "deploy", v: 3 }]; })}>Rename in place</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.idBig = false; x.plan.push({ k: "retype" }); })}>Widen id to BIGINT</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.longQ = 8; emit(x, "An 8-minute analytics query starts.", "warn"); })}>Long analytics query</button>
        </div>
      </G>
    </>
  );

  const podColor = (v: number) => (v === 3 ? "var(--accent)" : v === 2 ? "var(--warn)" : "var(--muted)");
  const podFails = (v: number) => {
    if (s.waiting) return true;
    const readCol = v === 1 ? "name" : v === 3 ? "full_name" : s.readNew ? "full_name" : "name";
    const writeCols = v === 1 ? ["name"] : v === 3 ? ["full_name"] : ["name", "full_name"];
    return !has(s, readCol) || !writeCols.every((c) => has(s, c));
  };
  const cell = (r: (typeof SAMPLE)[number], col: "name" | "full_name") => {
    const nameNow = r.id === 3301 && s.alan !== "orig" ? "Alan M. Turing" : r.name;
    if (col === "name") return nameNow;
    if (s.filled / ROWS < r.pos) return <span className="muted">NULL</span>;
    if (r.id === 3301 && s.alan === "stale") return <span style={{ color: "var(--bad)" }}>Alan Turing (stale)</span>;
    return nameNow;
  };
  const lagPct = Math.min(100, (s.lag / 300) * 100);
  return (
    <Shell name="schema" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>step</em><b>{s.stepName}</b></span>
        <span><em>reads from</em><b>{has(s, "full_name") && (s.readNew || !has(s, "name")) ? "full_name" : "name"}</b></span>
        <span><em>long query</em><b>{s.longQ > 0 ? `${s.longQ} min left` : "none"}</b></span>
      </div>
      <div className="sim-label">App pods (grey v1 · amber v2 dual-write · blue v3) · red = failing</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {s.pods.map((v, i) => {
          const bad = podFails(v);
          return (
            <span key={i} className="small sim-mono" style={{ padding: "2px 6px", borderRadius: 6, border: `2px solid ${bad ? "var(--bad)" : podColor(v)}`, color: bad ? "var(--bad)" : "var(--text)", background: "var(--panel)" }}>v{v}</span>
          );
        })}
      </div>
      <div className="sim-label">users table ({s.idBig ? "id BIGINT" : "id INT"})</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead>
            <tr>
              <th>id</th>
              {has(s, "name") && <th>name</th>}
              {has(s, "full_name") && <th>full_name</th>}
            </tr>
          </thead>
          <tbody>
            {SAMPLE.map((r) => (
              <tr key={r.id}>
                <td className="sim-mono">{r.id}</td>
                {has(s, "name") && <td>{cell(r, "name")}</td>}
                {has(s, "full_name") && <td>{cell(r, "full_name")}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sim-grid cols-3">
        <div className={`sim-card ${s.waiting ? "is-down" : s.retry ? "is-warn" : ""}`}>
          <span className="small strong">Metadata lock</span>
          <span className="small muted">{s.waiting ? `${s.waiting.name.split(" ").slice(0, 4).join(" ")}… waiting; all queries queued` : s.retry ? "ALTER gave up after 2 s; retrying" : s.longQ > 0 ? "shared, held by analytics query" : "free"}</span>
        </div>
        <div className={`sim-card ${s.copy?.mode === "inplace" ? "is-down" : s.copy ? "is-ok" : s.backfilling ? "is-ok" : "is-off"}`}>
          <span className="small strong">{s.copy ? (s.copy.mode === "ghost" ? "gh-ost shadow copy" : "In-place rebuild (writes blocked)") : "Backfill"}</span>
          <span className="sim-bar"><span style={{ width: `${copyPct ?? (s.filled / ROWS) * 100}%` }} /><em>{(copyPct ?? (s.filled / ROWS) * 100).toFixed(0)}%</em></span>
        </div>
        <div className={`sim-card ${s.lag > 5 ? "is-down" : ""}`}>
          <span className="small strong">Read replicas</span>
          <span className={`sim-bar ${s.lag > 5 ? "is-bad" : ""}`}><span style={{ width: `${lagPct}%` }} /><em>lag {Math.round(s.lag)} s</em></span>
        </div>
      </div>
    </Shell>
  );
}
