"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

interface Server { id: number; up: boolean; side: "A" | "B" }
interface Client { id: string; alive: boolean; pausedUntil: number; lastBeat: number; seq: number | null; side: "A" | "B"; believesLeader: boolean }
interface ZState {
  tick: number; log: LogLine[]; servers: Server[]; leader: number | null; epoch: number; partitioned: boolean;
  clients: Client[]; nextSeq: number; sessionTimeout: number; watchMode: "predecessor" | "parent";
  storage: { epoch: number; writer: string }; fencing: boolean;
  stats: { writesOk: number; writesRejected: number; notifications: number; elections: number; splitBrain: number; failovers: number };
  writeRate: number; script: { at: number; run: (s: ZState) => void }[];
}
const emit = (s: ZState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };

function init(n = 5): ZState {
  const s: ZState = {
    tick: 0, log: [], servers: Array.from({ length: n }, (_, i) => ({ id: i + 1, up: true, side: i < Math.ceil(n / 2) ? "A" : "B" })), leader: 1, epoch: 1, partitioned: false,
    clients: [], nextSeq: 0, sessionTimeout: 4, watchMode: "predecessor", storage: { epoch: 0, writer: "–" }, fencing: true,
    stats: { writesOk: 0, writesRejected: 0, notifications: 0, elections: 0, splitBrain: 0, failovers: 0 }, writeRate: 3, script: [],
  };
  emit(s, `${n}-server ensemble; quorum is ${Math.floor(n / 2) + 1}. Server 1 leads.`, "ok");
  ["svc-a", "svc-b", "svc-c", "svc-d"].forEach((id) => join(s, id));
  return s;
}

const quorum = (s: ZState) => Math.floor(s.servers.length / 2) + 1;
/** Servers a client on `side` can reach and that can reach a quorum. */
function reachable(s: ZState, side: "A" | "B") { return s.servers.filter((x) => x.up && (!s.partitioned || x.side === side)); }
const sideHasQuorum = (s: ZState, side: "A" | "B") => reachable(s, side).length >= quorum(s);

export function join(s: ZState, id: string) {
  const c: Client = { id, alive: true, pausedUntil: 0, lastBeat: s.tick, seq: s.nextSeq++, side: s.clients.length % 2 ? "B" : "A", believesLeader: false };
  s.clients.push(c);
  emit(s, `${id} created ephemeral sequential znode /election/n_${String(c.seq).padStart(4, "0")}`, "info");
  electClients(s);
}

function holders(s: ZState) { return s.clients.filter((c) => c.seq != null).sort((a, b) => a.seq! - b.seq!); }

function electClients(s: ZState) {
  const list = holders(s);
  const lead = list[0];
  s.clients.forEach((c) => {
    const was = c.believesLeader;
    // a paused process doesn't learn it lost leadership
    if (c.pausedUntil > s.tick) return;
    c.believesLeader = c === lead;
    if (c.believesLeader && !was) { s.stats.failovers++; emit(s, `${c.id} owns the lowest sequence node → becomes LEADER (epoch ${s.epoch})`, "ok"); }
  });
}

function removeZnode(s: ZState, c: Client, why: string) {
  if (c.seq == null) return;
  const list = holders(s);
  const idx = list.indexOf(c);
  emit(s, `${c.id}'s ephemeral znode deleted (${why})`, "warn");
  // who gets notified?
  const notified = s.watchMode === "parent" ? list.length - 1 : idx + 1 < list.length ? 1 : 0;
  s.stats.notifications += notified;
  emit(s, s.watchMode === "parent" ? `Watch on /election fired for ALL ${notified} waiting clients (herd effect): they all re-list children` : `Only the next client in line was watching it: ${notified} notification`, s.watchMode === "parent" ? "bad" : "ok");
  c.seq = null;
  if (idx === 0) s.epoch++;
  electClients(s);
}

