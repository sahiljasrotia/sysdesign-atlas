import { at, enter, exit, type Actor, type ExplainerSpec, type Keyframe, type Tone } from "../engine";

/*
 * URL shortener, explained from zero: what it does, the numbers, why hashing and random codes are
 * weak, counter ranges, crashes as gaps, regional super-ranges, number → code (keyed shuffle +
 * base62), put-if-absent, the redirect path, and clicks/abuse.
 * Base62 alphabet is 0-9a-zA-Z: 1,280,000 → 0005mZa and 2,734,915,880,417 → M9hyjMl.
 */

type Scene = ExplainerSpec["scenes"][number];

/* ---------- small builders ---------- */

const box = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "box",
  x,
  y,
  w,
  h,
  text,
  size: 30,
  ...extra,
});
const chip = (id: string, x: number, y: number, w: number, text: string, tone: Tone, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "chip",
  x,
  y,
  w,
  h: 52,
  text,
  tone,
  size: 26,
  ...extra,
});
const txt = (id: string, x: number, y: number, w: number, text: string, size = 30, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "text",
  x,
  y,
  w,
  text,
  size,
  align: "center",
  ...extra,
});
/** left-aligned paragraph */
const para = (id: string, x: number, y: number, w: number, text: string, size = 28, extra: Partial<Actor> = {}): Actor =>
  txt(id, x, y, w, text, size, { align: "left", ...extra });
const emo = (id: string, x: number, y: number, text: string, size = 72, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "emoji",
  x,
  y,
  w: size * 1.6,
  text,
  size,
  ...extra,
});
const arrow = (id: string, x: number, y: number, x2: number, y2: number, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "arrow",
  x,
  y,
  x2,
  y2,
  size: 26,
  ...extra,
});
const code = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "code",
  x,
  y,
  w,
  h,
  text,
  size: 26,
  ...extra,
});
const panel = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "panel",
  x,
  y,
  w,
  h,
  text,
  ...extra,
});
/** draw an arrow from nothing to full length */
const drawIn = (t: number, d = 0.7): Keyframe[] => [
  { t: 0, draw: 0, o: 0 },
  { t, draw: 0, o: 1 },
  { t: t + d, draw: 1, e: "out" },
];

/* ---------- scenes ---------- */

const intro: Scene = {
  id: "intro",
  title: "URL shortener",
  dur: 10,
  actors: [
    txt("t", 140, 170, 1000, "URL Shortener\n**codes that never collide**", 66, { weight: 800, keys: enter(0.3, 0.6) }),
    txt("s", 140, 370, 1000, "Counter ranges · regions · base62 · a fast redirect path", 30, { tone: "ghost", keys: enter(1.4) }),
    emo("e", 440, 440, "🔗 ✂️ 🌍 ⚡", 56, { w: 400, keys: enter(2.3) }),
  ],
  say: [
    [0.4, "Designing a URL shortener, explained from zero in about six minutes."],
    [5, "It looks like a toy problem. The interesting part is making short codes that never collide, on many servers in many regions."],
  ],
};

const whatItDoes: Scene = {
  id: "what",
  title: "What it does",
  dur: 26,
  actors: [
    box("long", 90, 110, 1100, 76, "`https://shop.example.com/sale/winter/boots?color=black&size=42&ref=mail`", {
      size: 24,
      keys: enter(0.3),
    }),
    arrow("down", 640, 196, 640, 262, { keys: drawIn(4) }),
    box("short", 420, 272, 440, 86, "**sho.rt/aZ3k9Qx**", { size: 40, tone: "info", keys: [...enter(4.6), at(5, { glow: true }), at(9.5, { glow: false })] }),
    emo("user", 60, 425, "🙋", 64, { keys: enter(10) }),
    arrow("req", 170, 470, 430, 470, { text: "GET /aZ3k9Qx", keys: drawIn(10.4) }),
    box("svc", 440, 425, 240, 90, "Shortener", { tone: "a", keys: enter(10.6) }),
    arrow("res", 690, 470, 920, 470, { text: "302 → long URL", tone: "ok", keys: drawIn(13) }),
    box("shop", 930, 425, 260, 90, "Shop page", { tone: "ok", keys: enter(13.8) }),
  ],
  say: [
    [0.3, "A shortener turns a long, ugly link into a short one, like this."],
    [5, "The short part is the **code**: seven letters and digits."],
    [10, "When someone opens the short link, the service looks up the code and answers with a **redirect** to the long URL."],
    [18, "So it has two jobs: create codes, and redirect fast. Redirects outnumber creates about a hundred to one."],
  ],
};

