import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Top-K / trending, explained from zero: why a database counter per video fails, pre-aggregating in
 * a stream, partitioning by video so merging per-partition top-Ks is exact, salting a hot video,
 * sliding windows from minute buckets, Count-Min sketches, and a precomputed leaderboard.
 */

const intro = introScene(
  "Top-K / Trending",
  "the top 100, every minute",
  "Pre-aggregation · partitions · hot keys · windows · sketches",
  "📈 🏆 ⏱️ 🔢",
  [
    [0.4, "Designing a top videos chart, explained from zero in about three minutes."],
    [5, "The hundred most viewed videos of the last hour, updated every minute, at a million views a second."],
  ],
);

const counter: Scene = {
  id: "counter",
  title: "A counter per video fails",
  dur: 28,
  actors: [
    chip("q", 60, 80, 700, "UPDATE videos SET views = views + 1 WHERE id = $v", "bad", { size: 21, keys: [...enter(0.3), at(8, { strike: true })] }),
    para("p1", 60, 170, 1160, "A million writes a second, and a viral video makes one row the hottest lock in the database.", 25, { tone: "bad", keys: enter(3) }),
    para("p2", 60, 270, 1160, "And the top 100 would still need **sorting every row**, on every read.", 25, { tone: "warn", keys: enter(10) }),
  ],
  say: [
    [0.3, "The obvious design: a views column, plus one for every view."],
    [3, "That's a million writes a second, and one viral video turns a single row into the hottest lock in the database."],
    [10, "Worse, finding the top hundred still means sorting every row, on every read."],
  ],
};

