"use client";

import { useMemo, useState } from "react";
import { Shell, Group as G, Seg, Toggle, Scenario, Metric, LogLine } from "./Shell";
import { rng } from "../widgets/ui";

interface P { id: number; x: number; y: number; cat: number }
type Algo = "flat" | "ivf" | "hnsw";
type Filter = "none" | "pre" | "post";
const CATS = ["shoes", "jackets", "bags"];

function makePoints(n: number, seed = 7): P[] {
  const r = rng(seed);
  const centers = Array.from({ length: 9 }, () => ({ x: 8 + r() * 84, y: 8 + r() * 84 }));
  return Array.from({ length: n }, (_, id) => {
    const c = centers[Math.floor(r() * centers.length)];
    const g = () => (r() + r() + r() - 1.5) * 9;
    return { id, x: Math.min(99, Math.max(1, c.x + g())), y: Math.min(99, Math.max(1, c.y + g())), cat: Math.floor(r() * 3) };
  });
}
const d2 = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function kmeans(pts: P[], k: number) {
  let cs = pts.slice(0, k).map((p) => ({ x: p.x, y: p.y }));
  for (let it = 0; it < 6; it++) {
    const sums = cs.map(() => ({ x: 0, y: 0, n: 0 }));
    pts.forEach((p) => { let b = 0; cs.forEach((c, i) => { if (d2(p, c) < d2(p, cs[b])) b = i; }); sums[b].x += p.x; sums[b].y += p.y; sums[b].n++; });
    cs = sums.map((s, i) => (s.n ? { x: s.x / s.n, y: s.y / s.n } : cs[i]));
  }
  const lists = cs.map(() => [] as P[]);
  pts.forEach((p) => { let b = 0; cs.forEach((c, i) => { if (d2(p, c) < d2(p, cs[b])) b = i; }); lists[b].push(p); });
  return { cs, lists };
}

function buildGraph(pts: P[], M: number) {
  // simple NSW: connect each point to its M nearest among a sample (bidirectional)
  const adj = pts.map(() => new Set<number>());
  pts.forEach((p) => {
    const near = pts.filter((q) => q.id !== p.id).sort((a, b) => d2(p, a) - d2(p, b)).slice(0, M);
    near.forEach((q) => { adj[p.id].add(q.id); adj[q.id].add(p.id); });
    // a few long-range links make it navigable
    adj[p.id].add(pts[(p.id * 97 + 13) % pts.length].id);
  });
  return adj;
}