const STAT_X = [70, 370, 670, 970];
const numbers: Scene = {
  id: "numbers",
  title: "The numbers",
  dur: 28,
  actors: [
    box("s1", STAT_X[0], 130, 260, 150, "40 / s", { size: 44, sub: "new links (peak 400)", tone: "a", keys: enter(0.5) }),
    box("s2", STAT_X[1], 130, 260, 150, "4,000 / s", { size: 44, sub: "redirects (peak 40K)", tone: "info", keys: enter(5) }),
    box("s3", STAT_X[2], 130, 260, 150, "3 TB", { size: 44, sub: "five years of links", tone: "c", keys: enter(10) }),
    box("s4", STAT_X[3], 130, 260, 150, "62⁷", { size: 44, sub: "≈ 3.5 trillion codes", tone: "b", keys: enter(15) }),
    txt("alpha", 140, 330, 1000, "`0-9` `a-z` `A-Z`  =  62 symbols per character", 30, { keys: enter(15.5) }),
    txt("point", 140, 420, 1000, "Storage is small. The hard parts are **unique codes** and **fast reads**.", 32, { tone: "ok", keys: enter(21) }),
  ],
  say: [
    [0.4, "Some numbers first. A hundred million new links a month is about **40 creates a second**."],
    [5, "At a hundred reads per write, that is **4,000 redirects a second**, and ten times more when a link goes viral."],
    [10, "Five years of links at about 500 bytes each is only **3 terabytes**."],
    [15, "Codes use 62 symbols: digits, lower case and upper case. Seven characters give about **3.5 trillion** codes."],
    [21, "So storage is easy. The real work is unique codes across many servers, and a fast read path."],
  ],
};

const naive: Scene = {
  id: "naive",
  title: "Why not hash or random?",
  dur: 30,
  actors: [
    panel("pl", 50, 80, 570, 420, "Hash the URL", { tone: "bad", keys: enter(0.3) }),
    chip("md5", 90, 140, 220, "MD5(url)", "none", { keys: enter(1) }),
    arrow("cut", 320, 166, 370, 166, { keys: drawIn(1.6, 0.4) }),
    chip("keep", 380, 140, 210, "keep 7 chars", "none", { keys: enter(2) }),
    box("ua", 90, 250, 190, 64, "URL A", { size: 26, keys: enter(4) }),
    box("ub", 90, 360, 190, 64, "URL B", { size: 26, keys: enter(4.3) }),
    arrow("aa", 290, 282, 390, 320, { keys: drawIn(5) }),
    arrow("ab", 290, 392, 390, 350, { keys: drawIn(5.3) }),
    chip("same", 400, 308, 190, "aZ3k9Qx", "bad", { keys: [...enter(5.8), at(6.5, { badge: "clash!", glow: true }), at(12, { glow: false })] }),
    txt("many", 70, 446, 530, "~5 million clashes at 6B links", 24, { tone: "bad", keys: enter(8) }),

    panel("pr", 660, 80, 570, 420, "Random code", { tone: "warn", keys: enter(12.6) }),
    emo("dice", 690, 140, "🎲", 56, { keys: enter(13) }),
    chip("pick", 800, 150, 300, "pick a random code", "none", { keys: enter(13.3) }),
    chip("taken", 800, 240, 300, "taken? try again", "warn", { keys: enter(17.5) }),
    para("cost", 700, 330, 500, "Every insert needs a lookup.\nRetries grow as the space fills.", 26, { keys: enter(18.5) }),

    txt("better", 100, 530, 1080, "Better: make collisions **impossible**, not just unlikely.", 32, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "First idea: hash the long URL and keep the first seven characters."],
    [4, "But a hash cut that short clashes. Two different URLs can land on the same code; at six billion links you would expect millions of clashes."],
    [13, "Second idea: pick a random code, and check whether it is already taken."],
    [17.5, "That works, but every insert needs a lookup, and retries grow as the space fills up."],
    [24, "A better plan is to make collisions **impossible**, not just unlikely. Start from a unique number."],
  ],
};

