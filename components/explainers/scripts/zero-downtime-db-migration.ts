import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A zero-downtime database migration, explained from zero: one data-access layer with flags,
 * snapshot plus change data capture, verification with checksums and shadow reads, moving reads
 * gradually, a short drained write cutover, a reverse sync for rollback, and translating
 * MySQL rows into MongoDB documents.
 */

const intro = introScene(
  "Zero-Downtime Migration",
  "MySQL to MongoDB, live",
  "Backfill · CDC · verify · move reads · cut over writes",
  "🗄️ ➡️ 🍃 ✅",
  [
    [0.4, "Moving a live system to a new database with no downtime, explained from zero in about three minutes."],
    [6, "No failed requests, no lost data, and a way back at every step."],
  ],
);

const prep: Scene = {
  id: "prep",
  title: "One door to the data",
  dur: 26,
  actors: [
    box("app", 60, 80, 300, 110, "App code", { size: 28, tone: "info", keys: enter(0.3) }),
    arrow("a1", 366, 135, 474, 135, { keys: drawIn(2) }),
    box("dal", 480, 80, 340, 110, "Data-access layer", { size: 26, sub: "flags: read from? write to?", tone: "ok", keys: enter(2) }),
    arrow("a2", 826, 115, 944, 85, { keys: drawIn(5) }),
    arrow("a3", 826, 155, 944, 185, { keys: drawIn(5.3) }),
    chip("old", 950, 60, 270, "MySQL", "info", { size: 22, keys: enter(5) }),
    chip("new", 950, 160, 270, "MongoDB", "ghost", { size: 22, keys: enter(5.3) }),
    para("p", 60, 270, 1160, "Every later step is a **flag flip**, not a deploy, so it can be undone in seconds.", 25, { tone: "ok", keys: enter(11) }),
  ],
  say: [
    [0.3, "First, make sure all the code reaches the data through one data-access layer."],
    [5, "It decides, by feature flags, which database to read from and which to write to."],
    [11, "Then every later step is a flag change, not a deploy, and can be undone in seconds."],
  ],
};

const copy: Scene = {
  id: "copy",
  title: "Snapshot, then follow the changes",
  dur: 34,
  actors: [
    box("o", 60, 80, 300, 110, "MySQL", { size: 30, sub: "still serving everything", tone: "ok", keys: enter(0.3) }),
    arrow("s", 366, 115, 854, 115, { text: "1 · snapshot + backfill (throttled)", keys: drawIn(2) }),
    arrow("c", 366, 165, 854, 165, { text: "2 · CDC: every change since the snapshot", tone: "ok", keys: drawIn(10) }),
    box("n", 860, 80, 360, 110, "MongoDB", { size: 30, sub: "catching up", tone: "info", keys: [...enter(2), at(18, { sub: "seconds behind" })] }),
    para("p", 60, 260, 1160, "Change data capture reads MySQL's **binlog**, so nothing written during the copy is missed.", 25, { keys: enter(14) }),
    para("p2", 60, 350, 1160, "Writes keep going to MySQL only. No dual writes from the app.", 24, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "Users keep using MySQL as normal."],
    [2, "Take a snapshot and copy it to MongoDB, slowly enough not to hurt production."],
    [10, "Meanwhile, change data capture streams every change made since the snapshot."],
    [14, "It reads MySQL's own binlog, so nothing written during the long copy is missed."],
    [18, "Soon MongoDB is just seconds behind."],
    [21, "The app still writes only to MySQL. Writing to both from the app is how the two drift apart."],
  ],
};

const verify: Scene = {
  id: "verify",
  title: "Verify, then move reads",
  dur: 36,
  actors: [
    chip("c1", 60, 80, 360, "row counts ✓", "ok", { size: 22, keys: enter(0.5) }),
    chip("c2", 460, 80, 360, "checksums by range ✓", "ok", { size: 22, keys: enter(2) }),
    chip("c3", 860, 80, 360, "shadow reads: 0.02% differ", "warn", { size: 21, keys: [...enter(5), at(12, { text: "shadow reads: 0 differ", tone: "ok" as Tone })] }),
    para("p1", 60, 180, 1160, "**Shadow reads**: serve from MySQL, also read MongoDB in the background, and log every difference.", 24, { keys: enter(5) }),
    ...["1%", "10%", "50%", "100%"].map((r, k): Actor =>
      chip(`r${k}`, 60 + k * 290, 300, 260, `Mongo reads: ${r}`, k === 3 ? "ok" : "info", { size: 20, keys: enter(18 + k * 1.5) }),
    ),
    para("p2", 60, 400, 1160, "Errors or slow queries? Flip the flag back.", 24, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "Before trusting the copy, check it. Counts first, then checksums over ranges of rows."],
    [5, "Then shadow reads: users are served from MySQL, but every read also goes to MongoDB in the background, and every difference is logged."],
    [12, "Fix what they find, a date format or a missing field, until the differences reach zero."],
    [18, "Now move reads over gradually: one percent, ten, half, all."],
    [25, "If errors or latency rise, flip the flag back."],
  ],
};

