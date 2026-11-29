"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

interface Doc { id: number; text: string }
interface Copy { shard: number; primary: boolean; node: number }
interface EState {
  tick: number; log: LogLine[]; nodes: { id: number; up: boolean }[]; primaries: number; replicas: number; copies: Copy[];
  db: Doc[]; buffer: { doc: Doc; at: number }[]; searchable: Map<number, Doc>; nextId: number;
  cfg: { refresh: number; stem: boolean; stop: boolean; cdcLag: number; ingest: number };
  query: string; from: number; size: number;
  last: { hits: { doc: Doc; score: number; shard: number }[]; shardsAsked: number; shardsFailed: number; docsShipped: number; tookMs: number } | null;
  stats: { indexed: number; searches: number; misses: number; partial: number; staleHits: number };
  script: { at: number; run: (s: EState) => void }[];
}

const STOP = new Set(["the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "with", "is"]);
const CORPUS = [
  "Nike running shoes for marathon training", "Lightweight trail running shoe", "Red running jacket with hood", "Leather office shoes",
  "Kids running shoes with velcro", "Marathon training plan for beginners", "Waterproof hiking boots", "Running socks pack of six",
  "Wireless earbuds for running", "Red leather handbag", "Trail running backpack", "Yoga mat with carry strap",
];
const hh = (s: string) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x >>> 0; };
const emit = (s: EState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };

export function analyze(s: EState, text: string) {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).filter((t) => !s.cfg.stop || !STOP.has(t)).map((t) => (s.cfg.stem ? t.replace(/(ing|es|s)$/, "").replace(/(.)\1$/, "$1") : t));
}

function allocate(s: EState) {
  const up = s.nodes.filter((n) => n.up);
  s.copies = [];
  for (let sh = 0; sh < s.primaries; sh++) {
    for (let r = 0; r <= s.replicas; r++) {
      if (r >= up.length) break;
      s.copies.push({ shard: sh, primary: r === 0, node: up[(sh + r) % up.length].id });
    }
  }
}

function init(): EState {
  const s: EState = {
    tick: 0, log: [{ t: 0, text: "Index 'products': 3 primary shards × 1 replica on 3 nodes. Documents become searchable after a refresh.", kind: "ok" }],
    nodes: [1, 2, 3].map((id) => ({ id, up: true })), primaries: 3, replicas: 1, copies: [],
    db: [], buffer: [], searchable: new Map(), nextId: 1,
    cfg: { refresh: 1, stem: true, stop: true, cdcLag: 0, ingest: 0 },
    query: "running shoes", from: 0, size: 5, last: null,
    stats: { indexed: 0, searches: 0, misses: 0, partial: 0, staleHits: 0 }, script: [],
  };
  allocate(s);
  CORPUS.forEach((t) => indexDoc(s, t));
  s.buffer.forEach((b) => s.searchable.set(b.doc.id, b.doc)); s.buffer = [];
  return s;
}

const shardOf = (s: EState, id: number) => hh(String(id)) % s.primaries;

function indexDoc(s: EState, text: string) {
  const doc = { id: s.nextId++, text };
  s.db.push(doc);
  s.buffer.push({ doc, at: s.tick + s.cfg.cdcLag });
  s.stats.indexed++;
  return doc;
}

function health(s: EState) {
  let red = false, yellow = false;
  for (let sh = 0; sh < s.primaries; sh++) {
    const live = s.copies.filter((c) => c.shard === sh && s.nodes.find((n) => n.id === c.node)?.up);
    if (!live.length) red = true; else if (live.length < Math.min(s.replicas + 1, s.nodes.length)) yellow = true;
  }
  return red ? "red" : yellow ? "yellow" : "green";
}

