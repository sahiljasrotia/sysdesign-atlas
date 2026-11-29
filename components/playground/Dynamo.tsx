"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

type Mode = "provisioned" | "ondemand";
type KeyMode = "uniform" | "hot" | "date";
interface Part { id: number; used: number; items: number; throttled: number }
interface DState {
  tick: number; log: LogLine[]; parts: Part[]; gsi: Part[];
  cfg: { mode: Mode; wcu: number; autoscale: boolean; scaleDelay: number; adaptive: boolean; shardSuffix: number; gsiOn: boolean; gsiLowCard: boolean; strong: boolean; conditional: boolean; splitAt: number; partMax: number };
  traffic: { writes: number; keyMode: KeyMode; reads: number };
  pendingScale: { at: number; to: number } | null; peak: number;
  retry: number; gsiQueue: { key: string; at: number }[]; gsiItems: Set<string>; base: Set<string>;
  counter: { value: number; version: number; expected: number };
  scan: number;
  hist: number[];
  stats: { ok: number; throttled: number; gsiStale: number; gsiBackpressure: number; lost: number; conflicts: number; staleReads: number; strongReads: number; splits: number; scanThrottled: number };
  script: { at: number; run: (s: DState) => void }[];
}

const hh = (s: string) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x >>> 0; };
const emit = (s: DState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 300) s.log.shift(); };
const mkParts = (n: number) => Array.from({ length: n }, (_, id) => ({ id, used: 0, items: 0, throttled: 0 }));

function init(): DState {
  return {
    tick: 0, log: [{ t: 0, text: "Table 'orders' with 6 partitions. Each partition can do at most 100 WCU per tick, whatever the table's capacity.", kind: "ok" }],
    parts: mkParts(6), gsi: mkParts(2),
    cfg: { mode: "provisioned", wcu: 300, autoscale: true, scaleDelay: 8, adaptive: true, shardSuffix: 0, gsiOn: false, gsiLowCard: false, strong: false, conditional: true, splitAt: 5000, partMax: 100 },
    traffic: { writes: 120, keyMode: "uniform", reads: 0 },
    pendingScale: null, peak: 120, retry: 0, gsiQueue: [], gsiItems: new Set(), base: new Set(),
    counter: { value: 0, version: 0, expected: 0 }, scan: 0, hist: [],
    stats: { ok: 0, throttled: 0, gsiStale: 0, gsiBackpressure: 0, lost: 0, conflicts: 0, staleReads: 0, strongReads: 0, splits: 0, scanThrottled: 0 },
    script: [],
  };
}

function keyFor(s: DState, i: number) {
  const { keyMode } = s.traffic;
  let k = keyMode === "hot" && Math.random() < 0.7 ? "customer#42" : keyMode === "date" ? `date#2026-11-29` : `order#${s.tick}-${i}-${Math.floor(Math.random() * 1e4)}`;
  if (s.cfg.shardSuffix && (keyMode !== "uniform")) k += `#${Math.floor(Math.random() * s.cfg.shardSuffix)}`;
  return k;
}

function partCap(s: DState) {
  if (s.cfg.mode === "ondemand") return s.cfg.partMax;
  const even = s.cfg.wcu / s.parts.length;
  return Math.min(s.cfg.partMax, even);
}

