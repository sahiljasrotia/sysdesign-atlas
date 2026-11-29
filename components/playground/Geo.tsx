"use client";

import { useMemo, useState } from "react";
import { Shell, Group as G, Seg, Toggle, Scenario, Metric, LogLine } from "./Shell";
import { rng } from "../widgets/ui";

interface Pt { id: number; x: number; y: number }
type Method = "scan" | "geohash" | "quadtree";
interface QNode { x: number; y: number; s: number; pts: Pt[]; kids: QNode[] | null }

function makePts(n: number, dense: boolean, seed = 3) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, id) => {
    if (dense && r() < 0.7) return { id, x: 30 + (r() + r() - 1) * 10, y: 40 + (r() + r() - 1) * 10 }; // a dense downtown
    return { id, x: r() * 100, y: r() * 100 };
  });
}
function buildQuad(pts: Pt[], cap: number) {
  const root: QNode = { x: 0, y: 0, s: 100, pts: [], kids: null };
  const insert = (n: QNode, p: Pt, depth = 0) => {
    if (!n.kids) {
      n.pts.push(p);
      if (n.pts.length > cap && depth < 8) {
        const h = n.s / 2;
        n.kids = [0, 1, 2, 3].map((i) => ({ x: n.x + (i % 2) * h, y: n.y + Math.floor(i / 2) * h, s: h, pts: [], kids: null }));
        const old = n.pts; n.pts = []; old.forEach((q) => insert(n, q, depth));
      }
      return;
    }
    const h = n.s / 2;
    insert(n.kids[(p.x >= n.x + h ? 1 : 0) + (p.y >= n.y + h ? 2 : 0)], p, depth + 1);
  };
  pts.forEach((p) => insert(root, p));
  return root;
}

