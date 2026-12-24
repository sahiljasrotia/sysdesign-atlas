"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Percentiles at scale and sampling. 1 tick = 5 s. 8 hosts each serve 500 requests per tick (×1,000 in production).
   Each host summarises its latencies three ways: a real merging t-digest (compression δ), fixed Prometheus-style
   buckets, and its own p99. A central service combines them into a global p99 for the last minute (12 ticks) or
   since the start. Truth comes from a very fine log histogram (0.5% resolution) of every request. Separately, a
   100-slot trace sample is kept by reservoir sampling (Algorithm R), "first 100" or "last 100". */

const HOSTS = 8, PER = 500, WIN = 12, K = 100, SCALE = 1000;
const BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

/* ── merging t-digest ── */
type Cent = { m: number; c: number };
interface TD { d: number; cs: Cent[]; n: number; min: number; max: number }
// scale function k2 (Dunning): centroids are tiny near q=0 and q=1 and large in the middle
const zn = (n: number, d: number) => 4 * Math.log(Math.max(n / d, 1.0001)) + 24;
const kq = (q: number, d: number, n: number) => { const c = Math.min(1 - 1e-12, Math.max(1e-12, q)); return (d / zn(n, d)) * Math.log(c / (1 - c)); };
const kinv = (k: number, d: number, n: number) => 1 / (1 + Math.exp((-k * zn(n, d)) / d));
function compress(d: number, all: Cent[], min: number, max: number): TD {
  all.sort((a, b) => a.m - b.m);
  const n = all.reduce((a, c) => a + c.c, 0);
  const out: Cent[] = [];
  if (!all.length) return { d, cs: out, n: 0, min, max };
  let cur = { ...all[0] }, so = 0, lim = n * kinv(kq(0, d, n) + 1, d, n);
  for (let i = 1; i < all.length; i++) {
    const nx = all[i];
    if (so + cur.c + nx.c <= lim) { cur.m += ((nx.m - cur.m) * nx.c) / (cur.c + nx.c); cur.c += nx.c; }
    else { so += cur.c; out.push(cur); lim = n * kinv(kq(so / n, d, n) + 1, d, n); cur = { ...nx }; }
  }
  out.push(cur);
  return { d, cs: out, n, min, max };
}
const tdOf = (xs: number[], d: number) => compress(d, xs.map((m) => ({ m, c: 1 })), Math.min(...xs), Math.max(...xs));
const tdMerge = (ds: TD[], d: number) => compress(d, ds.flatMap((x) => x.cs.map((c) => ({ ...c }))), Math.min(...ds.map((x) => x.min)), Math.max(...ds.map((x) => x.max)));
function tdQ(t: TD, q: number) {
  if (!t.n) return 0;
  const target = q * t.n; let cum = 0;
  for (let i = 0; i < t.cs.length; i++) {
    const c = t.cs[i], mid = cum + c.c / 2;
    if (target < mid) {
      if (i === 0) return t.min + (c.m - t.min) * (target / mid);
      const p = t.cs[i - 1], pm = cum - p.c / 2;
      return p.m + ((c.m - p.m) * (target - pm)) / (mid - pm);
    }
    cum += c.c;
  }
  const l = t.cs[t.cs.length - 1], lm = t.n - l.c / 2;
  return l.m + ((t.max - l.m) * (target - lm)) / Math.max(1e-9, t.n - lm);
}

/* ── fine histogram (truth) ── */
const R = 1.005, NB = Math.ceil(Math.log(120000) / Math.log(R)) + 1;
const fb = (x: number) => Math.max(0, Math.min(NB - 1, Math.floor(Math.log(Math.max(1, x)) / Math.log(R))));
function fineQ(h: Float64Array, q: number) {
  let n = 0; for (let i = 0; i < NB; i++) n += h[i];
  const target = q * n; let cum = 0;
  for (let i = 0; i < NB; i++) { cum += h[i]; if (cum >= target) return Math.pow(R, i + 0.5); }
  return Math.pow(R, NB);
}
/* ── fixed buckets, Prometheus histogram_quantile style ── */
function bucketQ(b: number[], q: number) {
  const n = b.reduce((a, x) => a + x, 0), target = q * n; let cum = 0;
  for (let i = 0; i < b.length; i++) {
    if (cum + b[i] >= target) {
      if (i === BUCKETS.length) return BUCKETS[BUCKETS.length - 1];       // +Inf bucket: the best it can say
      const lo = i === 0 ? 0 : BUCKETS[i - 1], hi = BUCKETS[i];
      return lo + ((hi - lo) * (target - cum)) / Math.max(1e-9, b[i]);
    }
    cum += b[i];
  }
  return BUCKETS[BUCKETS.length - 1];
}