function step(s: DState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  s.parts.forEach((p) => { p.used = 0; p.throttled = 0; });
  s.gsi.forEach((p) => (p.used = 0));
  // on-demand: capacity follows up to 2x the previous peak instantly
  if (s.cfg.mode === "ondemand") s.cfg.wcu = Math.max(s.cfg.wcu, Math.min(s.peak * 2, s.parts.length * s.cfg.partMax));
  if (s.pendingScale && s.pendingScale.at <= s.tick) { s.cfg.wcu = s.pendingScale.to; emit(s, `Auto scaling raised provisioned WCU to ${s.cfg.wcu}`, "ok"); s.pendingScale = null; }
  const evenCap = partCap(s);
  const tableBudget = s.cfg.mode === "ondemand" ? Infinity : s.cfg.wcu;
  let tableUsed = 0;
  // A scan reads every partition and burns capacity (reads and writes share the partition here for simplicity)
  if (s.scan > 0) { s.parts.forEach((p) => (p.used += Math.min(s.cfg.partMax * 0.8, 80))); s.scan--; if (s.scan === 0) emit(s, "Full-table Scan finished", "info"); }
  const n = s.traffic.writes + s.retry;
  s.retry = 0;
  let throttledNow = 0;
  for (let i = 0; i < n; i++) {
    const key = keyFor(s, i);
    const p = s.parts[hh(key) % s.parts.length];
    // per-partition limit; adaptive capacity lets a hot partition borrow unused table capacity up to the hard partition max
    const limit = s.cfg.adaptive ? s.cfg.partMax : evenCap;
    let gsiBlocked = false;
    if (s.cfg.gsiOn) {
      const gk = s.cfg.gsiLowCard ? "status#PENDING" : key;
      const gp = s.gsi[hh(gk) % s.gsi.length];
      if (gp.used >= 60) { gsiBlocked = true; } else gp.used++;
    }
    if (p.used >= limit || tableUsed >= tableBudget || gsiBlocked) {
      p.throttled++; throttledNow++; s.stats.throttled++; s.retry++;
      if (gsiBlocked) s.stats.gsiBackpressure++;
      continue;
    }
    p.used++; tableUsed++; p.items++; s.stats.ok++;
    s.base.add(key);
    if (s.cfg.gsiOn) s.gsiQueue.push({ key, at: s.tick + 3 });
  }
  if (s.scan > 0) s.parts.forEach((p) => { if (p.used >= s.cfg.partMax) s.stats.scanThrottled++; });
  s.retry = Math.min(s.retry, 2000);
  if (throttledNow && s.tick % 4 === 0) {
    const hot = [...s.parts].sort((a, b) => b.throttled - a.throttled)[0];
    emit(s, `ProvisionedThroughputExceeded on ${throttledNow} writes (P${hot.id} hottest: ${hot.used} used, ${hot.throttled} throttled; table used ${tableUsed}/${tableBudget === Infinity ? "∞" : tableBudget})`, "bad");
  }
  s.peak = Math.max(s.peak * 0.95, tableUsed);
  // provisioned auto scaling reacts slowly
  if (s.cfg.mode === "provisioned" && s.cfg.autoscale && !s.pendingScale && tableUsed >= s.cfg.wcu * 0.9 && throttledNow) {
    const to = Math.min(s.parts.length * s.cfg.partMax * 2, Math.round(s.cfg.wcu * 1.8));
    s.pendingScale = { at: s.tick + s.cfg.scaleDelay, to };
    emit(s, `CloudWatch alarm: consumption > 70% target. Auto scaling will raise capacity in ~${s.cfg.scaleDelay} ticks`, "warn");
  }
  // partition split when a partition grows too large
  const big = s.parts.find((p) => p.items > s.cfg.splitAt);
  if (big && s.parts.length < 12) { big.items = Math.floor(big.items / 2); s.parts.push({ id: s.parts.length, used: 0, items: big.items, throttled: 0 }); s.stats.splits++; emit(s, `P${big.id} exceeded its size limit and SPLIT; the table now has ${s.parts.length} partitions`, "ok"); }
  // GSI propagation is asynchronous
  s.gsiQueue = s.gsiQueue.filter((x) => { if (x.at <= s.tick) { s.gsiItems.add(x.key); return false; } return true; });
  // reads: query the GSI for just-written items, and read-modify-write a counter
  for (let i = 0; i < s.traffic.reads; i++) {
    if (s.cfg.gsiOn && s.gsiQueue.length) { const recent = s.gsiQueue[Math.floor(Math.random() * s.gsiQueue.length)]; if (!s.gsiItems.has(recent.key)) s.stats.gsiStale++; }
    if (s.cfg.strong) s.stats.strongReads++; else if (Math.random() < 0.15) s.stats.staleReads++;
  }
  s.hist.push(throttledNow); if (s.hist.length > 60) s.hist.shift();
}

