"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Geofencing. 1 tick = 5 s. 40 vehicles on a city map (each stands for 10,000 in production) send GPS fixes;
   the server keeps, per (device, fence), whether the device is inside, and emits enter/exit events. Fences:
   airport, stadium, downtown, and small restaurant pickup zones (5,000 fences in production). Choices: how to find
   candidate fences (check all vs a cell index, and the cell size), hysteresis + dwell against GPS jitter,
   sequence numbers against out-of-order fixes, segment checks against fast crossings, and how work is split
   across 4 workers. Ground truth is tracked at 10 sub-steps per tick to count missed visits. */

const WW = 100, HH = 60, DEV = 40, SCALE = 10000, FENCES = 5000, WORKERS = 4, CPU_CAP = 205000;
const SIGMA = 0.45, MARGIN = 1.2;

type Fence = { id: number; name: string; kind: "c" | "r"; x: number; y: number; r?: number; w?: number; h?: number };
const FS: Fence[] = [
  { id: 0, name: "Airport", kind: "r", x: 70, y: 6, w: 24, h: 16 },
  { id: 1, name: "Stadium", kind: "c", x: 22, y: 42, r: 6 },
  { id: 2, name: "Downtown", kind: "r", x: 38, y: 22, w: 14, h: 10 },
  ...[[12, 10], [30, 14], [58, 40], [80, 46], [10, 52], [46, 52], [66, 30], [88, 30], [34, 34]].map(([x, y], i) => ({ id: 3 + i, name: `Restaurant ${i + 1}`, kind: "c" as const, x, y, r: 1.3 })),
  { id: 12, name: "Pizza place", kind: "c", x: 52, y: 46, r: 1.6 },
];
// signed distance to the fence edge (negative = inside)
const sd = (f: Fence, x: number, y: number) => {
  if (f.kind === "c") return Math.hypot(x - f.x, y - f.y) - f.r!;
  const dx = Math.max(f.x - x, 0, x - (f.x + f.w!)), dy = Math.max(f.y - y, 0, y - (f.y + f.h!));
  const out = Math.hypot(dx, dy); if (out > 0) return out;
  return -Math.min(x - f.x, f.x + f.w! - x, y - f.y, f.y + f.h! - y);
};

interface Dev { x: number; y: number; vx: number; vy: number; kind: "car" | "airport" | "courier"; seq: number; lastSeq: number; rx: number; ry: number; has: boolean }
interface St {
  tick: number; log: LogLine[]; seed: number;
  lookup: "index" | "all"; cell: "medium" | "coarse" | "fine"; hyst: boolean; seqs: boolean; segment: boolean; every: 1 | 6; split: "device" | "cell"; ooo: boolean;
  devs: Dev[]; inside: boolean[][]; pend: number[][]; lastFlip: number[][]; truth: boolean[][]; seenVisit: boolean[][];
  delayed: { d: number; seq: number; x: number; y: number; at: number }[]; pendMiss: { i: number; f: number; until: number }[];
  stats: { enters: number; exits: number; flaps: number; missed: number; ooo: number; pass: number; visits: number };
  cpu: number; work: number[]; cands: number; reports: number;
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const gauss = (s: St) => { const u = Math.max(1e-9, rnd(s)), v = rnd(s); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const grid = <T,>(v: T) => Array.from({ length: DEV }, () => FS.map(() => v));

function init(): St {
  const s: St = {
    tick: 0, log: [], seed: 17,
    lookup: "index", cell: "medium", hyst: true, seqs: true, segment: true, every: 1, split: "device", ooo: false,
    devs: [], inside: grid(false), pend: grid(0), lastFlip: grid(-99), truth: grid(false), seenVisit: grid(false),
    delayed: [], pendMiss: [], stats: { enters: 0, exits: 0, flaps: 0, missed: 0, ooo: 0, pass: 0, visits: 0 },
    cpu: 0, work: Array(WORKERS).fill(0), cands: 1, reports: 0,
    script: [],
  };
  for (let i = 0; i < DEV; i++) {
    const kind = i < 4 ? "courier" : i <= 21 ? "airport" : "car";
    const a = rnd(s) * Math.PI * 2, sp = kind === "car" ? 2.2 + rnd(s) * 1.2 : 0.4;
    const spot = [FS[12], FS[5], FS[7], FS[9]][i] as Fence | undefined;   // couriers wait right at a pickup zone's edge
    const x = kind === "courier" ? spot!.x + spot!.r! - 0.25 : kind === "airport" ? 72 + rnd(s) * 20 : rnd(s) * WW;
    const y = kind === "courier" ? spot!.y : kind === "airport" ? 8 + rnd(s) * 12 : rnd(s) * HH;
    s.devs.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, kind, seq: 0, lastSeq: -1, rx: x, ry: y, has: false });
  }
  return s;
}

