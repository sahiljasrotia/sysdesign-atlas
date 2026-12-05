"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Typeahead: a real trie with top-K per node (or DFS at query time), users typing every query of the
   traffic mix with realistic pauses, client debounce, CDN for short prefixes, shards by letter range or
   by traffic, a decaying trending path, distinct-user counting + blocklist, and canary rollouts.
   One tick = one minute of traffic; the featured user shows one search keystroke by keystroke. */

const K = 5;
const SPAM = "free crypto giveaway";
const ECLIPSE = "solar eclipse";
const STORM = ["storm surge map live", "storm shelter near me open", "storm tracker radar now", "storm power outage map", "storm school closings today"];
/* searches per day in thousands (distinct users, last week, decayed) */
const BASE: [string, number][] = [
  ["news", 900], ["netflix", 850], ["new york weather", 300], ["new york times", 280], ["nba scores", 260], ["near me restaurants", 200], ["nike shoes", 150], ["new balance 550", 90], ["nfl schedule", 220], ["new york yankees", 70],
  ["weather", 1200], ["walmart", 600], ["whatsapp web", 500], ["world news", 150], ["wordle", 400], ["world cup 2026 tickets", 120], ["wells fargo login", 250], ["wikipedia", 300],
  ["spotify", 500], ["speed test", 350], ["snow forecast", 120], ["sports news", 140], ["starbucks menu", 160], ["stock market today", 300], ["south park", 80], ["solar panels", 60], ["soccer scores", 130],
  ["chatgpt", 1100], ["costco hours", 220], ["craigslist", 260], ["calculator", 400], ["cheap flights", 300], ["canva", 210],
  ["facebook", 1000], ["flights to london", 120], ["fox news", 260], ["free games", 140], ["football scores", 200],
  ["amazon", 1500], ["apple store", 200], ["airbnb", 260], ["american airlines", 150],
  ["youtube", 2000], ["yahoo mail", 300], ["gmail", 900], ["google maps", 700], ["google translate", 650],
  ["translate", 400], ["target", 350], ["twitter", 300], ["tiktok", 600], ["doordash", 220], ["dictionary", 150], ["maps", 300], ["mlb scores", 150],
  ["instagram", 800], ["ikea", 250], ["home depot", 300], ["hulu", 200], ["linkedin", 350], ["lottery results", 180], ["pinterest", 260], ["paypal", 280], ["roblox", 400], ["reddit", 500], ["ebay", 450], ["espn", 380], ["zillow", 300], ["uber eats", 260], ["verizon", 200], ["outlook", 400], ["quizlet", 150], ["jobs near me", 300], ["kohls", 120],
];
/* the long tail: specific queries (indexed, low counts) and one-off queries the index has never seen */
const STEMS: Record<string, string> = { a: "art galleries", b: "bakeries", c: "coffee shops", d: "dentists", e: "electricians", f: "florists", g: "gyms", h: "hair salons", i: "italian restaurants", j: "jewelry stores", k: "karaoke bars", l: "locksmiths", m: "museums", n: "nail salons", o: "opticians", p: "pizza places", q: "quiet cafes", r: "ramen shops", s: "sushi restaurants", t: "thai restaurants", u: "urgent care clinics", v: "vegan restaurants", w: "wine bars", x: "x-ray clinics", y: "yoga studios", z: "zoos" };
const TAILS = ["near me", "in london", "open late on sunday", "with outdoor seating reviews"];
/* how common each first letter is in real query traffic (relative) */
const FREQ: Record<string, number> = { a: 1.2, b: 1.3, c: 1.6, d: 0.9, e: 0.8, f: 0.9, g: 0.8, h: 1.0, i: 0.8, j: 0.5, k: 0.5, l: 0.9, m: 1.3, n: 0.8, o: 0.7, p: 1.4, q: 0.15, r: 1.0, s: 2.4, t: 1.4, u: 0.4, v: 0.5, w: 1.3, x: 0.1, y: 0.4, z: 0.2 };
const TAIL_IDX: [string, number][] = Object.entries(STEMS).flatMap(([l, w]) => [[`${w} ${TAILS[0]}`, Math.round(50 * FREQ[l])], [`${w} ${TAILS[1]}`, Math.round(50 * FREQ[l])]] as [string, number][]);
const UNSEEN: [string, number][] = Object.entries(STEMS).flatMap(([l, w]) => [[`${w} ${TAILS[2]}`, Math.round(220 * FREQ[l])], [`${w} ${TAILS[3]}`, Math.round(220 * FREQ[l])]] as [string, number][]);
const INDEXED: [string, number][] = [...BASE, ...TAIL_IDX];
const ALL: [string, number][] = [...INDEXED, ...UNSEEN];
const BASEMAP = new Map(ALL);
const SUMW = ALL.reduce((a, [, w]) => a + w, 0);
const SCALE = 3_000_000 / SUMW; // → 3M searches / minute
const LETTERS = "abcdefghijklmnopqrstuvwxyz";

