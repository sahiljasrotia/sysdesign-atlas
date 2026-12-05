"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* A metrics platform for ~10M active series scraped every 15 s, 1 tick = 10 s. Collectors send samples either
   straight to the ingesters or through Kafka; ingesters keep each series' head in memory (~4 KB per series,
   128 GB in total) and write compressed blocks (raw 16 bytes/sample or Gorilla ~1.4). Dashboards scan raw samples
   or downsampled rollups. Alert rules evaluate a watched metric with or without a `for` duration, and
   Alertmanager pages per alert or grouped with inhibition. Optionally a cross-region watchdog monitors the
   monitoring itself. */

const BASE = 10, MEM_CAP = 128, KB_PER_SERIES = 4, ING_CAP = 1.2, SCRAPE = 15, Q_CAP = 200;
const RAW_DASH = 104, ROLL_DASH = 0.4, BPS_RAW = 16, BPS_GORILLA = 1.37, HOSTS = 500;

interface Page { t: number; text: string; noise?: boolean }
interface St {
  tick: number; log: LogLine[]; seed: number; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  kafka: boolean; limits: boolean; gorilla: boolean; rollups: boolean; grouping: boolean; forDur: boolean; meta: boolean;
  leak: number; replay: number; dash: number; watch: "errors" | "cpu"; incident: { kind: string; start: number; until: number } | null;
  hostsDown: number; regionDown: number | null;
  // dynamic
  lag: number; dropped: number; dropNow: number; qq: number; above: number; firing: boolean; pages: Page[]; pageCount: number; noise: number;
  detectAt: number | null; incStart: number | null; series: number; mem: number; oom: boolean; ingest: number; dashLat: number; rejected: number;
  hist: { v: number | null; page: boolean }[]; seen: Set<string>;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const clock = (tick: number) => `${Math.floor((tick * 10) / 60)}:${String((tick * 10) % 60).padStart(2, "0")}`;

function init(): St {
  return {
    tick: 0, log: [], seed: 3, flags: {}, script: [],
    kafka: true, limits: true, gorilla: true, rollups: true, grouping: true, forDur: true, meta: true,
    leak: 0, replay: 0, dash: 2, watch: "errors", incident: null, hostsDown: 0, regionDown: null,
    lag: 0, dropped: 0, dropNow: 0, qq: 0, above: 0, firing: false, pages: [], pageCount: 0, noise: 0,
    detectAt: null, incStart: null, series: BASE, mem: BASE * KB_PER_SERIES, oom: false, ingest: 0, dashLat: 0, rejected: 0,
    hist: [], seen: new Set(),
  };
}

const page = (s: St, text: string, noise = false) => {
  s.pages.push({ t: s.tick, text, noise }); if (s.pages.length > 6) s.pages.shift(); s.pageCount++; if (noise) s.noise++;
  if (s.incStart != null && s.detectAt == null && !noise) s.detectAt = s.tick;
  emit(s, `PAGE → on-call: ${text}`, noise ? "warn" : "ok");
};

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const monDown = s.regionDown != null;

  /* series and ingester memory */
  if (s.leak > 0) s.leak = Math.min(60, s.leak + 6);
  const offender = s.limits ? Math.min(s.leak, 0.5) : s.leak;
  s.rejected = s.leak - offender;
  s.series = BASE + offender;
  s.mem = s.series * KB_PER_SERIES;
  s.oom = s.mem > MEM_CAP;
  if (s.leak > 0 && !s.limits && !s.kafka && s.series / SCRAPE > ING_CAP) once(s, "over", `${s.series.toFixed(0)}M series = ${(s.series / SCRAPE).toFixed(1)}M samples/s, more than the ingesters can take: writes are rejected.`, "bad");
  if (s.leak > 0 && !s.limits) once(s, "card", "A team adds a user_id label to a request counter. Every user becomes a new series: millions of series appear within minutes.", "bad");
  if (s.oom) once(s, "oom", `Ingester memory ${Math.round(s.mem)} GB > ${MEM_CAP} GB: ingesters are OOM-killed, restart, replay their WAL and die again. Samples from every team are dropped.`, "bad");
  if (s.leak > 0 && s.limits) once(s, "lim", `Per-tenant limit: the team is capped at 500K extra active series; ${Math.round(s.rejected)}M+ new series are rejected and the team gets a "series limit exceeded" error. Everyone else is unaffected.`, "ok");

