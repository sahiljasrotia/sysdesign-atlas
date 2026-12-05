"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Two views of a video platform.
   Playback (1 tick = 1 s): one viewer's player downloads segments over a network whose bandwidth changes
   (a dip every 50 s), keeps a buffer and picks a rendition (fixed, greedy, or throughput + buffer). Segment
   requests go to a CDN edge; misses go to a regional shield (optional) and the origin, whose latency grows when
   overloaded. A premiere makes 200K viewers start at once; request collapsing and shields protect the origin.
   Transcode (1 tick = 1 min): a 60-minute 4K upload is encoded into 6 renditions on one machine vs as a DAG of
   120 chunks × 6 renditions on 200 workers, with an optional worker failure. */

const REND = [
  { name: "240p", mbps: 0.4, enc: 0.2 }, { name: "360p", mbps: 0.8, enc: 0.3 }, { name: "480p", mbps: 1.4, enc: 0.5 },
  { name: "720p", mbps: 2.8, enc: 1 }, { name: "1080p", mbps: 5, enc: 2 }, { name: "4K", mbps: 15, enc: 5 },
];
const EDGES = 50, SHIELDS = 5, ORIGIN_CAP = 3000, MAXBUF = 30, CHUNKS = 120, WORKERS = 200, TITLES = 100_000;
const H = (n: number) => Math.log(n) + 0.5772 + 1 / (2 * n);

const bwAt = (t: number) => { const p = t % 50; return p < 12 ? 9 : p < 32 ? 1.2 : 12; };
const net = (s: { steady: boolean; tick: number }) => (s.steady ? 9 : bwAt(s.tick));

interface Task { c: number; r: number; left: number }
interface St {
  tick: number; log: LogLine[]; seed: number; view: "play" | "transcode";
  abr: "hybrid" | "greedy" | "fixed"; seg: number; collapse: boolean; shield: boolean; edgeTitles: 1000 | 10000; premiere: boolean; tail: boolean;
  // player
  buffer: number; playing: boolean; started: boolean; pressed: number; boot: number; steady: boolean; startup: number | null; stalls: number; stallTime: number;
  dl: { r: number; left: number; lat: number; size: number; t0: number } | null; est: number; cur: number; switches: number; played: number; qsum: number;
  hist: { bw: number; rate: number; stall: boolean; buf: number }[];
  viewers: number; originLoad: number; missRatio: number; originLat: number;
  // transcode
  min: number; single: { done: number; restarts: number; wasted: number }; tasks: Task[]; queue: Task[]; running: (Task | null)[]; done: boolean[][]; failAt: number | null; dagWasted: number; doneAt: number | null; watchAt: number | null; split: number;
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };

function initTranscode(s: St) {
  s.min = 0; s.single = { done: 0, restarts: 0, wasted: 0 }; s.split = 1;
  s.queue = []; for (let r = 0; r < REND.length; r++) for (let c = 0; c < CHUNKS; c++) s.queue.push({ c, r, left: REND[r].enc });
  s.running = new Array(WORKERS).fill(null); s.done = REND.map(() => new Array(CHUNKS).fill(false)); s.dagWasted = 0; s.doneAt = null; s.watchAt = null;
}
function init(seed = 9): St {
  const s: St = {
    tick: 0, log: [], seed, view: "play", abr: "hybrid", seg: 4, collapse: true, shield: true, edgeTitles: 10000, premiere: false, tail: false,
    buffer: 0, playing: false, started: false, pressed: 0, boot: 3, steady: false, startup: null, stalls: 0, stallTime: 0, dl: null, est: 3, cur: 2, switches: 0, played: 0, qsum: 0, hist: [],
    viewers: 20000, originLoad: 0, missRatio: 0, originLat: 0.08,
    min: 0, single: { done: 0, restarts: 0, wasted: 0 }, tasks: [], queue: [], running: [], done: [], failAt: null, dagWasted: 0, doneAt: null, watchAt: null, split: 1,
    flags: {}, script: [],
  };
  initTranscode(s);
  return s;
}

