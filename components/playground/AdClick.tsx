"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Ad click aggregation for billing. 1 tick = 10 s. Each tick ~600 sampled clicks (each = 100 real clicks,
   so ~6K clicks/s) on 8 ads. Clicks have an event time and a network delay (most arrive within seconds,
   a few minutes late from offline phones); some are retried (same clickId) and a click farm can add fraud.
   They're logged (server-side before the redirect, or by a browser beacon), land in Kafka, and 4 keyed
   stream tasks count them in 1-minute windows (event time + watermark, or processing time), dedupe,
   filter fraud, checkpoint every 30 s and write (ad, minute) rows to the OLAP store (append or idempotent
   upsert). Billing is compared with the truth: every real, unique, non-fraud click by the minute it happened. */

const P = 4, CAP = 600, BASE = 600, SCALE = 100, CK = 3, LATE = 300;
const ADS = ["Acme running shoes", "CloudBank savings", "PixelPhone 9", "Sunny Air flights", "FreshBox meals", "ZenFit app", "GoCar rentals", "Big Game spot"];
const WTS = [0.22, 0.18, 0.16, 0.13, 0.11, 0.09, 0.07, 0.04];
const HOT = 7, VICTIM = 0, HOT_EXTRA = 900, BOT_EXTRA = 150;

interface Ev { id: number; ad: number; et: number; arr: number; fraud: boolean }
interface TaskState { off: number; maxEt: number; win: Map<string, number>; emitted: Map<string, number>; seen: Map<number, number> }
interface Task extends TaskState { log: Ev[]; load: number }
interface Row { val: number; parts: Map<number, number>; recon: boolean }

