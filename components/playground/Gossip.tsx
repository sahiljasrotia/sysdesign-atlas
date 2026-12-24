"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Gossip membership & DHTs. 1 tick = 1 gossip round (1 s). 16 nodes. Every round each live node bumps its own
   heartbeat counter and exchanges its membership table with `fanout` random peers (push-pull): each side keeps
   the higher heartbeat per member. A member whose heartbeat hasn't advanced for `timeout` rounds is suspected,
   then declared dead (or declared dead at once without suspicion). Indirect probes ask 3 other nodes to reach a
   member before suspecting it. The same nodes form a hash ring (DHT): key placement, lookup routing and what a
   join moves are computed from real hashes of 10,000 keys. */

const N = 16;
type Status = "alive" | "suspect" | "dead";
interface St {
  tick: number; log: LogLine[]; seed: number;
  fanout: 1 | 2 | 3; timeout: 2 | 5; suspicion: boolean; indirect: boolean; lossy: boolean;
  routing: "finger" | "successor" | "full"; hashing: "vnodes" | "ring" | "mod";
  up: boolean[]; part: number[]; hb: number[][]; seen: number[][]; status: Status[][]; suspAt: number[][];
  ver: number[]; verAt: number; verDone: number;
  crashAt: number; crashed: number; detectedAt: number;
  falseDeaths: number; msgs: [number, number][]; observer: number;
  dht: { moved: number; maxAvg: number; hops: number; table: number } | null; joined: boolean;
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const fnv = (str: string) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; };
const grid = <T,>(v: T) => Array.from({ length: N }, () => Array.from({ length: N }, () => v));

function init(): St {
  return {
    tick: 0, log: [], seed: 9,
    fanout: 2, timeout: 5, suspicion: true, indirect: true, lossy: false,
    routing: "finger", hashing: "vnodes",
    up: Array(N).fill(true), part: Array(N).fill(0), hb: grid(0), seen: grid(0), status: grid<Status>("alive"), suspAt: grid(0),
    ver: Array(N).fill(1), verAt: 0, verDone: 0,
    crashAt: 0, crashed: -1, detectedAt: 0,
    falseDeaths: 0, msgs: [], observer: 0,
    dht: null, joined: false,
    script: [],
  };
}

const link = (s: St, a: number, b: number) => s.up[a] && s.up[b] && s.part[a] === s.part[b];