export function GeoPlayground() {
  const [n, setN] = useState(800);
  const [dense, setDense] = useState(false);
  const [method, setMethod] = useState<Method>("geohash");
  const [prec, setPrec] = useState(4);
  const [neighbors, setNeighbors] = useState(true);
  const [cap, setCap] = useState(8);
  const [radius, setRadius] = useState(8);
  const [q, setQ] = useState({ x: 50, y: 50 });
  const [active, setActive] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const pts = useMemo(() => makePts(n, dense), [n, dense]);
  const quad = useMemo(() => buildQuad(pts, cap), [pts, cap]);
  const inR = (p: Pt) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= radius * radius;
  const truth = pts.filter(inR);

  const res = useMemo(() => {
    const scanned = new Set<number>();
    const cells: { x: number; y: number; s: number }[] = [];
    if (method === "scan") pts.forEach((p) => scanned.add(p.id));
    else if (method === "geohash") {
      const g = Math.pow(2, prec); const cs = 100 / g;
      const cx = Math.floor(q.x / cs), cy = Math.floor(q.y / cs);
      const range = neighbors ? 1 : 0;
      for (let dx = -range; dx <= range; dx++) for (let dy = -range; dy <= range; dy++) {
        const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= g || y >= g) continue;
        cells.push({ x: x * cs, y: y * cs, s: cs });
        pts.forEach((p) => { if (Math.floor(p.x / cs) === x && Math.floor(p.y / cs) === y) scanned.add(p.id); });
      }
    } else {
      const walk = (nd: QNode) => {
        const nx = Math.max(nd.x, Math.min(q.x, nd.x + nd.s)), ny = Math.max(nd.y, Math.min(q.y, nd.y + nd.s));
        if ((nx - q.x) ** 2 + (ny - q.y) ** 2 > radius * radius) return;
        if (!nd.kids) { cells.push({ x: nd.x, y: nd.y, s: nd.s }); nd.pts.forEach((p) => scanned.add(p.id)); return; }
        nd.kids.forEach(walk);
      };
      walk(quad);
    }
    const found = pts.filter((p) => scanned.has(p.id) && inR(p));
    return { scanned, cells, found };
  }, [pts, q, method, prec, neighbors, quad, radius]); // eslint-disable-line

  const cellSize = 100 / Math.pow(2, prec);
  const missed = truth.length - res.found.length;
  const SCN: (Scenario & { apply: () => void })[] = [
    { id: "scan", tag: "basics", title: "Naive scan", watch: "Every driver's distance is computed for each query: 'points examined' = all points.", lesson: "O(n) per query doesn't survive 1M drivers × thousands of queries per second.", apply: () => { setMethod("scan"); setDense(false); setRadius(8); } },
    { id: "geohash", tag: "basics", title: "Geohash grid + neighbours", watch: "Points are bucketed into grid cells (a geohash prefix). The query checks its cell and the 8 neighbours, examining a small fraction of points.", lesson: "Geohash turns 2-D proximity into prefix lookups in any key-value store or B-tree (Redis GEO, DynamoDB).", apply: () => { setMethod("geohash"); setDense(false); setPrec(4); setNeighbors(true); setRadius(6); setQ({ x: 50, y: 50 }); } },
    { id: "edge", tag: "gotcha", title: "The cell-edge problem", watch: "Neighbour cells are off and the query sits near a cell border: nearby drivers just across the edge are MISSED.", lesson: "Always search neighbouring cells (or use cover sets), because proximity crosses cell boundaries.", apply: () => { setMethod("geohash"); setDense(false); setPrec(4); setNeighbors(false); setQ({ x: 50.5, y: 49.5 }); setRadius(8); } },
    { id: "precision", tag: "gotcha", title: "Wrong precision for the radius", watch: "Precision 6: cells are much smaller than the search radius, so the 3×3 neighbourhood can't cover the circle and results are missed.", lesson: "Pick the geohash length so a cell is ≥ the search radius, or expand rings of cells.", apply: () => { setMethod("geohash"); setDense(false); setPrec(6); setNeighbors(true); setRadius(10); setQ({ x: 50, y: 50 }); } },
    { id: "dense", tag: "scale", title: "Dense downtown: fixed grid vs quadtree", watch: "Most drivers cluster downtown. A fixed grid cell there holds many points; the quadtree subdivides only where it's dense, keeping work per query small.", lesson: "Adaptive structures (quadtree, S2/H3 at multiple resolutions) handle uneven density.", apply: () => { setDense(true); setMethod("quadtree"); setCap(8); setRadius(3); setQ({ x: 33, y: 42 }); } },
    { id: "quadtree", tag: "basics", title: "Quadtree range query", watch: "Only leaf cells that intersect the search circle are scanned (outlined).", lesson: "Quadtrees are great for read-heavy static points; frequent moves cause rebalancing, so for moving drivers prefer geohash/H3 buckets.", apply: () => { setDense(false); setMethod("quadtree"); setCap(8); setRadius(8); setQ({ x: 50, y: 50 }); } },
  ];
  const load = (id: string) => { SCN.find((s) => s.id === id)!.apply(); setActive(id); setLog((l) => [...l, { t: l.length, text: `Scenario: ${SCN.find((s) => s.id === id)!.title}`, kind: "ok" }]); };
  const metrics: Metric[] = [
    { label: "points examined", value: `${res.scanned.size} / ${pts.length}`, tone: res.scanned.size > pts.length * 0.3 ? "bad" : "ok" },
    { label: "results found", value: res.found.length },
    { label: "missed (should match)", value: missed, tone: missed ? "bad" : "ok" },
    { label: "cells / nodes visited", value: method === "scan" ? "—" : res.cells.length },
    { label: method === "geohash" ? "cell size vs radius" : "radius", value: method === "geohash" ? `${cellSize.toFixed(1)} vs ${radius}` : radius, tone: method === "geohash" && cellSize < radius ? "accent" : undefined },
  ];
  const controls = (
    <>
      <G title="Index">
        <Seg value={method} options={[["scan", "scan all"], ["geohash", "geohash"], ["quadtree", "quadtree"]]} onChange={setMethod} />
        <label className="pg-slider">geohash precision <input type="range" min={1} max={7} value={prec} onChange={(e) => setPrec(+e.target.value)} /> <b>{prec}</b></label>
        <Toggle on={neighbors} label="Also search the 8 neighbour cells" onChange={setNeighbors} />
        <label className="pg-slider">quadtree leaf capacity <input type="range" min={2} max={40} value={cap} onChange={(e) => setCap(+e.target.value)} /> <b>{cap}</b></label>
      </G>
      <G title="Data & query">
        <label className="pg-slider">drivers <input type="range" min={100} max={3000} step={100} value={n} onChange={(e) => setN(+e.target.value)} /> <b>{n}</b></label>
        <Toggle on={dense} label="Dense downtown cluster" onChange={setDense} />
        <label className="pg-slider">radius <input type="range" min={2} max={25} value={radius} onChange={(e) => setRadius(+e.target.value)} /> <b>{radius}</b></label>
      </G>
    </>
  );
  const quadCells: { x: number; y: number; s: number }[] = [];
  if (method === "quadtree") { const all = (nd: QNode) => { quadCells.push(nd); nd.kids?.forEach(all); }; all(quad); }
  return (
    <Shell name="geo-search" noClock scenarios={SCN} active={active} onLoad={load} running={false} setRunning={() => {}} speed={1} setSpeed={() => {}} onStep={() => {}} onReset={() => setActive(null)}
      tick={0} metrics={metrics} log={log} controls={controls}>
      <svg viewBox="0 0 100 100" className="w-svg w-plane" style={{ maxHeight: 520, cursor: "crosshair" }}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setQ({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }); }}>
        {method === "geohash" && Array.from({ length: Math.pow(2, prec) + 1 }, (_, i) => <g key={i}><line x1={i * cellSize} x2={i * cellSize} y1={0} y2={100} stroke="var(--border)" strokeWidth={0.15} /><line y1={i * cellSize} y2={i * cellSize} x1={0} x2={100} stroke="var(--border)" strokeWidth={0.15} /></g>)}
        {method === "quadtree" && quadCells.map((c, i) => <rect key={i} x={c.x} y={c.y} width={c.s} height={c.s} fill="none" stroke="var(--border)" strokeWidth={0.15} />)}
        {res.cells.map((c, i) => <rect key={`c${i}`} x={c.x} y={c.y} width={c.s} height={c.s} fill="color-mix(in srgb, var(--accent) 12%, transparent)" stroke="var(--accent)" strokeWidth={0.3} />)}
        {pts.map((p) => {
          const found = res.found.some((f) => f.id === p.id); const scanned = res.scanned.has(p.id); const miss = !found && inR(p);
          return <circle key={p.id} cx={p.x} cy={p.y} r={found ? 0.8 : 0.45} fill={miss ? "var(--accent-ink)" : found ? "var(--ok)" : scanned ? "#b8862b" : "var(--muted)"} opacity={found || miss ? 1 : scanned ? 0.8 : 0.35} />;
        })}
        <circle cx={q.x} cy={q.y} r={radius} fill="none" stroke="var(--text)" strokeWidth={0.3} strokeDasharray="1 0.6" />
        <circle cx={q.x} cy={q.y} r={1} className="w-query" />
      </svg>
      <div className="small muted">Click to move the rider. Green = found · amber = examined but outside radius · red = missed (in radius but never examined) · grey = never touched</div>
    </Shell>
  );
}
