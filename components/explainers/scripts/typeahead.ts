import { enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Typeahead, explained from zero: the latency budget (before the next keystroke), the trie, why
 * walking the subtree is too slow, top-K stored at every node, the offline build with a canary,
 * debounce/cancel/cache to cut requests, trending via a decaying stream, and safety filters.
 */

const intro = introScene(
  "Typeahead",
  "suggestions before the next key",
  "Trie · top-K per node · offline build · debounce · trending · safety",
  "⌨️ 🔎 🌲 ⚡",
  [
    [0.4, "Designing search autocomplete, explained from zero in about four minutes."],
    [5, "Suggestions have to arrive before your next keystroke: under a hundred milliseconds, start to finish."],
  ],
);

const numbers: Scene = {
  id: "numbers",
  title: "The numbers",
  dur: 26,
  actors: [
    box("q", 80, 100, 340, 140, "5B searches", { size: 38, sub: "a day, ~10 keys each", tone: "info", keys: enter(0.3) }),
    box("r", 470, 100, 340, 140, "580K req / s", { size: 38, sub: "if every key asks", tone: "warn", keys: enter(4) }),
    box("s", 860, 100, 340, 140, "< 10 ms", { size: 38, sub: "on the server", tone: "ok", keys: enter(9) }),
    para("p", 80, 310, 1120, "The data is small (~100M queries fits in memory). The fight is **latency and request volume**.", 26, { keys: enter(14) }),
  ],
  say: [
    [0.3, "Five billion searches a day, about ten keystrokes each."],
    [4, "If every keystroke sent a request, that is five hundred and eighty thousand requests a second."],
    [9, "And the server gets about ten milliseconds to answer."],
    [14, "The data itself is small. About a hundred million queries fit in memory. The fight is speed and request volume."],
  ],
};

const trie: Scene = {
  id: "trie",
  title: "The trie",
  dur: 40,
  actors: [
    chip("n", 120, 90, 90, "n", "info", { keys: enter(0.3) }),
    arrow("a1", 165, 146, 165, 176, { keys: drawIn(1, 0.2) }),
    chip("ne", 110, 180, 110, "ne", "info", { keys: enter(1.2) }),
    arrow("a2", 165, 236, 165, 266, { keys: drawIn(2, 0.2) }),
    chip("new", 100, 270, 130, "new", "a", { keys: enter(2.2) }),
    ...["new york", "news", "new balance", "netflix…"].map((s, k): Actor =>
      chip(`l${k}`, 330 + (k % 2) * 250, 380 + Math.floor(k / 2) * 70, 230, s, "ghost", { size: 20, keys: [...enter(8 + k * 0.3), ...exit(19)] }),
    ),
    para("slow", 330, 300, 560, "Walk the **whole subtree** and sort: millions of nodes for \"n\".", 23, { tone: "bad", keys: [...enter(8), ...exit(19)] }),
    code("top", 300, 280, 600, 120, "node \"new\" stores its top 5:\n  new york 900 · news 880 · new balance 610…", { size: 21, keys: enter(20) }),
    para("fast", 300, 430, 900, "Lookup = walk the prefix, **return the stored list**. Microseconds.", 26, { tone: "ok", keys: enter(28) }),
  ],
  say: [
    [0.3, "The classic structure is a **trie**: one node per prefix. Typing n, e, w walks three steps to the node for new."],
    [8, "The naive lookup then walks everything below that node to find completions, and sorts them. For a one-letter prefix that is millions of nodes. Far too slow."],
    [20, "The fix is to precompute. During the build, every node stores its own best five completions."],
    [28, "Now a lookup walks the prefix and returns the list it finds there. Microseconds, however big the data."],
  ],
};

const build: Scene = {
  id: "build",
  title: "Building the index",
  dur: 34,
  actors: [
    ...(["query logs", "clean + count users", "top-K per prefix", "snapshot v42"] as const).map((s, k): Actor =>
      chip(`b${k}`, 60 + k * 300, 120, 270, s, (["none", "info", "a", "ok"] as Tone[])[k], { size: 21, keys: enter(0.3 + k * 3) }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`ba${k}`, 336 + k * 300, 146, 354 + k * 300, 146, { keys: drawIn(3 + k * 3, 0.2) })),
    para("u", 60, 230, 1160, "Count **distinct users**, not raw hits, so one bot can't push a phrase. Recent weeks count more.", 24, { keys: enter(10) }),
    box("can", 60, 340, 520, 110, "Canary: v42 on 5%", { size: 26, sub: "compare empty results, clicks, speed", tone: "warn", keys: enter(18) }),
    arrow("ok", 586, 395, 714, 395, { keys: drawIn(23, 0.3) }),
    box("all", 720, 340, 480, 110, "Everyone", { size: 26, sub: "or roll back in seconds", tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "The index is built offline, once a day, from the query logs."],
    [3, "Clean the queries, and count them."],
    [6, "Keep the top completions for every prefix, and write a versioned snapshot."],
    [10, "Count distinct users, not raw searches, so one bot can't push a phrase. And weight recent weeks more."],
    [18, "Then ship the new snapshot to five percent of servers first. If empty results or clicks look wrong, roll back in seconds. Otherwise, everyone gets it."],
  ],
};

const fewer: Scene = {
  id: "fewer",
  title: "Fewer requests",
  dur: 34,
  actors: [
    emo("k", 60, 100, "⌨️", 50, { keys: enter(0.3) }),
    para("d", 160, 106, 1060, "**Debounce**: ask only after ~150 ms without a key. 15 letters → about 4 requests.", 25, { keys: enter(0.3) }),
    emo("x", 60, 210, "✋", 50, { keys: enter(8) }),
    para("c", 160, 216, 1060, "**Cancel** the request in flight when a new key arrives. Ignore stale answers.", 25, { keys: enter(8) }),
    emo("ca", 60, 320, "🗄️", 50, { keys: enter(14) }),
    para("ch", 160, 326, 1060, "**Cache** 1–2 letter prefixes in the browser and CDN for minutes: a small, very hot set.", 25, { keys: enter(14) }),
    para("t", 160, 440, 1060, "Debounce + server time must stay under the natural pause between words.", 24, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "Most of the savings happen in the browser. Debounce: wait about a hundred and fifty milliseconds without a keystroke before asking. Fifteen letters become about four requests."],
    [8, "Cancel the request in flight when a new key arrives, and ignore answers for prefixes the user already typed past."],
    [14, "And cache one and two letter prefixes in the browser and the CDN for a few minutes. They are a small set that carries a lot of traffic."],
    [23, "The trade-off: the debounce plus the server time must stay shorter than the natural pause between words."],
  ],
};

const trending: Scene = {
  id: "trending",
  title: "Trending queries",
  dur: 32,
  actors: [
    emo("e", 60, 100, "🌘", 50, { keys: enter(0.3) }),
    para("e1", 160, 106, 1060, "An eclipse started 10 minutes ago. The daily build can't know.", 25, { keys: enter(0.3) }),
    chip("s1", 160, 200, 200, "queries", "none", { size: 22, keys: enter(5) }),
    arrow("t1", 366, 226, 424, 226, { keys: drawIn(5.3, 0.2) }),
    chip("s2", 430, 200, 300, "Kafka → per-minute counts", "info", { size: 20, keys: enter(5.6) }),
    arrow("t2", 736, 226, 794, 226, { keys: drawIn(6, 0.2) }),
    chip("s3", 800, 200, 360, "trending top-K in Redis", "a", { size: 20, keys: enter(6.3) }),
    para("m", 160, 300, 1060, "At read time: **trie top-K + trending**, merged.", 25, { keys: enter(13) }),
    para("dec", 160, 380, 1060, "Trend scores **decay**, halving every ~10 minutes, or yesterday's spike sits on top forever.", 25, {
      tone: "warn",
      keys: enter(19),
    }),
  ],
  say: [
    [0.3, "Freshness. A solar eclipse started ten minutes ago, and everyone is typing about it. The daily build can't know that."],
    [5, "So add a streaming path: queries flow through Kafka, get counted every minute, and spikes become a small trending list per prefix in Redis."],
    [13, "At read time, merge the trie's list with the trending list."],
    [19, "And make trend scores decay. Without it, yesterday's spike would sit at the top long after people stop searching for it."],
  ],
};

const safety: Scene = {
  id: "safety",
  title: "Safety",
  dur: 28,
  actors: [
    emo("s", 60, 100, "🛡️", 50, { keys: enter(0.3) }),
    para("s1", 160, 106, 1060, "A suggestion is the product **speaking**. The bar is higher than for search results.", 25, { keys: enter(0.3) }),
    chip("f1", 160, 210, 420, "filter in the offline build", "info", { size: 22, keys: enter(7) }),
    chip("f2", 620, 210, 460, "+ blocklist at serving time", "ok", { size: 22, keys: enter(9) }),
    para("s2", 160, 300, 1060, "A newly reported phrase disappears in **minutes**, without waiting for a rebuild.", 25, { keys: enter(13) }),
  ],
  say: [
    [0.3, "Finally, safety. A suggestion is the product speaking, so the bar is higher than for search results: no hateful or private completions."],
    [7, "Filter them out in the offline build, and also apply a blocklist when serving."],
    [13, "That way a newly reported phrase disappears in minutes, without waiting for tomorrow's build."],
  ],
};

const recap = recapScene(
  [
    "A trie with the **top-K stored at every node**",
    "Built offline from **distinct users**, shipped by **canary**",
    "**Debounce, cancel, cache** short prefixes",
    "Merge a **decaying** trending list for freshness",
    "Filter offline **and** block at serving time",
  ],
  [
    "Use a trie that stores the best completions at every node.",
    "Build it offline from distinct users, and ship it with a canary.",
    "Debounce, cancel, and cache short prefixes.",
    "Merge in a trending list that decays.",
    "And filter offline, with a blocklist at serving time too.",
  ],
  "Now open the typeahead playground in this lesson, and turn off top-K to feel the difference.",
);

const spec: ExplainerSpec = {
  slug: "typeahead",
  title: "Typeahead",
  subtitle: "Suggestions before the next key",
  scenes: [intro, numbers, trie, build, fewer, trending, safety, recap],
};

export default spec;