const cutover: Scene = {
  id: "cutover",
  title: "Move the writes",
  dur: 36,
  actors: [
    ...(["pause writes (a few seconds)", "CDC drains to zero lag", "flip: write to MongoDB", "resume"] as const).map((s, k): Actor =>
      chip(`s${k}`, 60, 70 + k * 64, 560, `${k + 1} · ${s}`, (["warn", "info", "ok", "ok"] as Tone[])[k], { size: 21, keys: enter(0.5 + k * 3) }),
    ),
    para("p1", 680, 80, 540, "Requests wait briefly instead of failing.", 23, { keys: enter(1) }),
    box("rev", 60, 360, 1160, 90, "Reverse CDC: MongoDB → MySQL", { size: 26, sub: "MySQL stays current, so going back is still one flag", tone: "info", keys: enter(16) }),
    para("p2", 60, 490, 1160, "Keep it running for days. Only then switch MySQL off.", 24, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "The write cutover is the only tense moment. Pause writes for a few seconds. Requests wait briefly instead of failing."],
    [3.5, "Let change data capture drain until MongoDB has every write."],
    [6.5, "Flip the write flag to MongoDB…"],
    [9.5, "…and resume."],
    [16, "Now run the sync the other way, from MongoDB back to MySQL, so MySQL stays current and rolling back is still one flag."],
    [24, "Keep that running for days, and only then retire MySQL."],
  ],
};

const model: Scene = {
  id: "model",
  title: "Rows into documents",
  dur: 30,
  actors: [
    code("sql", 60, 60, 520, 150, "orders (id, user_id, total)\norder_items (order_id, sku, qty)", { size: 21, keys: enter(0.3) }),
    arrow("a", 586, 135, 654, 135, { keys: drawIn(4) }),
    code("doc", 660, 60, 560, 150, '{ _id: 7, user_id: 3, total: 40,\n  items: [ { sku: "A1", qty: 2 } ] }', { size: 21, keys: enter(4) }),
    para("p1", 60, 260, 1160, "Design documents around how the app **reads**: items that are always loaded with their order live inside it.", 24, {
      keys: enter(9),
    }),
    para("p2", 60, 360, 1160, "Joins become embeds or extra lookups; multi-row transactions need a new answer.", 24, { tone: "warn", keys: enter(17) }),
  ],
  say: [
    [0.3, "Moving to a different kind of database also means translating the data model."],
    [4, "Two tables, orders and order items, become one document with the items inside."],
    [9, "Design documents around how the app reads. Items that are always loaded with their order belong inside it."],
    [17, "Joins become embedded data or extra lookups, and anything that relied on multi-row transactions needs a fresh look."],
  ],
};

const recap = recapScene(
  [
    "One **data-access layer**, every step a flag",
    "**Snapshot + CDC**; no dual writes from the app",
    "**Checksums** and **shadow reads** until zero diffs",
    "Move reads **gradually**; a short drained write cutover",
    "**Reverse sync** keeps the way back open",
  ],
  [
    "One data-access layer, and every step is a flag.",
    "Snapshot plus change data capture, with no dual writes from the app.",
    "Checksums and shadow reads, until there are zero differences.",
    "Move reads gradually, then a short, drained write cutover.",
    "And a reverse sync keeps the way back open.",
  ],
  "Now open the MySQL to MongoDB comparison in this lesson, and see how each table becomes a document.",
);

const spec: ExplainerSpec = {
  slug: "zero-downtime-db-migration",
  title: "Zero-Downtime Migration",
  subtitle: "MySQL to MongoDB, live",
  scenes: [intro, prep, copy, verify, cutover, model, recap],
};

export default spec;