/* ── DHT maths on real hashes ── */
function dhtStats(routing: St["routing"], hashing: St["hashing"], join: boolean) {
  const keys = Array.from({ length: 10000 }, (_, i) => fnv(`key-${i}`));
  const vn = hashing === "vnodes" ? 64 : 1;
  const ringOf = (n: number) => { const pts: { h: number; node: number }[] = []; for (let i = 0; i < n; i++) for (let v = 0; v < vn; v++) pts.push({ h: fnv(`node-${i}#${v}`), node: i }); return pts.sort((a, b) => a.h - b.h); };
  const owner = (pts: { h: number; node: number }[], k: number) => { let lo = 0, hi = pts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].h < k) lo = m + 1; else hi = m; } return pts[lo % pts.length].node; };
  const place = (n: number) => (hashing === "mod" ? keys.map((k) => k % n) : (() => { const r = ringOf(n); return keys.map((k) => owner(r, k)); })());
  const a = place(N), b = place(N + 1);
  const moved = join ? a.filter((x, i) => x !== b[i]).length / keys.length : 0;
  const cur = join ? b : a, n = join ? N + 1 : N;
  const counts = Array(n).fill(0); cur.forEach((x) => counts[x]++);
  const maxAvg = Math.max(...counts) / (keys.length / n);
  // lookup hops at 1,000 nodes: successor pointers walk half the ring on average; fingers halve the distance per hop
  const hops = routing === "full" ? 1 : routing === "successor" ? 500 : Math.log2(1000) / 2;
  const table = routing === "full" ? 1000 : routing === "successor" ? 1 : Math.ceil(Math.log2(1000));
  return { moved, maxAvg, hops, table };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick;
  s.msgs = [];
  // heartbeats
  for (let i = 0; i < N; i++) if (s.up[i]) { s.hb[i][i] = t; s.seen[i][i] = t; s.status[i][i] = "alive"; }
  // gossip: push-pull with random peers that this node doesn't consider dead
  // rounds are synchronous: everyone sends what they knew at the start of the round
  const hb0 = s.hb.map((r) => r.slice()), ver0 = s.ver.slice();
  const merge = (from: number, to: number) => {
    for (let k = 0; k < N; k++) if (hb0[from][k] > s.hb[to][k]) { s.hb[to][k] = hb0[from][k]; s.seen[to][k] = t; if (s.status[to][k] !== "alive") s.status[to][k] = "alive"; }
    s.ver[to] = Math.max(s.ver[to], ver0[from]);
  };
  for (let i = 0; i < N; i++) {
    if (!s.up[i]) continue;
    // mostly gossip with members we think are alive; now and then retry one we think is dead (so partitions heal)
    const alive = Array.from({ length: N }, (_, k) => k).filter((k) => k !== i && s.status[i][k] !== "dead");
    const dead = Array.from({ length: N }, (_, k) => k).filter((k) => k !== i && s.status[i][k] === "dead");
    const cands = dead.length && rnd(s) < 0.3 ? [dead[Math.floor(rnd(s) * dead.length)], ...alive] : alive;
    for (let f = 0; f < s.fanout && cands.length; f++) {
      const j = cands.splice(Math.floor(rnd(s) * cands.length), 1)[0];
      if (!link(s, i, j)) continue;
      if (s.lossy && rnd(s) < 0.3) continue;
      s.msgs.push([i, j]);
      merge(i, j); merge(j, i);
    }
  }
  // failure detection, from every live node's point of view
  let fd = 0;
  for (let j = 0; j < N; j++) {
    if (!s.up[j]) continue;
    for (let k = 0; k < N; k++) {
      if (k === j) continue;
      const quiet = t - s.seen[j][k];
      if (s.status[j][k] === "alive" && quiet > s.timeout) {
        if (s.indirect) {
          // ask 3 others to ping k on our behalf
          let ok = false;
          for (let p = 0; p < 3; p++) { const m = Math.floor(rnd(s) * N); if (m !== j && m !== k && link(s, j, m) && link(s, m, k) && !(s.lossy && rnd(s) < 0.3)) ok = true; }
          if (ok) { s.seen[j][k] = t; continue; }
        }
        if (s.suspicion) { s.status[j][k] = "suspect"; s.suspAt[j][k] = t; }
        else s.status[j][k] = "dead";
      } else if (s.status[j][k] === "suspect" && t - s.suspAt[j][k] >= 3) s.status[j][k] = "dead";
      if (s.status[j][k] === "dead" && s.up[k] && s.part[j] === s.part[k]) fd++;
    }
  }
  if (fd > 0) { s.falseDeaths += fd; if (t % 3 === 0) emit(s, `${fd} false "dead" verdicts this round: healthy, reachable nodes declared dead because their heartbeats arrived late.`, "bad"); }
  // a crash: how long until every live node agrees?
  if (s.crashed >= 0 && !s.detectedAt) {
    const all = Array.from({ length: N }, (_, j) => j).filter((j) => s.up[j]).every((j) => s.status[j][s.crashed] === "dead");
    if (all) { s.detectedAt = t; emit(s, `Every live node now lists node ${s.crashed} as dead: detected ${t - s.crashAt} rounds after the crash.`, "ok"); }
  }
  // version spread
  if (s.verAt && !s.verDone && s.ver.every((v, i) => !s.up[i] || v >= 2)) { s.verDone = t; emit(s, `Config v2 reached all ${s.up.filter(Boolean).length} live nodes in ${t - s.verAt} rounds (fanout ${s.fanout}${s.lossy ? ", 30% message loss" : ""}).`, "ok"); }
  // partition views
  if (s.part.some((p) => p !== 0) && t % 4 === 0) { const a = s.part.filter((p) => p === 0).length; emit(s, `Network split ${a}/${N - a}: each side is declaring the other side dead. Gossip views disagree; only a quorum should make decisions.`, "warn"); }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });
