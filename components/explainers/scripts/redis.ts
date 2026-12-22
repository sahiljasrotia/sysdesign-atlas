import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Redis, explained from zero: one thread and atomic commands, built-in data types, the three classic
 * cache failures, cluster slots and hot keys, persistence and failover loss, eviction, and locks that
 * need fencing tokens.
 */

const intro = introScene(
  "Redis",
  "an in-memory data structure server",
  "Cache · counters · hot keys · failover · locks",
  "⚡ 🧠 🔒 🏆",
  [
    [0.4, "Redis, explained from zero in about three minutes."],
    [5, "It's the cache, rate limiter, lock and leaderboard behind half the systems you'll design."],
  ],
);

const model: Scene = {
  id: "model",
  title: "One thread, many types",
  dur: 34,
  actors: [
    box("r", 60, 80, 360, 110, "Redis", { size: 30, sub: "one command at a time", tone: "info", keys: enter(0.3) }),
    ...(["strings", "hashes", "sorted sets", "streams", "HyperLogLog", "geo"] as const).map((s, k): Actor =>
      chip(`t${k}`, 480 + (k % 3) * 250, 85 + Math.floor(k / 3) * 70, 230, s, "ok", { size: 20, keys: enter(6 + k * 0.4) }),
    ),
    code("c", 60, 250, 1160, 90, 'INCR  rate:user42:10:01          → 7\nZADD  leaderboard 980 "ana"      // kept sorted by score', { size: 21, keys: enter(13) }),
    para("p1", 60, 380, 1160, "Every command is **atomic**, so counters and check-and-set need no extra locking.", 24, { tone: "ok", keys: enter(19) }),
    para("p2", 60, 460, 1160, "But memory is expensive and replication is async: rarely the **source of truth**.", 23, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "Redis keeps everything in memory and runs commands one at a time on a single thread."],
    [6, "It isn't just keys and strings. Hashes, sorted sets, streams, HyperLogLog and geo indexes are all built in."],
    [13, "So a rate limit is one increment, and a leaderboard is a sorted set."],
    [19, "Because commands run one at a time, each one is atomic. Counters and check-and-set need no extra locking."],
    [27, "But memory is expensive and replication is asynchronous, so Redis is rarely the source of truth."],
  ],
};

const failures: [string, string][] = [
  ["Avalanche: many keys expire together", "add random jitter to every TTL"],
  ["Stampede: one hot key expires", "one rebuild, others wait or get stale"],
  ["Penetration: ids that don't exist", "cache the miss briefly, or a Bloom filter"],
];

