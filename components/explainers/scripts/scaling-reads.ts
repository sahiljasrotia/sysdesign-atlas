import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Scaling reads, explained from zero: the ladder (indexes, caches, replicas, precomputed views,
 * search stores) with what each step costs, replica lag and read-your-writes, and hot keys and
 * stampedes.
 */

const intro = introScene(
  "Scaling Reads",
  "serve the same answer a million times",
  "Indexes · caches · replicas · precomputed views · hot keys",
  "📚 ⚡ 🪞 🌍",
  [
    [0.4, "Scaling reads, explained from zero in about three minutes."],
    [4.5, "Most systems read ten to a thousand times more than they write. Here is the ladder for handling that."],
  ],
);

const LADDER: [string, string, Tone][] = [
  ["1 · Fix the query", "indexes, no N+1, only the columns you need", "none"],
  ["2 · Cache", "in-process → Redis → CDN", "info"],
  ["3 · Read replicas", "more copies to read from", "a"],
  ["4 · Precompute", "views, counters, feed lists built ahead of time", "b"],
  ["5 · Special stores", "search engine, analytics database", "ok"],
];
const ladder: Scene = {
  id: "ladder",
  title: "The ladder",
  dur: 40,
  actors: LADDER.map(([name, sub, tone], k): Actor =>
    box(`l${k}`, 80 + k * 50, 440 - k * 90, 640, 76, name, { size: 25, sub, tone, keys: enter(0.5 + k * 7) }),
  ),
  say: [
    [0.3, "Climb the ladder one rung at a time. First, fix the query: the right index, no query per row in a loop, and only the columns you need. This alone often wins ten times."],
    [7.5, "Second, cache. In the process's own memory, then a shared cache like Redis, then the CDN for anything public."],
    [14.5, "Third, read replicas: more copies of the database to spread reads across."],
    [21.5, "Fourth, precompute. Build views, counters and feed lists ahead of time, so a read is a lookup instead of a calculation."],
    [28.5, "And fifth, give query shapes your database is bad at to a store built for them, like a search engine."],
  ],
};

const cache: Scene = {
  id: "cache",
  title: "Caching, and its price",
  dur: 32,
  actors: [
    emo("u", 60, 200, "🙋", 50, { keys: enter(0.3) }),
    arrow("a1", 150, 230, 334, 230, { keys: drawIn(1, 0.3) }),
    box("c", 340, 170, 260, 120, "Redis", { size: 28, sub: "hit: ~1 ms", tone: "ok", keys: enter(1) }),
    arrow("a2", 606, 230, 794, 230, { tone: "ghost", text: "miss", keys: drawIn(5, 0.3) }),
    box("db", 800, 170, 300, 120, "Database", { size: 28, sub: "~10 ms, then cache it", tone: "a", keys: enter(5) }),
    para("p", 60, 360, 1160, "The price is **staleness**: a time-to-live bounds how old an answer can be.", 25, { tone: "warn", keys: enter(12) }),
    para("q", 60, 440, 1160, "Add random jitter to TTLs so hot keys don't all expire in the same second.", 23, { tone: "ghost", keys: enter(20) }),
  ],
  say: [
    [0.3, "A cache answers in about a millisecond."],
    [5, "On a miss, read the database and keep the answer for next time."],
    [12, "The price is staleness. A time to live sets how old a cached answer is allowed to be."],
    [20, "And add a little randomness to those times, so popular keys don't all expire in the same second."],
  ],
};

const replicas: Scene = {
  id: "replicas",
  title: "Replicas and lag",
  dur: 34,
  actors: [
    box("p", 80, 180, 260, 110, "Primary", { size: 28, sub: "writes", tone: "a", keys: enter(0.3) }),
    ...[0, 1, 2].map((k): Actor => box(`r${k}`, 760, 80 + k * 130, 260, 100, `Replica ${k + 1}`, { size: 24, sub: "reads", tone: "info", keys: enter(1 + k * 0.3) })),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 346, 235, 754, 130 + k * 130, { text: k === 1 ? "~100 ms behind" : undefined, keys: drawIn(1.5 + k * 0.2, 0.5) })),
    para("q", 80, 440, 1160, "You change your name, reload, and see the old one. Route **your own reads** to the primary for a few seconds.", 24, {
      tone: "warn",
      keys: enter(12),
    }),
  ],
  say: [
    [0.3, "Replicas copy every write from the primary and serve reads."],
    [5, "But the copy arrives a little late, usually a fraction of a second, sometimes much more."],
    [12, "So you change your profile name, reload, and see the old one. The fix: for a few seconds after you write, send your own reads to the primary. That is called read your writes."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Hot keys and stampedes",
  dur: 36,
  actors: [
    chip("k", 60, 100, 460, "product:42 · 1M reads/s", "bad", { size: 24, keys: enter(0.3) }),
    para("k1", 560, 106, 660, "One key lives on one cache node. Sharding can't spread it.", 24, { keys: enter(1) }),
    emo("e1", 60, 200, "🏠", 44, { keys: enter(7) }),
    para("p1", 160, 204, 1060, "Cache it **in each app server** for a second or two.", 25, { keys: enter(7) }),
    emo("e2", 60, 290, "🪞", 44, { keys: enter(12) }),
    para("p2", 160, 294, 1060, "Keep **copies** under several keys and read one at random.", 25, { keys: enter(12) }),
    emo("e3", 60, 380, "🐘", 44, { keys: enter(18) }),
    para("p3", 160, 384, 1060, "On expiry, let **one** request rebuild it while the rest wait or get the stale value.", 25, { keys: enter(18) }),
  ],
  say: [
    [0.3, "During a sale, one product gets a million reads a second. One key lives on one cache node, so sharding can't spread it."],
    [7, "Cache it inside each app server for a second or two."],
    [12, "Or keep several copies under different keys, and read one at random."],
    [18, "And when it expires, don't let a million requests hit the database at once. Let one request rebuild it, while the rest wait or get the slightly stale value."],
  ],
};

const recap = recapScene(
  [
    "Climb the ladder: **query, cache, replicas, precompute, special stores**",
    "Caches cost **staleness**; jitter the TTLs",
    "Replicas lag: route **your own reads** to the primary",
    "Hot keys: **local cache, copies, one rebuild at a time**",
  ],
  [
    "Climb the ladder: fix the query, cache, add replicas, precompute, then special stores.",
    "Caches cost staleness, so jitter the expiry times.",
    "Replicas lag, so route your own reads to the primary.",
    "And handle hot keys with local caches, copies, and one rebuild at a time.",
  ],
  "Now open the Redis playground in this lesson, and create a hot key yourself.",
);

const spec: ExplainerSpec = {
  slug: "scaling-reads",
  title: "Scaling Reads",
  subtitle: "Serve the same answer a million times",
  scenes: [intro, ladder, cache, replicas, hot, recap],
};

export default spec;