interface St {
  tick: number; log: LogLine[]; seed: number; nextId: number;
  path: "server" | "beacon"; dedupe: boolean; filter: boolean; windowing: "event" | "processing"; bound: number; lateness: "update" | "drop"; sink: "upsert" | "append"; salt: boolean;
  hot: boolean; bots: boolean; down: boolean;
  tasks: Task[]; pending: Ev[]; lake: Ev[]; truth: Map<string, number>; sinkRows: Map<string, Row>; ckpt: { t: number; tasks: TaskState[] } | null;
  share: Map<number, number>; salted: Set<number>; dropped: number; lost: number; dupCounted: number; fraudCounted: number; replays: number;
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (sec: number) => { const x = Math.max(0, Math.floor(sec)); return `12:${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
const fmt = (n: number) => { const x = Math.round(n * SCALE); return x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `${(x / 1e3).toFixed(1)}K` : `${x}`; };
const key = (ad: number, m: number) => `${ad}|${m}`;
const newTask = (): Task => ({ log: [], off: 0, maxEt: 0, win: new Map(), emitted: new Map(), seen: new Map(), load: 0 });
const snap = (t: TaskState): TaskState => ({ off: t.off, maxEt: t.maxEt, win: new Map(t.win), emitted: new Map(t.emitted), seen: new Map(t.seen) });

function init(seed = 21): St {
  return {
    tick: 0, log: [], seed, nextId: 1,
    path: "server", dedupe: true, filter: true, windowing: "event", bound: 30, lateness: "update", sink: "upsert", salt: true, hot: false, bots: false, down: false,
    tasks: Array.from({ length: P }, newTask), pending: [], lake: [], truth: new Map(), sinkRows: new Map(), ckpt: null,
    share: new Map(), salted: new Set(), dropped: 0, lost: 0, dupCounted: 0, fraudCounted: 0, replays: 0, flags: {}, script: [],
  };
}

const route = (s: St, e: Ev) => (s.salt && (s.share.get(e.ad) ?? 0) > 0.45 ? e.id % P : e.ad % P);
const watermark = (s: St, t: Task, now: number) => (s.windowing === "event" ? t.maxEt - s.bound : now);
const globalWm = (s: St) => Math.min(...s.tasks.map((t) => watermark(s, t, s.tick * 10)));

function write(s: St, p: number, k: string, count: number, prev: number) {
  const r = s.sinkRows.get(k) ?? { val: 0, parts: new Map<number, number>(), recon: false };
  s.sinkRows.set(k, r);
  if (r.recon) return; // the batch recount is authoritative for this row
  r.parts.set(p, count);
  if (s.sink === "upsert") r.val = [...r.parts.values()].reduce((a, b) => a + b, 0);
  else r.val += count - prev;
}

function reconcile(s: St) {
  const now = s.tick * 10, exact = new Map<string, number>(), seen = new Set<number>();
  let dups = 0, fraud = 0;
  for (const e of s.lake) {
    if (seen.has(e.id)) { dups++; continue; } seen.add(e.id);
    if (e.fraud) { fraud++; continue; }
    const k = key(e.ad, Math.floor(e.et / 60)); exact.set(k, (exact.get(k) ?? 0) + 1);
  }
  let rows = 0, diff = 0;
  const last = Math.floor((now - 60) / 60);
  for (let m = 0; m < last; m++) for (let a = 0; a < ADS.length; a++) {
    const k = key(a, m), v = exact.get(k) ?? 0, r = s.sinkRows.get(k) ?? { val: 0, parts: new Map<number, number>(), recon: false };
    if (r.val !== v) { rows++; diff += r.val - v; }
    r.val = v; r.recon = true; s.sinkRows.set(k, r);
  }
  emit(s, `Reconciliation: recounted every closed minute from the raw clicks in the lake (dedupe by clickId, full fraud model, event time). Rewrote ${rows} rows (${diff >= 0 ? "-" : "+"}${fmt(Math.abs(diff))} clicks).${s.lost ? ` It can't restore the ${fmt(s.lost)} clicks that never reached Kafka.` : ""}`, "ok");
}

function crash(s: St) {
  if (!s.ckpt) return;
  const now = s.tick * 10;
  let rewrite = 0;
  s.tasks.forEach((t, i) => { const c = s.ckpt!.tasks[i]; for (const [k, v] of t.emitted) if (c.emitted.get(k) !== v) rewrite++; Object.assign(t, snap(c)); });
  s.replays += rewrite;
  emit(s, `Stream job crashed at ${clock(now)}. Restored the checkpoint from ${clock(s.ckpt.t * 10)} and replaying Kafka from its offsets. ${rewrite} (ad, minute) rows written since then will be written again: ${s.sink === "append" ? "the append sink adds them a second time (double billing)." : "the upsert overwrites each row with the same count, so nothing is double-counted."}`, s.sink === "append" ? "bad" : "ok");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick, now = t * 10, start = now - 10;

  // 1. clicks happen
  const wts = WTS.slice(); const gen: number[] = [];
  const n = BASE;
  const pick = () => { let r = rnd(s), a = 0; while (a < wts.length - 1 && r >= wts[a]) { r -= wts[a]; a++; } return a; };
  const counts = new Map<number, number>();
  const make = (ad: number, fraud: boolean) => {
    const id = s.nextId++, et = start + rnd(s) * 10;
    const r = rnd(s), delay = fraud ? rnd(s) * 3 : r < 0.8 ? rnd(s) * 3 : r < 0.95 ? 3 + rnd(s) * 22 : r < 0.99 ? 25 + rnd(s) * 35 : 60 + rnd(s) * 220;
    counts.set(ad, (counts.get(ad) ?? 0) + 1);
    if (!fraud) { const k = key(ad, Math.floor(et / 60)); s.truth.set(k, (s.truth.get(k) ?? 0) + 1); }
    if (s.path === "beacon" && !fraud && rnd(s) < 0.07) { s.lost++; return; }
    s.pending.push({ id, ad, et, arr: et + delay, fraud });
    if (rnd(s) < 0.06) s.pending.push({ id, ad, et, arr: et + delay + 1 + rnd(s) * 14, fraud }); // retry: same clickId
  };
  for (let i = 0; i < n; i++) gen.push(pick());
  for (const a of gen) make(a, false);
  if (s.hot) for (let i = 0; i < HOT_EXTRA; i++) make(HOT, false);
  if (s.bots) for (let i = 0; i < BOT_EXTRA; i++) make(VICTIM, true);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  s.share = new Map([...counts].map(([a, c]) => [a, c / total]));
  for (const a of [...s.salted]) if (!s.salt || (s.share.get(a) ?? 0) <= 0.45) s.salted.delete(a);
  if (s.salt) for (const [a, sh] of s.share) if (sh > 0.45 && !s.salted.has(a)) {
    s.salted.add(a);
    emit(s, `"${ADS[a]}" is ${Math.round(sh * 100)}% of clicks: salting its key across ${P} tasks (by clickId, so retries still meet their original); a second stage sums the partial counts per (ad, minute).`, "ok");
    // unprocessed records for the hot key are re-shuffled to the salted tasks
    const moved: Ev[] = [];
    s.tasks.forEach((tk) => { const rest = tk.log.slice(tk.off); tk.log = tk.log.slice(0, tk.off).concat(rest.filter((e) => e.ad !== a)); moved.push(...rest.filter((e) => e.ad === a)); });
    for (const e of moved) s.tasks[e.id % P].log.push(e);
  }

  // 2. arrived clicks land in Kafka (and the raw lake)
  const inflow = new Array(P).fill(0);
  const keep: Ev[] = [];
  for (const e of s.pending) {
    if (e.arr < now) { const p = route(s, e); s.tasks[p].log.push(e); s.lake.push(e); inflow[p]++; } else keep.push(e);
  }
  s.pending = keep;

  // 3. stream tasks: dedupe, filter, window, fire
  const droppedBefore = s.dropped;
  s.tasks.forEach((tk, p) => {
    tk.load = Math.round((inflow[p] / CAP) * 100);
    if (s.down) return;
    let budget = CAP;
    while (budget > 0 && tk.off < tk.log.length) {
      const e = tk.log[tk.off++]; budget--;
      if (s.filter && e.fraud && e.id % 100 < 85) continue;
      if (s.dedupe) { if (tk.seen.has(e.id)) continue; tk.seen.set(e.id, e.et); }
      else if (tk.seen.has(e.id)) s.dupCounted++; else tk.seen.set(e.id, e.et);
      const procMin = Math.floor((now - 1) / 60);
      const m = s.windowing === "event" ? Math.floor(e.et / 60) : procMin;
      if (s.windowing === "event") {
        const wm = watermark(s, tk, now), allowed = s.lateness === "update" ? LATE : 0;
        if ((m + 1) * 60 <= wm - allowed) { s.dropped++; continue; }
      }
      if (e.fraud) s.fraudCounted++;
      const k = key(e.ad, m);
      tk.win.set(k, (tk.win.get(k) ?? 0) + 1);
      tk.maxEt = Math.max(tk.maxEt, e.et);
    }
    const wm = watermark(s, tk, now);
    for (const [k, c] of tk.win) {
      const m = Number(k.split("|")[1]);
      if ((m + 1) * 60 <= wm) { const prev = tk.emitted.get(k) ?? 0; if (prev !== c) { write(s, p, k, c, prev); tk.emitted.set(k, c); } }
      if ((m + 1) * 60 <= wm - LATE - 60) { tk.win.delete(k); tk.emitted.delete(k); }
    }
    for (const [id, et] of tk.seen) if (et < tk.maxEt - 900) tk.seen.delete(id); else break;
  });

  // 4. checkpoint every 30 s
  if (!s.down && t % CK === 0) s.ckpt = { t, tasks: s.tasks.map(snap) };

  // narration
  const maxLoad = Math.max(...s.tasks.map((x) => x.load));
  if (maxLoad > 100) once(s, `hot-${s.salt}`, `Task ${s.tasks.findIndex((x) => x.load === maxLoad)} gets ${maxLoad}% of what it can process ("${ADS[HOT]}" and every ad sharing its key range): its backlog grows, its watermark stalls, and the dashboard waits for the slowest task.`, "bad");
  if (s.dupCounted > 20) once(s, "dups", "Dedupe is off: client and redirect retries resend the same clickId, and each copy is counted: ~6% over-billing.", "bad");
  if (s.lost > 50) once(s, "beacon", "Browser beacon: ~7% of clicks never reach Kafka (tab closed before the beacon fired, ad blockers, flaky mobile networks). They're unbilled, and no downstream job can bring them back.", "bad");
  if (s.dropped - droppedBefore > 0 && s.dropped > 30) once(s, `drop-${s.bound}-${s.lateness}`, `Watermark ${s.bound} s, ${s.lateness === "drop" ? "no allowed lateness" : "5 min allowed lateness"}: clicks arriving after their minute closed are dropped. ${fmt(s.dropped)} clicks so far will never be billed.`, "bad");
  if (s.fraudCounted > 200) once(s, `fraud-${s.filter}`, s.filter ? `The in-stream filter catches most bot clicks (IP/device rates, no prior impression); ~15% still get through until the batch fraud model runs.` : `Click farm: ${fmt(BOT_EXTRA)} bot clicks every 10 s on "${ADS[VICTIM]}", all billed to the advertiser.`, s.filter ? "warn" : "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Billing-grade click counts",
    watch: "Clicks are logged by the redirect server before the 302, land in Kafka, and 4 stream tasks count them per (ad, minute) by event time. A 30 s watermark closes each minute; stragglers up to 5 min late update the row. Retries are deduped by clickId, bots filtered, state checkpointed, and rows upserted. Billed matches the truth.",
    lesson: "Log server-side, window on event time with a watermark, dedupe, checkpoint, and write idempotently.",
    setup: () => {},
  },
  {
    id: "beacon", tag: "gotcha", title: "Logging clicks from the browser",
    watch: "Clicks are reported by a JavaScript beacon after the user leaves the page. ~7% never arrive: closed tabs, ad blockers, bad networks. The advertiser is under-billed and nothing downstream can know. At 12:03:00 clicks go through a redirect server that logs to Kafka before sending the user on.",
    lesson: "The click must be recorded on a server you control, before the redirect.",
    setup: (s) => { s.path = "beacon"; at(s, 18, (x) => { x.path = "server"; emit(x, "Clicks now go through the redirect service: log to Kafka, then 302.", "ok"); }); },
  },
  {
    id: "dupes", tag: "gotcha", title: "Retries double-count clicks",
    watch: "Dedupe is off. Browsers retry, the redirect service retries its Kafka write, and the producer is at-least-once: ~6% of clicks arrive twice with the same clickId, and both are billed. At 12:03:00 tasks keep the clickIds of the last 15 minutes in state and drop repeats.",
    lesson: "Every click carries a unique id; dedupe on it in keyed state with a TTL.",
    setup: (s) => { s.dedupe = false; at(s, 18, (x) => { x.dedupe = true; emit(x, "Dedupe by clickId ON (keyed state, 15 min TTL).", "ok"); }); },
  },
  {
    id: "crash", tag: "failure", title: "A crash replays clicks",
    watch: "The sink appends a row each time a window fires. At 12:02:50 and 12:04:50 the job crashes just after a minute was written, restores the checkpoint from 20 s earlier and replays Kafka from there; that minute's rows are appended again and billed twice. At 12:05:20 the sink upserts (ad, minute) = count, so a replay rewrites the same values: the crash at 12:06:50 does no harm.",
    lesson: "Exactly-once needs checkpointed state + replayable input + an idempotent (or transactional) sink.",
    setup: (s) => {
      s.sink = "append";
      at(s, 17, crash); at(s, 29, crash);
      at(s, 32, (x) => { x.sink = "upsert"; emit(x, "Sink switched to idempotent upsert keyed by (ad, minute).", "ok"); });
      at(s, 41, crash);
    },
  },
  {
    id: "late", tag: "gotcha", title: "Mobile clicks arrive late",
    watch: "The watermark trails the newest click by only 5 s and late clicks are dropped. One click in five takes longer than that (mobile networks, phones that were offline), so minutes close too early and those clicks are never billed. At 12:04:00 the watermark waits 30 s and clicks up to 5 min late update their minute's row.",
    lesson: "Watermark = how long to wait; allowed lateness = how long to still accept corrections. Both are business decisions.",
    setup: (s) => { s.bound = 5; s.lateness = "drop"; at(s, 24, (x) => { x.bound = 30; x.lateness = "update"; emit(x, "Watermark 30 s, allowed lateness 5 min (late clicks update the row).", "ok"); }); },
  },
  {
    id: "ptime", tag: "gotcha", title: "Processing-time windows after an outage",
    watch: "Windows are assigned by when a task processes a click. A 1-minute outage at 12:02:00 means minute 12:02 bills nothing and 12:03 bills two minutes' worth: per-minute numbers (pacing, budgets, charts) are wrong. At 12:04:00 windows use the click's own timestamp; the same outage at 12:06:00 only delays the dashboard.",
    lesson: "Bill by event time; processing time is when you happened to look.",
    setup: (s) => {
      s.windowing = "processing";
      at(s, 13, (x) => { x.down = true; emit(x, "Stream job down (deploy gone wrong). Kafka keeps buffering.", "warn"); });
      at(s, 19, (x) => { x.down = false; emit(x, "Stream job back; catching up on the backlog.", "ok"); });
      at(s, 24, (x) => { x.windowing = "event"; emit(x, "Event-time windows with a 30 s watermark.", "ok"); });
      at(s, 37, (x) => { x.down = true; emit(x, "Stream job down again.", "warn"); });
      at(s, 43, (x) => { x.down = false; emit(x, "Back; event-time windows absorb the backlog into the right minutes.", "ok"); });
    },
  },
  {
    id: "hot", tag: "scale", title: "One ad takes 60% of the clicks",
    watch: "At 12:01:00 a Big Game ad airs and gets 60% of all clicks. Keyed by ad, one task gets twice what it can process: its backlog and lag grow, its watermark stalls, and since minutes close on the slowest task, the whole dashboard falls behind. At 12:04:00 hot ads are salted across tasks by clickId (the queued backlog is re-shuffled too) and a second stage sums the partial counts; the lag drains.",
    lesson: "Salt hot keys (pre-aggregate in parallel), then merge per (ad, minute).",
    setup: (s) => { s.salt = false; at(s, 6, (x) => { x.hot = true; emit(x, "Big Game spot airs: 60% of all clicks.", "warn"); }); at(s, 24, (x) => { x.salt = true; }); },
  },
  {
    id: "fraud", tag: "failure", title: "A click farm drains a budget",
    watch: "From 12:01:00 a click farm hits \"Acme running shoes\" with 150 bot clicks every 10 s; with no filter all are billed. At 12:03:00 an in-stream filter (IP/device rates, clicks with no impression) drops ~85%. At 12:05:00 the nightly reconciliation recounts from the raw lake with the full fraud model and rewrites the rows.",
    lesson: "Filter what you can in the stream, then let batch reconciliation produce the billing numbers.",
    setup: (s) => {
      s.filter = false; at(s, 6, (x) => { x.bots = true; });
      at(s, 18, (x) => { x.filter = true; emit(x, "In-stream fraud filter ON.", "ok"); });
      at(s, 30, reconcile);
    },
  },
];

export function AdClickPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${ADS.length} ads, ~6K clicks/s, ${P} stream tasks, 1-minute windows written to the OLAP store.`, "ok");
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
    Object.assign(n, { path: o.path, dedupe: o.dedupe, filter: o.filter, windowing: o.windowing, bound: o.bound, lateness: o.lateness, sink: o.sink, salt: o.salt, hot: o.hot, bots: o.bots });
    hello(n); ref.current = n; setActive(null); force();
  };

  // billing check: the last 3 minutes that are closed (watermark passed) and at least 30 s old
  const now = s.tick * 10;
  const gwm = globalWm(s);
  const lastClosed = Math.floor(Math.min(now - 30, s.windowing === "event" ? gwm : now) / 60) - 1;
  const mins = [lastClosed - 2, lastClosed - 1, lastClosed].filter((m) => m >= 0);
  const per = ADS.map((_, a) => {
    let b = 0, tr = 0;
    for (const m of mins) { b += s.sinkRows.get(key(a, m))?.val ?? 0; tr += s.truth.get(key(a, m)) ?? 0; }
    return { a, b, tr };
  });
  let over = 0, under = 0, off = 0, rows = 0;
  for (const m of mins) for (let a = 0; a < ADS.length; a++) {
    const b = s.sinkRows.get(key(a, m))?.val ?? 0, tr = s.truth.get(key(a, m)) ?? 0;
    if (b > tr) over += b - tr; else under += tr - b;
    rows++; if (tr && Math.abs(b - tr) / tr > 0.02) off++;
  }
  const billed = per.reduce((x, r) => x + r.b, 0), truth = per.reduce((x, r) => x + r.tr, 0);
  const diff = truth ? (billed - truth) / truth : 0;
  const behind = s.tick ? Math.max(0, Math.round(now - gwm)) : 0;
  const hottest = Math.max(0, ...s.tasks.map((x) => x.load));
  const minuteRows = Array.from({ length: 6 }, (_, i) => Math.floor((now - 1) / 60) - 5 + i).filter((m) => m >= 0).map((m) => {
    let b = 0, tr = 0; for (let a = 0; a < ADS.length; a++) { b += s.sinkRows.get(key(a, m))?.val ?? 0; tr += s.truth.get(key(a, m)) ?? 0; }
    return { m, b, tr, closed: mins.includes(m) || m < (mins[0] ?? -1) };
  });

  const metrics: Metric[] = [
    { label: "billed vs true (last 3 closed min)", value: mins.length ? `${diff >= 0 ? "+" : ""}${(diff * 100).toFixed(1)}%` : "—", tone: Math.abs(diff) > 0.015 ? "bad" : "ok" },
    { label: "over-billed clicks", value: fmt(over), tone: truth && over / truth > 0.015 ? "bad" : "ok" },
    { label: "under-billed clicks", value: fmt(under), tone: truth && under / truth > 0.015 ? "bad" : "ok" },
    { label: "(ad, minute) rows off by >2%", value: rows ? `${off}/${rows}` : "—", tone: off > 2 ? "bad" : "ok" },
    { label: "watermark delay (freshness)", value: `${behind} s`, tone: behind > 60 ? "bad" : "ok" },
    { label: "hottest task", value: `${hottest}%`, tone: hottest > 100 ? "bad" : "ok" },
    { label: "late clicks dropped", value: fmt(s.dropped), tone: s.dropped > 30 ? "bad" : "ok" },
    { label: "clicks lost before Kafka", value: fmt(s.lost), tone: s.lost > 0 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Capture & clean">
        <Seg value={s.path} options={[["server", "log, then redirect"], ["beacon", "browser beacon"]]} onChange={(v) => act((x) => { x.path = v; })} />
        <Toggle on={s.dedupe} label="Dedupe by clickId" onChange={(v) => act((x) => { x.dedupe = v; })} />
        <Toggle on={s.filter} label="In-stream fraud filter" onChange={(v) => act((x) => { x.filter = v; })} />
        <Toggle on={s.salt} label="Salt hot ads (2-stage sum)" onChange={(v) => act((x) => { x.salt = v; })} />
      </G>
      <G title="Windows & sink">
        <Seg value={s.windowing} options={[["event", "event time"], ["processing", "processing time"]]} onChange={(v) => act((x) => { x.windowing = v; })} />
        <Seg value={s.bound} options={[[5, "watermark 5 s"], [30, "30 s"], [120, "2 min"]]} onChange={(v) => act((x) => { x.bound = v; })} />
        <Seg value={s.lateness} options={[["update", "late: update row (≤5 min)"], ["drop", "late: drop"]]} onChange={(v) => act((x) => { x.lateness = v; })} />
        <Seg value={s.sink} options={[["upsert", "idempotent upsert"], ["append", "append"]]} onChange={(v) => act((x) => { x.sink = v; })} />
      </G>
      <G title="Events">
        <Toggle on={s.hot} label="Big Game ad (60% of clicks)" onChange={(v) => act((x) => { x.hot = v; })} />
        <Toggle on={s.bots} label="Click farm" onChange={(v) => act((x) => { x.bots = v; })} />
        <Toggle on={s.down} label="Stream job down" onChange={(v) => act((x) => { x.down = v; })} />
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => act(crash)} disabled={!s.ckpt}>Crash the job</button>
          <button className="btn btn-sm" onClick={() => act(reconcile)} disabled={!s.tick}>Run reconciliation</button>
        </div>
      </G>
    </>
  );

  const pct = (b: number, tr: number) => (tr ? `${b >= tr ? "+" : ""}${(((b - tr) / tr) * 100).toFixed(1)}%` : "—");
  return (
    <Shell name="adclick" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>clock</em><b>{clock(now)}</b></span>
        <span><em>capture</em><b>{s.path === "server" ? "redirect logs → Kafka" : "browser beacon"}</b></span>
        <span><em>windows</em><b>{s.windowing === "event" ? `event time, wm ${s.bound} s` : "processing time"}</b></span>
        <span><em>watermark</em><b>{s.windowing === "event" && s.tick ? clock(gwm) : "—"}</b></span>
        <span><em>checkpoint</em><b>{s.ckpt ? clock(s.ckpt.t * 10) : "—"}</b></span>
        <span><em>sink</em><b>{s.sink === "upsert" ? "upsert (ad, minute)" : "append rows"}</b></span>
      </div>
      <div className="sim-label">Stream tasks (keyed by {s.salt ? "ad, hot ads salted" : "ad"})</div>
      <div className="sim-grid cols-2" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        {s.tasks.map((tk, i) => {
          const backlog = tk.log.length - tk.off;
          const lag = s.tick && tk.log.length ? Math.max(0, Math.round(now - tk.maxEt)) : 0;
          return (
            <div key={i} className={`sim-card ${s.down ? "is-off" : tk.load > 100 ? "is-down" : tk.load > 80 ? "is-warn" : ""}`} style={{ padding: "6px 8px" }}>
              <span className="small strong">Task {i}</span>
              <span className={`sim-bar ${tk.load > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, tk.load)}%` }} /><em>{tk.load}%</em></span>
              <span className="small muted">{s.down ? "down" : backlog > 50 ? `${fmt(backlog)} queued · ${lag} s behind` : "caught up"}</span>
            </div>
          );
        })}
      </div>
      <div className="sim-label">Per ad, last 3 closed minutes</div>
      <div>
        <div className="sim-table-wrap">
          <table className="sim-table">
            <thead><tr><th>ad</th><th>billed</th><th>true</th><th>diff</th></tr></thead>
            <tbody>
              {per.map((r) => (
                <tr key={r.a} className={r.tr && Math.abs(r.b - r.tr) / r.tr > 0.02 ? "is-bad" : ""}>
                  <td>{ADS[r.a]}</td><td>{fmt(r.b)}</td><td>{fmt(r.tr)}</td><td>{pct(r.b, r.tr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="sim-label">Per minute, all ads</div>
      <div>
        <div className="sim-table-wrap">
          <table className="sim-table">
            <thead><tr><th>minute</th><th>billed</th><th>true</th><th>diff</th></tr></thead>
            <tbody>
              {minuteRows.map((r) => (
                <tr key={r.m} className={!r.closed ? "" : r.tr && Math.abs(r.b - r.tr) / r.tr > 0.02 ? "is-bad" : "is-ok"}>
                  <td>{clock(r.m * 60).slice(0, 5)}{r.closed ? "" : " (open)"}</td><td>{fmt(r.b)}</td><td>{fmt(r.tr)}</td><td>{r.closed ? pct(r.b, r.tr) : "…"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Shell>
  );
}