function serverElection(s: ZState) {
  const sides: ("A" | "B")[] = s.partitioned ? ["A", "B"] : ["A"];
  const leaderUp = s.leader != null && s.servers.find((x) => x.id === s.leader)?.up;
  const leaderSide = s.servers.find((x) => x.id === s.leader)?.side;
  const leaderHasQuorum = leaderUp && sideHasQuorum(s, s.partitioned ? leaderSide! : "A");
  if (leaderHasQuorum) return;
  const winnerSide = sides.find((sd) => sideHasQuorum(s, sd));
  if (!winnerSide) {
    if (s.leader != null) emit(s, `No side has a quorum of ${quorum(s)} servers: the ensemble refuses writes (consistency over availability)`, "bad");
    s.leader = null; return;
  }
  const cand = reachable(s, winnerSide)[0];
  if (cand.id !== s.leader) { s.leader = cand.id; s.stats.elections++; emit(s, `ZAB leader election: server ${cand.id} elected with quorum on side ${winnerSide}`, "warn"); }
}

function step(s: ZState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  serverElection(s);
  // client heartbeats keep sessions alive; a paused client stops heartbeating
  s.clients.forEach((c) => {
    const canReach = sideHasQuorum(s, s.partitioned ? c.side : "A") && s.leader != null;
    if (c.alive && c.pausedUntil <= s.tick && canReach) c.lastBeat = s.tick;
    // dead, paused or cut-off clients stop heartbeating and their session expires
    if (c.seq != null && s.tick - c.lastBeat > s.sessionTimeout)
      removeZnode(s, c, !c.alive ? "process died, session expired" : c.pausedUntil > s.tick ? "session expired during a GC pause" : "session expired: lost contact with a quorum");
    if (!c.alive) { c.believesLeader = false; return; }
    if (c.pausedUntil === s.tick) {
      emit(s, `${c.id} wakes from its pause and still thinks it is leader${c.seq == null ? ", but its session is gone" : ""}`, c.seq == null ? "bad" : "info");
      if (c.believesLeader) writeAsLeader(s, c, c.seq == null ? s.epoch - 1 : s.epoch);
      electClients(s);
    }
  });
  // writes go through the leader and need quorum acks
  for (let i = 0; i < s.writeRate; i++) {
    if (s.leader != null) s.stats.writesOk++; else s.stats.writesRejected++;
  }
  const leaders = s.clients.filter((c) => c.alive && c.believesLeader);
  if (leaders.length > 1) { s.stats.splitBrain++; }
}

function writeAsLeader(s: ZState, c: Client, epoch: number) {
  if (s.fencing && epoch < s.storage.epoch) { emit(s, `Storage rejected ${c.id}'s write with stale epoch ${epoch} (current ${s.storage.epoch}): fencing prevented split brain`, "ok"); return; }
  if (epoch < s.storage.epoch) emit(s, `${c.id} wrote with a stale epoch and clobbered the real leader's data: SPLIT BRAIN`, "bad");
  s.storage = { epoch: Math.max(epoch, s.storage.epoch), writer: c.id };
}

