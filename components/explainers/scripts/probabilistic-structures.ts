import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Probabilistic data structures, explained from zero: how a Bloom filter answers "definitely not" or
 * "probably", its size and uses, the Count-Min sketch for heavy hitters, and HyperLogLog for distinct
 * counts that merge across servers.
 */

const intro = introScene(
  "Big-Data Sketches",
  "tiny memory, bounded error",
  "Bloom filter · Count-Min · HyperLogLog",
  "🌸 🔢 📊",
  [
    [0.4, "Data structures for big data, explained from zero in about three minutes."],
    [6, "Answer questions about billions of items with a few kilobytes, if you can live with a small error."],
  ],
);

const set = [2, 5, 9];

const bloom: Scene = {
  id: "bloom",
  title: "Bloom filter",
  dur: 36,
  actors: [
    ...Array.from({ length: 12 }, (_, k): Actor =>
      chip(`b${k}`, 60 + k * 97, 90, 85, "0", "ghost", {
        size: 20,
        keys: set.includes(k) ? [...enter(0.5 + k * 0.05), at(6 + set.indexOf(k), { text: "1", tone: "ok" })] : enter(0.5 + k * 0.05),
      }),
    ),
    ...Array.from({ length: 12 }, (_, k): Actor => para(`i${k}`, 92 + k * 97, 140, 40, String(k), 16, { tone: "ghost", keys: enter(0.7) })),
    chip("add", 60, 200, 560, 'add "alice": hashes → bits 2, 5, 9', "info", { size: 20, keys: enter(4) }),
    chip("q1", 60, 280, 560, '"bob" → bits 1, 5, 9: bit 1 is 0', "ok", { size: 20, keys: enter(11) }),
    chip("q2", 660, 280, 560, '"carol" → bits 2, 5, 9: all 1', "warn", { size: 20, keys: enter(19) }),
    para("p1", 60, 380, 1160, "Any zero → **definitely not** there. All ones → **probably** there.", 25, { tone: "ok", keys: enter(28) }),
    para("p2", 60, 460, 1160, "False positives, never false negatives.", 23, { tone: "ghost", keys: enter(32) }),
  ],
  say: [
    [0.3, "A Bloom filter is an array of bits, all zero at first."],
    [4, "To add alice, hash her name a few times and set those bits: two, five and nine."],
    [11, "To check bob, hash him the same way. Bit one is still zero, so bob was definitely never added."],
    [19, "Carol happens to hash to two, five and nine, all set by alice. The filter says probably. That's a false positive."],
    [28, "So a zero means definitely not there, and all ones means probably there. False positives, but never false negatives."],
  ],
};

const bloomuse: Scene = {
  id: "bloomuse",
  title: "Tiny, and everywhere",
  dur: 30,
  actors: [
    chip("s", 60, 80, 640, "≈ 9.6 bits per item → 1% false positives", "info", { size: 21, keys: enter(0.3) }),
    chip("s2", 60, 160, 640, "1 billion URLs ≈ 1.2 GB, not 100 GB", "ok", { size: 21, keys: enter(6) }),
    chip("u0", 60, 260, 440, "skip disk reads in LSM trees", "ok", { size: 20, keys: enter(11) }),
    chip("u1", 540, 260, 380, "crawler: seen this URL?", "ok", { size: 20, keys: enter(13) }),
    chip("u2", 60, 330, 440, "block lookups of missing ids", "ok", { size: 20, keys: enter(15) }),
    chip("u3", 540, 330, 300, "username taken?", "ok", { size: 20, keys: enter(16) }),
    para("p", 60, 430, 1160, "You can't delete a bit safely: use a **counting** or **cuckoo** filter for that.", 23, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "They're tiny. About ten bits per item gives a one percent false positive rate."],
    [6, "A billion URLs fit in about one gigabyte, instead of a hundred."],
    [11, "Databases use them to skip disk reads for keys that aren't in a file. Crawlers check whether they've seen a URL. Caches block lookups for IDs that don't exist."],
    [21, "One limit: you can't remove an item, because its bits may be shared. Counting or cuckoo filters handle deletes."],
  ],
};

