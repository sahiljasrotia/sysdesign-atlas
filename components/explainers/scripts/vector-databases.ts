import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Vector databases, explained from zero: embeddings and nearest-neighbour search, IVF clusters and
 * probes, HNSW layered graphs, quantization with re-ranking, and the filtering, recall and
 * re-embedding traps.
 */

const intro = introScene(
  "Vector Databases",
  "nearest neighbours for embeddings",
  "Embeddings · IVF · HNSW · quantization · filters",
  "🧭 📍 🕸️ 🎯",
  [
    [0.4, "Vector databases, explained from zero in about three minutes."],
    [5, "Find documents by meaning, not by exact words."],
  ],
);

const embed: Scene = {
  id: "embed",
  title: "Meaning as vectors",
  dur: 30,
  actors: [
    chip("q", 60, 80, 560, '"cheap flights to Paris" → [0.12, −0.83, …]', "info", { size: 20, keys: enter(0.3) }),
    chip("d1", 60, 170, 560, '"budget airfare, Paris" · similarity 0.91', "ok", { size: 20, keys: enter(6) }),
    chip("d2", 60, 250, 560, '"tax filing deadlines" · similarity 0.08', "ghost", { size: 20, keys: enter(14) }),
    para("p1", 60, 340, 1160, "Similar meaning → **nearby vectors**. Search = find the closest ones.", 24, { tone: "ok", keys: enter(18) }),
    para("p2", 60, 420, 1160, "Exact search compares against **every** vector. At a billion vectors, that's too slow.", 23, { tone: "warn", keys: enter(22) }),
  ],
  say: [
    [0.3, "An embedding model turns text, or images, into a long list of numbers: a vector."],
    [6, "Texts with similar meaning get vectors that point the same way. Budget airfare to Paris lands right next to cheap flights to Paris…"],
    [14, "…and tax filing deadlines lands far away."],
    [18, "So search means finding the nearest vectors to the query."],
    [22, "Exact search compares the query with every vector. Fine for a million, far too slow for a billion."],
  ],
};

const ivf: Scene = {
  id: "ivf",
  title: "IVF: search a few clusters",
  dur: 26,
  actors: [
    ...[0, 1, 2, 3, 4, 5].map((k): Actor =>
      box(`c${k}`, 60 + (k % 3) * 300, 80 + Math.floor(k / 3) * 130, 270, 100, `Cluster ${k + 1}`, {
        size: 24,
        sub: "a centre + its vectors",
        tone: "ghost",
        keys: k === 0 || k === 4 ? [...enter(4 + k * 0.2), at(11, { tone: "ok", sub: "probed" })] : enter(4 + k * 0.2),
      }),
    ),
    chip("qv", 960, 140, 260, "query vector", "info", { size: 20, keys: enter(11) }),
    para("p1", 60, 360, 1160, "**IVF**: cluster the vectors, then search only the few clusters nearest the query.", 24, { keys: enter(11) }),
    para("p2", 60, 440, 1160, "Probe more clusters → better **recall**, slower search. It's a dial.", 23, { tone: "ghost", keys: enter(18) }),
  ],
  say: [
    [0.3, "Approximate search gives up a little accuracy for a lot of speed."],
    [4, "One way, called IVF, groups the vectors into clusters ahead of time, each with a center point."],
    [11, "At query time, find the few centers nearest the query, and search only inside those clusters."],
    [18, "Probe more clusters and recall improves, but the search slows down. It's a dial you tune."],
  ],
};

