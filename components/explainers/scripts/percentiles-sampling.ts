import { enter, type ExplainerSpec } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Percentiles and sampling from zero: why p99s don't average, fixed buckets vs t-digest, compression,
 * windows, and reservoir sampling for a fair fixed-size sample.
 */

const intro = introScene(
  "Percentiles & Sampling",
  "measure the slow requests",
  "p99 · t-digest · windows · reservoir sampling",
  "📈 🧮 🪟 🎲",
  [
    [0.4, "Percentiles and sampling, explained from zero in about two minutes."],
    [5, "Users feel the slowest requests, so we track the 99th percentile. Doing that across a fleet is harder than it looks."],
  ],
);

const avg: Scene = {
  id: "avg",
  title: "Percentiles don't average",
  dur: 30,
  actors: [
    ...Array.from({ length: 8 }, (_, k) => box(`h${k}`, 60 + k * 145, 80, 130, 90, k === 7 ? "1,300" : "160", { size: 22, sub: "p99 ms", tone: k === 7 ? "bad" : "ok", keys: enter(0.3 + k * 0.2) })),
    chip("a", 60, 230, 560, "average of p99s: 300 ms", "bad", { size: 22, keys: enter(7) }),
    chip("t", 660, 230, 560, "real p99 of all requests: 175 ms", "ok", { size: 22, keys: enter(12) }),
    para("p", 60, 340, 1160, "The average isn't the fleet's p99, and the real tail, **p99.9 at 1.3 s**, doesn't show at all.", 23, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Eight servers. Seven have a p99 around a hundred and sixty milliseconds. One has garbage collection pauses, and its p99 is over a second."],
    [7, "Average the eight numbers and the dashboard says three hundred milliseconds."],
    [12, "But the real p99 across every request is about a hundred and seventy-five."],
    [18, "The average is simply a different number, and it hides the real tail, the slowest one in a thousand."],
  ],
};

const sketches: Scene = {
  id: "sketches",
  title: "Merge distributions",
  dur: 30,
  actors: [
    chip("b", 60, 70, 640, "fixed buckets: 100–250 ms → p99 reads 230", "warn", { size: 20, keys: enter(0.3) }),
    chip("t", 60, 160, 640, "t-digest: ~50 centroids, under 1 KB", "ok", { size: 21, keys: enter(7) }),
    para("p", 60, 260, 1160, "Centroids are **tiny at the tails** and big in the middle, so p99 and p99.9 stay accurate.", 23, { keys: enter(12) }),
    chip("m", 60, 360, 640, "each host ships a digest; the backend merges", "ok", { size: 21, keys: enter(18) }),
    chip("d", 60, 450, 640, "compression δ: size vs accuracy", "info", { size: 21, keys: enter(24) }),
  ],
  say: [
    [0.3, "Each host should send a summary of its whole distribution. Fixed histogram buckets merge perfectly, but they're only as precise as their bounds."],
    [7, "A t-digest is a smarter summary: about fifty weighted points, under a kilobyte."],
    [12, "It keeps tiny clusters at the tails and big ones in the middle, so high percentiles stay accurate."],
    [18, "Hosts ship digests, the backend merges them, and then reads the percentiles."],
    [24, "One setting, the compression, trades size against accuracy."],
  ],
};

const windows: Scene = {
  id: "windows",
  title: "Windows",
  dur: 22,
  actors: [
    chip("a", 60, 70, 640, "p99 since start: a bad deploy barely shows", "bad", { size: 21, keys: enter(0.3) }),
    chip("w", 60, 160, 640, "one digest per 10 s; merge the last minute", "ok", { size: 21, keys: enter(7) }),
    para("p", 60, 270, 1160, "Roll intervals up into coarser ones for long retention.", 22, { tone: "ghost", keys: enter(14) }),
  ],
  say: [
    [0.3, "A percentile measured since startup is diluted by all the healthy history, so a regression barely moves it."],
    [7, "Store one digest per short interval, and merge just the intervals in the window you're looking at."],
    [14, "For long retention, roll those intervals up into coarser ones."],
  ],
};

const reservoir: Scene = {
  id: "reservoir",
  title: "Reservoir sampling",
  dur: 30,
  actors: [
    chip("f", 60, 70, 640, "keep the first 100 traces: 0% from the incident", "bad", { size: 20, keys: enter(0.3) }),
    code("r", 60, 170, 900, 120, "n++\nif (kept < k) keep(x)\nelse if (random(0, n) < k) replace a random slot with x", { size: 21, keys: enter(7) }),
    chip("u", 60, 340, 640, "every request so far kept with chance k/n", "ok", { size: 21, keys: enter(14) }),
    chip("t", 60, 430, 640, "traces: keep all errors and slow ones, sample the rest", "info", { size: 20, keys: enter(20) }),
  ],
  say: [
    [0.3, "Sometimes you want examples, not statistics. Keeping the first hundred requests misses everything that happens later."],
    [7, "Reservoir sampling fixes that. Keep the first k. After that, keep each new item with probability k over n, replacing a random slot."],
    [14, "Every item seen so far ends up in the sample with equal chance, in fixed memory."],
    [20, "For tracing, also keep every error and slow trace, and sample the rest."],
  ],
};

const recap = recapScene(
  [
    "**Never average** percentiles",
    "Ship **mergeable summaries**: buckets or t-digest",
    "t-digest: **accurate tails**, tiny size",
    "**Per-interval** digests, merged per window",
    "**Reservoir sampling** for fair examples",
  ],
  [
    "Never average percentiles.",
    "Ship mergeable summaries, like histograms or t-digests.",
    "A t-digest keeps tails accurate in a tiny size.",
    "Store digests per interval, and merge them for each window.",
    "And use reservoir sampling for fair examples.",
  ],
  "Now open the percentiles playground in this lesson, and try averaging the p99s.",
);

const spec: ExplainerSpec = {
  slug: "percentiles-sampling",
  title: "Percentiles & Sampling",
  subtitle: "measure the slow requests",
  scenes: [intro, avg, sketches, windows, reservoir, recap],
};

export default spec;
