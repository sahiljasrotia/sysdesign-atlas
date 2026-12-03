"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { VizSpec } from "@/lib/types";

const COL = 170;
const ROW = 96;
const NW = 148;
const NH = 50;
/** Rough glyph widths (px) for the label fonts, used to wrap and place text without measuring the DOM. */
const NODE_CH = 6.5;
const EDGE_CH = 6.1;
const LABEL_X = 40;
const NODE_TEXT_W = NW - LABEL_X - 8;
const PAD = 16;
const SEG_MS = 750;

const ICON: Record<string, string> = {
  client: "👤", lb: "⚖️", service: "⚙️", db: "🗄️", cache: "⚡", queue: "📨", storage: "🪣", ml: "🧠",
  external: "🌐", cdn: "🛰️", worker: "🔧", search: "🔎", vector: "🧭", gpu: "🎛️", state: "◉", step: "▸",
  class: "⬚", monitor: "📈", lock: "🔒", user: "👤", doc: "📄",
};

interface N { id: string; label: string; kind: string; cx: number; cy: number; note?: string }
interface E { from: string; to: string; label?: string; mode: "sync" | "async" | "both" }

function parse(spec: VizSpec) {
  const nodes: N[] = spec.nodes.map((s) => {
    const [id, label, kind, pos, note] = s.split("|");
    const [c, r] = pos.split(",").map(Number);
    return { id, label, kind, note, cx: PAD + c * COL + COL / 2, cy: PAD + r * ROW + ROW / 2 };
  });
  const edges: E[] = spec.edges.map((s) => {
    const [rel, label] = s.split("|");
    const m = rel.match(/^(\w+)(~>|<>|>)(\w+)$/);
    if (!m) throw new Error(`bad edge ${s}`);
    return { from: m[1], to: m[3], label, mode: m[2] === "~>" ? "async" : m[2] === "<>" ? "both" : "sync" };
  });
  const groups = (spec.groups ?? []).map((g) => {
    const [label, box] = g.split("|");
    const [c, r, w, h] = box.split(",").map(Number);
    return { label, x: PAD + c * COL + 4, y: PAD + r * ROW + 2, w: w * COL - 8, h: h * ROW - 4 };
  });
  const maxX = Math.max(...nodes.map((n) => n.cx + COL / 2), ...groups.map((g) => g.x + g.w + 4));
  const maxY = Math.max(...nodes.map((n) => n.cy + ROW / 2), ...groups.map((g) => g.y + g.h + 2));
  return { nodes, edges, groups, W: maxX + PAD, H: maxY + PAD };
}

/** Split a node label into at most two lines that fit the box, instead of cutting it off. */
function wrapLabel(label: string): string[] {
  const max = Math.floor(NODE_TEXT_W / NODE_CH);
  if (label.length <= max) return [label];
  const words = label.split(" ");
  const lines: string[] = [""];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= max || !cur) lines[lines.length - 1] = next;
    else lines.push(w);
  }
  if (lines.length <= 2) return lines;
  const second = lines.slice(1).join(" ");
  return [lines[0], second.length > max + 2 ? second.slice(0, max + 1) + "…" : second];
}

interface Box { x: number; y: number; w: number; h: number }
interface Pt { x: number; y: number }
/** Edge geometry: a straight line, or a quadratic curve (control point `c`) that bends around boxes in the way. */
interface Geo { x1: number; y1: number; x2: number; y2: number; c?: Pt; poly?: Pt[]; label?: { x: number; y: number; lines: string[] } }

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inBox = (p: Pt, b: Box) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h;
const boxOf = (n: N, pad: number): Box => ({ x: n.cx - NW / 2 - pad, y: n.cy - NH / 2 - pad, w: NW + 2 * pad, h: NH + 2 * pad });