const hnsw: Scene = {
  id: "hnsw",
  title: "HNSW: a layered graph",
  dur: 28,
  actors: [
    chip("l2", 60, 80, 700, "layer 2 · few nodes, long jumps", "info", { size: 21, keys: enter(5) }),
    chip("l1", 60, 160, 700, "layer 1 · more nodes, shorter links", "info", { size: 21, keys: enter(8) }),
    chip("l0", 60, 240, 700, "layer 0 · every vector, short links", "ok", { size: 21, keys: enter(11) }),
    arrow("d", 820, 95, 820, 255, { text: "zoom in", keys: drawIn(14) }),
    para("p1", 60, 340, 1160, "Start at the top, hop greedily toward the query, drop a layer, repeat.", 24, { keys: enter(14) }),
    para("p2", 60, 420, 1160, "Best recall for the latency, but the graph lives **in memory**, and it's big.", 23, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "The other popular index is H N S W, a layered graph."],
    [5, "The top layer has few nodes with long links, like highways. Lower layers add more nodes with shorter links. The bottom layer holds every vector."],
    [14, "A search starts at the top, hops greedily toward the query, drops a layer, and repeats, zooming in."],
    [21, "It gives the best recall for the latency, but the whole graph lives in memory, and it's large."],
  ],
};

const quant: Scene = {
  id: "quant",
  title: "Quantization",
  dur: 26,
  actors: [
    chip("f", 60, 80, 560, "768 floats × 4 bytes = 3 KB per vector", "warn", { size: 21, keys: enter(0.3) }),
    chip("b", 60, 160, 560, "× 1 billion = 3 TB of memory", "bad", { size: 21, keys: enter(7) }),
    chip("i8", 60, 260, 300, "int8: 4× smaller", "ok", { size: 21, keys: enter(11) }),
    chip("pq", 400, 260, 480, "product quantization: up to 32×", "ok", { size: 21, keys: enter(14) }),
    para("p1", 60, 360, 1160, "Search the compressed vectors, then **re-rank** the top candidates with the full ones.", 24, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Memory is the cost. A typical vector is seven hundred sixty-eight numbers, about three kilobytes."],
    [7, "A billion of them is three terabytes of memory."],
    [11, "Quantization shrinks them: eight-bit integers are four times smaller, and product quantization up to thirty-two times."],
    [19, "Search the compressed vectors to get candidates, then re-rank the top few with the full vectors to win back accuracy."],
  ],
};

const filters: Scene = {
  id: "filters",
  title: "Filters and other traps",
  dur: 32,
  actors: [
    chip("q", 60, 80, 700, "top 10 similar, where tenant = 42", "info", { size: 21, keys: enter(0.3) }),
    chip("post", 60, 160, 700, "search, then filter → only 2 left", "bad", { size: 21, keys: enter(7) }),
    chip("pre", 60, 240, 700, "filter-aware index, or a partition per tenant", "ok", { size: 21, keys: enter(14) }),
    para("p1", 60, 340, 1160, "Treat **recall** as a target you measure on your own data.", 24, { keys: enter(21) }),
    para("p2", 60, 420, 1160, "New embedding model? **Re-embed everything** into a new, versioned index.", 23, { tone: "warn", keys: enter(25) }),
  ],
  say: [
    [0.3, "Filters are the classic trap. Ask for the ten most similar documents for tenant forty-two."],
    [7, "Search first and filter after, and only two of the ten belong to that tenant. The user gets two results."],
    [14, "Filter during the search instead, with a filter-aware index, or keep a separate partition per tenant."],
    [21, "Treat recall as a target you measure on your own data."],
    [25, "And when you change embedding models, every vector must be recomputed. Version your indexes."],
  ],
};

const recap = recapScene(
  [
    "Similar meaning → **nearby vectors**",
    "**IVF**: probe the nearest clusters",
    "**HNSW**: layered graph, fast and memory-hungry",
    "**Quantize**, then re-rank with full vectors",
    "Filter **during** search; version your indexes",
  ],
  [
    "Similar meaning becomes nearby vectors.",
    "IVF probes only the nearest clusters.",
    "H N S W is a layered graph: fast, and hungry for memory.",
    "Quantize to save memory, then re-rank with the full vectors.",
    "And filter during the search, and version your indexes.",
  ],
  "Now open the vector search playground in this lesson, and compare recall for IVF and the graph index.",
);

const spec: ExplainerSpec = {
  slug: "vector-databases",
  title: "Vector Databases",
  subtitle: "nearest neighbours for embeddings",
  scenes: [intro, embed, ivf, hnsw, quant, filters, recap],
};

export default spec;