  /* ingestion */
  const rate = s.series / SCRAPE; // M samples/s
  let arrive = monDown ? 0 : rate;
  if (s.replay > 0 && !monDown) { const burst = Math.min(s.replay, 6); arrive += burst; s.replay -= burst; }
  const cap = s.oom ? ING_CAP * 0.3 : ING_CAP;
  if (s.kafka) { s.lag = Math.max(0, s.lag + (arrive - cap) * 10); s.ingest = Math.min(cap, arrive + s.lag / 10); s.dropNow = s.oom ? (arrive - cap > 0 ? 0 : 0) : 0; }
  else { s.ingest = Math.min(arrive, cap); s.dropNow = Math.max(0, arrive - cap) * 10; s.dropped += s.dropNow; }
  if (s.oom && s.kafka) { /* Kafka keeps the backlog; nothing is lost but data is late */ }
  if (s.oom && !s.kafka) once(s, "drop", "Without a buffer, samples that arrive while ingesters are down are simply lost.", "bad");
  if (!s.kafka && s.dropNow > 0 && !s.oom && s.leak === 0) once(s, "burst", `A collector in another region reconnects after a 30-minute partition and pushes its whole backlog at once: ${(arrive).toFixed(1)}M samples/s against ${ING_CAP}M/s. Writes are rejected and samples dropped.`, "bad");
  if (s.kafka && s.lag > 0) once(s, "lag", `The burst lands in Kafka; ingesters consume at full speed and catch up. Recent data is a little late, nothing is lost.`, "ok");

  /* queries */
  const per = s.rollups ? ROLL_DASH : RAW_DASH;
  const demand = (s.dash / 10) * per * 10; // M samples this tick
  s.qq = Math.max(0, s.qq + demand - Q_CAP * 10);
  s.dashLat = Math.min(60, 0.3 + per / Q_CAP * 4 + s.qq / Q_CAP);
  if (!s.rollups && s.dashLat > 5) once(s, "dash", `An incident: ${s.dash * 6} engineers a minute open the same 30-day dashboard. Each load scans ~${RAW_DASH}M raw samples; the queriers fall behind and panels time out.`, "bad");

  /* the watched metric */
  let v: number | null;
  const inc = s.incident && s.incident.kind !== "net" && s.tick >= s.incident.start && s.tick < s.incident.until ? s.incident : null;
  if (s.watch === "cpu") v = inc ? 96 + rnd(s) * 2 : 88.5 + rnd(s) * 3.2;
  else v = s.regionDown != null ? 100 : inc ? 5 + rnd(s) * 2 : 0.4 + rnd(s) * 0.4;
  const thr = s.watch === "cpu" ? 90 : 2, lo = s.watch === "cpu" ? 88 : 1.5;
  if (monDown) v = null;
  let paged = false;
  if (v != null) {
    if (v > thr) s.above++; else s.above = s.forDur ? (s.firing && v > lo ? s.above : 0) : 0;
    const need = s.forDur ? (s.watch === "cpu" ? 31 : 7) : 1;
    if (!s.firing && s.above >= need) {
      s.firing = true; paged = true;
      page(s, s.watch === "cpu" ? `CPU > 90% on db-7 (${v.toFixed(0)}%)` : s.regionDown != null ? "checkout: 100% errors (region down)" : `checkout error rate ${v.toFixed(1)}% > 2%`, s.watch === "cpu" && !inc);
    }
    const clear = s.forDur ? v < lo : v <= thr;
    if (s.firing && clear) { s.firing = false; s.above = 0; if (s.watch === "errors" || s.forDur) emit(s, "Alert resolved.", "info"); }
  }
  if (s.watch === "cpu" && !s.forDur && s.noise >= 3) once(s, "flap", "CPU hovers around 90%: the alert fires and resolves again and again. On-call is woken for nothing and learns to ignore it.", "bad");

