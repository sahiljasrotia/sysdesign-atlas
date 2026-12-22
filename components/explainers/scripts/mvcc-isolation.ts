import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * MVCC and isolation levels, explained from zero: the five anomalies, write skew with the on-call
 * doctors, how Postgres and InnoDB keep row versions, three ways to get serializability, and what
 * long transactions cost.
 */

const intro = introScene(
  "MVCC & Isolation Levels",
  "concurrency without chaos",
  "Anomalies · write skew · versions · serializable",
  "🧬 📸 ⚠️ 🔒",
  [
    [0.4, "MVCC and isolation levels, explained from zero in about three minutes."],
    [6, "Many transactions at once, each believing it's alone."],
  ],
);

const anomalyRows: [string, string][] = [
  ["dirty read", "seeing another transaction's uncommitted change"],
  ["non-repeatable read", "the same row, read twice, two values"],
  ["phantom", "the same query, and new rows match"],
  ["lost update", "two +$10 deposits become one"],
  ["write skew", "each checks a rule; together they break it"],
];

const anomalies: Scene = {
  id: "anomalies",
  title: "Five things that go wrong",
  dur: 38,
  actors: [
    ...anomalyRows.flatMap(([n, d], k): Actor[] => [
      chip(`n${k}`, 60, 70 + k * 70, 380, n, "warn", { size: 20, keys: enter([4, 9, 15, 20, 25][k]) }),
      para(`d${k}`, 480, 76 + k * 70, 740, d, 21, { keys: enter([4.3, 9.3, 15.3, 20.3, 25.3][k]) }),
    ]),
    para("p", 60, 440, 1160, "Each isolation level is a promise about **which of these can't happen**.", 24, { tone: "ok", keys: enter(32) }),
  ],
  say: [
    [0.3, "When transactions run at the same time, five things can go wrong."],
    [4, "A dirty read sees another transaction's change before it commits."],
    [9, "A non-repeatable read gets two different values for the same row within one transaction."],
    [15, "A phantom is new rows appearing when the same query runs again."],
    [20, "A lost update is two deposits of ten dollars that become one."],
    [25, "And write skew: two transactions each check a rule, update different rows, and together break it."],
    [32, "Each isolation level is a promise about which of these can't happen."],
  ],
};

