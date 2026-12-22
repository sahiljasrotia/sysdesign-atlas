import { at, enter, type ExplainerSpec } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Indexes and query planning, explained from zero: what an index is and costs, composite column
 * order, covering indexes and sargable predicates, selectivity and the planner's statistics with
 * EXPLAIN ANALYZE, and keyset pagination.
 */

const intro = introScene(
  "Indexes & Query Planning",
  "why your query is slow",
  "Indexes · column order · selectivity · EXPLAIN",
  "📇 🧭 🔍 ⏱️",
  [
    [0.4, "Indexes and query planning, explained from zero in about three minutes."],
    [6, "Why one query takes two milliseconds, and another takes two minutes."],
  ],
);

const index: Scene = {
  id: "index",
  title: "What an index is",
  dur: 24,
  actors: [
    code("q", 60, 70, 660, 70, "SELECT * FROM users WHERE email = 'ana@x.io'", { size: 19, keys: enter(0.3) }),
    chip("scan", 760, 85, 460, "no index: read 50M rows", "bad", { size: 20, keys: enter(0.8) }),
    box("ix", 60, 190, 460, 100, "Index on email", { size: 26, sub: "sorted emails → row locations", tone: "ok", keys: enter(6) }),
    chip("seek", 580, 215, 440, "seek: about 4 page reads", "ok", { size: 20, keys: enter(11) }),
    para("p1", 60, 340, 1160, "An index is a **sorted copy** of some columns, pointing back to the rows.", 24, { keys: enter(6) }),
    para("p2", 60, 420, 1160, "Every index also costs **write time and space**: add them for real queries.", 23, { tone: "warn", keys: enter(16) }),
  ],
  say: [
    [0.3, "Without an index, finding one email means reading all fifty million rows."],
    [6, "An index is a sorted copy of the email column, with a pointer to each row."],
    [11, "Now the lookup is a seek: a few page reads down a B-tree."],
    [16, "But every index must be updated on every write and takes disk space. Add indexes for queries you actually run."],
  ],
};

const composite: Scene = {
  id: "composite",
  title: "Column order matters",
  dur: 32,
  actors: [
    code("ix", 60, 70, 1160, 70, "INDEX orders (customer_id, created_at)", { size: 21, keys: enter(0.3) }),
    chip("q1", 60, 170, 700, "WHERE customer_id = 7 ORDER BY created_at DESC", "ok", { size: 19, keys: enter(6) }),
    para("r1", 800, 176, 420, "seek, already sorted ✓", 21, { tone: "ok", keys: enter(8) }),
    chip("q2", 60, 240, 700, "WHERE created_at > today", "bad", { size: 19, keys: enter(14) }),
    para("r2", 800, 246, 420, "can't: customer_id comes first", 21, { tone: "bad", keys: enter(15) }),
    para("p1", 60, 350, 1160, "Put **equality columns first**, then the range or sort column.", 24, { keys: enter(21) }),
    para("p2", 60, 430, 1160, "Like a phone book sorted by last name, then first name: useless for first names alone.", 23, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "Indexes can cover several columns. This one sorts orders by customer, then by date."],
    [6, "A customer's latest orders: seek to customer seven, and the rows are already in date order. No sort needed."],
    [14, "But all orders since today can't use it, because dates are only sorted within each customer."],
    [21, "So put equality columns first, then the range or sort column."],
    [25, "It's a phone book: sorted by last name, then first name, useless for first names alone."],
  ],
};

const covering: Scene = {
  id: "covering",
  title: "Covering, and sargable",
  dur: 24,
  actors: [
    code("ix", 60, 70, 1160, 70, "INDEX orders (customer_id, created_at) INCLUDE (total)", { size: 21, keys: enter(0.3) }),
    chip("ios", 60, 170, 560, "index-only scan: never touches the table", "ok", { size: 20, keys: enter(4) }),
    code("bad", 60, 270, 640, 70, "WHERE lower(email) = 'ana@x.io'", { size: 20, keys: enter(10) }),
    chip("fix", 760, 285, 460, "needs an index on lower(email)", "warn", { size: 20, keys: enter(14) }),
    para("p", 60, 400, 1160, "Wrap a column in a function, and a plain index on it **can't be used**.", 24, { tone: "bad", keys: enter(14) }),
  ],
  say: [
    [0.3, "If the index also includes every column the query needs, the database never visits the table at all. That's an index-only scan, and it's very fast."],
    [10, "The other common mistake: wrapping the column in a function."],
    [14, "An index on email can't answer lower of email. The query needs an index on that exact expression, or the data stored in lowercase."],
  ],
};

