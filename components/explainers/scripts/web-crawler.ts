import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A web crawler, explained from zero: the crawl loop, a frontier with priority in front and one
 * polite queue per host behind, robots.txt, URL normalisation and a seen-set, near-duplicate pages,
 * crawler traps, and recrawling by how often a page changes.
 */

const intro = introScene(
  "Web Crawler",
  "a billion pages, politely",
  "Frontier · politeness · dedupe · traps · recrawl",
  "🕷️ 🌐 📥 🔁",
  [
    [0.4, "Designing a web crawler, explained from zero in about three minutes."],
    [5, "Fetch a billion pages a week, without hammering anyone's site."],
  ],
);

const loop: Scene = {
  id: "loop",
  title: "The crawl loop",
  dur: 30,
  actors: [
    ...(["Frontier", "Fetch", "Parse", "Seen?"] as const).map((s, k): Actor =>
      box(`b${k}`, 60 + k * 300, 90, 240, 110, s, { size: 30, tone: (["info", "ok", "info", "warn"] as Tone[])[k], keys: enter(0.5 + k * 2.5) }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 306 + k * 300, 145, 354 + k * 300, 145, { keys: drawIn(2.5 + k * 2.5, 0.3) })),
    arrow("back", 1080, 250, 180, 250, { text: "new links go back in", tone: "ok", keys: drawIn(10) }),
    para("p", 60, 320, 1160, "Simple as a loop. The hard parts: **what** to fetch next, **how fast** per site, and **what to skip**.", 26, {
      keys: enter(15),
    }),
  ],
  say: [
    [0.3, "The loop is simple. Take a URL from the frontier…"],
    [2.5, "…fetch the page…"],
    [5, "…parse out its links…"],
    [7.5, "…and check which of them you've already seen."],
    [10, "The new ones go back into the frontier, and around it goes."],
    [15, "The hard parts are deciding what to fetch next, how fast to hit each site, and what to skip."],
  ],
};

const frontier: Scene = {
  id: "frontier",
  title: "Priority in front, politeness behind",
  dur: 38,
  actors: [
    ...(["high priority", "medium", "low"] as const).map((s, k): Actor =>
      chip(`q${k}`, 60, 70 + k * 70, 260, s, (["ok", "info", "ghost"] as Tone[])[k], { size: 21, keys: enter(0.5 + k * 0.3) }),
    ),
    arrow("m", 326, 165, 484, 165, { text: "route by host", keys: drawIn(6) }),
    ...(["nytimes.com", "smallblog.net", "wiki.org", "shop.io"] as const).map((h, k): Actor =>
      chip(`h${k}`, 490, 50 + k * 64, 300, h, "info", { size: 20, keys: enter(6.5 + k * 0.2) }),
    ),
    ...[0, 1, 2, 3].map((k): Actor =>
      chip(`t${k}`, 830, 50 + k * 64, 380, k === 1 ? "1 request / 5 s" : "1 request / s", k === 1 ? "warn" : "ghost", { size: 20, keys: enter(12 + k * 0.2) }),
    ),
    para("p1", 60, 340, 1160, "One queue **per host**, each with its own timer. A small site never sees a burst.", 25, { keys: enter(17) }),
    para("p2", 60, 430, 1160, "And read **robots.txt** first: if a path is disallowed, don't fetch it.", 25, { tone: "ok", keys: enter(25) }),
  ],
  say: [
    [0.3, "The frontier has two halves. In front, priority queues: important pages, like news home pages, go first."],
    [6, "Behind them, URLs are routed into one queue per host."],
    [12, "Each host queue has its own timer. A big site might take a request a second; a small blog, one every five seconds."],
    [17, "That way a hundred links to the same small site never become a burst that knocks it over."],
    [25, "And before fetching anything from a site, read its robots dot text, and skip what it disallows."],
  ],
};