const restart = (s: St) => {
  if (s.played > 0) emit(s, `Before: started in ${s.startup != null ? s.startup.toFixed(1) + " s" : "—"}, ${s.stalls} stalls (${s.stallTime.toFixed(0)} s frozen), average ${(s.qsum / s.played).toFixed(1)} Mbps, ${s.switches} quality switches.`, s.stalls ? "bad" : "info");
  s.buffer = 0; s.playing = false; s.started = false; s.pressed = s.tick - 1; s.boot = 3; s.startup = null; s.dl = null;
  s.stalls = 0; s.stallTime = 0; s.switches = 0; s.played = 0; s.qsum = 0;
};

/* ── CDN model ── */
function cdn(s: St) {
  const R = 5, L = s.seg;
  const reqRate = s.viewers / L;
  let edgeMiss: number, originReq: number, miss: number, tierLat = 0.03;
  if (s.tail) {
    // long-tail catalogue: hit ratios from Zipf popularity
    const edgeHit = H(s.edgeTitles) / H(TITLES), shieldHit = s.shield ? H(20000) / H(TITLES) : edgeHit;
    edgeMiss = reqRate * (1 - edgeHit); originReq = reqRate * (1 - shieldHit); miss = 1 - edgeHit;
    // this viewer watches the title ranked #5,000
    const atEdge = s.edgeTitles >= 5000; tierLat = atEdge ? 0.03 : s.shield ? 0.07 : 0.18;
    s.missRatio = miss; s.originLoad = originReq; s.originLat = tierLat;
    return { latency: tierLat, edgeMiss };
  }
  const objPerSec = (EDGES * R) / L;
  const perEdgeObj = s.viewers / (EDGES * R);
  const herd = s.premiere && !s.collapse ? 1 + perEdgeObj * 0.15 : 1;
  edgeMiss = objPerSec * herd;
  originReq = s.shield ? ((SHIELDS * R) / L) * (s.premiere && !s.collapse ? 1 + (perEdgeObj * EDGES / SHIELDS) * 0.03 : 1) : edgeMiss;
  if (!s.premiere) { edgeMiss = Math.min(edgeMiss, reqRate * 0.02); originReq = Math.min(originReq, edgeMiss); }
  miss = Math.min(1, edgeMiss / Math.max(1, reqRate));
  const over = Math.max(0, originReq / ORIGIN_CAP - 1);
  s.originLat = 0.08 * (1 + over * 40) + (s.shield ? 0.02 : 0);
  s.missRatio = miss; s.originLoad = originReq;
  // a premiere viewer's early segments are exactly the ones everyone is missing on
  const pm = s.premiere ? Math.max(miss, s.collapse ? 0.2 : 0.9) : miss;
  return { latency: (1 - pm) * 0.03 + pm * s.originLat, edgeMiss };
}

function choose(s: St) {
  if (s.abr === "fixed") return 4;
  const target = s.abr === "greedy" ? s.est : s.est * (s.buffer > 20 ? 1 : 0.75);
  let r = 0; for (let i = 0; i < 5; i++) if (REND[i].mbps <= target) r = i;
  if (s.abr === "hybrid") { if (!s.started) r = Math.min(r, 2); if (s.buffer < s.seg * 1.5) r = Math.min(r, Math.max(0, s.cur - 1)); }
  return r;
}

