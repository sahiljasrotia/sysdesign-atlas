"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* News feed: fan-out queue (push jobs per post batch / celebrity post), worker capacity, skip-inactive,
   pull scatter-gather latency, hybrid merge, feed cache shards with pull rebuild, hot celebrity key,
   ranker deadline, offset vs cursor paging and ZSET vs list replays, seen through one reader (Maya). */

type Strat = "push" | "pull" | "hybrid";
interface Item { pid: number; author: string; ts: number; dup?: boolean }
interface Job { id: number; label: string; kind: "normal" | "celeb"; total: number; done: number; t0: number; maya: Item[]; mayaAt: number; mayaIn: boolean; replays: number }
interface St {
  tick: number; log: LogLine[]; seed: number;
  strat: Strat; skipInactive: boolean; store: "zset" | "list"; paging: "offset" | "cursor";
  deadline: boolean; rankerSlow: boolean; hotFix: boolean; fallback: boolean;
  cap: number; postsPerTick: number; avgFollowers: number; active: number; starFollowers: number; reads: number; lookupCap: number; keyCap: number;
  queue: Job[]; nextJob: number; nextPid: number; crashNext: boolean; forceMaya: boolean; mayaRate: number;
  shardDown: number; warm: number; surge: number;
  maya: Item[]; page1: Item[]; page2: Item[]; pageDupes: number[];
  last: { writes: number; wasted: number; p50: number; p99: number; lookups: number; hot: number; empty: number; fallbackPct: number; lag: number | null; maxLag: number };
  stats: { empty: number; dupEntries: number; pageDupes: number; fallbacks: number; wasted: number };
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const FOLLOWEES = ["Ana", "Ben", "Chen", "Dee", "Eli"];
const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const fmtN = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${Math.round(n)}`);
const SAMPLES = 200;

function init(seed = 7): St {
  return {
    tick: 0, log: [], seed,
    strat: "hybrid", skipInactive: true, store: "zset", paging: "cursor",
    deadline: true, rankerSlow: false, hotFix: true, fallback: true,
    cap: 1_000_000, postsPerTick: 1000, avgFollowers: 200, active: 0.5, starFollowers: 24_000_000, reads: 100_000, lookupCap: 8_000_000, keyCap: 40_000,
    queue: [], nextJob: 1, nextPid: 9001, crashNext: false, forceMaya: false, mayaRate: 0.6,
    shardDown: -1, warm: 0, surge: 0,
    maya: [], page1: [], page2: [], pageDupes: [],
    last: { writes: 0, wasted: 0, p50: 0, p99: 0, lookups: 0, hot: 0, empty: 0, fallbackPct: 0, lag: null, maxLag: 0 },
    stats: { empty: 0, dupEntries: 0, pageDupes: 0, fallbacks: 0, wasted: 0 },
    flags: { cursorNote: true },
    script: [],
  };
}

/* log a condition once when it starts and once when it clears */
function edge(s: St, key: string, on: boolean, start: string, end?: string) {
  if (on && !s.flags[key]) emit(s, start, "bad");
  if (!on && s.flags[key] && end) emit(s, end, "ok");
  s.flags[key] = on;
}
const sortFeed = (a: Item, b: Item) => b.ts - a.ts || b.pid - a.pid;
function mayaInsert(s: St, items: Item[], replay: boolean) {
  for (const it of items) {
    const exists = s.maya.some((m) => m.pid === it.pid && !m.dup);
    if (exists && replay) {
      if (s.store === "list") { s.maya.push({ ...it, dup: true }); s.stats.dupEntries++; emit(s, `Replay: LPUSH added post ${it.pid} (${it.author}) to Maya's list a second time. She'll see it twice.`, "bad"); }
      else emit(s, `Replay: ZADD feed:maya ${it.ts} ${it.pid} → already a member, no-op. No duplicate.`, "ok");
      continue;
    }
    if (!exists) {
      s.maya.push({ ...it });
      const age = s.tick - it.ts;
      if (it.author !== "★ Star") emit(s, `${it.author}'s post #${it.pid} is in Maya's feed ${s.strat === "pull" ? "(pulled at read time)" : age ? `after ${age} tick(s) in the fan-out queue` : "(pushed the same tick)"}.`, age >= 3 ? "bad" : "info");
      else if (s.strat === "push") emit(s, `★ Star's post reached Maya's feed after ${age} ticks: she's halfway down Star's follower list.`, "warn");
    }
  }
  s.maya.sort(sortFeed);
  if (s.maya.length > 40) s.maya.length = 40;
}

/* a new post by someone Maya follows, in this tick's batch */
function newPosts(s: St): Item[] {
  const out: Item[] = [];
  let n = Math.floor(s.mayaRate) + (rnd(s) < s.mayaRate % 1 ? 1 : 0);
  if (s.forceMaya) n = Math.max(n, 1);
  for (let i = 0; i < n; i++) out.push({ pid: s.nextPid++, author: FOLLOWEES[Math.floor(rnd(s) * FOLLOWEES.length)], ts: s.tick });
  return out;
}

function starPost(s: St, surge = false) {
  const it: Item = { pid: s.nextPid++, author: "★ Star", ts: s.tick };
  const writes = Math.round(s.starFollowers * (s.skipInactive ? s.active : 1));
  if (s.strat === "push") {
    s.queue.push({ id: s.nextJob++, label: "★ Star's post", kind: "celeb", total: writes, done: 0, t0: s.tick, maya: [it], mayaAt: 0.5, mayaIn: false, replays: 0 });
    emit(s, `★ Star (${fmtN(s.starFollowers)} followers) posts. Pure push: a fan-out job of ${fmtN(writes)} writes joins the queue, in front of every post made after it.`, "warn");
  } else {
    mayaInsert(s, [it], false);
    emit(s, `★ Star (${fmtN(s.starFollowers)} followers) posts. ${s.strat === "hybrid" ? "Over the celebrity threshold, so" : "Pull mode:"} the id is appended to user_posts:{star} only. No fan-out job; followers pull it at read time.`, "ok");
  }
  if (surge) { s.surge = 8; emit(s, "A push notification goes out: reads double and 60% of readers ask for user_posts:{star} in the next few ticks.", "warn"); }
}

function readLatency(s: St, pullRebuild: boolean, lookupPenalty: number, hotPenalty: number) {
  let ms = 0, fb = false;
  const n = pullRebuild || s.strat === "pull" ? 300 : s.strat === "hybrid" ? 6 : 0;
  if (!(pullRebuild || s.strat === "pull")) ms += 2 + rnd(s) * 2; // ZREVRANGE feed:{me}
  if (n) {
    let mx = 0;
    for (let i = 0; i < n; i++) { let l = 2 + rnd(s) * 3; if (rnd(s) < 0.005) l = 40 + rnd(s) * 30; if (l > mx) mx = l; }
    ms += mx + lookupPenalty;
  }
  if (hotPenalty && rnd(s) < 0.6) ms += hotPenalty;
  ms += 5 + rnd(s) * 4; // hydrate
  let r = s.rankerSlow ? 380 + rnd(s) * 60 : 20 + rnd(s) * 15;
  if (s.deadline && r > 100) { r = 100; fb = true; }
  return { ms: ms + r, fb };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  /* ── write path ── */
  const mine = newPosts(s);
  const followerWrites = s.postsPerTick * s.avgFollowers;
  const writes = Math.round(followerWrites * (s.skipInactive ? s.active : 1));
  const wasted = s.skipInactive ? 0 : Math.round(followerWrites * (1 - s.active));
  s.stats.wasted += wasted;
  if (s.strat === "pull") mayaInsert(s, mine, false);
  else s.queue.push({ id: s.nextJob++, label: `${fmtN(s.postsPerTick)} normal posts`, kind: "normal", total: writes, done: 0, t0: s.tick, maya: mine, mayaAt: 0.3, mayaIn: false, replays: 0 });

  let budget = s.cap, wrote = 0;
  s.last.lag = null; s.forceMaya = false;
  for (const j of s.queue) {
    if (budget <= 0) break;
    let take = Math.min(budget, j.total - j.done);
    const crashing = s.crashNext && j.done < 0.6 * j.total && j.done + take >= 0.6 * j.total;
    if (crashing) take = Math.ceil(0.6 * j.total) - j.done;
    j.done += take; budget -= take; wrote += take;
    const due = j.done >= j.mayaAt * j.total;
    if (due && !j.mayaIn) { if (j.maya.length) mayaInsert(s, j.maya, false); j.mayaIn = true; }
    else if (due && j.replays === 1) { if (j.maya.length) mayaInsert(s, j.maya, true); j.replays = 2; }
    if (crashing) {
      s.crashNext = false; j.done = 0; j.replays = 1;
      emit(s, `Fan-out worker crashed 60% of the way through job #${j.id} (${j.label}). The Kafka offset wasn't committed, so the job is replayed from the start next tick.`, "warn");
      break;
    }
  }
  const finished = s.queue.filter((j) => j.done >= j.total);
  const late = finished.filter((j) => j.kind === "normal");
  late.forEach((j) => { s.last.lag = s.tick - j.t0; s.last.maxLag = Math.max(s.last.maxLag, s.tick - j.t0); });
  const lateMax = late.length ? s.tick - Math.min(...late.map((j) => j.t0)) : 0;
  if (lateMax >= 3) emit(s, `Normal posts from t${Math.min(...late.map((j) => j.t0))}–t${Math.max(...late.map((j) => j.t0))} reached followers' feeds only now, up to ${lateMax} ticks late: they were queued behind a bigger job.`, "bad");
  finished.filter((j) => j.kind === "celeb").forEach((j) => emit(s, `★ Star's fan-out finished after ${s.tick - j.t0} ticks (${fmtN(j.total)} writes).`, "warn"));
  s.queue = s.queue.filter((j) => j.done < j.total);
  s.last.writes = s.strat === "pull" ? s.postsPerTick : wrote; s.last.wasted = s.strat === "pull" ? 0 : wasted;

  /* ── read path ── */
  if (s.surge > 0) s.surge--;
  const reads = s.reads * (s.surge > 0 ? 2 : 1);
  const n = s.strat === "pull" ? 300 : s.strat === "hybrid" ? 6 : 0;
  const shardDownFrac = s.shardDown >= 0 ? 0.25 * (1 - s.warm) : 0;
  const rebuildReads = s.fallback ? reads * shardDownFrac : 0;
  const lookups = reads * n + rebuildReads * 300;
  const ratio = lookups / s.lookupCap;
  const lookupPenalty = ratio > 1 ? Math.min(150, (ratio - 1) * 50) : 0;
  const hot = s.surge > 0 && s.strat !== "push" ? (s.hotFix ? 300 : Math.round(reads * 0.6)) : s.strat === "push" ? 0 : Math.round(reads * 0.02);
  const hotPenalty = hot > s.keyCap ? Math.min(250, (hot / s.keyCap - 1) * 60) : 0;
  const lat: number[] = [];
  let empty = 0, fbs = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const onDown = s.shardDown >= 0 && rnd(s) < 0.25 && rnd(s) >= s.warm && s.strat !== "pull";
    if (onDown && !s.fallback) { empty++; lat.push(4 + rnd(s) * 3); continue; }
    const r = readLatency(s, onDown, lookupPenalty, hotPenalty);
    lat.push(r.ms); if (r.fb) fbs++;
  }
  lat.sort((a, b) => a - b);
  s.last.p50 = Math.round(lat[Math.floor(SAMPLES * 0.5)]); s.last.p99 = Math.round(lat[Math.floor(SAMPLES * 0.99)]);
  s.last.lookups = lookups; s.last.hot = hot;
  s.last.empty = Math.round((empty / SAMPLES) * reads); s.stats.empty += s.last.empty;
  s.last.fallbackPct = Math.round((fbs / SAMPLES) * 100); s.stats.fallbacks += Math.round((fbs / SAMPLES) * reads);
  if (s.shardDown >= 0 && s.fallback) { s.warm = Math.min(1, s.warm + 0.12); if (s.warm >= 1) { emit(s, `Feed shard ${s.shardDown + 1} fully rebuilt from pull reads. Reads are fast again.`, "ok"); s.shardDown = -1; s.warm = 0; } }
  edge(s, "empty", s.last.empty > 0, `Feed shard ${s.shardDown + 1} is gone and there's no fallback: ~${fmtN(s.last.empty)} readers a tick get an empty feed.`);
  edge(s, "lookups", lookupPenalty >= 10, `Timeline store is asked for ${fmtN(lookups)} lookups a tick (capacity ${fmtN(s.lookupCap)}): every lookup is ${Math.round(lookupPenalty)} ms slower, and a read waits for 300 of them.`, "Timeline store back under capacity.");
  edge(s, "hot", hotPenalty > 0, `user_posts:{star} gets ${fmtN(hot)} requests a tick on one shard (capacity ${fmtN(s.keyCap)}): reads that need it wait +${Math.round(hotPenalty)} ms.`, "user_posts:{star} back under capacity.");
  edge(s, "slowrank", s.rankerSlow && !s.deadline, "Every read now waits ~400 ms for the ranker.");

  /* ── Maya scrolls: page 1, then page 2 a tick later ── */
  const visible = s.maya;
  if (s.tick % 3 === 1) { s.page1 = visible.slice(0, 5); s.page2 = []; s.pageDupes = []; }
  else if (s.tick % 3 === 2 && s.page1.length) {
    if (s.paging === "offset") s.page2 = visible.slice(5, 10);
    else { const lastP = s.page1[s.page1.length - 1]; const idx = visible.findIndex((m) => sortFeed(m, lastP) > 0); s.page2 = idx < 0 ? [] : visible.slice(idx, idx + 5); }
    const p1 = new Set(s.page1.map((m) => m.pid));
    s.pageDupes = s.page2.filter((m) => p1.has(m.pid)).map((m) => m.pid);
    if (s.pageDupes.length) { s.stats.pageDupes += s.pageDupes.length; emit(s, `Maya loads page 2 by offset (items 6–10). New posts arrived since page 1, so ${s.pageDupes.length} post(s) she just saw appear again.`, "bad"); }
    else if (s.paging === "cursor") {
      const wouldDup = visible.slice(5, 10).filter((m) => p1.has(m.pid)).length;
      if (wouldDup && !s.flags.cursorNote) { s.flags.cursorNote = true; emit(s, `Maya loads page 2 with cursor (ts ${lastOf(s.page1).ts}, id ${lastOf(s.page1).pid}). An offset would have repeated ${wouldDup} post(s); the cursor continues exactly below page 1.`, "ok"); }
    }
  }
}
const lastOf = (a: Item[]) => a[a.length - 1];

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Hybrid steady state",
    watch: "1,000 posts a tick, each fanned out to active followers only (100K writes against a capacity of 1M). New posts reach Maya's feed in the same tick. Reads take one ZREVRANGE + 6 celebrity pulls + hydrate + rank: p99 stays well under 200 ms. At t8 ★ Star posts: no fan-out job at all.",
    lesson: "Push for normal authors keeps reads to one lookup; pulling only celebrities keeps writes bounded.",
    setup: (s) => { at(s, 8, (x) => starPost(x)); },
  },
  {
    id: "celeb-push", tag: "scale", title: "Pure push: a celebrity posts",
    watch: "Pure push. At t4 ★ Star (24M followers, 12M active) posts: a 12M-write job sits at the front of the queue. Workers do 1M writes a tick, so every normal post made after t4 waits ~12 ticks to reach anyone (lag metric, 'waiting' list under Maya's feed). At t18 the system switches to hybrid; Star's next post at t20 creates no job.",
    lesson: "One huge fan-out blocks everyone else. Don't push for celebrities: pull their posts at read time.",
    setup: (s) => {
      s.strat = "push";
      at(s, 4, (x) => starPost(x));
      at(s, 18, (x) => { x.strat = "hybrid"; emit(x, "Switched to hybrid: authors over 100K followers are pulled at read time.", "ok"); });
      at(s, 20, (x) => starPost(x));
    },
  },
  {
    id: "pull", tag: "gotcha", title: "Pure pull: reads scatter to 300 timelines",
    watch: "Every read fetches the latest posts of all 300 accounts Maya-style users follow. Each call is ~3 ms but slow (40–70 ms) 0.5% of the time, and the read waits for the slowest, so ~78% of reads hit a slow call. 100K reads × 300 = 30M lookups a tick against a store sized for 8M, so everything slows further. At t12 the system switches to hybrid (6 pulls per read).",
    lesson: "Scatter-gather latency is set by the slowest call. With 300 calls, rare slowness becomes the common case.",
    setup: (s) => { s.strat = "pull"; at(s, 12, (x) => { x.strat = "hybrid"; emit(x, "Switched to hybrid: one feed read + 6 celebrity pulls.", "ok"); }); },
  },
  {
    id: "inactive", tag: "scale", title: "Fan-out to inactive followers",
    watch: "Skip-inactive is OFF: half of every follower list hasn't opened the app in 30 days, yet gets every post. Writes are 200K a tick, 100K of them wasted. At t10 inactive users are skipped and writes halve. At t14 a dormant user comes back: their feed is built once by pull, stored, and pushed to from then on.",
    lesson: "Only fan out to users likely to read. Rebuild a returning user's feed by pull, once.",
    setup: (s) => {
      s.skipInactive = false;
      at(s, 10, (x) => { x.skipInactive = true; emit(x, "Skipping followers inactive for 30+ days.", "ok"); });
      at(s, 14, (x) => { const r = readLatency(x, true, 0, 0); emit(x, `Omar returns after 2 months. No feed:omar in cache → built by pull from 300 timelines in ${Math.round(r.ms)} ms, stored, and pushed to from now on.`, "ok"); });
    },
  },
  {
    id: "shard", tag: "failure", title: "A feed cache shard is lost",
    watch: "At t5 feed shard 3 of 4 dies with its users' feeds. With no fallback, a quarter of readers get an empty feed (metric). At t12 the fallback is on: a missing feed is rebuilt by pull (a slower 300-way read for those users) and written back, so the shard warms up over the next few ticks and the empty feeds stop.",
    lesson: "The feed cache is a rebuildable performance layer. Detect misses and rebuild by pull; never show an empty feed.",
    setup: (s) => {
      s.fallback = false;
      at(s, 5, (x) => { x.shardDown = 2; x.warm = 0; emit(x, "Feed cache shard 3 lost (25% of users' feeds gone).", "bad"); });
      at(s, 12, (x) => { x.fallback = true; emit(x, "Fallback ON: missing feeds are rebuilt by pull and written back.", "ok"); });
    },
  },
  {
    id: "hotkey", tag: "failure", title: "Hot key: everyone opens the celebrity post",
    watch: "Hot-key protection is OFF. At t5 ★ Star posts and a notification goes out: reads double and 60% of them need user_posts:{star}, which lives on one shard sized for 40K requests a tick. It gets 120K and p99 climbs. At t14 protection is on (each feed server caches the key for a second and coalesces concurrent requests); Star's next post at t15 sends ~300 requests a tick to the shard.",
    lesson: "Protect hot keys with short-lived local caches, request coalescing and replicas.",
    setup: (s) => {
      s.hotFix = false;
      at(s, 5, (x) => starPost(x, true));
      at(s, 14, (x) => { x.hotFix = true; emit(x, "Local cache (1 s) + request coalescing ON for celebrity timelines.", "ok"); });
      at(s, 15, (x) => starPost(x, true));
    },
  },
  {
    id: "ranker", tag: "failure", title: "Ranker gets slow",
    watch: "At t5 the ranking service slows to ~400 ms. With no deadline every feed waits for it and p50/p99 blow through 200 ms. At t12 a 100 ms deadline is on: reads that time out are served in chronological order (fallback %), and p99 drops back. The ranker recovers at t20.",
    lesson: "Put a deadline on ranking and degrade to a chronological feed. A plain feed beats a spinner.",
    setup: (s) => {
      s.deadline = false;
      at(s, 5, (x) => { x.rankerSlow = true; emit(x, "Ranker latency jumps to ~400 ms (bad deploy).", "bad"); });
      at(s, 12, (x) => { x.deadline = true; emit(x, "100 ms ranking deadline ON with chronological fallback.", "ok"); });
      at(s, 20, (x) => { x.rankerSlow = false; emit(x, "Ranker rolled back; back to ~30 ms.", "ok"); });
    },
  },
  {
    id: "paging", tag: "gotcha", title: "Offset vs cursor pagination",
    watch: "Maya loads page 1 (5 posts), then page 2 a tick later. New posts keep arriving at the top, so with offsets (items 6–10) page 2 repeats posts she just saw (red in the page panel). At t14 paging switches to a cursor (ts + id of the last item): page 2 continues exactly where page 1 ended.",
    lesson: "Page live feeds with a cursor, never an offset. New items go in a 'new posts' pill.",
    setup: (s) => { s.paging = "offset"; s.mayaRate = 2; at(s, 14, (x) => { x.paging = "cursor"; x.flags.cursorNote = false; emit(x, "Pagination switched to cursors.", "ok"); }); },
  },
  {
    id: "replay", tag: "gotcha", title: "Worker crash and replay: list vs ZSET",
    watch: "Feeds are Redis lists (LPUSH). At t6 and t9 a fan-out worker crashes 60% through a job and the job is replayed from the start: Maya's copy of the post is pushed twice (red duplicates in her feed). At t12 feeds become sorted sets; the crash at t15 replays too, but ZADD of an existing member is a no-op.",
    lesson: "Fan-out is at-least-once. Make the write idempotent (ZADD by post id) so replays are harmless.",
    setup: (s) => {
      s.store = "list";
      [6, 9, 15].forEach((t) => at(s, t, (x) => { x.crashNext = true; x.forceMaya = true; }));
      at(s, 12, (x) => { x.store = "zset"; emit(x, "Feeds are now sorted sets: ZADD feed:{user} ts post_id.", "ok"); });
    },
  },
];

