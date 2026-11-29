"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

type CL = "ONE" | "QUORUM" | "ALL";
interface Cell { v: number; ts: number; tomb?: boolean; tombAt?: number }
interface CNode { id: string; token: number; up: boolean; downSince: number; skew: number; data: Map<string, Cell>; hints: { target: string; key: string; cell: Cell }[]; load: number }
interface CState {
  tick: number; nodes: CNode[]; log: LogLine[];
  cfg: { rf: number; wcl: CL; rcl: CL; drop: number; hintWindow: number; gcGrace: number; readRepair: boolean; capacity: number };
  traffic: { writes: number; reads: number; deletes: number; hot: boolean; keys: number };
  truth: Map<string, { v: number; deleted: boolean }>; nextV: number; selected: string;
  stats: { writes: number; reads: number; unavailable: number; stale: number; repairs: number; hintsStored: number; hintsReplayed: number; hintsDropped: number; zombies: number; lwwLost: number; overloaded: number };
  script: { at: number; run: (s: CState) => void }[];
}

const h = (s: string) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x >>> 0; };
const emit = (s: CState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 300) s.log.shift(); };
const need = (cl: CL, rf: number) => (cl === "ONE" ? 1 : cl === "QUORUM" ? Math.floor(rf / 2) + 1 : rf);
const NAMES = ["A", "B", "C", "D", "E", "F", "G", "H"];

function mkNode(id: string): CNode { return { id, token: h(`node-${id}`) % 360, up: true, downSince: 0, skew: 0, data: new Map(), hints: [], load: 0 }; }

function init(): CState {
  return {
    tick: 0, nodes: NAMES.slice(0, 6).map(mkNode), log: [{ t: 0, text: "6-node ring, RF=3. Each key lives on the 3 nodes clockwise from its token.", kind: "ok" }],
    cfg: { rf: 3, wcl: "QUORUM", rcl: "QUORUM", drop: 0, hintWindow: 8, gcGrace: 30, readRepair: true, capacity: 40 },
    traffic: { writes: 6, reads: 10, deletes: 0, hot: false, keys: 24 },
    truth: new Map(), nextV: 1, selected: "user:1",
    stats: { writes: 0, reads: 0, unavailable: 0, stale: 0, repairs: 0, hintsStored: 0, hintsReplayed: 0, hintsDropped: 0, zombies: 0, lwwLost: 0, overloaded: 0 },
    script: [],
  };
}

export function replicasFor(s: CState, key: string) {
  const t = h(key) % 360;
  const ring = [...s.nodes].sort((a, b) => a.token - b.token);
  let i = ring.findIndex((n) => n.token >= t);
  if (i < 0) i = 0;
  return Array.from({ length: Math.min(s.cfg.rf, ring.length) }, (_, k) => ring[(i + k) % ring.length]);
}

const newer = (a?: Cell, b?: Cell) => (!a ? b : !b ? a : a.ts >= b.ts ? a : b);
const pickKey = (s: CState) => (s.traffic.hot && Math.random() < 0.7 ? "celebrity:feed" : `user:${1 + Math.floor(Math.random() * s.traffic.keys)}`);

function coordinator(s: CState) { const up = s.nodes.filter((n) => n.up); return up[Math.floor(Math.random() * up.length)]; }