function stepPlay(s: St) {
  const { latency } = cdn(s);
  const base = net(s) * (0.9 + rnd(s) * 0.2);
  let stalled = false;
  for (let k = 0; k < 10; k++) {
    const dt = 0.1, bw = base;
    // first 0.3 s after pressing play: manifest + DRM licence round trips
    if (s.boot > 0) s.boot--;
    else if (!s.dl && s.buffer < (s.abr === "greedy" ? 10 : MAXBUF)) {
      const r = choose(s); if (r !== s.cur && s.started) s.switches++; s.cur = r;
      const size = REND[r].mbps * s.seg; s.dl = { r, left: size, lat: latency, size, t0: s.tick + k / 10 };
    }
    // hybrid ABR abandons a segment that can't finish before the buffer runs out and refetches it lower
    if (s.dl && s.abr === "hybrid" && s.started && s.dl.r > 0 && s.dl.lat <= 0 && s.dl.left / bw > s.buffer + 0.5) {
      const r = 0; once(s, "abandon", `Bandwidth fell to ${net(s)} Mbps mid-way through a ${REND[s.dl.r].name} segment that would finish after the buffer runs out. The player abandons it and refetches that segment at ${REND[r].name}.`, "ok");
      s.switches++; s.cur = r; s.est = Math.min(s.est, bw); const size = REND[r].mbps * s.seg; s.dl = { r, left: size, lat: latency, size, t0: s.tick + k / 10 };
    }
    if (s.dl) {
      if (s.dl.lat > 0) s.dl.lat -= dt; else s.dl.left -= bw * dt;
      if (s.dl.left <= 0) { const took = Math.max(0.1, s.tick + k / 10 - s.dl.t0); s.est = 0.6 * s.est + 0.4 * (s.dl.size / took); s.buffer += s.seg; s.dl = null; }
    }
    if (s.playing) {
      s.buffer -= dt; s.played += dt; s.qsum += REND[s.cur].mbps * dt;
      if (s.buffer <= 0) { s.buffer = 0; s.playing = false; s.stalls++; emit(s, latency > 0.3 ? `Rebuffering: the network is fine (${net(s)} Mbps) but every segment request waits ${latency.toFixed(1)} s on the overloaded origin, longer than the buffer lasts.` : `Rebuffering: the buffer ran dry at ${net(s)} Mbps while fetching ${REND[s.cur].name} (${REND[s.cur].mbps} Mbps) segments of ${s.seg} s.`, "bad"); }
    } else if (s.buffer >= Math.min(s.seg, 4)) {
      s.playing = true;
      if (!s.started) { s.started = true; s.startup = s.tick - 1 + (k + 1) / 10 - s.pressed; if (s.startup > 1.5) emit(s, `Playback started after ${s.startup.toFixed(1)} s (first ${s.seg}-second segment at ${REND[s.cur].name}${latency > 0.3 ? `, segment requests waiting ${latency.toFixed(1)} s on the origin` : ""}).`, "bad"); }
    }
    if (s.started && !s.playing) { s.stallTime += 0.1; stalled = true; }
  }
  s.hist.push({ bw: base, rate: REND[s.cur].mbps, stall: stalled || !s.started, buf: s.buffer }); if (s.hist.length > 60) s.hist.shift();
  if (s.premiere && !s.collapse && s.originLoad > ORIGIN_CAP) once(s, "herd", `Premiere: ${Math.round(s.viewers / 1000)}K viewers ask for the same new segments at the same moment. Each edge forwards every concurrent miss for an object to the origin before the first copy arrives: ${Math.round(s.originLoad).toLocaleString()} req/s against ${ORIGIN_CAP.toLocaleString()}. Origin latency is ${s.originLat.toFixed(1)} s.`, "bad");
}

