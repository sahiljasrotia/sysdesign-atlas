"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

type Mode = "dual" | "outbox" | "cdc";
interface Change { lsn: number; id: number; op: "upsert" | "delete"; v: number }
interface CState {
  tick: number; log: LogLine[]; mode: Mode;
  db: Map<number, number>; wal: Change[]; lsn: number; slotLsn: number; connectorUp: boolean; walLimit: number; slotDropped: boolean;
  kafka: Change[]; index: Map<number, number>; consumerOffset: number; consumerRate: number;
  cfg: { writes: number; deletePct: number; crashPct: number; rollbackPct: number; relayEvery: number };
  outbox: Change[];
  stats: { missing: number; phantom: number; published: number; walPeak: number; resnapshots: number };
  script: { at: number; run: (s: CState) => void }[];
}
const emit = (s: CState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };

function init(): CState {
  return {
    tick: 0, log: [{ t: 0, text: "Orders DB → change stream → Kafka → search-index consumer. The index should always converge to the DB.", kind: "ok" }],
    mode: "cdc", db: new Map(), wal: [], lsn: 0, slotLsn: 0, connectorUp: true, walLimit: 400, slotDropped: false,
    kafka: [], index: new Map(), consumerOffset: 0, consumerRate: 40,
    cfg: { writes: 8, deletePct: 10, crashPct: 0, rollbackPct: 0, relayEvery: 2 }, outbox: [],
    stats: { missing: 0, phantom: 0, published: 0, walPeak: 0, resnapshots: 0 }, script: [],
  };
}

function publish(s: CState, c: Change) { s.kafka.push(c); s.stats.published++; }

function appWrite(s: CState) {
  const id = 1 + Math.floor(Math.random() * 60);
  const del = s.db.has(id) && Math.random() * 100 < s.cfg.deletePct;
  const v = (s.db.get(id) ?? 0) + 1;
  const change: Change = { lsn: ++s.lsn, id, op: del ? "delete" : "upsert", v };
  if (s.mode === "dual") {
    // 1) some apps publish first, then commit (and the commit can fail)
    if (Math.random() * 100 < s.cfg.rollbackPct) { publish(s, change); s.stats.phantom++; if (s.stats.phantom <= 3) emit(s, `Dual write: event for order ${id} published, then the DB transaction ROLLED BACK → downstream sees a change that never happened`, "bad"); return; }
    // 2) commit then publish; a crash between the two loses the event
    commit(s, change);
    if (Math.random() * 100 < s.cfg.crashPct) { s.stats.missing++; if (s.stats.missing <= 3) emit(s, `Dual write: DB committed order ${id} but the app CRASHED before publishing → event lost forever`, "bad"); return; }
    publish(s, change);
    return;
  }
  // outbox and log-based CDC commit atomically with the data
  commit(s, change);
  if (s.mode === "outbox") s.outbox.push(change);
}

function commit(s: CState, c: Change) {
  if (c.op === "delete") s.db.delete(c.id); else s.db.set(c.id, c.v);
  s.wal.push(c);
}

function step(s: CState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  for (let i = 0; i < s.cfg.writes; i++) appWrite(s);
  if (s.mode === "outbox" && s.tick % s.cfg.relayEvery === 0 && s.connectorUp) { s.outbox.forEach((c) => publish(s, c)); s.outbox = []; }
  if (s.mode === "cdc") {
    if (s.connectorUp && !s.slotDropped) { s.wal.filter((c) => c.lsn > s.slotLsn).forEach((c) => publish(s, c)); s.slotLsn = s.lsn; }
  }
  // WAL can't be recycled past the replication slot
  const retained = s.mode === "cdc" && !s.slotDropped ? s.lsn - s.slotLsn : 0;
  s.stats.walPeak = Math.max(s.stats.walPeak, retained);
  if (s.mode === "cdc" && retained > s.walLimit && !s.slotDropped) {
    s.slotDropped = true;
    emit(s, `WAL retained by the replication slot exceeded max_slot_wal_keep_size (${s.walLimit}); the slot was INVALIDATED. Changes in the gap are gone: the connector must re-snapshot.`, "bad");
  }
  // consumer applies changes in order
  const end = Math.min(s.kafka.length, s.consumerOffset + s.consumerRate);
  for (let i = s.consumerOffset; i < end; i++) { const c = s.kafka[i]; if (c.op === "delete") s.index.delete(c.id); else s.index.set(c.id, c.v); }
  s.consumerOffset = end;
}