export function write(s: CState, key: string, del = false, coord?: CNode) {
  const reps = replicasFor(s, key);
  const up = reps.filter((n) => n.up);
  const c = coord ?? coordinator(s);
  if (!c) return;
  if (up.length < need(s.cfg.wcl, s.cfg.rf)) {
    s.stats.unavailable++;
    if (s.stats.unavailable % 20 === 1) emit(s, `WRITE ${key} at ${s.cfg.wcl}: UnavailableException (${up.length}/${reps.length} replicas up, need ${need(s.cfg.wcl, s.cfg.rf)})`, "bad");
    return false;
  }
  const v = s.nextV++;
  // Microsecond-style timestamps: unique and increasing within a tick; skew shifts the coordinator's clock by whole ticks
  const cell: Cell = { v, ts: (s.tick + c.skew) * 100000 + (v % 100000), tomb: del || undefined, tombAt: del ? s.tick : undefined };
  const required = need(s.cfg.wcl, s.cfg.rf);
  let acked = 0;
  reps.forEach((n) => {
    if (!n.up) {
      if (s.tick - n.downSince <= s.cfg.hintWindow) { c.hints.push({ target: n.id, key, cell }); s.stats.hintsStored++; }
      else s.stats.hintsDropped++;
      return;
    }
    n.load++;
    // Beyond the required acks, mutations to other replicas can be dropped under load
    if (acked >= required && Math.random() * 100 < s.cfg.drop) return;
    const cur = n.data.get(key);
    if (cur && cur.ts > cell.ts) { s.stats.lwwLost++; if (s.stats.lwwLost <= 3) emit(s, `${key}: write v${v} (ts ${cell.ts}) LOST to an older write with a skewed clock (ts ${cur.ts}): last-write-wins picks the bigger timestamp`, "bad"); return; }
    n.data.set(key, cell);
    acked++;
  });
  s.truth.set(key, { v, deleted: del });
  s.stats.writes++;
  return true;
}

export function read(s: CState, key: string) {
  const reps = replicasFor(s, key);
  const up = reps.filter((n) => n.up).sort(() => Math.random() - 0.5);
  const k = need(s.cfg.rcl, s.cfg.rf);
  if (up.length < k) { s.stats.unavailable++; return; }
  const asked = up.slice(0, k);
  asked.forEach((n) => n.load++);
  let best: Cell | undefined;
  asked.forEach((n) => (best = newer(best, n.data.get(key))));
  s.stats.reads++;
  const truth = s.truth.get(key);
  const got = best && !best.tomb ? best.v : null;
  const want = truth && !truth.deleted ? truth.v : null;
  if (truth?.deleted && got != null && best!.v < truth.v) { s.stats.zombies++; emit(s, `ZOMBIE: ${key} was deleted but a replica that missed the tombstone returned v${got}, and read repair spreads it back`, "bad"); }
  else if (got !== want && !(got != null && want != null && got > want)) s.stats.stale++;
  if (s.cfg.readRepair && best) asked.forEach((n) => { const c = n.data.get(key); if (!c || c.ts < best!.ts) { n.data.set(key, best!); s.stats.repairs++; } });
}

export function setNode(s: CState, n: CNode, up: boolean) {
  if (n.up === up) return;
  n.up = up;
  if (!up) { n.downSince = s.tick; emit(s, `Node ${n.id} DOWN. Coordinators store hints for it for ${s.cfg.hintWindow} ticks.`, "bad"); return; }
  let replayed = 0;
  s.nodes.forEach((c) => { c.hints = c.hints.filter((hh) => { if (hh.target !== n.id) return true; const cur = n.data.get(hh.key); n.data.set(hh.key, newer(cur, hh.cell)!); replayed++; return false; }); });
  s.stats.hintsReplayed += replayed;
  const away = s.tick - n.downSince;
  emit(s, `Node ${n.id} back after ${away} ticks; ${replayed} hinted write(s) replayed${away > s.cfg.hintWindow ? `. It was down longer than the hint window, so it is MISSING writes until you run repair.` : "."}`, away > s.cfg.hintWindow ? "warn" : "ok");
}

export function repair(s: CState) {
  let fixed = 0;
  const keys = new Set<string>(); s.nodes.forEach((n) => n.data.forEach((_, k) => keys.add(k)));
  keys.forEach((key) => {
    const reps = replicasFor(s, key).filter((n) => n.up);
    let best: Cell | undefined; reps.forEach((n) => (best = newer(best, n.data.get(key))));
    if (best) reps.forEach((n) => { const c = n.data.get(key); if (!c || c.ts < best!.ts) { n.data.set(key, best!); fixed++; } });
  });
  emit(s, `Anti-entropy repair (Merkle tree compare) synced ${fixed} stale replica cell(s)`, "ok");
}

