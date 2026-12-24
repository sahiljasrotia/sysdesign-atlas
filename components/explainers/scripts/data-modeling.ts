import { at, enter, type ExplainerSpec } from "../engine";
import { chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Data modelling from zero: start from access patterns, choose partition and sort keys, avoid hot keys and
 * time-based partitions, embed vs reference, N+1 queries, and precomputed counters.
 */

const intro = introScene(
  "Data Modelling",
  "design for the questions you'll ask",
  "Access patterns · keys · hot spots · N+1",
  "🗂️ 🔑 🔥 📊",
  [
    [0.4, "Data modelling patterns, explained from zero in about two minutes."],
    [5, "Most database pain comes from a model that doesn't match how the app reads it."],
  ],
);

const patterns: Scene = {
  id: "patterns",
  title: "Start from access patterns",
  dur: 26,
  actors: [
    code("q", 60, 70, 760, 150, "1. a customer's recent orders\n2. one order by id\n3. orders per product, today", { size: 22, keys: enter(0.3) }),
    para("p", 60, 270, 1160, "List the queries **first**, with how often each runs. Then design the keys and indexes to answer each one cheaply.", 23, { keys: enter(7) }),
    chip("bad", 60, 390, 640, "missing index: every query scans the table", "bad", { size: 21, keys: enter(15) }),
    chip("ok", 60, 470, 640, "index on (customer_id, created_at)", "ok", { size: 21, keys: enter(20) }),
  ],
  say: [
    [0.3, "Start with the questions your app will ask, not with the entities."],
    [7, "Write down each query and how often it runs, then design keys and indexes so every one is cheap."],
    [15, "Forget one index and that query scans the whole table, getting slower as the data grows."],
    [20, "Here, an index on customer and date answers recent orders with one short range read."],
  ],
};

const keys: Scene = {
  id: "keys",
  title: "Partition keys",
  dur: 30,
  actors: [
    chip("id", 60, 70, 640, "partition by order id: a customer's orders on every node", "bad", { size: 20, keys: enter(0.3) }),
    chip("c", 60, 160, 640, "partition by customer id: one node, sorted by date", "ok", { size: 20, keys: enter(7) }),
    chip("t", 60, 270, 640, "partition by day: all writes hit today's node", "bad", { size: 20, keys: enter(13) }),
    chip("big", 60, 360, 640, "one reseller with 40% of orders: a hot key", "bad", { size: 20, keys: enter(19) }),
    chip("s", 60, 450, 640, "split big keys: customer#bucket", "ok", { size: 21, keys: [...enter(24), at(24, { glow: true })] }),
  ],
  say: [
    [0.3, "The partition key decides which node holds a row. Partition by order id, and one customer's orders are scattered everywhere."],
    [7, "Partition by customer id instead, and they sit together, sorted by date, on one node."],
    [13, "Partitioning by day looks tidy, but all of today's writes then land on a single node."],
    [19, "And watch for giant keys. One reseller with forty percent of all orders overloads its partition."],
    [24, "Split those keys into buckets, and read the buckets together."],
  ],
};

const embed: Scene = {
  id: "embed",
  title: "Embed or reference",
  dur: 26,
  actors: [
    chip("e", 60, 70, 640, "embed: read together, small, bounded", "ok", { size: 21, keys: enter(0.3) }),
    chip("r", 60, 160, 640, "reference: shared, large, or changes alone", "info", { size: 21, keys: enter(6) }),
    code("n", 60, 270, 760, 100, "for order in orders:            # 1 query\n    load(order.product)         # +50 queries", { size: 21, keys: enter(12) }),
    chip("f", 60, 420, 640, "batch: one query for all 50 products", "ok", { size: 21, keys: enter(19) }),
  ],
  say: [
    [0.3, "Embed data inside a record when it's always read together and stays small."],
    [6, "Reference it instead when it's shared, large, or changes on its own."],
    [12, "References invite the N plus one problem: one query for the list, then one more per item."],
    [19, "Batch those lookups into a single query, and fifty round trips become one."],
  ],
};

const counts: Scene = {
  id: "counts",
  title: "Precompute what's hot",
  dur: 24,
  actors: [
    chip("c", 60, 70, 640, "COUNT(*) per product on every page view", "bad", { size: 21, keys: enter(0.3) }),
    chip("p", 60, 160, 640, "keep a counts table, updated from order events", "ok", { size: 21, keys: enter(6) }),
    chip("d", 60, 250, 640, "dedupe events, or counts drift", "warn", { size: 21, keys: enter(12) }),
    para("p2", 60, 360, 1160, "Denormalize **on purpose**, for a query you know is hot, and know what keeps it correct.", 23, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Counting orders for a product on every page view repeats the same expensive work."],
    [6, "Keep a small counts table instead, updated as order events arrive."],
    [12, "Deduplicate those events, or retries slowly push the counts out of line."],
    [17, "That's denormalizing on purpose: for a query you know is hot, with a clear way to keep it correct."],
  ],
};

const recap = recapScene(
  [
    "Start from **access patterns**",
    "Index for **every** frequent query",
    "Partition keys: **locality**, no hot spots",
    "Embed vs reference; **batch** to avoid N+1",
    "Precompute hot reads, **deduplicated**",
  ],
  [
    "Start from your access patterns.",
    "Index for every frequent query.",
    "Choose partition keys for locality, without hot spots.",
    "Embed or reference deliberately, and batch to avoid N plus one.",
    "And precompute hot reads, with deduplication.",
  ],
  "Now open the data modelling playground in this lesson, and try partitioning by time.",
);

const spec: ExplainerSpec = {
  slug: "data-modeling",
  title: "Data Modelling",
  subtitle: "design for the questions you'll ask",
  scenes: [intro, patterns, keys, embed, counts, recap],
};

export default spec;
