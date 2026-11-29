"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

interface GState {
  tick: number; log: LogLine[];
  traffic: { good: number; abusive: number; badAuth: number; cacheable: number };
  cfg: { auth: boolean; rateLimit: number; cache: boolean; retries: number; budget: boolean; breaker: boolean; canary: number; autoRollback: boolean; instances: number; instancesUp: number };
  svc: { capacity: number; errPct: number; slow: boolean; v2err: number };
  breaker: { state: "closed" | "open" | "half"; until: number; window: { ok: number; err: number }[] };
  tickStats: { ok: number; s401: number; s429: number; s5xx: number; fast: number; upstream: number; cache: number; v2err: number; v2: number; latency: number };
  totals: { ok: number; s401: number; s429: number; s5xx: number; fast: number; cache: number; goodRejected: number };
  hist: { up: number; err: number }[];
  script: { at: number; run: (s: GState) => void }[];
}
const emit = (s: GState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };

function init(): GState {
  return {
    tick: 0, log: [{ t: 0, text: "Clients → API gateway (auth, rate limit, cache, retries, circuit breaker, canary routing) → orders service.", kind: "ok" }],
    traffic: { good: 60, abusive: 0, badAuth: 0, cacheable: 50 },
    cfg: { auth: true, rateLimit: 20, cache: false, retries: 0, budget: false, breaker: false, canary: 0, autoRollback: true, instances: 3, instancesUp: 3 },
    svc: { capacity: 100, errPct: 1, slow: false, v2err: 0 },
    breaker: { state: "closed", until: 0, window: [] },
    tickStats: { ok: 0, s401: 0, s429: 0, s5xx: 0, fast: 0, upstream: 0, cache: 0, v2err: 0, v2: 0, latency: 0 },
    totals: { ok: 0, s401: 0, s429: 0, s5xx: 0, fast: 0, cache: 0, goodRejected: 0 }, hist: [], script: [],
  };
}

function step(s: GState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = { ok: 0, s401: 0, s429: 0, s5xx: 0, fast: 0, upstream: 0, cache: 0, v2err: 0, v2: 0, latency: 20 };
  const reqs: { client: "good" | "abuser"; badAuth: boolean }[] = [];
  for (let i = 0; i < s.traffic.good; i++) reqs.push({ client: "good", badAuth: Math.random() * 100 < s.traffic.badAuth });
  for (let i = 0; i < s.traffic.abusive; i++) reqs.push({ client: "abuser", badAuth: false });
  // gateway instances: with too few healthy instances requests are dropped at the load balancer
  const gwCap = s.cfg.instancesUp * 80;
  const perClient: Record<string, number> = {};
  // first pass: admission
  const admitted: typeof reqs = [];
  reqs.forEach((r, i) => {
    if (i >= gwCap) { t.s5xx++; if (r.client === "good") s.totals.goodRejected++; return; }
    if (s.cfg.auth && r.badAuth) { t.s401++; return; }
    perClient[r.client] = (perClient[r.client] ?? 0) + 1;
    const limit = r.client === "good" ? Infinity : s.cfg.rateLimit; // limits are per API key; good traffic is many keys
    if (s.cfg.rateLimit && perClient[r.client] > limit) { t.s429++; return; }
    admitted.push(r);
  });
  // upstream load includes retries
  let load = 0;
  const calls: { r: (typeof reqs)[0]; tries: number }[] = [];
  admitted.forEach((r) => {
    if (s.cfg.cache && Math.random() * 100 < s.traffic.cacheable * 0.9) { t.cache++; t.ok++; return; }
    if (s.cfg.breaker && s.breaker.state === "open") { t.fast++; return; }
    calls.push({ r, tries: 0 });
  });
  const retryBudget = s.cfg.budget ? Math.ceil(calls.length * 0.1) : Infinity;
  let retriesUsed = 0;
  const cap = s.svc.slow ? s.svc.capacity * 0.4 : s.svc.capacity;
  const results: boolean[] = [];
  for (const c of calls) {
    let ok = false;
    while (true) {
      load++;
      const overloaded = load > cap;
      const v2 = Math.random() * 100 < s.cfg.canary;
      if (v2) t.v2++;
      const errP = overloaded ? 85 : v2 ? s.svc.v2err : s.svc.errPct;
      ok = Math.random() * 100 >= errP;
      if (v2 && !ok) t.v2err++;
      if (ok || c.tries >= s.cfg.retries || retriesUsed >= retryBudget) break;
      c.tries++; retriesUsed++;
    }
    results.push(ok);
    if (ok) t.ok++; else t.s5xx++;
  }
  t.upstream = load;
  t.latency = Math.round(20 + (load > cap ? 400 + (load - cap) * 8 : (load / cap) * 60) + (s.svc.slow ? 300 : 0));
  // circuit breaker
  if (s.cfg.breaker) {
    const b = s.breaker;
    if (b.state === "open" && s.tick >= b.until) { b.state = "half"; emit(s, "Circuit HALF-OPEN: letting a probe through", "info"); }
    else if (b.state === "half") {
      const okRate = results.length ? results.filter(Boolean).length / results.length : 1;
      if (okRate > 0.8) { b.state = "closed"; b.window = []; emit(s, "Probe succeeded → circuit CLOSED", "ok"); } else { b.state = "open"; b.until = s.tick + 5; emit(s, "Probe failed → circuit OPEN again", "bad"); }
    } else if (b.state === "closed") {
      b.window.push({ ok: results.filter(Boolean).length, err: results.filter((x) => !x).length }); if (b.window.length > 3) b.window.shift();
      const ok = b.window.reduce((a, x) => a + x.ok, 0), err = b.window.reduce((a, x) => a + x.err, 0);
      if (err + ok > 20 && err / (err + ok) > 0.5) { b.state = "open"; b.until = s.tick + 5; emit(s, `Error rate ${Math.round((err / (err + ok)) * 100)}% → circuit OPEN: failing fast for 5 ticks so the service can recover`, "bad"); }
    }
  }
  // canary analysis
  if (s.cfg.canary && t.v2 > 5 && t.v2err / t.v2 > 0.2) {
    emit(s, `Canary v2 error rate ${Math.round((t.v2err / t.v2) * 100)}%${s.cfg.autoRollback ? " → AUTO-ROLLBACK to v1" : " (no auto-rollback: users keep hitting the bad version)"}`, "bad");
    if (s.cfg.autoRollback) s.cfg.canary = 0;
  }
  if (load > cap * 1.5 && s.tick % 3 === 0) emit(s, `Upstream receives ${load} calls for ${calls.length} requests (${s.cfg.retries} retries each): the service is drowning`, "bad");
  s.tickStats = t;
  (["ok", "s401", "s429", "s5xx", "fast", "cache"] as const).forEach((k) => (s.totals[k] += t[k]));
  s.hist.push({ up: load, err: t.s5xx }); if (s.hist.length > 60) s.hist.shift();
}