function moveTrue(s: St, d: Dev, i: number, frac: number) {
  if (d.kind === "courier") return;                                   // parked right at the pizza place's edge
  d.x += d.vx * frac; d.y += d.vy * frac;
  if (d.kind === "airport") { if (d.x < 71 || d.x > 93) d.vx *= -1; if (d.y < 7 || d.y > 21) d.vy *= -1; }
  else { if (d.x < 0 || d.x > WW) d.vx *= -1; if (d.y < 0 || d.y > HH) d.vy *= -1; }
  // ground truth visits
  for (const f of FS) {
    const inNow = sd(f, d.x, d.y) < 0;
    if (inNow && !s.truth[i][f.id]) { s.truth[i][f.id] = true; s.seenVisit[i][f.id] = s.inside[i][f.id]; }
    else if (!inNow && s.truth[i][f.id]) { s.truth[i][f.id] = false; s.stats.visits++; if (!s.seenVisit[i][f.id]) s.pendMiss.push({ i, f: f.id, until: s.tick + s.every + 1 }); }
  }
}

function process(s: St, i: number, seq: number, x: number, y: number, stale: boolean) {
  const d = s.devs[i];
  if (s.seqs && seq <= d.lastSeq) return;                              // older than what we already applied
  d.lastSeq = Math.max(d.lastSeq, seq);
  const px = d.rx, py = d.ry, had = d.has;
  d.rx = x; d.ry = y; d.has = true;
  for (const f of FS) {
    const dist = sd(f, x, y);
    const was = s.inside[i][f.id];
    let now = was;
    if (!was) {
      if (dist < 0) { s.seenVisit[i][f.id] = true; s.pendMiss = s.pendMiss.filter((m) => !(m.i === i && m.f === f.id)); if (s.hyst) { s.pend[i][f.id]++; if (s.pend[i][f.id] >= 2) now = true; } else now = true; }
      else s.pend[i][f.id] = 0;
      // the straight line since the last fix crossed the fence: a pass-through visit
      if (!now && s.segment && had && dist >= 0 && sd(f, px, py) >= 0) {
        let hit = false; for (let k = 1; k < 60 && !hit; k++) hit = sd(f, px + ((x - px) * k) / 60, py + ((y - py) * k) / 60) < 0;
        if (hit) { s.stats.pass++; s.stats.enters++; s.stats.exits++; s.seenVisit[i][f.id] = true; s.pendMiss = s.pendMiss.filter((m) => !(m.i === i && m.f === f.id)); }
      }
    } else if (dist > (s.hyst ? MARGIN : 0)) now = false;
    if (now !== was) {
      s.inside[i][f.id] = now; s.pend[i][f.id] = 0;
      if (now) { s.stats.enters++; s.seenVisit[i][f.id] = true; } else s.stats.exits++;
      const wrong = now !== (sd(f, d.x, d.y) < 0);         // the event contradicts where the vehicle really is
      if (wrong && !stale) s.stats.flaps++;
      s.lastFlip[i][f.id] = s.tick;
      if (wrong && stale) s.stats.ooo++;
      if (i === 0 && f.id === 12 && !s.hyst) emit(s, `Courier ${now ? "ENTERED" : "LEFT"} the pizza place zone (GPS jitter): the customer gets another \"${now ? "your courier has arrived" : "your courier is on the way"}\" notification.`, "bad");
      if (stale && wrong && s.stats.ooo % 3 === 1) emit(s, `A delayed GPS fix for vehicle ${i} arrived after a newer one and was applied anyway: false ${now ? "enter" : "exit"} for ${f.name}.`, "bad");
    }
  }
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  for (let k = 0; k < 10; k++) s.devs.forEach((d, i) => moveTrue(s, d, i, 0.1));
  for (const d of s.devs) if (d.kind === "car" && rnd(s) < 0.06) { const a = Math.atan2(d.vy, d.vx) + (rnd(s) - 0.5) * 1.0, sp = Math.hypot(d.vx, d.vy); d.vx = Math.cos(a) * sp; d.vy = Math.sin(a) * sp; }

  // deliver fixes delayed from the previous tick first? No: they arrive AFTER this tick's fresh fixes
  const late = s.delayed.filter((l) => l.at <= s.tick); s.delayed = s.delayed.filter((l) => l.at > s.tick);
  let reports = 0;
  const cellHits: number[] = Array(WORKERS).fill(0);
  if (s.tick % s.every === 0) {
    s.devs.forEach((d, i) => {
      d.seq++;
      const x = d.x + gauss(s) * SIGMA, y = d.y + gauss(s) * SIGMA;
      reports++;
      cellHits[(d.x >= 50 ? 1 : 0) + (d.y >= 30 ? 2 : 0)]++;
      if (s.ooo && d.kind !== "courier" && rnd(s) < 0.25) { s.delayed.push({ d: i, seq: d.seq, x, y, at: s.tick + 1 + Math.floor(rnd(s) * 3) }); return; }
      process(s, i, d.seq, x, y, false);
    });
  }
  for (const l of late) process(s, l.d, l.seq, l.x, l.y, true);
  // a visit nobody saw by the fix after it ended is missed for good
  const due = s.pendMiss.filter((m) => m.until <= s.tick); s.stats.missed += due.length; s.pendMiss = s.pendMiss.filter((m) => m.until > s.tick);

  // cost: candidate fences per fix
  s.cands = s.lookup === "all" ? FENCES : s.cell === "coarse" ? 12 : s.cell === "medium" ? 1.6 : 1.05;
  const prodFixes = (reports * SCALE) / 5;                        // per second
  const costPer = s.lookup === "all" ? FENCES * 0.05 : 3 + s.cands;   // bounding-box reject per fence, or a cell lookup + exact tests
  const total = prodFixes * costPer;
  s.reports = Math.round(prodFixes);
  s.work = s.split === "device" ? Array(WORKERS).fill(Math.round(((total / WORKERS) / CPU_CAP) * 100)) : cellHits.map((h) => Math.round(((reports ? (h / reports) * total : 0) / CPU_CAP) * 100));
  s.cpu = Math.round((total / (CPU_CAP * WORKERS)) * 100);
  if (s.lookup === "all" && s.tick % 3 === 0) emit(s, `Checking every fix against all ${FENCES.toLocaleString()} fences: ${(prodFixes * FENCES / 1e9).toFixed(1)} billion point-in-polygon tests per second. Workers at ${s.cpu}%.`, "bad");
  if (s.lookup === "index" && s.cell === "coarse" && s.tick % 5 === 0) emit(s, `Cells are 5 km wide: each fix still has ~${Math.round(s.cands)} candidate fences to test exactly. Workers at ${s.cpu}%.`, "warn");
  if (s.lookup === "index" && s.cell === "fine" && s.tick % 6 === 0) emit(s, "Cells are 50 m wide: big fences like the airport cover tens of thousands of cells. The index needs ~2 GB per worker and every fence edit rewrites thousands of entries.", "warn");
  const hot = Math.max(...s.work);
  if (s.split === "cell" && hot > 100 && s.tick % 3 === 0) emit(s, `Work split by map area: the worker that owns the airport quadrant is at ${hot}% (almost half of all vehicles are there).`, "bad");
  if (s.every === 6 && !s.segment && s.tick % 6 === 0 && s.stats.missed) emit(s, `Fixes every 30 s: vehicles drove through ${s.stats.missed} small zones between fixes without any event.`, "bad");
}

