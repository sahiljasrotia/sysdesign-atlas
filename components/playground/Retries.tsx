"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Retries, timeouts & backpressure. 1 tick = 1 s. Clients send 700 new requests/s to a service that can do
   1,000/s (50 ms each). Clients time out after 300 ms and may retry (none / immediately / exponential backoff,
   with or without jitter, within a retry budget). The service has a FIFO queue, unbounded or bounded with load
   shedding, and may drop requests whose deadline has passed. A circuit breaker can stop clients calling a
   failing service. Queue model: batches per (tick, attempt); a request is useful only if it finishes within
   the client's timeout. */

const CAP = 1000;
const T = 0.3;            // client timeout, seconds
const QMAX = 250;         // bounded queue: 250 ms of work

interface Batch { e: number; n: number; live: number; a: number }
interface St {
  tick: number; log: LogLine[]; seed: number;
  policy: "backoff" | "immediate" | "none"; jitter: boolean; budget: boolean; queue: "bounded" | "unbounded"; deadline: boolean; breaker: boolean; layers: "edge" | "every";
  base: number; capF: number; capFrom: number; capTo: number;
  q: Batch[]; pending: Record<number, { n: number; a: number }[]>;
  br: { state: "closed" | "open" | "half"; until: number; win: { att: number; fail: number }[] };
  hist: { off: number; good: number; cap: number }[]; lat: number[];
  now: { offered: number; good: number; wasted: number; rejected: number; retries: number; fastFail: number; finalFail: number };
  roll: { ok: number; fail: number }[];
  stats: { finalFail: number; wasted: number; toDead: number };
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };

function init(): St {
  return {
    tick: 0, log: [], seed: 1,
    policy: "backoff", jitter: true, budget: true, queue: "bounded", deadline: true, breaker: false, layers: "edge",
    base: 700, capF: 1, capFrom: 0, capTo: 0,
    q: [], pending: {}, br: { state: "closed", until: 0, win: [] },
    hist: [], lat: [],
    now: { offered: 0, good: 0, wasted: 0, rejected: 0, retries: 0, fastFail: 0, finalFail: 0 },
    roll: [], stats: { finalFail: 0, wasted: 0, toDead: 0 },
    script: [],
  };
}

