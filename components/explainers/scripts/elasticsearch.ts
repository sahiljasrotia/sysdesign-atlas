import { enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Elasticsearch, explained from zero: analysis and the inverted index, shards and scatter-gather,
 * near-real-time refresh, using it as a derived read model fed by CDC with alias swaps, and the
 * failure, deep-pagination and mapping traps.
 */

const intro = introScene(
  "Elasticsearch",
  "search on an inverted index",
  "Analysis · shards · scatter-gather · refresh",
  "🔎 📇 🧩 ⏱️",
  [
    [0.4, "Elasticsearch, explained from zero in about three minutes."],
    [5, "Search a hundred million products by any words, in milliseconds."],
  ],
);

const inverted: Scene = {
  id: "inverted",
  title: "The inverted index",
  dur: 30,
  actors: [
    chip("d", 60, 70, 520, 'doc 7: "Running Shoes for Trail"', "info", { size: 20, keys: enter(0.3) }),
    arrow("an", 586, 90, 694, 90, { text: "analyze", keys: drawIn(3) }),
    chip("t0", 700, 70, 130, "run", "ok", { size: 20, keys: enter(4) }),
    chip("t1", 850, 70, 140, "shoe", "ok", { size: 20, keys: enter(4.3) }),
    chip("t2", 1010, 70, 150, "trail", "ok", { size: 20, keys: enter(4.6) }),
    code("ix", 60, 180, 1160, 120, "run    → docs 3, 7, 12, 40\nshoe   → docs 7, 9, 40\ntrail  → docs 7, 88", { size: 21, keys: enter(12) }),
    para("p1", 60, 340, 1160, "Search **shoe** → read one postings list. No scan of every document.", 25, { tone: "ok", keys: enter(17) }),
    para("p2", 60, 420, 1160, 'Index and query must use the **same analyzer**, or "Shoes" never matches "shoe".', 23, { tone: "warn", keys: enter(23) }),
  ],
  say: [
    [0.3, "Elasticsearch is built on an inverted index."],
    [3, "Text is analyzed first: split into words, lowercased, stop words dropped, and each word reduced to its stem. Running shoes becomes run and shoe."],
    [12, "The index maps every term to the list of documents that contain it."],
    [17, "So a search for shoe reads one short list instead of scanning every document."],
    [23, "The catch: indexing and searching must use the same analyzer, or shoes and shoe never meet."],
  ],
};

const shards: Scene = {
  id: "shards",
  title: "Scatter, then gather",
  dur: 34,
  actors: [
    box("c", 60, 200, 300, 110, "Coordinator", { size: 26, sub: "merges the top 10s", tone: "info", keys: enter(8) }),
    ...[0, 1, 2].map((k): Actor => box(`s${k}`, 560, 70 + k * 120, 320, 90, `Shard ${k}`, { size: 24, sub: "primary + replica", tone: "ok", keys: enter(0.5 + k * 0.3) })),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 366, 250, 554, 115 + k * 120, { keys: drawIn(8.5 + k * 0.2) })),
    chip("t", 940, 230, 280, "best 10 overall", "ok", { size: 20, keys: enter(14) }),
    para("p1", 60, 440, 1160, "Primary shard count is **fixed** at creation; replicas add read capacity and safety.", 23, { keys: enter(20) }),
    para("p2", 60, 510, 1160, "Aim for shards of tens of GB. Thousands of tiny shards waste memory.", 22, { tone: "ghost", keys: enter(28) }),
  ],
  say: [
    [0.3, "An index is split into primary shards, each with replicas on other nodes. A document's shard comes from a hash of its ID."],
    [8, "A search goes to one copy of every shard. Each shard returns its own top ten."],
    [14, "The coordinator merges them into the best ten overall, then fetches those documents."],
    [20, "The number of primary shards is fixed when the index is created. Replicas add read capacity and survive node loss."],
    [28, "Aim for shards of tens of gigabytes. Thousands of tiny shards waste memory and slow every search."],
  ],
};

