import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * News feed, explained from zero: the numbers and the follower multiplier, fan-out on write step by
 * step, fan-out on read and its tail latency (1 − 0.995³⁰⁰ ≈ 78%), the celebrity/inactive hybrid,
 * what the feed cache stores (ids only, ~13 KB per user), cursor pagination, the ranking funnel, and
 * the failures (replays, lost shards, hot keys).
 */

const intro = introScene(
  "News Feed",
  "one post, millions of feeds",
  "Fan-out · celebrities · feed cache · cursors · ranking",
  "📰 📣 ⭐ 📈",
  [
    [0.4, "Designing a news feed, explained from zero in about six minutes."],
    [5, "One post has to reach every follower's feed within seconds, and the feed has to open in under two hundred milliseconds."],
  ],
);

const STAT_X = [70, 370, 670, 970];
const numbers: Scene = {
  id: "numbers",
  title: "The numbers",
  dur: 30,
  actors: [
    box("s1", STAT_X[0], 110, 260, 150, "60K / s", { size: 44, sub: "feed reads", tone: "info", keys: enter(0.5) }),
    box("s2", STAT_X[1], 110, 260, 150, "1,200 / s", { size: 44, sub: "new posts", tone: "a", keys: enter(5) }),
    box("s3", STAT_X[2], 110, 260, 150, "× 200", { size: 44, sub: "followers each", tone: "b", keys: enter(10) }),
    box("s4", STAT_X[3], 110, 260, 150, "230K / s", { size: 44, sub: "feed inserts if pushed", tone: "warn", keys: enter(14) }),
    para("p1", 100, 320, 1080, "Reads outnumber posts **50 to 1**, so doing work at post time pays off…", 28, { keys: enter(20) }),
    para("p2", 100, 400, 1080, "…until one celebrity post turns into **50 million** writes.", 28, { tone: "bad", keys: enter(25) }),
  ],
  say: [
    [0.3, "Some numbers. Five hundred million daily users open their feed about ten times a day: sixty thousand reads a second."],
    [5, "They write about twelve hundred posts a second."],
    [10, "But each author has about two hundred followers."],
    [14, "So copying every post into every follower's feed means two hundred and thirty thousand feed writes a second."],
    [20, "Reads outnumber posts fifty to one, so doing work at post time pays off…"],
    [25, "…right up until one celebrity with fifty million followers posts once."],
  ],
};

const FEEDS = ["feed:ana", "feed:bo", "feed:cy"];
const push: Scene = {
  id: "push",
  title: "Fan-out on write",
  dur: 40,
  actors: [
    emo("au", 40, 90, "✍️", 52, { keys: enter(0.3) }),
    arrow("a1", 130, 130, 214, 130, { keys: drawIn(0.6, 0.3) }),
    box("ps", 220, 80, 230, 100, "Post service", { size: 24, tone: "a", keys: enter(0.6) }),
    arrow("a2", 456, 130, 534, 130, { text: "post.created", keys: drawIn(3) }),
    box("kf", 540, 80, 200, 100, "Kafka", { size: 26, tone: "b", keys: enter(3.2) }),
    arrow("a3", 746, 130, 824, 130, { keys: drawIn(6, 0.3) }),
    box("fw", 830, 80, 260, 100, "Fan-out worker", { size: 24, sub: "1,000 followers a page", tone: "c", keys: enter(6.2) }),
    ...FEEDS.flatMap((f, k): Actor[] => [
      arrow(`f${k}`, 960, 186, 300 + k * 330, 246, { tone: "d", keys: drawIn(10 + k * 0.3) }),
      chip(`c${k}`, 180 + k * 330, 250, 250, f, "d", { size: 22, keys: enter(10.4 + k * 0.3) }),
    ]),
    code("z", 100, 340, 1080, 100, "ZADD feed:{f} ts post_id\nZREMRANGEBYRANK feed:{f} 0 -801   -- keep the newest 800", { size: 22, keys: enter(13) }),
    para("read", 100, 480, 1080, "Reading is one call: `ZREVRANGE feed:{me} 0 19`. That is why push gives the fastest reads.", 26, {
      tone: "ok",
      keys: enter(24),
    }),
  ],
  say: [
    [0.3, "The first approach is **fan-out on write**, also called push. The post service saves the post, then publishes an event to Kafka."],
    [6, "A fan-out worker picks up the event and pages through the author's followers, a thousand at a time."],
    [10, "For each follower it adds the post id to that follower's feed: a sorted set in Redis, scored by time."],
    [13, "And it trims each feed to the newest eight hundred entries, so feeds never grow forever."],
    [24, "Now opening the feed is a single call that reads the top twenty ids. That is why push gives the fastest reads."],
    [31, "The cost: one write per follower, whether or not that follower ever opens the app."],
  ],
};

