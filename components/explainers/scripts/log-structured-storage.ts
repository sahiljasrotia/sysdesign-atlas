import { enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Log-structured storage, explained from zero: an append-only file as the database, Bitcask's
 * in-memory keydir and one-seek reads, merging dead entries with hint files, crash recovery, and the
 * limits that lead to SSTables and LSM trees.
 */

const intro = introScene(
  "Log-Structured Storage",
  "the log is the database",
  "Appends · keydir · merge · recovery · limits",
  "📜 🗝️ 🧹 🔁",
  [
    [0.4, "Log-structured storage, explained from zero in about three minutes."],
    [6, "What if the database were nothing but a file you only ever append to?"],
  ],
);

const idea: Scene = {
  id: "idea",
  title: "The log is the database",
  dur: 24,
  actors: [
    code(
      "log",
      60,
      70,
      1160,
      150,
      'offset 0     set user:1 = "Ana"\noffset 31    set user:2 = "Ben"\noffset 62    set user:1 = "Ana Diaz"     ← newer value wins\noffset 98    del user:2                   ← a tombstone',
      { size: 20, keys: enter(0.3) },
    ),
    para("p1", 60, 260, 1160, "Every write is an **append** at the end of the file: the fastest thing a disk does.", 24, { tone: "ok", keys: enter(14) }),
    para("p2", 60, 340, 1160, "Nothing is overwritten. To read, you need to know **where** the latest value is.", 24, { keys: enter(18) }),
  ],
  say: [
    [0.3, "The simplest possible database is a log. Every write is appended to the end of a file."],
    [6, "Update user one, and the new value is just appended. The newer entry wins."],
    [11, "A delete appends a tombstone."],
    [14, "Appending is the fastest thing a disk can do, and nothing is ever overwritten."],
    [18, "The question is how to read."],
  ],
};

const keydir: Scene = {
  id: "keydir",
  title: "Bitcask's keydir",
  dur: 26,
  actors: [
    box("kd", 60, 80, 460, 150, "keydir (in memory)", { size: 26, sub: "user:1 → file 3, offset 62, 15 bytes", tone: "info", keys: enter(0.3) }),
    arrow("sk", 526, 155, 694, 155, { text: "one seek", keys: drawIn(11) }),
    box("f", 700, 80, 520, 150, "data file 3", { size: 26, sub: '… set user:1 = "Ana Diaz" …', tone: "ok", keys: enter(11) }),
    para("p1", 60, 290, 1160, "**Write**: append, then update the hash map. **Read**: one disk read at that offset.", 24, { keys: enter(11) }),
    para("p2", 60, 370, 1160, "Missing key? The hash map knows instantly, no disk needed.", 23, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Bitcask answers with a hash map in memory, called the keydir."],
    [5, "For every key, it stores which file holds the latest value, the offset, and the size."],
    [11, "A write appends to the file and updates the map. A read is a single disk seek, often served from the page cache."],
    [19, "And a key that doesn't exist is answered from memory alone."],
  ],
};

const merge: Scene = {
  id: "merge",
  title: "Merging dead entries",
  dur: 26,
  actors: [
    chip("f1", 60, 80, 300, "file 1 · 80% dead", "warn", { size: 20, keys: enter(0.3) }),
    chip("f2", 400, 80, 300, "file 2 · 60% dead", "warn", { size: 20, keys: enter(0.6) }),
    chip("f3", 740, 80, 280, "file 3 · active", "info", { size: 20, keys: enter(0.9) }),
    box("m", 60, 200, 560, 100, "Merged file", { size: 26, sub: "only live keys, newest values", tone: "ok", keys: enter(6) }),
    chip("h", 680, 225, 540, "+ hint file: keydir for fast restart", "ok", { size: 20, keys: enter(14) }),
    para("p1", 60, 350, 1160, "Overwrites and deletes leave **dead entries**. Merge rewrites only the live ones.", 24, { keys: enter(6) }),
    para("p2", 60, 430, 1160, "It runs in the background on closed files; the active file keeps taking writes.", 23, { tone: "ghost", keys: enter(20) }),
  ],
  say: [
    [0.3, "Overwrites and deletes leave dead entries behind, so old files fill up with garbage."],
    [6, "A background merge reads the closed files, keeps only the newest value for each live key, and writes a fresh, compact file."],
    [14, "It also writes a hint file, a ready-made copy of the keydir, so restarts are fast."],
    [20, "The active file keeps taking writes the whole time."],
  ],
};

const recovery: Scene = {
  id: "recovery",
  title: "Crash recovery",
  dur: 26,
  actors: [
    chip("c", 60, 80, 600, "crash: the process restarts, the keydir is gone", "bad", { size: 20, keys: enter(0.3) }),
    chip("h", 60, 160, 600, "load hint files → keydir rebuilt in seconds", "ok", { size: 20, keys: enter(4) }),
    chip("s", 60, 240, 600, "no hints → scan every data file", "warn", { size: 20, keys: enter(8) }),
    chip("ck", 60, 320, 600, "half-written last entry → checksum fails, dropped", "info", { size: 20, keys: enter(13) }),
    para("r", 720, 120, 500, "The log **is** the truth. The keydir is just a cache of where things are.", 23, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "When the process crashes, the in-memory keydir is gone."],
    [4, "Loading the hint files rebuilds it in seconds."],
    [8, "Without them, the database scans every data file from start to end."],
    [13, "An entry that was only half written when the crash hit fails its checksum and is dropped."],
    [19, "The log is the truth. The keydir is only a cache of where things are."],
  ],
};

const limits: Scene = {
  id: "limits",
  title: "Limits, and what came next",
  dur: 28,
  actors: [
    chip("ram", 60, 80, 600, "every key in memory: 200M keys ≈ 16 GB", "bad", { size: 20, keys: enter(0.3) }),
    chip("rng", 60, 160, 600, "no range queries: keys aren't sorted", "bad", { size: 20, keys: enter(8) }),
    para("p1", 60, 250, 1160, "Sort each file by key and you get **SSTables**; add a memtable and merging: an **LSM tree**.", 24, { tone: "ok", keys: enter(12) }),
    chip("u0", 60, 350, 300, "write-ahead logs", "info", { size: 20, keys: enter(20) }),
    chip("u1", 400, 350, 300, "Kafka partitions", "info", { size: 20, keys: enter(21) }),
    chip("u2", 740, 350, 280, "event sourcing", "info", { size: 20, keys: enter(22) }),
    para("p2", 60, 440, 1160, "Append-only logs sit under almost every data system.", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "Two limits. Every key must fit in memory: two hundred million keys need around sixteen gigabytes."],
    [8, "And a hash map has no order, so there are no range queries."],
    [12, "Sort each file by key, and you get SSTables. Add a memtable and background merging, and you have an LSM tree."],
    [20, "Logs show up everywhere: write-ahead logs, Kafka partitions, event sourcing. Append-only is the foundation."],
  ],
};

const recap = recapScene(
  [
    "Writes are **appends**; the newest entry wins",
    "**Keydir** in memory: one seek per read",
    "**Merge** keeps live keys; hint files speed restarts",
    "Every key must fit in **memory**; no ranges",
    "Sorted files → **SSTables → LSM trees**",
  ],
  [
    "Writes are appends, and the newest entry wins.",
    "The keydir in memory makes every read one seek.",
    "Merging keeps only live keys, and hint files speed up restarts.",
    "But every key must fit in memory, and there are no range queries.",
    "Sort the files, and you're on the road to SSTables and LSM trees.",
  ],
  "Now open the storage engine playground in this lesson, and compare an append-only log with a B-tree.",
);

const spec: ExplainerSpec = {
  slug: "log-structured-storage",
  title: "Log-Structured Storage",
  subtitle: "the log is the database",
  scenes: [intro, idea, keydir, merge, recovery, limits, recap],
};

export default spec;
