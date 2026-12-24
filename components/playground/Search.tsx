"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Search service (product / content search). 1 tick = 1 s. 50M documents in 8 shards. A query goes to a
   coordinator, which scatters it to every shard, waits for each shard's top hits and merges them: the query is
   as slow as the slowest shard. New documents flow through an indexing queue and become searchable at the next
   refresh. Around it: replicas and hedged requests, routing (hash vs by category), a query cache, deep paging,
   analyzers (stemming, synonyms) and how to change them safely (new index + alias swap). */

const SHARDS = 8;
const IDX_CAP = 3000;     // docs/s the cluster can index when nodes are dedicated

interface Shard { id: number; docs: number; slowUntil: number; down: boolean }
interface St {
  tick: number; log: LogLine[]; seed: number;
  replicas: 1 | 2; hedge: boolean; routing: "hash" | "category"; cache: boolean; paging: "cursor" | "offset"; refresh: 1 | 30; analyzer: "stem" | "plain"; nodes: "split" | "shared"; reindex: "alias" | "inplace";
  qps: number; depth: number; ingest: number;
  shards: Shard[]; backlog: number; lat: number[]; mem: number; hit: number;
  reindexing: number; reindexMode: "alias" | "inplace" | null; newAnalyzer: "stem" | "plain" | null;
  stats: { queries: number; zero: number; errors: number; staleMiss: number; searchableAfter: number; partial: number };
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

function layout(routing: "hash" | "category") {
  // 50M docs; by category, "electronics" lands on shard 0 and is 40% of the catalog
  return Array.from({ length: SHARDS }, (_, i) => ({ id: i, docs: routing === "hash" ? 6.25 : i === 0 ? 20 : 30 / 7, slowUntil: 0, down: false }));
}

function init(seed = 21): St {
  return {
    tick: 0, log: [], seed,
    replicas: 2, hedge: true, routing: "hash", cache: true, paging: "cursor", refresh: 1, analyzer: "stem", nodes: "split", reindex: "alias",
    qps: 400, depth: 1, ingest: 800,
    shards: layout("hash"), backlog: 0, lat: [], mem: 0, hit: 0,
    reindexing: 0, reindexMode: null, newAnalyzer: null,
    stats: { queries: 0, zero: 0, errors: 0, staleMiss: 0, searchableAfter: 1, partial: 0 },
    script: [],
  };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // ── indexing ──
  const reindexLoad = s.reindexing > 0 ? (s.reindexMode === "alias" ? 1500 : 2500) : 0; // re-reading every doc (throttled when building on the side)
  let cap = IDX_CAP * (s.refresh === 1 ? 0.75 : 1);            // frequent refreshes make many small segments to merge
  cap *= s.nodes === "shared" ? 0.8 : 1.5;                      // dedicated indexing nodes have more headroom
  s.backlog += s.ingest + reindexLoad;
  const done = Math.min(s.backlog, cap); s.backlog -= done;
  const lag = s.backlog / cap;
  s.stats.searchableAfter = Math.round((lag + s.refresh / 2 + 0.3) * 10) / 10;
  if (s.stats.searchableAfter > 5) { s.stats.staleMiss += Math.round(s.qps * 0.03); if (s.tick % 5 === 0) emit(s, `New listings take ${s.stats.searchableAfter.toFixed(0)} s to become searchable (indexing backlog ${Math.round(s.backlog).toLocaleString()} docs, refresh every ${s.refresh} s): sellers search for what they just posted and can't find it.`, "bad"); }
  // indexing on the same nodes as queries steals CPU when it's busy
  const idxPressure = s.nodes === "shared" ? Math.min(3, (s.ingest + reindexLoad) / 1500) : 0;

  // reindex progress
  if (s.reindexing > 0) {
    s.reindexing--;
    if (s.reindexing === 0) {
      s.analyzer = s.newAnalyzer!; s.newAnalyzer = null;
      emit(s, s.reindexMode === "alias" ? `New index built and checked: alias "products" now points to it (one atomic switch). Analyzer: ${s.analyzer === "stem" ? "stemming + synonyms" : "plain"}.` : "In-place reindex finished.", "ok");
      s.reindexMode = null;
    }
  }

  // ── queries ──
  const q = s.qps;
  s.hit = s.cache ? 0.45 : 0;
  const lats: number[] = [];
  let zero = 0, errors = 0, partial = 0;
  const totalDocs = s.shards.reduce((a, x) => a + x.docs, 0);
  const perShardHits = s.paging === "offset" ? s.depth * 20 : 20;
  s.mem = Math.round((perShardHits * SHARDS * 2) / 1000 * 10) / 10;   // MB per in-flight query on the coordinator, roughly
  // relevance: query terms that don't match without stemming/synonyms ("running shoes" vs "run shoe")
  const zr = s.reindexMode === "inplace" ? 0.45 : s.analyzer === "plain" ? 0.14 : 0.03;
  for (let i = 0; i < 60; i++) {
    if (rnd(s) < zr) zero++;
    if (rnd(s) < s.hit) { lats.push(2 + rnd(s) * 2); continue; }
    let worst = 0, missing = 0;
    for (const sh of s.shards) {
      const size = sh.docs / (totalDocs / SHARDS);              // 1 = fair share
      const one = () => {
        let ms = 6 * size ** 1.6 + rnd(s) * 6 + idxPressure * 25;
        if (sh.slowUntil > s.tick) ms += 350 + rnd(s) * 300;     // long GC pause on this shard
        if (rnd(s) < 0.01) ms += 120;                            // ordinary tail
        return ms;
      };
      if (sh.down && s.replicas === 1) { missing++; continue; }
      let ms = one();
      if (s.replicas === 2 && (s.hedge || sh.down)) { const other = 6 * size ** 1.6 + rnd(s) * 6 + idxPressure * 25; ms = sh.down ? other : Math.min(ms, 20 + other); }
      worst = Math.max(worst, ms);
    }
    const merge = (perShardHits * SHARDS) / 400;                 // sorting + fetching on the coordinator
    let total = worst + merge + 3;
    if (missing) { partial++; total = Math.max(total, 200); }
    if (total > 1500) { errors++; total = 1500; }
    lats.push(total);
  }
  if (s.paging === "offset" && s.depth > 50 && s.mem > 8) { const oom = Math.round(lats.length * 0.08); errors += oom; if (s.tick % 3 === 0) emit(s, `Bots crawl page ${s.depth}: each shard returns its top ${perShardHits.toLocaleString()} hits and the coordinator sorts ${(perShardHits * SHARDS).toLocaleString()} to show 20. Coordinator heap is full; queries fail.`, "bad"); }
  const scale = q / 60;
  s.stats.queries += q; s.stats.zero += Math.round(zero * scale); s.stats.errors += Math.round(errors * scale); s.stats.partial += Math.round(partial * scale);
  for (const l of lats) s.lat.push(l);
  while (s.lat.length > 600) s.lat.shift();

  const slow = s.shards.find((x) => x.slowUntil > s.tick);
  if (slow && s.tick % 3 === 0 && !(s.replicas === 2 && s.hedge)) emit(s, `Shard ${slow.id} is in a long GC pause: every query waits for it, because the coordinator needs all 8 shards' answers.`, "bad");
  if (s.routing === "category" && s.tick % 6 === 0) emit(s, `Shard 0 holds all of "electronics", 40% of the catalog; every query waits for that one big shard.`, "warn");
  if (s.reindexMode === "inplace" && s.tick % 3 === 0) emit(s, "Reindexing in place: half the documents are analysed the old way, half the new way. Results are inconsistent and many queries return nothing.", "bad");
  if (s.analyzer === "plain" && !s.reindexing && s.tick % 7 === 0) emit(s, `No stemming or synonyms: "running shoes" doesn't match "run shoe" or "sneakers". ${Math.round(zr0(s) * 100)}% of searches return nothing.`, "warn");
}
const zr0 = (s: St) => (s.analyzer === "plain" ? 0.14 : 0.03);

function startReindex(s: St, to: "stem" | "plain") {
  s.newAnalyzer = to; s.reindexing = 14; s.reindexMode = s.reindex;
  emit(s, s.reindex === "alias" ? "Analyzer change: building a new index (products_v2) in the background from the source of truth; live queries keep using v1 through the alias." : "Analyzer change applied to the live index: documents are being re-analysed in place.", s.reindex === "alias" ? "info" : "warn");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
/** a scripted fix: Reset replays the scenario's events but leaves fixes to the controls */
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Scatter, gather, merge",
    watch: "400 queries/s over 50M documents in 8 shards of 6M each. The coordinator sends each query to all 8 shards, each returns its top 20 by score, and the coordinator merges them into one page: p99 around 30 ms. 45% of queries are popular ones served from the cache. New listings are searchable about a second after they're written.",
    lesson: "A query is as fast as its slowest shard; keep shards even and small enough to answer in milliseconds.",
    setup: () => {},
  },
  {
    id: "tail", tag: "failure", title: "One slow shard, every query slow",
    watch: "Each shard has a single copy. From t5 shard 3 has long GC pauses. Because the coordinator needs all 8 answers, every query that isn't cached waits for shard 3: p99 jumps to over half a second. At t18 each shard gets a replica and the coordinator hedges: if a copy hasn't answered in ~20 ms it asks the other one and takes the first answer.",
    lesson: "Fan-out multiplies tail latency; replicas plus hedged requests (or a deadline with partial results) cut it.",
    setup: (s) => { s.replicas = 1; s.hedge = false; at(s, 5, (x) => { x.shards[3].slowUntil = 999; emit(x, "Shard 3: long garbage-collection pauses (a big heap and a bad query pattern).", "warn"); }); fix(s, 18, (x) => { x.replicas = 2; x.hedge = true; emit(x, "Replica per shard + hedged requests after 20 ms.", "ok"); }); },
  },
  {
    id: "skew", tag: "gotcha", title: "Sharding by category",
    watch: "Documents are routed to shards by category so that filtered queries hit fewer shards. But electronics is 40% of the catalog: shard 0 holds 20M documents, the others about 4M. Every unfiltered query waits for the big shard, so p99 is several times higher than it should be. Switch routing to 'hash of doc id' and press Reset: shards are even again.",
    lesson: "Route by a high-cardinality key (doc id) so shards stay even; use filters, not placement, for categories.",
    setup: (s) => { s.routing = "category"; s.shards = layout("category"); },
  },
  {
    id: "fresh", tag: "gotcha", title: "Refresh interval vs freshness",
    watch: "The index refreshes every 30 s to save indexing work, so a new listing can take up to 30 s to show up. Sellers post an item, search for it, don't find it and post it again. At t15 refresh drops to 1 s: listings are searchable within about a second. That costs indexing throughput (many small segments to merge), which matters in the next scenario.",
    lesson: "Freshness is a dial: refresh interval trades indexing throughput for how soon new documents are searchable.",
    setup: (s) => { s.refresh = 30; fix(s, 15, (x) => { x.refresh = 1; emit(x, "Refresh interval: 1 s.", "ok"); }); },
  },
  {
    id: "bulk", tag: "scale", title: "A bulk import on query nodes",
    watch: "Indexing and queries run on the same nodes. At t5 a marketplace imports 4,000 listings per second for a while. Indexing falls behind (new items take longer and longer to appear) and steals CPU from queries, so p99 rises too. At t16 indexing moves to dedicated nodes and query latency recovers at once; the backlog drains after the import ends at t24.",
    lesson: "Isolate indexing from serving, and put bulk loads behind a queue with a rate limit.",
    setup: (s) => { s.nodes = "shared"; at(s, 5, (x) => { x.ingest = 4000; emit(x, "Bulk import started: 4,000 listings/s.", "warn"); }); fix(s, 16, (x) => { x.nodes = "split"; emit(x, "Indexing moved to dedicated nodes; queries are no longer competing for CPU.", "ok"); }); at(s, 24, (x) => { x.ingest = 800; emit(x, "Bulk import finished.", "info"); }); },
  },
  {
    id: "deep", tag: "gotcha", title: "Deep paging",
    watch: "A scraper walks results with ?page=500. With offset paging, showing results 10,000–10,020 means every shard returns its top 10,020 hits and the coordinator sorts 80,000 to keep 20. Memory per query explodes, latency climbs and queries start to fail. At t15 paging uses a cursor (search_after the last sort value): each shard returns 20 again.",
    lesson: "Use cursor-based paging for deep results, and cap how deep offset paging can go.",
    setup: (s) => { s.paging = "offset"; at(s, 4, (x) => { x.depth = 500; emit(x, "A scraper starts walking every page of results.", "warn"); }); fix(s, 15, (x) => { x.paging = "cursor"; emit(x, "Paging switched to cursors (search_after); offsets limited to the first 50 pages.", "ok"); }); },
  },
  {
    id: "zero", tag: "gotcha", title: "Searches that find nothing",
    watch: "Text is indexed exactly as written: no lower-casing beyond the basics, no stemming, no synonyms. \"running shoes\" doesn't match a listing titled \"Run Shoe\" or \"sneakers\", and about 14% of searches return nothing (zero-result rate). At t8 the team adds stemming and a synonym list. That changes how every document is analysed, so it needs a reindex: watch the next scenario for how to do it safely.",
    lesson: "Relevance starts at analysis: tokenisation, stemming and synonyms decide what can match at all.",
    setup: (s) => { s.analyzer = "plain"; at(s, 8, (x) => startReindex(x, "stem")); },
  },
  {
    id: "reindex", tag: "failure", title: "Changing the analyzer in place",
    watch: "The new analyzer is applied to the live index while documents are re-processed. For 14 seconds half the index is analysed one way and half another: queries match inconsistently and the zero-result rate jumps to around 45%, and the unthrottled reindex competes with live indexing. Set Reindex to 'new index + alias swap' and press Reset: v2 is built on the side, checked, then the alias flips in one step.",
    lesson: "Never change mappings in place. Build a new index, dual-write, verify, swap an alias; keep the old one for rollback.",
    setup: (s) => { s.analyzer = "plain"; s.reindex = "inplace"; at(s, 6, (x) => startReindex(x, "stem")); },
  },
  {
    id: "down", tag: "failure", title: "A node dies",
    watch: "At t6 the node holding shard 5 dies. With one copy per shard, the coordinator either waits for a timeout or returns partial results (some matches are simply missing). At t16 replicas are turned on: the copy of shard 5 on another node answers instead, and results are complete again.",
    lesson: "Every shard needs a replica on a different node; decide explicitly whether to return partial results or fail.",
    setup: (s) => { s.replicas = 1; s.hedge = false; at(s, 6, (x) => { x.shards[5].down = true; emit(x, "Node with shard 5 crashed.", "bad"); }); fix(s, 16, (x) => { x.replicas = 2; x.hedge = true; emit(x, "Replicas on: shard 5's copy on another node takes over.", "ok"); }); },
  },
];

