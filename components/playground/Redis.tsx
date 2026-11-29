"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

type Policy = "noeviction" | "allkeys-lru" | "volatile-ttl";
type Dist = "uniform" | "zipf" | "hot";
type Persist = "none" | "rdb" | "aof";
interface Entry { v: number; exp: number; last: number }
interface Shard { id: number; masterUp: boolean; keys: Map<string, Entry>; replica: Map<string, Entry>; counter: number; replicaCounter: number; snapshot: { keys: Map<string, Entry>; counter: number } | null; ops: number; failover: number }
interface Lock { holder: string | null; token: number; exp: number }
interface RState {
  tick: number; shards: Shard[]; log: LogLine[];
  cfg: { maxKeys: number; policy: Policy; ttl: number; jitter: boolean; singleFlight: boolean; l1: boolean; invalidate: boolean; negCache: boolean; replicas: boolean; persist: Persist; capacity: number; replLag: number };
  traffic: { reads: number; writes: number; dist: Dist; keySpace: number; missingPct: number };
  db: Map<string, number>; loading: Map<string, number>; l1: Map<string, Entry>; neg: Map<string, number>;
  dbHistory: number[];
  stats: { hits: number; misses: number; dbReads: number; dbPeak: number; evictions: number; oom: number; stale: number; unavailable: number; lost: number; overloaded: number; coalesced: number; l1hits: number };
  lock: { lock: Lock; fencing: boolean; storageToken: number; value: string; events: string[]; paused: Record<string, number>; tokens: Record<string, number> };
  script: { at: number; run: (s: RState) => void }[];
}

const hashStr = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
const SLOTS = 16384;
const shardOf = (s: RState, key: string) => Math.floor(((hashStr(key) % SLOTS) / SLOTS) * s.shards.length);
const emit = (s: RState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 300) s.log.shift(); };

function newShard(id: number): Shard {
  return { id, masterUp: true, keys: new Map(), replica: new Map(), counter: 0, replicaCounter: 0, snapshot: null, ops: 0, failover: 0 };
}

function init(): RState {
  return {
    tick: 0, shards: [0, 1, 2].map(newShard), log: [{ t: 0, text: "3-shard Redis Cluster (each master has a replica) in front of a database. Cache-aside reads, delete-on-write.", kind: "ok" }],
    cfg: { maxKeys: 60, policy: "allkeys-lru", ttl: 25, jitter: true, singleFlight: false, l1: false, invalidate: true, negCache: false, replicas: true, persist: "rdb", capacity: 70, replLag: 3 },
    traffic: { reads: 40, writes: 3, dist: "zipf", keySpace: 150, missingPct: 0 },
    db: new Map(), loading: new Map(), l1: new Map(), neg: new Map(), dbHistory: [],
    stats: { hits: 0, misses: 0, dbReads: 0, dbPeak: 0, evictions: 0, oom: 0, stale: 0, unavailable: 0, lost: 0, overloaded: 0, coalesced: 0, l1hits: 0 },
    lock: { lock: { holder: null, token: 0, exp: 0 }, fencing: true, storageToken: 0, value: "–", events: [], paused: {}, tokens: {} },
    script: [],
  };
}

function pickKey(s: RState) {
  const { dist, keySpace, missingPct } = s.traffic;
  // Non-existent ids: deleted products / a buggy client retrying a bounded set of bad ids
  if (missingPct && Math.random() * 100 < missingPct) return `ghost:${Math.floor(Math.random() * 60)}`;
  if (dist === "hot" && Math.random() < 0.6) return "item:1";
  if (dist === "zipf") { const r = Math.random(); return `item:${1 + Math.floor(Math.pow(r, 2.2) * keySpace)}`; }
  return `item:${1 + Math.floor(Math.random() * keySpace)}`;
}

function ttlFor(s: RState) {
  const t = s.cfg.ttl;
  return s.cfg.jitter ? Math.round(t * (0.7 + Math.random() * 0.6)) : t;
}