const refresh: Scene = {
  id: "refresh",
  title: "Near-real-time, derived",
  dur: 32,
  actors: [
    box("db", 60, 80, 280, 100, "Postgres", { size: 26, sub: "source of truth", tone: "ok", keys: enter(0.3) }),
    arrow("cdc", 346, 130, 514, 130, { text: "CDC", keys: drawIn(3) }),
    box("es", 520, 80, 320, 100, "Elasticsearch", { size: 26, sub: "buffer → refresh, 1 s", tone: "info", keys: enter(3) }),
    chip("lag", 880, 110, 340, "new product: not found yet", "warn", { size: 20, keys: enter(7) }),
    para("p1", 60, 240, 1160, "Writes become searchable on the next **refresh**, about a second later: near-real-time.", 24, { keys: enter(7) }),
    para("p2", 60, 320, 1160, "Keep it a **derived read model**. If it breaks, rebuild it from the database.", 24, { tone: "ok", keys: enter(17) }),
    chip("v1", 60, 420, 260, "products_v1", "ghost", { size: 20, keys: enter(24) }),
    chip("al", 360, 420, 320, "alias: products", "info", { size: 20, keys: enter(25) }),
    chip("v2", 720, 420, 260, "products_v2", "ok", { size: 20, keys: enter(26) }),
    para("p3", 60, 510, 1160, "Mapping change? Reindex into v2, then **swap the alias**.", 22, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "Elasticsearch shouldn't be your source of truth. Feed it from the database with change data capture."],
    [7, "New documents sit in a buffer and become searchable on the next refresh, about once a second. So a product added just now may not show up yet."],
    [17, "Treat the index as a derived read model. If it breaks, rebuild it from the database."],
    [24, "Changing a field's mapping usually means reindexing. Build version two beside version one, then switch an alias, with no downtime."],
  ],
};

const failures: Scene = {
  id: "failures",
  title: "Node loss and deep pages",
  dur: 32,
  actors: [
    chip("y", 60, 80, 560, "node lost, replicas promoted → yellow", "warn", { size: 20, keys: enter(0.3) }),
    chip("r", 660, 80, 560, "no replicas → shards missing → red", "bad", { size: 20, keys: enter(5) }),
    code("pg", 60, 190, 1160, 70, "from: 10000, size: 10    →  every shard sorts and returns 10,010 hits", { size: 21, keys: enter(10) }),
    para("p1", 60, 290, 1160, "Deep pages make **every shard** do the work of all the pages before.", 24, { tone: "bad", keys: enter(12) }),
    para("p2", 60, 370, 1160, "Use **search_after** with a point-in-time: each page continues from the last hit.", 24, { tone: "ok", keys: enter(18) }),
    para("p3", 60, 450, 1160, "And watch mapping explosions: thousands of dynamic fields eat memory.", 22, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "When a node dies, replicas on other nodes are promoted and the cluster turns yellow. With no replicas, some shards are simply missing: red, and results are partial."],
    [10, "Deep pagination is the other trap. Asking for page one thousand makes every shard sort and return over ten thousand hits."],
    [18, "Instead, use search after with a point in time. Each page continues from the last hit."],
    [25, "And watch for mapping explosions, where thousands of dynamic fields eat the cluster's memory."],
  ],
};

const recap = recapScene(
  [
    "Analyze text → **inverted index**",
    "Scatter to every shard, **gather** the top hits",
    "Searchable after **refresh**, about 1 s",
    "A **derived** read model, fed by CDC",
    "Page with **search_after**, not huge offsets",
  ],
  [
    "Text is analyzed into terms, and the inverted index maps each term to its documents.",
    "Searches scatter to every shard and gather the top hits.",
    "New documents are searchable after a refresh, about a second.",
    "Keep it a derived read model, fed by change data capture.",
    "And page with search after, not huge offsets.",
  ],
  "Now open the Elasticsearch playground in this lesson, and page deep into the results.",
);

const spec: ExplainerSpec = {
  slug: "elasticsearch",
  title: "Elasticsearch",
  subtitle: "search on an inverted index",
  scenes: [intro, inverted, shards, refresh, failures, recap],
};

export default spec;