function resnapshot(s: CState) {
  s.index = new Map(s.db); s.slotDropped = false; s.slotLsn = s.lsn; s.kafka = []; s.consumerOffset = 0; s.stats.resnapshots++;
  emit(s, "Connector re-created its slot and took a consistent SNAPSHOT of the table, then resumed streaming", "ok");
}

function divergence(s: CState) {
  let missing = 0, extra = 0, stale = 0;
  s.db.forEach((v, id) => { const x = s.index.get(id); if (x == null) missing++; else if (x !== v) stale++; });
  s.index.forEach((_, id) => { if (!s.db.has(id)) extra++; });
  return { missing, extra, stale };
}

const SCN: (Scenario & { setup: (s: CState) => void })[] = [
  { id: "dual-crash", tag: "failure", title: "Dual write: crash between DB and Kafka", watch: "The app commits to the DB and then publishes. 5% of the time it crashes in between, so events go missing and the index never learns about those orders.", lesson: "Writing to two systems without a transaction can't be made reliable with retries alone.", setup: (s) => { s.mode = "dual"; s.cfg.crashPct = 5; } },
  { id: "dual-rollback", tag: "failure", title: "Dual write: publish, then rollback", watch: "This app publishes before committing; 5% of commits fail afterwards. Downstream processes changes that never happened ('phantom' and extra rows).", lesson: "Publishing before commit is worse: consumers act on data that doesn't exist.", setup: (s) => { s.mode = "dual"; s.cfg.rollbackPct = 5; } },
  { id: "outbox", tag: "basics", title: "Transactional outbox", watch: "Same failure rates, but the event row is written in the same transaction as the order. A relay publishes the outbox: zero missing, zero phantom.", lesson: "Outbox = atomic DB write + async publish (at-least-once, so consumers must be idempotent).", setup: (s) => { s.mode = "outbox"; s.cfg.crashPct = 5; s.cfg.rollbackPct = 5; } },
  { id: "cdc", tag: "basics", title: "Log-based CDC (Debezium)", watch: "The connector tails the WAL via a replication slot and publishes every committed change in commit order. The index converges and deletes propagate.", lesson: "CDC needs no app changes and captures every write path, including manual SQL and migrations.", setup: (s) => { s.mode = "cdc"; } },
  { id: "connector-down", tag: "durability", title: "Connector outage: WAL piles up, then catches up", watch: "The connector stops at t5. The replication slot holds WAL so nothing is lost, but retained WAL grows. At t15 it resumes from its LSN and the index catches up.", lesson: "Monitor slot lag: a stuck slot can fill the primary's disk.", setup: (s) => { s.mode = "cdc"; s.cfg.writes = 15; s.script.push({ at: 5, run: (x) => { x.connectorUp = false; emit(x, "Debezium connector stopped", "bad"); } }); s.script.push({ at: 15, run: (x) => { x.connectorUp = true; emit(x, "Connector restarted from its last LSN", "ok"); } }); } },
  { id: "slot-dropped", tag: "durability", title: "Outage longer than WAL retention", watch: "The connector is down long enough that retained WAL exceeds the limit at ~t18; the slot is invalidated. The index diverges until a re-snapshot at t26.", lesson: "Plan for re-snapshots (incremental snapshots) and alert before the WAL limit.", setup: (s) => { s.mode = "cdc"; s.cfg.writes = 30; s.walLimit = 300; s.script.push({ at: 5, run: (x) => { x.connectorUp = false; emit(x, "Debezium connector stopped", "bad"); } }); s.script.push({ at: 22, run: (x) => { x.connectorUp = true; emit(x, "Connector restarted, but its slot is gone", "warn"); } }); s.script.push({ at: 26, run: resnapshot }); } },
  { id: "lag", tag: "scale", title: "Slow consumer: stale search results", watch: "The indexer handles only 5 changes per tick while 20 arrive. The index falls further behind the DB ('stale' rises) even though nothing is lost.", lesson: "Derived stores are eventually consistent; partition by primary key and scale consumers to keep lag low.", setup: (s) => { s.mode = "cdc"; s.cfg.writes = 20; s.consumerRate = 5; } },
];