function setKey(s: RState, sh: Shard, key: string, v: number) {
  if (!sh.keys.has(key) && sh.keys.size >= s.cfg.maxKeys) {
    if (s.cfg.policy === "noeviction") {
      s.stats.oom++;
      if (s.stats.oom % 40 === 1) emit(s, `Shard ${sh.id}: OOM command not allowed when used memory > maxmemory (noeviction)`, "bad");
      return false;
    }
    let victim: string | null = null; let best = Infinity;
    sh.keys.forEach((e, k) => { const score = s.cfg.policy === "allkeys-lru" ? e.last : e.exp; if (score < best) { best = score; victim = k; } });
    if (victim) { sh.keys.delete(victim); s.stats.evictions++; }
  }
  sh.keys.set(key, { v, exp: s.tick + ttlFor(s), last: s.tick });
  return true;
}

function read(s: RState, key: string, dbReads: { n: number }) {
  const dbv = s.db.get(key) ?? (key.startsWith("ghost") ? -1 : 0);
  if (s.cfg.l1) {
    const e = s.l1.get(key);
    if (e && e.exp > s.tick) { s.stats.l1hits++; s.stats.hits++; return; }
  }
  const sh = s.shards[shardOf(s, key)];
  if (!sh.masterUp) { s.stats.unavailable++; dbReads.n++; return; }
  sh.ops++;
  if (sh.ops > s.cfg.capacity) { s.stats.overloaded++; return; }
  if (s.cfg.negCache && s.neg.has(key) && s.neg.get(key)! > s.tick) { s.stats.hits++; return; }
  const e = sh.keys.get(key);
  if (e && e.exp > s.tick) {
    e.last = s.tick; s.stats.hits++;
    if (e.v < dbv) s.stats.stale++;
    if (s.cfg.l1) s.l1.set(key, { ...e, exp: Math.min(e.exp, s.tick + 3) });
    return;
  }
  if (e) sh.keys.delete(key);
  s.stats.misses++;
  if (s.cfg.singleFlight && s.loading.has(key)) { s.stats.coalesced++; return; }
  dbReads.n++;
  s.loading.set(key, s.tick + 2);
}

function step(s: RState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  s.shards.forEach((sh) => (sh.ops = 0));
  const dbReads = { n: 0 };
  // finish loads that started 2 ticks ago (DB latency)
  s.loading.forEach((until, key) => {
    if (until > s.tick) return;
    s.loading.delete(key);
    const sh = s.shards[shardOf(s, key)];
    if (!sh.masterUp) return;
    if (key.startsWith("ghost")) { if (s.cfg.negCache) s.neg.set(key, s.tick + 40); return; }
    setKey(s, sh, key, s.db.get(key) ?? 0);
  });
  for (let i = 0; i < s.traffic.reads; i++) read(s, pickKey(s), dbReads);
  for (let i = 0; i < s.traffic.writes; i++) {
    const key = pickKey(s);
    if (key.startsWith("ghost")) continue;
    s.db.set(key, (s.db.get(key) ?? 0) + 1);
    const sh = s.shards[shardOf(s, key)];
    if (s.cfg.invalidate && sh.masterUp) sh.keys.delete(key);
    s.l1.delete(key);
    // Redis-only data (e.g. a counter / leaderboard) acknowledged by the master
    if (sh.masterUp) sh.counter++;
  }
  // async replication + snapshots
  s.shards.forEach((sh) => {
    if (sh.failover > 0) {
      sh.failover--;
      if (sh.failover === 0) {
        const lost = sh.counter - sh.replicaCounter;
        sh.keys = new Map(sh.replica); sh.counter = sh.replicaCounter; sh.masterUp = true; s.stats.lost += lost;
        emit(s, `Shard ${sh.id}: replica PROMOTED to master. ${lost} acknowledged write(s) had not replicated yet and are LOST.`, lost ? "bad" : "warn");
      }
      return;
    }
    if (sh.masterUp && s.cfg.replicas && s.tick % s.cfg.replLag === 0) { sh.replica = new Map(sh.keys); sh.replicaCounter = sh.counter; }
    if (sh.masterUp && s.cfg.persist === "rdb" && s.tick % 10 === 0) sh.snapshot = { keys: new Map(sh.keys), counter: sh.counter };
    if (sh.masterUp && s.cfg.persist === "aof") sh.snapshot = { keys: new Map(sh.keys), counter: sh.counter };
    sh.keys.forEach((e, k) => { if (e.exp <= s.tick) sh.keys.delete(k); });
    if (sh.ops > s.cfg.capacity && s.tick % 5 === 0) emit(s, `Shard ${sh.id} is saturated: ${sh.ops} ops vs capacity ${s.cfg.capacity}; requests time out`, "bad");
  });
  s.stats.dbReads += dbReads.n;
  s.stats.dbPeak = Math.max(s.stats.dbPeak, dbReads.n);
  s.dbHistory.push(dbReads.n); if (s.dbHistory.length > 60) s.dbHistory.shift();
  if (dbReads.n > 30 && s.dbHistory.slice(-2, -1)[0] <= 30) emit(s, `Database spike: ${dbReads.n} reads this tick`, "bad");
  stepLock(s);
}