/** Two clients increment the same counter with read-modify-write. */
function raceCounter(s: DState, rounds = 10) {
  for (let r = 0; r < rounds; r++) {
    const a = { ...s.counter }; const b = { ...s.counter };
    s.counter.expected += 2;
    // client A writes first
    s.counter = { ...s.counter, value: a.value + 1, version: a.version + 1 };
    if (s.cfg.conditional) {
      if (b.version !== s.counter.version) { s.stats.conflicts++; const fresh = { ...s.counter }; s.counter = { ...s.counter, value: fresh.value + 1, version: fresh.version + 1 }; }
    } else { s.counter = { ...s.counter, value: b.value + 1, version: b.version + 1 }; s.stats.lost++; }
  }
  emit(s, s.cfg.conditional ? `10 concurrent increment pairs with ConditionExpression version = :v: ${s.stats.conflicts} conflict(s) retried, counter = ${s.counter.value} (expected ${s.counter.expected})` : `10 concurrent increment pairs WITHOUT a condition: counter = ${s.counter.value} but expected ${s.counter.expected}. Lost updates!`, s.cfg.conditional ? "ok" : "bad");
}

const SCN: (Scenario & { setup: (s: DState) => void })[] = [
  { id: "uniform", tag: "basics", title: "High-cardinality key spreads load", watch: "Random order ids hash evenly: all partitions are used about equally and nothing throttles.", lesson: "Pick a partition key with many distinct values and even access.", setup: () => {} },
  { id: "hot", tag: "scale", title: "Hot partition key throttles", watch: "70% of writes go to customer#42. Its partition hits the 100 WCU per-partition ceiling and throttles even though the table has capacity left.", lesson: "Table capacity ≠ partition capacity. A single key can do ~1,000 WCU / 3,000 RCU per second.", setup: (s) => { s.traffic.keyMode = "hot"; s.traffic.writes = 220; s.cfg.wcu = 1000; } },
  { id: "sharding", tag: "scale", title: "Write sharding fixes the hot key", watch: "Same hot customer, but writes append a random suffix #0–9. Load spreads over partitions and throttling disappears (at the cost of scatter-gather reads).", lesson: "Write sharding (key#suffix) spreads hot keys; read all suffixes and merge.", setup: (s) => { s.traffic.keyMode = "hot"; s.traffic.writes = 220; s.cfg.wcu = 1000; s.cfg.shardSuffix = 10; } },
  { id: "date", tag: "gotcha", title: "Date as partition key", watch: "Every write uses today's date as the partition key, so one partition takes 100% of writes.", lesson: "Time-based keys create rolling hot partitions. Put the date in the sort key, or shard the date.", setup: (s) => { s.traffic.keyMode = "date"; s.cfg.wcu = 1000; } },
  { id: "spike", tag: "scale", title: "Traffic spike on provisioned capacity", watch: "Writes jump from 120 to 380 at t5. Provisioned 300 WCU throttles until auto scaling reacts ~8 ticks later.", lesson: "Provisioned + auto scaling lags spikes by minutes. Use on-demand for spiky or unknown traffic.", setup: (s) => { s.script.push({ at: 5, run: (x) => { x.traffic.writes = 380; emit(x, "Flash sale: traffic jumps to 380 writes/tick", "warn"); } }); } },
  { id: "ondemand", tag: "scale", title: "Same spike on on-demand", watch: "On-demand accommodates up to 2× the previous peak instantly, so the spike barely throttles.", lesson: "On-demand costs more per request but removes capacity planning; switch hot tables when traffic is unpredictable.", setup: (s) => { s.cfg.mode = "ondemand"; s.script.push({ at: 5, run: (x) => { x.traffic.writes = 380; emit(x, "Flash sale: traffic jumps to 380 writes/tick", "warn"); } }); } },
  { id: "gsi-lag", tag: "gotcha", title: "GSI reads are eventually consistent", watch: "Items are written and immediately queried via a GSI. Propagation takes ~3 ticks, so 'GSI stale' climbs.", lesson: "GSIs never support strongly consistent reads. Read-your-writes needs the base table (by primary key).", setup: (s) => { s.cfg.gsiOn = true; s.traffic.reads = 20; s.traffic.writes = 60; } },
  { id: "gsi-backpressure", tag: "gotcha", title: "Low-cardinality GSI throttles the base table", watch: "The GSI is keyed on status (almost every item is PENDING), so one GSI partition saturates, and base-table writes throttle because of it.", lesson: "A GSI needs a good key too; an under-provisioned or hot GSI back-pressures writes to the table.", setup: (s) => { s.cfg.gsiOn = true; s.cfg.gsiLowCard = true; s.cfg.wcu = 1000; } },
  { id: "lost-update", tag: "failure", title: "Read-modify-write without a condition", watch: "Two clients increment the same counter concurrently. Without a condition, the counter falls behind the expected value.", lesson: "Use ConditionExpression on a version attribute (optimistic locking), or an atomic UpdateExpression ADD.", setup: (s) => { s.cfg.conditional = false; s.traffic.writes = 20; s.script.push({ at: 3, run: (x) => raceCounter(x) }); } },
  { id: "conditional", tag: "failure", title: "Optimistic locking with a version condition", watch: "Same race with ConditionExpression version = :v. Conflicts are detected and retried; the counter is exactly right.", lesson: "Conditional writes are DynamoDB's compare-and-set: the basis for idempotency and safe concurrency.", setup: (s) => { s.cfg.conditional = true; s.traffic.writes = 20; s.script.push({ at: 3, run: (x) => raceCounter(x) }); } },
  { id: "consistency", tag: "basics", title: "Eventually vs strongly consistent reads", watch: "Eventually consistent reads occasionally return the previous value (~15% here, for illustration). At t15 reads switch to strong: no stale reads, at 2× the read cost.", lesson: "Strong reads cost twice as much RCU and aren't available on GSIs or across regions.", setup: (s) => { s.traffic.reads = 30; s.traffic.writes = 40; s.script.push({ at: 15, run: (x) => { x.cfg.strong = true; emit(x, "ConsistentRead=true", "ok"); } }); } },
  { id: "scan", tag: "gotcha", title: "A full-table Scan steals capacity", watch: "At t6 an analytics job runs Scan. It burns capacity on every partition, so production writes start throttling.", lesson: "Never Scan hot tables. Use Query by key, export to S3 / a warehouse, or a parallel scan with rate limiting.", setup: (s) => { s.traffic.writes = 150; s.cfg.wcu = 400; s.script.push({ at: 6, run: (x) => { x.scan = 12; emit(x, "Analytics job started a full-table Scan", "warn"); } }); } },
  { id: "split", tag: "scale", title: "Partitions split as the table grows", watch: "Partitions split automatically as they fill up (size threshold), adding throughput capacity over time.", lesson: "DynamoDB splits partitions at ~10 GB or sustained throughput; splits never merge back.", setup: (s) => { s.cfg.splitAt = 300; s.cfg.mode = "ondemand"; s.traffic.writes = 200; } },
];