export function search(s: EState) {
  const terms = analyze(s, s.query);
  const N = s.searchable.size || 1;
  const df = new Map<string, number>();
  s.searchable.forEach((d) => new Set(analyze(s, d.text)).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));
  const hits: { doc: Doc; score: number; shard: number }[] = [];
  let failed = 0, shipped = 0;
  for (let sh = 0; sh < s.primaries; sh++) {
    const live = s.copies.find((c) => c.shard === sh && s.nodes.find((n) => n.id === c.node)?.up);
    if (!live) { failed++; continue; }
    const local: typeof hits = [];
    s.searchable.forEach((d) => {
      if (shardOf(s, d.id) !== sh) return;
      const toks = analyze(s, d.text);
      let score = 0;
      terms.forEach((t) => { const tf = toks.filter((x) => x === t).length; if (tf) score += (tf / (tf + 1.2)) * Math.log(1 + N / (df.get(t) ?? 1)) * (1 / (0.5 + toks.length / 8)); });
      if (score > 0) local.push({ doc: d, score, shard: sh });
    });
    // each shard must return from+size candidates for the coordinator to merge
    const top = local.sort((a, b) => b.score - a.score).slice(0, s.from + s.size);
    shipped += top.length; hits.push(...top);
  }
  const page = hits.sort((a, b) => b.score - a.score).slice(s.from, s.from + s.size);
  s.last = { hits: page, shardsAsked: s.primaries, shardsFailed: failed, docsShipped: shipped, tookMs: Math.round(2 + s.primaries * 1.5 + shipped * 0.02 + (s.from + s.size) * s.primaries * 0.004) };
  s.stats.searches++;
  if (!page.length) s.stats.misses++;
  if (failed) { s.stats.partial++; emit(s, `Search returned PARTIAL results: ${failed}/${s.primaries} shards unavailable`, "bad"); }
  const notYet = s.db.filter((d) => !s.searchable.has(d.id) && analyze(s, d.text).some((t) => terms.includes(t))).length;
  if (notYet) { s.stats.staleHits += notYet; emit(s, `${notYet} matching document(s) exist in the database but are not searchable yet (refresh / sync lag)`, "warn"); }
  return page;
}

function step(s: EState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  for (let i = 0; i < s.cfg.ingest; i++) indexDoc(s, CORPUS[Math.floor(Math.random() * CORPUS.length)] + ` #${s.nextId}`);
  if (s.tick % s.cfg.refresh === 0) {
    const ready = s.buffer.filter((b) => b.at <= s.tick);
    if (ready.length) { ready.forEach((b) => s.searchable.set(b.doc.id, b.doc)); s.buffer = s.buffer.filter((b) => b.at > s.tick); emit(s, `Refresh: ${ready.length} new document(s) written to a segment and now searchable`, "ok"); }
  }
}

function setNode(s: EState, id: number, up: boolean) {
  const n = s.nodes.find((x) => x.id === id)!; n.up = up;
  if (!up) {
    // promote replicas of primaries that lived on the dead node
    for (let sh = 0; sh < s.primaries; sh++) {
      const p = s.copies.find((c) => c.shard === sh && c.primary);
      if (p && p.node === id) { const r = s.copies.find((c) => c.shard === sh && !c.primary && s.nodes.find((x) => x.id === c.node)?.up); if (r) { p.primary = false; r.primary = true; emit(s, `Shard ${sh}: replica on node ${r.node} promoted to primary`, "warn"); } }
    }
  }
  emit(s, `Node ${id} ${up ? "rejoined" : "LEFT the cluster"}; health is now ${health(s).toUpperCase()}`, up ? "ok" : "bad");
}