export function CdcPlayground() {
  const ref = useRef<CState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: CState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const d = divergence(s);
  const retained = s.mode === "cdc" && !s.slotDropped ? s.lsn - s.slotLsn : 0;
  const metrics: Metric[] = [
    { label: "DB rows", value: s.db.size },
    { label: "events published", value: s.stats.published },
    { label: "lost events (dual write)", value: s.stats.missing, tone: s.stats.missing ? "bad" : "ok" },
    { label: "phantom events", value: s.stats.phantom, tone: s.stats.phantom ? "bad" : "ok" },
    { label: "index missing / extra", value: `${d.missing} / ${d.extra}`, tone: d.missing + d.extra ? "bad" : "ok" },
    { label: "index stale rows", value: d.stale, tone: d.stale ? "accent" : undefined },
    { label: "consumer lag", value: s.kafka.length - s.consumerOffset, tone: s.kafka.length - s.consumerOffset > 50 ? "bad" : undefined },
    { label: "WAL retained (peak)", value: `${retained} (${s.stats.walPeak})`, tone: retained > s.walLimit * 0.7 ? "bad" : undefined },
  ];
  const controls = (
    <>
      <G title="Integration pattern">
        <Seg value={s.mode} options={[["dual", "dual write"], ["outbox", "outbox"], ["cdc", "log CDC"]]} onChange={(v) => act((x) => { x.mode = v; emit(x, `Switched to ${v}`, "info"); })} />
        <label className="pg-slider">app writes <input type="range" min={0} max={40} value={s.cfg.writes} onChange={(e) => act((x) => { x.cfg.writes = +e.target.value; })} /> <b>{s.cfg.writes}/t</b></label>
        <label className="pg-slider">crash after commit <input type="range" min={0} max={30} value={s.cfg.crashPct} onChange={(e) => act((x) => { x.cfg.crashPct = +e.target.value; })} /> <b>{s.cfg.crashPct}%</b></label>
        <label className="pg-slider">rollback after publish <input type="range" min={0} max={30} value={s.cfg.rollbackPct} onChange={(e) => act((x) => { x.cfg.rollbackPct = +e.target.value; })} /> <b>{s.cfg.rollbackPct}%</b></label>
        <label className="pg-slider">deletes <input type="range" min={0} max={50} value={s.cfg.deletePct} onChange={(e) => act((x) => { x.cfg.deletePct = +e.target.value; })} /> <b>{s.cfg.deletePct}%</b></label>
      </G>
      <G title="Pipeline">
        <Toggle on={s.connectorUp} label="Connector / relay running" onChange={(v) => act((x) => { x.connectorUp = v; emit(x, v ? "Connector up" : "Connector DOWN", v ? "ok" : "bad"); })} />
        <label className="pg-slider">WAL limit <input type="range" min={100} max={2000} step={50} value={s.walLimit} onChange={(e) => act((x) => { x.walLimit = +e.target.value; })} /> <b>{s.walLimit}</b></label>
        <label className="pg-slider">consumer rate <input type="range" min={1} max={80} value={s.consumerRate} onChange={(e) => act((x) => { x.consumerRate = +e.target.value; })} /> <b>{s.consumerRate}/t</b></label>
        <button className="btn btn-sm" onClick={() => act(resnapshot)}>Re-snapshot</button>
      </G>
    </>
  );
  const stage = [
    { n: "App", v: `${s.cfg.writes} writes/t` },
    { n: s.mode === "dual" ? "DB  +  Kafka (2 writes)" : s.mode === "outbox" ? "DB + outbox (1 txn)" : "DB (WAL)", v: `LSN ${s.lsn}` },
    { n: s.mode === "cdc" ? "Debezium slot" : s.mode === "outbox" ? "Outbox relay" : "—", v: s.mode === "cdc" ? (s.slotDropped ? "INVALIDATED" : s.connectorUp ? `at LSN ${s.slotLsn}` : "DOWN") : s.mode === "outbox" ? `${s.outbox.length} pending` : "" },
    { n: "Kafka", v: `${s.kafka.length} events` },
    { n: "Search indexer", v: `offset ${s.consumerOffset}` },
  ];
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  return (
    <Shell name="cdc" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="gw-pipeline">{stage.map((x, i) => <div key={i} className={`gw-stage ${(i === 2 && (s.slotDropped || !s.connectorUp)) ? "is-hot" : ""}`}><b>{x.n}</b><span className="small">{x.v}</span></div>)}</div>
      <div className="panel-label">DB vs search index (orders 1–30)</div>
      <div className="cdc-grid">
        {ids.map((id) => {
          const a = s.db.get(id), b = s.index.get(id);
          const cls = a == null && b == null ? "is-none" : a == null ? "is-extra" : b == null ? "is-missing" : a !== b ? "is-stale" : "is-ok";
          return <div key={id} className={`cdc-cell ${cls}`} title={`order ${id}: db ${a ?? "∅"} · index ${b ?? "∅"}`}><b>{id}</b><span>{a ?? "∅"}|{b ?? "∅"}</span></div>;
        })}
      </div>
      <div className="small muted">db version | index version · green in sync · amber stale · red missing · purple extra (phantom / undeleted)</div>
    </Shell>
  );
}
