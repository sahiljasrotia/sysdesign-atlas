import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * DynamoDB, explained from zero: partition and sort keys, single-table design, per-partition ceilings
 * and hot keys, write sharding, conditional writes and transactions, and the gotchas around scans,
 * secondary indexes, item size and global tables.
 */

const intro = introScene(
  "DynamoDB",
  "managed key-value at any scale",
  "Keys · partition limits · sharding · conditions",
  "🗂️ 🔥 ✅ 🌍",
  [
    [0.4, "DynamoDB, explained from zero in about three minutes."],
    [5, "Single-digit millisecond reads at any scale, as long as you respect its limits."],
  ],
);

const keys: Scene = {
  id: "keys",
  title: "Partition key, sort key",
  dur: 30,
  actors: [
    chip("pk", 60, 70, 460, "partition key → which partition", "info", { size: 20, keys: enter(0.3) }),
    chip("sk", 560, 70, 400, "sort key → order inside", "ok", { size: 20, keys: enter(3) }),
    code(
      "t",
      60,
      160,
      1160,
      150,
      "PK          SK                      data\nUSER#42     PROFILE                 name, email\nUSER#42     ORDER#2026-12-01#981    total 40\nUSER#42     ORDER#2026-12-14#990    total 12",
      { size: 20, keys: enter(8) },
    ),
    para("p1", 60, 350, 1160, '"User 42\'s December orders" = **one Query**: PK = USER#42, SK begins with ORDER#2026-12.', 23, { keys: enter(13) }),
    para("p2", 60, 440, 1160, "**Single-table design**: shape keys so each access pattern is one Query.", 24, { tone: "ok", keys: enter(21) }),
  ],
  say: [
    [0.3, "Every DynamoDB item has a partition key, which is hashed to pick a partition, and an optional sort key that orders items inside it."],
    [8, "So one user's profile and orders can live together, sorted by date."],
    [13, "Orders for user forty-two in December is then a single query: that partition key, and sort keys starting with the month."],
    [21, "That's single-table design: shape the keys so every access pattern is one query. Know your queries before you build the table."],
  ],
};

const limits: Scene = {
  id: "limits",
  title: "Every partition has a ceiling",
  dur: 28,
  actors: [
    ...[0, 1, 2, 3].map((k): Actor =>
      box(`p${k}`, 60 + k * 295, 80, 270, 100, `Partition ${k + 1}`, {
        size: 24,
        sub: "≤ 1,000 writes/s · 10 GB",
        tone: "info",
        keys: k === 1 ? [...enter(0.5), at(16, { tone: "bad", sub: "celebrity#7: throttled" })] : enter(0.5 + k * 0.2),
      }),
    ),
    chip("t", 60, 230, 560, "table: 40,000 writes/s, using 6,000", "ok", { size: 21, keys: enter(10) }),
    para("t1", 60, 320, 1160, "The table has headroom, yet one key is **throttled**: each partition has its own ceiling.", 24, { tone: "bad", keys: enter(16) }),
    para("t2", 60, 400, 1160, "Roughly **1,000 writes and 3,000 reads per second** per partition. Spread the keys.", 23, { keys: enter(21) }),
  ],
  say: [
    [0.3, "Under the hood, a table is split into partitions. Each one has a ceiling: roughly a thousand writes and three thousand reads per second, and about ten gigabytes."],
    [10, "The table might be provisioned for forty thousand writes a second and use only six thousand."],
    [16, "Yet if one key takes all the traffic, its partition throttles anyway."],
    [21, "Capacity is spread over partitions, so the key design has to spread the traffic too."],
  ],
};

const sharding: Scene = {
  id: "sharding",
  title: "Write sharding",
  dur: 34,
  actors: [
    chip("h", 60, 70, 520, "PK = celebrity#7  → 1 partition", "bad", { size: 21, keys: [...enter(0.3), at(2, { strike: true })] }),
    ...[0, 1, 2, 3].map((k): Actor => chip(`s${k}`, 60 + k * 235, 160, 215, `celebrity#7#${k}`, "ok", { size: 19, keys: enter(2.5 + k * 0.3) })),
    chip("s4", 1000, 160, 215, "… #9", "ghost", { size: 19, keys: enter(3.7) }),
    para("p1", 60, 260, 1160, "Writes add a random suffix 0–9. Reads query all ten in **parallel** and merge.", 24, { keys: enter(9) }),
    para("p2", 60, 340, 1160, "Never put today's date in the partition key: today's partition takes every write. Put **time in the sort key**.", 23, { tone: "warn", keys: enter(15) }),
    chip("od", 60, 450, 480, "on-demand: absorbs spikes", "ok", { size: 20, keys: enter(24) }),
    chip("pv", 580, 450, 640, "provisioned + auto scaling: cheaper, slower", "info", { size: 20, keys: enter(27) }),
  ],
  say: [
    [0.3, "The fix is write sharding."],
    [2, "Instead of one partition key, append a random suffix from zero to nine. Writes now land on ten partitions."],
    [9, "Reads query all ten suffixes in parallel and merge the results."],
    [15, "Same trap with dates: if today's date is the partition key, today's partition takes every write. Put the time in the sort key instead."],
    [24, "On-demand mode absorbs sudden spikes. Provisioned capacity with auto scaling is cheaper for steady traffic, but takes minutes to react."],
  ],
};