function killMaster(s: RState, sh: Shard) {
  if (!sh.masterUp) return;
  sh.masterUp = false;
  if (s.cfg.replicas) { sh.failover = 3; emit(s, `Shard ${sh.id}: master DOWN. Replica will be promoted after failure detection (3 ticks).`, "bad"); }
  else emit(s, `Shard ${sh.id}: master DOWN and there is no replica. Restart it to recover from persistence.`, "bad");
}

function restart(s: RState, sh: Shard) {
  const before = sh.counter;
  if (s.cfg.persist === "none" || !sh.snapshot) { sh.keys = new Map(); sh.counter = 0; }
  else { sh.keys = new Map(sh.snapshot.keys); sh.counter = sh.snapshot.counter; }
  sh.masterUp = true; sh.failover = 0;
  const lost = before - sh.counter; s.stats.lost += lost;
  emit(s, `Shard ${sh.id} restarted with persistence=${s.cfg.persist.toUpperCase()}: restored ${sh.keys.size} keys; ${lost} acknowledged write(s) LOST${s.cfg.persist === "none" ? " (cold cache: expect a DB stampede)" : ""}`, lost ? "bad" : "ok");
}

function preload(s: RState) {
  for (let i = 1; i <= s.traffic.keySpace; i++) {
    const key = `item:${i}`; const sh = s.shards[shardOf(s, key)];
    setKey(s, sh, key, s.db.get(key) ?? 0);
  }
  emit(s, `Cache warmed with ${s.traffic.keySpace} keys at the same moment (TTL ${s.cfg.ttl}${s.cfg.jitter ? " ± 30% jitter" : ", no jitter"})`, "info");
}

