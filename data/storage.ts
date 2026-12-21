import { Topic } from "@/lib/types";

/** Storage internals: how databases lay data out on disk, keep it consistent and find it again. Part of the Deep Dives track. */
export const storageInternals: Topic[] = [
  {
    slug: "storage-engines",
    title: "Storage Engines: B-Trees vs LSM Trees",
    level: "Advanced",
    minutes: 35,
    summary:
      "What happens below the SQL: B-trees that update fixed-size pages in place, LSM trees that write sorted immutable files and merge them later, the write-ahead log that makes both durable, and the read, write and space amplification trade-offs that decide which one fits a workload.",
    tags: ["storage-engine", "b-tree", "lsm-tree", "wal", "compaction", "rocksdb"],
    diagram: `write ─► WAL (append + fsync) ─► acknowledged
B-tree:  find leaf page (root → inner → leaf) ─► change it in the buffer pool ─► checkpoint writes the 8 KB page back in place
LSM:     insert into memtable (sorted, in RAM) ─► full at 64 MB ─► flush as an immutable SSTable to L0
         compaction merges SSTables L0 → L1 → … → Ln, dropping overwritten values and old tombstones
read (B-tree): 1 path down the tree, usually 0–1 disk reads (inner pages cached)
read (LSM):    memtable → each L0 file → one file per level; Bloom filters skip files that can't hold the key`,
    sections: [
      {
        h: "What a storage engine does",
        items: [
          "A database's storage engine stores key → value records on disk and supports **get, put, delete and range scans**, surviving crashes. Everything above it (SQL, transactions, replication) builds on those operations.",
          "Disks read and write in **blocks** (4–16 KB). Random block access costs far more than sequential, especially on spinning disks and cloud volumes with IOPS limits.",
          "Every design trades three costs: **read amplification** (disk reads per lookup), **write amplification** (bytes written to disk per byte of data written) and **space amplification** (disk used per byte of live data).",
          "You can't minimise all three at once. B-trees favour reads; LSM trees favour writes; log-structured hash stores favour simple point operations. Knowing which knob each one turns lets you pick a database by workload.",
        ],
      },
      {
        h: "B-trees: sorted pages with high fan-out",
        items: [
          "Data lives in fixed-size **pages** (8 KB in PostgreSQL, 16 KB in InnoDB). Inner pages hold keys and pointers to child pages; leaf pages hold the records (or pointers to them), all sorted by key.",
          "With hundreds of children per page, the tree is shallow: **3–4 levels** reach billions of rows. Root and inner pages are hot, so they stay in memory; a lookup usually costs at most one disk read for the leaf.",
          "Leaves are linked to their neighbours, so a **range scan** seeks once and then reads adjacent pages: the B-tree's great strength.",
          "Nearly every relational database (PostgreSQL, MySQL InnoDB, SQL Server, Oracle, SQLite) uses B-trees for tables and indexes.",
        ],
      },
      {
        h: "B-tree writes: in place, page by page",
        items: [
          "To change a record, find its leaf, bring the page into the **buffer pool**, modify it in memory, and log the change to the WAL. The dirty page is written back later at a **checkpoint**.",
          "A full leaf **splits** into two half-full pages and adds a pointer to the parent (which may split too). Random-key inserts leave pages ~70% full on average; inserting keys in order keeps them nearly full.",
          "The cost: a 100-byte change eventually rewrites a whole 8 KB page, and if the data is much larger than memory, each random insert first needs a **random read** of its leaf. Random-key inserts into a big B-tree are bound by IOPS.",
          "A crash mid-page-write can leave a **torn page**. PostgreSQL writes a full page image to the WAL on the first change after a checkpoint; InnoDB uses a doublewrite buffer.",
        ],
      },
      {
        h: "The write-ahead log: durability for both",
        items: [
          "Before a change is acknowledged it's appended to the **write-ahead log** (WAL, redo log, commit log) and the log is **fsynced**. After a crash, the engine replays the log to redo changes that hadn't reached the main data files.",
          "Appending is sequential and cheap; fsync is the slow part (~0.1–2 ms). **Group commit** lets many concurrent transactions share one fsync, so durability costs latency, not throughput.",
          "Acknowledging before fsync (e.g. `synchronous_commit = off`, `innodb_flush_log_at_trx_commit = 2`) is faster but can lose the last moments of acknowledged writes on power loss.",
          "Checkpoints bound recovery time: everything before the last checkpoint is already in the data files, so only the log after it needs replaying. The WAL also feeds replication and change data capture.",
        ],
      },
      {
        h: "LSM trees: the write path",
        items: [
          "A **log-structured merge tree** never updates in place. A write is appended to the WAL and inserted into the **memtable**, an in-memory sorted structure (often a skip list).",
          "When the memtable reaches a size limit (64 MB is RocksDB's default) it becomes read-only and is **flushed** to disk as an **SSTable**: an immutable file of sorted key-value pairs, with an index block and a Bloom filter.",
          "Every disk write is a large **sequential** write of a whole file, which suits IOPS-limited disks and reduces SSD wear from small random writes.",
          "Updates and deletes are just newer entries; a delete writes a **tombstone**. Old versions are cleaned up later by compaction.",
        ],
      },
      {
        h: "LSM trees: the read path",
        items: [
          "A lookup checks the memtable, then the SSTables from newest to oldest; the first version found wins. Recently flushed files in **L0** can overlap, so each must be checked; in deeper levels at most one file per level can contain the key.",
          "**Bloom filters** (around 10 bits per key, ~1% false positives) let a read skip files that definitely don't contain the key. They matter most for lookups of keys that don't exist, which would otherwise search every file.",
          "A **block cache** keeps hot data blocks, index blocks and filters in memory. With filters and indexes cached, a point read usually costs about one disk read, close to a B-tree.",
          "**Range scans** merge iterators across the memtable and every sorted run. Bloom filters can't help with ranges, so scans cost more than in a B-tree, especially when there are many runs.",
        ],
      },
      {
        h: "Compaction: leveled, tiered and time-window",
        items: [
          "**Compaction** merges SSTables, keeping only the newest version of each key and dropping tombstones that are old enough. It's what keeps reads fast and space bounded, paid for with background I/O.",
          "**Leveled** (RocksDB/LevelDB default, Cassandra LCS): each level is ~10× bigger than the one above and holds non-overlapping files. Reads check at most one file per level and space amplification is ~1.1×, but each byte is rewritten ~10–30 times.",
          "**Size-tiered** (Cassandra STCS, RocksDB universal): merge files of similar size together. Much less rewriting (higher write throughput) but more overlapping runs to check on reads and up to **2× disk space** during big merges.",
          "**Time-window** (Cassandra TWCS): group data by time bucket and never merge across buckets; ideal for time-series with TTLs, where whole files expire at once.",
        ],
      },
      {
        h: "When compaction falls behind",
        items: [
          "If data arrives faster than compaction can merge it, files pile up in L0. Every read must check each of them, so reads slow down and space grows.",
          "Engines protect themselves: RocksDB **slows writes** when L0 reaches 20 files (to 16 MB/s by default) and **stops writes** at 36. Clients see write latency spikes and timeouts: a **write stall**.",
          "Size the system so sustained ingest × write amplification stays well under disk bandwidth and compaction throughput, with headroom for bursts. More compaction threads, tiered compaction or more nodes all help.",
          "Monitor pending compaction bytes, L0 file count, stall time and disk space headroom, and alert before they become user-visible.",
        ],
      },
      {
        h: "Amplification side by side",
        items: [
          "**B-tree**: read amp ~1 (one leaf), write amp roughly page size ÷ change size for random updates (plus WAL), space amp ~1.3–1.5 from half-full pages and fragmentation.",
          "**LSM leveled**: read amp ~1 with filters and caching (more for ranges), write amp ~10–30, space amp ~1.1. **LSM tiered**: write amp lower, read amp and space amp higher.",
          "Key order matters for B-trees: **time-ordered keys** (auto-increment, Snowflake, UUIDv7) append to the right-most leaf, which stays in memory; random UUIDv4 keys scatter inserts across the whole tree.",
          "Measure with your own data: value sizes, key distribution, read/write mix and dataset size relative to RAM change the answer more than the engine's name.",
        ],
      },
      {
        h: "Choosing an engine",
        items: [
          "**B-tree** (PostgreSQL, MySQL InnoDB, SQLite, most relational databases): read-heavy OLTP, range queries, predictable latency, secondary indexes and transactions.",
          "**LSM** (RocksDB, LevelDB, Cassandra, ScyllaDB, HBase, and the storage layer of CockroachDB, TiKV and MyRocks): write-heavy ingest, time-series, event logs, large datasets on cheaper disks.",
          "Many systems mix them: MongoDB's WiredTiger is B-tree based but can use LSM tables; MyRocks swaps InnoDB for RocksDB under MySQL to cut space and write amplification (Meta did this for its user database).",
          "In interviews, name the workload first (\"80K writes/s of time-series, reads by recent range\"), then the structure and its costs (\"LSM, time-window compaction, Bloom filters, watch compaction debt\").",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// A minimal LSM tree: WAL + memtable + immutable sorted runs + compaction.
class LSM {
  private mem = new SortedMap<string, string | typeof TOMBSTONE>();
  private runs: SSTable[] = [];                    // newest first

  async put(k: string, v: string | typeof TOMBSTONE) {
    await this.wal.append(k, v);                   // sequential append
    await this.wal.fsync();                        // group commit shares this across writers
    this.mem.set(k, v);
    if (this.mem.bytes > 64 * MB) await this.flush();
  }
  del = (k: string) => this.put(k, TOMBSTONE);

  async get(k: string) {
    const m = this.mem.get(k);
    if (m !== undefined) return m === TOMBSTONE ? null : m;
    for (const run of this.runs) {
      if (!run.bloom.mightContain(k)) continue;   // skip ~99% of files that don't have k
      const v = await run.find(k);                 // sparse index → one block read
      if (v !== undefined) return v === TOMBSTONE ? null : v;
    }
    return null;
  }

  private async flush() {
    const run = await SSTable.write(this.mem.entries());   // one sequential write, sorted
    this.runs.unshift(run);
    this.mem = new SortedMap();
    await this.wal.truncateBefore(run.maxSeq);
    if (this.runs.length > 8) this.compact();      // background in real engines
  }

  private async compact() {
    const merged = await SSTable.write(mergeNewestWins(this.runs)); // drops shadowed versions
    this.runs = [merged];                          // and tombstones older than every snapshot
  }
}

// B-tree insert, for contrast: read the leaf, change it in place, split when full.
async function btreeInsert(tree: BTree, k: string, v: string) {
  const leaf = await tree.findLeaf(k);             // root + inner pages cached; leaf may be a disk read
  await tree.wal.append({ page: leaf.id, k, v });
  leaf.insertSorted(k, v);                         // dirty page, written back at checkpoint
  if (leaf.bytes > PAGE_SIZE) await tree.split(leaf); // half the keys move to a new page
}`,
    },
    tradeoffs: [
      ["B-tree", "Read-heavy OLTP, range scans, many secondary indexes", "Random I/O for random-key writes; page-sized write amplification"],
      ["LSM, leveled compaction", "Write-heavy with frequent point reads", "Each byte rewritten ~10–30×; compaction I/O"],
      ["LSM, size-tiered compaction", "Very high ingest", "More sorted runs per read; up to 2× space"],
      ["LSM, time-window compaction", "Time-series with TTL", "Poor for updates to old data"],
      ["fsync before acknowledging", "Anything you can't lose", "~1 ms latency (group commit keeps throughput)"],
      ["Acknowledge before fsync", "Caches, metrics you can lose", "Last moments of writes lost on power failure"],
      ["Random keys (UUIDv4)", "Unguessable ids where order doesn't matter", "Scattered B-tree inserts, cache misses, page splits"],
      ["Time-ordered keys (UUIDv7, Snowflake)", "Insert-heavy B-trees", "Hot right-most page under extreme concurrency"],
    ],
    questions: [
      "Explain how a B-tree and an LSM tree each handle a write and a read.",
      "What are read, write and space amplification? Estimate them for a B-tree and a leveled LSM tree.",
      "Why are random-key inserts slow in a large B-tree, and what can you change?",
      "What is the WAL for, and what does group commit buy you?",
      "Why do LSM trees need Bloom filters? What workload makes them essential?",
      "Compare leveled and size-tiered compaction. When would you choose each?",
      "Your RocksDB-based service shows periodic write latency spikes during a traffic peak. What's happening?",
      "Which engine would you choose for 100K writes/s of metrics read by recent time range? For an e-commerce order database?",
      "How do deletes work in an LSM tree, and what problems do tombstones cause?",
      "What happens to acknowledged writes if a server loses power with fsync disabled?",
    ],
    staff: [
      "Frames engine choice by read/write/space amplification against the actual workload and dataset-to-RAM ratio.",
      "Knows the B-tree's IOPS problem with random keys and fixes it with key design (time-ordered ids) before switching engines.",
      "Chooses compaction strategy per table (leveled, tiered, time-window) and sizes ingest below compaction throughput with headroom.",
      "Treats durability settings (fsync, group commit, full-page writes) as explicit product decisions about acceptable loss.",
      "Monitors compaction debt, L0 count, stalls and disk headroom as leading indicators, not just latency.",
    ],
  },
  {
    slug: "mvcc-isolation",
    title: "MVCC and Transaction Isolation Levels",
    level: "Advanced",
    minutes: 30,
    summary:
      "How databases let many transactions run at once without readers blocking writers: multi-version concurrency control (tuple versions in PostgreSQL, undo logs in InnoDB), the anomalies each isolation level allows (lost updates, write skew, phantoms), how serializable isolation is really implemented, and what MVCC costs (vacuum, bloat, long transactions).",
    tags: ["mvcc", "isolation", "transactions", "postgres", "innodb", "serializable"],
    diagram: `T1 (snapshot at xid 100) reads row 7 ─► sees version created by xid 95 (committed before the snapshot)
T2 (xid 101) updates row 7 ─► new version (xmin 101); old version marked xmax 101 — T1 keeps reading the old one
commit of T2 ─► new snapshots see the new version; old version becomes dead once no snapshot needs it
VACUUM / purge ─► removes dead versions, frees space, keeps indexes small
isolation: read committed (new snapshot per statement) · repeatable read / snapshot (one per transaction) · serializable (SSI or 2PL)`,
    sections: [
      {
        h: "The problem: concurrency without chaos",
        items: [
          "Databases run thousands of transactions at once. Without control, they see each other's half-finished work and overwrite each other's changes.",
          "The simplest correct approach is **locking**: readers take shared locks, writers exclusive ones. But then a long report blocks every update to the rows it reads, and vice versa.",
          "**Multi-version concurrency control (MVCC)** keeps several versions of each row. Each transaction reads from a consistent **snapshot**, so **readers never block writers and writers never block readers**. Writers still conflict with writers.",
          "PostgreSQL, MySQL InnoDB, Oracle, SQL Server (with snapshot isolation), CockroachDB and most modern databases use MVCC.",
        ],
      },
      {
        h: "The anomalies to know",
        items: [
          "**Dirty read**: seeing another transaction's uncommitted change, which may be rolled back.",
          "**Non-repeatable read**: reading the same row twice in a transaction and getting different values because someone committed in between. **Phantom**: re-running a query and getting new rows that now match.",
          "**Lost update**: two transactions read a value, both compute a new one from it and write; one change silently disappears (two +$10 deposits become one).",
          "**Write skew**: two transactions read overlapping data, each checks a rule and updates *different* rows; together they break the rule (both on-call doctors go off call because each saw the other was on).",
        ],
      },
      {
        h: "Isolation levels: the standard vs reality",
        items: [
          "The SQL standard defines **read uncommitted, read committed, repeatable read and serializable** by which anomalies they forbid, but databases implement them differently, so names alone don't tell you much.",
          "**Read committed** (PostgreSQL's default, Oracle's default): each *statement* sees a fresh snapshot of committed data. No dirty reads, but non-repeatable reads, phantoms and lost updates are possible.",
          "**Repeatable read** in PostgreSQL is **snapshot isolation**: one snapshot for the whole transaction, no phantoms, concurrent updates to the same row abort with a serialization error, but write skew is still possible. InnoDB's repeatable read (MySQL's default) reads from a snapshot but updates the *latest* row version and does not detect lost updates.",
          "Oracle's \"serializable\" is really snapshot isolation. Always check what your database's level actually guarantees.",
        ],
      },
      {
        h: "MVCC in PostgreSQL: versions in the table",
        items: [
          "Each row version (tuple) carries **xmin** (the transaction id that created it) and **xmax** (the one that deleted or replaced it, if any).",
          "An UPDATE never changes a tuple in place: it marks the old one with xmax and inserts a **new tuple** with a new xmin. A DELETE just sets xmax.",
          "A **snapshot** records which transactions had committed when it was taken. A tuple is visible if its xmin committed before the snapshot and its xmax didn't.",
          "Every new version needs new index entries too, unless it's a **HOT update** (no indexed column changed and the new version fits on the same page), which is why a lower `fillfactor` can help update-heavy tables.",
        ],
      },
      {
        h: "MVCC in InnoDB and Oracle: undo logs",
        items: [
          "InnoDB and Oracle update the row **in place** and copy the previous version into an **undo log**. Each row points to its undo chain.",
          "A reader whose snapshot (read view) is older than the row's last change walks back along the undo chain to rebuild the version it should see.",
          "The table stays compact (no dead tuples in it), but old snapshots make reads slower as undo chains grow, and the undo space can bloat.",
          "A background **purge** thread removes undo records once no active read view needs them. Watch InnoDB's history list length.",
        ],
      },
      {
        h: "Snapshot isolation and its gap",
        items: [
          "Snapshot isolation prevents dirty reads, non-repeatable reads and phantoms within the snapshot, and with **first-updater-wins** (PostgreSQL) it aborts one of two transactions updating the same row.",
          "It does not prevent **write skew**, because the two transactions update *different* rows: nothing conflicts at the row level, yet the combined result violates a rule both checked.",
          "Typical cases: \"at least one doctor on call\", \"no double-booking of a meeting room\" (two inserts into an empty time slot), \"username must be unique\" without a unique constraint, \"balance across accounts must stay positive\".",
          "Fixes: serializable isolation, locking the rows you read (`SELECT … FOR UPDATE`), a unique or exclusion constraint, or **materialising the conflict** (a row per room-slot that both transactions must update).",
        ],
      },
      {
        h: "Serializable: three ways to get it",
        items: [
          "**Actual serial execution**: run transactions one at a time on one thread (Redis, VoltDB). Simple and fast if every transaction is short and data fits in memory.",
          "**Two-phase locking (2PL)**: hold shared locks on everything read and exclusive locks on everything written until commit, including range (predicate/next-key) locks to stop phantoms. MySQL's SERIALIZABLE and SQL Server's work this way. Correct, but readers and writers block each other and deadlocks are common.",
          "**Serializable snapshot isolation (SSI)**: PostgreSQL's SERIALIZABLE (since 9.1). Transactions run on snapshots without blocking; the database tracks read/write dependencies and **aborts** one transaction when a dangerous pattern appears.",
          "With SSI and 2PL, **clients must retry** aborted transactions. Wrap transactions in a retry loop with backoff, and keep them short.",
        ],
      },
      {
        h: "Practical fixes for lost updates",
        items: [
          "**Atomic updates**: `UPDATE accounts SET balance = balance + 10 WHERE id = 7` lets the database apply it to the latest version. Best when the change can be expressed in SQL.",
          "**Pessimistic locking**: `SELECT … FOR UPDATE` locks the row until commit, so a second reader waits. Simple; lock rows in a consistent order to avoid deadlocks.",
          "**Optimistic locking**: a `version` column; `UPDATE … SET …, version = version + 1 WHERE id = 7 AND version = 3`; zero rows updated means someone else won, so reload and retry. Good for low contention and long user think-time.",
          "**Constraints** do the job for invariants: unique indexes, check constraints, exclusion constraints (no overlapping bookings). They hold under any isolation level.",
        ],
      },
      {
        h: "What MVCC costs: dead versions and long transactions",
        items: [
          "Old versions must be cleaned up once no snapshot needs them: PostgreSQL's **VACUUM** (autovacuum) removes dead tuples and their index entries; InnoDB's purge removes undo records.",
          "Update-heavy tables accumulate dead tuples faster than vacuum removes them: **bloat**. Tables and indexes grow, caches hold less useful data, and scans slow down. Tune autovacuum per table.",
          "A **long-running transaction** (or an abandoned \"idle in transaction\" session, or a replica with hot_standby_feedback running a long query) holds an old snapshot, so *nothing* newer can be cleaned. Bloat grows across the whole database. Set statement and idle-in-transaction timeouts.",
          "PostgreSQL's 32-bit transaction ids wrap around; vacuum must **freeze** old tuples regularly. If it can't, the database eventually stops accepting writes to protect data.",
        ],
      },
      {
        h: "Choosing a level in practice",
        items: [
          "Most applications run at **read committed** and protect specific invariants with atomic updates, row locks, optimistic versions and constraints.",
          "Use **serializable** (with retries) when invariants span multiple rows and are hard to protect by hand: financial ledgers, inventory with complex rules, scheduling.",
          "Use **repeatable read/snapshot** for consistent reports and exports that read many tables, keeping them short or running them on a replica.",
          "In interviews, name the anomaly first (\"this is write skew\"), then the fix and its cost (\"serializable with a retry loop, or a constraint\").",
        ],
      },
    ],
    code: {
      lang: "sql",
      src: `-- Write skew under snapshot isolation (REPEATABLE READ in PostgreSQL).
-- Rule: at least one doctor must be on call for shift 12.
-- T1 (Alice)                                  -- T2 (Bob), at the same time
BEGIN ISOLATION LEVEL REPEATABLE READ;         BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT count(*) FROM on_call                   SELECT count(*) FROM on_call
 WHERE shift = 12;            -- 2               WHERE shift = 12;            -- 2
UPDATE on_call SET active = false              UPDATE on_call SET active = false
 WHERE shift = 12 AND doctor = 'alice';         WHERE shift = 12 AND doctor = 'bob';
COMMIT;  -- ok                                 COMMIT;  -- ok, different row: nobody on call!

-- Fix A: SERIALIZABLE (SSI). One of the two commits fails with
--   ERROR: could not serialize access due to read/write dependencies among transactions
-- and the application retries it, now seeing count = 1.

-- Fix B: lock what you read.
SELECT doctor FROM on_call WHERE shift = 12 AND active FOR UPDATE;

-- Lost update fixes:
UPDATE accounts SET balance = balance + 10 WHERE id = 7;                 -- atomic
UPDATE docs SET body = $1, version = version + 1
 WHERE id = 7 AND version = $2;                                          -- optimistic: 0 rows → retry

-- MVCC housekeeping in PostgreSQL:
SELECT relname, n_dead_tup, last_autovacuum FROM pg_stat_user_tables ORDER BY n_dead_tup DESC LIMIT 5;
SELECT pid, now() - xact_start AS age, state FROM pg_stat_activity
 WHERE xact_start IS NOT NULL ORDER BY age DESC LIMIT 5;                 -- long transactions block cleanup
SET idle_in_transaction_session_timeout = '60s';`,
    },
    tradeoffs: [
      ["Read committed", "Most OLTP with explicit protections", "Lost updates and write skew unless you guard against them"],
      ["Snapshot / repeatable read", "Consistent multi-table reads, reports", "Write skew; long snapshots hold back cleanup"],
      ["Serializable (SSI)", "Multi-row invariants", "Aborts under contention; clients must retry"],
      ["Serializable (2PL)", "Strict correctness, low concurrency", "Blocking, deadlocks, lower throughput"],
      ["Atomic UPDATE", "Changes expressible in SQL", "Limited to single-statement logic"],
      ["SELECT … FOR UPDATE", "Short read-modify-write on hot rows", "Waiting, deadlock risk"],
      ["Optimistic version column", "Low contention, user think-time", "Retries under contention"],
      ["Versions in the table (PostgreSQL)", "Fast rollback, simple reads", "Dead tuples, vacuum, index churn"],
      ["Undo logs (InnoDB, Oracle)", "Compact tables", "Long undo chains slow old snapshots"],
    ],
    questions: [
      "What is MVCC and why don't readers block writers?",
      "Describe dirty reads, non-repeatable reads, phantoms, lost updates and write skew with examples.",
      "Two requests add $10 to the same balance at the same time and only one sticks. Why, and what are three fixes?",
      "What does PostgreSQL's REPEATABLE READ guarantee, and how is MySQL's different?",
      "Explain write skew with the on-call doctors example. Which isolation level or technique prevents it?",
      "How does serializable snapshot isolation differ from two-phase locking?",
      "A table's size doubled over a month though row count is flat. What happened and how do you fix it?",
      "Why can one idle transaction slow down a whole PostgreSQL database?",
      "How would you prevent double-booking a meeting room?",
      "What must the application do when it uses SERIALIZABLE?",
    ],
    staff: [
      "Names the anomaly precisely and picks the cheapest guard: atomic update, lock, version, constraint or serializable.",
      "Knows how specific databases implement levels (PostgreSQL SI/SSI vs InnoDB RR vs Oracle) instead of trusting the names.",
      "Designs retry loops and short transactions as part of any serializable or optimistic design.",
      "Understands MVCC's operational costs (vacuum, bloat, freezing, undo growth) and guards against long transactions with timeouts and monitoring.",
      "Materialises conflicts or uses exclusion constraints for booking-style invariants.",
    ],
  },
  {
    slug: "indexing-query-planning",
    title: "Indexes and Query Planning",
    level: "Advanced",
    minutes: 35,
    summary:
      "How indexes make queries fast and how the database decides whether to use them: composite index column order, covering indexes and index-only scans, selectivity and statistics, sargable predicates, the cost-based planner and EXPLAIN, keyset pagination, and what every extra index costs on writes.",
    tags: ["indexes", "query-planner", "explain", "postgres", "mysql", "performance"],
    diagram: `SQL ─► parser ─► rewriter ─► planner/optimizer ─► executor ─► rows
planner: for each table, possible access paths (seq scan, index scan, index-only scan, bitmap scan)
         × join orders × join methods (nested loop, hash join, merge join)
         cost = estimated pages × page cost + estimated rows × CPU cost   (estimates come from statistics)
statistics (ANALYZE): row counts, distinct values, most common values, histograms, physical correlation
EXPLAIN ANALYZE: chosen plan with estimated vs actual rows and time at every step`,
    sections: [
      {
        h: "What an index is",
        items: [
          "An index is a separate data structure (usually a **B-tree**) holding a column's values in sorted order, each pointing to the row it came from. It turns \"scan every row\" into \"walk a few pages\".",
          "In PostgreSQL, the table is an unordered **heap** and every index points to row locations. In InnoDB, the table itself is a B-tree **clustered** by primary key, and secondary indexes store the primary key, so a secondary lookup is two tree walks.",
          "A clustered primary key makes range queries on it fast and keeps related rows together. A random primary key (UUIDv4) scatters inserts and bloats every secondary index that stores it.",
          "Indexes are not free: each one is updated on every insert and on updates to its columns, takes disk space, and competes for memory.",
        ],
      },
      {
        h: "Composite indexes and column order",
        items: [
          "An index on `(user_id, created_at)` is sorted by user_id, then by created_at within each user. It serves `user_id = ?`, `user_id = ? AND created_at > ?`, and `user_id = ? ORDER BY created_at DESC LIMIT 20` with no sort.",
          "It can't efficiently serve `created_at > ?` alone: the **leftmost-prefix rule**. An index on `(created_at, user_id)` doesn't help `user_id = ?` much either; the database would have to check every entry.",
          "Rule of thumb: **equality columns first, then the range or sort column**. Put the ORDER BY column in the index so LIMIT can stop after a few rows instead of sorting everything.",
          "Check with your biggest tenants: an index on `(user_id)` alone is fine for a user with 20 orders and terrible for an account with 10,000, which must fetch and sort them all.",
        ],
      },
      {
        h: "Covering indexes and index-only scans",
        items: [
          "After finding entries in an index, the database usually fetches each row from the table (a **heap fetch**), often a random read per row.",
          "If the index contains every column the query needs, it can skip the table: an **index-only scan**. Add non-key columns with `INCLUDE (total, status)` (PostgreSQL, SQL Server) or by appending them to the key (MySQL).",
          "PostgreSQL can only skip the heap for pages its **visibility map** marks all-visible, which depends on vacuum running regularly. Check \"Heap Fetches\" in EXPLAIN ANALYZE.",
          "Covering indexes are bigger and cost more to maintain; use them for the few hottest queries.",
        ],
      },
      {
        h: "Selectivity: when an index isn't worth it",
        items: [
          "An index helps when a query returns a **small fraction** of rows. Fetching 60% of a table through an index means millions of random reads, far slower than reading the table sequentially.",
          "The planner chooses between a **sequential scan**, an **index scan** (few rows), and a **bitmap scan** (medium: collect matching row locations, sort them by page, read each page once).",
          "**Correlation** matters: rows inserted in created_at order are physically in that order, so a created_at range reads adjacent pages. A random column like status jumps all over the table.",
          "Low-cardinality columns (status, boolean flags) rarely deserve a full index. A **partial index** (`WHERE status = 'pending'`) indexes only the rare rows you query.",
        ],
      },
      {
        h: "Sargable predicates",
        items: [
          "An index on created_at stores created_at values, so `WHERE date(created_at) = '2026-12-01'` can't use it: the database would have to compute date() for every row. Same for `lower(email) = ?`, `amount + 0 > 100`, implicit type casts, and `LIKE '%term'` with a leading wildcard.",
          "Rewrite as a condition on the bare column: `created_at >= '2026-12-01' AND created_at < '2026-12-02'`. Predicates the index can use are called **sargable**.",
          "Or create an **expression index** on exactly the expression used: `CREATE INDEX ON users (lower(email))`.",
          "Mismatched types are a classic hidden cause: comparing a varchar column to a numeric parameter can force a cast on every row and a full scan.",
        ],
      },
      {
        h: "Other index types",
        items: [
          "**Hash**: equality only, no ranges or ordering. Rarely better than a B-tree.",
          "**GIN** (inverted index): for values containing many elements: full-text search, JSONB containment, arrays. **GiST / SP-GiST**: geometric and range types, nearest-neighbour search (PostGIS).",
          "**BRIN**: stores min/max per block range; tiny, and very effective for huge append-only tables whose values correlate with physical order (timestamps in logs).",
          "**Unique** indexes enforce constraints as well as speed lookups; **partial** and **expression** indexes target specific queries.",
        ],
      },
      {
        h: "How the planner chooses",
        items: [
          "The planner enumerates possible plans (access path per table, join order, join method) and estimates each one's **cost** from statistics: pages to read × page cost (`random_page_cost` defaults to 4× `seq_page_cost`, often lowered to ~1.1 on SSDs) plus rows × CPU cost.",
          "**Statistics** come from ANALYZE (and autovacuum): row counts, null fraction, distinct values, **most common values** and **histograms** per column, plus physical correlation.",
          "**Join methods**: nested loop (few outer rows, indexed inner), hash join (large unsorted inputs, one fits in memory), merge join (both sorted on the join key).",
          "Estimates assume columns are independent. Correlated columns (city and zip code) make estimates far too low; **extended statistics** (`CREATE STATISTICS`) fix that.",
        ],
      },
      {
        h: "Reading EXPLAIN ANALYZE",
        items: [
          "`EXPLAIN` shows the chosen plan and estimates; `EXPLAIN (ANALYZE, BUFFERS)` runs the query and adds actual rows, time, loops and pages read at every node.",
          "The most useful check: **estimated vs actual rows**. A 1,000× gap means the planner was working from wrong information (stale or missing statistics, correlated columns, an unknown parameter) and probably chose badly.",
          "After bulk loads or big deletes, run **ANALYZE**; a planner still thinking a status matches 2,000 rows when it now matches 12 million will pick an index scan that takes minutes.",
          "Watch for: Seq Scan with \"Rows Removed by Filter\" in the millions, Sort nodes spilling to disk, nested loops with huge loop counts, and Heap Fetches on index-only scans.",
        ],
      },
      {
        h: "Pagination and sorting",
        items: [
          "`ORDER BY created_at DESC OFFSET 200000 LIMIT 20` must read and throw away 200,000 rows to return 20. Cost grows linearly with page depth, and crawlers love deep pages.",
          "**Keyset (cursor) pagination**: `WHERE (created_at, id) < (:last_created, :last_id) ORDER BY created_at DESC, id DESC LIMIT 20` seeks straight to the next page in constant time. Include a unique tie-breaker.",
          "The trade-off: no jumping to page 500; clients pass an opaque cursor instead. Most feeds and APIs don't need page numbers.",
          "Top-N queries (`ORDER BY score DESC LIMIT 10`) are cheap with an index on the sort column; without one, the database scans everything to sort.",
        ],
      },
      {
        h: "What indexes cost, and keeping them healthy",
        items: [
          "Every insert updates every index; each index update is often a random leaf write. A table with ten indexes may do ten times the write I/O of the table alone.",
          "Indexes need memory to be fast: an index that doesn't fit in cache turns lookups into disk reads.",
          "Audit regularly: `pg_stat_user_indexes` (idx_scan = 0) or MySQL's `sys.schema_unused_indexes` find indexes nobody uses; duplicates and prefixes of other indexes can usually go.",
          "Build indexes on live tables without blocking writes (`CREATE INDEX CONCURRENTLY` in PostgreSQL, online DDL in MySQL), and watch for bloat on update-heavy indexes (REINDEX CONCURRENTLY).",
        ],
      },
    ],
    code: {
      lang: "sql",
      src: `-- Hot query: a user's latest orders.
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, created_at, total FROM orders
WHERE user_id = 42 ORDER BY created_at DESC LIMIT 20;

-- Before: Seq Scan on orders (rows removed by filter: 19,999,980) → Sort → Limit   ~1.6 s
CREATE INDEX CONCURRENTLY orders_user_created_idx ON orders (user_id, created_at);
-- After: Index Scan Backward using orders_user_created_idx (rows=20)               ~2 ms
CREATE INDEX CONCURRENTLY orders_user_created_cov ON orders (user_id, created_at) INCLUDE (total);
-- Index Only Scan … Heap Fetches: 0                                                ~0.3 ms

-- Sargable rewrite (or an expression index)
SELECT * FROM orders WHERE created_at >= '2026-12-01' AND created_at < '2026-12-02';
CREATE INDEX ON users (lower(email));

-- Partial index for the rare rows you actually query
CREATE INDEX orders_pending_idx ON orders (created_at) WHERE status = 'pending';

-- Keyset pagination with a unique tie-breaker
SELECT * FROM orders
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- Statistics: refresh after bulk changes; teach the planner about correlated columns
ANALYZE orders;
CREATE STATISTICS addr_stats (dependencies) ON city, zip FROM addresses;

-- Unused indexes
SELECT relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY pg_relation_size(indexrelid) DESC;`,
    },
    tradeoffs: [
      ["No index", "Small tables, rare queries", "Full scans that grow with the table"],
      ["Single-column index", "Simple equality filters", "Sorts and heap fetches for everything else"],
      ["Composite (equality, then sort)", "Hot filtered + sorted queries", "Only serves its leftmost prefixes"],
      ["Covering / INCLUDE", "The few hottest read queries", "Bigger index, more write cost"],
      ["Partial index", "Queries on a rare subset", "Only used when the query repeats the predicate"],
      ["Expression index", "Queries on lower(), date() etc.", "Must match the expression exactly"],
      ["BRIN", "Huge append-only, time-correlated tables", "Useless when values aren't physically ordered"],
      ["OFFSET pagination", "Small tables, page numbers needed", "Cost grows with page depth"],
      ["Keyset pagination", "Feeds, APIs, exports", "No random page jumps"],
      ["Many indexes", "Read-heavy tables with varied queries", "Slower writes, more memory and disk"],
    ],
    questions: [
      "A query filters on user_id and sorts by created_at with LIMIT 20. Design the index and explain the column order.",
      "Why might the database ignore an index you just created?",
      "What is a covering index, and what does PostgreSQL need for an index-only scan to skip the table?",
      "Why can't `WHERE date(created_at) = ?` use an index on created_at? Give two fixes.",
      "How does a cost-based planner decide between a sequential scan and an index scan?",
      "EXPLAIN ANALYZE shows estimated rows 2,000 and actual 12,000,000. What do you do?",
      "Why is OFFSET pagination slow on deep pages, and how does keyset pagination work?",
      "A table has 12 indexes and inserts are slow. How do you decide which to drop?",
      "When would you use GIN, GiST or BRIN instead of a B-tree?",
      "How does a secondary index lookup differ between PostgreSQL and InnoDB?",
    ],
    staff: [
      "Designs indexes from the hottest queries (equality, then range/sort; covering for the top few) and tests with the largest tenants.",
      "Reads EXPLAIN ANALYZE fluently and goes straight to estimated vs actual rows, then fixes statistics or predicates.",
      "Keeps predicates sargable, uses expression/partial indexes deliberately, and knows selectivity and correlation limits.",
      "Treats index count as a write-cost budget, audits usage, and builds/rebuilds online.",
      "Pushes APIs to keyset pagination and avoids designs that need deep OFFSETs or unbounded sorts.",
    ],
  },
  {
    slug: "log-structured-storage",
    title: "Log-Structured Storage: Bitcask and Append-Only Logs",
    level: "Core",
    minutes: 25,
    summary:
      "The simplest durable store is an append-only log. Bitcask turns one into a fast key-value store with an in-memory hash index, merge compaction and hint files for quick restarts. See where it shines, where it breaks (keys must fit in RAM, no range queries), and how the same log idea powers LSM trees, Kafka and write-ahead logs.",
    tags: ["log-structured", "bitcask", "hash-index", "compaction", "append-only", "kafka"],
    diagram: `put(k, v) ─► append [crc | timestamp | key size | value size | key | value] to the active data file
          └─► keydir (hash table in RAM): k → (file id, offset, size, timestamp)
get(k)    ─► keydir lookup (memory) ─► one disk read at (file, offset)
delete(k) ─► append a tombstone; remove k from the keydir
active file full ─► closed (immutable); a new active file starts
merge ─► rewrite only live entries from old files + write hint files ─► delete old files
restart ─► rebuild keydir from hint files (fast) or by scanning every data file (slow)`,
    sections: [
      {
        h: "The idea: the log is the database",
        items: [
          "The simplest way to store data durably is to **append** each change to the end of a file. Appends are sequential (the fastest I/O a disk does), never overwrite existing data, and are easy to recover after a crash.",
          "The catch is reading: to find a key's latest value, you'd have to scan the whole log. Adding an **index** fixes that, and different index choices give different engines.",
          "A hash index in memory gives **Bitcask**. Sorting the log in chunks and indexing them gives the **LSM tree**. The log itself, read in order, is what **Kafka** and write-ahead logs are.",
          "Bitcask, the default storage backend of the Riak database, is the clearest example of the hash-index approach.",
        ],
      },
      {
        h: "Bitcask's layout",
        items: [
          "Data lives in a directory of **data files**. Exactly one, the **active** file, is open for appending; when it reaches a size limit it's closed and becomes **immutable**.",
          "Each entry is `[CRC | timestamp | key size | value size | key | value]`. The CRC detects a partially written entry at the end of a file after a crash.",
          "In memory, the **keydir** is a hash table mapping every key to the file id, offset, size and timestamp of its latest value.",
          "There is no in-place update anywhere. Old values stay in old files until merge removes them.",
        ],
      },
      {
        h: "Reads and writes",
        items: [
          "**Write**: append one entry to the active file (optionally fsync), then update the keydir. One sequential write per put.",
          "**Read**: look the key up in the keydir (memory), then do **one** disk read at that offset. Often it's in the OS page cache and costs nothing.",
          "**Absent keys** are answered from memory alone: if the keydir doesn't have it, it doesn't exist. No Bloom filter needed.",
          "That gives very predictable latency: every read is one seek, every write one append, regardless of data size.",
        ],
      },
      {
        h: "Deletes and overwrites",
        items: [
          "Overwriting a key appends a new entry and points the keydir at it; the old entry becomes **dead** but still occupies disk.",
          "Deleting appends a special **tombstone** value and removes the key from the keydir. The tombstone must survive in the files until older values of that key are gone, or a restart would bring the key back.",
          "Update-heavy workloads (sessions, counters) therefore create garbage fast: the disk fills with dead values even though live data is small.",
          "Space must be reclaimed by **merging**.",
        ],
      },
      {
        h: "Merge: compaction for a hash log",
        items: [
          "Merge reads the immutable files, keeps only entries that the keydir still points to (the live ones), and writes them into new compact files. Then it deletes the old files.",
          "Because the input files are immutable, merge runs in the background while reads and writes continue on the active file.",
          "Alongside each merged data file it writes a **hint file**: just the keys and their positions, without values.",
          "Merge triggers are configurable (fraction of dead bytes in a file, time windows to avoid peak hours). Without merging, disk usage grows with every overwrite.",
        ],
      },
      {
        h: "Crash recovery and restarts",
        items: [
          "The keydir lives only in memory, so a restart must rebuild it.",
          "Without hint files, Bitcask scans every data file from start to end, which can take many minutes for hundreds of gigabytes. With hint files it reads only keys and positions, much faster.",
          "A crash may leave a half-written entry at the end of the active file; its CRC won't match, so it's discarded.",
          "Durability depends on the sync policy: fsync every write, every N milliseconds, or leave it to the OS. Only fsynced entries are guaranteed to survive power loss.",
        ],
      },
      {
        h: "The limits",
        items: [
          "**Every key must fit in RAM.** At ~40–80 bytes of overhead per key plus the key itself, 200 million keys need roughly 16 GB. Past that the keydir swaps and performance collapses.",
          "**No range queries**: the keydir is a hash table, so keys have no order. \"All keys starting with user:42:\" means walking every key.",
          "Restart time grows with data size (mitigated by hint files), and merge needs spare disk space and I/O.",
          "It's a great fit for a bounded number of keys with frequent reads and writes: sessions, user profiles by id, caches that must survive restarts.",
        ],
      },
      {
        h: "From hash logs to LSM trees",
        items: [
          "Sort each segment by key before writing it and you get **SSTables**. Now a sparse index (one entry per few KB) is enough to find any key, so the keys no longer need to fit in memory.",
          "Sorted segments support **range scans**, and merging sorted files is a cheap streaming merge.",
          "To write sorted segments from random-order writes, buffer them in a sorted in-memory **memtable** with a WAL for durability: that's the LSM tree.",
          "The cost is more work per read (several sorted runs to check, so Bloom filters are needed) and compaction write amplification.",
        ],
      },
      {
        h: "Logs everywhere",
        items: [
          "**Write-ahead logs** in every database are append-only logs replayed after a crash and streamed to replicas.",
          "**Kafka** stores each partition as append-only segment files with an offset index; consumers read sequentially. Old segments are deleted by retention or **compacted** to keep only the latest value per key, the same idea as Bitcask's merge.",
          "**Event sourcing** stores every state change as an event in a log and derives current state by replaying it.",
          "Redis's append-only file (AOF) logs every write and is periodically rewritten to a compact form.",
        ],
      },
      {
        h: "When to use what",
        items: [
          "Keys fit in RAM, point reads and writes only, predictable latency matters: a **hash log** (Bitcask-style).",
          "Write-heavy, larger than RAM, range queries needed: an **LSM tree**.",
          "Read-heavy with ranges, secondary indexes and transactions: a **B-tree**.",
          "Ordered stream consumed by many readers: a **partitioned log** (Kafka). In interviews, say which access patterns drive the choice.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// A tiny Bitcask: append-only data files + an in-memory keydir.
type Loc = { file: number; offset: number; size: number; ts: number };

class Bitcask {
  keydir = new Map<string, Loc>();
  active = 0; offset = 0;

  async put(key: string, value: Buffer) {
    const entry = encode({ crc: 0, ts: Date.now(), key, value });  // crc filled in by encode
    await files.append(this.active, entry);            // one sequential write
    if (SYNC_EACH_WRITE) await files.fsync(this.active);
    this.keydir.set(key, { file: this.active, offset: this.offset, size: entry.length, ts: Date.now() });
    this.offset += entry.length;
    if (this.offset > MAX_FILE) { this.active++; this.offset = 0; }   // old file is now immutable
  }

  async get(key: string) {
    const loc = this.keydir.get(key);
    if (!loc) return null;                              // absent keys: answered from memory
    const e = decode(await files.read(loc.file, loc.offset, loc.size));   // one disk read
    return e.value;
  }

  async del(key: string) {
    await this.put(key, TOMBSTONE);                     // must outlive older values of key
    this.keydir.delete(key);
  }

  // Merge immutable files: keep only entries the keydir still points to.
  async merge(old: number[]) {
    const out = await files.create(), hints: [string, Loc][] = [];
    for (const f of old) for await (const e of files.scan(f)) {
      const cur = this.keydir.get(e.key);
      if (cur && cur.file === f && cur.offset === e.offset) {          // still live
        const loc = await out.append(e.raw);
        hints.push([e.key, loc]);
        this.keydir.set(e.key, loc);
      }
    }
    await files.writeHints(out.id, hints);              // fast restarts
    await files.remove(old);
  }

  async open() {                                        // rebuild keydir after restart
    for (const f of await files.list()) {
      const src = (await files.hasHints(f)) ? files.readHints(f) : files.scanValidCrc(f);
      for await (const [key, loc] of src) loc.size ? this.keydir.set(key, loc) : this.keydir.delete(key);
    }
  }
}`,
    },
    tradeoffs: [
      ["Hash log (Bitcask)", "Bounded keys, point reads/writes, steady latency", "All keys in RAM; no ranges; merge needed"],
      ["LSM tree", "Large, write-heavy, ranges", "Read work across runs; compaction"],
      ["B-tree", "Read-heavy, ranges, secondary indexes", "Random writes, page-sized updates"],
      ["Merge often", "Overwrite-heavy keys", "Background I/O"],
      ["Merge rarely", "Mostly-insert workloads", "Disk fills with dead values"],
      ["Hint files", "Large datasets, fast restarts", "Extra files written during merge"],
      ["fsync every write", "No acknowledged loss", "Write latency (batch to amortise)"],
      ["Periodic fsync", "Higher throughput", "Last interval lost on power failure"],
    ],
    questions: [
      "Design the simplest durable key-value store you can. How do reads find the latest value?",
      "How does Bitcask handle a read, a write, an overwrite and a delete?",
      "Why must Bitcask keep every key in memory, and what happens when it can't?",
      "How does merge reclaim space without stopping writes?",
      "How does Bitcask rebuild its index after a restart, and how do hint files help?",
      "Why can't Bitcask answer range queries, and what change to the file format fixes that?",
      "How is Kafka's log compaction similar to Bitcask's merge?",
      "You have 50M session keys updated constantly. Would you pick Bitcask, an LSM tree or a B-tree? Why?",
    ],
    staff: [
      "Explains engines as \"a log plus an index\" and picks the index by access pattern and key count vs RAM.",
      "Sizes the keydir (bytes per key × key count) and disk (live data + garbage + merge headroom) up front.",
      "Plans merge scheduling, hint files and sync policy as operational requirements.",
      "Connects the pattern across WALs, LSM trees, Kafka compaction and event sourcing.",
      "Calls out the hard limits (no ranges, RAM-bound keys) before choosing a hash log.",
    ],
  },
];