interface TNode { kids: Map<string, TNode>; top: [string, number][]; n: number }
function buildTrie(entries: [string, number][]): TNode {
  const mk = (): TNode => ({ kids: new Map(), top: [], n: 0 });
  const root = mk(); const ends = new Map<TNode, [string, number]>();
  for (const [q, sc] of entries) { let x = root; for (const ch of q) { if (!x.kids.has(ch)) x.kids.set(ch, mk()); x = x.kids.get(ch)!; } ends.set(x, [q, sc]); }
  const fill = (x: TNode): [string, number][] => {
    const all = [...x.kids.values()].flatMap(fill); const own = ends.get(x); if (own) all.push(own);
    x.n = all.length; x.top = all.sort((a, b) => b[1] - a[1]).slice(0, K);
    return all;
  };
  fill(root); return root;
}
const TRIE = buildTrie(INDEXED);
function walk(prefix: string): TNode | null { let x: TNode | undefined = TRIE; for (const ch of prefix) { x = x.kids.get(ch); if (!x) return null; } return x; }

type Path = "debounced" | "cdn" | "server";
interface Row { prefix: string; path: Path; lat: number; shown: boolean; sugg: string[] }
interface Sim { rows: Row[]; picked: number | null; len: number }
interface St {
  tick: number; log: LogLine[]; seed: number;
  topK: boolean; debounce: boolean; cacheShort: boolean; trending: boolean; decay: boolean; distinct: boolean; blocklist: boolean; shardMode: "range" | "traffic"; canary: boolean;
  events: Record<string, number>; burst: Record<string, number>; bots: Record<string, number>; trend: Map<string, number>;
  badShare: number; badCanaryAt: number; version: number;
  cap: number; pen: number[]; letterLoad: Record<string, number>; cdn: Map<string, { t: number; list: string[] }>;
  focus: string | null; featured: { q: string; sim: Sim } | null;
  last: { req: number; keys: number; afterDeb: number; cdnHits: number; p99: number; shardPct: number[]; used: number; saved: number; stale: number; spam: number; empty: number };
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const fmtN = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${Math.round(n)}`);
function edge(s: St, key: string, on: boolean, start: string, end?: string, kind: LogLine["kind"] = "bad") {
  if (on && !s.flags[key]) emit(s, start, kind);
  if (!on && s.flags[key] && end) emit(s, end, "ok");
  s.flags[key] = on;
}

function init(seed = 3): St {
  const s: St = {
    tick: 0, log: [], seed,
    topK: true, debounce: true, cacheShort: true, trending: true, decay: true, distinct: true, blocklist: true, shardMode: "traffic", canary: true,
    events: {}, burst: {}, bots: {}, trend: new Map(),
    badShare: 0, badCanaryAt: -1, version: 41,
    cap: 12_000_000, pen: [0, 0, 0, 0], letterLoad: {}, cdn: new Map(),
    focus: null, featured: null,
    last: { req: 0, keys: 0, afterDeb: 0, cdnHits: 0, p99: 0, shardPct: [0, 0, 0, 0], used: 0, saved: 0, stale: 0, spam: 0, empty: 0 },
    flags: {}, script: [],
  };
  ALL.forEach(([q, w]) => { s.letterLoad[q[0]] = (s.letterLoad[q[0]] ?? 0) + w; });
  return s;
}

/* shard for a first letter: fixed ranges, or ranges cut at equal shares of measured traffic */
function shardOf(s: St, ch: string): number {
  if (s.shardMode === "range") return ch <= "f" ? 0 : ch <= "m" ? 1 : ch <= "r" ? 2 : 3;
  const tot = LETTERS.split("").reduce((a, c) => a + (s.letterLoad[c] ?? 0), 0);
  let acc = 0;
  for (const c of LETTERS) { acc += s.letterLoad[c] ?? 0; if (c === ch) return Math.min(3, Math.floor(((acc - (s.letterLoad[c] ?? 0) / 2) / tot) * 4)); }
  return 3;
}
const shardRange = (s: St, i: number) => { const ls = LETTERS.split("").filter((c) => shardOf(s, c) === i); return ls.length ? (ls.length === 1 ? ls[0] : `${ls[0]}–${ls[ls.length - 1]}`) : "—"; };

function suggest(s: St, prefix: string, bad: boolean): string[] {
  const node = bad && prefix[0] === "c" ? null : walk(prefix);
  const cands = new Map<string, number>(node ? node.top : []);
  if (s.trending) for (const [q, t] of s.trend) if (t >= 20 && q.startsWith(prefix)) cands.set(q, (cands.get(q) ?? 0) + t);
  return [...cands].filter(([q]) => !(s.blocklist && q === SPAM)).sort((a, b) => b[1] - a[1]).slice(0, K).map(([q]) => q);
}
function lookupLat(s: St, prefix: string) {
  const n = walk(prefix)?.n ?? 0;
  return (s.topK ? 0.8 + 0.02 * prefix.length : 0.8 + 20 * n) + s.pen[shardOf(s, prefix[0])];
}

function simulate(s: St, q: string, bad: boolean): Sim {
  const rows: Row[] = []; let picked: number | null = null;
  for (let i = 1; i <= q.length; i++) {
    const prefix = q.slice(0, i);
    const gap = i === q.length ? Infinity : i === 1 ? 200 : q[i] === " " ? 250 : 90; // pause after the first letter and between words
    if (s.debounce && gap <= 150) { rows.push({ prefix, path: "debounced", lat: 0, shown: false, sugg: [] }); continue; }
    if (s.cacheShort && prefix.length <= 2) {
      let c = s.cdn.get(prefix);
      if (!c || s.tick - c.t >= 5) { c = { t: s.tick, list: suggest(s, prefix, s.badShare >= 1) }; s.cdn.set(prefix, c); } // CDN fills from origin
      const list = c.list.filter((x) => !(s.blocklist && x === SPAM));
      rows.push({ prefix, path: "cdn", lat: 8, shown: true, sugg: list });
      if (i < q.length && list.includes(q)) { picked = i; break; }
      continue;
    }
    const lat = lookupLat(s, prefix);
    const arrive = (s.debounce ? 150 : 0) + lat + 40;
    const sugg = suggest(s, prefix, bad);
    const shown = arrive <= gap;
    rows.push({ prefix, path: "server", lat, shown, sugg });
    if (i < q.length && shown && sugg.includes(q)) { picked = i; break; } // at the last letter the user just presses Enter
  }
  return { rows, picked, len: q.length };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  /* streaming trend scores: spike over baseline, distinct users or raw hits */
  if (s.badCanaryAt >= 0 && s.tick > s.badCanaryAt) {
    emit(s, `Canary health check: empty-result rate on the 5% running v${s.version + 1} is far above v${s.version} for prefixes starting with "c" → automatic rollback. Fleet stays on v${s.version}.`, "ok");
    s.badShare = 0; s.badCanaryAt = -1;
  }
  const spikes = new Map<string, number>();
  Object.entries(s.events).forEach(([q, n]) => spikes.set(q, (spikes.get(q) ?? 0) + n));
  Object.entries(s.bots).forEach(([q, n]) => spikes.set(q, (spikes.get(q) ?? 0) + (s.distinct ? n / 200 : n)));
  for (const [q, t] of s.trend) s.trend.set(q, s.decay ? t * 0.5 : t);
  for (const [q, n] of spikes) s.trend.set(q, (s.trend.get(q) ?? 0) + (s.decay ? 0.5 : 0.25) * n);
  for (const [q, t] of s.trend) if (t < 5) s.trend.delete(q);

  /* every query in the traffic mix, typed by real users */
  const mix: [string, number][] = [...ALL.map(([q, w]): [string, number] => [q, w + (s.events[q] ?? 0)]), ...Object.entries(s.events).filter(([q]) => !BASEMAP.has(q)), ...Object.entries(s.burst)];
  const shardReq = [0, 0, 0, 0]; const lat: [number, number][] = []; const letter: Record<string, number> = {};
  let keys = 0, afterDeb = 0, cdnHits = 0, serverReq = 0, used = 0, saved = 0, stale = 0, spam = 0, shownN = 0, empty = 0, searches = 0;
  const cur = (x: string) => (BASEMAP.get(x) ?? 0) + (s.events[x] ?? 0);
  for (const [q, w0] of mix) {
    const w = w0 * SCALE; searches += w;
    const variants: [Sim, number][] = s.badShare > 0 && q[0] === "c" ? [[simulate(s, q, true), s.badShare], [simulate(s, q, false), 1 - s.badShare]] : [[simulate(s, q, false), 1]];
    for (const [sim, share] of variants) {
      const ww = w * share;
      const typed = sim.picked ?? sim.len;
      keys += typed * ww;
      if (sim.picked !== null) { used += ww; saved += ((sim.len - sim.picked) / sim.len) * ww; }
      for (const r of sim.rows) {
        if (r.path === "debounced") continue;
        afterDeb += ww;
        if (r.path === "cdn") cdnHits += ww;
        else { serverReq += ww; const sh = shardOf(s, r.prefix[0]); shardReq[sh] += ww; lat.push([r.lat, ww]); letter[r.prefix[0]] = (letter[r.prefix[0]] ?? 0) + ww; }
        if (!r.shown) continue;
        shownN += ww;
        if (!r.sugg.length && (walk(r.prefix)?.top.length ?? 0) > 0) empty += ww; // emptied by a bad build, not a genuine no-match
        if (r.sugg.some((x) => cur(x) < 5 && x !== SPAM)) stale += ww;
        if (r.sugg.includes(SPAM)) spam += ww;
      }
    }
  }
  /* capacity → next tick's latency penalty per shard */
  const capTot = s.cap * (s.topK ? 1 : 0.3), totReq = shardReq.reduce((a, b) => a + b, 0) || 1;
  // fixed ranges get equal servers; traffic-based shards get replicas in proportion to their measured load
  const capOf = (i: number) => (s.shardMode === "range" ? capTot / 4 : capTot * Math.max(0.05, shardReq[i] / totReq));
  s.pen = shardReq.map((r, i) => (r > capOf(i) ? Math.min(400, (r / capOf(i) - 1) * 150) : 0));
  Object.keys(letter).forEach((c) => { s.letterLoad[c] = letter[c]; });
  lat.sort((a, b) => a[0] - b[0]);
  const totW = lat.reduce((a, [, w]) => a + w, 0); let accW = 0, p99 = 0;
  for (const [l, w] of lat) { accW += w; if (accW >= totW * 0.99) { p99 = l; break; } }
  s.last = { req: serverReq, keys, afterDeb, cdnHits, p99: Math.round(p99 * 10) / 10, shardPct: shardReq.map((r, i) => Math.round((r / capOf(i)) * 100)), used: Math.round((used / searches) * 100), saved: Math.round((saved / searches) * 100), stale, spam, empty: shownN ? Math.round((empty / shownN) * 1000) / 10 : 0 };

  /* featured user */
  let fq: string;
  if (s.focus && s.tick % 2 === 0) fq = s.focus;
  else { let r = rnd(s) * mix.reduce((a, [, w]) => a + w, 0); fq = mix[0][0]; for (const [q, w] of mix) { r -= w; if (r <= 0) { fq = q; break; } } }
  s.featured = { q: fq, sim: simulate(s, fq, s.badShare > 0 && fq[0] === "c" && rnd(s) < s.badShare) };

  const hot = s.last.shardPct.findIndex((p) => p > 100);
  edge(s, "hot", hot >= 0, `Shard ${hot + 1} (${hot >= 0 ? shardRange(s, hot) : ""}) is at ${s.last.shardPct[hot]}% of capacity: its lookups queue and suggestions arrive after the user has typed on.`, "All shards back under capacity.");
  edge(s, "spam", spam > 0, `"${SPAM}" is now suggested for "f…" prefixes: bots searched it ${fmtN((s.bots[SPAM] ?? 0) * 1000)} times a day and raw counts can't tell bots from people.`, "Spam suggestion gone.");
  edge(s, "stale", stale > 0 && !s.events[ECLIPSE], `The eclipse is over, but "${ECLIPSE}" still tops "s", "so", "sol": its trend score never decays.`, "Stale trend has decayed out of the suggestions.", "warn");
  edge(s, "empty", s.last.empty > 1, `${s.last.empty}% of suggestion boxes are empty: v${s.version + 1} lost every query starting with "c".`, "Empty suggestion boxes back to normal.");
}