const grid = [
  [3, 5, 0, 2, 1, 4],
  [1, 0, 2, 7, 0, 3],
  [0, 6, 2, 1, 5, 2],
];
const hit = [1, 3, 1];

const cms: Scene = {
  id: "cms",
  title: "Count-Min sketch",
  dur: 36,
  actors: [
    ...grid.flatMap((row, r): Actor[] =>
      row.map((v, k): Actor =>
        chip(`c${r}${k}`, 60 + k * 110, 80 + r * 70, 96, String(v), "ghost", {
          size: 19,
          keys: k === hit[r] ? [...enter(0.5 + r * 0.3), at(12 + r * 0.6, { tone: "ok" })] : enter(0.5 + r * 0.3),
        }),
      ),
    ),
    para("r", 760, 100, 460, "#worldcup → 5, 7, 6. Estimate = **min = 5**.", 23, { keys: enter(12) }),
    para("p1", 60, 320, 1160, "Collisions only **add**, so the minimum can overestimate, never under.", 24, { keys: enter(18) }),
    para("p2", 60, 400, 1160, "Use it for **heavy hitters**: trending hashtags, hot keys, per-key rate limits.", 23, { tone: "ok", keys: enter(27) }),
  ],
  say: [
    [0.3, "A Count-Min sketch counts how often things appear. It's a small grid: a few rows of counters."],
    [6, "Each new item increments one counter in every row, picked by that row's hash function."],
    [12, "To estimate world cup's count, read its counter in each row: five, seven and six."],
    [18, "Other items share some of those counters, which only ever adds. So the smallest of the three is the best estimate: five."],
    [27, "It can overestimate but never underestimate, and it's perfect for heavy hitters: trending hashtags, hot keys, rate limits for millions of keys."],
  ],
};

const hll: Scene = {
  id: "hll",
  title: "HyperLogLog",
  dur: 34,
  actors: [
    code("h", 60, 70, 1160, 100, 'hash("user 81") = 0001 0110 …   → 3 leading zeros\nhash("user 7")  = 0000 0001 …   → 7 leading zeros: rare', { size: 20, keys: enter(4) }),
    para("p1", 60, 210, 1160, "Long runs of zeros are rare, so the longest run hints at **how many distinct items** there were.", 24, { keys: enter(12) }),
    chip("m", 60, 320, 560, "12 KB → under 1% error, for billions", "ok", { size: 21, keys: enter(21) }),
    chip("mg", 660, 320, 560, "merge: day 1 + day 2 = weekly uniques", "ok", { size: 21, keys: enter(26) }),
    para("p2", 60, 420, 1160, "Unique visitors across 100 servers: each keeps a sketch, then **merge** them.", 23, { keys: enter(26) }),
  ],
  say: [
    [0.3, "HyperLogLog counts distinct items, like unique visitors."],
    [4, "Hash each visitor and look at the leading zeros. A hash starting with seven zeros is rare, about one in a hundred twenty-eight."],
    [12, "So the longest run of zeros you've seen hints at how many different visitors there were. Averaging over many registers makes it precise."],
    [21, "Twelve kilobytes gives under one percent error, even for billions."],
    [26, "And sketches merge. A hundred servers each keep one, and you combine them for the total, or add up days into a week."],
  ],
};

const recap = recapScene(
  [
    "**Bloom**: definitely not, or probably yes",
    "~10 bits per item for **1%** false positives",
    "**Count-Min**: min of the counters, only overestimates",
    "**HyperLogLog**: distinct counts in 12 KB",
    "Sketches **merge** across servers and days",
  ],
  [
    "A Bloom filter says definitely not, or probably yes.",
    "About ten bits per item gives one percent false positives.",
    "Count-Min takes the smallest counter, and only overestimates.",
    "HyperLogLog counts distinct items in twelve kilobytes.",
    "And sketches merge across servers and days.",
  ],
  "Now open the sketches playground in this lesson, and shrink the Bloom filter until false positives climb.",
);

const spec: ExplainerSpec = {
  slug: "probabilistic-structures",
  title: "Big-Data Sketches",
  subtitle: "tiny memory, bounded error",
  scenes: [intro, bloom, bloomuse, cms, hll, recap],
};

export default spec;
