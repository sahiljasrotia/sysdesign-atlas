import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Back-of-the-envelope estimation, explained from zero: the handful of constants worth knowing,
 * users → requests per second → peak, storage = count × size × time × copies, latency orders of
 * magnitude, and using the result to make a decision.
 */

const intro = introScene(
  "Back-of-the-Envelope",
  "numbers that decide the design",
  "Requests per second · storage · latency · rounding",
  "🧮 📈 💾 ⏱️",
  [
    [0.4, "Back-of-the-envelope estimation, explained from zero in about three minutes."],
    [4.5, "You don't need exact numbers. You need the right order of magnitude, fast."],
  ],
);

const constants: Scene = {
  id: "constants",
  title: "Numbers to remember",
  dur: 30,
  actors: [
    code("c", 60, 80, 640, 200, "1 day      ≈ 86,400 s ≈ 100,000 s\n1M / day   ≈ 12 per second\n1B / day   ≈ 12K per second\npeak       ≈ 2–3× average", { size: 22, keys: enter(0.5) }),
    para("p1", 740, 90, 480, "Peaks are **2–3×** the average; flash events up to 10×.", 23, { keys: enter(13) }),
    para("p2", 60, 340, 1160, "One server: **10–50K** simple requests/s. One Postgres primary: **5–20K** writes/s.", 24, { keys: enter(19) }),
  ],
  say: [
    [0.3, "A few numbers do most of the work. A day has about a hundred thousand seconds."],
    [6, "So a million requests a day is only about twelve a second, and a billion a day is about twelve thousand."],
    [13, "Peaks run two to three times the average, and much more during flash events."],
    [19, "And know rough capacities. One server handles tens of thousands of simple requests a second. One Postgres primary, around five to twenty thousand writes."],
  ],
};

const CHAIN: [string, Tone][] = [
  ["100M daily users", "info"],
  ["× 10 actions", "info"],
  ["1B / day", "a"],
  ["≈ 12K / s", "a"],
  ["peak ≈ 30K / s", "warn"],
];
const CHAIN_AT = [0.5, 0.9, 6, 6.4, 12];
const qps: Scene = {
  id: "qps",
  title: "From users to requests per second",
  dur: 34,
  actors: [
    ...CHAIN.map(([t, tone], k): Actor => chip(`c${k}`, 60 + k * 235, 90, 215, t, tone, { size: 20, keys: enter(CHAIN_AT[k]) })),
    para("r", 60, 210, 1160, "30K **reads**/s → a few servers and a cache.", 25, { tone: "ok", keys: enter(18) }),
    para("w", 60, 290, 1160, "30K **writes**/s → one database won't do. Shard it.", 25, { tone: "warn", keys: enter(23) }),
  ],
  say: [
    [0.3, "Start from daily active users. Say a hundred million, each doing ten actions a day."],
    [6, "That's a billion requests a day, which is about twelve thousand a second."],
    [12, "Peaks run two to three times higher, so plan for about thirty thousand."],
    [18, "Now the number decides something. Thirty thousand reads a second is a few servers and a cache."],
    [23, "Thirty thousand writes a second is too many for one database, so you shard."],
  ],
};

const storage: Scene = {
  id: "storage",
  title: "Storage",
  dur: 32,
  actors: [
    code("f", 60, 80, 1160, 60, "objects per day × size × days kept × copies", { size: 23, keys: enter(0.3) }),
    ...["10M photos/day", "× 2 MB", "× 5 years", "× 3 copies"].map((t, k): Actor => chip(`s${k}`, 60 + k * 240, 190, 220, t, "info", { size: 20, keys: enter(7 + k * 0.6) })),
    box("res", 1020, 172, 200, 90, "≈ 110 PB", { size: 26, tone: "warn", keys: enter(12) }),
    para("p1", 60, 320, 1160, "That's **object storage**, not a database.", 25, { tone: "ok", keys: enter(18) }),
    para("p2", 60, 400, 1160, "Cache: about **20%** of each day's reads covers most of the traffic.", 24, { keys: enter(23) }),
  ],
  say: [
    [0.3, "Storage is objects per day, times size, times how long you keep them, times the number of copies."],
    [7, "Ten million photos a day at two megabytes each, kept for five years, with three copies…"],
    [12, "…is about a hundred petabytes."],
    [18, "That tells you photos belong in object storage, not in a database."],
    [23, "And for a cache, around twenty percent of each day's reads usually covers most of the traffic."],
  ],
};

const LAT: [string, string, number, Tone][] = [
  ["Read memory", "100 ns", 160, "ok"],
  ["Random SSD read", "100 µs", 400, "info"],
  ["Round trip in one datacenter", "0.5 ms", 470, "a"],
  ["Round trip across continents", "100 ms", 700, "bad"],
];
const latency: Scene = {
  id: "latency",
  title: "How long things take",
  dur: 32,
  actors: [
    ...LAT.flatMap(([label, t, w, tone], k): Actor[] => [
      para(`l${k}`, 60, 92 + k * 86, 400, label, 22, { keys: enter(0.3 + k * 6) }),
      box(`b${k}`, 480, 80 + k * 86, w, 56, t, { size: 22, tone, keys: enter(0.3 + k * 6) }),
    ]),
    para("p", 60, 450, 1160, "Never chain cross-region calls inside one request.", 24, { tone: "warn", keys: enter(22) }),
  ],
  say: [
    [0.3, "Know the rough cost of each step. Reading memory takes about a hundred nanoseconds."],
    [6, "A random read from an SSD, about a hundred microseconds."],
    [12, "A round trip inside one data center, about half a millisecond."],
    [18, "And a round trip across continents, about a hundred milliseconds."],
    [22, "So never chain cross-region calls inside one request."],
  ],
};

const recap = recapScene(
  [
    "A day ≈ **100,000 seconds**",
    "1M a day ≈ **12 a second**; peak 2–3×",
    "Storage = **count × size × time × copies**",
    "Across continents ≈ **100 ms**",
    "Round hard: the **order of magnitude** decides",
  ],
  [
    "A day is about a hundred thousand seconds.",
    "A million a day is about twelve a second, and peaks are two to three times higher.",
    "Storage is count, times size, times time, times copies.",
    "A trip across continents costs about a hundred milliseconds.",
    "And round hard. The order of magnitude is what decides the design.",
  ],
  "Now open the capacity calculator in this lesson, and try your own numbers.",
);

const spec: ExplainerSpec = {
  slug: "back-of-envelope",
  title: "Back-of-the-Envelope Estimation",
  subtitle: "Numbers that decide the design",
  scenes: [intro, constants, qps, storage, latency, recap],
};

export default spec;