function stepTranscode(s: St) {
  s.min++;
  // single machine: all renditions of the whole file, one job
  const total = CHUNKS * REND.reduce((a, r) => a + r.enc, 0);
  s.single.done = Math.min(total, s.single.done + 1);
  if (s.failAt === s.min) {
    s.single.wasted += 16 * 60; s.single.done = 0; s.single.restarts++;
    emit(s, `The same failure on the single machine: an 18-hour job on one box is very likely to see one. Here it dies at hour 16 and the monolithic job restarts from zero: 16 h of encoding thrown away, published after ~34 h.`, "bad");
  }
  if (s.split > 0) { s.split--; if (!s.split) emit(s, `Split the upload into ${CHUNKS} chunks of 30 s at keyframes; ${CHUNKS * REND.length} encode tasks queued, lowest renditions first.`, "info"); return; }
  if (s.doneAt) return;
  for (let w = 0; w < WORKERS; w++) {
    let budget = 1;
    if (s.failAt === s.min && w === 0 && s.running[w]) {
      const t = s.running[w]!; s.dagWasted += REND[t.r].enc - t.left; t.left = REND[t.r].enc; s.queue.unshift(t); s.running[w] = null; budget = 0;
      emit(s, `Minute ${s.min}: worker 0 dies mid-task (chunk ${t.c}, ${REND[t.r].name}). Only that task is retried on another worker.`, "ok");
    }
    while (budget > 0) {
      if (!s.running[w]) { const t = s.queue.shift(); if (!t) break; s.running[w] = t; }
      const t = s.running[w]!; const use = Math.min(budget, t.left); t.left -= use; budget -= use;
      if (t.left <= 1e-9) { s.done[t.r][t.c] = true; s.running[w] = null; }
    }
  }
  const ready = (r: number) => s.done[r].every(Boolean);
  if (!s.watchAt && [0, 1, 2, 3].every(ready)) { s.watchAt = s.min + 1; emit(s, `Minute ${s.watchAt}: 240p–720p are encoded and packaged; the video is published and playable while 1080p and 4K continue.`, "ok"); }
  if (!s.doneAt && REND.every((_, r) => ready(r))) { s.doneAt = s.min + 1; emit(s, `Minute ${s.doneAt}: all ${REND.length} renditions done; manifests list every rendition.`, "ok"); }
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (s.view === "play") stepPlay(s); else stepTranscode(s);
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); restart(x); emit(x, `${text} The viewer starts the video again.`, "ok"); });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Adaptive playback through a CDN",
    watch: "A viewer presses play. The player starts at 480p for a fast start, measures throughput per segment and climbs to 1080p. At 0:12 the network drops to 1.2 Mbps for 20 s: the player abandons the big segment it was fetching, steps down to 240p–360p while the buffer covers the gap, then climbs again. Segments come from the CDN edge (98% hits).",
    lesson: "Many renditions × short segments + a player that adapts to throughput and buffer.",
    setup: () => {},
  },
  {
    id: "fixed", tag: "gotcha", title: "One fixed quality",
    watch: "The player always fetches 1080p (5 Mbps). When the network drops to 1.2 Mbps at 0:12 each 4-second segment takes about 17 s to download: the buffer drains and the video freezes again and again. At 0:50 adaptive bitrate is turned on and the viewer restarts.",
    lesson: "Encode a bitrate ladder and let the player choose per segment.",
    setup: (s) => { s.abr = "fixed"; fix(s, 50, "Adaptive bitrate ON.", (x) => { x.abr = "hybrid"; }); },
  },
  {
    id: "greedy", tag: "gotcha", title: "ABR that only looks at throughput",
    watch: "The player picks the highest rendition its throughput estimate allows, with no safety margin, and keeps only 10 s of buffer. When bandwidth falls suddenly it's mid-way through a large segment with little buffer and waits for it to finish: stalls. At 0:50 it uses 75% of the estimate, keeps up to 30 s, drops a level whenever the buffer is low, and abandons a segment that can't arrive in time.",
    lesson: "Combine a throughput estimate with buffer level; keep a margin.",
    setup: (s) => { s.abr = "greedy"; fix(s, 50, "ABR now uses throughput × 0.75 and the buffer level.", (x) => { x.abr = "hybrid"; }); },
  },
  {
    id: "segments", tag: "gotcha", title: "10-second segments",
    watch: "Segments are 10 s long. The whole first segment must arrive before anything plays, and the player can only change quality every 10 s. When bandwidth drops at 0:12 it is mid-way through a 50 Mb 1080p segment: it throws that away and stays cautious, so average quality is about half. At 0:50 segments are 4 s and the viewer restarts.",
    lesson: "Short segments (2–6 s) start faster and adapt faster, at the cost of more requests.",
    setup: (s) => { s.seg = 10; fix(s, 50, "Segments are now 4 s.", (x) => { x.seg = 4; }); },
  },
  {
    id: "premiere", tag: "scale", title: "A premiere: 200K viewers press play",
    watch: "At 0:03 a new episode is released and 200K viewers start within seconds. Every edge sees hundreds of simultaneous requests for each new segment it doesn't have yet and forwards all of them: the origin is buried and every segment waits on it. At 0:25 edges collapse concurrent misses into one origin request and misses go through regional shields; the viewer restarts.",
    lesson: "Request collapsing + origin shield (and pre-warming) protect the origin from synchronized demand.",
    setup: (s) => {
      s.collapse = false; s.shield = false; s.viewers = 0; s.steady = true; s.boot = 1e9; s.pressed = 6;
      at(s, 3, (x) => { x.premiere = true; emit(x, "Episode released. Viewers pile in.", "warn"); });
      at(s, 6, (x) => { restart(x); emit(x, "Our viewer presses play along with everyone else.", "info"); });
      for (let t = 3; t <= 8; t++) at(s, t, (x) => { x.viewers = Math.round(200000 * (t - 2) / 6); });
      fix(s, 25, "Request collapsing at edges and shields, misses go via 5 regional shields.", (x) => { x.collapse = true; x.shield = true; });
    },
  },
  {
    id: "tail", tag: "scale", title: "The long tail of the catalogue",
    watch: "100K titles; popularity is Zipf-like. Each edge only has room for the top 1K titles, so 38% of requests miss, and without a shield all misses go to the origin across the ocean. At 0:10 regional shields (20K titles) catch most misses. At 0:20 the next day's likely titles are pushed to edges overnight (10K titles), like Netflix Open Connect.",
    lesson: "Tiered caching and predictive pre-positioning turn the long tail into cache hits.",
    setup: (s) => { s.tail = true; s.steady = true; s.shield = false; s.edgeTitles = 1000; at(s, 10, (x) => { x.shield = true; emit(x, "Regional shields ON.", "ok"); }); at(s, 20, (x) => { x.edgeTitles = 10000; emit(x, "Overnight pre-positioning: top 10K titles on every edge.", "ok"); }); },
  },
  {
    id: "transcode", tag: "basics", title: "Transcoding a 60-minute 4K upload",
    watch: "Left: one machine encodes the whole file into 6 renditions, about 18 hours. Right: the upload is split into 120 chunks at keyframes and 720 encode tasks run on 200 workers, lowest renditions first. The video is playable at 720p within minutes and complete in under 10. (1 tick = 1 minute.)",
    lesson: "Transcode as a DAG of small, independent, retryable tasks.",
    setup: (s) => { s.view = "transcode"; },
  },
  {
    id: "fail", tag: "failure", title: "A transcoding machine dies",
    watch: "At minute 4 a machine dies in both pipelines. The single job restarts from zero; the DAG loses one task's progress, which is retried elsewhere.",
    lesson: "Small idempotent tasks make failures cheap.",
    setup: (s) => { s.view = "transcode"; s.failAt = 4; },
  },
];