function step(s: CState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  s.nodes.forEach((n) => (n.load = 0));
  for (let i = 0; i < s.traffic.writes; i++) write(s, pickKey(s));
  for (let i = 0; i < s.traffic.deletes; i++) write(s, pickKey(s), true);
  for (let i = 0; i < s.traffic.reads; i++) read(s, pickKey(s));
  // compaction purges tombstones older than gc_grace
  s.nodes.forEach((n) => { if (!n.up) return; n.data.forEach((c, k) => { if (c.tomb && s.tick - (c.tombAt ?? 0) > s.cfg.gcGrace) n.data.delete(k); }); });
  // expire hints past the window
  s.nodes.forEach((c) => (c.hints = c.hints.filter((hh) => { const t = s.nodes.find((n) => n.id === hh.target); if (t && !t.up && s.tick - t.downSince > s.cfg.hintWindow) { s.stats.hintsDropped++; return false; } return true; })));
  s.nodes.forEach((n) => { if (n.load > s.cfg.capacity) { s.stats.overloaded++; if (s.tick % 6 === 0) emit(s, `Node ${n.id} overloaded (${n.load} ops vs ${s.cfg.capacity}): a hot partition is pinned to its replicas`, "bad"); } });
}

function addNode(s: CState) {
  const id = NAMES[s.nodes.length]; if (!id) return;
  const n = mkNode(id); s.nodes.push(n);
  let streamed = 0;
  s.nodes.forEach((o) => o.data.forEach((c, k) => { if (replicasFor(s, k).includes(n) && !n.data.has(k)) { n.data.set(k, c); streamed++; } }));
  emit(s, `Node ${id} bootstrapped at token ${n.token}; streamed ${streamed} cells for the ranges it now owns`, "ok");
}