const SRV_X = [70, 470, 870];
const REG_X = [90, 490, 890];
const ranges: Scene = {
  id: "ranges",
  title: "Counter ranges",
  dur: 40,
  actors: [
    box("alloc", 450, 80, 380, 116, "Allocator", {
      tone: "b",
      sub: "`next_id = 1,280,000`",
      keys: [
        ...enter(0.3),
        at(0.3, { glow: true }),
        at(5, { glow: false }),
        at(8, { sub: "`next_id = 1,290,000`" }),
        at(14, { sub: "`next_id = 1,300,000`" }),
        at(17.5, { sub: "`next_id = 1,310,000`" }),
      ],
    }),
    txt("sql", 140, 212, 1000, "`UPDATE id_ranges SET next_id = next_id + 10000 RETURNING …`", 22, { keys: [...enter(3), ...exit(6.2)] }),
    box("srv1", SRV_X[0], 340, 340, 130, "API server 1", {
      sub: " ",
      keys: [
        ...enter(2),
        at(8.2, { sub: "1,280,000 → 1,289,999" }),
        at(21, { sub: "`next` = 1,280,000", glow: true }),
        at(22.5, { sub: "`next` = 1,280,001" }),
        at(24, { sub: "`next` = 1,280,002" }),
        at(27, { glow: false }),
        at(28.5, { sub: "8,000 of 10,000 used", badge: "80%", tone: "warn" }),
        at(33, { sub: "next block ready", badge: "✓", tone: "ok" }),
      ],
    }),
    box("srv2", SRV_X[1], 340, 340, 130, "API server 2", { sub: " ", keys: [...enter(2.2), at(14.2, { sub: "1,290,000 → 1,299,999" })] }),
    box("srv3", SRV_X[2], 340, 340, 130, "API server 3", { sub: " ", keys: [...enter(2.4), at(17.7, { sub: "1,300,000 → 1,309,999" })] }),
    arrow("a1", 560, 200, 240, 336, { tone: "b", text: "block of 10,000", keys: drawIn(6.5) }),
    arrow("a2", 640, 200, 640, 336, { tone: "b", keys: drawIn(13) }),
    arrow("a3", 720, 200, 1040, 336, { tone: "b", keys: drawIn(16.5) }),
    para("p1", 90, 500, 1100, "Creating a link: `id = next++` in memory. No network call, no shared lock.", 26, { keys: [...enter(21), ...exit(28)] }),
    para("p2", 90, 500, 1100, "At 80% used, lease the next block in the background.", 26, { keys: [...enter(28.6), ...exit(34)] }),
    para("p3", 90, 500, 1100, "20 servers → one allocator call every few minutes.", 26, { tone: "ok", keys: enter(34.6) }),
  ],
  say: [
    [0.3, "The usual answer is **counter ranges**. One small, strongly consistent **allocator** keeps a single number: the next free ID."],
    [6.5, "When an API server starts, it leases a **block** of ten thousand IDs. The allocator moves its number forward before it hands the block out."],
    [13, "The next server gets the next block, and so on. Blocks never overlap."],
    [21, "Now creating a link is just `next++` in memory. No network call, and no lock shared with other servers."],
    [28.5, "When a block is 80 percent used, the server quietly leases the next one in the background, so no request ever waits."],
    [34.5, "With twenty servers, the allocator gets a call only every few minutes."],
  ],
};

const crash: Scene = {
  id: "crash",
  title: "A crash leaves a gap",
  dur: 22,
  actors: [
    box("b1", 120, 150, 320, 96, "1,280,000 …", { size: 28, sub: "server 1", tone: "a", keys: enter(0.3) }),
    box("b2", 480, 150, 320, 96, "1,290,000 …", {
      size: 28,
      sub: "server 2",
      tone: "b",
      keys: [...enter(0.5), at(4, { tone: "bad", badge: "💥 crashed" }), at(7, { strike: true, tone: "ghost", sub: "gap: never reused" })],
    }),
    box("b3", 840, 150, 320, 96, "1,300,000 …", { size: 28, sub: "server 3", tone: "c", keys: enter(0.7) }),
    para("p1", 120, 300, 1040, "Its unused IDs are never handed out again. They become a **gap**.", 28, { keys: enter(7) }),
    para("p2", 120, 370, 1040, "1,000 crashes × 10,000 IDs = 10M codes ≈ 0.0003% of the space", 26, { tone: "ghost", keys: enter(12) }),
    txt("p3", 120, 460, 1040, "Gaps are free. Duplicates are not.", 40, { tone: "ok", weight: 800, keys: enter(17) }),
  ],
  say: [
    [0.3, "What happens if a server crashes halfway through its block?"],
    [4, "The IDs it never used are lost. And that is fine."],
    [7, "We never return or reuse them. They just become a **gap** in the sequence."],
    [12, "Even a thousand crashes waste only ten million codes, a tiny slice of three and a half trillion."],
    [17, "Gaps are free. Duplicates are not."],
  ],
};