/** Point at t (0–1) along an edge, straight or curved. */
export function pointOn(g: Geo, t: number): Pt {
  if (g.poly) {
    const segs = g.poly.slice(1).map((q, i) => Math.hypot(q.x - g.poly![i].x, q.y - g.poly![i].y));
    let d = t * segs.reduce((a, b) => a + b, 0);
    for (let i = 0; i < segs.length; i++) {
      if (d <= segs[i] || i === segs.length - 1) {
        const f = segs[i] ? Math.min(1, d / segs[i]) : 0;
        const p0 = g.poly[i];
        const p1 = g.poly[i + 1];
        return { x: p0.x + (p1.x - p0.x) * f, y: p0.y + (p1.y - p0.y) * f };
      }
      d -= segs[i];
    }
  }
  if (!g.c) return { x: g.x1 + (g.x2 - g.x1) * t, y: g.y1 + (g.y2 - g.y1) * t };
  const u = 1 - t;
  return { x: u * u * g.x1 + 2 * u * t * g.c.x + t * t * g.x2, y: u * u * g.y1 + 2 * u * t * g.c.y + t * t * g.y2 };
}

function wrapEdgeLabel(label: string): string[] {
  if (label.length <= 18) return [label];
  const words = label.split(" ");
  let best = [label];
  let bestW = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const w = Math.max(a.length, b.length);
    if (w < bestW) { bestW = w; best = [a, b]; }
  }
  return best;
}

/**
 * Route every edge and place its label.
 * - An edge that would pass behind another box is bent into a curve that goes around it.
 * - A label goes at the first spot (middle of the edge first, then outwards, then above/below the row)
 *   that doesn't sit on a box or on another label.
 */
