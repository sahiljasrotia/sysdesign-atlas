"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Slider, Stat, Hint, PALETTE, hash, bytes, fmt } from "./ui";

/* ───────── Consistent hashing ring ───────── */
const NODE_NAMES = ["A", "B", "C", "D", "E", "F"];
const KEYS = Array.from({ length: 36 }, (_, i) => `user:${i * 7 + 3}`);

function owners(nodes: string[], vnodes: number) {
  const ring = nodes
    .flatMap((n) => Array.from({ length: vnodes }, (_, i) => ({ n, a: (hash(`${n}#${i}`) % 3600) / 10 })))
    .sort((x, y) => x.a - y.a);
  const own = (a: number) => (ring.find((v) => v.a >= a) ?? ring[0]).n;
  return { ring, map: Object.fromEntries(KEYS.map((k) => [k, own((hash(k) % 3600) / 10)])) as Record<string, string> };
}

export function HashRing() {
  const [count, setCount] = useState(3);
  const [vnodes, setVnodes] = useState(3);
  const [prevCount, setPrevCount] = useState(3);
  const nodes = NODE_NAMES.slice(0, count);
  const { ring, map } = useMemo(() => owners(nodes, vnodes), [count, vnodes]); // eslint-disable-line
  const prev = useMemo(() => owners(NODE_NAMES.slice(0, prevCount), vnodes).map, [prevCount, vnodes]);
  const moved = KEYS.filter((k) => prev[k] !== map[k]);
  const modMoved = KEYS.filter((k) => hash(k) % prevCount !== hash(k) % count).length;
  const load = nodes.map((n) => KEYS.filter((k) => map[k] === n).length);
  const R = 130, C = 160;
  const pt = (deg: number, r: number) => ({ x: C + r * Math.sin((deg * Math.PI) / 180), y: C - r * Math.cos((deg * Math.PI) / 180) });
  const change = (n: number) => {
    setPrevCount(count);
    setCount(n);
  };

  return (
    <div className="widget">
      <div className="w-row">
        <svg viewBox="0 0 320 320" className="w-svg" style={{ maxWidth: 320 }}>
          <circle cx={C} cy={C} r={R} className="w-ring" />
          {KEYS.map((k) => {
            const p = pt((hash(k) % 3600) / 10, R - 22);
            const isMoved = moved.includes(k) && prevCount !== count;
            return (
              <rect key={k} x={p.x - 5} y={p.y - 5} width={10} height={10} rx={2}
                fill={PALETTE[NODE_NAMES.indexOf(map[k])]} className={isMoved ? "w-moved" : ""}>
                <title>{`${k} → node ${map[k]}`}</title>
              </rect>
            );
          })}
          {ring.map((v, i) => {
            const p = pt(v.a, R);
            return (
              <g key={i}>
                <circle cx={p.x} cy={p.y} r={10} fill={PALETTE[NODE_NAMES.indexOf(v.n)]} stroke="var(--panel)" strokeWidth={2} />
                <text x={p.x} y={p.y + 4} textAnchor="middle" className="w-node-txt">{v.n}</text>
              </g>
            );
          })}
          <text x={C} y={C - 4} textAnchor="middle" className="w-center-big">{count} nodes</text>
          <text x={C} y={C + 16} textAnchor="middle" className="w-center-small">{vnodes} vnode(s) each</text>
        </svg>
        <div className="w-col">
          <div className="chips">
            <button className="btn" disabled={count >= 6} onClick={() => change(count + 1)}>+ Add node</button>
            <button className="btn" disabled={count <= 1} onClick={() => change(count - 1)}>− Remove node</button>
          </div>
          <Slider label="Virtual nodes per server" value={vnodes} min={1} max={12} onChange={(v) => { setVnodes(v); setPrevCount(count); }} />
          <div className="w-stats">
            <Stat label="keys moved (ring)" value={prevCount === count ? "—" : `${moved.length}/${KEYS.length}`} tone="ok" />
            <Stat label="would move with hash % N" value={prevCount === count ? "—" : `${modMoved}/${KEYS.length}`} tone="bad" />
          </div>
          <div className="w-bars">
            {nodes.map((n, i) => (
              <div key={n} className="w-bar-row">
                <span style={{ color: PALETTE[i] }}>■ {n}</span>
                <div className="w-bar"><div style={{ width: `${(load[i] / KEYS.length) * 100 * (count / 2)}%`, background: PALETTE[i] }} /></div>
                <span className="small">{load[i]} keys</span>
              </div>
            ))}
          </div>
          <Hint>Add a node: only keys between the new vnode and its predecessor move (pulsing squares). Raise vnodes to even out the load bars.</Hint>
        </div>
      </div>
    </div>
  );
}