const SCN: (Scenario & { setup: (s: ZState) => void })[] = [
  { id: "election", tag: "basics", title: "Leader election with ephemeral sequential nodes", watch: "Four services create /election/n_0000…n_0003. The lowest sequence is leader. At t4 the leader's process dies; its session expires and the next one takes over.", lesson: "Ephemeral nodes vanish with the session; the lowest sequence number wins. No custom consensus needed.", setup: (s) => { s.script.push({ at: 4, run: (x) => { x.clients[0].alive = false; emit(x, "svc-a process crashed", "bad"); } }); } },
  { id: "herd", tag: "scale", title: "Herd effect: everyone watches the parent", watch: "Clients watch /election itself. When the leader goes away, ALL waiters are notified and stampede the ensemble. Compare 'notifications' with the next scenario.", lesson: "Each waiter should watch only its predecessor (the classic ZooKeeper lock recipe).", setup: (s) => { s.watchMode = "parent"; ["svc-e", "svc-f", "svc-g", "svc-h"].forEach((id) => join(s, id)); s.script.push({ at: 3, run: (x) => { x.clients[0].alive = false; } }); s.script.push({ at: 11, run: (x) => { x.clients[1].alive = false; } }); } },
  { id: "predecessor", tag: "basics", title: "Watch the predecessor", watch: "Same 8 clients and failures, but each watches only the node just before it: one notification per change.", lesson: "O(1) notifications per change instead of O(n).", setup: (s) => { s.watchMode = "predecessor"; ["svc-e", "svc-f", "svc-g", "svc-h"].forEach((id) => join(s, id)); s.script.push({ at: 3, run: (x) => { x.clients[0].alive = false; } }); s.script.push({ at: 11, run: (x) => { x.clients[1].alive = false; } }); } },
  { id: "quorum", tag: "failure", title: "Losing quorum", watch: "Servers 4 and 5 die (t3): 3 of 5 remain, so still fine. Server 3 dies at t8: no quorum, and writes are rejected until it returns at t16.", lesson: "2f+1 servers tolerate f failures. Without a majority, ZooKeeper/etcd stops accepting writes rather than diverge.", setup: (s) => { s.script.push({ at: 3, run: (x) => { x.servers[3].up = false; x.servers[4].up = false; emit(x, "Servers 4 and 5 down", "bad"); } }); s.script.push({ at: 8, run: (x) => { x.servers[2].up = false; emit(x, "Server 3 down", "bad"); } }); s.script.push({ at: 16, run: (x) => { x.servers[2].up = true; emit(x, "Server 3 back", "ok"); } }); } },
  { id: "partition", tag: "failure", title: "Network partition: minority can't elect", watch: "The network splits 3 | 2 at t4. The majority side keeps (or elects) a leader; the minority side can't, so clients there lose their sessions instead of forming a second leader.", lesson: "Majority quorums make split-brain impossible inside the coordination service.", setup: (s) => { s.leader = 5; s.script.push({ at: 4, run: (x) => { x.partitioned = true; emit(x, "Network partition: servers {1,2,3} | {4,5}", "bad"); } }); s.script.push({ at: 18, run: (x) => { x.partitioned = false; emit(x, "Partition healed", "ok"); } }); } },
  { id: "gc", tag: "gotcha", title: "GC pause → two clients think they lead", watch: "The leader freezes for 8 ticks at t3. Its session expires, svc-b takes over and writes. When svc-a wakes it still believes it leads and writes. Fencing is OFF, so the stale write lands.", lesson: "A lease or session can't stop a paused process from acting. Use fencing (epoch / zxid / token) at the resource.", setup: (s) => { s.fencing = false; s.script.push({ at: 3, run: (x) => { x.clients[0].pausedUntil = 11; emit(x, "svc-a enters a long stop-the-world GC pause", "warn"); } }); s.script.push({ at: 9, run: (x) => { const l = x.clients.find((c) => c.believesLeader && c.pausedUntil <= x.tick); if (l) writeAsLeader(x, l, x.epoch); } }); } },
  { id: "gc-fenced", tag: "gotcha", title: "Same pause with epoch fencing", watch: "Identical timeline, but storage rejects writes carrying an older epoch, so svc-a's late write is refused.", lesson: "Pass the leader epoch with every write; storage keeps the highest epoch seen.", setup: (s) => { s.fencing = true; s.script.push({ at: 3, run: (x) => { x.clients[0].pausedUntil = 11; emit(x, "svc-a enters a long stop-the-world GC pause", "warn"); } }); s.script.push({ at: 9, run: (x) => { const l = x.clients.find((c) => c.believesLeader && c.pausedUntil <= x.tick); if (l) writeAsLeader(x, l, x.epoch); } }); } },
];

