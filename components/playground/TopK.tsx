"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Top-K over a sliding window. 1 tick = 1 minute. Each tick 20,000 sampled view events (each = 3,000 real
   views, so 60M/min = 1M/s) over 3,000 videos with Zipf popularity, trending curves, an optional live event
   and a bot farm. Events are routed to 8 partitions (by video, randomly, or by video with hot keys salted),
   processed up to each partition's capacity (or the DB's, when counting per view), counted per minute
   (exact maps or Count-Min sketches + candidate heap), windowed (sliding or tumbling), merged into a
   published top 10 and compared with the true top 10 of real views. */

const V = 3000, E = 20000, P = 8, W = 15, K = 10, SCALE = 3000;
const CAP = Math.round((2 * E) / P); // events a partition can process per minute
const DB_CAP = 2000; // total events/min the DB can take as single increments (≈100K writes/s)
const LIVE = 42, BOT = 2900, BOT_USERS = 40, BOT_EVENTS = 1600;
const TITLES: Record<number, string> = {
  0: "Lo-fi beats to study to", 1: "Morning news live", 2: "Top goals of the week", 3: "Baby shark dance", 4: "How to tie a tie",
  5: "Rain sounds 10 hours", 6: "Speedrun world record", 7: "Daily stock recap", 8: "Cooking for one", 9: "Guitar lesson #1",
  10: "Unboxing the new phone", 11: "Cat compilation", 12: "Kids song medley", 13: "Football highlights", 14: "Workout at home",
  15: "Space documentary", 16: "Makeup tutorial", 17: "Travel vlog: Kyoto", 18: "Car review", 19: "Stand-up special clip",
  [LIVE]: "World Cup final LIVE", 800: "Cat learns to skateboard", 1500: "Stadium proposal fail", 2200: "Chef's 1-minute pasta", 1200: "Aurora timelapse", 2600: "Tiny house tour",
  [BOT]: "FREE GIFT CARDS 🎁",
};
const TRENDS = [{ v: 800, peak: 9, h: 0.045, w: 6 }, { v: 1500, peak: 20, h: 0.04, w: 6 }, { v: 2200, peak: 31, h: 0.045, w: 7 }, { v: 1200, peak: 42, h: 0.04, w: 6 }, { v: 2600, peak: 54, h: 0.045, w: 7 }];
const title = (v: number) => TITLES[v] ?? `Video #${v}`;
const hash = (v: number) => (Math.imul(v + 1, 2654435761) >>> 0) % P;
const CMS_D = 4;
const cmsIdx = (v: number, i: number, w: number) => (Math.imul(v + 1, [0x9e3779b1, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f][i]) >>> 7) % w;

interface Part { backlog: { m: number; v: number; n: number; u: number }[]; buckets: Map<number, Map<number, number>>; sketches: Map<number, Int32Array>; cand: Set<number>; processed: number; load: number }
interface Row { v: number; n: number }