function deploy(s: St, bad: boolean) {
  if (!bad) return;
  if (s.canary) { s.badShare = 0.05; s.badCanaryAt = s.tick; emit(s, `Deploying index v${s.version + 1} to a canary (5% of servers) first.`, "warn"); }
  else { s.badShare = 1; emit(s, `Index v${s.version + 1} deployed to the whole fleet at once. (It has a bug: the "c" subtree is missing.)`, "warn"); }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Top-K trie, debounce and CDN",
    watch: "3M searches a minute. Users pause after the first letter and between words; the debounced client only asks at those pauses, and 1–2 letter prefixes come from the CDN. Each server lookup walks the prefix and reads the stored top 5: well under a millisecond. Most searches end by clicking a suggestion (the featured user below shows one search keystroke by keystroke).",
    lesson: "Precomputed top-K makes lookup O(prefix length); the client and CDN absorb most requests.",
    setup: () => {},
  },
  {
    id: "naive", tag: "gotcha", title: "No top-K: walk the subtree on every request",
    watch: "Top-K precompute is OFF: each lookup walks every completion under the prefix and sorts them. Short prefixes like 'n' or 's' are the slowest and CPU per request is ~3× higher, so shards overload, p99 jumps from ~2 ms to ~90 ms and some suggestions arrive after the user has typed on (fewer searches use a suggestion). At t10 the index stores top-K at every node.",
    lesson: "Never search the subtree at request time. Do the work in the build.",
    setup: (s) => { s.topK = false; at(s, 10, (x) => { x.topK = true; emit(x, "Index rebuilt with top-5 precomputed at every node.", "ok"); }); },
  },
  {
    id: "chatty", tag: "scale", title: "A request on every keystroke",
    watch: "Debounce and short-prefix caching are OFF: every keystroke is a server request (~3× the traffic), shards overload and lookups slow to the point where responses miss the 90 ms gap between keystrokes. At t10 the client debounces (150 ms); at t14 1–2 letter prefixes come from the browser cache and CDN.",
    lesson: "Cut requests in the client (debounce, cancel, cache) before adding servers.",
    setup: (s) => {
      s.debounce = false; s.cacheShort = false;
      at(s, 10, (x) => { x.debounce = true; emit(x, "Client debounce ON: ask only after 150 ms without a keystroke.", "ok"); });
      at(s, 14, (x) => { x.cacheShort = true; emit(x, "1–2 letter prefixes now served from browser cache + CDN (5 min).", "ok"); });
    },
  },
  {
    id: "breaking", tag: "scale", title: "Breaking news: a solar eclipse",
    watch: "The trending path is OFF. At t4 an eclipse begins: 'solar eclipse' jumps to the most searched query, but last night's index has never seen it, so those users type all 13 letters (featured user, 'searches using a suggestion' drops). At t12 the streaming trend is merged at serving time: the next tick it's suggested as soon as the user pauses after 'solar' (server), and right after 's' once the CDN's cached copy of 's' refreshes.",
    lesson: "A daily build can't know about the last 10 minutes. Merge a streaming trending top-K at serving time.",
    setup: (s) => {
      s.trending = false; s.focus = ECLIPSE;
      at(s, 4, (x) => { x.events[ECLIPSE] = 3000; emit(x, "The eclipse begins: 'solar eclipse' searches jump to 3M a day.", "warn"); });
      at(s, 12, (x) => { x.trending = true; emit(x, "Trending path ON: Flink spike scores merged into suggestions.", "ok"); });
    },
  },
  {
    id: "decay", tag: "gotcha", title: "Trends that never fade",
    watch: "Trend scores don't decay. The eclipse runs t3–t9, gets suggested, then ends, but 'solar eclipse' keeps the top slot for 's', 'so', 'sol' (stale suggestions shown, featured user). At t16 scores halve every tick: the stale entry drops out of server suggestions within a few ticks, and out of the CDN's 5-minute copies of 's' and 'so' when they expire.",
    lesson: "Trend scores must decay (halve every few minutes) or yesterday's news crowds out today's queries.",
    setup: (s) => {
      s.decay = false; s.focus = "solar panels";
      at(s, 3, (x) => { x.events[ECLIPSE] = 3000; emit(x, "Eclipse starts.", "warn"); });
      at(s, 10, (x) => { delete x.events[ECLIPSE]; emit(x, "Eclipse over: searches for it fall to ~0.", "info"); });
      at(s, 16, (x) => { x.decay = true; emit(x, "Trend decay ON: scores halve every tick.", "ok"); });
    },
  },
  {
    id: "hotshard", tag: "scale", title: "Sharding by first letter",
    watch: "Shards are fixed letter ranges a–f, g–m, n–r, s–z with equal servers. 's' is the busiest first letter, so shard 4 already runs hotter. At t4 a storm hits: thousands of different long 's…' queries ('storm surge map…') that no index has seen, so every pause is a server request. Shard 4 goes over capacity and its suggestions arrive too late. At t12 ranges are re-cut by measured traffic and replicas follow load: every shard sits at the same, safe level.",
    lesson: "Split and replicate by measured traffic, not by alphabet.",
    setup: (s) => {
      s.shardMode = "range";
      at(s, 4, (x) => { STORM.forEach((q) => { x.burst[q] = 1400; }); emit(x, "A storm: a burst of many different 'storm …' searches.", "warn"); });
      at(s, 12, (x) => { x.shardMode = "traffic"; emit(x, "Shard ranges re-cut by measured traffic; replicas follow load.", "ok"); });
    },
  },
  {
    id: "spam", tag: "gotcha", title: "Bots push a scam into suggestions",
    watch: "Raw counts, no serving blocklist. From t3, 50 bots search 'free crypto giveaway' 4M times a day. The trending path sees a huge spike and, once the CDN's copy of 'f' refreshes, it's suggested to everyone typing 'f' (spam shown, featured user). At t10 trends count distinct users (50 bots ≈ nothing) and a serving-time blocklist is on: it disappears at once.",
    lesson: "Count distinct users, not hits, and keep a blocklist applied at serving time.",
    setup: (s) => {
      s.distinct = false; s.blocklist = false; s.focus = "facebook";
      at(s, 3, (x) => { x.bots[SPAM] = 4000; emit(x, "Bots start searching 'free crypto giveaway'.", "warn"); });
      at(s, 10, (x) => { x.distinct = true; x.blocklist = true; emit(x, "Distinct-user counting + serving blocklist ON.", "ok"); });
    },
  },
  {
    id: "badbuild", tag: "failure", title: "A bad index build",
    watch: "No canary. At t5 build v42 goes to every server; a bug dropped every query starting with 'c', so 'ch…', 'co…' get an empty box (empty %). At t9 it's rolled back by hand (CDN copies of 'c' and 'ch' cached during the bad window stay empty until they expire). Canaries are on from t12; at t14 the same bad build goes to 5% of servers, the health check catches the empty-result rate one tick later and rolls back automatically.",
    lesson: "Version every build; ship to a canary first and roll back automatically on bad health metrics.",
    setup: (s) => {
      s.canary = false; s.focus = "chatgpt";
      at(s, 5, (x) => deploy(x, true));
      at(s, 9, (x) => { x.badShare = 0; emit(x, "On-call rolls the fleet back to v41.", "ok"); });
      at(s, 12, (x) => { x.canary = true; emit(x, "Canary rollouts ON.", "ok"); });
      at(s, 14, (x) => deploy(x, true));
    },
  },
];