function layout(edges: E[], byId: Record<string, N>, W: number, H: number, groups: { label: string; x: number; y: number }[]) {
  const nodes = Object.values(byId);
  // Labels must avoid boxes and the group titles (uppercase, letter-spaced, ~7.6px per character).
  const nodeBoxes = [...nodes.map((n) => boxOf(n, 3)), ...groups.map((g) => ({ x: g.x + 4, y: g.y + 2, w: g.label.length * 7.6 + 12, h: 17 }))];
  const inside = (p: Pt) => p.x > 2 && p.x < W - 2 && p.y > 2 && p.y < H - 2;
  const sample = (g: Geo) => Array.from({ length: 32 }, (_, i) => pointOn(g, (i + 0.5) / 32));
  const placed: Box[] = [];
  const ts = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];
  // The drawing grows if a curve or label has to go past the edge of the grid.
  const ext = { x0: 0, y0: 0, x1: W, y1: H };
  const grow = (p: Pt, m = 6) => {
    ext.x0 = Math.min(ext.x0, p.x - m); ext.y0 = Math.min(ext.y0, p.y - m);
    ext.x1 = Math.max(ext.x1, p.x + m); ext.y1 = Math.max(ext.y1, p.y + m);
  };

  const geos = edges.map((e) => {
    const a = byId[e.from];
    const b = byId[e.to];
    if (!a || !b) return null;
    const others = nodes.filter((n) => n !== a && n !== b).map((n) => boxOf(n, 8));
    const hitsNode = (g: Geo) => sample(g).some((p) => others.some((o) => inBox(p, o)));
    const outside = (g: Geo) => sample(g).some((p) => !inside(p));
    let g: Geo = clip(a.cx, a.cy, b.cx, b.cy);
    if (hitsNode(g)) {
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const mx = (a.cx + b.cx) / 2;
      const my = (a.cy + b.cy) / 2;
      const cands: Geo[] = [];
      for (const d of [-48, 48, -70, 70, -95, 95, -125, 125, -160, 160, -200, 200, -250, 250]) {
        const c = { x: mx + nx * d * 2, y: my + ny * d * 2 }; // the curve's apex sits d px off the straight line
        const s = clip(a.cx, a.cy, c.x, c.y);
        const t = clip(c.x, c.y, b.cx, b.cy);
        cands.push({ x1: s.x1, y1: s.y1, x2: t.x2, y2: t.y2, c });
      }
      // Prefer a curve that stays inside the grid; otherwise one that clears every box and let the drawing grow.
      // Dense grids: route as a right-angled elbow through the empty channels between columns or rows.
      const sx = Math.sign(b.cx - a.cx) || 1;
      const sy = Math.sign(b.cy - a.cy) || 1;
      const elbow = (pts: Pt[]): Geo => ({ x1: pts[0].x, y1: pts[0].y, x2: pts[pts.length - 1].x, y2: pts[pts.length - 1].y, poly: pts });
      const colGaps = Array.from({ length: Math.round(W / COL) + 1 }, (_, k) => PAD + k * COL).sort((p, q) => Math.abs(p - (a.cx + b.cx) / 2) - Math.abs(q - (a.cx + b.cx) / 2));
      const rowGaps = Array.from({ length: Math.round(H / ROW) + 1 }, (_, k) => PAD + k * ROW).sort((p, q) => Math.abs(p - (a.cy + b.cy) / 2) - Math.abs(q - (a.cy + b.cy) / 2));
      const elbows: Geo[] = [];
      for (const gx of colGaps) {
        const ox = Math.sign(gx - a.cx) || sx;
        const ix = Math.sign(gx - b.cx) || -sx;
        elbows.push(elbow([{ x: a.cx + ox * (NW / 2 + 5), y: a.cy }, { x: gx, y: a.cy }, { x: gx, y: b.cy }, { x: b.cx + ix * (NW / 2 + 5), y: b.cy }]));
      }
      for (const gy of rowGaps) {
        const oy = Math.sign(gy - a.cy) || sy;
        const iy = Math.sign(gy - b.cy) || -sy;
        elbows.push(elbow([{ x: a.cx, y: a.cy + oy * (NH / 2 + 5) }, { x: a.cx, y: gy }, { x: b.cx, y: gy }, { x: b.cx, y: b.cy + iy * (NH / 2 + 5) }]));
      }
      // Two-turn routes for boxes that are hemmed in on every side.
      for (const gx of colGaps) {
        for (const gy of rowGaps) {
          const oy = Math.sign(gy - a.cy) || -1;
          const ix = Math.sign(gx - b.cx) || -sx;
          elbows.push(elbow([{ x: a.cx, y: a.cy + oy * (NH / 2 + 5) }, { x: a.cx, y: gy }, { x: gx, y: gy }, { x: gx, y: b.cy }, { x: b.cx + ix * (NW / 2 + 5), y: b.cy }]));
          const ox = Math.sign(gx - a.cx) || sx;
          const iy = Math.sign(gy - b.cy) || -1;
          elbows.push(elbow([{ x: a.cx + ox * (NW / 2 + 5), y: a.cy }, { x: gx, y: a.cy }, { x: gx, y: gy }, { x: b.cx, y: gy }, { x: b.cx, y: b.cy + iy * (NH / 2 + 5) }]));
        }
      }
      const pick =
        cands.find((c) => !hitsNode(c) && !outside(c)) ??
        elbows.find((c) => !hitsNode(c) && !outside(c)) ??
        cands.find((c) => !hitsNode(c)) ??
        elbows.find((c) => !hitsNode(c));
      if (pick) {
        g = pick;
        sample(g).forEach((p) => grow(p));
      }
    }

    if (e.label) {
      const lines = wrapEdgeLabel(e.label);
      const w = Math.max(...lines.map((l) => l.length)) * EDGE_CH + 8;
      const h = 13 * lines.length + 3;
      const free = (cx: number, cy: number) => {
        const box = { x: cx - w / 2, y: cy - h / 2, w, h };
        const ok = box.x > 0 && box.y > 0 && box.x + box.w < W && box.y + box.h < H &&
          !nodeBoxes.some((n) => overlaps(n, box)) && !placed.some((p) => overlaps(p, box));
        return ok ? box : null;
      };
      const flat = !g.c && Math.abs(g.y2 - g.y1) < 4;
      const cands: Pt[] = [];
      for (const t of ts) {
        const p = pointOn(g, t);
        cands.push({ x: p.x, y: p.y - 4 - h / 2 }, { x: p.x, y: p.y + 4 + h / 2 }, { x: p.x + 6 + w / 2, y: p.y }, { x: p.x - 6 - w / 2, y: p.y });
      }
      if (flat) {
        // Between two neighbouring boxes there is no room: use the open space above or below the row.
        for (const t of [0.5, 0.35, 0.65]) {
          const p = pointOn(g, t);
          cands.push({ x: p.x, y: p.y - NH / 2 - 5 - h / 2 }, { x: p.x, y: p.y + NH / 2 + 5 + h / 2 });
        }
      }
      let pick: Pt | null = null;
      let box: Box | null = null;
      for (const c of cands) {
        box = free(c.x, c.y);
        if (box) { pick = c; break; }
      }
      if (!pick) {
        const p = pointOn(g, 0.5);
        pick = { x: p.x, y: p.y - 4 - h / 2 };
        box = { x: pick.x - w / 2, y: pick.y - h / 2, w, h };
      }
      placed.push(box!);
      grow({ x: box!.x, y: box!.y }, 2);
      grow({ x: box!.x + box!.w, y: box!.y + box!.h }, 2);
      g.label = { x: pick.x, y: pick.y, lines };
    }
    return g;
  });
  return { geos, viewBox: `${ext.x0} ${ext.y0} ${ext.x1 - ext.x0} ${ext.y1 - ext.y0}` };
}