interface St {
  tick: number; log: LogLine[]; seed: number;
  route: "video" | "random"; salt: boolean; counting: "stream" | "db"; windowing: "sliding" | "tumbling"; store: "exact" | "cms2048" | "cms64"; read: "pre" | "onread"; dedupe: boolean;
  live: boolean; bots: boolean;
  parts: Part[]; truth: Map<number, Map<number, number>>; hot: Set<number>; saltedUntil: Map<number, number>;
  board: Row[]; trueTop: Row[]; botCounted: number; seen: Map<string, number>;
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const views = (n: number) => { const x = n * SCALE; if (!x) return "0"; return x >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : `${Math.round(x / 1e3)}K`; };
const clock = (t: number) => `18:${String(t % 60).padStart(2, "0")}`;
const BASE = Array.from({ length: V }, (_, v) => 1 / (v + 20));
const BASE_SUM = BASE.reduce((a, b) => a + b, 0);

const behind = (p: Part, t: number) => (p.backlog.length ? t - p.backlog[0].m + 1 : 0);
function newPart(): Part { return { backlog: [], buckets: new Map(), sketches: new Map(), cand: new Set(), processed: 0, load: 0 }; }
// replay the window from Kafka into fresh counters (keyed by video), e.g. after changing partitioning or counter type
function rebuild(s: St) {
  s.parts = Array.from({ length: P }, newPart);
  const wd = width(s);
  for (const [m, b] of s.truth) for (const [v, n] of b) {
    const p = s.parts[hash(v)];
    const bk = p.buckets.get(m) ?? new Map<number, number>(); p.buckets.set(m, bk); bk.set(v, n);
    let sk = p.sketches.get(m); if (!sk) { sk = new Int32Array(CMS_D * wd); p.sketches.set(m, sk); }
    for (let i = 0; i < CMS_D; i++) sk[i * wd + cmsIdx(v, i, wd)] += n;
    p.cand.add(v);
  }
}
function init(seed = 13): St {
  return {
    tick: 0, log: [], seed,
    route: "video", salt: true, counting: "stream", windowing: "sliding", store: "exact", read: "pre", dedupe: true, live: false, bots: false,
    parts: Array.from({ length: P }, newPart), truth: new Map(), hot: new Set(), saltedUntil: new Map(),
    board: [], trueTop: [], botCounted: 0, seen: new Map(), flags: {}, script: [],
  };
}

const windowStart = (s: St) => (s.windowing === "sliding" ? s.tick - W + 1 : Math.floor((s.tick - 1) / W) * W + 1);
const width = (s: St) => (s.store === "cms64" ? 64 : 2048);

function weights(s: St): number[] {
  const w = BASE.slice();
  for (const tr of TRENDS) w[tr.v] += BASE_SUM * tr.h * Math.exp(-(((s.tick - tr.peak) / tr.w) ** 2));
  if (s.live) { const others = w.reduce((a, b) => a + b, 0) - w[LIVE]; w[LIVE] = (others * 0.3) / 0.7; }
  return w;
}

function partCount(s: St, p: Part, v: number, from: number): number {
  if (s.store === "exact") { let n = 0; for (const [m, b] of p.buckets) if (m >= from) n += b.get(v) ?? 0; return n; }
  const w = width(s); let est = Infinity;
  for (let i = 0; i < CMS_D; i++) { let c = 0; for (const [m, sk] of p.sketches) if (m >= from) c += sk[i * w + cmsIdx(v, i, w)]; est = Math.min(est, c); }
  return est;
}

function localTop(s: St, p: Part, from: number): Row[] {
  const rows: Row[] = [];
  if (s.store === "exact") {
    const tot = new Map<number, number>();
    for (const [m, b] of p.buckets) if (m >= from) for (const [v, n] of b) tot.set(v, (tot.get(v) ?? 0) + n);
    for (const [v, n] of tot) rows.push({ v, n });
  } else {
    // heavy-hitter candidates: keep the 4K best estimates
    const est = [...p.cand].map((v) => ({ v, n: partCount(s, p, v, from) })).sort((a, b) => b.n - a.n).slice(0, 4 * K);
    p.cand = new Set(est.map((r) => r.v));
    rows.push(...est);
  }
  return rows.sort((a, b) => b.n - a.n).slice(0, K);
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick;

  // 1. generate this minute's views
  const w = weights(s);
  const cum: number[] = []; let acc = 0; for (const x of w) { acc += x; cum.push(acc); }
  const truthNow = new Map<number, number>();
  const perPart: Map<string, { m: number; v: number; n: number; u: number }>[] = Array.from({ length: P }, () => new Map());
  const route = (v: number) => (s.route === "random" ? Math.floor(rnd(s) * P) : s.salt && s.hot.has(v) ? (hash(v) + Math.floor(rnd(s) * P)) % P : hash(v));
  const share = new Map<number, number>();
  const add = (v: number, u: number) => {
    const p = route(v); const key = `${v}:${u}`; const e = perPart[p].get(key);
    if (e) e.n++; else perPart[p].set(key, { m: t, v, n: 1, u });
    share.set(v, (share.get(v) ?? 0) + 1);
  };
  const real = s.bots ? E - BOT_EVENTS : E;
  for (let i = 0; i < real; i++) {
    const r = rnd(s) * acc; let lo = 0, hi = V - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    truthNow.set(lo, (truthNow.get(lo) ?? 0) + 1);
    add(lo, -1);
  }
  if (s.bots) for (let i = 0; i < BOT_EVENTS; i++) add(BOT, i % BOT_USERS);
  s.truth.set(t, truthNow); s.truth.delete(t - W - 1);
  // hot keys for the next minute: anything above 3% of traffic
  const prevHot = new Set(s.hot);
  s.hot = new Set([...share].filter(([, n]) => n > 0.03 * E).map(([v]) => v));
  if (s.salt && s.route === "video") for (const v of s.hot) { if (!prevHot.has(v)) once(s, `salt-${v}`, `"${title(v)}" is ${Math.round(((share.get(v) ?? 0) / E) * 100)}% of views: salting it across ${P} partitions from next minute; its partial counts are re-keyed by video before ranking.`, "ok"); s.saltedUntil.set(v, t + W + 1); }

  // 2. partitions process their backlog up to capacity
  const perPartCap = s.counting === "db" ? Math.floor(DB_CAP / P) : CAP;
  s.parts.forEach((p, pi) => {
    for (const e of perPart[pi].values()) p.backlog.push(e);
    const inflow = [...perPart[pi].values()].reduce((a, e) => a + e.n, 0);
    let budget = perPartCap; p.processed = 0;
    while (budget > 0 && p.backlog.length) {
      const e = p.backlog[0]; const take = Math.min(budget, e.n);
      // dedupe: count a viewer at most once per window
      let counted = take;
      if (s.dedupe && e.u >= 0) { const k = `${e.u}:${e.v}`; const last = s.seen.get(k); if (last !== undefined && e.m - last < W) counted = 0; else { s.seen.set(k, e.m); counted = 1; } }
      if (counted) {
        const b = p.buckets.get(e.m) ?? new Map<number, number>(); p.buckets.set(e.m, b); b.set(e.v, (b.get(e.v) ?? 0) + counted);
        let sk = p.sketches.get(e.m); const wd = width(s); if (!sk || sk.length !== CMS_D * wd) { sk = new Int32Array(CMS_D * wd); p.sketches.set(e.m, sk); }
        for (let i = 0; i < CMS_D; i++) sk[i * wd + cmsIdx(e.v, i, wd)] += counted;
        p.cand.add(e.v);
      }
      e.n -= take; budget -= take; p.processed += take;
      if (e.n <= 0) p.backlog.shift();
    }
    p.load = Math.round((inflow / perPartCap) * 100);
    for (const m of [...p.buckets.keys()]) if (m < t - W - 1) { p.buckets.delete(m); p.sketches.delete(m); }
  });

  // 3. local top-K + merge (two-stage for salted keys)
  const from = windowStart(s);
  const merged = new Map<number, number>();
  for (const p of s.parts) for (const r of localTop(s, p, from)) merged.set(r.v, (merged.get(r.v) ?? 0) + r.n);
  // stage 2: a salted video's partial counts are spread over partitions for as long as its window lasts
  for (const [v, until] of s.saltedUntil) { if (until < t) { s.saltedUntil.delete(v); continue; } merged.set(v, s.parts.reduce((a, p) => a + partCount(s, p, v, from), 0)); }
  s.board = [...merged].map(([v, n]) => ({ v, n })).sort((a, b) => b.n - a.n).slice(0, K);

  // truth: real views in the last W minutes
  const tt = new Map<number, number>();
  for (const [m, b] of s.truth) if (m > t - W) for (const [v, n] of b) tt.set(v, (tt.get(v) ?? 0) + n);
  s.trueTop = [...tt].map(([v, n]) => ({ v, n })).sort((a, b) => b.n - a.n).slice(0, K);
  if (s.bots) s.flags.botsEver = true;
  s.botCounted = !s.flags.botsEver ? 0 : Math.max(0, s.parts.reduce((a, p) => a + partCount(s, p, BOT, from), 0) - (tt.get(BOT) ?? 0));
  (s as unknown as { tt: Map<number, number> }).tt = tt;

  // narration
  const lag = Math.max(...s.parts.map((p) => behind(p, t)));
  const maxLoad = Math.max(...s.parts.map((p) => p.load));
  if (lag >= 3 && s.counting === "db") once(s, "lag-db", `Counting one DB increment per view: the database takes ~100K writes/s, views arrive at 1M/s. Every partition is ${lag} min behind and falling further; the leaderboard shows old data.`, "bad");
  if (lag >= 2 && s.counting === "stream" && maxLoad > 100) once(s, `lag-hot-${s.salt}`, `One partition gets ${maxLoad}% of what it can process: it's ${lag} min behind, so every video on it (not just the hot one) has stale counts.`, "bad");
  const truthSet = new Set(s.trueTop.map((r) => r.v));
  const miss = s.board.filter((r) => !truthSet.has(r.v));
  if (s.route === "random" && miss.length) once(s, "random", `Random partitioning: each partition holds 1/${P} of every video's views. Merging local top-10s missed ${miss.length} of the true top 10 and undercounts the rest.`, "bad");
  if (s.read === "onread") once(s, "onread", `Every GET /top scans all ${P} partitions' window counts, merges and sorts: ~3.8 s of CPU per request. At 100K reads/s that's ~380K cores.`, "bad");
  if (s.windowing === "tumbling" && t > 1 && (t - 1) % W === 0) emit(s, `${clock(t)}: tumbling window reset. The leaderboard is now based on 1 minute of data.`, "bad");
  if (s.store === "cms64" && miss.length) once(s, "cms64", `Count-Min with width 64: ${V} videos share 64 counters per row, so small videos collide with big ones and get overestimated into the top 10.`, "bad");
  if (s.board.some((r) => r.v === BOT)) once(s, "botin", `"${title(BOT)}" entered the published top 10 with ${views(s.botCounted)} views: 40 bot accounts replaying it non-stop.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A live leaderboard that's right",
    watch: "Every minute 60M views (1M/s) arrive. Kafka partitions them by video; each of the 8 counters keeps per-minute counts, slides a 15-minute window (shortened from an hour so you can watch it move), and keeps its local top 10. Merging the 8 lists is exact because each video lives in one partition. Videos trend up and down; the published list matches the truth.",
    lesson: "Partition by item, count per minute in the stream, slide the window, merge local top-Ks, publish once a minute.",
    setup: () => {},
  },
  {
    id: "db", tag: "gotcha", title: "A database counter per view",
    watch: "Each view is a separate DB increment. The database takes ~100K writes/s but views arrive at 1M/s: partitions fall further behind every minute, the leaderboard shows counts from minutes ago and misses what's trending now. At t8 counting moves into the stream: per-minute aggregates, ~1 write per active video per minute.",
    lesson: "Never write per event; aggregate in memory and flush per minute.",
    setup: (s) => { s.counting = "db"; at(s, 8, (x) => { x.counting = "stream"; emit(x, "Counting in the stream with per-minute pre-aggregation.", "ok"); }); },
  },
  {
    id: "merge", tag: "gotcha", title: "Merging top-Ks from random partitions",
    watch: "Views are spread randomly over partitions, so every partition sees 1/8 of each video. Each computes a local top 10 and the merger adds them up. A video that's 11th in a few partitions loses those counts: the published list has wrong entries and wrong numbers (count error). At t10 views are partitioned by video: one partition holds each video's full count and the merge is exact.",
    lesson: "Merging local top-Ks is only exact if each item's count lives in one partition (or you re-key first).",
    setup: (s) => { s.route = "random"; s.salt = false; at(s, 10, (x) => { x.route = "video"; x.salt = true; rebuild(x); emit(x, "Partitioned by videoId; counters rebuilt by replaying the window from Kafka.", "ok"); }); },
  },
  {
    id: "hot", tag: "scale", title: "A live event takes 30% of views",
    watch: "At t4 the World Cup final goes live and takes 30% of all views. Partitioned by video with no salting, one partition gets ~3× its capacity: it falls behind, and every video on that partition (not just the final) shows stale counts. At t12 hot videos are salted across all 8 partitions and a second stage re-sums their partial counts, so load is even and the count stays exact.",
    lesson: "Salt hot keys to spread load, and add a re-key stage so the count stays correct.",
    setup: (s) => { s.salt = false; at(s, 4, (x) => { x.live = true; emit(x, "World Cup final LIVE: 30% of all views.", "warn"); }); at(s, 12, (x) => { x.salt = true; emit(x, "Hot-key salting + two-stage merge ON.", "ok"); }); },
  },
  {
    id: "window", tag: "gotcha", title: "Tumbling vs sliding window",
    watch: "The leaderboard counts \"this 15-minute block so far\" (tumbling). At 18:16 and 18:31 it resets: rankings are based on a single minute and jump around, and a video that peaked at 18:14 vanishes. At t35 it becomes a true sliding window: the last 15 minutes, every minute.",
    lesson: "\"Last hour\" means a sliding window: add the newest minute bucket, subtract the expired one.",
    setup: (s) => { s.windowing = "tumbling"; at(s, 35, (x) => { x.windowing = "sliding"; emit(x, "Sliding window from minute buckets.", "ok"); }); },
  },
  {
    id: "sketch", tag: "scale", title: "Exact counts vs Count-Min sketch",
    watch: "Exact counters need memory for every video in the window: at real scale (1B videos) tens of GB. At t6 counters switch to a Count-Min sketch of width 64 per row: tiny, but 3,000 videos share 64 counters, so small videos get overestimated into the list. At t14 the width is 2,048: a few MB, and the top 10 is right again.",
    lesson: "Size the sketch for the number of items; pair it with a candidate heap; keep exact counts where money depends on it.",
    setup: (s) => { at(s, 6, (x) => { x.store = "cms64"; rebuild(x); emit(x, "Count-Min sketch, d=4, w=64 (rebuilt from Kafka).", "warn"); }); at(s, 14, (x) => { x.store = "cms2048"; rebuild(x); emit(x, "Count-Min sketch, d=4, w=2048 (rebuilt from Kafka).", "ok"); }); },
  },
  {
    id: "read", tag: "scale", title: "Computing the top 10 on every read",
    watch: "Each GET /top scans all counters, merges and sorts. That's seconds of CPU per request at 100K reads/s: latency explodes. At t8 the merger publishes a versioned leaderboard once a minute and reads are a single cache lookup.",
    lesson: "Precompute leaderboards for each window/region/category that's requested; serve from cache + CDN.",
    setup: (s) => { s.read = "onread"; at(s, 8, (x) => { x.read = "pre"; emit(x, "Precomputed leaderboards in a cache, refreshed every minute.", "ok"); }); },
  },
  {
    id: "bots", tag: "failure", title: "A bot farm games the chart",
    watch: "Dedupe is OFF. From t3, 40 bot accounts replay \"FREE GIFT CARDS\" non-stop: 8% of all traffic. It climbs into the published top 10 although almost nobody watched it. At t12 views are deduped per viewer per window; at t16 the batch correction removes the fake views already counted.",
    lesson: "Count each viewer once per window, filter bots, and let a batch job correct what the stream got wrong.",
    setup: (s) => {
      s.dedupe = false; at(s, 3, (x) => { x.bots = true; emit(x, "Bot farm started on video #2900.", "warn"); });
      at(s, 12, (x) => { x.dedupe = true; emit(x, "Dedupe per viewer per window ON.", "ok"); });
      at(s, 16, (x) => { rebuild(x); emit(x, "Batch correction: the window is recounted from raw events with bot traffic filtered out; fake views are gone.", "ok"); });
    },
  },
];

export function TopKPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${P} partitions, 1M views/s, leaderboard = top ${K} of the last ${W} minutes.`, "ok");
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
    Object.assign(n, { route: o.route, salt: o.salt, counting: o.counting, windowing: o.windowing, store: o.store, read: o.read, dedupe: o.dedupe });
    hello(n); ref.current = n; setActive(null); force();
  };