export function DynamoPlayground() {
  const ref = useRef<DState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: DState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const thrNow = s.hist[s.hist.length - 1] ?? 0;
  const metrics: Metric[] = [
    { label: "writes ok", value: s.stats.ok.toLocaleString("en-US"), tone: "ok" },
    { label: "throttled now / total", value: `${thrNow} / ${s.stats.throttled.toLocaleString("en-US")}`, tone: thrNow ? "bad" : undefined },
    { label: "retry backlog", value: s.retry, tone: s.retry ? "accent" : undefined },
    { label: "table WCU", value: s.cfg.mode === "ondemand" ? `on-demand (${Math.round(s.cfg.wcu)})` : s.cfg.wcu },
    { label: "partitions", value: s.parts.length },
    { label: "GSI stale reads", value: s.stats.gsiStale, tone: s.stats.gsiStale ? "accent" : undefined },
    { label: "GSI back-pressure", value: s.stats.gsiBackpressure, tone: s.stats.gsiBackpressure ? "bad" : undefined },
    { label: "lost updates", value: s.stats.lost, tone: s.stats.lost ? "bad" : undefined },
    { label: "conflicts retried", value: s.stats.conflicts },
    { label: "stale reads (EC)", value: s.stats.staleReads, tone: s.stats.staleReads ? "accent" : undefined },
  ];
  const maxT = Math.max(10, ...s.hist);

  const controls = (
    <>
      <G title="Traffic">
        <label className="pg-slider">writes <input type="range" min={0} max={600} step={10} value={s.traffic.writes} onChange={(e) => act((x) => { x.traffic.writes = +e.target.value; })} /> <b>{s.traffic.writes}/t</b></label>
        <div className="pg-row"><span>partition key</span><Seg value={s.traffic.keyMode} options={[["uniform", "order id"], ["hot", "hot customer"], ["date", "date"]]} onChange={(v) => act((x) => { x.traffic.keyMode = v; })} /></div>
        <div className="pg-row"><span>write sharding</span><Seg value={s.cfg.shardSuffix} options={[[0, "off"], [4, "#0-3"], [10, "#0-9"]]} onChange={(v) => act((x) => { x.cfg.shardSuffix = v; })} /></div>
        <label className="pg-slider">reads <input type="range" min={0} max={60} value={s.traffic.reads} onChange={(e) => act((x) => { x.traffic.reads = +e.target.value; })} /> <b>{s.traffic.reads}/t</b></label>
        <Toggle on={s.cfg.strong} label="Strongly consistent reads" onChange={(v) => act((x) => { x.cfg.strong = v; })} />
      </G>
      <G title="Capacity">
        <div className="pg-row"><span>mode</span><Seg value={s.cfg.mode} options={[["provisioned", "provisioned"], ["ondemand", "on-demand"]]} onChange={(v) => act((x) => { x.cfg.mode = v; })} /></div>
        <label className="pg-slider">provisioned WCU <input type="range" min={50} max={1200} step={50} value={s.cfg.wcu} onChange={(e) => act((x) => { x.cfg.wcu = +e.target.value; })} /> <b>{s.cfg.wcu}</b></label>
        <Toggle on={s.cfg.autoscale} label="Auto scaling" onChange={(v) => act((x) => { x.cfg.autoscale = v; })} />
        <label className="pg-slider">scaling delay <input type="range" min={1} max={20} value={s.cfg.scaleDelay} onChange={(e) => act((x) => { x.cfg.scaleDelay = +e.target.value; })} /> <b>{s.cfg.scaleDelay}</b></label>
        <Toggle on={s.cfg.adaptive} label="Adaptive capacity" onChange={(v) => act((x) => { x.cfg.adaptive = v; })} />
      </G>
      <G title="Indexes & operations">
        <Toggle on={s.cfg.gsiOn} label="Global secondary index" onChange={(v) => act((x) => { x.cfg.gsiOn = v; })} />
        <Toggle on={s.cfg.gsiLowCard} label="GSI keyed on low-cardinality status" onChange={(v) => act((x) => { x.cfg.gsiLowCard = v; })} />
        <Toggle on={s.cfg.conditional} label="Conditional writes (version check)" onChange={(v) => act((x) => { x.cfg.conditional = v; })} />
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act((x) => raceCounter(x))}>Race 2 clients on a counter</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.scan = 12; emit(x, "Full-table Scan started", "warn"); })}>Run full Scan</button>
        </div>
      </G>
    </>
  );

  return (
    <Shell name="dynamodb" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="panel-label">Base table partitions (per-partition ceiling {s.cfg.partMax} WCU)</div>
      <div className="dy-parts">
        {s.parts.map((p) => (
          <div key={p.id} className={`dy-part ${p.throttled ? "is-throttled" : ""}`}>
            <div className="dy-bar"><div style={{ height: `${Math.min(100, (p.used / s.cfg.partMax) * 100)}%` }} /></div>
            <b>P{p.id}</b>
            <span className="small">{p.used} WCU</span>
            <span className="small muted">{p.throttled ? `⛔ ${p.throttled} throttled` : `${p.items} items`}</span>
          </div>
        ))}
      </div>
      {s.cfg.gsiOn && (
        <>
          <div className="panel-label">GSI partitions {s.cfg.gsiLowCard ? "(key: status)" : "(key: customerId)"} · propagation lag ~3 ticks · {s.gsiQueue.length} pending</div>
          <div className="dy-parts">
            {s.gsi.map((p) => (
              <div key={p.id} className={`dy-part ${p.used >= 60 ? "is-throttled" : ""}`}>
                <div className="dy-bar"><div style={{ height: `${Math.min(100, (p.used / 60) * 100)}%` }} /></div>
                <b>GSI {p.id}</b><span className="small">{p.used} WCU</span>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="rd-db">
        <div className="rd-db-head"><b>Throttled requests per tick</b><span className="small muted">counter = {s.counter.value} (expected {s.counter.expected})</span></div>
        <div className="rd-chart">{s.hist.map((v, i) => <span key={i} style={{ height: `${(v / maxT) * 100}%`, background: v ? "var(--accent)" : "var(--ok)" }} />)}</div>
      </div>
    </Shell>
  );
}