  /* host-down storm */
  if (s.hostsDown > 0 && !monDown) {
    const key = `storm${s.incident?.start}`;
    if (!s.seen.has(key) && s.tick - (s.incident?.start ?? 0) >= (s.forDur ? 2 : 0)) {
      s.seen.add(key);
      if (s.grouping) { page(s, `NetworkPartition eu-1: ${HOSTS} hosts unreachable (1,000 alerts grouped/inhibited)`); emit(s, `Alertmanager groups by cluster and alertname, and inhibits HostDown/ScrapeFailed while NetworkPartition fires: one page with the cause.`, "ok"); }
      else { for (let i = 0; i < 2 * HOSTS + 1; i++) { s.pageCount++; s.noise += i ? 1 : 0; } s.pages.push({ t: s.tick, text: `HostDown web-${17}, HostDown web-${42}, ScrapeFailed… (${2 * HOSTS + 1} pages)` }); if (s.pages.length > 6) s.pages.shift(); if (s.detectAt == null) s.detectAt = s.tick; emit(s, `A switch fails and ${HOSTS} hosts become unreachable. Every HostDown and ScrapeFailed alert pages separately: ${2 * HOSTS + 1} pages in a minute, and the root cause is buried.`, "bad"); }
    }
  }

  /* region outage and meta-monitoring */
  if (s.regionDown != null) {
    if (!s.meta && s.tick - s.regionDown === 12) emit(s, "Customers report the outage on social media. Nobody was paged: the monitoring ran in the same region and went down with it. No data looked like no problems.", "bad");
    if (s.meta && s.detectAt == null && s.tick - s.regionDown >= 6) { page(s, "Watchdog missing from eu-1 / blackbox probes failing from us-east"); emit(s, "The cross-region watchdog stops hearing eu-1's always-firing heartbeat alert and external probes fail: page within a minute.", "ok"); }
  }
  s.hist.push({ v, page: paged }); if (s.hist.length > 60) s.hist.shift();
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });
const incident = (s: St, from: number, len: number, what: string) => at(s, from, (x) => { x.incident = { kind: what, start: from, until: from + len }; x.incStart = from; x.detectAt = null; emit(x, what, "warn"); });
const summary = (x: St) => emit(x, `Before: ${x.pageCount.toLocaleString()} pages (${x.noise.toLocaleString()} noise).`, x.noise ? "bad" : "info");

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A bad deploy is caught",
    watch: "10M active series scraped every 15 s flow through Kafka into ingesters and compressed blocks. At 1:40 a deploy pushes checkout's error rate to 6%. The rule `error_rate > 2% for 1m` fires after a minute and one page goes out. (1 tick = 10 s.)",
    lesson: "Buffered ingestion, compressed storage, rollups for dashboards, and alerts with a duration and grouping.",
    setup: (s) => { incident(s, 10, 20, "Deploy v412 of checkout: error rate jumps."); },
  },
  {
    id: "cardinality", tag: "failure", title: "A user_id label",
    watch: "Kafka is off here, so lost data shows up as dropped samples. At 0:50 a team ships a counter labelled with user_id. Every user becomes a series: tens of millions of new series in minutes. Ingester memory passes 128 GB, ingesters crash-loop, and every team loses data. At 3:20 per-tenant series limits reject the team's new series and the label is dropped at relabelling.",
    lesson: "Cardinality is the number-one risk: enforce per-tenant series limits and never label with unbounded values.",
    setup: (s) => { s.limits = false; s.kafka = false; at(s, 5, (x) => { x.leak = 0.1; }); fix(s, 20, "Per-tenant limit ON (500K extra series); user_id dropped by relabel rules.", (x) => { x.limits = true; }); },
  },
  {
    id: "compress", tag: "basics", title: "Storing raw samples",
    watch: "Each sample is stored as an 8-byte timestamp and an 8-byte float: 16 bytes × 667K samples/s ≈ 920 GB a day. At 1:40 blocks use Gorilla compression: timestamps as delta-of-deltas (mostly one bit, since scrapes are regular) and values XORed with the previous one (mostly a few bits): ~1.4 bytes/sample.",
    lesson: "Time-series compression exploits regular timestamps and slowly changing values: ~12× smaller.",
    setup: (s) => { s.gorilla = false; fix(s, 10, "Gorilla compression ON: delta-of-delta timestamps + XOR values. 15 months of raw samples: ~420 TB → ~36 TB.", (x) => { x.gorilla = true; }); },
  },
  {
    id: "dashboard", tag: "scale", title: "Everyone opens the 30-day dashboard",
    watch: "At 0:30 an incident starts and engineers pile onto the service dashboard, which shows 30 days of p99 latency from raw 15-second samples: ~100M samples per load. Queriers fall behind and panels time out right when they're needed. At 3:20 long ranges read 5-minute and 1-hour rollups, panels use recording rules (pre-aggregated per service), and results are cached by step-aligned time range.",
    lesson: "Downsample old data, pre-aggregate with recording rules, and cache query results.",
    setup: (s) => { s.rollups = false; at(s, 3, (x) => { x.dash = 60; emit(x, "Incident: 360 dashboard loads a minute.", "warn"); }); fix(s, 20, "Rollups + recording rules + query cache ON.", (x) => { x.rollups = true; x.qq = 0; }); },
  },
  {
    id: "burst", tag: "durability", title: "A collector replays its backlog",
    watch: "At 0:50 a collector in another region reconnects after a 30-minute network partition and pushes its buffered samples as fast as it can. Written directly to the ingesters, the burst exceeds their write capacity and samples are dropped. At 3:20 a second collector reconnects, but now everything goes through Kafka: the burst becomes lag that drains in minutes.",
    lesson: "Put a durable log between collectors and storage to absorb bursts and replays.",
    setup: (s) => { s.kafka = false; at(s, 5, (x) => { x.replay = 13; }); fix(s, 20, "Ingestion goes through Kafka (partitioned by series hash).", (x) => { x.kafka = true; }); at(s, 22, (x) => { x.replay = 13; emit(x, "Another collector reconnects with a 30-minute backlog.", "warn"); }); },
  },
  {
    id: "storm", tag: "failure", title: "Alert storm",
    watch: "At 0:30 a top-of-rack switch fails and 500 hosts become unreachable. Each host fires HostDown and ScrapeFailed: without grouping that's 1,001 separate pages, and the one alert that names the cause is lost in the noise. At 3:20 Alertmanager groups alerts by cluster and inhibits host-level alerts while NetworkPartition is firing; at 3:50 the same failure produces one page.",
    lesson: "Group, inhibit and deduplicate: page on causes and symptoms, not on every host.",
    setup: (s) => {
      s.grouping = false;
      at(s, 3, (x) => { x.hostsDown = HOSTS; x.incident = { kind: "net", start: 3, until: 15 }; x.incStart = 3; x.detectAt = null; });
      at(s, 15, (x) => { x.hostsDown = 0; });
      fix(s, 20, "Grouping by (cluster, alertname) + inhibition rules ON.", (x) => { summary(x); x.grouping = true; x.pageCount = 0; x.noise = 0; });
      at(s, 23, (x) => { x.hostsDown = HOSTS; x.incident = { kind: "net", start: 23, until: 35 }; x.incStart = 23; x.detectAt = null; emit(x, "The switch fails again.", "warn"); });
      at(s, 35, (x) => { x.hostsDown = 0; });
    },
  },
  {
    id: "flap", tag: "gotcha", title: "A flapping alert",
    watch: "A database's CPU hovers around 90% and the rule is `cpu > 90` with no duration: it fires and resolves every few samples, paging on-call each time. At 2:30 the rule needs 5 minutes above 90% and only resolves below 88% (hysteresis). At 4:10 CPU really stays at 97%; five minutes later there's exactly one page.",
    lesson: "Alerts need a duration and hysteresis; better still, alert on user-facing SLO burn.",
    setup: (s) => { s.watch = "cpu"; s.forDur = false; fix(s, 15, "Rule now: cpu > 90 for 5m, resolves below 88.", (x) => { summary(x); x.forDur = true; x.pageCount = 0; x.noise = 0; x.above = 0; x.firing = false; }); incident(s, 25, 40, "A heavy batch job pins db-7's CPU at 97%."); },
  },
  {
    id: "meta", tag: "failure", title: "The monitoring goes down with production",
    watch: "Monitoring runs in the same region as the services. At 0:50 the region fails: services and monitoring go dark together, the dashboards show no data, and no alert fires. Customers notice first. At 3:20 a watchdog in another region expects an always-firing heartbeat alert from eu-1 and runs external probes; at 4:10 the region fails again and on-call is paged within a minute.",
    lesson: "Monitor the monitoring from a separate failure domain; treat missing data as a signal.",
    setup: (s) => {
      s.meta = false;
      at(s, 5, (x) => { x.regionDown = 5; x.incStart = 5; x.detectAt = null; emit(x, "Region eu-1 fails.", "warn"); });
      at(s, 19, (x) => { x.regionDown = null; x.firing = false; x.above = 0; x.incStart = null; x.flags.missed = true; emit(x, "eu-1 recovers after more than two minutes. On-call was never paged.", "bad"); });
      fix(s, 20, "Cross-region watchdog (dead man's switch) + external blackbox probes ON.", (x) => { x.meta = true; });
      at(s, 25, (x) => { x.regionDown = 25; x.incStart = 25; x.detectAt = null; emit(x, "Region eu-1 fails again.", "warn"); });
    },
  },
];

