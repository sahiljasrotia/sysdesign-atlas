import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Re-sharding a live database, explained from zero: why hash % N moves almost everything, logical
 * vs physical shards, versioned routing, a throttled copy plus change-stream catch-up, verification,
 * a per-range cutover with fencing, and hot tenants.
 */

const intro = introScene(
  "Live Re-sharding",
  "4 shards to 8, traffic flowing",
  "Logical shards · routing · copy · catch-up · cutover",
  "🧩 ➗ 🚚 ✅",
  [
    [0.4, "Growing a sharded database from four shards to eight while traffic keeps flowing, explained from zero in about three minutes."],
    [7, "Disks are filling up, and the busiest shard is running hot."],
  ],
);

const modulo: Scene = {
  id: "modulo",
  title: "Why hash % N fails",
  dur: 28,
  actors: [
    chip("a", 60, 80, 540, "user 42: hash % 4 = 2", "info", { size: 22, keys: enter(0.3) }),
    chip("b", 660, 80, 560, "hash % 5 = 4  → moves", "bad", { size: 22, keys: enter(3) }),
    para("p", 60, 180, 1160, "Add one shard and about **80% of all keys** change home at the same time.", 26, { tone: "bad", keys: enter(7) }),
    para("p2", 60, 280, 1160, "So never map keys straight to machines.", 25, { keys: enter(14) }),
  ],
  say: [
    [0.3, "The naive scheme puts a key on shard hash mod four."],
    [3, "Add a fifth shard, and the same key now maps somewhere else."],
    [7, "In fact, about eighty percent of all keys change home at once. That's a migration of nearly everything."],
    [14, "So never map keys straight to machines."],
  ],
};

const logical: Scene = {
  id: "logical",
  title: "Logical shards, versioned routing",
  dur: 36,
  actors: [
    para("h", 60, 60, 1160, "Hash keys into **1,024 logical ranges**. A routing table maps ranges to machines.", 25, { keys: enter(0.3) }),
    ...[0, 1, 2, 3].map((k): Actor =>
      box(`m${k}`, 60 + k * 290, 150, 260, 100, `Shard ${k + 1}`, { size: 26, sub: "256 ranges", tone: "info", keys: enter(5 + k * 0.2) }),
    ),
    chip("v", 60, 300, 560, "routing table v17", "ok", { size: 22, keys: [...enter(11), at(18, { text: "routing table v18: range 9 → shard 5" })] }),
    para("p", 60, 390, 1160, "Growing means **moving some ranges**, one at a time. Keys never get re-hashed.", 24, { tone: "ok", keys: enter(18) }),
    para("p2", 60, 470, 1160, "Routers cache the table and check its **version**, so a stale router finds out.", 23, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "Instead, hash keys into many logical ranges, say a thousand and twenty-four, and keep a routing table from ranges to machines."],
    [5, "Four shards hold two hundred fifty-six ranges each."],
    [11, "The table has a version number."],
    [18, "Growing the cluster just means moving some ranges to the new shards, one at a time. No key is ever re-hashed."],
    [25, "Routers cache the table, and every request carries its version, so a router with an old copy is told to refresh."],
  ],
};

const move: Scene = {
  id: "move",
  title: "Copy, catch up, verify",
  dur: 36,
  actors: [
    box("src", 60, 80, 300, 110, "Shard 2", { size: 28, sub: "range 9, still serving", tone: "ok", keys: enter(0.3) }),
    arrow("c", 366, 115, 854, 115, { text: "1 · copy, throttled", keys: drawIn(2) }),
    arrow("cs", 366, 165, 854, 165, { text: "2 · change stream since the copy began", tone: "ok", keys: drawIn(9) }),
    box("dst", 860, 80, 360, 110, "Shard 5", { size: 28, sub: "range 9, catching up", tone: "info", keys: [...enter(2), at(15, { sub: "lag: 40 ms" })] }),
    para("p1", 60, 260, 1160, "Copy slowly enough that live traffic on shard 2 doesn't feel it.", 24, { keys: enter(5) }),
    para("p2", 60, 350, 1160, "Then **verify** with checksums per range before anything switches.", 24, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "Range nine moves from shard two to the new shard five. Shard two keeps serving it all along."],
    [2, "Copy the range across…"],
    [5, "…throttled, so live traffic doesn't notice."],
    [9, "Then replay the change stream: every write made to range nine since the copy began."],
    [15, "Soon shard five is only milliseconds behind."],
    [20, "Verify with checksums over the range before anything switches."],
  ],
};

const cutover: Scene = {
  id: "cutover",
  title: "Cut over one range",
  dur: 36,
  actors: [
    ...(
      ["block writes to range 9 (milliseconds)", "drain the last changes", "routing v18: range 9 → shard 5", "shard 2 rejects stale writes (fence)"] as const
    ).map((s, k): Actor =>
      chip(`s${k}`, 60, 70 + k * 70, 760, `${k + 1} · ${s}`, (["warn", "info", "ok", "ok"] as Tone[])[k], { size: 21, keys: enter(0.5 + k * 4) }),
    ),
    para("p1", 60, 370, 1160, "Only one range pauses, for milliseconds. The other 1,023 never notice.", 24, { keys: enter(17) }),
    para("p2", 60, 460, 1160, "Something wrong? Point range 9 back to shard 2; it still has the data.", 24, { tone: "ghost", keys: enter(24) }),
  ],
  say: [
    [0.3, "Now the switch. Block writes to range nine, just for a few milliseconds."],
    [4.5, "Let the last changes drain to shard five."],
    [8.5, "Publish routing version eighteen: range nine lives on shard five."],
    [12.5, "And shard two now rejects writes for range nine from any router still on the old version. That's the fence."],
    [17, "Only one range pauses, for milliseconds, and the other thousand-odd ranges never notice."],
    [24, "If anything looks wrong, point range nine back. Shard two still has the data until cleanup."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Hot tenants",
  dur: 24,
  actors: [
    chip("h", 60, 80, 620, "One tenant = 40% of shard 3's load", "bad", { size: 22, keys: enter(0.3) }),
    para("p1", 60, 180, 1160, "Moving more ranges won't help: it's one key. Give that tenant **its own** range, or its own shard.", 24, { keys: enter(5) }),
    para("p2", 60, 280, 1160, "Plan moves by **load and size**, not just by count of ranges.", 24, { tone: "ok", keys: enter(13) }),
  ],
  say: [
    [0.3, "One last trap: a single huge tenant can be forty percent of a shard's load."],
    [5, "Splitting ranges won't help, because it's one key. Give that tenant a range or a shard of its own."],
    [13, "Plan moves by actual load and size, not by the number of ranges."],
  ],
};

const recap = recapScene(
  [
    "Never **hash % N** onto machines",
    "Many **logical ranges** + a **versioned** routing table",
    "**Throttled copy**, then the **change stream**",
    "**Verify**, then cut over **one range** with a fence",
    "Hot tenants get a range of their own",
  ],
  [
    "Never map hash mod N straight onto machines.",
    "Use many logical ranges, and a versioned routing table.",
    "A throttled copy, then catch up from the change stream.",
    "Verify, then cut over one range at a time, with a fence.",
    "And hot tenants get a range of their own.",
  ],
  "Now open the resharding playground in this lesson, and add one shard with hash mod N.",
);

const spec: ExplainerSpec = {
  slug: "live-resharding",
  title: "Live Re-sharding",
  subtitle: "4 shards to 8, traffic flowing",
  scenes: [intro, modulo, logical, move, cutover, hot, recap],
};

export default spec;
