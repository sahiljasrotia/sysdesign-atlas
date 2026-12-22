import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * B-trees vs LSM trees, explained from zero: sorted pages and fan-out, in-place writes with the WAL and
 * page splits, the LSM write path, reads through memtable, SSTables and Bloom filters, and compaction
 * strategies with how to choose an engine.
 */

const intro = introScene(
  "B-Trees vs LSM Trees",
  "how databases put bytes on disk",
  "Pages · WAL · memtables · SSTables · compaction",
  "🌳 📚 💾 ⚖️",
  [
    [0.4, "B-trees and LSM trees, explained from zero in about three minutes."],
    [6, "Two ways a database can lay its data on disk, and what each one costs."],
  ],
);

const btree: Scene = {
  id: "btree",
  title: "B-trees: sorted pages",
  dur: 26,
  actors: [
    box("root", 460, 70, 360, 80, "root page", { size: 24, sub: "keys 1 … 9,000,000", tone: "info", keys: enter(0.5) }),
    ...(["page: 1 – 3M", "page: 3M – 6M", "page: 6M – 9M"] as const).map((s, k): Actor =>
      box(`l${k}`, [60, 470, 880][k], 210, 340, 80, s, { size: 22, tone: k === 1 ? "ok" : "ghost", keys: enter(6 + k * 0.3) }),
    ),
    arrow("a0", 560, 156, 230, 204, { keys: drawIn(6) }),
    arrow("a1", 640, 156, 640, 204, { keys: drawIn(6.2) }),
    arrow("a2", 720, 156, 1050, 204, { keys: drawIn(6.4) }),
    box("leaf", 470, 350, 340, 80, "leaf: 4,200,117", { size: 22, sub: "the row", tone: "ok", keys: enter(11) }),
    arrow("a3", 640, 296, 640, 344, { keys: drawIn(11) }),
    para("p", 60, 470, 1160, "Hundreds of keys per page → **3–4 levels** reach billions of rows: a few page reads.", 23, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Most relational databases store data in a B-tree: sorted pages, each a few kilobytes."],
    [6, "The root page splits the key space into ranges, pointing to child pages."],
    [11, "Each page holds hundreds of keys, so three or four levels reach billions of rows."],
    [17, "Finding a key is a few page reads from root to leaf, and the top levels usually sit in memory."],
  ],
};

const btreewrite: Scene = {
  id: "btreewrite",
  title: "B-tree writes: in place",
  dur: 28,
  actors: [
    chip("w", 60, 80, 560, "UPDATE row 4,200,117: 40 bytes changed", "info", { size: 21, keys: enter(0.3) }),
    box("pg", 60, 170, 360, 100, "8 KB page", { size: 26, sub: "rewritten in place", tone: "warn", keys: enter(5) }),
    box("wal", 520, 170, 360, 100, "Write-ahead log", { size: 26, sub: "written first, sequential", tone: "ok", keys: enter(10) }),
    chip("sp", 940, 195, 280, "page full → split", "warn", { size: 20, keys: enter(18) }),
    para("p1", 60, 410, 1160, "Change 40 bytes, write 8 KB: random writes, and real **write amplification**.", 24, { tone: "bad", keys: enter(23) }),
    para("p2", 60, 330, 1160, "The log comes first, so a crash mid-write can be repaired on restart.", 23, { tone: "ok", keys: enter(12) }),
  ],
  say: [
    [0.3, "Writes in a B-tree happen in place. Change forty bytes of one row…"],
    [5, "…and the whole eight kilobyte page is rewritten, at a random spot on disk."],
    [10, "Before that, the change goes to the write-ahead log, sequentially, so a crash halfway through can be repaired on restart."],
    [18, "When a page fills up, it splits in two, and the parent gets a new pointer."],
    [23, "Small changes cost whole pages. That's write amplification."],
  ],
};

const lsmwrite: Scene = {
  id: "lsmwrite",
  title: "LSM trees: append and flush",
  dur: 26,
  actors: [
    box("wal", 60, 80, 320, 90, "Write-ahead log", { size: 24, sub: "append", tone: "info", keys: enter(0.3) }),
    box("mt", 60, 200, 320, 90, "Memtable", { size: 24, sub: "sorted, in memory", tone: "info", keys: enter(1) }),
    arrow("fl", 386, 245, 554, 212, { text: "flush", keys: drawIn(8) }),
    ...(["SSTable 9 (newest)", "SSTable 8", "SSTable 7"] as const).map((s, k): Actor =>
      box(`s${k}`, 560, 180 + k * 70, 300, 60, s, { size: 20, tone: k === 0 ? "ok" : "ghost", keys: k === 0 ? enter(14) : enter(8.5) }),
    ),
    para("r", 900, 200, 320, "Immutable, sorted files, written **sequentially**.", 23, { keys: enter(9) }),
    para("p", 60, 430, 1160, "Writes never touch old data: append, and sort in memory. **Very fast ingest.**", 24, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "An LSM tree never updates in place. A write is appended to the log and inserted into a sorted table in memory."],
    [8, "When the memtable fills up, it's written out as one sorted, immutable file, an SSTable."],
    [14, "Each flush adds a newer file. All writes to disk are sequential, big and fast."],
    [20, "Old data is never touched, which is why LSM trees ingest writes so quickly."],
  ],
};

const lsmread: Scene = {
  id: "lsmread",
  title: "LSM reads",
  dur: 28,
  actors: [
    chip("r0", 60, 80, 240, "1 · memtable", "info", { size: 20, keys: [...enter(0.5), at(9, { tone: "ghost" })] }),
    chip("r1", 330, 80, 260, "2 · SSTable 9", "info", { size: 20, keys: [...enter(1), at(11, { strike: true, tone: "ghost" })] }),
    chip("r2", 620, 80, 260, "3 · SSTable 8", "info", { size: 20, keys: [...enter(1.5), at(17, { tone: "ok", text: "3 · SSTable 8 ✓" })] }),
    chip("r3", 910, 80, 260, "4 · SSTable 7", "ghost", { size: 20, keys: enter(2) }),
    chip("bf", 60, 180, 700, 'Bloom filter: "key 77 is definitely not in SSTable 9"', "ok", { size: 20, keys: enter(9) }),
    para("p1", 60, 280, 1160, "Read newest to oldest; the **first** version found wins. Filters skip most files.", 24, { keys: enter(17) }),
    para("p2", 60, 360, 1160, "Range scans can't use filters: they merge **every** file. More files, slower scans.", 23, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "Reads pay for that. A key could be in memory or in any file, so check the memtable first, then files from newest to oldest."],
    [9, "Each file has a Bloom filter, which can say this key is definitely not here, and skip the file without a disk read."],
    [17, "The first version found is the current one."],
    [21, "Range scans are harder. Filters can't help, so a scan merges every file. The more files, the slower the scan."],
  ],
};

const strategies: [string, string, Tone][] = [
  ["leveled", "fewer files to read, ~1.1× space, rewrites each byte 10–30×", "ok"],
  ["size-tiered", "much less rewriting, more files to check, up to 2× space", "warn"],
  ["time-window", "time series with expiry: whole files drop at once", "info"],
];

const compaction: Scene = {
  id: "compaction",
  title: "Compaction, and choosing",
  dur: 38,
  actors: [
    chip("c", 60, 80, 700, "compaction: merge files, keep newest, drop old tombstones", "info", { size: 20, keys: enter(0.3) }),
    ...strategies.flatMap(([n, d, tone], k): Actor[] => [
      chip(`n${k}`, 60, 170 + k * 70, 320, n, tone, { size: 20, keys: enter([9, 17, 25][k]) }),
      para(`d${k}`, 420, 176 + k * 70, 800, d, 22, { keys: enter([9.5, 17.5, 25.5][k]) }),
    ]),
    para("p", 60, 400, 1160, "B-tree: **read-heavy** OLTP, ranges, transactions. LSM: **write-heavy** ingest, time series, logs.", 23, { tone: "ok", keys: enter(31) }),
  ],
  say: [
    [0.3, "Compaction keeps reads fast. In the background, it merges files, keeps only the newest version of each key, and drops old tombstones."],
    [9, "Leveled compaction keeps few overlapping files and little wasted space, but rewrites each byte ten to thirty times."],
    [17, "Size-tiered compaction rewrites much less, but leaves more files to check and can need double the disk space."],
    [25, "Time-window compaction suits time series that expire: whole files are dropped at once."],
    [31, "So: B-trees for read-heavy transactional work and range queries. LSM trees for write-heavy ingest, time series and logs."],
  ],
};

const recap = recapScene(
  [
    "B-tree: sorted pages, **updated in place**",
    "Small change, whole page: **write amplification**",
    "LSM: **append**, memtable, immutable SSTables",
    "Reads check newest first; **Bloom filters** skip files",
    "**Compaction** trades write cost for read speed",
  ],
  [
    "A B-tree is sorted pages, updated in place.",
    "A small change rewrites a whole page: write amplification.",
    "An LSM tree appends, sorts in a memtable, and flushes immutable SSTables.",
    "Reads check the newest data first, and Bloom filters skip files.",
    "And compaction trades write cost for read speed.",
  ],
  "Now open the storage engine playground in this lesson, and stop compaction while writes pour in.",
);

const spec: ExplainerSpec = {
  slug: "storage-engines",
  title: "B-Trees vs LSM Trees",
  subtitle: "how databases put bytes on disk",
  scenes: [intro, btree, btreewrite, lsmwrite, lsmread, compaction, recap],
};

export default spec;