  const tt = (s as unknown as { tt?: Map<number, number> }).tt ?? new Map<number, number>();
  const truthSet = new Set(s.trueTop.map((r) => r.v));
  const match = s.board.filter((r) => truthSet.has(r.v)).length;
  const err = s.board.length ? Math.max(...s.board.map((r) => { const tv = tt.get(r.v) ?? 0; return tv ? Math.abs(r.n - tv) / tv : 1; })) : 0;
  const lag = Math.max(0, ...s.parts.map((p) => behind(p, s.tick)));
  const hottest = Math.max(0, ...s.parts.map((p) => p.load));
  const distinct = tt.size || 1;
  const mem = s.store === "exact" ? `${Math.round((distinct / V) * 1e9 * 48 / 1e9)} GB` : `${((CMS_D * width(s) * 4 * W * P) / 1e6).toFixed(1)} MB`;
  const metrics: Metric[] = [
    { label: "published top 10 = true top 10", value: s.tick ? `${match}/10` : "—", tone: s.tick && match < 9 ? "bad" : "ok" },
    { label: "max count error", value: !s.tick ? "—" : err > 1 ? ">100%" : `${Math.round(err * 100)}%`, tone: err > 0.1 ? "bad" : "ok" },
    { label: "leaderboard lag", value: lag ? `${lag} min` : "< 1 min", tone: lag >= 2 ? "bad" : "ok" },
    { label: "hottest partition", value: `${hottest}%`, tone: hottest > 100 ? "bad" : "ok" },
    { label: "DB writes/s", value: s.counting === "db" ? "1.0M (DB max 100K)" : "≈70K (batched)", tone: s.counting === "db" ? "bad" : "ok" },
    { label: "counter memory (1B videos)", value: mem, tone: s.store === "exact" ? "accent" : "ok" },
    { label: "GET /top p99", value: s.read === "onread" ? "3.8 s" : "1 ms", tone: s.read === "onread" ? "bad" : "ok" },
    { label: "fake views counted", value: views(s.botCounted), tone: s.botCounted > 100 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Ingest & count">
        <Seg value={s.route} options={[["video", "partition by video"], ["random", "random partition"]]} onChange={(v) => act((x) => { x.route = v; if (v === "video") rebuild(x); })} />
        <Toggle on={s.salt} label="Salt hot videos (2-stage merge)" onChange={(v) => act((x) => { x.salt = v; })} />
        <Seg value={s.counting} options={[["stream", "pre-aggregate in stream"], ["db", "DB increment per view"]]} onChange={(v) => act((x) => { x.counting = v; })} />
        <Toggle on={s.dedupe} label="Dedupe per viewer" onChange={(v) => act((x) => { x.dedupe = v; })} />
      </G>
      <G title="Window & serve">
        <Seg value={s.windowing} options={[["sliding", "sliding 15 min"], ["tumbling", "tumbling 15 min"]]} onChange={(v) => act((x) => { x.windowing = v; })} />
        <Seg value={s.store} options={[["exact", "exact counts"], ["cms2048", "CMS w=2048"], ["cms64", "CMS w=64"]]} onChange={(v) => act((x) => { x.store = v; rebuild(x); })} />
        <Seg value={s.read} options={[["pre", "precomputed"], ["onread", "compute on read"]]} onChange={(v) => act((x) => { x.read = v; })} />
        <Toggle on={s.live} label="Live event (30% of views)" onChange={(v) => act((x) => { x.live = v; })} />
        <Toggle on={s.bots} label="Bot farm" onChange={(v) => act((x) => { x.bots = v; })} />
      </G>
    </>
  );

  const board = (rows: Row[], published: boolean) => (
    <div className="sim-table-wrap">
      <table className="sim-table">
        <thead><tr><th>#</th><th>{published ? "published" : "true (real views)"}</th><th>views</th></tr></thead>
        <tbody>
          {rows.map((r, i) => {
            const ok = !published || truthSet.has(r.v);
            return (
              <tr key={r.v} className={published ? (r.v === BOT ? "is-bad" : ok ? "" : "is-warn") : ""}>
                <td>{i + 1}</td><td>{title(r.v)}{published && !ok ? " ✗" : ""}</td><td>{views(r.n)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <Shell name="topk" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>clock</em><b>{clock(s.tick)}</b></span>
        <span><em>views</em><b>1M/s · 60M/min</b></span>
        <span><em>routing</em><b>{s.route === "video" ? `by video${s.salt ? " + salted hot keys" : ""}` : "random"}</b></span>
        <span><em>window</em><b>{s.windowing === "sliding" ? `last ${W} min` : `since ${clock(windowStart(s))}`}</b></span>
        {s.hot.size > 0 && s.salt && s.route === "video" && <span><em>salted</em><b>{[...s.hot].map(title).join(", ")}</b></span>}
      </div>
      <div className="sim-label">Partitions (load vs capacity, backlog)</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
        {s.parts.map((p, i) => {
          const back = behind(p, s.tick);
          return (
            <div key={i} className={`sim-card ${p.load > 100 ? "is-down" : p.load > 80 ? "is-warn" : ""}`} style={{ padding: "6px 8px" }}>
              <span className="small strong">P{i}</span>
              <span className={`sim-bar ${p.load > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, p.load)}%` }} /><em>{p.load}%</em></span>
              <span className="small muted">{back >= 2 ? `${back} min behind` : "up to date"}</span>
            </div>
          );
        })}
      </div>
      <div className="sim-grid cols-2">
        <div>{board(s.board, true)}</div>
        <div>{board(s.trueTop, false)}</div>
      </div>
    </Shell>
  );
}
