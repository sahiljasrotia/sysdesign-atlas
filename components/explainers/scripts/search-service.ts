import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A search service from zero: the inverted index, scatter-gather across shards and the slowest-shard tail,
 * near-real-time refresh, deep paging, and reindexing behind an alias.
 */

const intro = introScene(
  "Search Service",
  "find it in 50 milliseconds",
  "Inverted index · shards · freshness · reindexing",
  "🔎 📚 ⚡ 🔁",
  [
    [0.4, "A product search service, explained from zero in about two minutes."],
    [5, "A hundred million products, and every search should answer in about fifty milliseconds."],
  ],
);

const inverted: Scene = {
  id: "inverted",
  title: "The inverted index",
  dur: 28,
  actors: [
    code("d", 60, 70, 520, 130, "doc 1: red running shoes\ndoc 2: blue running jacket\ndoc 3: red jacket", { size: 21, keys: enter(0.3) }),
    code("i", 640, 70, 580, 170, "red     → 1, 3\nrunning → 1, 2\njacket  → 2, 3\nshoes   → 1", { size: 21, keys: enter(6) }),
    chip("q", 60, 290, 760, "\"red jacket\" = {1,3} ∩ {2,3} = doc 3", "ok", { size: 22, keys: enter(12) }),
    para("p", 60, 390, 1160, "Analyzers lowercase, split and stem words, so **running** also matches **run**. Results are ranked by relevance, like BM25.", 22, { keys: enter(18) }),
  ],
  say: [
    [0.3, "A database scans rows. A search engine flips that around."],
    [6, "The inverted index maps every word to the list of documents that contain it."],
    [12, "A query intersects those lists. Red jacket is just the documents in both lists."],
    [18, "Analyzers normalize words first, lowercasing and stemming them, and results are ranked by relevance."],
  ],
};

const shards: Scene = {
  id: "shards",
  title: "Scatter, gather, merge",
  dur: 30,
  actors: [
    box("c", 60, 220, 220, 100, "Coordinator", { size: 24, tone: "info", keys: enter(0.3) }),
    ...Array.from({ length: 4 }, (_, k) => box(`s${k}`, 480, 70 + k * 115, 220, 90, `Shard ${k + 1}`, { size: 22, tone: k === 2 ? "none" : "ok", keys: k === 2 ? [...enter(1 + k * 0.3), at(12, { tone: "bad" })] : enter(1 + k * 0.3) })),
    ...Array.from({ length: 4 }, (_, k) => arrow(`a${k}`, 280, 270, 480, 115 + k * 115, { keys: drawIn(3) })),
    chip("t", 760, 120, 460, "top 10 from each, merged", "ok", { size: 21, keys: enter(6) }),
    chip("slow", 760, 300, 460, "shard 3 is in GC: every query waits", "bad", { size: 20, keys: enter(12) }),
    chip("fix", 760, 390, 460, "replicas + hedged requests", "ok", { size: 21, keys: enter(19) }),
  ],
  say: [
    [0.3, "One index doesn't fit on one machine, so documents are spread across shards."],
    [3, "A coordinator sends the query to every shard."],
    [6, "Each returns its own top ten, and the coordinator merges them."],
    [12, "The catch: a query is only as fast as its slowest shard. One shard pausing for garbage collection slows every search."],
    [19, "So keep replicas of every shard, and send a backup request if one is late."],
  ],
};

const fresh: Scene = {
  id: "fresh",
  title: "Freshness and indexing",
  dur: 26,
  actors: [
    box("db", 60, 80, 220, 90, "Catalog DB", { size: 22, tone: "ghost", keys: enter(0.3) }),
    box("cdc", 380, 80, 240, 90, "Change stream", { size: 22, tone: "warn", keys: enter(3) }),
    box("ix", 720, 80, 260, 90, "Indexers", { size: 22, tone: "info", keys: enter(5) }),
    arrow("a1", 280, 125, 380, 125, { keys: drawIn(3.3) }),
    arrow("a2", 620, 125, 720, 125, { keys: drawIn(5.3) }),
    chip("r", 60, 250, 700, "new segment searchable after a ~1 s refresh", "info", { size: 21, keys: enter(9) }),
    chip("b", 60, 340, 700, "bulk imports on dedicated indexing nodes", "ok", { size: 21, keys: enter(15) }),
    para("n", 60, 440, 1160, "Search is **eventually consistent**: price and stock checks happen at checkout.", 22, { tone: "ghost", keys: enter(20) }),
  ],
  say: [
    [0.3, "The catalog database stays the source of truth. Changes flow through a change stream to indexers."],
    [9, "New documents become searchable after a short refresh, around a second."],
    [15, "Big bulk imports shouldn't share machines with live queries, or search slows to a crawl."],
    [20, "Search is eventually consistent, so the real price and stock are always checked at checkout."],
  ],
};

const paging: Scene = {
  id: "paging",
  title: "Paging and reindexing",
  dur: 28,
  actors: [
    chip("d", 60, 70, 640, "page 500 = top 10,000 from every shard", "bad", { size: 21, keys: enter(0.3) }),
    chip("s", 60, 160, 640, "cap pages; use search_after cursors", "ok", { size: 21, keys: enter(6) }),
    chip("r", 60, 280, 640, "changing the analyzer in place breaks results", "bad", { size: 21, keys: enter(12) }),
    chip("a", 60, 370, 640, "build products_v2, then flip the alias", "ok", { size: 21, keys: [...enter(18), at(18, { glow: true })] }),
  ],
  say: [
    [0.3, "Deep paging is expensive. Page five hundred makes every shard sort ten thousand results."],
    [6, "Cap how deep people can go, and use cursors that continue from the last result instead."],
    [12, "Changing how text is analyzed needs a full reindex. Doing it in place gives half-broken results for hours."],
    [18, "Build a new index alongside, then switch an alias to it in one step. Rolling back is flipping it back."],
  ],
};

const recap = recapScene(
  [
    "**Inverted index**: word → documents",
    "**Scatter-gather**; slowest shard sets latency",
    "Replicas and **hedged requests**",
    "Change stream; **refresh ~1 s**; bulk apart",
    "**Cursors** for paging; reindex behind an **alias**",
  ],
  [
    "An inverted index maps each word to its documents.",
    "Queries scatter to every shard, and the slowest one sets the latency.",
    "Use replicas and hedged requests.",
    "Feed it with a change stream, refreshed about every second, with bulk work kept apart.",
    "Use cursors for paging, and reindex behind an alias.",
  ],
  "Now open the search playground in this lesson, and make one shard slow.",
);

const spec: ExplainerSpec = {
  slug: "search-service",
  title: "Search Service",
  subtitle: "find it in 50 milliseconds",
  scenes: [intro, inverted, shards, fresh, paging, recap],
};

export default spec;