const SCN: (Scenario & { setup: (s: CState) => void })[] = [
  { id: "placement", tag: "basics", title: "Where does a key live?", watch: "Click a key in the table: its 3 replicas are highlighted on the ring, walking clockwise from the key's token.", lesson: "Partition key → token → RF consecutive nodes. Any node can coordinate a request.", setup: () => {} },
  { id: "one-one", tag: "durability", title: "CL ONE + dropped mutations → stale reads", watch: "Writes and reads at ONE while 40% of extra replica mutations are dropped. Replicas diverge and 'stale reads' climbs.", lesson: "With R + W ≤ RF, a read can miss the latest write. Eventual consistency is a real window, not a theory.", setup: (s) => { s.cfg.wcl = "ONE"; s.cfg.rcl = "ONE"; s.cfg.drop = 40; s.cfg.readRepair = false; } },
  { id: "quorum", tag: "durability", title: "QUORUM + QUORUM → consistent reads", watch: "Same dropped mutations, but W=2 and R=2 with RF=3: read and write sets always overlap, so stale reads stay at 0.", lesson: "R + W > RF gives read-your-writes. LOCAL_QUORUM is the usual production default.", setup: (s) => { s.cfg.drop = 40; s.cfg.readRepair = false; } },
  { id: "one-down", tag: "failure", title: "One replica down: QUORUM keeps working", watch: "Node B goes down at t5. QUORUM reads and writes keep succeeding (2 of 3), and writes for B are kept as hints.", lesson: "RF=3 + QUORUM tolerates one replica failure per token range with no errors.", setup: (s) => { s.script.push({ at: 5, run: (x) => setNode(x, x.nodes[1], false) }); } },
  { id: "two-down", tag: "failure", title: "Two replicas down: QUORUM fails, ONE survives", watch: "Two neighbouring nodes on the ring die at t5. Keys whose replicas include both now throw UnavailableException at QUORUM. At t15 CL drops to ONE and requests succeed, but consistency guarantees are gone.", lesson: "Consistency level is a per-request knob trading availability for consistency (CAP in practice).", setup: (s) => { s.script.push({ at: 5, run: (x) => { const ring = [...x.nodes].sort((a, b) => a.token - b.token); setNode(x, ring[0], false); setNode(x, ring[1], false); } }); s.script.push({ at: 15, run: (x) => { x.cfg.wcl = "ONE"; x.cfg.rcl = "ONE"; emit(x, "Consistency lowered to ONE", "warn"); } }); } },
  { id: "hints", tag: "failure", title: "Hinted handoff after a short outage", watch: "Node D is down from t5 to t10 (inside the 8-tick hint window). On return, coordinators replay the hints and it's consistent again.", lesson: "Hinted handoff heals short outages automatically.", setup: (s) => { s.script.push({ at: 5, run: (x) => setNode(x, x.nodes[3], false) }); s.script.push({ at: 10, run: (x) => setNode(x, x.nodes[3], true) }); } },
  { id: "repair", tag: "failure", title: "Outage longer than the hint window", watch: "D is down from t5 to t20 (hint window 8). Hints are dropped, so D returns missing writes and ONE reads that hit D are stale. At t26 repair runs and fixes it.", lesson: "Run regular anti-entropy repair (at least once per gc_grace_seconds).", setup: (s) => { s.cfg.rcl = "ONE"; s.cfg.readRepair = false; s.script.push({ at: 5, run: (x) => setNode(x, x.nodes[3], false) }); s.script.push({ at: 20, run: (x) => setNode(x, x.nodes[3], true) }); s.script.push({ at: 26, run: (x) => repair(x) }); } },
  { id: "zombie", tag: "gotcha", title: "Zombie data: tombstones vs gc_grace", watch: "user:1..24 are written, then node C goes down. Everything is deleted while C is away (tombstones). gc_grace is short (6), so compaction purges the tombstones. C returns without repair, and deleted rows come back to life.", lesson: "A node must be repaired before it's been away longer than gc_grace_seconds, or deletes resurrect.", setup: (s) => { s.cfg.gcGrace = 6; s.cfg.hintWindow = 3; s.traffic.writes = 0; s.traffic.reads = 0; for (let i = 1; i <= 24; i++) write(s, `user:${i}`); s.script.push({ at: 2, run: (x) => setNode(x, x.nodes[2], false) }); s.script.push({ at: 4, run: (x) => { for (let i = 1; i <= 24; i++) write(x, `user:${i}`, true); emit(x, "All 24 users deleted (tombstones written to live replicas)", "info"); } }); s.script.push({ at: 16, run: (x) => setNode(x, x.nodes[2], true) }); s.script.push({ at: 17, run: (x) => { x.traffic.reads = 12; } }); } },
  { id: "skew", tag: "gotcha", title: "Clock skew breaks last-write-wins", watch: "Node A's clock runs 5 ticks fast. Writes it coordinates carry future timestamps, so later real writes via other nodes LOSE: 'LWW lost updates' rises.", lesson: "Cassandra resolves conflicts by timestamp. Keep NTP tight, avoid read-modify-write, use LWT (Paxos) for compare-and-set.", setup: (s) => { s.nodes[0].skew = 5; s.traffic.keys = 6; s.traffic.writes = 10; } },
  { id: "hot", tag: "scale", title: "Hot / wide partition", watch: "70% of traffic targets partition key 'celebrity:feed'. Its 3 replica nodes overload while the rest of the ring idles.", lesson: "Spread hot partitions with bucketing (feed#2024-11-29#3) and bound partition size (~100 MB).", setup: (s) => { s.traffic.hot = true; s.traffic.writes = 30; s.traffic.reads = 40; } },
  { id: "scale-out", tag: "scale", title: "Add nodes to the ring", watch: "At t8 and t14 new nodes join and stream the token ranges they now own; per-node load drops.", lesson: "Adding capacity is online: new nodes take over token ranges (vnodes make it even).", setup: (s) => { s.traffic.writes = 30; s.traffic.reads = 40; s.cfg.capacity = 30; s.script.push({ at: 8, run: addNode }); s.script.push({ at: 14, run: addNode }); } },
];