const pushVersion = (x: St) => { x.ver[0] = 2; x.verAt = x.tick; x.verDone = 0; emit(x, "Node 0 learns config v2 (e.g. a new node joined, or a setting changed).", "info"); };
const crash = (x: St, n: number) => { x.up[n] = false; x.crashAt = x.tick; x.crashed = n; x.detectedAt = 0; emit(x, `Node ${n} crashes.`, "warn"); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "spread", tag: "basics", title: "How fast gossip spreads",
    watch: "At t3 node 0 learns a new config version (v2). Every round, each node swaps state with 2 random peers. Because each exchange goes both ways (push-pull), the number of nodes that know roughly triples per round: all 16 have it within 2–3 rounds. Spread time grows with log(N): 1,000 nodes need only about 6–8 rounds.",
    lesson: "Epidemic spread reaches everyone in O(log N) rounds with constant work per node.",
    setup: (s) => { at(s, 3, pushVersion); },
  },
  {
    id: "lossy", tag: "scale", title: "Fanout and a lossy network",
    watch: "Fanout 1 and 30% of messages are lost. v2 starts at node 0 at t3 and spreads noticeably slower: about 5 rounds instead of 2, with stragglers on v1 for a while. At t15 fanout goes to 3 and a second version is pushed: convergence is quick again despite the loss.",
    lesson: "Gossip tolerates loss through redundancy; fanout trades bandwidth for speed and reliability.",
    setup: (s) => { s.fanout = 1; s.lossy = true; at(s, 3, pushVersion); at(s, 15, (x) => { x.fanout = 3; x.ver = x.ver.map(() => 1); pushVersion(x); emit(x, "Fanout raised to 3.", "ok"); }); },
  },
  {
    id: "detect", tag: "basics", title: "Detecting a crash",
    watch: "At t6 node 7 crashes. Its heartbeat stops advancing; after 5 quiet rounds each node asks 3 others to reach it (indirect probes), then marks it suspect, and 3 rounds later dead. Watch node 0's view of node 7 go amber, then red, and see the detection time in the metrics.",
    lesson: "Heartbeat gossip + timeouts + suspicion give eventually-consistent failure detection with no central monitor.",
    setup: (s) => { at(s, 6, (x) => crash(x, 7)); },
  },
  {
    id: "false", tag: "failure", title: "False positives on a bad network",
    watch: "A 2-round timeout, no suspicion phase, no indirect probes, and 30% message loss. Healthy nodes' heartbeats often arrive late, so nodes keep declaring each other dead and then alive again (false dead verdicts climb). Anything that rebalances on membership changes would thrash. At t15: 5-round timeout, suspicion before death, and indirect probes.",
    lesson: "Tune detectors for the network you have: suspicion, indirect probes (SWIM) or phi-accrual, not a hair-trigger timeout.",
    setup: (s) => { s.timeout = 2; s.suspicion = false; s.indirect = false; s.lossy = true; fix(s, 15, (x) => { x.timeout = 5; x.suspicion = true; x.indirect = true; for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) if (x.status[j][k] === "dead" && x.up[k]) { x.status[j][k] = "alive"; x.seen[j][k] = x.tick; } emit(x, "Timeout 5 rounds, suspicion phase, indirect probes via 3 peers.", "ok"); }); },
  },
  {
    id: "split", tag: "failure", title: "A network partition",
    watch: "At t5 the network splits nodes 0–7 from 8–15. Gossip can't cross, so each half declares the other half dead: two different views of the cluster, both 'correct' from inside. At t16 the split heals; the higher heartbeats flow across and everyone is alive again within a few rounds.",
    lesson: "Gossip membership is eventually consistent and can disagree; use quorums/consensus for decisions like leadership.",
    setup: (s) => { at(s, 5, (x) => { x.part = x.part.map((_, i) => (i < 8 ? 0 : 1)); emit(x, "Network partition: 0–7 | 8–15.", "warn"); }); at(s, 16, (x) => { x.part = x.part.map(() => 0); emit(x, "Partition healed.", "ok"); }); },
  },
  {
    id: "routing", tag: "scale", title: "Finding a key: routing tables",
    watch: "Each node owns the keys between its predecessor and itself on the hash ring. To find a key, a node must reach its owner. With only successor pointers, a lookup walks around the ring: ~500 hops at 1,000 nodes. With a finger table (pointers to nodes 1, 2, 4, 8… positions away) each hop halves the distance: ~5 hops with a 10-entry table. With full membership (Dynamo, Cassandra) it's 1 hop, but every node tracks every other via gossip. Switch Routing and compare the DHT cards.",
    lesson: "DHT routing trades table size for hops: O(1) with full membership, O(log N) with fingers.",
    setup: (s) => { s.routing = "successor"; },
  },
  {
    id: "join", tag: "scale", title: "Adding a node: what moves",
    watch: "Press 'Add node 16' (or wait for t5). With hash mod N, changing N from 16 to 17 moves about 94% of all keys to a different node. With a consistent-hash ring and one token per node, only the new node's slice moves, but slices are very uneven: here the newcomer happens to take ~20%, and the busiest node holds over 3× the average. With 64 virtual nodes per node, ~6% moves, taken evenly from everyone, and load is close to even.",
    lesson: "Consistent hashing with virtual nodes: minimal movement on membership change and even load.",
    setup: (s) => { s.hashing = "mod"; at(s, 5, (x) => { x.joined = true; emit(x, "Node 16 joins the ring.", "info"); }); },
  },
];