const SCN: (Scenario & { setup: (s: GState) => void })[] = [
  { id: "auth", tag: "basics", title: "Authenticate at the edge", watch: "20% of requests carry invalid tokens. The gateway rejects them with 401 before they cost the service anything. Turn auth off to see them reach upstream.", lesson: "Centralize cross-cutting concerns (authN, TLS, request validation) so every service doesn't reimplement them.", setup: (s) => { s.traffic.badAuth = 20; } },
  { id: "ratelimit", tag: "basics", title: "Per-client rate limit vs an abusive client", watch: "One API key sends 120 req/tick. Its excess gets 429 at the gateway while normal users are untouched. At t12 the limit is removed and the abuser overloads the service for everyone.", lesson: "Rate limit per API key / user / IP at the gateway, ideally with Redis-backed counters shared across instances.", setup: (s) => { s.traffic.abusive = 120; s.script.push({ at: 12, run: (x) => { x.cfg.rateLimit = 0; emit(x, "Rate limiting disabled", "warn"); } }); } },
  { id: "retry-storm", tag: "failure", title: "Retries amplify an outage", watch: "The service slows down at t5 (capacity −60%). Gateway retries ×3 multiply upstream calls, so the service never recovers: a retry storm.", lesson: "Retries without limits turn a brownout into a blackout (metastable failure).", setup: (s) => { s.cfg.retries = 3; s.script.push({ at: 5, run: (x) => { x.svc.slow = true; emit(x, "orders-service degraded (slow DB)", "bad"); } }); s.script.push({ at: 25, run: (x) => { x.svc.slow = false; emit(x, "Root cause fixed", "ok"); } }); } },
  { id: "budget", tag: "failure", title: "Retry budget keeps load bounded", watch: "Same slowdown, but retries are capped at 10% of requests. Upstream load stays near capacity and the service recovers when the fix lands at t25.", lesson: "Use retry budgets + exponential backoff with jitter; retry only idempotent requests.", setup: (s) => { s.cfg.retries = 3; s.cfg.budget = true; s.script.push({ at: 5, run: (x) => { x.svc.slow = true; emit(x, "orders-service degraded (slow DB)", "bad"); } }); s.script.push({ at: 25, run: (x) => { x.svc.slow = false; emit(x, "Root cause fixed", "ok"); } }); } },
  { id: "breaker", tag: "failure", title: "Circuit breaker fails fast", watch: "The service starts erroring 70% at t5. The breaker opens, requests fail fast (503 / fallback) instead of piling up, and half-open probes close it once errors stop at t20.", lesson: "Breakers protect both caller and callee; pair them with fallbacks (cached data, degraded responses).", setup: (s) => { s.cfg.breaker = true; s.script.push({ at: 5, run: (x) => { x.svc.errPct = 70; emit(x, "orders-service error rate 70%", "bad"); } }); s.script.push({ at: 20, run: (x) => { x.svc.errPct = 1; emit(x, "orders-service healthy again", "ok"); } }); } },
  { id: "canary", tag: "durability", title: "Canary release with auto-rollback", watch: "v2 gets 10% of traffic at t4 and fails 60% of its requests. Canary analysis spots it and routes everything back to v1.", lesson: "Progressive delivery: small %, automated analysis on SLOs, automatic rollback.", setup: (s) => { s.svc.v2err = 60; s.script.push({ at: 4, run: (x) => { x.cfg.canary = 10; emit(x, "Deploy v2 as a 10% canary", "info"); } }); } },
  { id: "cache", tag: "scale", title: "Response caching offloads the backend", watch: "Traffic doubles to 180 req/tick, beyond service capacity. At t8 gateway caching turns on (50% of GETs are cacheable): upstream load drops below capacity and errors vanish.", lesson: "Cache idempotent GETs at the gateway/CDN with proper Cache-Control; never cache personalized responses without a user-scoped key.", setup: (s) => { s.traffic.good = 180; s.script.push({ at: 8, run: (x) => { x.cfg.cache = true; emit(x, "Gateway response cache enabled", "ok"); } }); } },
  { id: "spof", tag: "durability", title: "The gateway itself must be redundant", watch: "Instances fail one by one (t4, t8). With 3 behind a load balancer the first loss is absorbed; when only one is left it saturates and drops traffic.", lesson: "Run the gateway as a stateless, horizontally scaled fleet across zones; it's on every request's critical path.", setup: (s) => { s.traffic.good = 150; s.svc.capacity = 200; s.script.push({ at: 4, run: (x) => { x.cfg.instancesUp = 2; emit(x, "Gateway instance 3 died", "bad"); } }); s.script.push({ at: 8, run: (x) => { x.cfg.instancesUp = 1; emit(x, "Gateway instance 2 died", "bad"); } }); s.script.push({ at: 16, run: (x) => { x.cfg.instancesUp = 3; emit(x, "Autoscaler replaced gateway instances", "ok"); } }); } },
];