const stream: Scene = {
  id: "stream",
  title: "Count in a stream, partitioned",
  dur: 40,
  actors: [
    box("k", 60, 70, 260, 110, "View events", { size: 26, sub: "1M / s", tone: "info", keys: enter(0.3) }),
    ...[0, 1, 2].map((k): Actor =>
      box(`p${k}`, 440, 40 + k * 110, 300, 90, `Counter ${k + 1}`, { size: 24, sub: "videos hash to me", tone: "ok", keys: enter(3 + k * 0.3) }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 326, 125, 434, 85 + k * 110, { keys: drawIn(3 + k * 0.3, 0.3) })),
    ...[0, 1, 2].map((k): Actor => arrow(`b${k}`, 746, 85 + k * 110, 864, 175, { keys: drawIn(13 + k * 0.2, 0.3) })),
    box("m", 870, 120, 350, 110, "Merge", { size: 28, sub: "top 100 of 3 × top 100", tone: "info", keys: enter(13) }),
    para("n1", 60, 380, 1160, "Each counter sums in memory and flushes once a second: **pre-aggregation**.", 24, { keys: enter(8) }),
    para("n2", 60, 460, 1160, "Each video lives in exactly **one** partition, so merging the partial top lists is exact.", 24, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "Instead, views flow as events into a stream."],
    [3, "Partition it by video id, so every view of a given video goes to the same counter."],
    [8, "Each counter adds up views in memory, and flushes a total once a second, not once a view."],
    [13, "Every counter keeps its own top hundred, and a merger combines them."],
    [20, "Because each video lives in exactly one partition, its full count is in one place, and the merged top hundred is exact. With random partitions, it wouldn't be."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "One video takes 30% of views",
  dur: 30,
  actors: [
    chip("h", 60, 80, 560, "A live event: 30% of all views", "bad", { size: 22, keys: enter(0.3) }),
    ...[0, 1, 2, 3].map((k): Actor =>
      chip(`s${k}`, 60 + k * 290, 180, 260, `event#${k}`, "warn", { size: 21, keys: enter(6 + k * 0.3) }),
    ),
    para("p1", 60, 270, 1160, "**Salt** the hot key: spread it over 4 sub-keys, count each, then a second stage adds them up.", 25, { keys: enter(9) }),
    para("p2", 60, 370, 1160, "Only the few hot videos are salted; everything else stays simple.", 24, { tone: "ghost", keys: enter(18) }),
  ],
  say: [
    [0.3, "Then a live event takes thirty percent of all views, and its one partition can't keep up."],
    [6, "So salt the hot key: split it across several sub-keys…"],
    [9, "…count each on a different partition, and let a second stage add the pieces back together."],
    [18, "Only the handful of hot videos need this. Everything else stays simple."],
  ],
};

const windows: Scene = {
  id: "windows",
  title: "Sliding windows from minute buckets",
  dur: 34,
  actors: [
    ...Array.from({ length: 8 }, (_, k): Actor =>
      chip(`m${k}`, 60 + k * 145, 90, 130, `10:${String(k + 1).padStart(2, "0")}`, "info", {
        size: 19,
        keys: [...enter(0.5 + k * 0.15), ...(k === 0 ? [at(14, { tone: "ghost" as Tone, strike: true })] : [])],
      }),
    ),
    chip("new", 60 + 8 * 145 - 145, 170, 130, "+ 11:01", "ok", { size: 19, keys: enter(14) }),
    para("p1", 60, 260, 1160, "Keep counts per **minute**. The last hour = the sum of the last 60 buckets.", 25, { keys: enter(6) }),
    para("p2", 60, 350, 1160, "Each minute, add the newest bucket and subtract the oldest. No recounting.", 25, { tone: "ok", keys: enter(14) }),
  ],
  say: [
    [0.3, "The last hour moves every minute. Recounting an hour of views each minute would be slow."],
    [6, "So keep counts in one-minute buckets. The last hour is just the sum of the last sixty."],
    [14, "Each minute, add the newest bucket and subtract the one that fell out of the window."],
  ],
};

const sketch: Scene = {
  id: "sketch",
  title: "When exact counts don't fit",
  dur: 32,
  actors: [
    chip("e", 60, 80, 540, "Exact: a counter per video", "warn", { size: 22, keys: enter(0.3) }),
    para("e2", 640, 86, 580, "Billions of videos, mostly with a view or two.", 23, { tone: "warn", keys: enter(0.5) }),
    chip("s", 60, 170, 540, "Count-Min sketch", "ok", { size: 22, keys: enter(6) }),
    para("s2", 640, 176, 580, "A small fixed grid of counters. May **overcount** a little; never undercounts.", 23, { tone: "ok", keys: enter(6.3) }),
    para("p", 60, 290, 1160, "Use the sketch to find the candidates, keep exact counts only for them, and serve a **precomputed** top 100 from a cache.", 24, {
      keys: enter(16),
    }),
  ],
  say: [
    [0.3, "Exact counts for billions of videos, most with one or two views, take a lot of memory."],
    [6, "A Count-Min sketch is a small, fixed grid of counters. It can overcount a little, but it never undercounts."],
    [16, "Use it to spot the likely winners, keep exact counts just for those, and serve a top hundred that's precomputed every minute, so reads never sort anything."],
  ],
};

const recap = recapScene(
  [
    "Never a database row **+1 per view**",
    "**Pre-aggregate** in a stream, partitioned by video",
    "Merge per-partition top lists: **exact**",
    "**Salt** hot videos, merge in a second stage",
    "Minute **buckets**; a **sketch** when memory is short",
  ],
  [
    "Never add one to a database row for every view.",
    "Pre-aggregate in a stream, partitioned by video.",
    "Merge the per-partition top lists, and the result is exact.",
    "Salt hot videos, and add them up in a second stage.",
    "Minute buckets for windows, and a sketch when memory runs short.",
  ],
  "Now open the top-K playground in this lesson, and merge top lists from random partitions.",
);

const spec: ExplainerSpec = {
  slug: "top-k",
  title: "Top-K / Trending",
  subtitle: "The top 100, every minute",
  scenes: [intro, counter, stream, hot, windows, sketch, recap],
};

export default spec;