/* ───────── Lock lab ───────── */
function lockEvent(s: RState, t: string) { s.lock.events.unshift(`t${s.tick} ${t}`); s.lock.events = s.lock.events.slice(0, 8); }
function acquire(s: RState, who: string, ttl = 5) {
  const L = s.lock.lock;
  if (L.holder && L.exp > s.tick) { lockEvent(s, `${who}: SET lock NX PX → fail (held by ${L.holder})`); return; }
  L.holder = who; L.token++; L.exp = s.tick + ttl; s.lock.tokens[who] = L.token;
  lockEvent(s, `${who}: SET lock NX PX ${ttl} → OK, fencing token #${L.token}`);
  emit(s, `Lock acquired by worker ${who} (token ${L.token}, expires t${L.exp})`, "info");
}
function writeStorage(s: RState, who: string, token: number) {
  if (s.lock.fencing && token < s.lock.storageToken) {
    lockEvent(s, `${who}: write with token #${token} REJECTED (storage has seen #${s.lock.storageToken})`);
    emit(s, `Storage rejected worker ${who}'s stale write (token ${token} < ${s.lock.storageToken}): fencing works`, "ok");
    return;
  }
  const clobber = s.lock.storageToken > token;
  s.lock.storageToken = Math.max(s.lock.storageToken, token); s.lock.value = `written by ${who} (#${token})`;
  lockEvent(s, `${who}: write with token #${token} ACCEPTED`);
  if (clobber) emit(s, `Worker ${who} overwrote newer data with a stale lock: two holders, corrupted state`, "bad");
}
function stepLock(s: RState) {
  Object.entries(s.lock.paused).forEach(([who, until]) => {
    if (until === s.tick) { delete s.lock.paused[who]; lockEvent(s, `${who}: GC pause ends, still believes it holds the lock`); writeStorage(s, who, s.lock.tokens[who] ?? 0); }
  });
}