const skew: Scene = {
  id: "skew",
  title: "Write skew: the on-call doctors",
  dur: 30,
  actors: [
    box("a", 60, 80, 340, 100, "Dr. Ana", { size: 26, sub: "on call", tone: "ok", keys: [...enter(0.3), at(12, { tone: "bad", sub: "off call" })] }),
    box("b", 460, 80, 340, 100, "Dr. Ben", { size: 26, sub: "on call", tone: "ok", keys: [...enter(0.5), at(13, { tone: "bad", sub: "off call" })] }),
    chip("rule", 860, 110, 360, "rule: at least 1 on call", "info", { size: 20, keys: enter(4) }),
    code(
      "q",
      60,
      230,
      1160,
      90,
      "T1: count doctors on call → 2, so Ana goes off call\nT2: count doctors on call → 2, so Ben goes off call",
      { size: 20, keys: enter(8) },
    ),
    para("p1", 60, 360, 1160, "Different rows, no conflict detected, and **nobody is on call**.", 24, { tone: "bad", keys: enter(17) }),
    para("p2", 60, 440, 1160, "Snapshot isolation allows this. Serializable, or locking the rows you read, prevents it.", 23, { tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "Write skew deserves an example. Two doctors are on call, and the rule says at least one must stay on."],
    [8, "Both feel sick at the same moment. Each transaction counts the doctors on call, sees two, and takes itself off."],
    [17, "They updated different rows, so nothing conflicted. And now nobody is on call."],
    [23, "Snapshot isolation allows this. Serializable isolation prevents it, and so does locking the rows you read."],
  ],
};

const versions: Scene = {
  id: "versions",
  title: "Where the versions live",
  dur: 32,
  actors: [
    chip("pg", 60, 80, 560, "Postgres: every version in the table", "info", { size: 20, keys: enter(0.3) }),
    chip("v1", 60, 160, 560, "v1 · created by txn 90, ended by 95", "ghost", { size: 20, keys: enter(3) }),
    chip("v2", 60, 230, 560, "v2 · created by txn 95", "ok", { size: 20, keys: enter(4) }),
    chip("in", 660, 80, 560, "InnoDB, Oracle: in place + undo log", "info", { size: 20, keys: enter(10) }),
    chip("un", 660, 160, 560, "old versions rebuilt from undo", "ghost", { size: 20, keys: enter(12) }),
    para("p1", 60, 330, 1160, "Your snapshot decides **what you see**: committed before it, visible; after it, not.", 23, { keys: enter(18) }),
    para("p2", 60, 410, 1160, "Readers never block writers. Writers still conflict with writers.", 23, { tone: "ok", keys: enter(26) }),
  ],
  say: [
    [0.3, "MVCC keeps several versions of each row. Postgres stores every version in the table itself, stamped with the transaction that created it and the one that ended it."],
    [10, "InnoDB and Oracle update the row in place, and keep old versions in an undo log, to rebuild them when someone needs them."],
    [18, "Either way, a snapshot decides what you see: versions committed before your snapshot are visible, later ones aren't."],
    [26, "Readers never block writers. Writers still conflict with each other."],
  ],
};

const serialRows: [string, string, Tone][] = [
  ["actual serial execution", "one thread, one transaction at a time (Redis, VoltDB)", "ok"],
  ["two-phase locking", "lock everything read and written until commit; readers wait", "warn"],
  ["SSI (Postgres)", "run on snapshots, track dependencies, abort one on danger", "info"],
];

const serializable: Scene = {
  id: "serializable",
  title: "Three roads to serializable",
  dur: 40,
  actors: [
    ...serialRows.flatMap(([n, d, tone], k): Actor[] => [
      chip(`n${k}`, 60, 80 + k * 100, 380, n, tone, { size: 20, keys: enter([3, 12, 21][k]) }),
      para(`d${k}`, 480, 86 + k * 100, 740, d, 22, { keys: enter([3.3, 12.3, 21.3][k]) }),
    ]),
    para("p", 60, 420, 1160, "Every road costs something: a single thread, waiting, or **aborts and retries**.", 24, { tone: "warn", keys: enter(33) }),
  ],
  say: [
    [0.3, "There are three ways to get full serializability."],
    [3, "Run transactions one at a time on a single thread. Simple and fast, if every transaction is short and the data fits in memory."],
    [12, "Two-phase locking: hold locks on everything you read and write until commit. Correct, but readers wait for writers, and deadlocks appear."],
    [21, "Or serializable snapshot isolation, which Postgres uses. Transactions run on snapshots without blocking, the database tracks who read what, and aborts one transaction when a dangerous pattern appears."],
    [33, "Every approach costs something: a single thread, waiting, or aborts and retries."],
  ],
};

const costs: Scene = {
  id: "costs",
  title: "What MVCC costs",
  dur: 26,
  actors: [
    chip("lt", 60, 80, 600, "a transaction left open for 6 hours", "bad", { size: 21, keys: enter(0.3) }),
    box("t", 60, 170, 560, 100, "orders table", { size: 26, sub: "dead versions pile up: 40 GB of bloat", tone: "warn", keys: enter(8) }),
    para("p1", 60, 320, 1160, "Cleanup can't remove versions an open snapshot might still need. Keep transactions **short**.", 23, { keys: enter(8) }),
    para("p2", 60, 410, 1160, "In practice: read committed + **atomic updates, row locks, constraints**; serializable with retries for tricky rules.", 23, { tone: "ok", keys: enter(15) }),
  ],
  say: [
    [0.3, "MVCC has a cost. Old versions must be cleaned up, and a transaction left open for six hours blocks that cleanup."],
    [8, "Dead versions pile up, tables and indexes bloat, and everything slows down. Keep transactions short."],
    [15, "In practice, most apps run read committed, and use atomic updates, row locks and constraints where it matters. Reach for serializable, with retries, for the tricky invariants."],
  ],
};

const recap = recapScene(
  [
    "Five anomalies; each level says which **can't** happen",
    "**Write skew** survives snapshot isolation",
    "Versions in the table, or in an **undo log**",
    "Serializable: serial, **2PL** or **SSI**",
    "Keep transactions **short**",
  ],
  [
    "There are five anomalies, and each level promises which ones can't happen.",
    "Write skew survives snapshot isolation.",
    "Versions live in the table, or in an undo log.",
    "Serializable means a single thread, two-phase locking, or serializable snapshots.",
    "And keep transactions short.",
  ],
  "Now open the Postgres transaction lab in this lesson, and try the on-call doctors at each level.",
);

const spec: ExplainerSpec = {
  slug: "mvcc-isolation",
  title: "MVCC & Isolation Levels",
  subtitle: "concurrency without chaos",
  scenes: [intro, anomalies, skew, versions, serializable, costs, recap],
};

export default spec;