export function GossipPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${N} nodes gossiping once per second.`, "ok");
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
    Object.assign(n, { fanout: o.fanout, timeout: o.timeout, suspicion: o.suspicion, indirect: o.indirect, lossy: o.lossy, routing: o.routing, hashing: o.hashing });
    hello(n); ref.current = n; force();
  };

  const d = dhtStats(s.routing, s.hashing, s.joined);
  const obs = s.observer;
  const live = s.up.filter(Boolean).length;
  const v2 = s.ver.filter((v, i) => s.up[i] && v >= 2).length;
  const metrics: Metric[] = [
    { label: "nodes with v2", value: s.verAt ? `${v2} / ${live}` : "-", tone: s.verAt && !s.verDone ? "accent" : "ok" },
    { label: "rounds to converge", value: s.verDone ? s.verDone - s.verAt : s.verAt ? "…" : "-", tone: "accent" },
    { label: "crash detected after", value: s.crashed < 0 ? "-" : s.detectedAt ? `${s.detectedAt - s.crashAt} rounds` : "…", tone: "accent" },
    { label: "false dead verdicts", value: s.falseDeaths.toLocaleString(), tone: s.falseDeaths ? "bad" : "ok" },
    { label: "lookup hops (1,000 nodes)", value: d.hops < 10 ? d.hops.toFixed(1) : Math.round(d.hops), tone: d.hops > 20 ? "bad" : "ok" },
    { label: "routing table size", value: d.table.toLocaleString(), tone: "accent" },
    { label: "keys moved on join", value: s.joined ? `${(d.moved * 100).toFixed(1)}%` : "-", tone: d.moved > 0.2 ? "bad" : "ok" },
    { label: "busiest node vs avg", value: `${d.maxAvg.toFixed(2)}×`, tone: d.maxAvg > 1.5 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Gossip & detection">
        <Seg value={String(s.fanout) as "1" | "2" | "3"} options={[["1", "fanout 1"], ["2", "fanout 2"], ["3", "fanout 3"]]} onChange={(v) => act((x) => { x.fanout = Number(v) as 1 | 2 | 3; })} />
        <Seg value={String(s.timeout) as "2" | "5"} options={[["5", "timeout 5 rounds"], ["2", "timeout 2 rounds"]]} onChange={(v) => act((x) => { x.timeout = v === "2" ? 2 : 5; })} />
        <Toggle on={s.suspicion} label="Suspect before declaring dead" onChange={(v) => act((x) => { x.suspicion = v; })} />
        <Toggle on={s.indirect} label="Indirect probes (SWIM)" onChange={(v) => act((x) => { x.indirect = v; })} />
        <Toggle on={s.lossy} label="Lossy network (30% drops)" onChange={(v) => act((x) => { x.lossy = v; })} />
      </G>
      <G title="Hash ring (DHT)">
        <Seg value={s.routing} options={[["finger", "finger table"], ["successor", "successor only"], ["full", "full membership"]]} onChange={(v) => act((x) => { x.routing = v; })} />
        <Seg value={s.hashing} options={[["vnodes", "ring + 64 vnodes"], ["ring", "ring, 1 token/node"], ["mod", "hash mod N"]]} onChange={(v) => act((x) => { x.hashing = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act(pushVersion)}>Push config v2</button>
          <button className="btn" onClick={() => act((x) => { const c = [3, 7, 11, 13].find((k) => x.up[k]); if (c !== undefined) crash(x, c); })}>Crash a node</button>
          <button className="btn" onClick={() => act((x) => { const split = x.part.some((p) => p); x.part = x.part.map((_, i) => (split ? 0 : i < 8 ? 0 : 1)); })}>{s.part.some((p) => p) ? "Heal partition" : "Partition 8 | 8"}</button>
          <button className="btn" onClick={() => act((x) => { x.joined = !x.joined; })}>{s.joined ? "Remove node 16" : "Add node 16"}</button>
        </div>
      </G>
    </>
  );

  const R = 70, C = 90;
  const pos = (i: number) => { const a = (i / N) * Math.PI * 2 - Math.PI / 2; return [C + R * Math.cos(a), C + R * Math.sin(a)]; };
  const col = (i: number) => {
    if (!s.up[i]) return "var(--muted, #888)";
    const st = s.status[obs][i];
    return st === "dead" ? "var(--bad, #dc2626)" : st === "suspect" ? "#d97706" : "var(--ok, #16a34a)";
  };
  return (
    <Shell name="gossip" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-grid cols-3">
        <div className="sim-card" style={{ gridColumn: "span 2" }}>
          <span className="sim-card-head"><b>Ring: node {obs}&apos;s view</b><span className="sim-tag">click a node to see its view</span></span>
          <svg viewBox="0 0 180 180" style={{ width: "100%", maxHeight: 260 }}>
            {s.msgs.map(([a, b], k) => { const [x1, y1] = pos(a), [x2, y2] = pos(b); return <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--accent, #6366f1)" strokeOpacity={0.25} strokeWidth={0.8} />; })}
            {s.part.some((p) => p) && <line x1={C} y1={4} x2={C} y2={176} stroke="var(--bad, #dc2626)" strokeDasharray="3 3" strokeWidth={1} />}
            {Array.from({ length: N }, (_, i) => { const [x, y] = pos(i); return (
              <g key={i} onClick={() => act((z) => { z.observer = i; })} style={{ cursor: "pointer" }}>
                <circle cx={x} cy={y} r={i === obs ? 9 : 7.5} fill={col(i)} stroke={s.ver[i] >= 2 ? "var(--accent, #6366f1)" : "transparent"} strokeWidth={2.5} />
                <text x={x} y={y + 2.5} fontSize={7} textAnchor="middle" fill="#fff">{i}</text>
              </g>
            ); })}
            <text x={C} y={C - 4} fontSize={7} textAnchor="middle" fill="var(--muted, #888)">green alive · amber suspect</text>
            <text x={C} y={C + 6} fontSize={7} textAnchor="middle" fill="var(--muted, #888)">red dead · ring = has v2</text>
          </svg>
        </div>
        <div className="sim-card">
          <span className="sim-card-head"><b>DHT</b><span className="sim-tag">{s.hashing === "mod" ? "mod N" : s.hashing === "ring" ? "ring" : "vnodes"}</span></span>
          <span className="small muted">Lookup: {s.routing === "full" ? "1 hop, but every node tracks all 1,000" : s.routing === "successor" ? "walk successors: ~N/2 hops" : "fingers 1, 2, 4, 8…: ~½·log₂N hops"}</span>
          <span className="small muted">Join: {s.joined ? `${(d.moved * 100).toFixed(1)}% of 10,000 keys moved` : "press Add node 16"}</span>
          <span className={`sim-bar ${d.maxAvg > 1.5 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (d.maxAvg / 3) * 100)}%` }} /><em>busiest node {d.maxAvg.toFixed(2)}× avg</em></span>
        </div>
      </div>
    </Shell>
  );
}

export const __gossip = { init, step, SCN, dhtStats };
