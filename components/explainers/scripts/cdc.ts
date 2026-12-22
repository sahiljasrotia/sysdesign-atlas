import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Change data capture and the outbox, explained from zero: why dual writes diverge, the transactional
 * outbox, log-based CDC from the database's own log, idempotent per-row consumers, and the replication
 * slot that can fill the primary's disk.
 */

const intro = introScene(
  "CDC & Outbox",
  "keeping everything in sync with the database",
  "Dual writes · outbox · log-based CDC · operations",
  "🔄 📤 📜 ⚠️",
  [
    [0.4, "Change data capture and the outbox, explained from zero in about three minutes."],
    [6, "How do caches, search and other services learn that the database changed?"],
  ],
);

const dual: Scene = {
  id: "dual",
  title: "The dual-write problem",
  dur: 28,
  actors: [
    box("app", 60, 150, 260, 110, "App", { size: 28, sub: "place order", tone: "info", keys: [...enter(0.3), at(6, { tone: "bad", sub: "crashed" })] }),
    box("db", 560, 70, 300, 100, "Postgres", { size: 26, sub: "order committed ✓", tone: "ok", keys: enter(2) }),
    box("k", 560, 220, 300, 100, "Kafka", { size: 26, sub: "event never sent", tone: "bad", keys: enter(6) }),
    arrow("a1", 326, 180, 554, 120, { text: "1 · commit", keys: drawIn(2) }),
    arrow("a2", 326, 230, 554, 270, { text: "2 · publish", tone: "bad", keys: drawIn(4) }),
    chip("cr", 920, 150, 300, "crash between 1 and 2", "bad", { size: 20, keys: enter(6) }),
    para("p1", 60, 380, 1160, "The order exists, but search, email and analytics **never hear about it**.", 24, { tone: "bad", keys: enter(11) }),
    para("p2", 60, 460, 1160, "Publish first instead? A rollback leaves a **phantom event**. Retries can't tell what happened.", 23, { tone: "warn", keys: enter(17) }),
  ],
  say: [
    [0.3, "An app saves an order and then publishes an event. Two writes, to two systems."],
    [6, "The commit succeeds, and then the app crashes before publishing."],
    [11, "The order exists, but search, email and analytics never hear about it."],
    [17, "Publish first instead, and a rolled-back transaction leaves an event for an order that doesn't exist. Retries can't fix this, because nobody knows which write happened."],
  ],
};

const outbox: Scene = {
  id: "outbox",
  title: "The transactional outbox",
  dur: 26,
  actors: [
    code(
      "tx",
      60,
      70,
      1160,
      130,
      "BEGIN;\n  INSERT INTO orders  (…) VALUES (…);\n  INSERT INTO outbox (event_id, topic, payload) VALUES (…);\nCOMMIT;",
      { size: 20, keys: enter(0.3) },
    ),
    box("rel", 60, 240, 300, 100, "Relay", { size: 26, sub: "reads new outbox rows", tone: "info", keys: enter(13) }),
    arrow("pb", 366, 290, 554, 290, { text: "publish", keys: drawIn(14) }),
    box("k", 560, 240, 300, 100, "Kafka", { size: 26, tone: "ok", keys: enter(14) }),
    para("p1", 60, 390, 1160, "One transaction: the order and its event **both** commit, or neither does.", 24, { tone: "ok", keys: enter(8) }),
    para("p2", 60, 470, 1160, "The relay may publish twice after a crash: **at-least-once**.", 23, { tone: "warn", keys: enter(18) }),
  ],
  say: [
    [0.3, "The transactional outbox fixes it. Insert the event into an outbox table, in the same transaction as the order."],
    [8, "Now the order and its event commit together, or not at all."],
    [13, "A relay reads new outbox rows and publishes them."],
    [18, "If the relay crashes after publishing but before marking a row done, it publishes again. So delivery is at least once."],
  ],
};

