import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Caching, explained from zero: why a cache, cache-aside, hit ratio maths, TTLs and invalidation
 * (delete on write, the stale-set race), write-through vs write-back, stampedes and single-flight,
 * hot keys, penetration (negative caching, Bloom filter), avalanche (TTL jitter) and the layers.
 */

const intro = introScene(
  "Caching",
  "fast reads, honest data",
  "Cache-aside · invalidation · stampedes · hot keys · layers",
  "⚡ 🗄️ 🔥 🧊",
  [
    [0.4, "Caching, explained from zero in about five minutes."],
    [5, "A cache makes reads fast and cheap. The hard part is keeping it honest when the data changes."],
  ],
);

const why: Scene = {
  id: "why",
  title: "Why cache?",
  dur: 26,
  actors: [
    emo("user", 50, 120, "🙋", 60, { keys: enter(0.3) }),
    arrow("a1", 160, 160, 384, 160, { keys: drawIn(0.6) }),
    box("app", 390, 110, 260, 100, "App server", { tone: "a", keys: enter(0.5) }),
    arrow("a2", 656, 160, 884, 160, { text: "every read", keys: drawIn(1) }),
    box("db", 890, 110, 300, 100, "Database", { tone: "c", sub: "~5 ms · disk + query", keys: enter(1.2) }),
    box("cache", 600, 290, 300, 100, "Cache (Redis)", { tone: "d", sub: "~0.3 ms · memory", keys: enter(7) }),
    arrow("a3", 520, 216, 640, 284, { tone: "d", keys: drawIn(7.5) }),
    chip("s1", 70, 450, 360, "15× faster reads", "ok", { keys: enter(13) }),
    chip("s2", 460, 450, 360, "far less database load", "ok", { keys: enter(15) }),
    chip("s3", 850, 450, 360, "cost: data can be stale", "warn", { keys: enter(19) }),
  ],
  say: [
    [0.3, "Without a cache, every read goes to the database. A query might take five milliseconds and use disk and CPU."],
    [7, "A cache keeps recent answers in memory, in something like Redis. A read from memory takes a fraction of a millisecond."],
    [13, "So reads get much faster, and the database does far less work."],
    [19, "The price is that the cache holds a copy. When the real data changes, the copy can be stale."],
  ],
};

const aside: Scene = {
  id: "aside",
  title: "Cache-aside",
  dur: 32,
  actors: [
    box("app", 80, 200, 260, 110, "App", { tone: "a", keys: enter(0.3) }),
    box("cache", 560, 80, 300, 100, "Cache", { tone: "d", keys: enter(0.5) }),
    box("db", 560, 330, 300, 100, "Database", { tone: "c", keys: enter(0.7) }),
    arrow("q1", 346, 230, 554, 140, { text: "1 · get", keys: drawIn(2) }),
    chip("miss", 900, 104, 200, "miss", "bad", { keys: [...enter(4), ...exit(15)] }),
    arrow("q2", 346, 290, 554, 370, { text: "2 · query", keys: drawIn(6) }),
    arrow("q3", 710, 324, 710, 186, { tone: "d", text: "3 · set + TTL", keys: drawIn(9) }),
    chip("hit", 900, 104, 200, "hit ✓", "ok", { keys: enter(15.4) }),
    code("c", 80, 470, 1120, 100, "v = cache.get(k)\nif v is None: v = db.query(k); cache.set(k, v, ttl=300)", { size: 22, keys: enter(20) }),
  ],
  say: [
    [0.3, "The most common pattern is **cache-aside**. The app talks to both the cache and the database itself."],
    [2, "On a read, it asks the cache first. The first time, the value is not there: a miss."],
    [6, "So the app queries the database, and then stores the answer in the cache, with a time to live, say five minutes."],
    [15, "The next read for the same key is a hit, straight from memory."],
    [20, "It is simple, and the cache only holds what people actually read."],
  ],
};

const ratio: Scene = {
  id: "ratio",
  title: "Hit ratio",
  dur: 26,
  actors: [
    box("r90", 80, 100, 340, 140, "90% hits", { size: 40, sub: "1 in 10 reach the DB", tone: "warn", keys: enter(0.5) }),
    box("r99", 470, 100, 340, 140, "99% hits", { size: 40, sub: "1 in 100 reach the DB", tone: "ok", keys: enter(5) }),
    box("x10", 860, 100, 340, 140, "10× less", { size: 40, sub: "database load", tone: "info", keys: enter(9) }),
    para("p1", 80, 300, 1120, "Going from 90% to 99% sounds small. For the database, it is a **10×** drop.", 28, { keys: enter(9.5) }),
    para("p2", 80, 380, 1120, "Watch the hit ratio and miss latency on a dashboard. A sudden drop is an incident.", 26, {
      tone: "ghost",
      keys: enter(16),
    }),
  ],
  say: [
    [0.3, "The number to watch is the **hit ratio**. At ninety percent, one read in ten still reaches the database."],
    [5, "At ninety-nine percent, only one in a hundred does."],
    [9, "That small-looking change cuts database load ten times. A dropping hit ratio is often the first sign of trouble."],
  ],
};