interface Tk { host: TD[]; hist: Float64Array; bk: number[] }
interface St {
  tick: number; log: LogLine[]; seed: number;
  method: "digest" | "buckets" | "avg"; delta: 20 | 100 | 500; win: "minute" | "all"; samp: "reservoir" | "first" | "last";
  gc: boolean; regress: boolean; incident: boolean; incidentAt: number;
  ticks: Tk[]; allHost: TD[]; allHist: Float64Array; allBk: number[];
  seen: number; slowSeen: number; res: { v: number; t: number; slow: boolean }[];
  hist: { truth: number; rep: number }[];
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const gauss = (s: St) => { const u = Math.max(1e-9, rnd(s)), v = rnd(s); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function init(): St {
  return {
    tick: 0, log: [], seed: 23,
    method: "digest", delta: 100, win: "minute", samp: "reservoir",
    gc: false, regress: false, incident: false, incidentAt: -1,
    ticks: [], allHost: [], allHist: new Float64Array(NB), allBk: Array(BUCKETS.length + 1).fill(0),
    seen: 0, slowSeen: 0, res: [], hist: [], script: [],
  };
}

function latency(s: St, h: number) {
  let med = 40;
  if (s.regress) med = 95;
  if (s.incident && h === 3) med = 700;
  let x = med * Math.exp(0.6 * gauss(s));
  if (s.gc && h === 7 && rnd(s) < 0.03) x = 800 + rnd(s) * 700;    // stop-the-world GC pauses
  return x;
}

function sample(s: St, v: number) {
  const slow = v > 500;
  s.seen++; if (slow) s.slowSeen++;
  const item = { v, t: s.tick, slow };
  if (s.samp === "reservoir") { if (s.res.length < K) s.res.push(item); else { const j = Math.floor(rnd(s) * s.seen); if (j < K) s.res[j] = item; } }
  else if (s.samp === "first") { if (s.res.length < K) s.res.push(item); }
  else { s.res.push(item); if (s.res.length > K) s.res.shift(); }
}

function view(s: St) {
  const ticks = s.win === "minute" ? s.ticks : null;
  const hist = ticks ? (() => { const h = new Float64Array(NB); ticks.forEach((t) => { for (let i = 0; i < NB; i++) h[i] += t.hist[i]; }); return h; })() : s.allHist;
  const bk = ticks ? ticks.reduce((a, t) => a.map((x, i) => x + t.bk[i]), Array(BUCKETS.length + 1).fill(0) as number[]) : s.allBk;
  const hostD = Array.from({ length: HOSTS }, (_, h) => ticks ? tdMerge(ticks.map((t) => t.host[h]), s.delta) : s.allHost[h]);
  const global = tdMerge(hostD, s.delta);
  const rep = (q: number) => s.method === "digest" ? tdQ(global, q) : s.method === "buckets" ? bucketQ(bk, q) : hostD.reduce((a, d) => a + tdQ(d, q), 0) / HOSTS;
  return { hist, bk, hostD, global, truth99: fineQ(hist, 0.99), truth999: fineQ(hist, 0.999), rep99: rep(0.99), rep999: rep(0.999), mean: (() => { let n = 0, t = 0; for (let i = 0; i < NB; i++) { n += hist[i]; t += hist[i] * Math.pow(R, i + 0.5); } return n ? t / n : 0; })() };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const tk: Tk = { host: [], hist: new Float64Array(NB), bk: Array(BUCKETS.length + 1).fill(0) };
  const xs: number[][] = Array.from({ length: HOSTS }, () => []);
  for (let i = 0; i < PER; i++) for (let h = 0; h < HOSTS; h++) {     // requests from all hosts interleave in time
    const v = latency(s, h); xs[h].push(v);
    tk.hist[fb(v)]++;
    let b = BUCKETS.findIndex((u) => v <= u); if (b < 0) b = BUCKETS.length; tk.bk[b]++;
    sample(s, v);
  }
  for (let h = 0; h < HOSTS; h++) tk.host.push(tdOf(xs[h], s.delta));
  s.ticks.push(tk); if (s.ticks.length > WIN) s.ticks.shift();
  s.allHost = s.allHost.length ? s.allHost.map((d, h) => tdMerge([d, tk.host[h]], s.delta)) : tk.host;
  for (let i = 0; i < NB; i++) s.allHist[i] += tk.hist[i];
  s.allBk = s.allBk.map((x, i) => x + tk.bk[i]);

  const v = view(s);
  s.hist.push({ truth: v.truth99, rep: v.rep99 }); if (s.hist.length > 60) s.hist.shift();
  const err = Math.abs(v.rep99 - v.truth99) / v.truth99;
  if (s.tick % 4 === 0) {
    if (s.method === "avg" && err > 0.15) emit(s, `Average of the 8 hosts' p99s says ${Math.round(v.rep99)} ms; the real p99 across all requests is ${Math.round(v.truth99)} ms. Percentiles don't average.`, "bad");
    else if (s.method === "buckets" && err > 0.1) emit(s, `Fixed buckets: the p99 falls inside a wide bucket, so the reported ${Math.round(v.rep99)} ms is an interpolation (real: ${Math.round(v.truth99)} ms).`, "warn");
    else if (s.method === "digest" && s.delta === 20 && Math.abs(v.rep999 - v.truth999) / v.truth999 > 0.03) emit(s, `δ = 20: only ~${v.global.cs.length} centroids; p99.9 is off by ${Math.round((Math.abs(v.rep999 - v.truth999) / v.truth999) * 100)}%.`, "warn");
  }
  if (s.win === "all" && s.regress && s.tick % 4 === 0) {
    const w = fineQ(s.ticks.reduce((h, t) => { for (let i = 0; i < NB; i++) h[i] += t.hist[i]; return h; }, new Float64Array(NB)), 0.99);
    emit(s, `All-time p99 is ${Math.round(v.truth99)} ms, but the last minute's p99 is ${Math.round(w)} ms. The regression is diluted by everything before it.`, "bad");
  }
  if (s.incident && s.samp !== "reservoir" && s.tick % 5 === 0) {
    const share = s.res.filter((r) => r.slow).length / Math.max(1, s.res.length);
    emit(s, `Trace sample (${s.samp} 100): ${Math.round(share * 100)}% slow requests, but ${((s.slowSeen / s.seen) * 100).toFixed(1)}% of all requests so far were slow.`, "bad");
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Merge digests, not percentiles",
    watch: "Each host summarises its last 5 s of latencies in a t-digest (~50 centroids, under 1 KB). The central service merges the 8 hosts' digests for the last minute and reads p99 and p99.9 from the merged digest. The reported line tracks the true line (computed from every request) to within about 1%.",
    lesson: "Mergeable sketches (t-digest, HDR, DDSketch) let you combine percentiles across hosts and time.",
    setup: () => {},
  },
  {
    id: "avg", tag: "gotcha", title: "Averaging p99s",
    watch: "Host 7 has GC pauses: 3% of its requests take 0.8–1.5 s, so its own p99 is ~1.3 s while the other hosts sit near 160 ms. The dashboard averages the 8 per-host p99s and shows ~300 ms. The real p99 across all requests is about 175 ms: the average means nothing. At t12 the dashboard switches to merging digests.",
    lesson: "You can't average (or sum) percentiles; merge the underlying distributions instead.",
    setup: (s) => { s.method = "avg"; s.gc = true; fix(s, 12, (x) => { x.method = "digest"; emit(x, "Dashboard now merges host digests.", "ok"); }); },
  },
  {
    id: "buckets", tag: "gotcha", title: "Coarse fixed buckets",
    watch: "Hosts export a histogram with fixed buckets (…, 100, 250, 500 ms …). The p99 (~160 ms) falls in the 100–250 ms bucket, and linear interpolation inside it reports ~230 ms, about 40% high. If the SLO is 200 ms, you can't tell which side of it you are. Switch to t-digest and press Reset, or imagine adding buckets at 150, 175, 200 ms around the SLO.",
    lesson: "Fixed buckets are mergeable and cheap but only as precise as their bounds; put bounds near the thresholds you care about.",
    setup: (s) => { s.method = "buckets"; },
  },
  {
    id: "delta", tag: "scale", title: "Compression δ",
    watch: "With δ = 20 each digest keeps only ~10 centroids: tiny, but the p99 reads ~15% high. δ = 100 (~50 centroids) is the usual default and within about 1%; δ = 500 (~240 centroids) is essentially exact and five times bigger. Try each and press Reset; watch the p99.9 error and memory metrics.",
    lesson: "t-digest keeps more detail at the tails than the middle; δ trades size for accuracy.",
    setup: (s) => { s.delta = 20; },
  },
  {
    id: "window", tag: "gotcha", title: "All-time percentiles",
    watch: "The dashboard shows p99 since the service started. At t20 a bad deploy makes every request about 2.4× slower. The last minute's p99 jumps, but the all-time p99 crawls up because it's diluted by all the healthy history. At t32 the dashboard switches to 1-minute windows (a ring of per-interval digests).",
    lesson: "Keep digests per interval and merge the ones in the window; all-time percentiles hide regressions.",
    setup: (s) => { s.win = "all"; at(s, 20, (x) => { x.regress = true; emit(x, "Bad deploy: latency ×2.4 everywhere.", "bad"); }); fix(s, 32, (x) => { x.win = "minute"; emit(x, "Dashboard now shows the last minute.", "ok"); }); },
  },
  {
    id: "reservoir", tag: "gotcha", title: "Which traces to keep",
    watch: "You can only keep 100 example requests for debugging. 'Keep the first 100' filled up in the first second, so when host 3 starts failing at t15 none of the slow requests are in the sample. 'Keep the last 100' only shows the current moment. Reservoir sampling (Algorithm R) keeps each request seen so far with equal probability 100/n: switch to it and press Reset to see the slow share in the sample match reality.",
    lesson: "Reservoir sampling gives a uniform sample of an unbounded stream in fixed memory.",
    setup: (s) => { s.samp = "first"; at(s, 15, (x) => { x.incident = true; x.incidentAt = x.tick; emit(x, "Host 3 starts timing out (~0.7 s per request).", "bad"); }); },
  },
];

export function PercentilesPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${HOSTS} hosts × ${PER} requests per 5 s (×${SCALE.toLocaleString()} in production).`, "ok");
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
    Object.assign(n, { method: o.method, delta: o.delta, win: o.win, samp: o.samp, gc: o.gc });
    hello(n); ref.current = n; force();
  };

  const v = s.tick ? view(s) : null;
  const err = v ? Math.abs(v.rep99 - v.truth99) / v.truth99 : 0;
  const err9 = v ? Math.abs(v.rep999 - v.truth999) / v.truth999 : 0;
  const cents = v ? v.global.cs.length : 0;
  const memB = s.method === "buckets" ? (BUCKETS.length + 1) * 8 : s.method === "digest" ? Math.round(cents * 16) : 8;
  const exactB = PER * SCALE * WIN * 8;
  const share = s.res.filter((r) => r.slow).length / Math.max(1, s.res.length);
  const trueShare = s.seen ? s.slowSeen / s.seen : 0;
  const ms = (x: number) => `${Math.round(x).toLocaleString()} ms`;
  const metrics: Metric[] = [
    { label: `true p99 (${s.win === "minute" ? "last min" : "all time"})`, value: v ? ms(v.truth99) : "—", tone: "accent" },
    { label: "reported p99", value: v ? ms(v.rep99) : "—", tone: err > 0.03 ? "bad" : "ok" },
    { label: "p99 error", value: v ? `${(err * 100).toFixed(1)}%` : "—", tone: err > 0.03 ? "bad" : "ok" },
    { label: "p99.9 true / reported", value: v ? `${Math.round(v.truth999)} / ${Math.round(v.rep999)}` : "—", tone: err9 > 0.03 ? "bad" : "ok" },
    { label: "mean latency", value: v ? ms(v.mean) : "—", tone: "accent" },
    { label: "summary size per host-minute", value: `${memB.toLocaleString()} B vs ${(exactB / 1e6).toFixed(0)} MB raw`, tone: "ok" },
    { label: "slow share: sample / reality", value: `${Math.round(share * 100)}% / ${(trueShare * 100).toFixed(1)}%`, tone: s.incident && Math.abs(share - trueShare) > 0.05 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Global p99">
        <Seg value={s.method} options={[["digest", "merge t-digests"], ["buckets", "fixed buckets"], ["avg", "average host p99s"]]} onChange={(x) => act((n) => { n.method = x; })} />
        <Seg value={String(s.delta) as "20" | "100" | "500"} options={[["20", "δ = 20"], ["100", "δ = 100"], ["500", "δ = 500"]]} onChange={(x) => act((n) => { n.delta = Number(x) as 20 | 100 | 500; })} />
        <Seg value={s.win} options={[["minute", "last minute"], ["all", "since start"]]} onChange={(x) => act((n) => { n.win = x; })} />
      </G>
      <G title="Trace sample (100 slots)">
        <Seg value={s.samp} options={[["reservoir", "reservoir"], ["first", "first 100"], ["last", "last 100"]]} onChange={(x) => act((n) => { n.samp = x; })} />
      </G>
      <G title="Faults">
        <Toggle on={s.gc} label="GC pauses on host 7" onChange={(x) => act((n) => { n.gc = x; })} />
        <Toggle on={s.regress} label="Slow deploy everywhere" onChange={(x) => act((n) => { n.regress = x; })} />
        <Toggle on={s.incident} label="Host 3 timing out" onChange={(x) => act((n) => { n.incident = x; if (x) n.incidentAt = n.tick; })} />
      </G>
    </>
  );

  const H = s.hist, top = Math.max(200, ...H.map((p) => Math.max(p.truth, p.rep))) * 1.1;
  const X = (i: number) => (i / 59) * 300, Y = (val: number) => 90 - (val / top) * 85;
  const line = (k: "truth" | "rep") => H.map((p, i) => `${i ? "L" : "M"}${X(i + 60 - H.length).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");

  return (
    <Shell name="percentiles" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <svg viewBox="0 0 300 100" style={{ width: "100%", border: "1px solid var(--border, #e5e7eb)", borderRadius: 8 }}>
        <text x={4} y={9} fontSize={6} fill="var(--muted, #888)">p99 over the last 5 minutes · max {Math.round(top)} ms</text>
        {H.length > 1 && <><path d={line("truth")} fill="none" stroke="var(--ok, #16a34a)" strokeWidth={1.2} /><path d={line("rep")} fill="none" stroke="var(--accent, #6366f1)" strokeWidth={1.2} strokeDasharray="3 2" /></>}
        <text x={190} y={9} fontSize={6} fill="var(--ok, #16a34a)">— true</text>
        <text x={225} y={9} fontSize={6} fill="var(--accent, #6366f1)">- - reported</text>
      </svg>
      <div className="sim-grid cols-3">
        {Array.from({ length: HOSTS }, (_, h) => {
          const p = v ? tdQ(v.hostD[h], 0.99) : 0;
          const bad = p > 500;
          return (
            <div key={h} className={`sim-card ${bad ? "is-warn" : "is-ok"}`}>
              <span className="sim-card-head"><b>host {h}</b><span className="sim-tag">p99 {v ? Math.round(p) : "—"} ms</span></span>
              <span className="small muted">{v ? `${v.hostD[h].cs.length} centroids` : ""}{h === 7 && s.gc ? " · GC pauses" : ""}{h === 3 && s.incident ? " · timing out" : ""}</span>
            </div>
          );
        })}
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>Trace sample ({s.samp}): {s.res.length} kept from {s.seen.toLocaleString()} requests</div>
      <div className="chips" style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
        {s.res.map((r, i) => <span key={i} title={`${Math.round(r.v)} ms at t${r.t}`} style={{ width: 8, height: 8, borderRadius: 2, background: r.slow ? "var(--bad, #dc2626)" : "var(--ok, #16a34a)", opacity: 0.8 }} />)}
      </div>
    </Shell>
  );
}

export const __pct = { init, step, SCN, view, tdOf, tdMerge, tdQ };