const SCN: (Scenario & { setup: (s: RState) => void })[] = [
  { id: "basics", tag: "basics", title: "Cache-aside warms up", watch: "Hit ratio climbs and the DB reads chart falls as the hot (zipf) keys get cached.", lesson: "Cache-aside: read cache → on miss read DB and populate. Most traffic hits a small hot set.", setup: () => {} },
  { id: "avalanche", tag: "failure", title: "TTL avalanche (no jitter)", watch: "All keys were cached at once with the same TTL; at t25 they expire together and the DB chart spikes. Then jitter is turned on at t40 and the next cycle is smooth.", lesson: "Add TTL jitter (±10–30%) so expirations spread out; refresh-ahead for critical keys.", setup: (s) => { s.cfg.jitter = false; s.traffic.dist = "uniform"; s.traffic.reads = 60; s.cfg.maxKeys = 80; preload(s); s.script.push({ at: 40, run: (x) => { x.cfg.jitter = true; emit(x, "TTL jitter enabled", "ok"); } }); } },
  { id: "stampede", tag: "failure", title: "Thundering herd on a hot key", watch: "60% of traffic hits item:1 with a 6-tick TTL. Each expiry sends dozens of concurrent misses to the DB. At t30 single-flight is enabled: one loader, everyone else waits ('coalesced').", lesson: "Use request coalescing / a short lock / stale-while-revalidate so one request rebuilds a hot key.", setup: (s) => { s.traffic.dist = "hot"; s.cfg.ttl = 6; s.cfg.jitter = false; s.cfg.capacity = 400; s.script.push({ at: 30, run: (x) => { x.cfg.singleFlight = true; emit(x, "Single-flight (request coalescing) enabled", "ok"); } }); } },
  { id: "hotkey", tag: "scale", title: "Hot key saturates one shard", watch: "item:1 lives on one shard, which exceeds its ops capacity ('overloaded' rises) while the others idle. At t20 an in-process L1 cache absorbs the hot reads.", lesson: "Sharding can't spread a single key. Use a local L1 cache, key replicas (item:1#0..n), or read from replicas.", setup: (s) => { s.traffic.dist = "hot"; s.traffic.reads = 150; s.cfg.capacity = 70; s.script.push({ at: 20, run: (x) => { x.cfg.l1 = true; emit(x, "In-process L1 cache enabled on app servers", "ok"); } }); } },
  { id: "oom", tag: "gotcha", title: "Memory full with noeviction", watch: "maxmemory is tiny and the policy is noeviction: new keys are rejected with OOM errors and the hit ratio stalls.", lesson: "For a cache, use allkeys-lru / allkeys-lfu. noeviction is for Redis-as-database where losing keys is worse than failing writes.", setup: (s) => { s.cfg.maxKeys = 15; s.cfg.policy = "noeviction"; s.traffic.dist = "uniform"; } },
  { id: "lru", tag: "scale", title: "Memory full with allkeys-lru", watch: "Same tiny memory, but LRU evicts cold keys: evictions rise, OOM stays 0 and the hot keys keep a decent hit ratio.", lesson: "Size memory for the working set; with skewed access, LRU/LFU keeps the right keys.", setup: (s) => { s.cfg.maxKeys = 15; s.cfg.policy = "allkeys-lru"; } },
  { id: "stale", tag: "gotcha", title: "Forgot to invalidate on write", watch: "Writes update the DB but leave the cached value: 'stale reads' climbs until TTLs expire.", lesson: "Delete (don't update) the key on write, or invalidate from the DB change log (CDC) so no code path is missed.", setup: (s) => { s.cfg.invalidate = false; s.traffic.writes = 10; s.cfg.ttl = 60; } },
  { id: "penetration", tag: "failure", title: "Cache penetration (keys that don't exist)", watch: "30% of requests ask for ids that don't exist (deleted products, a buggy client). They always miss and hit the DB. At t20 negative caching is enabled and DB reads drop.", lesson: "Cache 'not found' with a short TTL. For random-id attacks, put a Bloom filter of valid ids in front.", setup: (s) => { s.traffic.missingPct = 30; s.script.push({ at: 20, run: (x) => { x.cfg.negCache = true; emit(x, "Negative caching enabled", "ok"); } }); } },
  { id: "failover", tag: "durability", title: "Master fails: async replication loses writes", watch: "Shard 1's master dies at t12. Writes acknowledged since the last replication never reached the replica: 'lost writes' > 0 after promotion.", lesson: "Redis replication is asynchronous. WAIT can narrow the window but Redis isn't a strongly consistent store.", setup: (s) => { s.traffic.writes = 25; s.cfg.replLag = 4; s.script.push({ at: 12, run: (x) => killMaster(x, x.shards[1]) }); } },
  { id: "persist-none", tag: "durability", title: "Restart with no persistence", watch: "No replicas, persistence off. Shard 0 crashes at t10 and restarts at t13 empty: lost writes, then a miss storm on the DB.", lesson: "A cache can be rebuilt but the DB must survive the cold start. Data you can't lose needs AOF (everysec) + replicas.", setup: (s) => { s.cfg.replicas = false; s.cfg.persist = "none"; s.traffic.writes = 10; s.script.push({ at: 10, run: (x) => killMaster(x, x.shards[0]) }); s.script.push({ at: 13, run: (x) => restart(x, x.shards[0]) }); } },
  { id: "persist-rdb", tag: "durability", title: "Restart with RDB vs AOF", watch: "RDB snapshots every 10 ticks: crash at t17 loses ~7 ticks of writes. Then AOF is enabled and the t37 crash loses almost nothing.", lesson: "RDB = periodic snapshots (fast restart, bigger loss window). AOF everysec ≈ ≤1s of loss.", setup: (s) => { s.cfg.replicas = false; s.cfg.persist = "rdb"; s.traffic.writes = 12; s.script.push({ at: 17, run: (x) => killMaster(x, x.shards[0]) }); s.script.push({ at: 18, run: (x) => restart(x, x.shards[0]) }); s.script.push({ at: 25, run: (x) => { x.cfg.persist = "aof"; emit(x, "Switched persistence to AOF (fsync every tick)", "ok"); } }); s.script.push({ at: 37, run: (x) => killMaster(x, x.shards[0]) }); s.script.push({ at: 38, run: (x) => restart(x, x.shards[0]) }); } },
  { id: "reshard", tag: "scale", title: "Add a shard (resharding)", watch: "At t15 a 4th shard joins and hash slots are redistributed: per-shard load drops and memory pressure eases.", lesson: "Redis Cluster splits 16,384 hash slots across masters; adding a node migrates slots (and their keys).", setup: (s) => { s.traffic.reads = 160; s.cfg.capacity = 60; s.script.push({ at: 15, run: (x) => addShard(x) }); } },
  { id: "lock", tag: "gotcha", title: "Distributed lock + GC pause", watch: "Worker A takes the lock (TTL 5) then freezes in a GC pause. The lock expires, B takes it and writes. A wakes up and writes too. Watch the lock lab: with fencing OFF, A clobbers B.", lesson: "A TTL lock can have two holders. Pass a monotonically increasing fencing token and have storage reject older tokens.", setup: (s) => { s.lock.fencing = false; s.script.push({ at: 2, run: (x) => acquire(x, "A") }); s.script.push({ at: 3, run: (x) => { x.lock.paused.A = 12; lockEvent(x, "A: stop-the-world GC pause…"); } }); s.script.push({ at: 8, run: (x) => acquire(x, "B") }); s.script.push({ at: 9, run: (x) => writeStorage(x, "B", x.lock.lock.token) }); } },
  { id: "lock-fenced", tag: "gotcha", title: "Same lock race with fencing tokens", watch: "Identical timeline, but storage checks tokens: A's late write (#1) is rejected after B wrote (#2).", lesson: "Fencing tokens make lock expiry safe. Use a consensus-backed lock (etcd/ZooKeeper) when correctness matters.", setup: (s) => { s.lock.fencing = true; s.script.push({ at: 2, run: (x) => acquire(x, "A") }); s.script.push({ at: 3, run: (x) => { x.lock.paused.A = 12; lockEvent(x, "A: stop-the-world GC pause…"); } }); s.script.push({ at: 8, run: (x) => acquire(x, "B") }); s.script.push({ at: 9, run: (x) => writeStorage(x, "B", x.lock.lock.token) }); } },
];

