"use client";

import { useMemo, useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* A 10 km × 10 km city with 3,000 businesses (most downtown, a few in the suburbs), 1 unit = 100 m.
   Each tick (1 s) the search service answers "<category> near me, open now" for one user: it picks a radius
   (fixed 1 km or adaptive), filters by category and open-now (local hours or a naive UTC check), ranks by rating
   (plain mean or Bayesian) minus distance, and reads from either the search index (synced by CDC or a nightly
   rebuild) or the primary DB. Query load goes through a cache keyed by exact coordinates or by geohash cell.
   A viral place receives reviews whose counters are updated by read-modify-write or atomically. */

type Cat = "pizza" | "coffee" | "sushi" | "tacos" | "bar" | "bakery";
const CATS: Cat[] = ["pizza", "coffee", "sushi", "tacos", "bar", "bakery"];
const HOURS: Record<Cat, [number, number]> = { pizza: [11, 23], coffee: [6, 17], sushi: [11.5, 22], tacos: [10, 3], bar: [17, 2], bakery: [4, 13] };
const NOUN: Record<Cat, string> = { pizza: "Pizza", coffee: "Coffee", sushi: "Sushi", tacos: "Tacos", bar: "Tavern", bakery: "Bakery" };
const ADJ = ["Golden", "Little", "Corner", "Blue Door", "Old Town", "Sunny", "Brick", "Lucky", "Urban", "Green", "Harbor", "Union", "Copper", "Maple", "North", "Velvet"];
const N = 3000, DT = { x: 40, y: 45 }, SUB = { x: 85, y: 80 };
const M = 3.7, C = 20, IDX_CAP = 20_000, PRI_CAP = 1_500, BASE_QPS = 20_000, RUSH_QPS = 100_000, TZ = 5;
const STEPS = [0.5, 1, 2, 4, 8, 16];

interface Biz { id: number; name: string; cat: Cat; x: number; y: number; count: number; sum: number; open: number; close: number }

function mulberry(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const BIZ: Biz[] = (() => {
  const r = mulberry(21), out: Biz[] = [];
  const gauss = () => (r() + r() + r() + r() - 2) * 1.7;
  for (let i = 0; i < N; i++) {
    const cat = CATS[Math.floor(r() * CATS.length)];
    const down = r() < (cat === "sushi" ? 0.9 : 0.85);
    let x = down ? DT.x + gauss() * 8 : r() * 100, y = down ? DT.y + gauss() * 8 : r() * 100;
    x = Math.max(0.5, Math.min(99.5, x)); y = Math.max(0.5, Math.min(99.5, y));
    if (cat === "sushi" && Math.hypot(x - SUB.x, y - SUB.y) < 11) { x = DT.x + gauss() * 8; y = DT.y + gauss() * 8; }
    const fresh = r() < 0.02;
    const count = fresh ? 1 + Math.floor(r() * 2) : Math.floor(Math.exp(1 + r() * 6));
    const q = fresh ? 5 : 3 + r() * 1.6;
    const [o, c] = HOURS[cat];
    out.push({ id: i, name: `${ADJ[Math.floor(r() * ADJ.length)]} ${NOUN[cat]}`, cat, x, y, count, sum: Math.round(q * count * 10) / 10, open: o, close: c });
  }
  const sp = (id: number, name: string, cat: Cat, x: number, y: number, count: number, avg: number) => { out[id] = { ...out[id], name, cat, x, y, count, sum: avg * count, open: HOURS[cat][0], close: HOURS[cat][1] }; };
  sp(0, "Luigi's", "pizza", 41.5, 44.6, 1240, 4.7);
  sp(1, "Forno Rosso", "pizza", 40.6, 46.2, 860, 4.6);
  sp(2, "Brand New Pizza", "pizza", 40.4, 45.3, 1, 5);
  sp(3, "Dumpling Lab", "sushi", 38.5, 44, 300, 4.5);
  return out;
})();

const isOpen = (b: Biz, h: number) => (b.open < b.close ? h >= b.open && h < b.close : h >= b.open || h < b.close);
const naiveOpen = (b: Biz, h: number) => { const u = (h + TZ) % 24; return u >= b.open && u < b.close; };

interface Hit { b: Biz; d: number; score: number; rating: number; closedNow: boolean; gone: boolean }
interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  store: "index" | "primary"; radius: "adaptive" | "fixed"; rank: "bayes" | "mean"; sync: "cdc" | "nightly"; hours: "local" | "naive"; cache: "cell" | "exact"; counters: "atomic" | "rmw";
  where: "down" | "sub"; cat: Cat | "any"; hour: number; qps: number;
  gone: Set<number>; idxGone: Set<number>; pend: { id: number; at: number }[];
  viral: number; written: number; counted: number; lastWritten: number;
  // derived
  results: Hit[]; radiusKm: number; cands: number; missing: number; hit: number; load: number; p99: number;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const k = (n: number) => (n >= 1e4 ? `${Math.round(n / 1000)}K` : Math.round(n).toLocaleString());
const hh = (h: number) => `${String(Math.floor(h) % 24).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;

function init(): St {
  return {
    tick: 0, log: [], flags: {}, script: [],
    store: "index", radius: "adaptive", rank: "bayes", sync: "cdc", hours: "local", cache: "cell", counters: "atomic",
    where: "down", cat: "pizza", hour: 12.5, qps: BASE_QPS,
    gone: new Set(), idxGone: new Set(), pend: [], viral: 0, written: 0, counted: 0, lastWritten: 0,
    results: [], radiusKm: 0, cands: 0, missing: 0, hit: 0, load: 0, p99: 0,
  };
}

const user = (s: St) => (s.where === "down" ? { x: 41, y: 45 } : SUB);
const ratingOf = (s: St, b: Biz) => {
  const count = b.count + (b.id === 3 ? s.counted : 0), sum = b.sum + (b.id === 3 ? s.counted * 4.5 : 0);
  return { count, mean: sum / count, score: s.rank === "bayes" ? (C * M + sum) / (C + count) : sum / count };
};

function search(s: St) {
  const u = user(s), indexed = s.store === "primary" ? s.gone : s.idxGone;
  const open = (b: Biz) => (s.hours === "local" ? isOpen(b, s.hour) : naiveOpen(b, s.hour));
  const pool = BIZ.filter((b) => (s.cat === "any" || b.cat === s.cat) && !indexed.has(b.id)).map((b) => ({ b, d: Math.hypot(b.x - u.x, b.y - u.y) / 10 }));
  let r = 1, cands = pool.filter((p) => p.d <= 1 && open(p.b));
  if (s.radius === "adaptive") for (const step of STEPS) { r = step; cands = pool.filter((p) => p.d <= step && open(p.b)); if (cands.length >= 10) break; }
  const truthOpen = pool.filter((p) => p.d <= r && isOpen(p.b, s.hour) && !s.gone.has(p.b.id));
  s.missing = truthOpen.filter((p) => !open(p.b)).length;
  s.radiusKm = r; s.cands = cands.length;
  s.results = cands.map((p) => { const rt = ratingOf(s, p.b); return { b: p.b, d: p.d, rating: rt.mean, score: rt.score - 0.25 * p.d, closedNow: !isOpen(p.b, s.hour), gone: s.gone.has(p.b.id) }; })
    .sort((a, b) => b.score - a.score).slice(0, 10);
}

function close(s: St, id: number) {
  s.gone.add(id);
  if (s.sync === "cdc") s.pend.push({ id, at: s.tick + 1 });
  emit(s, `${BIZ[id].name} closes for good; the owner marks it closed. ${s.sync === "cdc" ? "The change is in the primary DB and on the CDC stream." : "The primary DB has it; the search index won't until tonight's rebuild."}`, "warn");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  /* index sync */
  if (s.sync === "cdc") { for (const id of s.gone) if (!s.idxGone.has(id) && !s.pend.some((p) => p.id === id)) s.pend.push({ id, at: s.tick + 1 }); }
  s.pend = s.pend.filter((p) => { if (p.at <= s.tick && s.sync === "cdc") { s.idxGone.add(p.id); return false; } return true; });

  search(s);

  /* load and latency */
  s.hit = s.cache === "cell" ? 0.85 : 0.03;
  s.load = s.qps * (1 - s.hit);
  const cap = s.store === "index" ? IDX_CAP : PRI_CAP;
  const base = s.store === "index" ? 25 + s.cands * 0.15 : 140 + s.cands * 2;
  s.p99 = Math.min(5000, base * (1 + Math.max(0, s.load / cap - 1) * 10) * (1.6 + ((s.tick * 7) % 5) / 20));
  if (s.store === "primary") once(s, "pri", `Search runs on the primary DB: a bounding-box query plus a text match per request, ${k(s.load)} uncached searches/s against ~${k(PRI_CAP)}/s. CPU is pinned, and review writes on the same database slow down too.`, "bad");
  if (s.store === "index" && s.load > IDX_CAP) once(s, "rush", `Lunch rush: ${k(s.qps)} searches/s. Cache keys include exact coordinates, so two people on the same block never share an entry: ${(s.hit * 100).toFixed(0)}% hits and ${k(s.load)} queries/s reach the index (capacity ${k(IDX_CAP)}/s).`, "bad");

  /* a viral place's review counters */
  if (s.viral) {
    s.written += s.viral;
    s.counted += s.counters === "atomic" ? s.viral : Math.round(s.viral / 4);
    if (s.counters === "rmw") once(s, "rmw", `Dumpling Lab gets ${s.viral} reviews/s. Each request reads (sum, count), adds its review and writes both back; concurrent requests overwrite each other's increments.`, "bad");
  }

  const top = s.results[0];
  if (top && top.b.id === 2) once(s, "fresh", `Top result: Brand New Pizza, ★5.0 from 1 review, above Luigi's (★4.7 from 1,240).`, "bad");
  if (s.sync === "nightly" && s.results.some((r) => r.gone)) once(s, `gone${[...s.gone].join()}`, `A permanently closed place is still in the results: the index hasn't heard about it.`, "bad");
  if (s.radius === "fixed" && s.results.length === 0) once(s, "empty", `No ${s.cat} within 1 km of a suburban user: "no results", even though there are places a short drive away.`, "bad");
  if (s.hours === "naive" && s.missing > 0) once(s, "tz", `It's ${hh(s.hour)} locally. "Open now" is checked against the server's UTC clock (${hh((s.hour + TZ) % 24)}) and "open 17:00–02:00" never matches. Late-night places vanish while bakeries that open at 04:00 appear.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Pizza near me, open now",
    watch: "A user downtown at 12:30 searches for pizza that's open now. The search index filters by distance, category and opening hours, widens the radius only if it finds fewer than 10, and ranks by Bayesian rating minus distance. Popular area + query pairs come from a cache keyed by geohash cell.",
    lesson: "Search index (geo + text + filters) fed by CDC, adaptive radius, Bayesian ranking, cell-keyed cache.",
    setup: () => {},
  },
  {
    id: "radius", tag: "gotcha", title: "A fixed 1 km radius",
    watch: "A user in the suburbs searches for sushi within a fixed 1 km: nothing, though there's sushi a short drive away. Downtown the same 1 km circle would hold hundreds of candidates to score. At 0:10 the radius adapts: start small, double until there are at least 10 results.",
    lesson: "Expand rings until you have enough results; shrink them where it's dense.",
    setup: (s) => { s.where = "sub"; s.cat = "sushi"; s.radius = "fixed"; fix(s, 10, "Adaptive radius: 0.5 → 1 → 2 → 4 km until 10 results.", (x) => { x.radius = "adaptive"; }); },
  },
  {
    id: "rank", tag: "gotcha", title: "Ranking by average rating",
    watch: "Ranked by the plain average, a place with one 5-star review beats one with 1,240 reviews averaging 4.7. At 0:10 ranking uses a Bayesian average: every place starts with 20 imaginary reviews at the city mean (3.7), which real reviews outweigh only when there are enough of them.",
    lesson: "Shrink small samples toward the mean before ranking.",
    setup: (s) => { s.rank = "mean"; fix(s, 10, "Bayesian average: (20 × 3.7 + sum) / (20 + count).", (x) => { x.rank = "bayes"; }); },
  },
  {
    id: "primary", tag: "scale", title: "Searching the primary database",
    watch: "Searches run as SQL on the primary: a bounding box on lat/lng plus a text match. With 20K searches/s (3K after the cache) it needs far more than the ~1.5K/s it can serve, so p99 climbs to seconds and review writes on the same box suffer. At 0:15 searches go to a search index (geo_point + inverted index) kept in sync by CDC.",
    lesson: "Keep the primary for writes; serve search from an index built for it.",
    setup: (s) => { s.store = "primary"; fix(s, 15, "Searches now hit the search index (3 replicas), fed by CDC from the primary.", (x) => { x.store = "index"; }); },
  },
  {
    id: "stale", tag: "failure", title: "A nightly index rebuild",
    watch: "The index is rebuilt from the database every night. At 0:03 Luigi's, the top pizza result, closes for good; the database knows, but the index keeps showing it until tonight. At 0:15 changes flow through CDC (Debezium → Kafka → indexer), and when Forno Rosso closes at 0:20 it leaves the results within a second.",
    lesson: "Stream changes into the index (CDC); keep the nightly rebuild only as a backstop.",
    setup: (s) => {
      s.sync = "nightly"; at(s, 3, (x) => close(x, 0));
      fix(s, 15, "CDC on: every change in the primary reaches the index within ~1 s.", (x) => { x.sync = "cdc"; });
      at(s, 20, (x) => close(x, 1));
    },
  },
  {
    id: "tz", tag: "gotcha", title: "Open now, at 23:30",
    watch: "It's 23:30 locally (UTC-5). The open-now filter compares stored hours with the server's UTC clock (04:30) and checks open ≤ hour < close, which never matches overnight hours like 17:00–02:00. Late-night taco places and bars disappear; bakeries opening at 04:00 UTC appear though they're closed. At 0:15 hours are evaluated in each business's own time zone, with overnight spans handled.",
    lesson: "Store hours in local time with a time zone; handle spans that cross midnight.",
    setup: (s) => { s.hour = 23.5; s.cat = "any"; s.hours = "naive"; fix(s, 15, "Open-now is evaluated in the business's local time zone; spans that cross midnight are split.", (x) => { x.hours = "local"; }); },
  },
  {
    id: "rush", tag: "scale", title: "Lunch rush",
    watch: "At 0:03 searches jump to 100K/s. The cache key includes the exact coordinates, so two people on the same block never share an entry; almost everything reaches the index and its p99 shoots up. At 0:15 the key is (geohash cell, normalized query, filters): neighbours share entries and 85% are hits.",
    lesson: "Quantize location into cells for cache keys; rank within the cell's results.",
    setup: (s) => { s.cat = "coffee"; s.cache = "exact"; at(s, 3, (x) => { x.qps = RUSH_QPS; emit(x, "Lunch rush: 100K searches/s.", "warn"); }); fix(s, 15, "Cache key: (geohash6 cell, query, filters).", (x) => { x.cache = "cell"; }); },
  },
  {
    id: "viral", tag: "durability", title: "A viral place's rating",
    watch: "Dumpling Lab goes viral: 200 reviews/s. Each review request reads (rating sum, review count), adds itself and writes both back. Concurrent requests overwrite each other, so most reviews never make it into the counters. At 0:20 the update is atomic: UPDATE ... SET sum = sum + ?, count = count + 1.",
    lesson: "Update aggregates atomically (or recompute from the reviews), never read-modify-write.",
    setup: (s) => {
      s.cat = "sushi"; s.counters = "rmw"; at(s, 2, (x) => { x.viral = 200; });
      fix(s, 20, "Counters are updated atomically in the same transaction as the review insert.", (x) => { emit(x, `Before: ${k(x.counted)} of ${k(x.written)} reviews counted.`, "bad"); x.counters = "atomic"; x.written = 0; x.counted = 0; });
    },
  },
];

export function PlacesPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => { emit(n, "A user opens the app and searches nearby.", "ok"); search(n); };
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); search(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { store: o.store, radius: o.radius, rank: o.rank, sync: o.sync, hours: o.hours, cache: o.cache, counters: o.counters, where: o.where, cat: o.cat, hour: o.hour });
    hello(n); ref.current = n; setActive(null); force();
  };

  const u = user(s);
  const top = s.results[0];
  const topR = top ? ratingOf(s, top.b) : null;
  const shownClosed = s.results.filter((r) => r.gone || r.closedNow).length;
  const metrics: Metric[] = [
    { label: "search p99", value: s.tick ? `${Math.round(s.p99).toLocaleString()} ms` : "—", tone: s.p99 > 300 ? "bad" : "ok" },
    { label: "results", value: `${s.results.length} within ${s.radiusKm} km`, tone: s.results.length === 0 ? "bad" : "ok" },
    { label: "candidates scored", value: k(s.cands) },
    { label: "top result", value: top && topR ? `★${topR.mean.toFixed(1)} · ${k(topR.count)} review${topR.count === 1 ? "" : "s"}` : "—", tone: topR && topR.count < 10 ? "bad" : "ok" },
    { label: "shown but closed", value: shownClosed, tone: shownClosed ? "bad" : "ok" },
    { label: "open places missing", value: s.missing, tone: s.missing ? "bad" : "ok" },
    { label: "cache hit ratio", value: `${Math.round(s.hit * 100)}%`, tone: s.hit < 0.5 ? "bad" : "ok" },
    s.store === "index"
      ? { label: "search index queries/s", value: `${k(s.load)} / ${k(IDX_CAP)}`, tone: s.load > IDX_CAP ? "bad" : "ok" }
      : { label: "primary DB load (search)", value: `${Math.round((s.load / PRI_CAP) * 100)}%`, tone: s.load > PRI_CAP ? "bad" : "ok" },
    { label: "Dumpling Lab reviews counted", value: s.written ? `${k(s.counted)} of ${k(s.written)}` : "—", tone: s.counted < s.written ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Query">
        <Seg value={s.where} options={[["down", "user downtown"], ["sub", "user in suburbs"]]} onChange={(v) => act((x) => { x.where = v; })} />
        <Seg value={s.cat} options={[["pizza", "pizza"], ["coffee", "coffee"], ["sushi", "sushi"], ["any", "anything"]]} onChange={(v) => act((x) => { x.cat = v; })} />
        <Seg value={s.hour} options={[[12.5, "12:30"], [23.5, "23:30"]]} onChange={(v) => act((x) => { x.hour = v; })} />
      </G>
      <G title="Search">
        <Seg value={s.store} options={[["index", "search index"], ["primary", "primary DB"]]} onChange={(v) => act((x) => { x.store = v; })} />
        <Seg value={s.radius} options={[["adaptive", "adaptive radius"], ["fixed", "fixed 1 km"]]} onChange={(v) => act((x) => { x.radius = v; })} />
        <Seg value={s.rank} options={[["bayes", "Bayesian rating"], ["mean", "plain average"]]} onChange={(v) => act((x) => { x.rank = v; })} />
        <Seg value={s.hours} options={[["local", "hours in local tz"], ["naive", "server UTC clock"]]} onChange={(v) => act((x) => { x.hours = v; })} />
        <Seg value={s.cache} options={[["cell", "cache by geohash cell"], ["exact", "cache by exact lat/lng"]]} onChange={(v) => act((x) => { x.cache = v; })} />
      </G>
      <G title="Data">
        <Seg value={s.sync} options={[["cdc", "index via CDC"], ["nightly", "nightly rebuild"]]} onChange={(v) => act((x) => { x.sync = v; })} />
        <Seg value={s.counters} options={[["atomic", "atomic counters"], ["rmw", "read-modify-write"]]} onChange={(v) => act((x) => { x.counters = v; })} />
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Toggle on={s.qps > BASE_QPS} label="Lunch rush (100K/s)" onChange={(v) => act((x) => { x.qps = v ? RUSH_QPS : BASE_QPS; })} />
          <Toggle on={s.viral > 0} label="Dumpling Lab goes viral" onChange={(v) => act((x) => { x.viral = v ? 200 : 0; })} />
          <button className="btn btn-sm" onClick={() => act((x) => { const t = x.results.find((r) => !x.gone.has(r.b.id)); if (t) close(x, t.b.id); })}>Close the top result</button>
        </div>
      </G>
    </>
  );

  const dots = useMemo(() => BIZ.map((b) => ({ b, on: s.cat === "any" || b.cat === s.cat })), [s.cat]);
  const shownIds = new Map(s.results.map((r, i) => [r.b.id, i + 1]));
  // zoom the map to the search area (at least 2 km across, at most the whole city)
  const V = Math.max(24, Math.min(100, s.radiusKm * 10 * 3.8)), VH = V * 0.6;
  const vx = Math.max(0, Math.min(100 - V, u.x - V / 2)), vy = Math.max(0, Math.min(100 - VH, u.y - VH / 2)), z = V / 100;
  return (
    <Shell name="places" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>local time</em><b>{hh(s.hour)}</b></span>
        <span><em>query</em><b>{s.cat === "any" ? "anything" : s.cat}, open now</b></span>
        <span><em>searches</em><b>{k(s.qps)}/s</b></span>
        <span><em>index freshness</em><b>{s.store === "primary" ? "n/a (primary)" : s.sync === "cdc" ? "~1 s (CDC)" : "up to 24 h"}</b></span>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        <svg viewBox={`${vx} ${vy} ${V} ${VH}`} style={{ width: "100%", height: "auto", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 8 }} role="img" aria-label="Map of businesses around the user and the search radius">
          {dots.map(({ b, on }) => (
            <circle key={b.id} cx={b.x} cy={b.y} r={(on ? 0.5 : 0.32) * z * 1.6} fill={s.gone.has(b.id) ? "var(--bad)" : on ? "var(--text)" : "var(--muted)"} opacity={on ? 0.55 : 0.2} />
          ))}
          <circle cx={u.x} cy={u.y} r={s.radiusKm * 10} fill="var(--accent)" fillOpacity={0.08} stroke="var(--accent)" strokeWidth={0.4 * z} strokeDasharray={`${1.5 * z} ${1 * z}`} />
          {s.results.map((r, i) => (
            <g key={r.b.id}>
              <circle cx={r.b.x} cy={r.b.y} r={1.6 * z} fill={r.gone || r.closedNow ? "var(--bad)" : "var(--ok)"} />
              <text x={r.b.x} y={r.b.y + 0.8 * z} textAnchor="middle" fontSize={2.2 * z} fill="var(--panel)" fontWeight={700}>{i + 1}</text>
            </g>
          ))}
          <circle cx={u.x} cy={u.y} r={1.3 * z} fill="var(--accent)" stroke="var(--panel)" strokeWidth={0.5 * z} />
        </svg>
        <div className="small muted">View {(V / 10).toFixed(1)} km across · dashed circle = search radius ({s.radiusKm} km) · numbers = result rank · red = closed</div>
        <div className="sim-table-wrap">
          <table className="sim-table">
            <thead><tr><th>#</th><th>place</th><th>rating</th><th>km</th></tr></thead>
            <tbody>
              {s.results.slice(0, 8).map((r, i) => {
                const rt = ratingOf(s, r.b);
                return (
                  <tr key={r.b.id} style={{ color: r.gone || r.closedNow ? "var(--bad)" : undefined }}>
                    <td>{i + 1}</td>
                    <td>{r.b.name}{r.gone ? " · CLOSED FOR GOOD" : r.closedNow ? " · closed now" : ""}</td>
                    <td className="sim-mono">★{rt.mean.toFixed(1)} ({k(rt.count)})</td>
                    <td className="sim-mono">{r.d.toFixed(1)}</td>
                  </tr>
                );
              })}
              {s.results.length === 0 && <tr><td colSpan={4} className="muted">No results within {s.radiusKm} km</td></tr>}
            </tbody>
          </table>
          {shownIds.size > 8 && <div className="small muted">+{shownIds.size - 8} more</div>}
        </div>
      </div>
    </Shell>
  );
}