const invalidate: Scene = {
  id: "invalidate",
  title: "Invalidation",
  dur: 38,
  actors: [
    panel("pl", 50, 80, 570, 330, "Update the cache on write", { tone: "bad", keys: enter(0.3) }),
    chip("w1", 80, 140, 250, "A writes price 10", "a", { size: 22, keys: enter(5) }),
    chip("w2", 80, 210, 250, "B writes price 12", "b", { size: 22, keys: enter(6) }),
    chip("s2", 340, 210, 250, "B sets cache 12", "b", { size: 22, keys: enter(8) }),
    chip("s1", 340, 140, 250, "A sets cache 10", "a", { size: 22, keys: [...enter(9.5), at(10, { glow: true, badge: "late" })] }),
    para("bad", 80, 290, 520, "DB says 12, cache says 10. It stays wrong until the TTL ends.", 24, { tone: "bad", keys: enter(11) }),

    panel("pr", 660, 80, 570, 330, "Delete on write", { tone: "ok", keys: enter(17) }),
    code("d", 690, 140, 510, 90, "db.update(k, v)\ncache.delete(k)", { size: 24, keys: enter(17.5) }),
    para("good", 690, 260, 510, "The next read misses and loads the fresh value.", 24, { tone: "ok", keys: enter(21) }),
    para("cdc", 80, 450, 1120, "Better still: delete keys from the database's change log (**CDC**), so no write path can forget.", 26, {
      keys: enter(28),
    }),
  ],
  say: [
    [0.3, "Phil Karlton's famous line says cache invalidation is one of the two hard things in computer science. Here is why."],
    [5, "Say two requests update the same price. A writes ten, then B writes twelve. Each one also updates the cache."],
    [8, "But the cache updates can arrive in the other order. B sets twelve, then A's late update sets ten."],
    [11, "Now the database says twelve and the cache says ten, until the time to live runs out."],
    [17, "The safer rule is **delete on write**: update the database, then delete the key. The next read loads the fresh value."],
    [28, "Even better, delete keys from the database's change log, using change data capture. Then no code path can forget to do it."],
  ],
};

const COLS: [string, number, string, string, string, Tone][] = [
  ["wt", 50, "Write-through", "write cache + DB together", "always fresh · slower writes", "info"],
  ["wb", 450, "Write-back", "write cache, flush DB later", "fastest · can lose data", "warn"],
  ["ra", 850, "Refresh-ahead", "reload hot keys before expiry", "no miss spikes · extra work", "ok"],
];
const writes: Scene = {
  id: "writes",
  title: "Other write patterns",
  dur: 30,
  actors: [
    ...COLS.flatMap(([id, x, name, how, cost, tone], k): Actor[] => [
      box(id, x, 100, 380, 120, name, { size: 30, sub: how, tone, keys: enter(0.4 + k * 8) }),
      para(`${id}c`, x + 10, 240, 360, cost, 24, { tone: "ghost", keys: enter(3 + k * 8) }),
    ]),
    para("pick", 80, 380, 1120, "Most systems: **cache-aside + delete on write**, with refresh-ahead for a few hot keys.", 28, {
      tone: "ok",
      keys: enter(24),
    }),
  ],
  say: [
    [0.3, "There are other patterns. **Write-through** writes to the cache and the database together, so the cache is always fresh, but writes get slower."],
    [8.4, "**Write-back** writes only to the cache and flushes to the database later. It is the fastest, but a crash can lose data."],
    [16.4, "**Refresh-ahead** reloads hot keys just before they expire, so popular items never miss."],
    [24, "Most systems use cache-aside with delete on write, plus refresh-ahead for a few hot keys."],
  ],
};

const REQS = [0, 1, 2, 3, 4];
const stampede: Scene = {
  id: "stampede",
  title: "Stampede",
  dur: 34,
  actors: [
    chip("key", 80, 90, 360, "home:feed expired", "bad", { keys: enter(0.4) }),
    ...REQS.flatMap((k): Actor[] => [
      emo(`u${k}`, 60, 170 + k * 60, "🙋", 36, { keys: enter(2 + k * 0.15) }),
      arrow(`m${k}`, 130, 190 + k * 60, 834, 300, {
        tone: "bad",
        keys: [...drawIn(3 + k * 0.15), at(14, { tone: k ? "ghost" : "ok" }), ...(k ? [{ t: 14.4, from: 14, o: 0.15 }] : [])],
      }),
    ]),
    box("db", 840, 250, 340, 110, "Database", {
      tone: "c",
      keys: [...enter(0.6), at(4, { tone: "bad", badge: "10,000 queries" }), at(14, { tone: "c", badge: "1 query" })],
    }),
    para("sf", 80, 500, 1120, "**Single-flight**: one request rebuilds the value; the others wait for it, or get the old value.", 26, {
      tone: "ok",
      keys: enter(14),
    }),
  ],
  say: [
    [0.3, "Now a popular key expires: the home feed, read ten thousand times a second."],
    [3, "Every request misses at the same moment, and all of them query the database at once. That is a **cache stampede**, and it can knock the database over."],
    [14, "The fix is **single-flight**: let one request rebuild the value, while the others wait for it, or keep serving the old value for a few seconds."],
    [24, "Refreshing hot keys a little early, at a random moment before expiry, also spreads the work out."],
  ],
};