export function ZooKeeperPlayground() {
  const ref = useRef<ZState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: ZState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const leaders = s.clients.filter((c) => c.alive && c.believesLeader).map((c) => c.id);
  const metrics: Metric[] = [
    { label: "ensemble leader", value: s.leader ? `server ${s.leader}` : "NONE", tone: s.leader ? "ok" : "bad" },
    { label: "live servers / quorum", value: `${s.servers.filter((x) => x.up).length} / ${quorum(s)}` },
    { label: "writes ok / rejected", value: `${s.stats.writesOk} / ${s.stats.writesRejected}`, tone: s.stats.writesRejected ? "bad" : undefined },
    { label: "client leader(s)", value: leaders.join(", ") || "none", tone: leaders.length > 1 ? "bad" : "ok" },
    { label: "watch notifications", value: s.stats.notifications, tone: s.stats.notifications > 6 ? "bad" : undefined },
    { label: "split-brain ticks", value: s.stats.splitBrain, tone: s.stats.splitBrain ? "bad" : undefined },
    { label: "storage last writer", value: `${s.storage.writer} (epoch ${s.storage.epoch})` },
  ];
  const controls = (
    <>
      <G title="Ensemble">
        <div className="chips">{s.servers.map((x) => <button key={x.id} className={`pg-broker-btn ${x.up ? "is-up" : "is-down"}`} onClick={() => act((st) => { x.up = !x.up; emit(st, `Server ${x.id} ${x.up ? "up" : "down"}`, x.up ? "ok" : "bad"); })}>S{x.id} {x.up ? "●" : "✕"}</button>)}</div>
        <Toggle on={s.partitioned} label="Network partition (majority | minority)" onChange={(v) => act((x) => { x.partitioned = v; emit(x, v ? "Network partitioned" : "Partition healed", v ? "bad" : "ok"); })} />
        <label className="pg-slider">session timeout <input type="range" min={2} max={10} value={s.sessionTimeout} onChange={(e) => act((x) => { x.sessionTimeout = +e.target.value; })} /> <b>{s.sessionTimeout}</b></label>
      </G>
      <G title="Clients">
        <div className="pg-row"><span>watch</span><Seg value={s.watchMode} options={[["predecessor", "predecessor"], ["parent", "parent (herd)"]]} onChange={(v) => act((x) => { x.watchMode = v; })} /></div>
        <Toggle on={s.fencing} label="Storage enforces epoch fencing" onChange={(v) => act((x) => { x.fencing = v; })} />
        {s.clients.map((c) => (
          <div key={c.id} className="pg-row">
            <span>{c.id} {c.seq != null ? `n_${String(c.seq).padStart(4, "0")}` : "(no znode)"}</span>
            <span className="chips">
              <button className="btn btn-sm" disabled={!c.alive} onClick={() => act((x) => { c.alive = false; emit(x, `${c.id} crashed`, "bad"); })}>crash</button>
              <button className="btn btn-sm" disabled={!c.alive} onClick={() => act((x) => { c.pausedUntil = x.tick + 8; emit(x, `${c.id} GC pause (8 ticks)`, "warn"); })}>pause</button>
            </span>
          </div>
        ))}
        <button className="btn btn-sm" onClick={() => act((x) => join(x, `svc-${String.fromCharCode(97 + x.clients.length)}`))}>+ client</button>
      </G>
    </>
  );
  return (
    <Shell name="zookeeper" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="zk-ensemble">
        {(["A", "B"] as const).map((side) => (
          <div key={side} className={`zk-side ${s.partitioned ? "is-split" : ""}`}>
            {s.partitioned && <div className="small muted">side {side} · {sideHasQuorum(s, side) ? "has quorum" : "NO quorum"}</div>}
            <div className="chips">
              {s.servers.filter((x) => !s.partitioned || x.side === side).filter((x) => s.partitioned || side === "A").map((x) => (
                <span key={x.id} className={`zk-server ${!x.up ? "is-down" : x.id === s.leader ? "is-leader" : ""}`}>S{x.id}{x.id === s.leader ? " ★" : ""}</span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="panel-label">/election children (ephemeral sequential)</div>
      <div className="zk-tree">
        {holders(s).map((c, i, arr) => (
          <div key={c.id} className={`zk-znode ${c.believesLeader ? "is-leader" : ""}`}>
            <code>/election/n_{String(c.seq).padStart(4, "0")}</code>
            <span>{c.id}{c.pausedUntil > s.tick ? " ⏸ paused" : ""}{!c.alive ? " 💥" : ""}</span>
            <span className="small muted">{i === 0 ? "LEADER" : s.watchMode === "parent" ? "watches /election" : `watches n_${String(arr[i - 1].seq).padStart(4, "0")}`}</span>
          </div>
        ))}
        {s.clients.filter((c) => c.seq == null).map((c) => <div key={c.id} className={`zk-znode is-gone ${c.believesLeader ? "is-leader" : ""}`}><code>(session expired)</code><span>{c.id}{c.believesLeader ? " still thinks it's leader!" : ""}</span></div>)}
      </div>
    </Shell>
  );
}