const planner: Scene = {
  id: "planner",
  title: "When the planner says no",
  dur: 32,
  actors: [
    chip("st", 60, 80, 560, "WHERE status = 'active'  → 90% of rows", "warn", { size: 20, keys: enter(0.3) }),
    chip("seq", 60, 160, 560, "planner picks a sequential scan", "info", { size: 20, keys: enter(4) }),
    para("p1", 60, 250, 1160, "Hopping between index and table for most rows is **slower** than reading the table straight through.", 24, { keys: enter(4) }),
    code("ex", 60, 350, 1160, 90, "Index Scan on orders  (rows estimated: 12, actual: 480,000)\n  → stale statistics: run ANALYZE", { size: 20, keys: enter(20) }),
    para("p2", 60, 480, 1160, "**EXPLAIN ANALYZE**: compare estimated and actual rows first.", 23, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "Sometimes the planner ignores your index, on purpose."],
    [4, "If ninety percent of orders are active, using the index means hopping back and forth for almost every row. Reading the table straight through is cheaper."],
    [13, "The planner decides from statistics: row counts, common values and histograms, gathered by analyze."],
    [20, "When a plan is bad, run explain analyze and compare estimated rows with actual rows. Twelve estimated, four hundred eighty thousand actual, means the statistics are stale."],
  ],
};

const paging: Scene = {
  id: "paging",
  title: "Pagination that scales",
  dur: 26,
  actors: [
    code("bad", 60, 70, 1160, 70, "SELECT … ORDER BY created_at DESC OFFSET 100000 LIMIT 20", { size: 20, keys: [...enter(0.3), at(9, { strike: true })] }),
    chip("c", 60, 170, 560, "reads and throws away 100,000 rows", "bad", { size: 20, keys: enter(3) }),
    code("ok", 60, 270, 1160, 70, "WHERE (created_at, id) < (:last_created, :last_id) ORDER BY created_at DESC, id DESC LIMIT 20", { size: 18, keys: enter(9) }),
    chip("k", 60, 370, 560, "keyset: seeks straight to the next page", "ok", { size: 20, keys: enter(11) }),
    para("p", 60, 460, 1160, "Include a unique tie-breaker like **id**, so no row is skipped or repeated.", 23, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Pagination with a large offset is a slow query in disguise. Page five thousand reads a hundred thousand rows, then throws them away."],
    [9, "Keyset pagination remembers the last row of the page instead, and seeks straight past it. Every page costs the same."],
    [17, "Include a unique tie-breaker, like the ID, so no row is skipped or shown twice."],
  ],
};

const recap = recapScene(
  [
    "An index = a **sorted copy** + pointers",
    "Composite: **equality first**, then range or sort",
    "**Covering** indexes; no functions on indexed columns",
    "Low selectivity → a scan is **cheaper**",
    "**EXPLAIN ANALYZE**, and keyset pagination",
  ],
  [
    "An index is a sorted copy of some columns, with pointers.",
    "In a composite index, equality columns come first, then the range or sort.",
    "Covering indexes skip the table, and functions on a column hide its index.",
    "When most rows match, a full scan is cheaper.",
    "And read explain analyze, and paginate with keysets.",
  ],
  "Now open the query planner playground in this lesson, and drop the index the planner relies on.",
);

const spec: ExplainerSpec = {
  slug: "indexing-query-planning",
  title: "Indexes & Query Planning",
  subtitle: "why your query is slow",
  scenes: [intro, index, composite, covering, planner, paging, recap],
};

export default spec;