const SCN: (Scenario & { setup: (s: EState) => void })[] = [
  { id: "inverted", tag: "basics", title: "Inverted index & relevance", watch: "Search 'running shoes'. The postings panel shows which documents contain each analyzed term, and results are ranked by a BM25-style score.", lesson: "Search engines look up terms → document lists, then score by term frequency, rarity (IDF) and field length.", setup: (s) => { s.query = "running shoes"; search(s); } },
  { id: "analyzer", tag: "gotcha", title: "Analyzer: stemming and stop words", watch: "Stemming is turned off and the query is 'shoe run'. Only the one document containing the exact word 'shoe' matches; every 'shoes' and 'running' document is missed. Turn stemming back on in Controls and search again.", lesson: "The same analyzer must run at index and query time; mapping/analyzer choices decide what can match.", setup: (s) => { s.cfg.stem = false; s.query = "shoe run"; search(s); } },
  { id: "nrt", tag: "gotcha", title: "Near-real-time: refresh interval", watch: "refresh_interval is 8 ticks. At t2 a new 'Carbon racing shoes' doc is indexed; searching immediately misses it until the next refresh at t8.", lesson: "Writes are searchable after a refresh (default 1 s), not instantly. Don't use ES for read-your-writes.", setup: (s) => { s.cfg.refresh = 8; s.query = "carbon"; s.script.push({ at: 2, run: (x) => { indexDoc(x, "Carbon plate racing shoes"); emit(x, "Indexed 'Carbon plate racing shoes'", "info"); } }); [3, 5, 9].forEach((t) => s.script.push({ at: t, run: (x) => search(x) })); } },
  { id: "replica", tag: "failure", title: "Node loss with replicas: yellow, still serving", watch: "Node 2 dies at t3. Its primaries' replicas are promoted; health goes YELLOW but every search still covers all shards.", lesson: "Replicas give availability and read throughput; place them on different nodes / zones.", setup: (s) => { s.script.push({ at: 3, run: (x) => setNode(x, 2, false) }); [4, 6].forEach((t) => s.script.push({ at: t, run: (x) => search(x) })); } },
  { id: "red", tag: "failure", title: "No replicas: node loss turns the cluster red", watch: "replicas=0. Node 2 dies at t3: its shards have no copy, so health is RED and searches return partial results.", lesson: "Zero replicas means a single node loss drops data from search. Use ≥1 replica in production.", setup: (s) => { s.replicas = 0; allocate(s); s.script.push({ at: 3, run: (x) => setNode(x, 2, false) }); [4, 6].forEach((t) => s.script.push({ at: t, run: (x) => search(x) })); } },
  { id: "deep-page", tag: "scale", title: "Deep pagination is expensive", watch: "from=10,000 with 3 shards: every shard must return 10,005 candidates to the coordinator. Compare 'docs shipped' and 'took'.", lesson: "Use search_after / point-in-time cursors instead of deep from+size (max_result_window defaults to 10,000).", setup: (s) => { s.from = 10000; s.cfg.ingest = 0; for (let i = 0; i < 400; i++) indexDoc(s, CORPUS[i % CORPUS.length] + ` v${i}`); s.buffer.forEach((b) => s.searchable.set(b.doc.id, b.doc)); s.buffer = []; search(s); } },
  { id: "oversharding", tag: "scale", title: "Oversharding: fan-out overhead", watch: "The index is rebuilt with 30 primaries for a tiny dataset: every query fans out to 30 shards, and 'took' grows with shard count, not data.", lesson: "Aim for shards of roughly 10–50 GB; primary count is fixed at index creation (reindex to change it).", setup: (s) => { s.primaries = 30; allocate(s); search(s); } },
  { id: "cdc", tag: "gotcha", title: "Database → search sync lag", watch: "Products are synced from the database through CDC with 6 ticks of lag. New products exist in the DB but aren't findable yet: 'not yet searchable' rises.", lesson: "Elasticsearch is a derived view. Expect seconds of staleness and design the UX for it; keep the DB as the source of truth.", setup: (s) => { s.cfg.cdcLag = 6; s.cfg.ingest = 2; s.query = "running"; [3, 5, 7, 12].forEach((t) => s.script.push({ at: t, run: (x) => search(x) })); } },
];

