import { enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Scaling writes, explained from zero: go vertical and batch first, buffer spikes in a log, shard by
 * a high-cardinality key, write-optimised (LSM) storage, write less, and hot keys (write sharding
 * with suffixes, sharded counters).
 */

const intro = introScene(
  "Scaling Writes",
  "when one primary can't keep up",
  "Batching · buffering · sharding · LSM storage · hot keys",
  "✍️ 📥 🧱 🔥",
  [
    [0.4, "Scaling writes, explained from zero in about three minutes."],
    [4.5, "Reads can be copied and cached. Writes can't: every one has to land somewhere, exactly once."],
  ],
);

const first: Scene = {
  id: "first",
  title: "Cheap wins first",
  dur: 30,
  actors: [
    emo("v", 60, 96, "💪", 46, { keys: enter(0.3) }),
    para("v1", 160, 100, 1060, "A **bigger machine** and faster disks go further than people expect.", 25, { keys: enter(0.3) }),
    emo("i", 60, 196, "🗂️", 46, { keys: enter(6) }),
    para("i1", 160, 200, 1060, "Every index is another write. **Drop the ones nobody uses.**", 25, { keys: enter(6) }),
    emo("b", 60, 296, "📦", 46, { keys: enter(12) }),
    code("b1", 160, 290, 760, 60, "INSERT … VALUES (…), (…), (…)  -- 500 rows, 1 round trip", { size: 20, keys: enter(12) }),
    para("b2", 160, 380, 1060, "**Batching** turns 500 commits into one.", 25, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "Start with the cheap wins. A bigger machine with faster disks goes further than people expect."],
    [6, "Every index is one more write for every insert, so drop the indexes nobody uses."],
    [12, "And batch. Five hundred rows in one statement means one round trip and one commit instead of five hundred."],
  ],
};

const buffer: Scene = {
  id: "buffer",
  title: "Absorb the spikes",
  dur: 30,
  actors: [
    emo("s", 60, 170, "🌊", 54, { keys: enter(0.3) }),
    arrow("a1", 160, 210, 304, 210, { text: "50K/s spike", keys: drawIn(1, 0.3) }),
    box("k", 310, 150, 280, 120, "Kafka", { size: 30, sub: "durable buffer", tone: "b", keys: enter(1.3) }),
    arrow("a2", 596, 210, 774, 210, { text: "steady 10K/s", keys: drawIn(5, 0.3) }),
    box("w", 780, 150, 300, 120, "Writers", { size: 28, sub: "batch into the database", tone: "ok", keys: enter(5.3) }),
    para("p", 60, 340, 1160, "The spike waits in the log instead of knocking the database over. The cost: writes land **a little later**.", 25, { keys: enter(11) }),
  ],
  say: [
    [0.3, "Traffic comes in waves. Instead of writing straight to the database, append to a durable log like Kafka."],
    [5, "Writers drain it at a steady rate the database can handle, in batches."],
    [11, "The spike waits in the log instead of knocking the database over. The cost is that writes become visible a little later."],
  ],
};

const shard: Scene = {
  id: "shard",
  title: "Shard by the right key",
  dur: 36,
  actors: [
    ...[0, 1, 2, 3].map((k): Actor => box(`s${k}`, 80 + k * 290, 100, 250, 110, `Shard ${k + 1}`, { size: 26, sub: "¼ of the writes", tone: "info", keys: enter(0.5 + k * 0.3) })),
    para("g", 80, 260, 1120, "Good key: **user id** or **device id**. Many values, spread evenly, matches how you read.", 25, { tone: "ok", keys: enter(7) }),
    para("b", 80, 350, 1120, "Bad key: **date** or **country**. Today's shard takes every write.", 25, { tone: "bad", keys: enter(15) }),
    para("x", 80, 440, 1120, "Keep each operation on one shard; transactions across shards are slow and fragile.", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "When one primary truly can't keep up, split the data into shards, each with its own primary."],
    [7, "Pick the key carefully. A user id or device id has many values, spreads evenly, and usually matches how you read."],
    [15, "A date or a country is a bad key. Every write today lands on today's shard."],
    [23, "And design so each operation touches one shard. Transactions across shards are slow and fragile."],
  ],
};

const lsm: Scene = {
  id: "lsm",
  title: "Write-optimised storage, and writing less",
  dur: 34,
  actors: [
    box("l", 60, 100, 520, 140, "LSM storage", { size: 30, sub: "Cassandra, RocksDB: append, sort later", tone: "a", keys: enter(0.3) }),
    para("l1", 620, 110, 600, "Writes go to memory and a sequential log, never an in-place update.", 24, { keys: enter(2) }),
    chip("w1", 60, 320, 540, "1 row per event: 1M writes", "bad", { size: 22, keys: enter(12) }),
    arrow("w2", 606, 346, 674, 346, { keys: drawIn(15, 0.2) }),
    chip("w3", 680, 320, 540, "1 row per minute: 1 write", "ok", { size: 22, keys: enter(15) }),
    para("w4", 60, 420, 1160, "**Write less**: aggregate, sample, compress, and expire old data.", 25, { keys: enter(20) }),
  ],
  say: [
    [0.3, "For append-heavy data, use storage built for writing. Log-structured engines like Cassandra or RocksDB…"],
    [2, "…write to memory and a sequential log, and sort things out later. No in-place updates."],
    [12, "And the cheapest write is one you don't make. A million events can become one row per minute."],
    [20, "Aggregate before writing, sample where you can, compress, and let old data expire."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Hot keys",
  dur: 34,
  actors: [
    chip("h", 60, 100, 520, "likes:post42 · 100K writes/s", "bad", { size: 22, keys: enter(0.3) }),
    para("h1", 620, 106, 600, "One key, one partition. DynamoDB allows ~1,000 writes/s per key.", 23, { keys: enter(1) }),
    ...[0, 1, 2, 3].map((k): Actor =>
      chip(`k${k}`, 60 + k * 290, 220, 260, `likes:post42#${k}`, "ok", { size: 21, keys: enter(8 + k * 0.3) }),
    ),
    para("w", 60, 320, 1160, "**Write sharding**: add a random suffix, so writes spread over N keys.", 25, { keys: enter(10) }),
    para("r", 60, 400, 1160, "Reads **sum** the N keys. Reads cost a bit more; writes stop throttling.", 25, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "Last, hot keys. A viral post gets a hundred thousand likes a second, all to one counter, on one partition. DynamoDB allows about a thousand writes a second per key."],
    [8, "So add a random suffix to the key, and spread the writes over several keys."],
    [18, "A read adds them together. Reads cost a little more, and the writes stop being throttled."],
  ],
};

const recap = recapScene(
  [
    "Cheap wins: **bigger box, fewer indexes, batches**",
    "**Buffer** spikes in a log",
    "**Shard** by a key with many, evenly spread values",
    "**LSM** storage, and **write less**",
    "Hot keys: **random suffix**, sum on read",
  ],
  [
    "Start with the cheap wins: a bigger machine, fewer indexes, and batches.",
    "Buffer spikes in a log.",
    "Shard by a key with many, evenly spread values.",
    "Use log-structured storage, and write less.",
    "And spread hot keys with a random suffix, summing them on read.",
  ],
  "Now open the DynamoDB playground in this lesson, and fix a hot partition with write sharding.",
);

const spec: ExplainerSpec = {
  slug: "scaling-writes",
  title: "Scaling Writes",
  subtitle: "When one primary can't keep up",
  scenes: [intro, first, buffer, shard, lsm, hot, recap],
};

export default spec;