const pull: Scene = {
  id: "pull",
  title: "Fan-out on read",
  dur: 34,
  actors: [
    emo("me", 60, 220, "🙋", 60, { keys: enter(0.3) }),
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      chip(`t${k}`, 360, 90 + k * 76, 300, k === 4 ? "… 300 timelines" : `user_posts:${["ana", "bo", "cy", "dee"][k]}`, k === 4 ? "ghost" : "none", {
        size: 20,
        keys: [...enter(1 + k * 0.2), ...(k === 2 ? [at(14, { tone: "bad" as Tone, badge: "slow" })] : [])],
      }),
    ),
    ...[0, 1, 2, 3, 4].map((k): Actor => arrow(`r${k}`, 170, 260, 354, 116 + k * 76, { keys: drawIn(1.2 + k * 0.2, 0.4) })),
    arrow("m", 666, 260, 784, 260, { text: "merge", keys: drawIn(5) }),
    box("top", 790, 210, 260, 100, "Top 20", { size: 28, tone: "ok", keys: enter(5.4) }),
    txt("tail", 100, 470, 1080, "1 − 0.995³⁰⁰ ≈ **78%** of reads wait for at least one slow call", 28, { tone: "bad", keys: enter(14) }),
  ],
  say: [
    [0.3, "The opposite is **fan-out on read**, or pull. Posting is just one append to the author's own timeline."],
    [5, "When you open the feed, the server fetches the latest posts from everyone you follow, say three hundred accounts, and merges them."],
    [10, "Writes are cheap and feeds are always fresh. But every read makes three hundred calls."],
    [14, "And a read is only as fast as its slowest call. If each call is slow one time in two hundred, seventy-eight percent of reads hit at least one slow call."],
    [24, "So pull alone is too slow for a big social network."],
  ],
};