export function ElasticPlayground() {
  const ref = useRef<EState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [text, setText] = useState("Carbon plate racing shoes");
  const s = ref.current;
  const act = (fn: (s: EState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const h = health(s);
  const metrics: Metric[] = [
    { label: "cluster health", value: h.toUpperCase(), tone: h === "green" ? "ok" : h === "yellow" ? "accent" : "bad" },
    { label: "docs in DB / searchable", value: `${s.db.length} / ${s.searchable.size}` },
    { label: "refresh interval", value: `${s.cfg.refresh} tick${s.cfg.refresh > 1 ? "s" : ""}` },
    { label: "shards queried", value: s.last ? `${s.last.shardsAsked - s.last.shardsFailed}/${s.last.shardsAsked}` : "—", tone: s.last?.shardsFailed ? "bad" : undefined },
    { label: "docs shipped to coordinator", value: s.last?.docsShipped.toLocaleString("en-US") ?? "—", tone: (s.last?.docsShipped ?? 0) > 500 ? "bad" : undefined },
    { label: "took (est.)", value: s.last ? `${s.last.tookMs} ms` : "—", tone: (s.last?.tookMs ?? 0) > 50 ? "bad" : undefined },
    { label: "partial responses", value: s.stats.partial, tone: s.stats.partial ? "bad" : undefined },
    { label: "not yet searchable", value: s.stats.staleHits, tone: s.stats.staleHits ? "accent" : undefined },
  ];
  const terms = analyze(s, s.query);

  const controls = (
    <>
      <G title="Search">
        <input className="search-input" style={{ padding: "8px 10px", fontSize: "0.9rem" }} value={s.query} onChange={(e) => act((x) => { x.query = e.target.value; })} onKeyDown={(e) => e.key === "Enter" && act(search)} />
        <div className="pg-row"><span>from</span><Seg value={s.from} options={[[0, "0"], [100, "100"], [1000, "1K"], [10000, "10K"]]} onChange={(v) => act((x) => { x.from = v; })} /></div>
        <button className="btn btn-sm btn-primary" onClick={() => act(search)}>Search</button>
      </G>
      <G title="Index a document">
        <input className="search-input" style={{ padding: "8px 10px", fontSize: "0.9rem" }} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-sm" onClick={() => act((x) => { const d = indexDoc(x, text); emit(x, `Indexed #${d.id} "${text}" → shard ${shardOf(x, d.id)} (buffered until refresh)`, "info"); })}>Index</button>
        <label className="pg-slider">ingest rate <input type="range" min={0} max={20} value={s.cfg.ingest} onChange={(e) => act((x) => { x.cfg.ingest = +e.target.value; })} /> <b>{s.cfg.ingest}/t</b></label>
      </G>
      <G title="Index settings">
        <label className="pg-slider">refresh_interval <input type="range" min={1} max={15} value={s.cfg.refresh} onChange={(e) => act((x) => { x.cfg.refresh = +e.target.value; })} /> <b>{s.cfg.refresh}</b></label>
        <label className="pg-slider">CDC sync lag <input type="range" min={0} max={15} value={s.cfg.cdcLag} onChange={(e) => act((x) => { x.cfg.cdcLag = +e.target.value; })} /> <b>{s.cfg.cdcLag}</b></label>
        <Toggle on={s.cfg.stem} label="Stemming analyzer" onChange={(v) => act((x) => { x.cfg.stem = v; })} />
        <Toggle on={s.cfg.stop} label="Stop-word filter" onChange={(v) => act((x) => { x.cfg.stop = v; })} />
        <div className="pg-row"><span>primary shards</span><Seg value={s.primaries} options={[[1, "1"], [3, "3"], [6, "6"], [30, "30"]]} onChange={(v) => act((x) => { x.primaries = v; allocate(x); emit(x, `Reindexed into ${v} primary shards`, "info"); })} /></div>
        <div className="pg-row"><span>replicas</span><Seg value={s.replicas} options={[[0, "0"], [1, "1"], [2, "2"]]} onChange={(v) => act((x) => { x.replicas = v; allocate(x); })} /></div>
      </G>
      <G title="Nodes">
        <div className="chips">{s.nodes.map((n) => <button key={n.id} className={`pg-broker-btn ${n.up ? "is-up" : "is-down"}`} onClick={() => act((x) => setNode(x, n.id, !n.up))}>N{n.id} {n.up ? "● kill" : "✕ restart"}</button>)}</div>
      </G>
    </>
  );

  return (
    <Shell name="elasticsearch" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="es-nodes">
        {s.nodes.map((n) => (
          <div key={n.id} className={`es-node ${n.up ? "" : "is-down"}`}>
            <b>Node {n.id}</b>
            <div className="es-copies">
              {s.copies.filter((c) => c.node === n.id).slice(0, 24).map((c, i) => <span key={i} className={`es-copy ${c.primary ? "is-p" : ""}`}>{c.primary ? "P" : "R"}{c.shard}</span>)}
            </div>
          </div>
        ))}
      </div>
      <div className="w-row">
        <div className="w-col">
          <div className="panel-label">Query terms → postings (doc ids)</div>
          {terms.map((t) => {
            const docs = [...s.searchable.values()].filter((d) => analyze(s, d.text).includes(t)).map((d) => d.id);
            return <div key={t} className="es-posting"><code>{t}</code> → {docs.length ? docs.slice(0, 18).join(", ") + (docs.length > 18 ? ` … (+${docs.length - 18})` : "") : <i className="muted">no postings</i>}</div>;
          })}
          <div className="small muted">analyzed: [{terms.join(", ")}]</div>
        </div>
        <div className="w-col">
          <div className="panel-label">Results {s.last ? `(${s.last.hits.length})` : ""}</div>
          <ol className="es-results">
            {s.last?.hits.map((h) => <li key={h.doc.id}><b>{h.doc.text}</b> <span className="small muted">#{h.doc.id} · shard {h.shard} · score {h.score.toFixed(2)}</span></li>)}
            {s.last && !s.last.hits.length && <li className="muted">No hits</li>}
            {!s.last && <li className="muted">Run a search</li>}
          </ol>
        </div>
      </div>
    </Shell>
  );
}