/* ───────── Quorum (N, W, R) ───────── */
export function QuorumSim() {
  const [n, setN] = useState(3);
  const [w, setW] = useState(2);
  const [r, setR] = useState(2);
  const W = Math.min(w, n), Rr = Math.min(r, n);
  const strong = W + Rr > n;
  return (
    <div className="widget">
      <div className="w-sliders">
        <Slider label="N replicas" value={n} min={1} max={7} onChange={setN} />
        <Slider label="W write acks" value={W} min={1} max={n} onChange={setW} />
        <Slider label="R read replicas" value={Rr} min={1} max={n} onChange={setR} />
      </div>
      <div className="w-replicas">
        {Array.from({ length: n }, (_, i) => {
          const written = i < W;
          const read = i >= n - Rr;
          return (
            <div key={i} className={`w-replica ${written ? "is-new" : ""} ${read ? "is-read" : ""}`}>
              <div className="w-replica-v">{written ? "v2" : "v1"}</div>
              <div className="small">replica {i + 1}</div>
              <div className="w-replica-tags">
                {written && <span className="w-tag-w">write</span>}
                {read && <span className="w-tag-r">read</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="w-stats">
        <Stat label="R + W vs N" value={`${W + Rr} ${strong ? ">" : "≤"} ${n}`} tone={strong ? "ok" : "bad"} />
        <Stat label="worst-case read returns" value={strong ? "v2 ✓" : "stale v1 ✗"} tone={strong ? "ok" : "bad"} />
        <Stat label="writes survive" value={`${n - W} down`} />
        <Stat label="reads survive" value={`${n - Rr} down`} />
      </div>
      <Hint>The read set is placed as far from the write set as possible (worst case). Only when R + W &gt; N do they always overlap — that is why N=3, W=2, R=2 is the classic default.</Hint>
    </div>
  );
}

/* ───────── Token bucket ───────── */
export function TokenBucket() {
  const [cap, setCap] = useState(10);
  const [rate, setRate] = useState(2);
  const [tokens, setTokens] = useState(10);
  const [log, setLog] = useState<boolean[]>([]);
  const [auto, setAuto] = useState(0);
  const tok = useRef(tokens);
  tok.current = tokens;

  useEffect(() => {
    const t = setInterval(() => setTokens((x) => Math.min(cap, x + rate / 10)), 100);
    return () => clearInterval(t);
  }, [cap, rate]);

  const send = (k = 1) => {
    let t = tok.current;
    const res: boolean[] = [];
    for (let i = 0; i < k; i++) {
      if (t >= 1) { t -= 1; res.push(true); } else res.push(false);
    }
    setTokens(t);
    setLog((l) => [...l, ...res].slice(-48));
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => sendRef.current(1), 1000 / auto);
    return () => clearInterval(t);
  }, [auto]);

  const ok = log.filter(Boolean).length;
  const pct = (tokens / cap) * 100;
  return (
    <div className="widget">
      <div className="w-row">
        <div className="w-bucket">
          <div className="w-bucket-fill" style={{ height: `${pct}%` }} />
          <div className="w-bucket-label">
            <b>{tokens.toFixed(1)}</b>
            <span className="small">/ {cap} tokens</span>
          </div>
          <div className="w-drip">+{rate}/s</div>
        </div>
        <div className="w-col">
          <div className="w-sliders">
            <Slider label="Capacity (burst)" value={cap} min={1} max={30} onChange={(v) => { setCap(v); setTokens((t) => Math.min(v, t)); }} />
            <Slider label="Refill rate" value={rate} min={0.5} max={10} step={0.5} onChange={setRate} suffix="/s" />
            <Slider label="Auto traffic" value={auto} min={0} max={15} onChange={setAuto} suffix=" req/s" />
          </div>
          <div className="chips">
            <button className="btn btn-primary" onClick={() => send(1)}>Send 1 request</button>
            <button className="btn" onClick={() => send(10)}>Burst × 10</button>
            <button className="btn btn-ghost" onClick={() => setLog([])}>Clear</button>
          </div>
        </div>
      </div>
      <div className="w-log">
        {log.map((x, i) => (
          <span key={i} className={x ? "w-ok-tick" : "w-bad-tick"} title={x ? "200 OK" : "429"} />
        ))}
      </div>
      <div className="w-stats">
        <Stat label="allowed (200)" value={ok} tone="ok" />
        <Stat label="rejected (429)" value={log.length - ok} tone="bad" />
      </div>
      <Hint>Bursts up to the capacity pass instantly; sustained traffic above the refill rate gets 429s. Set auto traffic above the refill rate and watch the bucket drain.</Hint>
    </div>
  );
}

/* ───────── Load balancer algorithms ───────── */
type Algo = "Round robin" | "Random" | "Least connections" | "Power of two choices";
interface Req { s: number; left: number }

export function LoadBalancerSim() {
  const [algo, setAlgo] = useState<Algo>("Round robin");
  const [running, setRunning] = useState(false);
  const [state, setState] = useState({ reqs: [] as Req[], handled: [0, 0, 0, 0], peak: [0, 0, 0, 0], rr: 0, t: 0 });
  const SLOW = 1; // server 2 is 3× slower

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setState((st) => {
        const active = [0, 1, 2, 3].map((s) => st.reqs.filter((r) => r.s === s).length);
        const reqs = st.reqs.map((r) => ({ ...r, left: r.left - 1 })).filter((r) => r.left > 0);
        let rr = st.rr;
        const handled = [...st.handled];
        for (let k = 0; k < 2; k++) {
          let s = 0;
          const cur = [0, 1, 2, 3].map((x) => reqs.filter((r) => r.s === x).length);
          if (algo === "Round robin") s = rr++ % 4;
          else if (algo === "Random") s = Math.floor(Math.random() * 4);
          else if (algo === "Least connections") s = cur.indexOf(Math.min(...cur));
          else {
            const a = Math.floor(Math.random() * 4);
            let b = Math.floor(Math.random() * 3);
            if (b >= a) b++;
            s = cur[a] <= cur[b] ? a : b;
          }
          const base = 3 + Math.floor(Math.random() * 6);
          reqs.push({ s, left: s === SLOW ? base * 3 : base });
          handled[s]++;
        }
        const now = [0, 1, 2, 3].map((x) => reqs.filter((r) => r.s === x).length);
        return { reqs, handled, rr, t: st.t + 1, peak: st.peak.map((p, i) => Math.max(p, now[i], active[i])) };
      });
    }, 120);
    return () => clearInterval(id);
  }, [running, algo]);

  useEffect(() => {
    if (state.t >= 150) setRunning(false);
  }, [state.t]);

  const reset = () => setState({ reqs: [], handled: [0, 0, 0, 0], peak: [0, 0, 0, 0], rr: 0, t: 0 });
  const active = [0, 1, 2, 3].map((s) => state.reqs.filter((r) => r.s === s).length);
  const maxBar = Math.max(12, ...state.peak);

  return (
    <div className="widget">
      <div className="chips">
        {(["Round robin", "Random", "Least connections", "Power of two choices"] as Algo[]).map((a) => (
          <button key={a} className={`chip-btn ${algo === a ? "is-active" : ""}`} onClick={() => { setAlgo(a); reset(); }}>{a}</button>
        ))}
      </div>
      <div className="w-servers">
        {active.map((a, i) => (
          <div key={i} className="w-server">
            <div className="w-server-bar">
              <div style={{ height: `${(a / maxBar) * 100}%`, background: i === SLOW ? "var(--accent)" : "var(--ok)" }} />
              <div className="w-peak" style={{ bottom: `${(state.peak[i] / maxBar) * 100}%` }} title="peak" />
            </div>
            <b>{a}</b>
            <span className="small">Server {i + 1}{i === SLOW ? " 🐢" : ""}</span>
            <span className="small muted">{state.handled[i]} total · peak {state.peak[i]}</span>
          </div>
        ))}
      </div>
      <div className="chips">
        <button className="btn btn-primary" onClick={() => { if (state.t >= 150) reset(); setRunning((r) => !r); }}>
          {running ? "Pause" : "▶ Run traffic"}
        </button>
        <button className="btn btn-ghost" onClick={() => { setRunning(false); reset(); }}>Reset</button>
        <span className="small muted">tick {state.t}/150</span>
      </div>
      <Hint>Server 2 is 3× slower. Round robin and random keep sending it equal traffic, so its queue (and your p99) explodes. Least-connections and power-of-two-choices adapt.</Hint>
    </div>
  );
}