const MAX_ATTEMPT = 4; // first try + 3 retries
function schedule(s: St, n: number, a: number) {
  if (n <= 0) return;
  if (s.policy === "none" || a >= MAX_ATTEMPT) { s.now.finalFail += n; return; }
  const mul = s.layers === "every" ? 3 : 1;        // the layer above retries too: every failure fans out again
  const total = n * mul;
  const add = (at: number, k: number) => { (s.pending[at] ||= []).push({ n: k, a: a + 1 }); };
  if (s.policy === "immediate") add(s.tick + 1, total);
  else {
    const d = Math.min(16, 2 ** (a - 1));
    if (!s.jitter) add(s.tick + d, total);
    else for (let i = 1; i <= d * 2; i++) add(s.tick + i, total / (d * 2));   // full jitter over [0, 2·base·2^a]
  }
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick;
  const cap = CAP * (t >= s.capFrom && t < s.capTo ? s.capF : 1);
  s.now = { offered: 0, good: 0, wasted: 0, rejected: 0, retries: 0, fastFail: 0, finalFail: 0 };

  // ── what clients send this second ──
  const due = s.pending[t] || []; delete s.pending[t];
  let retryN = due.reduce((x, d) => x + d.n, 0);
  let allow = 1;
  if (s.budget && retryN > s.base * 0.1) { allow = (s.base * 0.1) / retryN; s.now.finalFail += retryN - s.base * 0.1; retryN = s.base * 0.1; }
  const sends: { n: number; a: number }[] = [{ n: s.base, a: 1 }, ...due.map((d) => ({ n: d.n * allow, a: d.a }))];
  // circuit breaker: when open, fail fast in the client; half-open lets a trickle through
  const pass = s.breaker ? (s.br.state === "open" ? 0.02 : s.br.state === "half" ? 0.25 : 1) : 1;
  let attempts = 0, fails = 0;
  const groups: { n: number; a: number }[] = [];
  for (const x of sends) {
    const go = x.n * pass; s.now.fastFail += x.n - go; s.now.finalFail += x.n - go;
    s.now.offered += go; attempts += go; if (x.a > 1) s.now.retries += go;
    if (go > 0) groups.push({ n: go, a: x.a });
  }
  const lam = s.now.offered;
  if (cap === 0) s.stats.toDead += lam;

  // ── the service: work left over from earlier seconds is ahead of anything new (FIFO) ──
  // Every carried-over request has already outlived the 300 ms timeout. With deadline checks the server skips
  // it almost for free; without, it spends full effort on an answer nobody will read.
  const Q0 = s.q.reduce((k, b) => k + b.n, 0);
  const oldCost = s.deadline ? Q0 * 0.02 : Q0;
  const oldDone = Math.min(oldCost, cap);
  if (!s.deadline) s.now.wasted += oldDone;
  const oldLeft = s.deadline ? 0 : Q0 - oldDone;          // with deadlines, expired work is gone after one pass
  const room = cap - oldDone;                              // capacity left for this second's arrivals
  // admission: a bounded queue only takes what it can start within ~250 ms; the rest get a fast 503
  let accept = lam;
  if (s.queue === "bounded") accept = Math.max(0, Math.min(lam, room));   // a 250 ms queue drains within the second
  const rejFrac = lam ? (lam - accept) / lam : 0;
  s.now.rejected = lam - accept;
  // arrivals are spread over the second; request at time τ waits w(τ) = (backlog + (λ − room)·τ) / cap
  const B = oldLeft + (s.deadline ? 0 : Math.max(0, oldCost - oldDone));
  const c = Math.max(1, cap);
  let okFrac = 0, wLo = 0, wHi = 0;
  if (cap > 0 && accept > 0) {
    if (accept <= room) { const tau = Math.min(1, Math.max(0, (B - T * c) / Math.max(1e-9, room - accept))); okFrac = B <= T * c ? 1 : 1 - tau; wLo = Math.max(0, B + (accept - room)) / c; wHi = Math.min(T, B / c); }
    else { const tau = Math.min(1, Math.max(0, (T * c - B) / (accept - room))); okFrac = B > T * c ? 0 : tau; wLo = B / c; wHi = Math.min(T, (B + (accept - room) * tau) / c); }
  }
  const processedNew = Math.max(0, Math.min(accept, room));
  const ok = Math.min(accept * okFrac, processedNew);
  const lateProcessed = processedNew - ok;
  if (s.deadline) { /* dropped at dequeue: almost free */ } else s.now.wasted += lateProcessed;
  const carry = accept - processedNew;                     // still queued; their clients will give up
  s.now.good = ok;
  for (let i = 0; i < 8 && ok > 0; i++) s.lat.push(Math.round((wLo + ((wHi - wLo) * (i + 0.5)) / 8) * 1000 + 50));
  // failures per attempt group: rejected fast, or timed out waiting
  for (const g of groups) {
    const rej = g.n * rejFrac;
    const timedOut = g.n * (1 - rejFrac) * (1 - (accept ? ok / accept : 0));
    if (rej > 0) { fails += rej; schedule(s, rej, g.a); }
    if (timedOut > 0) { fails += timedOut; schedule(s, timedOut, g.a); }
  }
  s.q = [];
  if (oldLeft > 0.5) s.q.push({ e: t - 1, n: oldLeft, live: 0, a: 1 });
  if (carry > 0.5) s.q.push({ e: t, n: carry, live: 0, a: 1 });        // its clients have given up
  while (s.lat.length > 300) s.lat.shift();
  s.stats.finalFail += s.now.finalFail; s.stats.wasted += s.now.wasted;

  // breaker state
  s.br.win.push({ att: attempts, fail: fails }); if (s.br.win.length > 3) s.br.win.shift();
  const w = s.br.win.reduce((k, x) => ({ att: k.att + x.att, fail: k.fail + x.fail }), { att: 0, fail: 0 });
  const errRate = w.att ? w.fail / w.att : 0;
  if (s.breaker) {
    if (s.br.state === "closed" && errRate > 0.5 && w.att > 100) { s.br.state = "open"; s.br.until = t + 5; emit(s, `Circuit breaker OPEN: ${Math.round(errRate * 100)}% of calls failing. Clients fail fast for 5 s instead of piling on.`, "warn"); }
    else if (s.br.state === "open" && t >= s.br.until) { s.br.state = "half"; s.br.win = []; emit(s, "Breaker half-open: letting 25% of calls through to test the service.", "info"); }
    else if (s.br.state === "half" && s.br.win.length >= 2) { if (errRate < 0.2) { s.br.state = "closed"; emit(s, "Breaker closed: the service is answering again.", "ok"); } else { s.br.state = "open"; s.br.until = t + 5; } }
  }

  s.roll.push({ ok: s.now.good, fail: s.now.finalFail + fails * 0 }); if (s.roll.length > 5) s.roll.shift();
  s.hist.push({ off: s.now.offered, good: s.now.good, cap }); if (s.hist.length > 40) s.hist.shift();

  const queued = s.q.reduce((k, b) => k + b.n, 0);
  if (s.now.offered > cap * 1.2 && t % 3 === 0) emit(s, `Offered ${Math.round(s.now.offered).toLocaleString()} req/s (${Math.round(s.now.retries).toLocaleString()} are retries) vs capacity ${Math.round(cap).toLocaleString()}/s. Goodput ${Math.round(s.now.good).toLocaleString()}/s.`, "bad");
  if (!s.deadline && s.now.wasted > 50 && t % 4 === 0) emit(s, `${Math.round(s.now.wasted).toLocaleString()} requests/s are processed after their client already gave up: pure wasted work.`, "bad");
  if (s.queue === "unbounded" && queued > cap && t % 4 === 1) emit(s, `Queue holds ${Math.round(queued).toLocaleString()} requests (${(queued / cap).toFixed(1)} s of work); everything behind the first ${Math.round(cap * T)} will time out.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });
const blip = (s: St, from: number, to: number, f: number, what: string) => { s.capFrom = from; s.capTo = to; s.capF = f; at(s, from, (x) => emit(x, what, "warn")); at(s, to, (x) => emit(x, "The service is back to full capacity.", "info")); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Healthy: 70% load",
    watch: "700 new requests/s against 1,000/s of capacity. Each takes 50 ms; clients give up after 300 ms. At t8 the service loses 60% of its capacity for 3 seconds (a bad deploy rolls back). With exponential backoff, full jitter and a retry budget, plus a bounded queue that sheds what it can't serve in time, a few requests fail during the blip and everything is back to normal within a second or two.",
    lesson: "Timeouts, jittered backoff, a retry budget and a bounded queue keep a short blip short.",
    setup: (s) => blip(s, 8, 11, 0.4, "Capacity drops to 40% for 3 s."),
  },
  {
    id: "storm", tag: "failure", title: "Retry storm (metastable failure)",
    watch: "Same 3-second blip, but clients retry immediately up to 3 times, the queue is unbounded, and the server works on requests whose clients have already given up. Timeouts cause retries, retries make the queue longer, the queue makes everything time out. The blip ends at t11 and the system stays down: goodput near zero while the server is 100% busy. At t20 retries get jittered backoff and a budget; at t26 the queue is bounded and expired requests are dropped. Only then does it recover.",
    lesson: "A system can stay broken after the trigger is gone. Limit retries and drop work nobody is waiting for.",
    setup: (s) => { s.policy = "immediate"; s.budget = false; s.queue = "unbounded"; s.deadline = false; blip(s, 8, 11, 0.4, "Capacity drops to 40% for 3 s."); fix(s, 20, (x) => { x.policy = "backoff"; x.jitter = true; x.budget = true; emit(x, "Clients: exponential backoff with full jitter, retry budget 10%.", "ok"); }); fix(s, 26, (x) => { x.queue = "bounded"; x.deadline = true; emit(x, "Server: bounded queue with load shedding; requests past their deadline are dropped unprocessed.", "ok"); }); },
  },
  {
    id: "sync", tag: "gotcha", title: "Backoff without jitter",
    watch: "Clients back off exponentially (1, 2, 4, 8 s), all by exactly the same amounts. A 5-second outage at t6 makes every client fail at the same moments, so their retries stay in lock-step: after the service returns at t11, bursts of synchronised retries land on top of normal traffic, overload it again, and about 480 requests fail for good. Turn Jitter on and press Reset: each client waits a random part of its backoff, the retries spread into a smooth hump, and fewer than half as many fail.",
    lesson: "Backoff without jitter just moves the stampede; randomise the delay.",
    setup: (s) => { s.jitter = false; s.budget = false; s.base = 600; blip(s, 6, 11, 0, "Service is down for 5 s."); },
  },
  {
    id: "layers", tag: "failure", title: "Retries at every layer",
    watch: "Requests go through 3 layers (edge → API → service), and each layer retries failed calls. One failure at the bottom becomes 3 retries in the middle, each of which is retried again above. A short slowdown at t6 multiplies traffic many times over (look at the amplification metric) and the service can't get out of it. At t15 only the edge retries, with a budget; the inner layers fail fast.",
    lesson: "Retry at one layer (usually the outermost) and budget it; inner layers should fail fast.",
    setup: (s) => { s.layers = "every"; s.budget = false; s.policy = "immediate"; s.deadline = false; s.queue = "unbounded"; blip(s, 6, 9, 0.5, "Capacity drops to 50% for 3 s."); fix(s, 15, (x) => { x.layers = "edge"; x.budget = true; x.policy = "backoff"; x.deadline = true; x.queue = "bounded"; emit(x, "Only the edge retries (budgeted, jittered); inner calls fail fast; the service sheds and drops expired work.", "ok"); }); },
  },
  {
    id: "queue", tag: "scale", title: "Queue it or shed it?",
    watch: "No retries at all here. At t5 traffic jumps to 1,300 new requests/s for 15 seconds: 30% more than the service can do. With an unbounded queue, the queue grows every second, and soon every request waits longer than the 300 ms timeout: goodput falls to nearly zero even though the server is fully busy. Switch to 'bounded queue' and press Reset: 1,000/s are served quickly and 300/s get an immediate 503 they can retry later.",
    lesson: "Under sustained overload, reject early (backpressure, load shedding) instead of queueing work that will time out.",
    setup: (s) => { s.policy = "none"; s.queue = "unbounded"; s.deadline = false; at(s, 5, (x) => { x.base = 1300; emit(x, "Traffic spike: 1,300 new requests/s.", "warn"); }); at(s, 20, (x) => { x.base = 700; emit(x, "Traffic back to 700/s.", "info"); }); },
  },
  {
    id: "breaker", tag: "failure", title: "Circuit breaker",
    watch: "The service is completely down from t5 to t20. Clients keep calling it: with retries, it receives about 1,000 calls per second for 15 seconds, all of them failing after a timeout (calls to a dead service climbs). Turn the Circuit breaker on and press Reset: after a few seconds of failures the breaker opens and clients fail fast, sending only a trickle of probes; when the service returns it half-opens, then closes.",
    lesson: "A circuit breaker stops a client hammering a dependency that is clearly down, and gives it room to recover.",
    setup: (s) => { blip(s, 5, 20, 0, "Service is down (a dependency it needs has failed)."); },
  },
];

export function RetriesPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${n.base} new requests/s, capacity ${CAP}/s, client timeout ${T * 1000} ms.`, "ok");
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
    Object.assign(n, { policy: o.policy, jitter: o.jitter, budget: o.budget, queue: o.queue, deadline: o.deadline, breaker: o.breaker, layers: o.layers });
    hello(n); ref.current = n; force();
  };

  const lat = [...s.lat].sort((a, b) => a - b);
  const p99 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.99))] : 0;
  const r = s.roll.reduce((k, x) => ({ ok: k.ok + x.ok, fail: k.fail + x.fail }), { ok: 0, fail: 0 });
  const succ = r.ok + r.fail ? (r.ok / (r.ok + r.fail)) * 100 : 100;
  const queued = s.q.reduce((k, b) => k + b.n, 0);
  const amp = s.base ? s.now.offered / s.base : 1;
  const cap = s.hist.length ? s.hist[s.hist.length - 1].cap : CAP;
  const metrics: Metric[] = [
    { label: "offered req/s", value: Math.round(s.now.offered).toLocaleString(), tone: s.now.offered > cap ? "bad" : "ok" },
    { label: "goodput req/s", value: Math.round(s.now.good).toLocaleString(), tone: s.now.good < s.base * 0.8 ? "bad" : "ok" },
    { label: "success (5 s)", value: `${succ.toFixed(1)}%`, tone: succ < 99 ? "bad" : "ok" },
    { label: "p99 (successful)", value: `${p99} ms`, tone: p99 > 250 ? "bad" : "ok" },
    { label: "queue depth", value: Math.round(queued).toLocaleString(), tone: queued > CAP * T ? "bad" : "ok" },
    { label: "amplification", value: `${amp.toFixed(1)}×`, tone: amp > 1.5 ? "bad" : "ok" },
    { label: "failed for good", value: Math.round(s.stats.finalFail).toLocaleString(), tone: s.stats.finalFail ? "bad" : "ok" },
    { label: "wasted work", value: Math.round(s.stats.wasted).toLocaleString(), tone: s.stats.wasted ? "bad" : "ok" },
    { label: "calls to a dead service", value: Math.round(s.stats.toDead).toLocaleString(), tone: s.stats.toDead > 2000 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Client">
        <Seg value={s.policy} options={[["backoff", "exponential backoff"], ["immediate", "retry immediately"], ["none", "no retries"]]} onChange={(v) => act((x) => { x.policy = v; })} />
        <Toggle on={s.jitter} label="Jitter" onChange={(v) => act((x) => { x.jitter = v; })} />
        <Toggle on={s.budget} label="Retry budget (≤ 10% of requests)" onChange={(v) => act((x) => { x.budget = v; })} />
        <Toggle on={s.breaker} label="Circuit breaker" onChange={(v) => act((x) => { x.breaker = v; x.br = { state: "closed", until: 0, win: [] }; })} />
        <Seg value={s.layers} options={[["edge", "retry at the edge only"], ["every", "retry at every layer"]]} onChange={(v) => act((x) => { x.layers = v; })} />
      </G>
      <G title="Server">
        <Seg value={s.queue} options={[["bounded", "bounded queue + shed"], ["unbounded", "unbounded queue"]]} onChange={(v) => act((x) => { x.queue = v; })} />
        <Toggle on={s.deadline} label="Drop requests past their deadline" onChange={(v) => act((x) => { x.deadline = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.capFrom = x.tick + 1; x.capTo = x.tick + 4; x.capF = 0.4; emit(x, "Capacity drops to 40% for 3 s.", "warn"); })}>3 s slowdown</button>
          <button className="btn" onClick={() => act((x) => { x.capFrom = x.tick + 1; x.capTo = x.tick + 11; x.capF = 0; emit(x, "Service down for 10 s.", "warn"); })}>10 s outage</button>
          <button className="btn" onClick={() => act((x) => { x.base = x.base > 1000 ? 700 : 1300; })}>{s.base > 1000 ? "End traffic spike" : "Traffic spike (1,300/s)"}</button>
        </div>
      </G>
    </>
  );

  const H = 90, W = 400;
  const maxY = Math.max(CAP * 1.6, ...s.hist.map((h) => h.off));
  const pts = (k: "off" | "good" | "cap") => s.hist.map((h, i) => `${(i / 39) * W},${H - (h[k] / maxY) * H}`).join(" ");
  return (
    <Shell name="retries" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>clients</em><b>{s.base} new/s + {Math.round(s.now.retries)} retries/s</b></span>
        {s.breaker && <span className={s.br.state === "open" ? "is-bad" : ""}><em>breaker</em><b>{s.br.state}</b></span>}
        <span className={queued > CAP * T ? "is-bad" : ""}><em>queue</em><b>{Math.round(queued).toLocaleString()} {s.queue === "bounded" ? `(max ${QMAX + CAP * T})` : "(no limit)"}</b></span>
        <span className={cap < CAP ? "is-bad" : ""}><em>service</em><b>{Math.round(cap)}/s capacity</b></span>
        <span><em>rejected fast</em><b>{Math.round(s.now.rejected)}/s</b></span>
      </div>
      <div className="sim-label">Last 40 s: offered load <span style={{ color: "var(--bad, #dc2626)" }}>━</span> goodput <span style={{ color: "var(--ok, #16a34a)" }}>━</span> capacity <span style={{ color: "var(--muted, #888)" }}>┅</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 110, background: "var(--panel, transparent)", borderRadius: 8 }} preserveAspectRatio="none">
        <polyline points={pts("cap")} fill="none" stroke="var(--muted, #888)" strokeDasharray="4 3" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <polyline points={pts("off")} fill="none" stroke="var(--bad, #dc2626)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <polyline points={pts("good")} fill="none" stroke="var(--ok, #16a34a)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </Shell>
  );
}

export const __retries = { init, step, SCN };