function addShard(s: RState) {
  const sh = newShard(s.shards.length);
  s.shards.push(sh);
  let moved = 0;
  s.shards.forEach((o) => o.keys.forEach((e, k) => { const t = shardOf(s, k); if (t !== o.id) { o.keys.delete(k); s.shards[t].keys.set(k, e); moved++; } }));
  emit(s, `Shard ${sh.id} added; hash slots rebalanced and ${moved} keys migrated`, "ok");
}

export function RedisPlayground() {
  const ref = useRef<RState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: RState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));

  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const total = s.stats.hits + s.stats.misses;
  const cur = s.dbHistory[s.dbHistory.length - 1] ?? 0;
  const metrics: Metric[] = [
    { label: "hit ratio", value: total ? `${Math.round((s.stats.hits / total) * 100)}%` : "—", tone: total && s.stats.hits / total > 0.8 ? "ok" : undefined },
    { label: "DB reads now / peak", value: `${cur} / ${s.stats.dbPeak}`, tone: cur > 30 ? "bad" : undefined },
    { label: "coalesced waits", value: s.stats.coalesced },
    { label: "L1 hits", value: s.stats.l1hits },
    { label: "stale reads", value: s.stats.stale, tone: s.stats.stale ? "bad" : undefined },
    { label: "evictions", value: s.stats.evictions, tone: s.stats.evictions ? "accent" : undefined },
    { label: "OOM errors", value: s.stats.oom, tone: s.stats.oom ? "bad" : undefined },
    { label: "shard overload", value: s.stats.overloaded, tone: s.stats.overloaded ? "bad" : undefined },
    { label: "unavailable", value: s.stats.unavailable, tone: s.stats.unavailable ? "accent" : undefined },
    { label: "lost writes", value: s.stats.lost, tone: s.stats.lost ? "bad" : "ok" },
  ];
  const maxDb = Math.max(10, ...s.dbHistory);

  const controls = (
    <>
      <G title="Traffic">
        <label className="pg-slider">reads <input type="range" min={0} max={300} value={s.traffic.reads} onChange={(e) => act((x) => { x.traffic.reads = +e.target.value; })} /> <b>{s.traffic.reads}/t</b></label>
        <label className="pg-slider">writes <input type="range" min={0} max={60} value={s.traffic.writes} onChange={(e) => act((x) => { x.traffic.writes = +e.target.value; })} /> <b>{s.traffic.writes}/t</b></label>
        <div className="pg-row"><span>key access</span><Seg value={s.traffic.dist} options={[["uniform", "uniform"], ["zipf", "zipf"], ["hot", "hot key"]]} onChange={(v) => act((x) => { x.traffic.dist = v; })} /></div>
        <label className="pg-slider">non-existent ids <input type="range" min={0} max={60} value={s.traffic.missingPct} onChange={(e) => act((x) => { x.traffic.missingPct = +e.target.value; })} /> <b>{s.traffic.missingPct}%</b></label>
        <button className="btn btn-sm" onClick={() => act(preload)}>Warm cache now (all keys at once)</button>
      </G>
      <G title="Caching">
        <label className="pg-slider">TTL <input type="range" min={3} max={80} value={s.cfg.ttl} onChange={(e) => act((x) => { x.cfg.ttl = +e.target.value; })} /> <b>{s.cfg.ttl} ticks</b></label>
        <Toggle on={s.cfg.jitter} label="TTL jitter ±30%" onChange={(v) => act((x) => { x.cfg.jitter = v; })} />
        <Toggle on={s.cfg.singleFlight} label="Single-flight (request coalescing)" onChange={(v) => act((x) => { x.cfg.singleFlight = v; })} />
        <Toggle on={s.cfg.l1} label="In-process L1 cache" onChange={(v) => act((x) => { x.cfg.l1 = v; x.l1.clear(); })} />
        <Toggle on={s.cfg.invalidate} label="Delete key on DB write" onChange={(v) => act((x) => { x.cfg.invalidate = v; })} />
        <Toggle on={s.cfg.negCache} label="Negative caching for misses" onChange={(v) => act((x) => { x.cfg.negCache = v; })} />
      </G>
      <G title="Memory">
        <label className="pg-slider">maxmemory <input type="range" min={5} max={120} value={s.cfg.maxKeys} onChange={(e) => act((x) => { x.cfg.maxKeys = +e.target.value; })} /> <b>{s.cfg.maxKeys} keys/shard</b></label>
        <div className="pg-row"><span>policy</span><Seg value={s.cfg.policy} options={[["noeviction", "noevict"], ["allkeys-lru", "LRU"], ["volatile-ttl", "TTL"]]} onChange={(v) => act((x) => { x.cfg.policy = v; })} /></div>
      </G>
      <G title="Cluster & durability">
        <label className="pg-slider">ops capacity <input type="range" min={20} max={400} value={s.cfg.capacity} onChange={(e) => act((x) => { x.cfg.capacity = +e.target.value; })} /> <b>{s.cfg.capacity}/shard</b></label>
        <Toggle on={s.cfg.replicas} label="Replicas (async)" onChange={(v) => act((x) => { x.cfg.replicas = v; })} />
        <label className="pg-slider">replication lag <input type="range" min={1} max={10} value={s.cfg.replLag} onChange={(e) => act((x) => { x.cfg.replLag = +e.target.value; })} /> <b>{s.cfg.replLag} ticks</b></label>
        <div className="pg-row"><span>persistence</span><Seg value={s.cfg.persist} options={[["none", "none"], ["rdb", "RDB"], ["aof", "AOF"]]} onChange={(v) => act((x) => { x.cfg.persist = v; })} /></div>
        <div className="chips">
          {s.shards.map((sh) => (
            <button key={sh.id} className={`pg-broker-btn ${sh.masterUp ? "is-up" : "is-down"}`} onClick={() => act((x) => (sh.masterUp ? killMaster(x, sh) : restart(x, sh)))}>
              S{sh.id} {sh.masterUp ? "kill" : "restart"}
            </button>
          ))}
          <button className="btn btn-sm" disabled={s.shards.length >= 6} onClick={() => act(addShard)}>+ shard</button>
        </div>
      </G>
      <G title="Lock lab">
        <Toggle on={s.lock.fencing} label="Storage checks fencing tokens" onChange={(v) => act((x) => { x.lock.fencing = v; })} />
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act((x) => acquire(x, "A"))}>A acquire</button>
          <button className="btn btn-sm" onClick={() => act((x) => acquire(x, "B"))}>B acquire</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.lock.paused.A = x.tick + 8; lockEvent(x, "A: GC pause (8 ticks)…"); })}>A GC pause</button>
          <button className="btn btn-sm" onClick={() => act((x) => writeStorage(x, "B", x.lock.tokens.B ?? 0))}>B write</button>
          <button className="btn btn-sm" onClick={() => act((x) => writeStorage(x, "A", x.lock.tokens.A ?? 0))}>A write</button>
        </div>
      </G>
    </>
  );

  return (
    <Shell name="redis" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="rd-shards">
        {s.shards.map((sh) => {
          const load = Math.min(100, (sh.ops / s.cfg.capacity) * 100);
          const keys = [...sh.keys.entries()].sort((a, b) => b[1].last - a[1].last).slice(0, 48);
          return (
            <div key={sh.id} className={`rd-shard ${sh.masterUp ? "" : "is-down"}`}>
              <div className="rd-head">
                <b>Shard {sh.id}</b>
                <span className="small muted">slots {Math.round((sh.id * SLOTS) / s.shards.length)}–{Math.round(((sh.id + 1) * SLOTS) / s.shards.length) - 1}</span>
              </div>
              <div className="rd-nodes">
                <span className={`rd-node ${sh.masterUp ? "is-up" : "is-down"}`}>master {sh.masterUp ? "●" : sh.failover ? `✕ failover ${sh.failover}` : "✕"}</span>
                {s.cfg.replicas && <span className="rd-node is-rep">replica · lag {sh.counter - sh.replicaCounter}</span>}
              </div>
              <div className="rd-meter" title="ops vs capacity"><div style={{ width: `${load}%`, background: load >= 100 ? "var(--accent)" : "var(--ok)" }} /></div>
              <div className="small muted">{sh.ops} ops · {sh.keys.size}/{s.cfg.maxKeys} keys</div>
              <div className="rd-keys">
                {keys.map(([k, e]) => {
                  const ttlLeft = e.exp - s.tick;
                  const stale = e.v < (s.db.get(k) ?? 0);
                  return <span key={k} title={`${k} ttl ${ttlLeft}${stale ? " STALE" : ""}`} className={`rd-key ${k === "item:1" ? "is-hot" : ""} ${stale ? "is-stale" : ""}`} style={{ opacity: Math.max(0.3, Math.min(1, ttlLeft / 10)) }} />;
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="rd-db">
        <div className="rd-db-head"><b>🗄️ Database reads per tick</b><span className="small muted">peak {s.stats.dbPeak}</span></div>
        <div className="rd-chart">
          {s.dbHistory.map((v, i) => <span key={i} style={{ height: `${(v / maxDb) * 100}%`, background: v > 30 ? "var(--accent)" : "var(--ok)" }} />)}
        </div>
      </div>
      <div className="rd-lock">
        <div className="rd-db-head"><b>🔒 Lock lab</b><span className="small muted">holder {s.lock.lock.holder && s.lock.lock.exp > s.tick ? `${s.lock.lock.holder} (token #${s.lock.lock.token}, expires t${s.lock.lock.exp})` : "none"} · storage: {s.lock.value}</span></div>
        <ul className="w-events small">{s.lock.events.map((e, i) => <li key={i} className={i === 0 ? "strong" : "muted"}>{e}</li>)}{!s.lock.events.length && <li className="muted">Load a lock scenario or use the Lock lab controls.</li>}</ul>
      </div>
    </Shell>
  );
}
