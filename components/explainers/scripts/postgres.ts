import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * PostgreSQL under concurrency, explained from zero: MVCC row versions and snapshots, the overselling
 * lost update and its fixes, the three isolation levels in practice, replica lag and pooling, and the
 * scaling path plus index types.
 */

const intro = introScene(
  "PostgreSQL",
  "the safe default, under concurrency",
  "MVCC · lost updates · isolation · replicas · scaling",
  "🐘 🔀 🔒 📈",
  [
    [0.4, "PostgreSQL under concurrency, explained from zero in about three minutes."],
    [6, "It's the default database for most systems, and the bugs hide where transactions overlap."],
  ],
);

const mvcc: Scene = {
  id: "mvcc",
  title: "Versions, not overwrites",
  dur: 30,
  actors: [
    box("tb", 60, 80, 320, 100, "Txn B", { size: 26, sub: "UPDATE balance = 90", tone: "warn", keys: enter(4) }),
    chip("v1", 440, 90, 420, "v1 · balance 100", "info", { size: 21, keys: [...enter(0.5), at(7, { tone: "ghost", text: "v1 · balance 100 (old)" })] }),
    chip("v2", 440, 165, 420, "v2 · balance 90", "ok", { size: 21, keys: enter(7) }),
    box("ta", 920, 80, 300, 100, "Txn A", { size: 26, sub: "still sees 100", tone: "info", keys: enter(10) }),
    para("p1", 60, 270, 1160, "Every UPDATE writes a **new row version**. Readers use a snapshot, so **readers never block writers**.", 24, { keys: enter(16) }),
    para("p2", 60, 370, 1160, "VACUUM later removes old versions. The **write-ahead log** makes commits durable and feeds replicas.", 23, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "Postgres handles concurrency with multi-version concurrency control."],
    [4, "When transaction B updates a balance, it doesn't overwrite the row. It writes a new version."],
    [10, "Transaction A, which started earlier, keeps reading its snapshot and still sees one hundred."],
    [16, "So readers never block writers, and writers never block readers."],
    [21, "Vacuum later removes dead versions. And every change goes first to the write-ahead log, which makes commits durable and feeds the replicas."],
  ],
};

const oversell: Scene = {
  id: "oversell",
  title: "Two buyers, one item",
  dur: 36,
  actors: [
    box("a", 60, 70, 340, 100, "Buyer A", { size: 26, sub: "reads stock = 1", tone: "info", keys: enter(0.3) }),
    box("b", 440, 70, 340, 100, "Buyer B", { size: 26, sub: "reads stock = 1", tone: "info", keys: enter(1) }),
    box("s", 820, 70, 400, 100, "Product 7", { size: 26, sub: "stock = 0, two orders!", tone: "bad", keys: enter(6) }),
    para("p1", 60, 210, 1160, "Both read 1, both write 0: a **lost update**. The default isolation level allows it.", 24, { tone: "bad", keys: enter(12) }),
    code(
      "fx",
      60,
      290,
      1160,
      120,
      "UPDATE products SET stock = stock - 1\n WHERE id = 7 AND stock > 0;          -- 0 rows → sold out\nSELECT … FOR UPDATE;                  -- or lock the row first",
      { size: 19, keys: enter(17) },
    ),
    para("p2", 60, 440, 1160, "Or a **version column**, or CHECK (stock >= 0). Constraints hold at any isolation level.", 23, { tone: "ok", keys: enter(29) }),
  ],
  say: [
    [0.3, "Here's the classic bug. Two buyers want the last item. Both read a stock of one."],
    [6, "Both subtract one in application code and write zero. Two orders, one item."],
    [12, "That's a lost update, and Postgres's default isolation level allows it."],
    [17, "The simplest fix is an atomic update that only succeeds while stock is above zero. If zero rows change, it's sold out."],
    [25, "Or lock the row first with select for update."],
    [29, "Or use a version column, or a check constraint that stock can't go negative. Constraints hold at any isolation level."],
  ],
};

const levelRows: [string, string, Tone][] = [
  ["READ COMMITTED (default)", "a fresh snapshot per statement; lost updates possible", "info"],
  ["REPEATABLE READ", "one snapshot per transaction; conflicting updates abort; write skew possible", "warn"],
  ["SERIALIZABLE", "detects dangerous patterns and aborts one transaction", "ok"],
];

const levels: Scene = {
  id: "levels",
  title: "Isolation levels in practice",
  dur: 32,
  actors: [
    ...levelRows.flatMap(([l, d, tone], k): Actor[] => [
      chip(`l${k}`, 60, 80 + k * 100, 440, l, tone, { size: 20, keys: enter([3, 10, 19][k]) }),
      para(`d${k}`, 540, 86 + k * 100, 680, d, 22, { keys: enter([3.5, 10.5, 19.5][k]) }),
    ]),
    para("p", 60, 400, 1160, "Stronger levels mean **retries**: catch serialization errors and run the transaction again.", 24, { tone: "warn", keys: enter(26) }),
  ],
  say: [
    [0.3, "Postgres has three isolation levels in practice."],
    [3, "Read committed, the default, takes a fresh snapshot for every statement. Lost updates can happen."],
    [10, "Repeatable read uses one snapshot for the whole transaction. If two transactions update the same row, one aborts. But write skew is still possible."],
    [19, "Serializable watches for dangerous read and write patterns between transactions, and aborts one of them."],
    [26, "So the stronger levels come with a rule: catch serialization errors and retry the whole transaction."],
  ],
};