/* ── scenarios ── */
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Fixes in, events out",
    watch: "40 vehicles (400,000 in production) send a GPS fix every 5 s. Each fix is mapped to a map cell; the cell index lists the 1–2 fences overlapping that cell, and only those get an exact inside/outside test. Per (vehicle, fence) the server keeps 'inside or not' and emits enter/exit events when it changes. Workers are split by vehicle id, so load is even.",
    lesson: "Index fences by cell, test only candidates exactly, keep per-device state, emit on transitions.",
    setup: () => {},
  },
  {
    id: "brute", tag: "scale", title: "Checking every fence",
    watch: "Every fix is tested against all 5,000 fences: about 80,000 fixes/s × 5,000 = 400 million bounding-box checks per second. The workers are far past capacity. At t8 fences are indexed by map cell: each fix is tested against one or two candidates.",
    lesson: "A spatial index (geohash, S2, H3 cells or an R-tree) turns O(fences) per fix into O(1) candidates.",
    setup: (s) => { s.lookup = "all"; fix(s, 8, (x) => { x.lookup = "index"; emit(x, "Fences indexed by S2 cell (≈500 m).", "ok"); }); },
  },
  {
    id: "cells", tag: "gotcha", title: "Cell size",
    watch: "The index uses 5 km cells: cheap to store, but each cell overlaps ~12 fences, so every fix still runs 12 exact tests and the workers overload. Try 'fine' (50 m): one candidate per fix, but the airport alone covers tens of thousands of cells and the index balloons. 'Medium' (~500 m), or covering each fence with mixed cell sizes, is the usual answer.",
    lesson: "Pick cell sizes near your typical fence size; cover big fences with a few coarse cells and small ones with fine cells.",
    setup: (s) => { s.cell = "coarse"; },
  },
  {
    id: "flap", tag: "gotcha", title: "Jitter at the boundary",
    watch: "Four couriers wait right at the edge of restaurant pickup zones (the orange one is at the pizza place). GPS fixes wander by ±10–20 m, so without protection each fix flips the courier in and out, and the customer gets an 'arrived' notification every few seconds (false events from jitter climb). At t12 the server adds hysteresis (leave only when clearly outside, by a margin) and dwell (enter only after 2 fixes inside).",
    lesson: "Debounce location: hysteresis margins and dwell times turn noisy fixes into stable events.",
    setup: (s) => { s.hyst = false; fix(s, 12, (x) => { x.hyst = true; emit(x, "Hysteresis (60 m exit margin) + dwell (2 fixes) enabled.", "ok"); }); },
  },
  {
    id: "ooo", tag: "failure", title: "Out-of-order fixes",
    watch: "Mobile networks deliver about a quarter of fixes late (by 5–15 s), after a newer fix from the same vehicle. The server applies them in arrival order, so a vehicle that just entered or left a zone 'jumps back': events that contradict where it really is. (Dwell is off here; dwell hides some of this but delays every real event.) At t12 each fix carries a per-device sequence number and the server ignores anything older than the last fix it applied.",
    lesson: "Order per device by sequence number or device timestamp; drop stale updates.",
    setup: (s) => { s.ooo = true; s.seqs = false; s.hyst = false; s.devs.filter((d) => d.kind === "courier").forEach((d, i) => { const f = [FS[12], FS[5], FS[7], FS[9]][i]; d.x = f.x; d.y = f.y; }); fix(s, 12, (x) => { x.seqs = true; emit(x, "Per-device sequence numbers: stale fixes are discarded.", "ok"); }); },
  },
  {
    id: "missed", tag: "gotcha", title: "Driving straight through",
    watch: "To save battery, the app sends a fix every 30 s instead of 5 s. Cars cover a few hundred metres between fixes and drive straight through small restaurant zones without a single fix landing inside (missed visits climb). Turn on 'check the path between fixes' and press Reset: the server tests the segment between consecutive fixes and records the pass-through.",
    lesson: "Sparse sampling misses small fences: check segments, or sample faster near fences (adaptive / OS-level geofencing).",
    setup: (s) => { s.every = 6; s.segment = false; },
  },
  {
    id: "hot", tag: "scale", title: "Splitting work by area",
    watch: "Work is split by map quadrant so each worker only needs its own part of the fence index. But almost half of all vehicles are at the airport: the worker owning that quadrant is overloaded while others are idle. Switch to 'split by device id' and press Reset: each worker gets a quarter of the vehicles, and the fence index (small) is replicated to every worker.",
    lesson: "Partition location streams by device (state lives with the device); replicate the read-mostly fence index.",
    setup: (s) => { s.split = "cell"; },
  },
];