export function CassandraPlayground() {
  const ref = useRef<CState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: CState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };

  const metrics: Metric[] = [
    { label: "writes ok", value: s.stats.writes },
    { label: "reads", value: s.stats.reads },
    { label: "unavailable errors", value: s.stats.unavailable, tone: s.stats.unavailable ? "bad" : undefined },
    { label: "stale reads", value: s.stats.stale, tone: s.stats.stale ? "bad" : "ok" },
    { label: "read repairs", value: s.stats.repairs },
    { label: "hints stored / replayed", value: `${s.stats.hintsStored} / ${s.stats.hintsReplayed}` },
    { label: "hints dropped", value: s.stats.hintsDropped, tone: s.stats.hintsDropped ? "accent" : undefined },
    { label: "zombie rows", value: s.stats.zombies, tone: s.stats.zombies ? "bad" : undefined },
    { label: "LWW lost updates", value: s.stats.lwwLost, tone: s.stats.lwwLost ? "bad" : undefined },
    { label: "overloaded node-ticks", value: s.stats.overloaded, tone: s.stats.overloaded ? "bad" : undefined },
  ];

  const sel = replicasFor(s, s.selected).map((n) => n.id);
  const ring = [...s.nodes].sort((a, b) => a.token - b.token);
  const P = (deg: number, r: number) => ({ x: 130 + r * Math.sin((deg * Math.PI) / 180), y: 130 - r * Math.cos((deg * Math.PI) / 180) });
  const keyList = Array.from(new Set(["user:1", "user:2", "user:3", "user:4", "user:5", "user:6", s.selected, ...(s.traffic.hot ? ["celebrity:feed"] : [])]));

  const controls = (
    <>
      <G title="Consistency">
        <div className="pg-row"><span>Write CL</span><Seg value={s.cfg.wcl} options={[["ONE", "ONE"], ["QUORUM", "QUORUM"], ["ALL", "ALL"]]} onChange={(v) => act((x) => { x.cfg.wcl = v; })} /></div>
        <div className="pg-row"><span>Read CL</span><Seg value={s.cfg.rcl} options={[["ONE", "ONE"], ["QUORUM", "QUORUM"], ["ALL", "ALL"]]} onChange={(v) => act((x) => { x.cfg.rcl = v; })} /></div>
        <div className="pg-row"><span>Replication factor</span><Seg value={s.cfg.rf} options={[[1, "1"], [2, "2"], [3, "3"], [5, "5"]]} onChange={(v) => act((x) => { x.cfg.rf = v; })} /></div>
        <div className="small muted">R + W = {need(s.cfg.rcl, s.cfg.rf) + need(s.cfg.wcl, s.cfg.rf)} {need(s.cfg.rcl, s.cfg.rf) + need(s.cfg.wcl, s.cfg.rf) > s.cfg.rf ? ">" : "≤"} RF {s.cfg.rf}: {need(s.cfg.rcl, s.cfg.rf) + need(s.cfg.wcl, s.cfg.rf) > s.cfg.rf ? "overlapping (consistent)" : "may read stale"}</div>
        <label className="pg-slider">dropped mutations <input type="range" min={0} max={80} value={s.cfg.drop} onChange={(e) => act((x) => { x.cfg.drop = +e.target.value; })} /> <b>{s.cfg.drop}%</b></label>
        <Toggle on={s.cfg.readRepair} label="Read repair" onChange={(v) => act((x) => { x.cfg.readRepair = v; })} />
      </G>
      <G title="Traffic">
        <label className="pg-slider">writes <input type="range" min={0} max={60} value={s.traffic.writes} onChange={(e) => act((x) => { x.traffic.writes = +e.target.value; })} /> <b>{s.traffic.writes}/t</b></label>
        <label className="pg-slider">reads <input type="range" min={0} max={80} value={s.traffic.reads} onChange={(e) => act((x) => { x.traffic.reads = +e.target.value; })} /> <b>{s.traffic.reads}/t</b></label>
        <label className="pg-slider">deletes <input type="range" min={0} max={20} value={s.traffic.deletes} onChange={(e) => act((x) => { x.traffic.deletes = +e.target.value; })} /> <b>{s.traffic.deletes}/t</b></label>
        <Toggle on={s.traffic.hot} label="Hot partition (celebrity:feed)" onChange={(v) => act((x) => { x.traffic.hot = v; })} />
      </G>
      <G title="Nodes">
        <div className="chips">
          {s.nodes.map((n) => <button key={n.id} className={`pg-broker-btn ${n.up ? "is-up" : "is-down"}`} onClick={() => act((x) => setNode(x, n, !n.up))}>{n.id} {n.up ? "● kill" : "✕ restart"}</button>)}
        </div>
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act(addNode)} disabled={s.nodes.length >= 8}>+ node</button>
          <button className="btn btn-sm" onClick={() => act(repair)}>Run repair</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.nodes[0].skew = x.nodes[0].skew ? 0 : 5; emit(x, `Node A clock skew ${x.nodes[0].skew ? "+5 ticks" : "fixed"}`, "warn"); })}>Toggle clock skew on A</button>
        </div>
        <label className="pg-slider">hint window <input type="range" min={1} max={30} value={s.cfg.hintWindow} onChange={(e) => act((x) => { x.cfg.hintWindow = +e.target.value; })} /> <b>{s.cfg.hintWindow}</b></label>
        <label className="pg-slider">gc_grace <input type="range" min={2} max={60} value={s.cfg.gcGrace} onChange={(e) => act((x) => { x.cfg.gcGrace = +e.target.value; })} /> <b>{s.cfg.gcGrace}</b></label>
      </G>
    </>
  );

  return (
    <Shell name="cassandra" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="w-row">
        <svg viewBox="0 0 260 260" className="w-svg" style={{ maxWidth: 300 }}>
          <circle cx={130} cy={130} r={100} className="w-ring" />
          {(() => { const p = P(h(s.selected) % 360, 100); return <g><line x1={130} y1={130} x2={p.x} y2={p.y} stroke="var(--accent)" strokeDasharray="3 3" /><circle cx={p.x} cy={p.y} r={5} fill="var(--accent)" /></g>; })()}
          {ring.map((n) => {
            const p = P(n.token, 100);
            const isRep = sel.includes(n.id);
            return (
              <g key={n.id} onClick={() => act((x) => setNode(x, n, !n.up))} style={{ cursor: "pointer" }}>
                <circle cx={p.x} cy={p.y} r={17} className={`w-raft ${!n.up ? "w-raft-dead" : isRep ? "w-raft-leader" : "w-raft-follower"}`} />
                <text x={p.x} y={p.y - 1} textAnchor="middle" className="w-node-txt2">{n.id}</text>
                <text x={p.x} y={p.y + 10} textAnchor="middle" className="w-node-sub">{n.up ? `${n.load} ops` : "down"}{n.skew ? " ⏰" : ""}</text>
              </g>
            );
          })}
          <text x={130} y={126} textAnchor="middle" className="w-center-big">{s.selected}</text>
          <text x={130} y={144} textAnchor="middle" className="w-center-small">→ {sel.join(", ")}</text>
        </svg>
        <div className="w-col">
          <div className="panel-label">Replica contents (click a key)</div>
          <div className="table-wrap">
            <table className="cs-table">
              <thead><tr><th>key</th><th>truth</th>{s.nodes.map((n) => <th key={n.id}>{n.id}</th>)}</tr></thead>
              <tbody>
                {keyList.map((k) => {
                  const reps = replicasFor(s, k).map((n) => n.id);
                  const t = s.truth.get(k);
                  return (
                    <tr key={k} className={k === s.selected ? "is-sel" : ""} onClick={() => act((x) => { x.selected = k; })}>
                      <td><b>{k}</b></td>
                      <td>{t ? (t.deleted ? "deleted" : `v${t.v}`) : "–"}</td>
                      {s.nodes.map((n) => {
                        if (!reps.includes(n.id)) return <td key={n.id} className="cs-na" />;
                        const c = n.data.get(k);
                        const stale = t && c && !c.tomb && (t.deleted || c.v < t.v);
                        return <td key={n.id} className={`${!n.up ? "cs-down" : ""} ${stale ? "cs-stale" : ""} ${c?.tomb ? "cs-tomb" : ""}`}>{c ? (c.tomb ? "🪦" : `v${c.v}`) : "∅"}</td>;
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="small muted">Grey = not a replica for that key · red = stale or resurrected · 🪦 = tombstone · ∅ = no data</div>
        </div>
      </div>
    </Shell>
  );
}