const REG: [string, string, string, Tone][] = [
  ["us", "US allocator", "IDs 0 – 100M", "a"],
  ["eu", "EU allocator", "IDs 100M – 200M", "c"],
  ["ap", "AP allocator", "IDs 200M – 300M", "d"],
];
const regions: Scene = {
  id: "regions",
  title: "Many regions",
  dur: 34,
  actors: [
    box("coord", 450, 76, 380, 100, "Global coordinator", {
      tone: "b",
      keys: [...enter(0.3), at(26, { tone: "bad", badge: "⚠ unreachable" })],
    }),
    ...REG.flatMap(([id, name, sub, tone], k): Actor[] => [
      box(id, REG_X[k], 250, 300, 110, name, { size: 28, sub, tone, keys: enter(4 + k * 2) }),
      arrow(`a-${id}`, 560 + k * 80, 180, REG_X[k] + 150, 246, {
        tone: "b",
        text: k === 0 ? "super-range" : "",
        keys: [...drawIn(4 + k * 2), at(26, { strike: true, tone: "bad" })],
      }),
      chip(`${id}1`, REG_X[k] + 10, 400, 130, "server", tone, { size: 22, keys: enter(12.4 + k * 0.2) }),
      chip(`${id}2`, REG_X[k] + 160, 400, 130, "server", tone, { size: 22, keys: enter(12.5 + k * 0.2) }),
    ]),
    txt("blocks", 90, 468, 1100, "each region cuts its super-range into 10,000-ID blocks for its own servers", 22, {
      tone: "ghost",
      keys: enter(13),
    }),
    para("p1", 90, 520, 1100, "~15 creates/s per region → 100M IDs last about **11 weeks**.", 26, { keys: [...enter(18), ...exit(25.6)] }),
    para("p2", 90, 520, 1100, "Coordinator down for weeks? Every region keeps creating links.", 26, { tone: "ok", keys: enter(26.4) }),
  ],
  say: [
    [0.3, "Now run it in three regions. One allocator on the other side of an ocean would put a slow, risky call on every write."],
    [4, "So use two levels. A global coordinator hands each region a big **super-range**: say a hundred million IDs."],
    [12, "Each region runs its own allocator, which cuts its super-range into the same ten-thousand blocks for its local servers."],
    [18, "At normal traffic a region takes about eleven weeks to use a hundred million IDs, and it asks for the next one early."],
    [26, "So even if the coordinator is unreachable for weeks, every region keeps creating links."],
  ],
};

const encode: Scene = {
  id: "encode",
  title: "From a number to a code",
  dur: 34,
  actors: [
    chip("id", 60, 130, 260, "1,280,042", "a", { size: 30, h: 60, keys: enter(0.5) }),
    arrow("s1", 330, 160, 440, 160, { text: "shuffle", keys: drawIn(4) }),
    box("perm", 450, 110, 320, 100, "Keyed permutation", { size: 28, sub: "secret key · one-to-one", tone: "b", keys: enter(4.3) }),
    arrow("s2", 780, 160, 880, 160, { keys: drawIn(8) }),
    chip("mixed", 890, 130, 330, "2,734,915,880,417", "none", { size: 28, h: 60, keys: enter(8.4) }),
    arrow("s3", 1055, 196, 1055, 270, { text: "base62", keys: drawIn(13) }),
    chip("code", 925, 280, 260, "M9hyjMl", "info", { size: 40, h: 76, keys: [...enter(13.6), at(14, { glow: true }), at(18, { glow: false })] }),
    para("seq", 60, 270, 820, "Without the shuffle: `0005mZa`, `0005mZb`, `0005mZc` …\nanyone could list every link.", 26, { keys: enter(18) }),
    para("one", 60, 400, 820, "One-to-one: two different IDs can never share a code.", 28, { tone: "ok", keys: enter(24) }),
    para("hash", 60, 470, 820, "A hash is many-to-one, so it would bring collisions back.", 28, { tone: "warn", keys: enter(28.5) }),
  ],
  say: [
    [0.4, "Each new link now has a unique number. Next, turn it into a short code."],
    [4, "First, shuffle it with a **keyed permutation**: a small cipher that maps every number to a different number in the same range."],
    [13, "Then write the result in **base62**. Seven characters cover every number below 62 to the power of 7."],
    [18, "Why shuffle? Plain counters give codes that differ only in the last letter, so anyone could walk through every link."],
    [24, "And because a permutation is one-to-one, two different IDs can never produce the same code."],
    [28.5, "That is why a hash is the wrong tool here: hashes are many-to-one, and they bring collisions back."],
  ],
};