export function GeofencePlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${DEV} vehicles shown (×${SCALE.toLocaleString()} in production), ${FENCES.toLocaleString()} fences.`, "ok");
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
    Object.assign(n, { lookup: o.lookup, cell: o.cell, hyst: o.hyst, seqs: o.seqs, segment: o.segment, every: o.every, split: o.split, ooo: o.ooo });
    hello(n); ref.current = n; force();
  };

  const st = s.stats;
  const hot = Math.max(...s.work);
  const idxMB = s.lookup === "all" ? 0 : s.cell === "coarse" ? 2 : s.cell === "medium" ? 60 : 2100;
  const metrics: Metric[] = [
    { label: "fixes / s (prod)", value: s.reports.toLocaleString(), tone: "accent" },
    { label: "candidate fences / fix", value: s.cands >= 100 ? s.cands.toLocaleString() : s.cands.toFixed(1), tone: s.cands > 10 ? "bad" : "ok" },
    { label: "worker CPU (avg / hottest)", value: `${s.cpu}% / ${hot}%`, tone: hot > 100 ? "bad" : "ok" },
    { label: "index size / worker", value: idxMB >= 1000 ? `${(idxMB / 1000).toFixed(1)} GB` : `${idxMB} MB`, tone: idxMB > 1000 ? "bad" : "ok" },
    { label: "enter / exit events", value: `${st.enters} / ${st.exits}`, tone: "accent" },
    { label: "false events (jitter)", value: st.flaps, tone: st.flaps > 3 ? "bad" : "ok" },
    { label: "false events (late fixes)", value: st.ooo, tone: st.ooo ? "bad" : "ok" },
    { label: "missed visits", value: `${st.missed} of ${st.visits}`, tone: st.missed > 1 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Matching">
        <Seg value={s.lookup} options={[["index", "cell index"], ["all", "check all fences"]]} onChange={(v) => act((x) => { x.lookup = v; })} />
        <Seg value={s.cell} options={[["medium", "cells ~500 m"], ["coarse", "cells 5 km"], ["fine", "cells 50 m"]]} onChange={(v) => act((x) => { x.cell = v; })} />
        <Seg value={s.split} options={[["device", "split by device id"], ["cell", "split by map area"]]} onChange={(v) => act((x) => { x.split = v; })} />
      </G>
      <G title="Correctness">
        <Toggle on={s.hyst} label="Hysteresis + dwell" onChange={(v) => act((x) => { x.hyst = v; })} />
        <Toggle on={s.seqs} label="Per-device sequence numbers" onChange={(v) => act((x) => { x.seqs = v; })} />
        <Toggle on={s.segment} label="Check the path between fixes" onChange={(v) => act((x) => { x.segment = v; })} />
        <Seg value={String(s.every) as "1" | "6"} options={[["1", "fix every 5 s"], ["6", "fix every 30 s"]]} onChange={(v) => act((x) => { x.every = v === "6" ? 6 : 1; })} />
        <Toggle on={s.ooo} label="Late, out-of-order fixes (25%)" onChange={(v) => act((x) => { x.ooo = v; })} />
      </G>
    </>
  );

  return (
    <Shell name="geofence" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <svg viewBox={`0 0 ${WW} ${HH}`} style={{ width: "100%", maxHeight: 420, background: "var(--panel, transparent)", borderRadius: 8, border: "1px solid var(--border, #e5e7eb)" }}>
        {s.lookup === "index" && s.cell !== "fine" && (() => { const c = s.cell === "coarse" ? 25 : 5; return <>
          {Array.from({ length: Math.floor(WW / c) }, (_, i) => <line key={`v${i}`} x1={(i + 1) * c} y1={0} x2={(i + 1) * c} y2={HH} stroke="var(--muted, #888)" strokeOpacity={0.12} strokeWidth={0.2} />)}
          {Array.from({ length: Math.floor(HH / c) }, (_, i) => <line key={`h${i}`} x1={0} y1={(i + 1) * c} x2={WW} y2={(i + 1) * c} stroke="var(--muted, #888)" strokeOpacity={0.12} strokeWidth={0.2} />)}
        </>; })()}
        {s.split === "cell" && <><line x1={50} y1={0} x2={50} y2={HH} stroke="var(--bad, #dc2626)" strokeDasharray="1 1" strokeWidth={0.3} /><line x1={0} y1={30} x2={WW} y2={30} stroke="var(--bad, #dc2626)" strokeDasharray="1 1" strokeWidth={0.3} /></>}
        {FS.map((f) => f.kind === "c"
          ? <circle key={f.id} cx={f.x} cy={f.y} r={f.r} fill="var(--accent, #6366f1)" fillOpacity={0.12} stroke="var(--accent, #6366f1)" strokeWidth={0.25} />
          : <rect key={f.id} x={f.x} y={f.y} width={f.w} height={f.h} fill="var(--accent, #6366f1)" fillOpacity={0.1} stroke="var(--accent, #6366f1)" strokeWidth={0.25} />)}
        {FS.filter((f) => f.kind === "r" || f.r! > 3).map((f) => <text key={`t${f.id}`} x={f.x + (f.kind === "r" ? 1 : -f.r! + 1)} y={f.y + (f.kind === "r" ? 3 : 0.8)} fontSize={2.4} fill="var(--accent, #6366f1)">{f.name}</text>)}
        <text x={50.5} y={44} fontSize={2.2} fill="var(--accent, #6366f1)">Pizza place</text>
        {s.devs.map((d, i) => {
          const inAny = FS.some((f) => s.inside[i][f.id]);
          const courier = d.kind === "courier";
          return <g key={i}>
            <circle cx={d.x} cy={d.y} r={courier ? 1 : 0.7} fill={courier ? (inAny ? "#d97706" : "#fbbf24") : inAny ? "var(--ok, #16a34a)" : "var(--muted, #888)"} />
            {d.has && i === 0 && <circle cx={d.rx} cy={d.ry} r={0.5} fill="none" stroke="#d97706" strokeWidth={0.2} />}
          </g>;
        })}
      </svg>
      <div className="sim-grid cols-3">
        {s.work.map((w, i) => (
          <div key={i} className={`sim-card ${w > 100 ? "is-down" : "is-ok"}`}>
            <span className="sim-card-head"><b>worker {i}</b><span className="sim-tag">{w}%</span></span>
            <span className={`sim-bar ${w > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, w)}%` }} /><em>{s.split === "device" ? `vehicles with id % 4 = ${i}` : ["north-west", "north-east (airport)", "south-west", "south-east"][i]}</em></span>
          </div>
        ))}
      </div>
    </Shell>
  );
}

export const __geofence = { init, step, SCN };