const hard: Scene = {
  id: "hard",
  title: "Hot keys and misses",
  dur: 36,
  actors: [
    emo("fire", 70, 90, "🔥", 52, { keys: enter(0.3) }),
    para("hot", 170, 96, 1030, "**Hot key**: one celebrity's profile hits a single cache node. Keep a copy in each app server's memory for a few seconds, or spread copies across nodes.", 25, {
      keys: enter(0.3),
    }),
    emo("ghost", 70, 230, "👻", 52, { keys: enter(11) }),
    para("pen", 170, 236, 1030, "**Penetration**: requests for ids that don't exist always miss. Cache the \"not found\" too, or check a **Bloom filter** first.", 25, {
      keys: enter(11),
    }),
    emo("ice", 70, 370, "🧊", 52, { keys: enter(22) }),
    para("ava", 170, 376, 1030, "**Avalanche**: a million keys loaded together expire together. Add random **jitter** to every TTL.", 25, {
      keys: enter(22),
    }),
    code("j", 170, 470, 600, 64, "ttl = 300 + random(0, 60)", { size: 24, keys: enter(28) }),
  ],
  say: [
    [0.3, "Three more traps. A **hot key**: one celebrity's profile is read so often that one cache node can't keep up."],
    [6, "Keep a copy in each app server's own memory for a few seconds, or spread copies of the key across several nodes."],
    [11, "**Penetration**: requests for ids that don't exist always miss, so they always reach the database. Cache the not-found answer too, or check a Bloom filter first."],
    [22, "And an **avalanche**: a million keys loaded at the same time expire at the same time. Add a little random jitter to every time to live."],
  ],
};

const LAYERS: [string, string, string, Tone][] = [
  ["br", "Browser", "Cache-Control", "info"],
  ["cdn", "CDN", "edge copies", "info"],
  ["l1", "In-process", "per server", "a"],
  ["l2", "Redis", "shared", "d"],
  ["db", "DB buffer", "hot pages", "c"],
];
const layers: Scene = {
  id: "layers",
  title: "Layers",
  dur: 26,
  actors: [
    ...LAYERS.flatMap(([id, name, sub, tone], k): Actor[] => [
      box(id, 40 + k * 245, 120, 215, 110, name, { size: 26, sub, tone, keys: enter(0.5 + k * 1.6) }),
      ...(k ? [arrow(`ar${k}`, 40 + k * 245 - 28, 175, 40 + k * 245 - 4, 175, { keys: drawIn(0.4 + k * 1.6, 0.3) })] : []),
    ]),
    txt("near", 40, 250, 600, "closer to the user = faster", 22, { tone: "ok", keys: enter(9) }),
    txt("hard", 640, 250, 600, "more copies = harder to invalidate", 22, { tone: "warn", keys: enter(12) }),
    para("rule", 80, 380, 1120, "Cache what is read often and changes rarely. Decide how stale each item may be.", 28, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Real systems stack caches: the browser, a CDN at the edge, memory inside each app server, a shared Redis, and the database's own buffer."],
    [9, "Each layer closer to the user is faster, but every extra copy is one more thing to invalidate."],
    [17, "So cache what is read often and changes rarely, and decide, item by item, how stale it is allowed to be."],
  ],
};

const recap = recapScene(
  [
    "**Cache-aside**: read the cache, on a miss load the DB and set a TTL",
    "On writes, **delete** the key; better, delete from the change log",
    "**Single-flight** and early refresh stop stampedes",
    "Hot keys → local copies; missing ids → cache \"not found\"",
    "**TTL jitter** so keys don't all expire together",
  ],
  [
    "Cache-aside reads the cache first, loads the database on a miss, and stores the value with a time to live.",
    "On writes, delete the key instead of updating it. Better still, delete from the change log.",
    "Single-flight and early refresh stop stampedes.",
    "Hot keys get local copies, and missing ids get a cached not-found answer.",
    "And add jitter to time to live values, so keys don't all expire together.",
  ],
  "Now open the cache strategies comparison in this lesson and compare them side by side.",
);

const spec: ExplainerSpec = {
  slug: "caching",
  title: "Caching",
  subtitle: "Fast reads, honest data",
  scenes: [intro, why, aside, ratio, invalidate, writes, stampede, hard, layers, recap],
};

export default spec;
