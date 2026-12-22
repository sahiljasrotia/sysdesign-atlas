import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { chip, code, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Choosing databases, explained from zero: pick by access pattern (relational as the default,
 * wide-column, key-value/document, search, columnar, object storage), B-tree vs LSM engines with a
 * write-ahead log, and isolation levels with the write-skew anomaly.
 */

const intro = introScene(
  "Choosing Databases",
  "start from how data is used",
  "Access patterns · B-tree vs LSM · isolation",
  "🗄️ 🔎 📊 🧱",
  [
    [0.4, "Choosing a database, explained from zero in about two minutes."],
    [4.5, "Don't start from a favourite product. Start from how the data is read and written."],
  ],
);

const KINDS: [string, string, Tone][] = [
  ["Relational", "transactions, joins: **the default**", "ok"],
  ["Wide-column", "huge write volume, time series", "a"],
  ["Key-value / document", "lookups by key, at any scale", "info"],
  ["Search", "full-text; never the source of truth", "warn"],
  ["Columnar", "analytics over billions of rows", "b"],
  ["Object storage", "files and blobs, cheap and durable", "c"],
];
const KIND_AT = [0.5, 8, 13, 18, 23, 27];
const pick: Scene = {
  id: "pick",
  title: "Pick by access pattern",
  dur: 34,
  actors: KINDS.flatMap(([k, t, tone], i): Actor[] => [
    chip(`k${i}`, 60, 70 + i * 76, 400, k, tone, { size: 22, keys: enter(KIND_AT[i]) }),
    para(`t${i}`, 500, 80 + i * 76, 720, t, 23, { keys: enter(KIND_AT[i] + 0.3) }),
  ]),
  say: [
    [0.3, "Start with a relational database like Postgres. Transactions, joins and constraints make it the default until something proves otherwise."],
    [8, "Wide-column stores like Cassandra take huge volumes of writes, like time series."],
    [13, "Key-value and document stores serve lookups by key, at any scale."],
    [18, "A search engine handles full-text queries, but it's never the source of truth."],
    [23, "Columnar stores run analytics over billions of rows."],
    [27, "And object storage holds files, cheaply and durably."],
  ],
};

const engines: Scene = {
  id: "engines",
  title: "B-tree or LSM",
  dur: 36,
  actors: [
    panel("bt", 50, 80, 570, 330, "B-tree", { tone: "info", keys: enter(0.3) }),
    para("b1", 80, 140, 510, "Updates pages **in place**.", 23, { keys: enter(1) }),
    para("b2", 80, 220, 510, "Fast reads. Random writes cost more.", 23, { tone: "ok", keys: enter(5) }),
    para("b3", 80, 300, 510, "Postgres, MySQL", 21, { tone: "ghost", keys: enter(5) }),
    panel("ls", 660, 80, 570, 330, "LSM tree", { tone: "a", keys: enter(11) }),
    para("l1", 690, 140, 510, "Writes to memory, flushes **sorted files**, merges later.", 23, { keys: enter(12) }),
    para("l2", 690, 220, 510, "Fast writes. Reads may check several files.", 23, { tone: "ok", keys: enter(17) }),
    para("l3", 690, 300, 510, "Cassandra, RocksDB", 21, { tone: "ghost", keys: enter(17) }),
    para("w", 60, 450, 1160, "Both write a **log first** (WAL), so a crash never loses a committed write.", 23, { keys: enter(25) }),
  ],
  say: [
    [0.3, "Inside, most databases use one of two structures. A B-tree updates pages in place."],
    [5, "That makes reads fast, while random writes cost more. Postgres and MySQL work this way."],
    [11, "An LSM tree writes to memory first, flushes sorted files to disk, and merges them later."],
    [17, "That makes writes fast, while a read may have to check several files. Bloom filters help it skip most of them."],
    [25, "Both write to a log first, so a crash never loses a committed write."],
  ],
};

const isolation: Scene = {
  id: "isolation",
  title: "Isolation levels",
  dur: 36,
  actors: [
    ...["read committed", "repeatable read", "snapshot", "serializable"].map((t, k): Actor =>
      chip(`i${k}`, 60 + k * 290, 80, 260, t, k === 3 ? "ok" : "info", { size: 20, keys: enter(0.5 + k * 0.5) }),
    ),
    para("s", 60, 180, 1160, "Weaker levels are faster, but let anomalies through.", 24, { tone: "ghost", keys: enter(5) }),
    code("ws", 60, 260, 1160, 90, "Ana:  2 doctors on call? yes → I go off call\nBen:  2 doctors on call? yes → I go off call      →  0 on call", { size: 20, keys: enter(11) }),
    para("p", 60, 400, 1160, "That's **write skew**. Use serializable, or lock the rows you checked.", 24, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "Transactions run at an isolation level, from read committed up to serializable."],
    [5, "Weaker levels are faster, but they let some anomalies through."],
    [11, "Here's one. Two doctors are on call. Each checks that someone else is on call, and each goes off call at the same moment. Now nobody is."],
    [21, "That's called write skew. Prevent it with serializable isolation, or by locking the rows you checked."],
  ],
};

const recap = recapScene(
  [
    "Pick by **access pattern**, not by brand",
    "**Relational** is the default",
    "B-tree: **fast reads**. LSM: **fast writes**",
    "Know your **isolation level**, and write skew",
  ],
  [
    "Pick by how data is read and written, not by brand.",
    "A relational database is the default.",
    "B-trees favour reads, and LSM trees favour writes.",
    "And know your isolation level, and the anomalies it allows.",
  ],
  "Now open the database picker in this lesson, and choose one for your own workload.",
);

const spec: ExplainerSpec = {
  slug: "databases-storage",
  title: "Choosing Databases & Storage Engines",
  subtitle: "Start from how data is used",
  scenes: [intro, pick, engines, isolation, recap],
};

export default spec;