const replicas: Scene = {
  id: "replicas",
  title: "Replicas and pooling",
  dur: 32,
  actors: [
    box("p", 60, 80, 320, 100, "Primary", { size: 28, sub: "all writes", tone: "ok", keys: enter(0.3) }),
    arrow("w", 386, 130, 594, 130, { text: "WAL stream, async", keys: drawIn(2) }),
    box("r", 600, 80, 300, 100, "Replica", { size: 28, sub: "lag: 300 ms", tone: "warn", keys: enter(2.5) }),
    chip("q", 940, 110, 280, "reads old name", "bad", { size: 20, keys: enter(8) }),
    para("p1", 60, 240, 1160, "Saved, refreshed, and the old name is back: the read hit a **lagging replica**.", 24, { tone: "bad", keys: enter(8) }),
    para("p2", 60, 320, 1160, "Read-your-writes: send a user's reads to the **primary** for a few seconds after they write.", 23, { tone: "ok", keys: enter(15) }),
    box("pg", 60, 410, 440, 90, "PgBouncer", { size: 26, sub: "10,000 clients → 200 connections", tone: "info", keys: enter(23) }),
    para("p3", 560, 432, 660, "Each connection is a process: **pool them**.", 23, { keys: enter(25) }),
  ],
  say: [
    [0.3, "To scale reads, add replicas. They replay the write-ahead log asynchronously, so they run a little behind."],
    [8, "A user saves a new name, the page reloads from a replica, and the old name is back."],
    [15, "The fix is read-your-writes: for a few seconds after someone writes, send their reads to the primary."],
    [23, "And put a pooler like PgBouncer in front. Every Postgres connection is a whole process, so thousands of clients share a couple of hundred connections."],
  ],
};

const scale: Scene = {
  id: "scale",
  title: "The scaling path",
  dur: 32,
  actors: [
    chip("s0", 60, 80, 240, "one primary", "ok", { size: 20, keys: enter(0.3) }),
    arrow("a0", 306, 100, 354, 100, { keys: drawIn(1.5) }),
    chip("s1", 360, 80, 240, "+ replicas", "ok", { size: 20, keys: enter(1.5) }),
    arrow("a1", 606, 100, 654, 100, { keys: drawIn(3) }),
    chip("s2", 660, 80, 240, "partitioning", "info", { size: 20, keys: enter(3) }),
    arrow("a2", 906, 100, 954, 100, { keys: drawIn(5) }),
    chip("s3", 960, 80, 260, "sharding", "warn", { size: 20, keys: enter(5) }),
    para("p1", 60, 180, 1160, "One tuned primary takes roughly **10,000–50,000 writes a second**. Shard only past that.", 24, { keys: enter(9) }),
    chip("i0", 60, 280, 270, "B-tree: default", "info", { size: 19, keys: enter(16) }),
    chip("i1", 350, 280, 300, "GIN: JSONB, full text", "info", { size: 19, keys: enter(18) }),
    chip("i2", 670, 280, 260, "GiST: geo, ranges", "info", { size: 19, keys: enter(20) }),
    chip("i3", 950, 280, 270, "BRIN: huge logs", "info", { size: 19, keys: enter(22) }),
    para("p2", 60, 380, 1160, "Plus JSONB, PostGIS and pgvector: one database covers a lot before you need another.", 23, { tone: "ghost", keys: enter(26) }),
  ],
  say: [
    [0.3, "The scaling path has clear steps. One primary, then read replicas, then partitioning big tables by time or tenant, and only then sharding."],
    [9, "A well-tuned primary handles roughly ten to fifty thousand writes a second. Most systems never outgrow it."],
    [16, "Indexes come in several kinds: B-trees by default, GIN for JSON and full text, GiST for geo and ranges, and BRIN for huge append-only tables."],
    [26, "With extensions for geo and vectors, one Postgres covers a lot before you need anything else."],
  ],
};

const recap = recapScene(
  [
    "MVCC: **new versions**, snapshots, no read locks",
    "Lost updates: **atomic UPDATE**, FOR UPDATE, or a version",
    "Stronger isolation means **retries**",
    "Replicas lag: route **read-your-writes** to the primary",
    "Primary → replicas → partitions → **shards**",
  ],
  [
    "Multi-version concurrency means new row versions and snapshots, so reads take no locks.",
    "Prevent lost updates with an atomic update, a row lock, or a version column.",
    "Stronger isolation levels mean retries.",
    "Replicas lag, so route read-your-writes to the primary.",
    "And scale in steps: replicas, then partitions, then shards.",
  ],
  "Now open the Postgres transaction lab in this lesson, and run two buyers against the last item.",
);

const spec: ExplainerSpec = {
  slug: "postgres",
  title: "PostgreSQL",
  subtitle: "the safe default, under concurrency",
  scenes: [intro, mvcc, oversell, levels, replicas, scale, recap],
};

export default spec;