export function MonitorPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "10M active series, scraped every 15 s.", "ok");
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
    Object.assign(n, { kafka: o.kafka, limits: o.limits, gorilla: o.gorilla, rollups: o.rollups, grouping: o.grouping, forDur: o.forDur, meta: o.meta, watch: o.watch });
    hello(n); ref.current = n; setActive(null); force();
  };

  const monDown = s.regionDown != null;
  const bps = s.gorilla ? BPS_GORILLA : BPS_RAW;
  const perDay = (s.series / SCRAPE) * 1e6 * 86400 * bps / 1e9;
  const ttd = s.incStart == null ? null : s.detectAt != null ? (s.detectAt - s.incStart) * 10 : null;
  const metrics: Metric[] = [
    { label: "active series", value: `${s.series.toFixed(1)}M${s.rejected > 0 ? ` · ${Math.round(s.rejected)}M rejected` : ""}`, tone: s.oom ? "bad" : "ok" },
    { label: "ingester memory", value: `${Math.round(s.mem)} / ${MEM_CAP} GB`, tone: s.oom ? "bad" : "ok" },
    { label: "samples written/s", value: monDown ? "monitoring down" : `${(s.ingest).toFixed(2)}M / ${ING_CAP}M`, tone: monDown || s.oom ? "bad" : "ok" },
    { label: "samples dropped", value: s.dropped ? `${Math.round(s.dropped)}M` : "0", tone: s.dropNow > 0 ? "bad" : "ok" },
    { label: "ingestion lag (Kafka)", value: s.kafka ? `${Math.round(s.lag / ING_CAP)} s` : "no buffer", tone: s.lag / ING_CAP > 120 ? "bad" : "ok" },
    { label: "storage per day", value: `${perDay >= 100 ? Math.round(perDay) : perDay.toFixed(0)} GB · ${bps} B/sample`, tone: s.gorilla ? "ok" : "bad" },
    { label: "dashboard load (p95)", value: s.dashLat >= 60 ? "timeout" : `${s.dashLat.toFixed(1)} s`, tone: s.dashLat > 5 ? "bad" : "ok" },
    { label: "pages to on-call", value: `${s.pageCount.toLocaleString()}${s.noise ? ` (${s.noise.toLocaleString()} noise)` : ""}`, tone: s.noise > 0 ? "bad" : "ok" },
    { label: "time to detect", value: s.incStart == null ? (s.flags.missed ? "missed: customers told us" : "—") : ttd != null ? `${ttd} s` : `not yet (${(s.tick - s.incStart) * 10} s)`, tone: (ttd == null && s.incStart != null && s.tick - s.incStart > 9) || (s.incStart == null && s.flags.missed) ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Ingest & store">
        <Toggle on={s.kafka} label="Kafka buffer" onChange={(v) => act((x) => { x.kafka = v; })} />
        <Toggle on={s.limits} label="Per-tenant series limits" onChange={(v) => act((x) => { x.limits = v; })} />
        <Toggle on={s.gorilla} label="Gorilla compression" onChange={(v) => act((x) => { x.gorilla = v; })} />
        <Toggle on={s.rollups} label="Rollups + recording rules + cache" onChange={(v) => act((x) => { x.rollups = v; x.qq = 0; })} />
      </G>
      <G title="Alerting">
        <Toggle on={s.forDur} label="Duration (for:) + hysteresis" onChange={(v) => act((x) => { x.forDur = v; })} />
        <Toggle on={s.grouping} label="Grouping + inhibition" onChange={(v) => act((x) => { x.grouping = v; })} />
        <Toggle on={s.meta} label="Cross-region watchdog" onChange={(v) => act((x) => { x.meta = v; })} />
        <Seg value={s.watch} options={[["errors", "watch: error rate"], ["cpu", "watch: db CPU"]]} onChange={(v) => act((x) => { x.watch = v; x.above = 0; x.firing = false; })} />
      </G>
      <G title="Events">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => act((x) => { x.incident = { kind: "manual", start: x.tick + 1, until: x.tick + 16 }; x.incStart = x.tick + 1; x.detectAt = null; })}>Bad deploy</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.leak = x.leak ? 0 : 0.1; })}>{s.leak ? "Remove user_id label" : "Add user_id label"}</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.replay = 13; })}>Collector backlog</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.dash = x.dash > 2 ? 2 : 60; })}>{s.dash > 2 ? "Calm dashboards" : "Dashboard rush"}</button>
        </div>
      </G>
    </>
  );

  const W = 560, H = 90, thr = s.watch === "cpu" ? 90 : 2, max = s.watch === "cpu" ? 100 : 8, min = s.watch === "cpu" ? 80 : 0;
  const x = (i: number) => (i / 59) * W, y = (v: number) => H - ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * H;
  const pts: string[][] = []; let cur: string[] = [];
  s.hist.forEach((p, i) => { if (p.v == null) { if (cur.length) pts.push(cur); cur = []; } else cur.push(`${x(i)},${y(p.v)}`); });
  if (cur.length) pts.push(cur);
  const card = (title: string, sub: string, cls = "", barV?: number, barMax?: number) => (
    <div className={`sim-card ${cls}`}>
      <span className="small strong">{title}</span><span className="small muted">{sub}</span>
      {barV != null && barMax != null && <span className={`sim-bar ${barV > barMax ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (barV / barMax) * 100)}%` }} /><em>{Math.round((barV / barMax) * 100)}%</em></span>}
    </div>
  );
  return (
    <Shell name="monitor" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>scrape</em><b>every {SCRAPE} s</b></span>
        <span><em>samples in</em><b>{(s.series / SCRAPE).toFixed(2)}M/s</b></span>
        <span><em>region eu-1</em><b>{s.regionDown != null ? "DOWN" : "up"}</b></span>
      </div>
      <div className="sim-grid cols-3">
        {card("Collectors", s.replay > 0 ? "replaying backlog" : "scrape + remote-write", monDown ? "is-down" : "")}
        {card(s.kafka ? "Kafka" : "No buffer", s.kafka ? `lag ${Math.round(s.lag / ING_CAP)} s` : "writes go straight to ingesters", s.kafka ? "" : "is-off")}
        {card("Ingesters (head in memory)", s.oom ? "OOM, crash-looping" : `${s.series.toFixed(1)}M series`, s.oom || monDown ? "is-down" : "", s.mem, MEM_CAP)}
        {card("Blocks in object storage", `${bps} bytes/sample`, s.gorilla ? "" : "is-warn")}
        {card("Queriers", s.rollups ? "rollups + recording rules" : "raw samples only", s.dashLat > 5 ? "is-down" : "", s.dash * (s.rollups ? ROLL_DASH : RAW_DASH) / 10, Q_CAP)}
        {card("Alertmanager", `${s.grouping ? "grouping + inhibition" : "one page per alert"}${s.meta ? " · watchdog" : ""}`, monDown ? "is-down" : "")}
      </div>
      <div className="sim-label">{s.watch === "cpu" ? "db-7 CPU %" : "checkout error rate %"} · dashed = threshold · red dot = page · gap = no data</div>
      <svg viewBox={`0 0 ${W} ${H + 4}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Watched metric over the last 10 minutes">
        <line x1={0} x2={W} y1={y(thr)} y2={y(thr)} stroke="var(--bad)" strokeDasharray="4 3" strokeWidth={1} opacity={0.7} />
        {pts.map((p, i) => <polyline key={i} fill="none" stroke="var(--accent)" strokeWidth={2} points={p.join(" ")} />)}
        {s.hist.map((p, i) => (p.page && p.v != null ? <circle key={i} cx={x(i)} cy={y(p.v)} r={4} fill="var(--bad)" /> : null))}
      </svg>
      <div className="sim-label">On-call phone</div>
      <div className="sim-card" style={{ gap: 3, minHeight: 90 }}>
        {s.pages.length === 0 && <span className="small muted">quiet</span>}
        {s.pages.slice().reverse().map((p, i) => (
          <span key={i} className="small" style={{ color: p.noise ? "var(--muted)" : "var(--bad)" }}>{clock(p.t)} · {p.text}{p.noise ? " (noise)" : ""}</span>
        ))}
      </div>
    </Shell>
  );
}