export function VectorPlayground() {
  const [n, setN] = useState(600);
  const [algo, setAlgo] = useState<Algo>("hnsw");
  const [k, setK] = useState(8);
  const [nprobe, setNprobe] = useState(2);
  const [nlist, setNlist] = useState(16);
  const [ef, setEf] = useState(16);
  const [M, setM] = useState(6);
  const [filter, setFilter] = useState<Filter>("none");
  const [cat, setCat] = useState(0);
  const [quant, setQuant] = useState(false);
  const [q, setQ] = useState({ x: 50, y: 50 });
  const [active, setActive] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);

  const pts = useMemo(() => makePoints(n), [n]);
  const ivf = useMemo(() => kmeans(pts, nlist), [pts, nlist]);
  const graph = useMemo(() => buildGraph(pts, M), [pts, M]);
  const vec = (p: P) => (quant ? { x: Math.round(p.x / 8) * 8, y: Math.round(p.y / 8) * 8 } : p);
  const passes = (p: P) => filter === "none" || p.cat === cat;

  const exact = useMemo(() => pts.filter(passes).sort((a, b) => d2(q, a) - d2(q, b)).slice(0, k), [pts, q, k, filter, cat]); // eslint-disable-line

  const res = useMemo(() => {
    const visited = new Set<number>();
    let cand: P[] = [];
    let path: number[] = [];
    const pool = filter === "pre" ? pts.filter(passes) : pts;
    if (algo === "flat") { pool.forEach((p) => visited.add(p.id)); cand = [...pool]; }
    else if (algo === "ivf") {
      const order = ivf.cs.map((c, i) => ({ i, d: d2(q, c) })).sort((a, b) => a.d - b.d).slice(0, nprobe);
      order.forEach(({ i }) => ivf.lists[i].forEach((p) => { if (filter !== "pre" || passes(p)) { visited.add(p.id); cand.push(p); } }));
    } else {
      // greedy best-first search with a candidate list of size ef
      let entry = pool[0] ?? pts[0];
      const best: P[] = [entry]; visited.add(entry.id); path = [entry.id];
      const frontier: P[] = [entry];
      while (frontier.length) {
        frontier.sort((a, b) => d2(q, vec(a)) - d2(q, vec(b)));
        const cur = frontier.shift()!;
        const worst = best.length >= ef ? d2(q, vec(best[best.length - 1])) : Infinity;
        if (d2(q, vec(cur)) > worst) break;
        graph[cur.id].forEach((nid) => {
          if (visited.has(nid)) return;
          const p = pts[nid];
          if (filter === "pre" && !passes(p)) return;
          visited.add(nid);
          best.push(p); best.sort((a, b) => d2(q, vec(a)) - d2(q, vec(b))); if (best.length > ef) best.pop();
          frontier.push(p);
          if (best[0].id === p.id) path.push(p.id);
        });
        entry = cur;
      }
      cand = best;
    }
    let top = cand.sort((a, b) => d2(q, vec(a)) - d2(q, vec(b))).slice(0, filter === "post" ? k : Math.max(k, 0));
    if (filter === "post") top = top.filter(passes);
    top = top.slice(0, k);
    const recall = exact.length ? top.filter((p) => exact.some((e) => e.id === p.id)).length / exact.length : 1;
    return { top, visited, recall, path };
  }, [pts, q, k, algo, nprobe, ef, ivf, graph, filter, cat, quant]); // eslint-disable-line

  const SCN: (Scenario & { apply: () => void })[] = [
    { id: "exact", tag: "basics", title: "Exact (flat) search", watch: "Flat search computes the distance to every vector: perfect recall, but 'distance computations' equals the dataset size.", lesson: "Brute force is fine up to ~100K vectors (or on GPUs); beyond that you need an ANN index.", apply: () => { setAlgo("flat"); setFilter("none"); setQuant(false); } },
    { id: "ivf-low", tag: "scale", title: "IVF with nprobe = 1", watch: "Vectors are bucketed into 16 clusters; the query scans only the nearest one. Far fewer computations, but neighbours in adjacent clusters are missed (recall < 100%).", lesson: "IVF trades recall for speed; nprobe is the knob.", apply: () => { setAlgo("ivf"); setNprobe(1); setFilter("none"); setQ({ x: 50, y: 50 }); } },
    { id: "ivf-high", tag: "scale", title: "IVF with nprobe = 4", watch: "Scanning 4 clusters recovers most neighbours at ~4× the cost of nprobe=1.", lesson: "Tune nprobe against a recall target (e.g. 95% recall@10) on your own data.", apply: () => { setAlgo("ivf"); setNprobe(4); setFilter("none"); } },
    { id: "hnsw", tag: "basics", title: "HNSW-style graph search", watch: "The search hops greedily through a proximity graph (orange path) toward the query, visiting a small fraction of points.", lesson: "Graph indexes (HNSW) give the best recall/latency trade-off in memory; ef_search sets the candidate list size.", apply: () => { setAlgo("hnsw"); setEf(16); setFilter("none"); setQuant(false); } },
    { id: "hnsw-ef", tag: "gotcha", title: "HNSW with tiny ef", watch: "ef=2: the greedy search stops at a local minimum and recall drops. Raise ef in Controls and watch recall recover.", lesson: "Low ef = fast but can get stuck; production uses ef ≥ k (often 64–200).", apply: () => { setAlgo("hnsw"); setEf(2); setFilter("none"); } },
    { id: "postfilter", tag: "gotcha", title: "Post-filtering returns too few results", watch: "Find the 8 nearest 'bags'. Post-filtering takes the top 8 overall and then drops non-bags, so you get only a couple of results.", lesson: "Filtered vector search needs pre-filtering, filter-aware indexes, or over-fetching (k × selectivity).", apply: () => { setAlgo("flat"); setFilter("post"); setCat(2); } },
    { id: "prefilter", tag: "basics", title: "Pre-filtering", watch: "Filter to bags first, then search: a full 8 results, all bags, at 100% recall.", lesson: "Pre-filter when the filter is selective; use partitioned indexes per tenant/category at scale.", apply: () => { setAlgo("flat"); setFilter("pre"); setCat(2); } },
    { id: "quant", tag: "gotcha", title: "Quantization lowers recall", watch: "Vectors are compressed to a coarse grid (like PQ / int8). Memory drops a lot but nearby points become indistinguishable, so recall falls.", lesson: "Quantize to fit memory, then re-rank the top candidates with full-precision vectors.", apply: () => { setAlgo("hnsw"); setEf(24); setQuant(true); setFilter("none"); } },
  ];
  const load = (id: string) => { SCN.find((s) => s.id === id)!.apply(); setActive(id); setLog((l) => [...l, { t: l.length, text: `Scenario: ${SCN.find((s) => s.id === id)!.title}`, kind: "ok" }]); };

  const metrics: Metric[] = [
    { label: "algorithm", value: algo === "flat" ? "flat (exact)" : algo === "ivf" ? `IVF nlist ${nlist}, nprobe ${nprobe}` : `graph M ${M}, ef ${ef}` },
    { label: `recall@${k}`, value: `${Math.round(res.recall * 100)}%`, tone: res.recall >= 0.95 ? "ok" : res.recall >= 0.7 ? "accent" : "bad" },
    { label: "distance computations", value: `${res.visited.size} / ${pts.length}`, tone: res.visited.size > pts.length * 0.5 ? "accent" : "ok" },
    { label: "results returned", value: `${res.top.length} / ${k}`, tone: res.top.length < k ? "bad" : undefined },
    { label: "memory per vector", value: quant ? "~8× smaller (quantized)" : "full precision" },
  ];

  const controls = (
    <>
      <G title="Index">
        <Seg value={algo} options={[["flat", "flat"], ["ivf", "IVF"], ["hnsw", "HNSW"]]} onChange={setAlgo} />
        <label className="pg-slider">vectors <input type="range" min={200} max={1500} step={100} value={n} onChange={(e) => setN(+e.target.value)} /> <b>{n}</b></label>
        <label className="pg-slider">k <input type="range" min={1} max={20} value={k} onChange={(e) => setK(+e.target.value)} /> <b>{k}</b></label>
        <label className="pg-slider">IVF nlist <input type="range" min={4} max={40} value={nlist} onChange={(e) => setNlist(+e.target.value)} /> <b>{nlist}</b></label>
        <label className="pg-slider">IVF nprobe <input type="range" min={1} max={10} value={nprobe} onChange={(e) => setNprobe(+e.target.value)} /> <b>{nprobe}</b></label>
        <label className="pg-slider">graph M <input type="range" min={2} max={16} value={M} onChange={(e) => setM(+e.target.value)} /> <b>{M}</b></label>
        <label className="pg-slider">ef_search <input type="range" min={1} max={64} value={ef} onChange={(e) => setEf(+e.target.value)} /> <b>{ef}</b></label>
        <Toggle on={quant} label="Quantize vectors" onChange={setQuant} />
      </G>
      <G title="Metadata filter">
        <Seg value={filter} options={[["none", "none"], ["pre", "pre-filter"], ["post", "post-filter"]]} onChange={setFilter} />
        <Seg value={cat} options={[[0, CATS[0]], [1, CATS[1]], [2, CATS[2]]]} onChange={setCat} />
      </G>
    </>
  );
  const COLORS = ["#3b82c4", "#2f8f5b", "#b8862b"];
  return (
    <Shell name="vector-db" noClock scenarios={SCN} active={active} onLoad={load} running={false} setRunning={() => {}} speed={1} setSpeed={() => {}}
      onStep={() => {}} onReset={() => { setAlgo("hnsw"); setFilter("none"); setQuant(false); setActive(null); }}
      tick={0} metrics={metrics} log={log} controls={controls}>
      <svg viewBox="0 0 100 100" className="w-svg w-plane" style={{ maxHeight: 520, cursor: "crosshair" }}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setQ({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }); }}>
        {algo === "ivf" && ivf.cs.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={1.4} fill="none" stroke="var(--muted)" strokeWidth={0.4} />)}
        {pts.map((p) => {
          const v = vec(p);
          const vis = res.visited.has(p.id);
          return <circle key={p.id} cx={v.x} cy={v.y} r={vis ? 0.75 : 0.5} fill={COLORS[p.cat]} opacity={vis ? 0.95 : 0.25} />;
        })}
        {algo === "hnsw" && res.path.length > 1 && <polyline points={res.path.map((id) => `${vec(pts[id]).x},${vec(pts[id]).y}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth={0.5} />}
        {exact.map((p) => <circle key={`e${p.id}`} cx={p.x} cy={p.y} r={1.6} fill="none" stroke="var(--text)" strokeWidth={0.3} strokeDasharray="0.6 0.4" />)}
        {res.top.map((p) => <line key={`l${p.id}`} x1={q.x} y1={q.y} x2={vec(p).x} y2={vec(p).y} className="w-nn-line" />)}
        <circle cx={q.x} cy={q.y} r={1.6} className="w-query" />
      </svg>
      <div className="small muted">Click to move the query. Bright = vectors whose distance was computed · dashed rings = true nearest neighbours · lines = returned results · colours = category ({CATS.map((c, i) => <span key={c} style={{ color: COLORS[i] }}>{c} </span>)})</div>
    </Shell>
  );
}