export function TypeaheadPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Index v41: ${INDEXED.length} queries (plus a long tail it has never seen), top-${K} stored at every trie node. 3M searches a minute.`, "ok");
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
    Object.assign(n, { topK: o.topK, debounce: o.debounce, cacheShort: o.cacheShort, trending: o.trending, decay: o.decay, distinct: o.distinct, blocklist: o.blocklist, shardMode: o.shardMode, canary: o.canary, cap: o.cap });
    hello(n); ref.current = n; setActive(null); force();
  };

  const L = s.last;
  const maxShard = Math.max(...L.shardPct);
  const metrics: Metric[] = [
    { label: "requests to servers / min", value: s.tick ? fmtN(L.req) : "—", tone: "accent" },
    { label: "server p99 (ms)", value: s.tick ? L.p99 : "—", tone: L.p99 > 50 ? "bad" : "ok" },
    { label: "busiest shard (% capacity)", value: s.tick ? `${maxShard}%` : "—", tone: maxShard > 100 ? "bad" : "ok" },
    { label: "searches using a suggestion", value: s.tick ? `${L.used}%` : "—", tone: L.used < 70 ? "bad" : "ok" },
    { label: "keystrokes saved", value: s.tick ? `${L.saved}%` : "—", tone: "accent" },
    { label: "stale suggestions shown / min", value: fmtN(L.stale), tone: L.stale ? "bad" : "ok" },
    { label: "spam suggestions shown / min", value: fmtN(L.spam), tone: L.spam ? "bad" : "ok" },
    { label: "empty suggestion boxes", value: `${L.empty}%`, tone: L.empty > 1 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Index & serving">
        <Toggle on={s.topK} label="Top-K stored at every node" onChange={(v) => act((x) => { x.topK = v; })} />
        <Seg value={s.shardMode} options={[["traffic", "shards by traffic"], ["range", "shards a–f, g–m…"]]} onChange={(v) => act((x) => { x.shardMode = v; })} />
        <Toggle on={s.trending} label="Merge trending (stream)" onChange={(v) => act((x) => { x.trending = v; })} />
        <Toggle on={s.decay} label="Trend scores decay" onChange={(v) => act((x) => { x.decay = v; })} />
        <Toggle on={s.canary} label="Canary rollouts" onChange={(v) => act((x) => { x.canary = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => deploy(x, true))}>Deploy a bad build</button>
      </G>
      <G title="Client & safety">
        <Toggle on={s.debounce} label="Debounce 150 ms" onChange={(v) => act((x) => { x.debounce = v; })} />
        <Toggle on={s.cacheShort} label="Cache 1–2 letter prefixes (CDN)" onChange={(v) => act((x) => { x.cacheShort = v; })} />
        <Toggle on={s.distinct} label="Count distinct users" onChange={(v) => act((x) => { x.distinct = v; })} />
        <Toggle on={s.blocklist} label="Serving blocklist" onChange={(v) => act((x) => { x.blocklist = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => { if (x.events[ECLIPSE]) delete x.events[ECLIPSE]; else x.events[ECLIPSE] = 3000; emit(x, x.events[ECLIPSE] ? "Eclipse starts." : "Eclipse ends.", "warn"); })}>{s.events[ECLIPSE] ? "End the eclipse" : "Start an eclipse"}</button>
      </G>
    </>
  );

  const f = s.featured;
  const trend = [...s.trend].filter(([, t]) => t >= 20).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return (
    <Shell name="typeahead" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>keystrokes / min</em><b>{fmtN(L.keys)}</b></span>
        <span><em>after debounce</em><b>{fmtN(L.afterDeb)}</b></span>
        <span className="is-ok"><em>CDN / browser cache</em><b>{fmtN(L.cdnHits)}</b></span>
        <span className={maxShard > 100 ? "is-bad" : ""}><em>to suggest servers</em><b>{fmtN(L.req)}</b></span>
        <span><em>index</em><b>v{s.version}{s.badShare ? ` + v${s.version + 1} on ${Math.round(s.badShare * 100)}%` : ""}</b></span>
      </div>
      <div className="sim-grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`sim-card ${L.shardPct[i] > 100 ? "is-down" : ""}`}>
            <span className="sim-card-head"><b>shard {i + 1}</b><span className="sim-tag">{shardRange(s, i)}</span></span>
            <span className={`sim-bar ${L.shardPct[i] > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, L.shardPct[i])}%` }} /><em>{L.shardPct[i]}%</em></span>
          </div>
        ))}
      </div>
      <div className="sim-grid cols-2" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)" }}>
        <div className="sim-card">
          <span className="sim-card-head"><b>One user types “{f?.q ?? "…"}”</b>{f && <span className={`sim-tag ${f.sim.picked ? "is-ok" : "is-bad"}`}>{f.sim.picked ? `picked after ${f.sim.picked}/${f.sim.len} keys` : `typed all ${f.sim.len} keys`}</span>}</span>
          <div className="sim-table-wrap">
            <table className="sim-table">
              <thead><tr><th>prefix</th><th>path</th><th>ms</th><th>suggestions shown</th></tr></thead>
              <tbody>
                {f?.sim.rows.filter((r) => r.path !== "debounced").map((r, i) => (
                  <tr key={i} className={r.shown && r.sugg.includes(f.q) ? "is-ok" : !r.shown ? "is-warn" : r.sugg.length === 0 ? "is-bad" : ""}>
                    <td className="sim-mono">“{r.prefix}”</td>
                    <td>{r.path === "cdn" ? "CDN" : "server"}</td>
                    <td>{r.path === "cdn" ? "8" : Math.round(r.lat)}</td>
                    <td style={{ whiteSpace: "normal" }}>{!r.shown ? "arrived too late (user typed on)" : r.sugg.length ? r.sugg.slice(0, 4).map((x) => (x === f.q ? `【${x}】` : x === SPAM ? `⚠ ${x}` : x)).join(" · ") : "(empty)"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {f && <span className="small muted">{f.sim.rows.filter((r) => r.path === "debounced").length} keystroke(s) didn&apos;t send a request (debounced)</span>}
        </div>
        <div className="sim-card">
          <span className="sim-card-head"><b>Trending (stream)</b><span className={`sim-tag ${s.trending ? "is-ok" : ""}`}>{s.trending ? (s.decay ? "merged, decaying" : "merged, no decay") : "not merged"}</span></span>
          <ul className="sim-list">
            {trend.length ? trend.map(([q, t]) => <li key={q} className={q === SPAM && !s.blocklist ? "is-bad" : ""}>{q} · {Math.round(t)}</li>) : <li className="muted">nothing spiking</li>}
          </ul>
        </div>
      </div>
    </Shell>
  );
}