const hybrid: Scene = {
  id: "hybrid",
  title: "Celebrities",
  dur: 36,
  actors: [
    box("cel", 80, 90, 340, 120, "⭐ Celebrity post", { size: 28, sub: "50M followers", tone: "warn", keys: enter(0.3) }),
    arrow("q", 426, 150, 574, 150, { tone: "bad", text: "50M writes", keys: [...drawIn(1), at(12, { strike: true, tone: "ghost" as Tone })] }),
    box("qq", 580, 90, 620, 120, "Fan-out queue", { size: 28, sub: "everyone else's posts wait minutes", tone: "bad", keys: [...enter(1.4), at(12, { tone: "ok" as Tone, sub: "no more giant jobs" })] }),
    panel("rule", 80, 260, 1120, 140, "The hybrid rule", { tone: "ok", keys: enter(8) }),
    para("r1", 110, 316, 1060, "**Push** for normal authors. **Pull** for the few celebrities you follow (usually under 20), merged at read time.", 25, {
      keys: enter(8.5),
    }),
    emo("zz", 80, 440, "💤", 52, { keys: enter(20) }),
    para("in", 180, 450, 1020, "Skip followers inactive for 30 days, often half the list. Build their feed by pull when they return.", 25, {
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "Here is the problem with pure push. One celebrity post puts fifty million writes in the fan-out queue, and every normal post waits behind them."],
    [8, "So big systems use a **hybrid**. Normal authors are pushed. Celebrities are pulled: when you open your feed, the few celebrities you follow are fetched and merged in."],
    [16, "That is about twenty calls, not three hundred, and the giant fan-out jobs disappear."],
    [20, "Also skip pushing to followers who haven't opened the app in a month. When they come back, build their feed once by pull."],
  ],
};

const cache: Scene = {
  id: "cache",
  title: "The feed cache",
  dur: 32,
  actors: [
    code("e", 80, 90, 560, 150, "feed:ana\n  1702 · post 98211\n  1699 · post 98190\n  …800 entries", { size: 22, keys: enter(0.4) }),
    box("sz", 700, 90, 500, 150, "~13 KB per user", { size: 34, sub: "16 B × 800 · 300M users ≈ 4 TB", tone: "info", keys: enter(4) }),
    para("ids", 80, 290, 1120, "**Ids only**, never post bodies: an edit or delete rewrites nothing.", 26, { keys: enter(10) }),
    para("hy", 80, 360, 1120, "**Hydrate** at read time: one multi-get for 20 posts, authors and counts. Drop deleted or blocked posts.", 26, {
      keys: enter(15),
    }),
    para("src", 80, 450, 1120, "The cache is a speed layer. Lost feeds are rebuilt by pull from posts + follows.", 26, { tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "What exactly does the feed cache hold? Just post ids and scores."],
    [4, "That is about thirteen kilobytes per user. Three hundred million active users fit in about four terabytes of memory across a Redis cluster."],
    [10, "Ids only means editing or deleting a post rewrites nothing. You don't touch fifty million feeds."],
    [15, "At read time, the server **hydrates** the ids: one batched fetch for the posts, their authors and their counts, dropping anything deleted or blocked."],
    [23, "And the cache is only a speed layer. If a feed is missing, it is rebuilt by pull from the posts and the follow graph."],
  ],
};

const cursor: Scene = {
  id: "cursor",
  title: "Pagination",
  dur: 32,
  actors: [
    panel("off", 50, 80, 570, 330, "Offset: page 2 = items 20–39", { tone: "bad", keys: enter(0.3) }),
    para("o1", 80, 140, 510, "3 new posts arrive while you read page 1.", 24, { keys: enter(2) }),
    para("o2", 80, 220, 510, "Everything shifts down by 3, so page 2 starts with 3 posts you already saw.", 24, { tone: "bad", keys: enter(5) }),
    panel("cur", 660, 80, 570, 330, "Cursor: after (score, post_id)", { tone: "ok", keys: enter(12) }),
    code("cc", 690, 140, 510, 90, "ZREVRANGEBYSCORE feed:me\n  (1699 -inf LIMIT 20", { size: 20, keys: enter(13) }),
    para("c2", 690, 260, 510, "New posts at the top can't shift what comes after your last item.", 24, { tone: "ok", keys: enter(15) }),
    chip("pill", 440, 460, 400, "↑ 3 new posts", "info", { keys: enter(22) }),
  ],
  say: [
    [0.3, "Paging through a live feed needs care. With offsets, page two is items twenty to thirty-nine."],
    [5, "But if three new posts arrive while you read page one, everything shifts down by three, and page two repeats posts you already saw."],
    [12, "Instead, use a **cursor**: the score and id of the last item you were shown. Page two is everything after that point."],
    [15, "New posts at the top can't shift it."],
    [22, "New posts that arrived meanwhile show up as a little pill at the top: three new posts."],
  ],
};

const FUNNEL: [string, string, Tone][] = [
  ["~1,000 candidates", "pushed + celebrities + recommended", "none"],
  ["light ranker → 200", "cheap model prunes", "info"],
  ["heavy ranker", "predicts like, comment, share, hide", "a"],
  ["rules → 20", "no 3 in a row by one author, ads", "ok"],
];
const ranking: Scene = {
  id: "ranking",
  title: "Ranking",
  dur: 32,
  actors: [
    ...FUNNEL.map(([name, sub, tone], k): Actor =>
      box(`f${k}`, 140 + k * 60, 80 + k * 100, 1000 - k * 120, 84, name, { size: 26, sub, tone, keys: enter(0.5 + k * 5) }),
    ),
    para("dl", 140, 500, 1000, "Deadline ~100 ms: if the ranker is late, serve the candidates by time.", 26, { tone: "warn", keys: enter(22) }),
  ],
  say: [
    [0.3, "Most feeds today are ranked. It works like a funnel. Start with about a thousand candidates: pushed posts, celebrity posts and recommendations."],
    [5.5, "A cheap model prunes them to about two hundred."],
    [10.5, "A heavier model predicts, for each one, how likely you are to like, comment, share, or hide it, and combines those into a score."],
    [15.5, "Then rules shape the page: no long runs from one author, and room for ads."],
    [22, "Give it a deadline. If ranking is late, show the candidates in time order. A plain feed beats a spinner."],
  ],
};

const failures: Scene = {
  id: "failures",
  title: "When things break",
  dur: 34,
  actors: [
    emo("w", 70, 90, "💥", 50, { keys: enter(0.3) }),
    para("w1", 170, 96, 1030, "**Worker crashes** halfway through a follower list: the event replays, and ZADD of the same id changes nothing.", 25, {
      keys: enter(0.3),
    }),
    emo("s", 70, 220, "🧊", 50, { keys: enter(9) }),
    para("s1", 170, 226, 1030, "**A Redis shard dies**: those feeds are empty. Rebuild each one by pull on its next read, not all at once.", 25, {
      keys: enter(9),
    }),
    emo("h", 70, 350, "🔥", 50, { keys: enter(18) }),
    para("h1", 170, 356, 1030, "**Hot key**: millions read one celebrity's timeline at once. Replicate it, cache it in each server for a second, and merge identical requests.", 25, {
      keys: enter(18),
    }),
  ],
  say: [
    [0.3, "Finally, failures. A fan-out worker crashes halfway through a follower list. The event is replayed, and adding the same id to a sorted set twice changes nothing, so nobody sees a duplicate."],
    [9, "A Redis shard dies, and those users' feeds are empty. Rebuild each one by pull the next time it is read, instead of rebuilding everyone at once."],
    [18, "And a hot key: a celebrity posts, and millions of readers fetch the same timeline. Replicate it, keep it in each server's memory for a second, and merge identical requests."],
  ],
};

const recap = recapScene(
  [
    "**Push** to followers' feeds; reads become one call",
    "**Pull** celebrities at read time; skip inactive users",
    "Cache **ids only** (~13 KB a user), hydrate on read",
    "**Cursors**, not offsets, for a live feed",
    "Ranking funnel with a **deadline** and a time-order fallback",
  ],
  [
    "Push posts into followers' feeds, so opening the feed is one call.",
    "Pull celebrity posts at read time, and skip users who are inactive.",
    "Cache only ids, about thirteen kilobytes a user, and hydrate them on read.",
    "Page with cursors, not offsets.",
    "And rank with a funnel that has a deadline and falls back to time order.",
  ],
  "Now open the feed playground in this lesson, and switch from pure push to the hybrid yourself.",
);

const spec: ExplainerSpec = {
  slug: "news-feed",
  title: "News Feed",
  subtitle: "One post, millions of feeds",
  scenes: [intro, numbers, push, pull, hybrid, cache, cursor, ranking, failures, recap],
};

export default spec;