const cache: Scene = {
  id: "cache",
  title: "Three cache failures",
  dur: 40,
  actors: [
    ...failures.flatMap(([p, f], k): Actor[] => [
      chip(`f${k}`, 60, 80 + k * 95, 520, p, "bad", { size: 21, keys: enter(3 + k * 10) }),
      chip(`x${k}`, 640, 80 + k * 95, 580, f, "ok", { size: 21, keys: enter(7 + k * 10) }),
    ]),
    para("p", 60, 400, 1160, "On writes, **delete** the cache entry instead of updating it, so a slow writer can't leave stale data.", 24, { keys: enter(32) }),
  ],
  say: [
    [0.3, "As a cache, Redis has three classic failures."],
    [3, "An avalanche: thousands of keys set at the same moment expire together, and the database takes the whole load. Add random jitter to every TTL."],
    [13, "A stampede: one very hot key expires, and hundreds of requests miss at once. Let one request rebuild it while the rest wait or get the stale value."],
    [23, "Penetration: requests for IDs that don't exist always miss. Cache the miss briefly, or check a Bloom filter first."],
    [32, "And on writes, delete the cache entry rather than updating it, so a slow writer can't leave stale data behind."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Cluster slots and hot keys",
  dur: 32,
  actors: [
    box("cl", 60, 70, 560, 100, "Redis Cluster", { size: 28, sub: "16,384 hash slots across masters", tone: "info", keys: enter(0.3) }),
    code("s", 660, 85, 560, 70, "slot = CRC16(key) mod 16384", { size: 21, keys: enter(4) }),
    box("a", 60, 220, 340, 90, "Shard A", { size: 24, sub: "slots 0–5460", keys: enter(5) }),
    box("b", 440, 220, 340, 90, "Shard B", { size: 24, sub: "slots 5461–10922", keys: [...enter(5.2), at(9, { tone: "bad", sub: "product:1 → 95% CPU" })] }),
    box("c", 820, 220, 400, 90, "Shard C", { size: 24, sub: "slots 10923–16383", keys: enter(5.4) }),
    chip("l1", 60, 350, 360, "in-process L1 cache", "ok", { size: 20, keys: enter(16) }),
    chip("cp", 460, 350, 420, "copies: product:1#0 … #9", "ok", { size: 20, keys: enter(18) }),
    chip("rp", 920, 350, 300, "read from replicas", "ok", { size: 20, keys: enter(20) }),
    para("p", 60, 450, 1160, "More shards can't spread **one key**. Copy it, or cache it closer.", 24, { tone: "warn", keys: enter(25) }),
  ],
  say: [
    [0.3, "To grow past one machine, Redis Cluster splits sixteen thousand three hundred eighty-four hash slots across masters. A key's slot comes from a hash of its name."],
    [9, "That spreads keys, but not the load on a single key. One viral product can pin one shard's CPU."],
    [16, "Fixes: keep a tiny in-process cache in each app server, store several copies under suffixed keys, or read from replicas."],
    [25, "More shards can never spread one key."],
  ],
};

const durability: Scene = {
  id: "durability",
  title: "Persistence, failover, eviction",
  dur: 34,
  actors: [
    chip("rdb", 60, 70, 520, "RDB snapshot · minutes of loss", "warn", { size: 21, keys: enter(0.3) }),
    chip("aof", 640, 70, 580, "AOF everysec · about 1 s of loss", "ok", { size: 21, keys: enter(3) }),
    box("m", 60, 170, 300, 100, "Master", { size: 26, sub: "OK to the client", tone: "ok", keys: [...enter(9), at(13, { tone: "bad", sub: "crashed" })] }),
    arrow("cp", 366, 220, 714, 220, { text: "async copy", tone: "bad", keys: drawIn(13) }),
    box("rp", 720, 170, 300, 100, "Replica", { size: 26, sub: "never got the write", tone: "info", keys: [...enter(9.5), at(16, { tone: "warn", sub: "promoted" })] }),
    para("p1", 60, 320, 1160, "The master said OK, crashed before copying, and the replica took over: that write is **gone**.", 24, { tone: "bad", keys: enter(16) }),
    chip("e1", 60, 420, 520, "as a cache: allkeys-lru / lfu", "info", { size: 21, keys: enter(23) }),
    chip("e2", 640, 420, 520, "as a database: noeviction", "warn", { size: 21, keys: enter(27) }),
  ],
  say: [
    [0.3, "Persistence has two modes. Snapshots are compact but can lose minutes of writes. The append-only file, synced every second, loses about one second."],
    [9, "Replication is asynchronous. The master says OK to the client…"],
    [13, "…crashes before the replica copied the write…"],
    [16, "…and the replica is promoted. A write that returned OK is gone."],
    [23, "When memory fills up, the eviction policy decides. Caches evict the least recently or least frequently used keys. Redis used as a database should refuse writes instead."],
  ],
};

const locks: Scene = {
  id: "locks",
  title: "Locks need fencing",
  dur: 40,
  actors: [
    code("c", 60, 70, 1160, 70, "SET lock:job7 <random token> NX PX 30000     -- only if free, expires in 30 s", { size: 20, keys: enter(0.3) }),
    box("a", 60, 180, 340, 100, "Worker A", { size: 26, sub: "holds the lock", tone: "ok", keys: [...enter(9), at(9.5, { tone: "warn", sub: "GC pause, 40 s" })] }),
    box("b", 460, 180, 340, 100, "Worker B", { size: 26, sub: "waiting", tone: "info", keys: [...enter(9.2), at(14, { tone: "ok", sub: "lock expired → takes it" })] }),
    box("s", 860, 180, 360, 100, "Storage", { size: 26, sub: "accepts token ≥ 34 only", tone: "info", keys: enter(25) }),
    para("p1", 60, 330, 1160, "A wakes up still believing it holds the lock: **two workers** write at once.", 24, { tone: "bad", keys: enter(19) }),
    para("p2", 60, 410, 1160, "A **fencing token** that only goes up lets storage reject the older holder.", 24, { tone: "ok", keys: enter(25) }),
    para("p3", 60, 490, 1160, "Correctness depends on the lock? Use etcd or ZooKeeper.", 22, { tone: "ghost", keys: enter(33) }),
  ],
  say: [
    [0.3, "Redis is often used for locks. Set the key only if it doesn't exist, with an expiry, and a random token so you only ever delete your own lock."],
    [9, "Worker A takes the lock, then freezes in a long garbage-collection pause."],
    [14, "Thirty seconds pass, the lock expires, and worker B takes it."],
    [19, "Then A wakes up, still believing it holds the lock. Two workers now write at once."],
    [25, "The fix is a fencing token: a number that grows with each new lock. Storage rejects any write carrying an older token."],
    [33, "And when correctness truly depends on a lock, use a consensus system like etcd or ZooKeeper."],
  ],
};

const recap = recapScene(
  [
    "One thread: every command is **atomic**",
    "Jitter TTLs, **one rebuild** per hot key, cache misses",
    "Hot keys: **L1 cache** or copies, not more shards",
    "Async replication can **lose** acknowledged writes",
    "Locks need a **fencing token**",
  ],
  [
    "One thread means every command is atomic.",
    "Jitter your expiry times, rebuild a hot key once, and cache misses too.",
    "Hot keys need a local cache or copies, not more shards.",
    "Asynchronous replication can lose writes that were acknowledged.",
    "And locks need a fencing token.",
  ],
  "Now open the Redis playground in this lesson, and let a hot key expire under load.",
);

const spec: ExplainerSpec = {
  slug: "redis",
  title: "Redis",
  subtitle: "an in-memory data structure server",
  scenes: [intro, model, cache, hot, durability, locks, recap],
};

export default spec;