export function GatewayPlayground() {
  const ref = useRef<GState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: GState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const t = s.tickStats;
  const cap = s.svc.slow ? s.svc.capacity * 0.4 : s.svc.capacity;
  const metrics: Metric[] = [
    { label: "2xx / tick", value: t.ok, tone: "ok" },
    { label: "401", value: t.s401 },
    { label: "429", value: t.s429, tone: t.s429 ? "accent" : undefined },
    { label: "5xx", value: t.s5xx, tone: t.s5xx > 5 ? "bad" : undefined },
    { label: "fast-fail (breaker)", value: t.fast },
    { label: "cache hits", value: t.cache },
    { label: "upstream calls / capacity", value: `${t.upstream} / ${Math.round(cap)}`, tone: t.upstream > cap ? "bad" : undefined },
    { label: "p99 latency (est.)", value: `${t.latency} ms`, tone: t.latency > 300 ? "bad" : undefined },
    { label: "breaker", value: s.cfg.breaker ? s.breaker.state.toUpperCase() : "off", tone: s.breaker.state === "open" ? "bad" : undefined },
  ];
  const maxH = Math.max(cap * 1.2, ...s.hist.map((h) => h.up));
  const controls = (
    <>
      <G title="Traffic">
        <label className="pg-slider">normal users <input type="range" min={0} max={300} value={s.traffic.good} onChange={(e) => act((x) => { x.traffic.good = +e.target.value; })} /> <b>{s.traffic.good}/t</b></label>
        <label className="pg-slider">abusive key <input type="range" min={0} max={300} value={s.traffic.abusive} onChange={(e) => act((x) => { x.traffic.abusive = +e.target.value; })} /> <b>{s.traffic.abusive}/t</b></label>
        <label className="pg-slider">invalid tokens <input type="range" min={0} max={60} value={s.traffic.badAuth} onChange={(e) => act((x) => { x.traffic.badAuth = +e.target.value; })} /> <b>{s.traffic.badAuth}%</b></label>
      </G>
      <G title="Gateway policies">
        <Toggle on={s.cfg.auth} label="Validate JWT at the edge" onChange={(v) => act((x) => { x.cfg.auth = v; })} />
        <label className="pg-slider">rate limit / key <input type="range" min={0} max={100} value={s.cfg.rateLimit} onChange={(e) => act((x) => { x.cfg.rateLimit = +e.target.value; })} /> <b>{s.cfg.rateLimit || "off"}</b></label>
        <Toggle on={s.cfg.cache} label="Response cache" onChange={(v) => act((x) => { x.cfg.cache = v; })} />
        <label className="pg-slider">retries <input type="range" min={0} max={5} value={s.cfg.retries} onChange={(e) => act((x) => { x.cfg.retries = +e.target.value; })} /> <b>{s.cfg.retries}</b></label>
        <Toggle on={s.cfg.budget} label="Retry budget (≤10%)" onChange={(v) => act((x) => { x.cfg.budget = v; })} />
        <Toggle on={s.cfg.breaker} label="Circuit breaker" onChange={(v) => act((x) => { x.cfg.breaker = v; })} />
        <label className="pg-slider">canary v2 <input type="range" min={0} max={100} step={5} value={s.cfg.canary} onChange={(e) => act((x) => { x.cfg.canary = +e.target.value; })} /> <b>{s.cfg.canary}%</b></label>
        <Toggle on={s.cfg.autoRollback} label="Auto-rollback on canary errors" onChange={(v) => act((x) => { x.cfg.autoRollback = v; })} />
        <label className="pg-slider">gateway instances up <input type="range" min={0} max={3} value={s.cfg.instancesUp} onChange={(e) => act((x) => { x.cfg.instancesUp = +e.target.value; })} /> <b>{s.cfg.instancesUp}/3</b></label>
      </G>
      <G title="Upstream service">
        <label className="pg-slider">capacity <input type="range" min={20} max={300} value={s.svc.capacity} onChange={(e) => act((x) => { x.svc.capacity = +e.target.value; })} /> <b>{s.svc.capacity}</b></label>
        <label className="pg-slider">error rate <input type="range" min={0} max={100} value={s.svc.errPct} onChange={(e) => act((x) => { x.svc.errPct = +e.target.value; })} /> <b>{s.svc.errPct}%</b></label>
        <label className="pg-slider">v2 error rate <input type="range" min={0} max={100} value={s.svc.v2err} onChange={(e) => act((x) => { x.svc.v2err = +e.target.value; })} /> <b>{s.svc.v2err}%</b></label>
        <Toggle on={s.svc.slow} label="Degraded (slow dependency)" onChange={(v) => act((x) => { x.svc.slow = v; })} />
      </G>
    </>
  );
  const stages = [
    { name: "Load balancer", v: `${s.cfg.instancesUp}/3 gateways` },
    { name: "Auth", v: s.cfg.auth ? `${t.s401} × 401` : "off" },
    { name: "Rate limit", v: s.cfg.rateLimit ? `${t.s429} × 429` : "off" },
    { name: "Cache", v: s.cfg.cache ? `${t.cache} hits` : "off" },
    { name: "Breaker", v: s.cfg.breaker ? s.breaker.state : "off" },
    { name: "Router", v: s.cfg.canary ? `v1 ${100 - s.cfg.canary}% · v2 ${s.cfg.canary}%` : "v1 100%" },
    { name: "orders-svc", v: `${t.upstream}/${Math.round(cap)} calls` },
  ];
  return (
    <Shell name="api-gateway" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="gw-pipeline">
        {stages.map((st, i) => (
          <div key={st.name} className={`gw-stage ${(i === 6 && t.upstream > cap) || (i === 4 && s.breaker.state === "open") ? "is-hot" : ""}`}>
            <b>{st.name}</b><span className="small">{st.v}</span>
          </div>
        ))}
      </div>
      <div className="rd-db">
        <div className="rd-db-head"><b>Upstream calls per tick</b><span className="small muted">dashed line = service capacity</span></div>
        <div className="rd-chart" style={{ position: "relative" }}>
          {s.hist.map((h, i) => <span key={i} style={{ height: `${(h.up / maxH) * 100}%`, background: h.up > cap ? "var(--accent)" : "var(--ok)" }} />)}
          <div style={{ position: "absolute", left: 0, right: 0, bottom: `${(cap / maxH) * 100}%`, borderTop: "2px dashed var(--text)" }} />
        </div>
      </div>
    </Shell>
  );
}