const safety: Scene = {
  id: "safety",
  title: "A safety net",
  dur: 26,
  actors: [
    code("sql", 120, 90, 1040, 110, "INSERT INTO links (code, long_url) VALUES ($1, $2)\nON CONFLICT (code) DO NOTHING;", {
      keys: [...enter(0.4), at(2, { hl: 1 }), at(12, { hl: -1 })],
    }),
    box("gen", 120, 250, 480, 116, "Generated code", { size: 28, sub: "from the counter: never conflicts", tone: "info", keys: enter(6) }),
    box("alias", 680, 250, 480, 116, "Custom alias", {
      size: 28,
      sub: "chosen by a user: `sho.rt/sale`",
      tone: "a",
      keys: [...enter(12.5), at(13, { glow: true }), at(18, { glow: false })],
    }),
    para("skip", 120, 410, 1040, "Code already taken by an alias? The insert does nothing, and the server takes the next ID.", 26, { keys: enter(14) }),
    para("alert", 120, 500, 1040, "Alert on any conflict from a generated code. The expected number is zero.", 26, { tone: "ok", keys: enter(19.5) }),
  ],
  say: [
    [0.4, "Even so, every insert uses **put if absent**: write the code only if it does not exist yet."],
    [6, "For generated codes it should never fail. If it ever does, a bug turns into a retry instead of overwriting someone else's link."],
    [12.5, "It also protects **custom aliases**. A user may grab a code that the counter produces later; the server simply skips to the next ID."],
    [19.5, "Alert on any conflict from a generated code. The expected number is zero."],
  ],
};

const HOP: [string, number, string, string, Tone][] = [
  ["cdn", 170, "CDN / edge", "", "info"],
  ["api", 450, "Shortener API", "", "a"],
  ["redis", 750, "Redis", "code → url", "d"],
  ["kv", 1030, "KV store", "replicated", "c"],
];
const redirect: Scene = {
  id: "redirect",
  title: "The redirect path",
  dur: 36,
  actors: [
    emo("user", 30, 110, "🙋", 60, { keys: enter(0.3) }),
    ...HOP.flatMap(([id, x, name, sub, tone], k): Actor[] => [
      box(id, x, 96, 220, 100, name, { size: 26, sub: sub || undefined, tone, keys: enter(0.8 + k * 0.7) }),
      arrow(`h-${id}`, k === 0 ? 128 : HOP[k - 1][1] + 226, 146, x - 6, 146, { keys: drawIn(0.6 + k * 0.7, 0.4) }),
    ]),
    txt("l1", 170, 214, 220, "most hits end here", 22, { tone: "ok", keys: enter(7.5) }),
    txt("l2", 750, 214, 220, "nearly all the rest", 22, { tone: "ok", keys: enter(10) }),
    txt("l3", 1030, 214, 220, "rare misses", 22, { tone: "ghost", keys: enter(12) }),
    box("r302", 100, 300, 520, 150, "**302** temporary", {
      size: 32,
      sub: "every click is counted · a bad link can be switched off",
      tone: "ok",
      keys: enter(17),
    }),
    box("r301", 660, 300, 520, 150, "**301** permanent", {
      size: 32,
      sub: "browsers cache it forever · clicks vanish",
      tone: "bad",
      keys: enter(21.5),
    }),
    para("neg", 100, 490, 1080, "Unknown codes are cached for a few seconds too, so guessing bots never reach the database.", 26, {
      keys: enter(28),
    }),
  ],
  say: [
    [0.3, "Now the hot path: redirects. A request goes to the CDN first, then the regional API, then Redis, then the key-value store."],
    [7, "Codes never change, so they cache perfectly. Most redirects end at the edge, and nearly all the rest end in Redis."],
    [17, "Answer with a **302**, a temporary redirect, so every click still reaches you and a bad link can be switched off."],
    [21.5, "A **301** is cached by browsers forever. You lose the clicks, and you can never take the link back for those visitors."],
    [28, "Unknown codes are cached for a few seconds too, so bots guessing codes cannot hammer the database."],
  ],
};