const conditions: Scene = {
  id: "conditions",
  title: "Conditional writes",
  dur: 36,
  actors: [
    code(
      "c",
      60,
      70,
      1160,
      90,
      "PutItem    PK=ORDER#981   Condition: attribute_not_exists(PK)\nUpdateItem PK=SEAT#12A    Condition: version = :v    SET version = :v + 1",
      { size: 19, keys: enter(0.3) },
    ),
    chip("r", 60, 200, 560, "retry with the same id → no duplicate", "ok", { size: 20, keys: enter(3) }),
    chip("s", 660, 200, 560, "two buyers, one seat → one wins", "ok", { size: 20, keys: enter(10) }),
    para("p1", 60, 290, 1160, "A **conditional write** is compare-and-set: idempotent creates and optimistic locking.", 24, { keys: enter(18) }),
    para("p2", 60, 370, 1160, "Atomic counters with ADD. **Transactions** cover up to 100 items, at twice the cost.", 23, { keys: enter(23) }),
    para("p3", 60, 450, 1160, "**Streams** emit every item change in order: feed caches, search and other services.", 23, { tone: "ghost", keys: enter(30) }),
  ],
  say: [
    [0.3, "For concurrency, DynamoDB gives you conditional writes."],
    [3, "Create the order only if that key doesn't exist yet. A retry with the same ID then can't create a duplicate."],
    [10, "Or update the seat only if its version is still the one you read. Two buyers race, one wins, the other retries."],
    [18, "That's compare-and-set, the base of idempotency and optimistic locking."],
    [23, "There are atomic counters, and transactions across up to a hundred items, at twice the cost."],
    [30, "And streams emit every change in order, to feed caches, search and other services."],
  ],
};

const gotchaRows: [string, string][] = [
  ["Scan reads the whole table", "production paths always Query"],
  ["GSI updates are async", "eventually consistent, can throttle writes"],
  ["items over 400 KB", "blob in S3, pointer in the item"],
  ["global tables: last writer wins", "don't write one item in two regions"],
];

const gotchas: Scene = {
  id: "gotchas",
  title: "Gotchas",
  dur: 36,
  actors: [
    ...gotchaRows.flatMap(([p, f], k): Actor[] => [
      chip(`g${k}`, 60, 70 + k * 80, 540, p, "bad", { size: 20, keys: enter([0.3, 7, 16, 23][k]) }),
      chip(`f${k}`, 660, 70 + k * 80, 560, f, "ok", { size: 20, keys: enter([2, 9, 18, 26][k]) }),
    ]),
    para("p", 60, 420, 1160, "Fixed access patterns in exchange for **no servers to run**.", 24, { tone: "ghost", keys: enter(31) }),
  ],
  say: [
    [0.3, "A few gotchas. A scan reads the whole table and burns capacity. Production paths should always query."],
    [7, "Secondary indexes are updated asynchronously, so they're eventually consistent, and a hot index can even throttle the table's writes."],
    [16, "Items are capped at four hundred kilobytes. Put blobs in object storage and keep a pointer."],
    [23, "And global tables resolve conflicts by last writer wins, so don't update the same item in two regions at once."],
    [31, "You fix your access patterns up front, and in exchange there are no servers to run."],
  ],
};

const recap = recapScene(
  [
    "Partition key spreads, **sort key** orders",
    "One **Query** per access pattern",
    "Hot key → **write sharding** with suffixes",
    "**Conditional writes** for idempotency and locking",
    "Indexes are **async**; never Scan in production",
  ],
  [
    "The partition key spreads data, and the sort key orders it.",
    "Every access pattern should be one query.",
    "A hot key needs write sharding with suffixes.",
    "Conditional writes give you idempotency and optimistic locking.",
    "Secondary indexes are asynchronous, and production code never scans.",
  ],
  "Now open the DynamoDB playground in this lesson, and send a celebrity's writes to a single key.",
);

const spec: ExplainerSpec = {
  slug: "dynamodb",
  title: "DynamoDB",
  subtitle: "managed key-value at any scale",
  scenes: [intro, keys, limits, sharding, conditions, gotchas, recap],
};

export default spec;