export function SearchPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `50M documents in ${SHARDS} shards; ${n.qps} queries/s.`, "ok");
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
    const o = ref.current; const n = init();
    const sc = SCN.find((x) => x.id === active); if (sc) sc.setup(n);
    n.script = n.script.filter((x) => !x.fix);
    Object.assign(n, { replicas: o.replicas, hedge: o.hedge, routing: o.routing, cache: o.cache, paging: o.paging, refresh: o.refresh, nodes: o.nodes, reindex: o.reindex });
    n.shards = layout(n.routing).map((x, i) => ({ ...x, slowUntil: n.shards[i].slowUntil, down: n.shards[i].down }));
    hello(n); ref.current = n; force();
  };

  const lat = [...s.lat].sort((a, b) => a - b);
  const pct = (p: number) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))]) : 0);
  const p50 = pct(0.5), p99 = pct(0.99);
  const st = s.stats;
  const zr = st.queries ? (st.zero / st.queries) * 100 : 0;
  const metrics: Metric[] = [
    { label: "query p50", value: `${p50} ms`, tone: p50 > 60 ? "bad" : "ok" },
    { label: "query p99", value: `${p99} ms`, tone: p99 > 200 ? "bad" : "ok" },
    { label: "zero-result rate", value: `${zr.toFixed(1)}%`, tone: zr > 6 ? "bad" : "ok" },
    { label: "failed queries", value: st.errors.toLocaleString(), tone: st.errors ? "bad" : "ok" },
    { label: "partial results", value: st.partial.toLocaleString(), tone: st.partial ? "bad" : "ok" },
    { label: "searchable after", value: `${st.searchableAfter.toFixed(1)} s`, tone: st.searchableAfter > 5 ? "bad" : "ok" },
    { label: "indexing backlog", value: Math.round(s.backlog).toLocaleString(), tone: s.backlog > 10000 ? "bad" : "ok" },
    { label: "cache hit", value: `${Math.round(s.hit * 100)}%`, tone: "accent" },
    { label: "coordinator MB/query", value: s.mem, tone: s.mem > 8 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Cluster">
        <Seg value={String(s.replicas) as "1" | "2"} options={[["2", "replica per shard"], ["1", "one copy"]]} onChange={(v) => act((x) => { x.replicas = v === "2" ? 2 : 1; })} />
        <Toggle on={s.hedge} label="Hedge slow shard requests (20 ms)" onChange={(v) => act((x) => { x.hedge = v; })} />
        <Seg value={s.routing} options={[["hash", "route by doc id hash"], ["category", "route by category"]]} onChange={(v) => act((x) => { x.routing = v; x.shards = layout(v).map((y, i) => ({ ...y, slowUntil: x.shards[i].slowUntil, down: x.shards[i].down })); })} />
        <Seg value={s.nodes} options={[["split", "dedicated indexing nodes"], ["shared", "index on query nodes"]]} onChange={(v) => act((x) => { x.nodes = v; })} />
      </G>
      <G title="Queries & indexing">
        <Toggle on={s.cache} label="Cache popular queries" onChange={(v) => act((x) => { x.cache = v; })} />
        <Seg value={s.paging} options={[["cursor", "cursor paging"], ["offset", "offset paging"]]} onChange={(v) => act((x) => { x.paging = v; })} />
        <Seg value={String(s.refresh) as "1" | "30"} options={[["1", "refresh 1 s"], ["30", "refresh 30 s"]]} onChange={(v) => act((x) => { x.refresh = v === "1" ? 1 : 30; })} />
        <Seg value={s.reindex} options={[["alias", "new index + alias swap"], ["inplace", "reindex in place"]]} onChange={(v) => act((x) => { x.reindex = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { const sh = x.shards[3]; sh.slowUntil = sh.slowUntil > x.tick ? 0 : x.tick + 15; })}>GC pause on shard 3</button>
          <button className="btn" onClick={() => act((x) => { x.shards[5].down = !x.shards[5].down; })}>{s.shards[5].down ? "Restore shard 5" : "Kill shard 5's node"}</button>
          <button className="btn" onClick={() => act((x) => { x.ingest = x.ingest > 1000 ? 800 : 4000; })}>{s.ingest > 1000 ? "End bulk import" : "Bulk import"}</button>
          <button className="btn" disabled={s.reindexing > 0} onClick={() => act((x) => startReindex(x, x.analyzer === "stem" ? "plain" : "stem"))}>Change analyzer</button>
        </div>
      </G>
    </>
  );

  const max = Math.max(...s.shards.map((x) => x.docs));
  return (
    <Shell name="search" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>queries</em><b>{s.qps}/s · {Math.round(s.hit * 100)}% from cache</b></span>
        <span><em>coordinator</em><b>scatter to {SHARDS} shards · merge top {s.paging === "offset" ? (s.depth * 20).toLocaleString() : 20} each</b></span>
        <span className={s.stats.searchableAfter > 5 ? "is-bad" : ""}><em>indexing</em><b>{s.ingest.toLocaleString()} docs/s · refresh {s.refresh} s</b></span>
        <span className={s.reindexMode === "inplace" ? "is-bad" : ""}><em>analyzer</em><b>{s.analyzer === "stem" ? "stemming + synonyms" : "plain tokens"}{s.reindexing ? ` → rebuilding (${s.reindexing} s)` : ""}</b></span>
      </div>
      <div className="sim-label">Shards (documents, millions)</div>
      <div className="sim-grid cols-3">
        {s.shards.map((sh) => {
          const slow = sh.slowUntil > s.tick;
          return (
            <div key={sh.id} className={`sim-card ${sh.down ? (s.replicas === 2 ? "is-warn" : "is-down") : slow ? (s.replicas === 2 && s.hedge ? "is-warn" : "is-down") : "is-ok"}`}>
              <span className="sim-card-head"><b>shard {sh.id}</b><span className="sim-tag">{sh.docs.toFixed(1)}M</span></span>
              <span className="sim-bar"><span style={{ width: `${(sh.docs / max) * 100}%` }} /><em>{sh.down ? (s.replicas === 2 ? "primary down, replica serving" : "down: results missing") : slow ? "GC pause" : s.replicas === 2 ? "primary + replica" : "one copy"}</em></span>
            </div>
          );
        })}
      </div>
    </Shell>
  );
}

export const __search = { init, step, SCN };