export function FeedPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "Maya follows Ana, Ben, Chen, Dee, Eli and ★ Star. 1,000 posts and 100K feed reads a tick.", "ok");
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
    Object.assign(n, { strat: o.strat, skipInactive: o.skipInactive, store: o.store, paging: o.paging, deadline: o.deadline, rankerSlow: o.rankerSlow, hotFix: o.hotFix, fallback: o.fallback });
    hello(n); ref.current = n; setActive(null); force();
  };

  const backlog = s.queue.reduce((a, j) => a + j.total - j.done, 0);
  const normalQ = s.queue.filter((j) => j.kind === "normal");
  const oldestNormal = normalQ.length ? s.tick - Math.min(...normalQ.map((j) => j.t0)) : 0;
  const waiting = s.queue.flatMap((j) => (j.mayaIn ? [] : j.maya.map((m) => ({ m, j }))));
  const oldestWait = waiting.length ? s.tick - Math.min(...waiting.map((w) => w.m.ts)) : 0;
  const lookRatio = s.last.lookups / s.lookupCap;
  const metrics: Metric[] = [
    { label: "read p50 (ms)", value: s.tick ? s.last.p50 : "—", tone: s.last.p50 > 200 ? "bad" : "ok" },
    { label: "read p99 (ms)", value: s.tick ? s.last.p99 : "—", tone: s.last.p99 > 200 ? "bad" : "ok" },
    { label: "fan-out writes / tick", value: fmtN(s.last.writes), tone: "accent" },
    { label: "…to inactive users (wasted)", value: fmtN(s.last.wasted), tone: s.last.wasted ? "bad" : "ok" },
    { label: "fan-out backlog (writes)", value: fmtN(backlog), tone: backlog > s.cap ? "bad" : "ok" },
    { label: "post → feed lag (ticks)", value: s.last.lag === null ? (oldestNormal ? `≥ ${oldestNormal}` : "—") : s.last.lag, tone: (s.last.lag ?? 0) >= 3 || oldestNormal >= 3 ? "bad" : "ok" },
    { label: "empty feeds served", value: fmtN(s.stats.empty), tone: s.stats.empty ? "bad" : "ok" },
    { label: "posts shown twice (Maya)", value: s.stats.pageDupes + s.stats.dupEntries, tone: s.stats.pageDupes + s.stats.dupEntries ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Fan-out">
        <Seg value={s.strat} options={[["push", "push"], ["hybrid", "hybrid"], ["pull", "pull"]]} onChange={(v) => act((x) => { x.strat = v; })} />
        <Toggle on={s.skipInactive} label="Skip inactive followers" onChange={(v) => act((x) => { x.skipInactive = v; })} />
        <Seg value={s.store} options={[["zset", "ZSET (ZADD)"], ["list", "list (LPUSH)"]]} onChange={(v) => act((x) => { x.store = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => starPost(x))}>★ Star posts</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.crashNext = true; emit(x, "A fan-out worker will crash mid-job.", "warn"); })}>Crash a worker</button>
      </G>
      <G title="Read path">
        <Seg value={s.paging} options={[["cursor", "cursor"], ["offset", "offset"]]} onChange={(v) => act((x) => { x.paging = v; x.flags.cursorNote = v === "offset"; })} />
        <Toggle on={s.deadline} label="Ranker deadline 100 ms" onChange={(v) => act((x) => { x.deadline = v; })} />
        <Toggle on={s.rankerSlow} label="Ranker slow" onChange={(v) => act((x) => { x.rankerSlow = v; })} />
        <Toggle on={s.hotFix} label="Hot-key cache + coalescing" onChange={(v) => act((x) => { x.hotFix = v; })} />
        <Toggle on={s.fallback} label="Rebuild missing feeds by pull" onChange={(v) => act((x) => { x.fallback = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => { x.shardDown = 2; x.warm = 0; emit(x, "Feed cache shard 3 lost.", "bad"); })}>Lose a cache shard</button>
      </G>
    </>
  );

  const p1 = new Set(s.page1.map((m) => m.pid));
  const page = (title: string, items: Item[], dupCheck: boolean) => (
    <div className="sim-card">
      <span className="sim-card-head"><b>{title}</b><span className="sim-tag">{items.length} posts</span></span>
      <ul className="sim-list sim-mono">
        {items.length ? items.map((m, i) => <li key={i} className={dupCheck && p1.has(m.pid) ? "is-bad" : ""}>#{m.pid} {m.author} · t{m.ts}{dupCheck && p1.has(m.pid) ? " (seen on page 1)" : ""}</li>) : <li className="muted">—</li>}
      </ul>
    </div>
  );

  return (
    <Shell name="feed" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>mode</em><b>{s.strat === "push" ? "push everything" : s.strat === "pull" ? "pull everything" : "push + pull celebs"}</b></span>
        <span><em>posts / tick</em><b>{fmtN(s.postsPerTick)} × {s.avgFollowers} followers</b></span>
        <span><em>workers</em><b>{fmtN(s.cap)} writes / tick</b></span>
        <span className={lookRatio > 1 ? "is-bad" : ""}><em>timeline lookups</em><b>{fmtN(s.last.lookups)} / {fmtN(s.lookupCap)}</b></span>
        <span className={s.last.hot > s.keyCap ? "is-bad" : ""}><em>user_posts:{"{star}"}</em><b>{fmtN(s.last.hot)} req / tick</b></span>
      </div>

      <div className="sim-grid cols-2">
        <div className={`sim-card ${backlog > s.cap ? "is-down" : ""}`}>
          <span className="sim-card-head"><b>Fan-out queue (Kafka → workers)</b><span className={`sim-tag ${backlog > s.cap ? "is-bad" : "is-ok"}`}>{s.strat === "pull" ? "no fan-out" : `${s.queue.length} job(s)`}</span></span>
          {s.queue.slice(0, 4).map((j) => (
            <span key={j.id} className={`sim-bar ${j.kind === "celeb" ? "is-bad" : ""}`}><span style={{ width: `${(j.done / j.total) * 100}%` }} /><em>#{j.id} {j.label}: {fmtN(j.done)} / {fmtN(j.total)}{j.replays === 1 ? " (replaying)" : ""} · waiting {s.tick - j.t0}</em></span>
          ))}
          {s.queue.length > 4 && <span className="small muted">+{s.queue.length - 4} more jobs queued behind</span>}
          {!s.queue.length && <span className="small muted">empty: every post is already in its followers' feeds</span>}
        </div>
        <div className={`sim-card ${s.last.p99 > 200 ? "is-down" : ""}`}>
          <span className="sim-card-head"><b>Read path</b><span className={`sim-tag ${s.last.p99 > 200 ? "is-bad" : "is-ok"}`}>SLO p99 200 ms</span></span>
          <span className={`sim-bar ${s.last.p50 > 200 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, s.last.p50 / 4)}%` }} /><em>p50 {s.last.p50} ms</em></span>
          <span className={`sim-bar ${s.last.p99 > 200 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, s.last.p99 / 4)}%` }} /><em>p99 {s.last.p99} ms</em></span>
          <span className="small muted">{s.strat === "pull" ? "300 timeline calls per read" : s.strat === "hybrid" ? "1 feed read + 6 celebrity pulls" : "1 feed read"} → hydrate → rank{s.rankerSlow ? " (ranker slow" + (s.deadline ? `, ${s.last.fallbackPct}% served chronological)` : ", no deadline)") : ""}</span>
        </div>
      </div>

      <div className="sim-label">Feed cache shards (feed:{"{user}"} sorted sets)</div>
      <div className="sim-grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`sim-card ${s.shardDown === i ? (s.fallback ? "is-warn" : "is-down") : ""}`}>
            <span className="sim-card-head"><b>shard {i + 1}</b><span className={`sim-tag ${s.shardDown === i ? "is-bad" : "is-ok"}`}>{s.shardDown === i ? (s.fallback ? `rebuilding ${Math.round(s.warm * 100)}%` : "lost") : "ok"}</span></span>
          </div>
        ))}
      </div>

      <div className="sim-grid cols-3">
        <div className="sim-card">
          <span className="sim-card-head"><b>Maya&apos;s feed</b><span className="sim-tag">{s.store === "zset" ? "ZSET" : "list"}</span></span>
          <ul className="sim-list sim-mono">
            {s.maya.slice(0, 8).map((m, i) => <li key={i} className={m.dup ? "is-bad" : ""}>#{m.pid} {m.author} · t{m.ts}{m.dup ? " (duplicate)" : ""}</li>)}
            {!s.maya.length && <li className="muted">empty</li>}
          </ul>
          {waiting.length > 0 && <span className="small" style={{ color: "var(--bad)" }}>{waiting.length} post(s) for Maya still queued, oldest {oldestWait} tick(s)</span>}
        </div>
        {page("Page 1", s.page1, false)}
        {page(`Page 2 (${s.paging})`, s.page2, true)}
      </div>
    </Shell>
  );
}