const PIPE: [string, number, string, string, Tone][] = [
  ["rd", 60, "Redirect", "", "a"],
  ["kafka", 370, "Kafka", "click events", "b"],
  ["flink", 680, "Flink", "per code, per minute", "c"],
  ["ch", 990, "ClickHouse", "owner dashboard", "info"],
];
const clicks: Scene = {
  id: "clicks",
  title: "Clicks and abuse",
  dur: 24,
  actors: [
    ...PIPE.flatMap(([id, x, name, sub, tone], k): Actor[] => [
      box(id, x, 110, 230, 100, name, { size: 26, sub: sub || undefined, tone, keys: enter(0.4 + (k ? 2 + k * 2 : 0)) }),
      ...(k
        ? [arrow(`p-${id}`, PIPE[k - 1][1] + 236, 160, x - 6, 160, { text: k === 1 ? "async" : "", keys: drawIn(1.8 + k * 2, 0.5) })]
        : []),
    ]),
    emo("shield", 70, 300, "🛡️", 60, { keys: enter(12) }),
    para("mal", 180, 300, 1000, "New links are checked against malware and phishing lists. Flagged ones are disabled and purged from the cache.", 26, {
      keys: enter(12),
    }),
    emo("gate", 70, 430, "🚦", 60, { keys: enter(18) }),
    para("rate", 180, 440, 1000, "Creates are rate-limited per user, API key and IP address.", 26, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Every redirect also sends a click event to Kafka, after the response has gone out, so it never slows the redirect down."],
    [7, "A stream job counts clicks per code per minute, and a column store serves the owner's dashboard."],
    [12, "New links are checked against malware and phishing lists. A flagged link is disabled and purged from the cache."],
    [18, "And creates are rate-limited per user, per API key and per IP address."],
  ],
};

const RECAP = [
  "Unique **numbers** from counter blocks leased into memory",
  "**Super-ranges** per region, so no write crosses an ocean",
  "Keyed **shuffle + base62** → a 7-character code nobody can guess",
  "**Put-if-absent** as a safety net; crashed blocks are gaps, never duplicates",
  "Redirects: **CDN → Redis → store**, answered with a 302; clicks flow out in the background",
];
const RECAP_AT = [2, 6, 10, 14, 19];
const recap: Scene = {
  id: "recap",
  title: "Recap",
  dur: 30,
  actors: [
    ...RECAP.map((line, k) =>
      para(`r${k}`, 110, 100 + k * 84, 1060, `✓  ${line}`, 28, { keys: enter(RECAP_AT[k]) }),
    ),
  ],
  say: [
    [0.3, "To recap."],
    [2, "Unique numbers come from counter blocks, leased into each server's memory."],
    [6, "Each region gets its own super-range, so no create has to cross an ocean."],
    [10, "A keyed shuffle and base62 turn each number into a seven-character code that nobody can guess."],
    [14, "Put if absent is the safety net, and a crashed block becomes a gap, never a duplicate."],
    [19, "Redirects go CDN, Redis, then the store, answered with a 302, while clicks flow to analytics in the background."],
    [26, "Now walk through the lesson steps, and explain each part out loud as if you were in the interview."],
  ],
};

const spec: ExplainerSpec = {
  slug: "url-shortener",
  title: "URL Shortener",
  subtitle: "Codes that never collide, and a fast redirect path",
  scenes: [intro, whatItDoes, numbers, naive, ranges, crash, regions, encode, safety, redirect, clicks, recap],
};

export default spec;