export function VideoPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, n.view === "play" ? "A viewer presses play. Renditions 240p–1080p, segments from the CDN." : "A creator uploads a 60-minute 4K video.", "ok");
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
    Object.assign(n, { view: o.view, abr: o.abr, seg: o.seg, collapse: o.collapse, shield: o.shield, edgeTitles: o.edgeTitles, tail: o.tail, steady: o.steady, failAt: o.failAt });
    hello(n); ref.current = n; setActive(null); force();
  };

  const total = CHUNKS * REND.reduce((a, r) => a + r.enc, 0);
  const avgQ = s.played ? s.qsum / s.played : 0;
  const qName = REND.reduce((b, r) => (r.mbps <= avgQ + 1e-9 ? r : b), REND[0]).name;
  const busy = s.running.filter(Boolean).length;
  const dagDone = s.done.reduce((a, r) => a + r.filter(Boolean).length, 0);
  const metrics: Metric[] = s.view === "play" ? [
    { label: "time to first frame", value: s.startup != null ? `${s.startup.toFixed(1)} s` : s.tick ? "waiting…" : "—", tone: (s.startup ?? 0) > 1.5 || (!s.started && s.tick - s.pressed > 2) ? "bad" : "ok" },
    { label: "rebuffering", value: `${s.stalls} stalls · ${s.stallTime.toFixed(0)} s`, tone: s.stalls ? "bad" : "ok" },
    { label: "average quality", value: s.played ? `${qName} (${avgQ.toFixed(1)} Mbps)` : "—", tone: "accent" },
    { label: "quality switches", value: s.switches },
    { label: "edge cache hit ratio", value: `${((1 - s.missRatio) * 100).toFixed(s.missRatio < 0.01 ? 1 : 0)}%`, tone: s.missRatio > 0.2 ? "bad" : "ok" },
    { label: "origin requests/s", value: `${Math.round(s.originLoad).toLocaleString()}${s.tail ? "" : ` / ${ORIGIN_CAP.toLocaleString()}`}`, tone: s.originLoad > ORIGIN_CAP ? "bad" : "ok" },
    { label: s.tail ? "origin egress (of 1 Tbps)" : "segment fetch from origin", value: s.tail ? `${Math.round((s.originLoad / Math.max(1, s.viewers / s.seg)) * 1000)} Gbps` : `${(s.originLat * 1000).toFixed(0)} ms`, tone: s.tail ? (s.originLoad / Math.max(1, s.viewers / s.seg) > 0.2 ? "bad" : "ok") : s.originLat > 0.5 ? "bad" : "ok" },
    { label: "viewers on this title", value: s.viewers.toLocaleString() },
  ] : [
    { label: "single machine: published at", value: `~${Math.round((total + s.single.wasted) / 60)} h`, tone: "bad" },
    { label: "single machine progress", value: `${((s.single.done / total) * 100).toFixed(1)}%` },
    { label: "DAG: playable (≤720p) at", value: s.watchAt ? `${s.watchAt} min` : "…", tone: s.watchAt ? "ok" : undefined },
    { label: "DAG: all renditions at", value: s.doneAt ? `${s.doneAt} min` : "…", tone: s.doneAt ? "ok" : undefined },
    { label: "DAG tasks done", value: `${dagDone} / ${CHUNKS * REND.length}` },
    { label: "workers busy", value: `${busy} / ${WORKERS}` },
    { label: "encoding thrown away (single)", value: `${s.single.wasted} min`, tone: s.single.wasted ? "bad" : "ok" },
    { label: "encoding thrown away (DAG)", value: `${s.dagWasted.toFixed(1)} min`, tone: s.dagWasted > 5 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="View">
        <Seg value={s.view} options={[["play", "playback + CDN"], ["transcode", "transcoding"]]} onChange={(v) => act((x) => { x.view = v; })} />
      </G>
      <G title="Player">
        <Seg value={s.abr} options={[["hybrid", "ABR: throughput + buffer"], ["greedy", "ABR: throughput only"], ["fixed", "fixed 1080p"]]} onChange={(v) => act((x) => { x.abr = v; })} />
        <Seg value={s.seg} options={[[2, "2 s segments"], [4, "4 s"], [10, "10 s"]]} onChange={(v) => act((x) => { x.seg = v; })} />
        <button className="btn btn-sm" onClick={() => act(restart)}>Restart video</button>
      </G>
      <G title="CDN">
        <Toggle on={s.collapse} label="Request collapsing" onChange={(v) => act((x) => { x.collapse = v; })} />
        <Toggle on={s.shield} label="Regional origin shields" onChange={(v) => act((x) => { x.shield = v; })} />
        <Seg value={s.edgeTitles} options={[[1000, "edge: top 1K titles"], [10000, "pre-positioned 10K"]]} onChange={(v) => act((x) => { x.edgeTitles = v; })} />
        <Toggle on={s.premiere} label="Premiere (200K start together)" onChange={(v) => act((x) => { x.premiere = v; x.viewers = v ? 200000 : 20000; })} />
      </G>
    </>
  );

  const chart = () => {
    const w = 560, h = 120, max = 13, n = s.hist.length;
    const x = (i: number) => (i / 59) * w, y = (v: number) => h - (Math.min(v, max) / max) * h;
    return (
      <svg viewBox={`0 0 ${w} ${h + 16}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Bandwidth and chosen bitrate over the last 60 seconds">
        {s.hist.map((p, i) => p.stall ? <rect key={`s${i}`} x={x(i) - w / 118} y={0} width={w / 59} height={h} fill="var(--bad)" opacity={0.15} /> : null)}
        <polyline fill="none" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 3" points={s.hist.map((p, i) => `${x(i)},${y(p.bw)}`).join(" ")} />
        <polyline fill="none" stroke="var(--accent)" strokeWidth={2.5} points={s.hist.map((p, i) => `${x(i)},${y(p.rate)}`).join(" ")} />
        {[REND[0], REND[3], REND[4]].map((r) => <text key={r.name} x={w - 2} y={y(r.mbps) - 2} textAnchor="end" fontSize={9} fill="var(--muted)">{r.name}</text>)}
        <text x={0} y={h + 12} fontSize={10} fill="var(--muted)">last {n} s · dashed = bandwidth · solid = rendition bitrate · red = frozen</text>
      </svg>
    );
  };

  return (
    <Shell name="video" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      {s.view === "play" ? (
        <>
          <div className="sim-flow">
            <span><em>time</em><b>{Math.floor(s.tick / 60)}:{String(s.tick % 60).padStart(2, "0")}</b></span>
            <span><em>network</em><b>{net(s)} Mbps</b></span>
            <span><em>player</em><b>{!s.started ? "loading" : s.playing ? `playing ${REND[s.cur].name}` : "buffering…"}</b></span>
            <span><em>estimate</em><b>{s.est.toFixed(1)} Mbps</b></span>
            <span><em>segment</em><b>{s.seg} s</b></span>
          </div>
          <div className="sim-label">Buffer ({s.buffer.toFixed(1)} s of video)</div>
          <span className={`sim-bar ${s.buffer < s.seg ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.buffer / MAXBUF) * 100)}%` }} /><em>{s.buffer.toFixed(0)} s</em></span>
          {chart()}
          <div className="sim-grid cols-3">
            <div className={`sim-card ${s.missRatio > 0.2 ? "is-warn" : ""}`}><span className="small strong">CDN edge ×{EDGES}</span><span className="small muted">{((1 - s.missRatio) * 100).toFixed(0)}% hits · {s.collapse ? "collapses misses" : "forwards every miss"}</span></div>
            <div className={`sim-card ${s.shield ? "" : "is-off"}`}><span className="small strong">Regional shield ×{SHIELDS}</span><span className="small muted">{s.shield ? "absorbs edge misses" : "not used"}</span></div>
            <div className={`sim-card ${s.originLoad > ORIGIN_CAP ? "is-down" : ""}`}><span className="small strong">Origin (storage)</span>
              <span className={`sim-bar ${s.originLoad > ORIGIN_CAP ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.originLoad / ORIGIN_CAP) * 100)}%` }} /><em>{Math.round((s.originLoad / ORIGIN_CAP) * 100)}%</em></span></div>
          </div>
        </>
      ) : (
        <>
          <div className="sim-flow">
            <span><em>pipeline clock</em><b>{s.min} min</b></span>
            <span><em>upload</em><b>60 min 4K · {CHUNKS} chunks × {REND.length} renditions</b></span>
          </div>
          <div className="sim-label">One machine, one job</div>
          <span className="sim-bar"><span style={{ width: `${(s.single.done / total) * 100}%` }} /><em>{((s.single.done / total) * 100).toFixed(1)}% · ~{Math.round((total - s.single.done) / 60)} h left</em></span>
          <div className="sim-label">DAG on {WORKERS} workers (each cell = one 30-s chunk)</div>
          <div style={{ display: "grid", gap: 3 }}>
            {REND.map((r, ri) => (
              <div key={r.name} style={{ display: "grid", gridTemplateColumns: "44px 1fr", alignItems: "center", gap: 6 }}>
                <span className="small muted">{r.name}</span>
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${CHUNKS}, 1fr)`, gap: 1, height: 12 }}>
                  {s.done[ri].map((d, c) => {
                    const run = s.running.some((t) => t && t.r === ri && t.c === c);
                    return <span key={c} style={{ background: d ? "var(--ok)" : run ? "var(--accent)" : "var(--border)", borderRadius: 1 }} />;
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}