/* ───────── Kafka partitions & consumer groups ───────── */
const KAFKA_KEYS = ["order-1", "order-2", "order-3", "order-4", "order-5", "order-6"];

export function KafkaSim() {
  const [parts, setParts] = useState(4);
  const [consumers, setConsumers] = useState(2);
  const [logs, setLogs] = useState<string[][]>(() => Array.from({ length: 6 }, () => []));
  const [offsets, setOffsets] = useState<number[]>(() => Array(6).fill(0));
  const [n, setN] = useState(0);

  const produce = (k: number) => {
    setLogs((ls) => {
      const next = ls.map((l) => [...l]);
      for (let i = 0; i < k; i++) {
        const key = KAFKA_KEYS[Math.floor(Math.random() * KAFKA_KEYS.length)];
        next[hash(key) % parts].push(key);
      }
      return next;
    });
    setN((x) => x + k);
  };
  const consume = () =>
    setOffsets((o) => o.map((v, p) => (p < parts ? Math.min(logs[p].length, v + 1) : v)));
  const reset = (p = parts) => {
    setLogs(Array.from({ length: 6 }, () => []));
    setOffsets(Array(6).fill(0));
    setN(0);
    setParts(p);
  };
  const owner = (p: number) => p % consumers;

  return (
    <div className="widget">
      <div className="w-sliders">
        <Slider label="Partitions" value={parts} min={1} max={6} onChange={(v) => reset(v)} />
        <Slider label="Consumers in group" value={consumers} min={1} max={6} onChange={setConsumers} />
      </div>
      <div className="w-lanes">
        {Array.from({ length: parts }, (_, p) => (
          <div key={p} className="w-lane">
            <div className="w-lane-head">
              <b>P{p}</b>
              <span className="w-consumer" style={{ background: PALETTE[owner(p) + 1] }}>C{owner(p) + 1}</span>
              <span className="small muted">lag {logs[p].length - offsets[p]}</span>
            </div>
            <div className="w-lane-msgs">
              {logs[p].slice(-14).map((k, i, arr) => {
                const idx = logs[p].length - arr.length + i;
                return (
                  <span key={i} className={`w-msg ${idx < offsets[p] ? "is-consumed" : ""}`} style={{ borderColor: PALETTE[KAFKA_KEYS.indexOf(k) % PALETTE.length] }} title={`${k} @ offset ${idx}`}>
                    {k.split("-")[1]}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {consumers > parts && (
        <div className="w-warn">⚠ {consumers - parts} consumer(s) idle — a group can't have more active consumers than partitions.</div>
      )}
      <div className="chips">
        <button className="btn btn-primary" onClick={() => produce(1)}>Produce 1</button>
        <button className="btn" onClick={() => produce(10)}>Produce 10</button>
        <button className="btn" onClick={consume}>Each consumer reads 1</button>
        <button className="btn btn-ghost" onClick={() => reset()}>Reset</button>
        <span className="small muted">{n} produced</span>
      </div>
      <Hint>The same key (number) always lands in the same partition, so per-order ordering holds. Throughput scales with partitions, not with extra consumers.</Hint>
    </div>
  );
}

/* ───────── Saga ───────── */
const SAGA = [
  ["Create order", "Cancel order"],
  ["Reserve inventory", "Release inventory"],
  ["Charge payment", "Refund payment"],
  ["Book shipping", "Cancel shipment"],
  ["Confirm order", ""],
];

export function SagaSim() {
  const [failAt, setFailAt] = useState(3);
  const [st, setSt] = useState<string[]>(Array(SAGA.length).fill("pending"));
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    const s = Array(SAGA.length).fill("pending");
    setSt([...s]);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let failed = -1;
    for (let i = 0; i < SAGA.length; i++) {
      s[i] = "running"; setSt([...s]); await sleep(500);
      if (i === failAt) { s[i] = "failed"; setSt([...s]); failed = i; break; }
      s[i] = "done"; setSt([...s]);
    }
    if (failed >= 0) {
      await sleep(400);
      for (let j = failed - 1; j >= 0; j--) {
        s[j] = "compensating"; setSt([...s]); await sleep(500);
        s[j] = "compensated"; setSt([...s]);
      }
    }
    setRunning(false);
  };

  return (
    <div className="widget">
      <div className="chips">
        <span className="small muted">Fail at:</span>
        {[-1, 1, 2, 3, 4].map((f) => (
          <button key={f} disabled={running} className={`chip-btn ${failAt === f ? "is-active" : ""}`} onClick={() => setFailAt(f)}>
            {f < 0 ? "No failure" : SAGA[f][0]}
          </button>
        ))}
      </div>
      <ol className="w-saga">
        {SAGA.map(([fwd, comp], i) => (
          <li key={i} className={`w-saga-step is-${st[i]}`}>
            <span className="w-saga-num">{i + 1}</span>
            <div>
              <b>{fwd}</b>
              {comp && <div className="small muted">compensation: {comp}</div>}
            </div>
            <span className="w-saga-state">{st[i]}</span>
          </li>
        ))}
      </ol>
      <button className="btn btn-primary" disabled={running} onClick={run}>▶ Run saga</button>
      <Hint>No global lock and no 2PC: each step is a local transaction. When a step fails, completed steps are undone in reverse order with idempotent compensations.</Hint>
    </div>
  );
}

/* ───────── Raft leader election ───────── */
interface RNode { alive: boolean; log: number; voted?: boolean }

export function RaftSim() {
  const [nodes, setNodes] = useState<RNode[]>(() => Array.from({ length: 5 }, () => ({ alive: true, log: 0 })));
  const [leader, setLeader] = useState<number | null>(0);
  const [candidate, setCandidate] = useState<number | null>(null);
  const [term, setTerm] = useState(1);
  const [commit, setCommit] = useState(0);
  const [events, setEvents] = useState<string[]>(["Term 1: node 1 is leader"]);
  const log = (e: string) => setEvents((x) => [e, ...x].slice(0, 6));
  const alive = nodes.filter((n) => n.alive).length;
  const majority = 3;

  useEffect(() => {
    if (leader !== null && nodes[leader].alive) return;
    if (candidate !== null) return;
    const t = setTimeout(() => {
      const al = nodes.map((n, i) => (n.alive ? i : -1)).filter((i) => i >= 0);
      if (!al.length) return;
      const c = al.reduce((best, i) => (nodes[i].log > nodes[best].log ? i : best), al[Math.floor(Math.random() * al.length)]);
      setCandidate(c);
      setTerm((t) => t + 1);
      log(`Election timeout → node ${c + 1} becomes candidate (term ${term + 1})`);
      setTimeout(() => {
        setCandidate(null);
        if (al.length >= majority) {
          setLeader(c);
          log(`Node ${c + 1} won ${al.length}/5 votes → LEADER`);
        } else {
          setLeader(null);
          log(`Only ${al.length}/5 votes — no majority, cluster unavailable for writes`);
        }
      }, 1200);
    }, 900 + Math.random() * 600);
    return () => clearTimeout(t);
  }, [leader, nodes, candidate]); // eslint-disable-line

  const write = () => {
    if (leader === null || !nodes[leader].alive) return log("No leader — write rejected");
    const next = nodes.map((n) => (n.alive ? { ...n, log: nodes[leader].log + 1 } : n));
    setNodes(next);
    if (alive >= majority) {
      setCommit(nodes[leader].log + 1);
      log(`Entry ${nodes[leader].log + 1} replicated to ${alive}/5 → committed`);
    } else log(`Entry replicated to ${alive}/5 — NOT committed (needs 3)`);
  };

  const toggle = (i: number) => {
    const next = nodes.map((n, k) => (k === i ? { ...n, alive: !n.alive, log: !n.alive && leader !== null ? nodes[leader].log : n.log } : n));
    setNodes(next);
    log(`Node ${i + 1} ${nodes[i].alive ? "crashed" : "restarted and caught up"}`);
    if (i === leader && nodes[i].alive) setLeader(null);
  };

  return (
    <div className="widget">
      <div className="w-row">
        <svg viewBox="0 0 260 240" className="w-svg" style={{ maxWidth: 300 }}>
          {nodes.map((n, i) => {
            const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
            const x = 130 + 90 * Math.cos(a), y = 120 + 90 * Math.sin(a);
            const role = !n.alive ? "dead" : i === leader ? "leader" : i === candidate ? "candidate" : "follower";
            return (
              <g key={i} onClick={() => toggle(i)} style={{ cursor: "pointer" }}>
                {leader !== null && i !== leader && n.alive && nodes[leader].alive && (
                  <line x1={130 + 90 * Math.cos((leader / 5) * Math.PI * 2 - Math.PI / 2)} y1={120 + 90 * Math.sin((leader / 5) * Math.PI * 2 - Math.PI / 2)} x2={x} y2={y} className="w-heartbeat" />
                )}
                <circle cx={x} cy={y} r={28} className={`w-raft w-raft-${role}`} />
                <text x={x} y={y - 2} textAnchor="middle" className="w-node-txt2">N{i + 1}</text>
                <text x={x} y={y + 12} textAnchor="middle" className="w-node-sub">{role === "dead" ? "✕" : `log ${n.log}`}</text>
              </g>
            );
          })}
          <text x={130} y={116} textAnchor="middle" className="w-center-big">term {term}</text>
          <text x={130} y={134} textAnchor="middle" className="w-center-small">commit {commit}</text>
        </svg>
        <div className="w-col">
          <div className="chips">
            <button className="btn btn-primary" onClick={write}>Client write</button>
            <button className="btn" disabled={leader === null} onClick={() => leader !== null && toggle(leader)}>Kill leader</button>
          </div>
          <p className="small muted">Click any node to crash / restart it.</p>
          <ul className="w-events">
            {events.map((e, i) => <li key={i} className={i === 0 ? "strong" : "muted"}>{e}</li>)}
          </ul>
        </div>
      </div>
      <Hint>Kill the leader: after a randomized timeout a node with the most up-to-date log wins a majority. Kill 3 of 5 nodes and nothing can commit, because 2f+1 nodes tolerate only f failures.</Hint>
    </div>
  );
}

/* ───────── Availability calculator ───────── */
export function AvailabilityCalc() {
  const [parts, setParts] = useState([
    { name: "Load balancer", a: 99.99, k: 1 },
    { name: "App servers", a: 99.5, k: 3 },
    { name: "Database", a: 99.9, k: 1 },
    { name: "Cache", a: 99.9, k: 1 },
  ]);
  const comp = parts.map((p) => 1 - Math.pow(1 - p.a / 100, p.k));
  const total = comp.reduce((x, y) => x * y, 1);
  const down = (1 - total) * 365 * 24 * 60;
  const set = (i: number, f: Partial<(typeof parts)[0]>) => setParts(parts.map((p, k) => (k === i ? { ...p, ...f } : p)));

  return (
    <div className="widget">
      <div className="w-chain">
        {parts.map((p, i) => (
          <div key={i} className="w-chain-item">
            <b>{p.name}</b>
            <label className="small">
              availability
              <input type="number" step={0.01} min={90} max={99.999} value={p.a} onChange={(e) => set(i, { a: Number(e.target.value) })} />%
            </label>
            <Slider label="redundant copies" value={p.k} min={1} max={4} onChange={(k) => set(i, { k })} />
            <span className="small muted">→ {(comp[i] * 100).toFixed(4)}%</span>
          </div>
        ))}
      </div>
      <div className="w-stats">
        <Stat label="end-to-end (series)" value={`${(total * 100).toFixed(4)}%`} tone={total >= 0.9999 ? "ok" : total >= 0.999 ? "accent" : "bad"} />
        <Stat label="downtime / year" value={down > 120 ? `${(down / 60).toFixed(1)} h` : `${down.toFixed(0)} min`} />
        <Stat label="downtime / month" value={`${(down / 12).toFixed(0)} min`} />
      </div>
      <Hint>Dependencies in series multiply, so the chain is weaker than its weakest link. Redundancy (parallel copies) is how you claw nines back. Try giving the database 2 copies.</Hint>
    </div>
  );
}

/* ───────── Back-of-envelope ───────── */
const PRESETS = {
  "Twitter-like": { dau: 200, writes: 2, ratio: 100, size: 1, years: 5, repl: 3 },
  "URL shortener": { dau: 30, writes: 0.1, ratio: 100, size: 0.5, years: 5, repl: 3 },
  "Photo sharing": { dau: 500, writes: 1, ratio: 50, size: 500, years: 10, repl: 3 },
  "Chat": { dau: 500, writes: 40, ratio: 1, size: 0.1, years: 3, repl: 3 },
};

export function EstimateCalc() {
  const [v, setV] = useState(PRESETS["Twitter-like"]);
  const [peak, setPeak] = useState(3);
  const wps = (v.dau * 1e6 * v.writes) / 86400;
  const rps = wps * v.ratio;
  const storage = v.dau * 1e6 * v.writes * 365 * v.years * v.size * 1e3 * v.repl;
  const ingress = wps * v.size * 1e3;
  const egress = rps * v.size * 1e3;
  const cache = rps * 86400 * v.size * 1e3 * 0.2;
  const set = (k: keyof typeof v, x: number) => setV({ ...v, [k]: x });

  return (
    <div className="widget">
      <div className="chips">
        {Object.keys(PRESETS).map((p) => (
          <button key={p} className="chip-btn" onClick={() => setV(PRESETS[p as keyof typeof PRESETS])}>{p}</button>
        ))}
      </div>
      <div className="w-sliders w-grid2">
        <Slider label="Daily active users" value={v.dau} min={1} max={2000} onChange={(x) => set("dau", x)} suffix="M" />
        <Slider label="Writes per user / day" value={v.writes} min={0.1} max={50} step={0.1} onChange={(x) => set("writes", x)} />
        <Slider label="Read : write ratio" value={v.ratio} min={1} max={500} onChange={(x) => set("ratio", x)} suffix=":1" />
        <Slider label="Object size" value={v.size} min={0.1} max={2000} step={0.1} onChange={(x) => set("size", x)} suffix=" KB" />
        <Slider label="Retention" value={v.years} min={1} max={10} onChange={(x) => set("years", x)} suffix=" yr" />
        <Slider label="Peak factor" value={peak} min={1} max={10} onChange={setPeak} suffix="×" />
      </div>
      <div className="w-stats">
        <Stat label="write QPS (avg / peak)" value={`${fmt(wps)} / ${fmt(wps * peak)}`} />
        <Stat label="read QPS (avg / peak)" value={`${fmt(rps)} / ${fmt(rps * peak)}`} tone="accent" />
        <Stat label={`storage (${v.repl}× replicated)`} value={bytes(storage)} />
        <Stat label="ingress / egress" value={`${bytes(ingress)}/s · ${bytes(egress)}/s`} />
        <Stat label="cache (20% of daily reads)" value={bytes(cache)} />
      </div>
      <Hint>Ask yourself: does this fit on one Postgres box (~10K writes/s, a few TB)? If not, you know you need sharding before drawing anything.</Hint>
    </div>
  );
}
