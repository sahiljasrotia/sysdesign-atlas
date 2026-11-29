"use client";

import { useEffect, useMemo, useState } from "react";
import { VizSpec } from "@/lib/types";

const COL = 160;
const ROW = 96;
const NW = 136;
const NH = 50;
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
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [flowIdx, setFlowIdx] = useState<number | null>(null);
  const [p, setP] = useState(0); // progress in segments
  const [playing, setPlaying] = useState(false);

  const flow = flowIdx != null ? spec.flows?.[flowIdx] : undefined;
  const path = useMemo(() => (flow ? flow.path.split(">").filter((id) => byId[id]) : []), [flow, byId]);

  useEffect(() => {
    if (!playing || path.length < 2) return;
    let raf = 0;
    const start = performance.now() - p * SEG_MS;
    const tick = (now: number) => {
      const np = (now - start) / SEG_MS;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, path]);

  // Reset flow when focus (lesson step) changes
  useEffect(() => {
    setFlowIdx(null);
    setPlaying(false);
    setP(0);
  }, [focus]);

  const play = (i: number) => {
    setSelected(null);
    setFlowIdx(i);
    setP(0);
    setPlaying(true);
  };

  const seg = Math.min(Math.floor(p), Math.max(0, path.length - 2));
  const frac = p - seg;
  const visited = new Set(path.slice(0, Math.floor(p) + 1));
  const focusSet = flow
    ? new Set(path)
    : focus
    ? new Set(focus.split(/\s+/).filter(Boolean))
    : null;
  const active = hover ?? selected;

  let packet: { x: number; y: number } | null = null;
  if (flow && path.length > 1) {
    const a = byId[path[seg]];
    const b = byId[path[seg + 1]];
    packet = { x: a.cx + (b.cx - a.cx) * frac, y: a.cy + (b.cy - a.cy) * frac };
  }

  const selNode = selected ? byId[selected] : null;
  const stepLabel =
    flow && path.length > 1
      ? `${Math.min(seg + 1, path.length - 1)}/${path.length - 1}: ${byId[path[seg]].label} → ${byId[path[seg + 1]].label}`
      : null;

  return (
    <div className="arch">
      <svg viewBox={`0 0 ${W} ${H}`} className="arch-svg" role="img" aria-label="Interactive architecture diagram">
        <defs>
          <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-head" />
          </marker>
          <marker id="ah-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow-head-hot" />
          </marker>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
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
          const a = byId[e.from];
          const b = byId[e.to];
          if (!a || !b) return null;
          const { x1, y1, x2, y2 } = clip(a.cx, a.cy, b.cx, b.cy);
          let pi = -1;
          for (let k = 0; k < path.length - 1; k++) {
            if ((path[k] === e.from && path[k + 1] === e.to) || (path[k] === e.to && path[k + 1] === e.from)) {
              if (k <= seg) pi = k;
            }
          }
          const hot = pi >= 0 || (active != null && (e.from === active || e.to === active));
          const dim = focusSet && !(focusSet.has(e.from) && focusSet.has(e.to));
          return (
            <g key={i} className={`edge ${hot ? "edge-hot" : ""} ${dim ? "is-dim" : ""} edge-${e.mode}`}>
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                markerEnd={`url(#${hot ? "ah-hot" : "ah"})`}
                markerStart={e.mode === "both" ? `url(#${hot ? "ah-hot" : "ah"})` : undefined}
              />
              {e.label && (
                <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 5} className="edge-label">
                  {e.label}
                </text>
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
              <text x={40} y={NH / 2 + 4} className="node-label">
                {n.label.length > 15 ? n.label.slice(0, 14) + "…" : n.label}
              </text>
              <title>{n.label}</title>
            </g>
          );
        })}

        {packet && (
          <circle cx={packet.x} cy={packet.y} r={8} className="packet" filter="url(#glow)" />
        )}
      </svg>

      <div className="arch-bar">
        {spec.flows?.length ? (
          <div className="chips">
            {spec.flows.map((f, i) => (
              <button key={f.name} className={`chip-btn ${flowIdx === i ? "is-active" : ""}`} onClick={() => play(i)}>
                ▶ {f.name}
              </button>
            ))}
            {flow && (
              <button
                className="chip-btn"
                onClick={() => {
                  setFlowIdx(null);
                  setPlaying(false);
                }}
              >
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