function clip(ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const hw = NW / 2 + 5;
  const hh = NH / 2 + 5;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x1: ax + dx * t, y1: ay + dy * t, x2: bx - dx * t, y2: by - dy * t };
}

export function ArchDiagram({ spec, focus }: { spec: VizSpec; focus?: string | null }) {
  const { nodes, edges, groups, W, H } = useMemo(() => parse(spec), [spec]);
  const byId = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);
  const { geos, viewBox } = useMemo(() => layout(edges, byId, W, H, groups), [edges, byId, W, H, groups]);
  const svgRef = useRef<SVGSVGElement>(null);
  // Squeeze any node-label line that is wider than its box (fonts differ by device, so measure for real).
  useLayoutEffect(() => {
    svgRef.current?.querySelectorAll<SVGTSpanElement>(".node-label tspan").forEach((t) => {
      t.removeAttribute("textLength");
      t.removeAttribute("lengthAdjust");
      if (t.getComputedTextLength() > NODE_TEXT_W) {
        t.setAttribute("textLength", String(NODE_TEXT_W));
        t.setAttribute("lengthAdjust", "spacingAndGlyphs");
      }
    });
  }, [spec]);
  const geoBetween = (x: string, y: string) => {
    const i = edges.findIndex((e) => (e.from === x && e.to === y) || (e.from === y && e.to === x));
    return i >= 0 && geos[i] ? { g: geos[i]!, reversed: edges[i].from !== x } : null;
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [flowIdx, setFlowIdx] = useState<number | null>(null);
  const [p, setP] = useState(0); // progress in segments
  const [playing, setPlaying] = useState(false);
  const [runId, setRunId] = useState(0);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const flow = flowIdx != null ? spec.flows?.[flowIdx] : undefined;
  const path = useMemo(() => (flow ? flow.path.split(">").filter((id) => byId[id]) : []), [flow, byId]);

  useEffect(() => {
    if (!runId || path.length < 2) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      // rAF timestamps can be slightly earlier than `start`; never let progress go negative
      const np = Math.max(0, (now - start) / SEG_MS);
      if (np >= path.length - 1) {
        setP(path.length - 1);
        setPlaying(false);
        return;
      }
      setP(np);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // runId restarts the animation from the beginning, even when the same flow is clicked mid-run
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  // Reset flow when focus (lesson step) or the diagram itself changes
  useEffect(() => {
    setFlowIdx(null);
    setPlaying(false);
    setP(0);
    setRunId(0);
  }, [focus, spec]);

  const play = (i: number) => {
    setSelected(null);
    setFlowIdx(i);
    setP(0);
    setPlaying(true);
    setRunId((r) => r + 1);
  };
  const clear = () => {
    setFlowIdx(null);
    setPlaying(false);
    setP(0);
    setRunId(0);
  };

  const seg = Math.max(0, Math.min(Math.floor(p), path.length - 2));
  const frac = Math.min(1, Math.max(0, p - seg));
  const visited = new Set(path.slice(0, Math.floor(p) + 1));
  const focusSet = flow
    ? new Set(path)
    : focus
    ? new Set(focus.split(/\s+/).filter(Boolean))
    : null;
  const active = hover ?? selected;

  const done = !!flow && !playing && path.length > 1 && p >= path.length - 1;

  const edgeState = (e: E) => {
    let onPath = false;
    for (let k = 0; k < path.length - 1 && k <= seg; k++) {
      if ((path[k] === e.from && path[k + 1] === e.to) || (path[k] === e.to && path[k + 1] === e.from)) onPath = true;
    }
    const hot = onPath || (active != null && (e.from === active || e.to === active));
    const dim = !!focusSet && !(focusSet.has(e.from) && focusSet.has(e.to));
    return { hot, dim };
  };

  // The moving dot is only drawn while the animation runs, so it never sits on top of a label
  let packet: { x: number; y: number } | null = null;
  if (flow && playing && path.length > 1) {
    const a = byId[path[seg]];
    const b = byId[path[seg + 1]];
    const gb = geoBetween(a.id, b.id);
    packet = gb && (gb.g.c || gb.g.poly) ? pointOn(gb.g, gb.reversed ? 1 - frac : frac) : { x: a.cx + (b.cx - a.cx) * frac, y: a.cy + (b.cy - a.cy) * frac };
  }

  const selNode = selected ? byId[selected] : null;
  const stepLabel =
    flow && playing && path.length > 1
      ? `${Math.min(seg + 1, path.length - 1)}/${path.length - 1}: ${byId[path[seg]].label} → ${byId[path[seg + 1]].label}`
      : null;
  const doneLabel = done ? path.map((id) => byId[id].label).join(" → ") : null;

  return (
    <div className="arch">
      <svg ref={svgRef} viewBox={viewBox} className="arch-svg" role="img" aria-label="Interactive architecture diagram">
        <defs>
          <marker id={`ah-${uid}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-head" />
          </marker>
          <marker id={`ahh-${uid}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-head-hot" />
          </marker>
          <filter id={`glow-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {groups.map((g) => (
          <g key={g.label}>
            <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={14} className="arch-group" />
            <text x={g.x + 10} y={g.y + 15} className="arch-group-label">
              {g.label}
            </text>
          </g>
        ))}

        {edges.map((e, i) => {
          const g = geos[i];
          if (!g) return null;
          const { hot, dim } = edgeState(e);
          const marker = `url(#${hot ? "ahh" : "ah"}-${uid})`;
          return (
            <g key={i} className={`edge ${hot ? "edge-hot" : ""} ${dim ? "is-dim" : ""} edge-${e.mode}`} data-edge={`${e.from}>${e.to}`}>
              {g.poly ? (
                <path d={`M${g.poly.map((q) => `${q.x},${q.y}`).join(" L")}`} fill="none" strokeLinejoin="round" markerEnd={marker} markerStart={e.mode === "both" ? marker : undefined} />
              ) : g.c ? (
                <path d={`M${g.x1},${g.y1} Q${g.c.x},${g.c.y} ${g.x2},${g.y2}`} fill="none" markerEnd={marker} markerStart={e.mode === "both" ? marker : undefined} />
              ) : (
                <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} markerEnd={marker} markerStart={e.mode === "both" ? marker : undefined} />
              )}
            </g>
          );
        })}

        {nodes.map((n) => {
          const dim = focusSet && !focusSet.has(n.id);
          const isVisited = flow && visited.has(n.id);
          const isSel = selected === n.id;
          return (
            <g
              key={n.id}
              className={`node node-${n.kind} ${dim ? "is-dim" : ""} ${isVisited ? "is-visited" : ""} ${isSel ? "is-sel" : ""}`}
              transform={`translate(${n.cx - NW / 2}, ${n.cy - NH / 2})`}
              onClick={() => setSelected(isSel ? null : n.id)}
              onMouseEnter={() => setHover(n.id)}
              onMouseLeave={() => setHover(null)}
              tabIndex={0}
              role="button"
              aria-label={n.label}
              onKeyDown={(ev) => ev.key === "Enter" && setSelected(isSel ? null : n.id)}
            >
              <rect width={NW} height={NH} rx={11} className="node-box" />
              <rect width={6} height={NH} rx={3} className="node-stripe" />
              <text x={18} y={NH / 2 + 5} className="node-icon">
                {ICON[n.kind] ?? "■"}
              </text>
              {(() => {
                const lines = wrapLabel(n.label);
                return (
                  <text x={LABEL_X} y={lines.length === 1 ? NH / 2 + 4 : NH / 2 - 3} className={`node-label ${lines.length > 1 ? "is-2" : ""}`}>
                    {lines.map((l, k) => (
                      <tspan key={k} x={LABEL_X} dy={k ? 14 : 0}>{l}</tspan>
                    ))}
                  </text>
                );
              })()}
              <title>{n.label}</title>
            </g>
          );
        })}

        {/* Edge labels sit above the boxes so a node can never cover them */}
        {edges.map((e, i) => {
          const lb = geos[i]?.label;
          if (!lb) return null;
          const { hot, dim } = edgeState(e);
          const top = lb.y - ((lb.lines.length - 1) * 13) / 2 + 4;
          return (
            <g key={`l${i}`} className={`edge ${hot ? "edge-hot" : ""} ${dim ? "is-dim" : ""}`}>
              <text x={lb.x} y={top} className="edge-label">
                {lb.lines.map((l, k) => <tspan key={k} x={lb.x} dy={k ? 13 : 0}>{l}</tspan>)}
              </text>
            </g>
          );
        })}

        {packet && (
          <circle cx={packet.x} cy={packet.y} r={7} className="packet" filter={`url(#glow-${uid})`} />
        )}
      </svg>

      <div className="arch-bar">
        {spec.flows?.length ? (
          <div className="chips">
            {spec.flows.map((f, i) => (
              <button
                key={f.name}
                className={`chip-btn ${flowIdx === i ? "is-active" : ""}`}
                onClick={() => play(i)}
                aria-pressed={flowIdx === i}
              >
                {flowIdx === i && done ? "↻" : "▶"} {f.name}
              </button>
            ))}
            {flow && (
              <button className="chip-btn" onClick={clear}>
                ✕ Clear
              </button>
            )}
          </div>
        ) : null}
        <div className="arch-caption small">
          {stepLabel ? (
            <span>
              <b>{flow!.name}</b> · step {stepLabel}
            </span>
          ) : selNode ? (
            <span>
              <b>
                {ICON[selNode.kind]} {selNode.label}
              </b>
              {selNode.note ? ` — ${selNode.note}` : ""}
            </span>
          ) : doneLabel ? (
            <span>
              <b>✓ {flow!.name}</b> · {path.length - 1} hops: {doneLabel}
            </span>
          ) : (
            <span className="muted">
              Click any component to see what it does{spec.flows?.length ? ", or press ▶ to animate a request" : ""}.
              {focus ? " Highlighted parts belong to the current step." : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