const logcdc: Scene = {
  id: "logcdc",
  title: "Log-based CDC",
  dur: 28,
  actors: [
    box("db", 60, 80, 300, 110, "Postgres", { size: 28, sub: "write-ahead log", tone: "ok", keys: enter(0.3) }),
    arrow("sl", 366, 135, 514, 135, { text: "replication slot", keys: drawIn(8) }),
    box("dz", 520, 80, 280, 110, "CDC connector", { size: 26, sub: "e.g. Debezium", tone: "info", keys: enter(8) }),
    arrow("ko", 806, 135, 914, 135, { keys: drawIn(10) }),
    box("k", 920, 80, 300, 110, "Kafka", { size: 28, sub: "one topic per table", tone: "ok", keys: enter(10) }),
    chip("c0", 60, 250, 360, "every committed change", "ok", { size: 20, keys: enter(12) }),
    chip("c1", 460, 250, 300, "in commit order", "ok", { size: 20, keys: enter(13) }),
    chip("c2", 800, 250, 360, "from any code path", "ok", { size: 20, keys: enter(16) }),
    para("p1", 60, 350, 1160, "Even a manual fix typed into a console is captured. **No app changes** needed.", 24, { keys: enter(16) }),
    para("p2", 60, 430, 1160, "New consumers start with a **snapshot**, then follow the stream.", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "Log-based change data capture goes one step further. The database already writes every change to its log, for replication."],
    [8, "A connector like Debezium reads that log through a replication slot and publishes every committed change, in commit order."],
    [16, "It captures changes from any code path, even a manual fix typed into a console. No app changes needed."],
    [23, "A new consumer starts with a snapshot of the table, then follows the stream."],
  ],
};

const consumers: Scene = {
  id: "consumers",
  title: "Idempotent consumers",
  dur: 24,
  actors: [
    chip("a", 60, 80, 560, "key = primary key → per-row order kept", "ok", { size: 20, keys: enter(0.3) }),
    chip("b", 60, 160, 560, "row 42 v7 delivered twice", "warn", { size: 20, keys: enter(8) }),
    code("u", 60, 250, 1160, 70, "UPDATE search_docs SET … WHERE id = 42 AND version < 7", { size: 21, keys: enter(13) }),
    para("p1", 60, 360, 1160, "Consumers must be **idempotent**: applying a change twice must do no harm.", 24, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Consumers have two jobs. Events are keyed by the row's primary key, so changes to one row stay in order."],
    [8, "But with at-least-once delivery, version seven of row forty-two may arrive twice."],
    [13, "So apply changes conditionally: only if the incoming version is newer than what you have."],
    [19, "Then duplicates and replays do no harm. Consumers must be idempotent."],
  ],
};

const ops: Scene = {
  id: "ops",
  title: "The slot that fills the disk",
  dur: 32,
  actors: [
    box("db", 60, 80, 400, 110, "Primary disk", { size: 28, sub: "log kept for the slot: 4 GB", tone: "warn", keys: [...enter(0.3), at(8, { tone: "bad", sub: "log kept: 480 GB, disk full" })] }),
    box("c", 520, 80, 340, 110, "Connector", { size: 28, sub: "running", tone: "ok", keys: [...enter(0.5), at(8, { tone: "bad", sub: "stopped for 3 days" })] }),
    para("p1", 60, 250, 1160, "A replication slot **holds the log** until it's read. A stopped connector can fill the primary's disk.", 24, { tone: "bad", keys: enter(8) }),
    chip("f0", 60, 360, 300, "alert on slot lag", "ok", { size: 20, keys: enter(17) }),
    chip("f1", 400, 360, 360, "cap the log kept per slot", "ok", { size: 20, keys: enter(19) }),
    chip("f2", 800, 360, 400, "re-snapshot if dropped", "ok", { size: 20, keys: enter(21) }),
    para("p2", 60, 450, 1160, "Schema changes flow through too: use a **schema registry** and compatible changes.", 23, { tone: "ghost", keys: enter(26) }),
  ],
  say: [
    [0.3, "Operating CDC has one big trap. A replication slot makes the database keep its log until the connector has read it."],
    [8, "Stop the connector for three days, and the log keeps growing until the primary's disk is full. The source database goes down."],
    [17, "Alert on slot lag, cap how much log a slot may keep, and be ready to re-snapshot if a slot has to be dropped."],
    [26, "And schema changes flow through too, so use a schema registry and only compatible changes."],
  ],
};

const recap = recapScene(
  [
    "Two writes to two systems **will** diverge",
    "**Outbox**: the event in the same transaction",
    "**Log-based CDC**: every committed change, in order",
    "Consumers **idempotent**, keyed by primary key",
    "Watch **slot lag** before it fills the disk",
  ],
  [
    "Two writes to two systems will eventually diverge.",
    "The outbox puts the event in the same transaction as the data.",
    "Log-based CDC publishes every committed change, in order.",
    "Consumers must be idempotent, keyed by primary key.",
    "And watch slot lag before it fills the disk.",
  ],
  "Now open the CDC playground in this lesson, and crash the app between the commit and the publish.",
);

const spec: ExplainerSpec = {
  slug: "cdc",
  title: "CDC & Outbox",
  subtitle: "keeping everything in sync with the database",
  scenes: [intro, dual, outbox, logcdc, consumers, ops, recap],
};

export default spec;