const dedupe: Scene = {
  id: "dedupe",
  title: "Skip what you've seen",
  dur: 36,
  actors: [
    code("u", 60, 60, 620, 120, "HTTP://Shop.io/shoes?utm=x&size=9\nhttps://shop.io/shoes?size=9#top", { size: 21, keys: enter(0.3) }),
    arrow("n", 686, 120, 784, 120, { text: "normalise", keys: drawIn(4) }),
    code("u2", 790, 90, 430, 60, "https://shop.io/shoes?size=9", { size: 21, keys: enter(4.3) }),
    chip("seen", 790, 170, 430, "seen-set: already fetched → skip", "ok", { size: 20, keys: enter(9) }),
    para("p1", 60, 260, 1160, "Billions of URLs? A **Bloom filter** fits in memory. Rarely, it skips a new page by mistake; that's acceptable.", 24, {
      keys: enter(14),
    }),
    chip("sim", 60, 360, 520, "Same text, different URL (a mirror)", "warn", { size: 21, keys: enter(21) }),
    para("p2", 620, 366, 600, "A **SimHash** of the content catches near-duplicates.", 23, { tone: "ok", keys: enter(21.5) }),
  ],
  say: [
    [0.3, "Many URLs point at the same page: different case, tracking parameters, a fragment at the end."],
    [4, "So normalise every URL first, then check it against a seen-set."],
    [9, "If it's there, skip it."],
    [14, "With billions of URLs, a Bloom filter keeps the seen-set in memory. Once in a while it skips a page it hasn't seen, which is a fine trade."],
    [21, "Some pages have the same content under a different URL, like a mirror site. A SimHash of the text catches those near-duplicates."],
  ],
};

const traps: Scene = {
  id: "traps",
  title: "Crawler traps",
  dur: 26,
  actors: [
    code("cal", 60, 70, 700, 120, "/calendar?month=2026-12\n/calendar?month=2027-01\n/calendar?month=2027-02  … forever", { size: 21, keys: enter(0.3) }),
    chip("b1", 820, 70, 400, "max depth per site", "info", { size: 21, keys: enter(7) }),
    chip("b2", 820, 140, 400, "max pages per host", "info", { size: 21, keys: enter(8) }),
    chip("b3", 820, 210, 400, "max URL length", "info", { size: 21, keys: enter(9) }),
    para("p", 60, 300, 1160, "Every site gets a **budget**. When it's spent, move on.", 26, { tone: "ok", keys: enter(13) }),
  ],
  say: [
    [0.3, "Some sites are endless. A calendar with a next-month link generates new pages forever."],
    [7, "So put limits on everything: depth, pages per host, and URL length."],
    [13, "Each site gets a budget, and when it's spent, the crawler moves on."],
  ],
};

const recrawl: Scene = {
  id: "recrawl",
  title: "Recrawl by change rate",
  dur: 28,
  actors: [
    chip("n", 60, 80, 420, "news home page", "ok", { size: 22, keys: enter(0.3) }),
    chip("n2", 520, 80, 300, "every few minutes", "ok", { size: 22, keys: enter(0.6) }),
    chip("a", 60, 160, 420, "a 2009 blog post", "ghost", { size: 22, keys: enter(4) }),
    chip("a2", 520, 160, 300, "every few months", "ghost", { size: 22, keys: [...enter(4.3)] }),
    para("p1", 60, 260, 1160, "Track how often each page **actually changed** on past visits, and schedule the next one from that.", 25, {
      keys: enter(9),
    }),
    para("p2", 60, 350, 1160, "Spread the work by host across machines, so each host's politeness lives in one place.", 25, {
      tone: "ghost",
      keys: enter(17),
    }),
  ],
  say: [
    [0.3, "The web changes, so pages are fetched again. But not on one schedule."],
    [4, "A news home page changes every few minutes. An old blog post, maybe never."],
    [9, "Record how often each page actually changed on past visits, and schedule its next visit from that."],
    [17, "To scale out, split the work by host across machines. Each host then lives on one machine, which keeps its politeness timer in one place."],
  ],
};

const recap = recapScene(
  [
    "Frontier: **priority** in front, **one queue per host** behind",
    "Respect **robots.txt** and per-host rates",
    "**Normalise** URLs; a **Bloom filter** seen-set",
    "**SimHash** for near-duplicate content",
    "**Budgets** against traps; recrawl by **change rate**",
  ],
  [
    "The frontier has priority in front, and one queue per host behind.",
    "Respect robots dot text, and a rate for each host.",
    "Normalise URLs, and keep a seen-set in a Bloom filter.",
    "SimHash catches near-duplicate content.",
    "Budgets stop traps, and pages are recrawled by how often they change.",
  ],
  "Now open the crawler playground in this lesson, and watch one global queue hammer a small site.",
);

const spec: ExplainerSpec = {
  slug: "web-crawler",
  title: "Web Crawler",
  subtitle: "A billion pages, politely",
  scenes: [intro, loop, frontier, dedupe, traps, recrawl, recap],
};

export default spec;
