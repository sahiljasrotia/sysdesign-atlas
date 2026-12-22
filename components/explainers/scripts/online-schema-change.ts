import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Zero-downtime schema changes, explained from zero: why a rename breaks running code, old and new
 * code side by side, expand / contract, throttled backfills, verify then switch reads, contracting
 * safely, metadata locks with a lock timeout, and online table rewrites.
 */

const intro = introScene(
  "Online Schema Changes",
  "expand, migrate, contract",
  "Rolling deploys · backfills · lock timeouts · gh-ost",
  "🧱 🔧 ⏳ ✅",
  [
    [0.4, "Changing the schema of a big, busy database without downtime, explained from zero in about three minutes."],
    [6, "Say we want to rename a column from name to full name."],
  ],
);

const danger: Scene = {
  id: "danger",
  title: "Old and new code run together",
  dur: 30,
  actors: [
    code("r", 60, 70, 760, 60, "ALTER TABLE users RENAME COLUMN name TO full_name", { size: 21, keys: enter(0.3) }),
    box("v1", 60, 190, 520, 110, "Old servers", { size: 28, sub: "SELECT name …  → error", tone: "bad", keys: enter(5) }),
    box("v2", 700, 190, 520, 110, "New servers", { size: 28, sub: "SELECT full_name …", tone: "ok", keys: enter(5.3) }),
    para("p", 60, 360, 1160, "A rolling deploy means **both versions run at once** for minutes. The schema must work for both.", 25, { keys: enter(12) }),
  ],
  say: [
    [0.3, "The obvious way is one rename statement."],
    [5, "But deploys roll out gradually. For several minutes, old servers still ask for name, and they start failing."],
    [12, "Old and new code always run together for a while, so every schema step has to work for both."],
  ],
};

const expand: Scene = {
  id: "expand",
  title: "Expand / contract",
  dur: 44,
  actors: [
    ...(
      [
        ["1 · expand", "add full_name, nullable"],
        ["2 · write both", "app writes name and full_name"],
        ["3 · backfill", "copy old rows, in small batches"],
        ["4 · switch reads", "read full_name, behind a flag"],
        ["5 · contract", "stop writing name, then drop it"],
      ] as const
    ).map(([a, b], k): Actor =>
      chip(`s${k}`, 60, 60 + k * 76, 1160, `${a}:  ${b}`, (["info", "info", "warn", "ok", "ghost"] as Tone[])[k], { size: 22, keys: enter(0.5 + k * 6) }),
    ),
    para("p", 60, 470, 1160, "Each step is safe on its own, and can be stopped or undone.", 25, { tone: "ok", keys: enter(32) }),
  ],
  say: [
    [0.3, "Instead, split the change into steps. First expand: add the new column, empty and nullable. Old code ignores it."],
    [6.5, "Deploy code that writes to both columns."],
    [12.5, "Backfill: copy the old rows over, in small batches."],
    [18.5, "Switch reads to the new column, behind a flag you can flip back."],
    [24.5, "Finally contract: stop writing the old column, and only later drop it."],
    [32, "Every step is safe on its own, and each can be paused or undone."],
  ],
};

const backfill: Scene = {
  id: "backfill",
  title: "Backfill gently",
  dur: 32,
  actors: [
    code("b", 60, 70, 1160, 90, "UPDATE users SET full_name = name\n WHERE id BETWEEN $from AND $from + 1000 AND full_name IS NULL", { size: 21, keys: enter(0.3) }),
    chip("t", 60, 200, 560, "1,000 rows, then pause", "info", { size: 22, keys: enter(6) }),
    chip("lag", 660, 200, 560, "replica lag > 2 s → back off", "warn", { size: 22, keys: enter(11) }),
    para("p1", 60, 300, 1160, "One giant UPDATE locks rows for minutes and leaves replicas far behind.", 24, { tone: "bad", keys: enter(16) }),
    para("p2", 60, 390, 1160, "Start dual writes **before** the backfill, or rows changed during it come out stale.", 24, { tone: "warn", keys: enter(22) }),
  ],
  say: [
    [0.3, "The backfill copies rows in small ranges, skipping ones already filled."],
    [6, "A thousand rows, then a pause."],
    [11, "If the replicas fall behind, it slows down."],
    [16, "One giant update would hold locks for minutes, and leave every replica far behind."],
    [22, "And dual writes must already be running, otherwise rows changed during the backfill end up stale."],
  ],
};

const locks: Scene = {
  id: "locks",
  title: "Why a fast ALTER can still cause an outage",
  dur: 36,
  actors: [
    chip("q1", 60, 70, 560, "a 10-minute report query", "info", { size: 22, keys: enter(0.3) }),
    chip("q2", 60, 150, 560, "ALTER TABLE: waits for its lock", "warn", { size: 22, keys: enter(3) }),
    chip("q3", 60, 230, 560, "every new query: waits behind the ALTER", "bad", { size: 21, keys: enter(7) }),
    para("p1", 660, 150, 560, "The ALTER itself takes milliseconds. The **queue** behind it is the outage.", 24, { tone: "bad", keys: enter(10) }),
    code("t", 60, 340, 1160, 60, "SET lock_timeout = '2s';   -- give up and retry later", { size: 22, keys: enter(18) }),
    para("p2", 60, 440, 1160, "Big rewrites go through an online tool (gh-ost, pt-osc): copy to a shadow table, then swap.", 24, {
      tone: "ghost",
      keys: enter(25),
    }),
  ],
  say: [
    [0.3, "Even an instant change can cause an outage. A long report query is reading the table."],
    [3, "The alter has to wait for it to finish."],
    [7, "And every new query lines up behind the waiting alter."],
    [10, "The change takes milliseconds. The queue behind it is the outage."],
    [18, "So set a short lock timeout. If the lock isn't free in two seconds, give up and retry later."],
    [25, "And for big rewrites, like changing a column's type, use an online tool that copies to a shadow table and swaps it in."],
  ],
};

const recap = recapScene(
  [
    "Old and new code **run together**",
    "**Expand → write both → backfill → switch → contract**",
    "Backfill in **small, throttled** batches",
    "Switch reads behind a **flag**",
    "**Lock timeouts**; online tools for big rewrites",
  ],
  [
    "Old and new code always run together for a while.",
    "Expand, write both, backfill, switch reads, then contract.",
    "Backfill in small, throttled batches.",
    "Switch reads behind a flag.",
    "Use lock timeouts, and online tools for big rewrites.",
  ],
  "Now open the schema change playground in this lesson, and try renaming the column in place.",
);

const spec: ExplainerSpec = {
  slug: "online-schema-change",
  title: "Online Schema Changes",
  subtitle: "Expand, migrate, contract",
  scenes: [intro, danger, expand, backfill, locks, recap],
};

export default spec;
