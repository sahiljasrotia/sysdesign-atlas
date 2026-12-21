import { at, enter, exit, move, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, reenter, txt, type Scene } from "../kit";

/*
 * Rate limiting, explained from zero: why limit, fixed windows and their edge burst, sliding log and
 * sliding window counter, token bucket (capacity 10, refill 2/s), leaky bucket, many gateways and a
 * shared Redis counter, the read-then-write race and Lua, scale, layers of limits, telling clients
 * (429 + Retry-After, backoff with jitter) and LLM token limits.
 */

const intro = introScene(
  "Rate Limiting",
  "a fair share for every client",
  "Windows · token buckets · Redis · 429 and Retry-After",
  "🚦 🪣 ⏱️ 🛡️",
  [
    [0.4, "Rate limiting, explained from zero in about six minutes."],
    [5, "One client sending too much can slow things down for everyone else. A rate limiter decides who gets through."],
  ],
);

const why: Scene = {
  id: "why",
  title: "Why limit?",
  dur: 26,
  actors: [
    emo("u1", 50, 96, "🙋", 56, { keys: enter(0.3) }),
    emo("u2", 50, 196, "🙋", 56, { keys: enter(0.5) }),
    emo("bot", 50, 296, "🤖", 56, { keys: enter(1.5) }),
    arrow("a1", 150, 130, 424, 210, { keys: drawIn(0.8) }),
    arrow("a2", 150, 230, 424, 240, { keys: drawIn(1) }),
    arrow("a3", 150, 330, 424, 270, { tone: "bad", text: "5,000 / min", keys: drawIn(2) }),
    box("lim", 430, 180, 320, 120, "Rate limiter", {
      tone: "a",
      sub: " ",
      keys: [...enter(0.5), at(7, { glow: true, sub: "100 requests / min per key" }), at(12, { glow: false })],
    }),
    arrow("pass", 756, 240, 894, 240, { tone: "ok", text: "allowed", keys: drawIn(8.5) }),
    box("api", 900, 180, 300, 120, "API servers", { tone: "c", keys: enter(0.7) }),
    chip("r429", 420, 330, 340, "429 Too Many Requests", "bad", { keys: [...enter(13), at(13.4, { glow: true }), at(18, { glow: false })] }),
    chip("w1", 50, 470, 360, "protect the servers", "ok", { keys: enter(19) }),
    chip("w2", 460, 470, 360, "fair to every customer", "ok", { keys: enter(20) }),
    chip("w3", 870, 470, 360, "cap the bill", "ok", { keys: enter(21) }),
  ],
  say: [
    [0.3, "Picture an API with many clients. Most behave, but one script sends five thousand requests a minute."],
    [7, "A **rate limiter** sits in front and counts. Each API key gets, say, a hundred requests a minute."],
    [13, "Requests over the limit are rejected straight away with status **429**, Too Many Requests, before they cost anything."],
    [19, "That protects the servers, keeps one customer from hurting the rest, and caps your bill."],
  ],
};

const fixed: Scene = {
  id: "fixed",
  title: "Fixed window",
  dur: 30,
  actors: [
    code("cmd", 140, 76, 1000, 64, "INCR rate:key42:12:01      if count > 100 → reject", { size: 24, keys: enter(0.4) }),
    panel("w1", 90, 180, 530, 190, "window 12:00 – 12:01", { tone: "a", keys: enter(1.5) }),
    panel("w2", 660, 180, 530, 190, "window 12:01 – 12:02", { tone: "c", keys: enter(1.8) }),
    chip("c1", 130, 300, 220, "count 0", "none", { keys: [...enter(2), at(9.4, { text: "count 100" })] }),
    chip("c2", 950, 300, 210, "count 0", "none", { keys: [...enter(2.2), at(12, { text: "count 100" })] }),
    chip("b1", 420, 236, 180, "100 requests", "warn", { size: 22, keys: [...enter(9), at(18, { tone: "bad" })] }),
    chip("b2", 680, 236, 180, "100 requests", "warn", { size: 22, keys: [...enter(11.6), at(18, { tone: "bad" })] }),
    txt("edge", 440, 146, 400, "12:00:59 → 12:01:00", 22, { tone: "ghost", keys: enter(12) }),
    txt("two", 240, 400, 800, "**200** requests in 2 seconds", 34, { tone: "bad", keys: enter(18) }),
    para("sum", 100, 480, 1080, "Cheap: one counter per key per minute. But at the edges it lets through up to **2×** the limit.", 26, {
      keys: enter(22),
    }),
  ],
  say: [
    [0.3, "The simplest limiter is a **fixed window**: one counter per key per minute. Add one on every request, and reject once it passes a hundred."],
    [9, "Now a client sends a hundred requests in the last second of one minute…"],
    [11.5, "…and another hundred in the first second of the next. Each window sees exactly a hundred, so nothing is rejected."],
    [18, "That is two hundred requests in two seconds. Fixed windows are cheap, but at the edges they let through twice the limit."],
  ],
};

const sliding: Scene = {
  id: "sliding",
  title: "Sliding windows",
  dur: 34,
  actors: [
    panel("pl", 50, 80, 570, 420, "Sliding log", { tone: "info", keys: enter(0.3) }),
    code("log", 90, 140, 230, 180, "12:01:05\n12:01:17\n12:01:40\n12:01:52", { size: 24, keys: enter(1) }),
    para("lp", 350, 160, 250, "Every timestamp from the last 60 s", 24, { keys: enter(2) }),
    para("lc", 90, 370, 510, "Exact, but memory grows with traffic: one entry per request.", 24, { tone: "warn", keys: enter(9) }),

    panel("pr", 660, 80, 570, 420, "Sliding window counter", { tone: "ok", keys: enter(14) }),
    chip("prev", 690, 140, 250, "last minute: 80", "b", { size: 22, keys: enter(14.5) }),
    chip("cur", 960, 140, 240, "this minute: 30", "c", { size: 22, keys: enter(15) }),
    para("pos", 690, 220, 510, "15 s in → 75% of last minute still overlaps", 22, { tone: "ghost", keys: enter(20) }),
    code("calc", 690, 290, 510, 64, "80 × 0.75 + 30 = 90", { size: 28, keys: enter(21) }),
    para("rc", 690, 390, 510, "Two counters per key. No edge bursts.", 24, { tone: "ok", keys: enter(28) }),
    txt("good", 100, 530, 1080, "A good default: the **sliding window counter**", 30, { tone: "ok", keys: enter(28.5) }),
  ],
  say: [
    [0.3, "To fix the edges, slide the window. The exact way is a **sliding log**: store the time of every request, and count the ones from the last sixty seconds."],
    [9, "It is precise, but memory grows with traffic: one entry for every request."],
    [14, "The cheaper way is a **sliding window counter**. Keep this minute's count and last minute's count."],
    [20, "Fifteen seconds into the minute, three quarters of last minute still overlaps. So the estimate is eighty times 0.75, plus thirty: ninety."],
    [28, "Two numbers per key, and no edge bursts. It is a good default."],
  ],
};

const TOKENS = Array.from({ length: 10 }, (_, i) => i);
const bucket: Scene = {
  id: "bucket",
  title: "Token bucket",
  dur: 40,
  actors: [
    panel("bk", 430, 90, 420, 250, "Bucket · capacity 10", { tone: "b", keys: enter(0.3) }),
    ...TOKENS.map(
      (i): Actor =>
        emo(`tk${i}`, 450 + (i % 5) * 78, i < 5 ? 150 : 240, "🪙", 42, {
          keys: [...enter(0.6 + i * 0.08), ...exit(8.6 + i * 0.07), ...(i < 2 ? reenter(18.5 + i * 0.3) : [])],
        }),
    ),
    txt("rate", 430, 356, 420, "refills **2 tokens per second**", 26, { keys: enter(4.5) }),
    emo("cli", 60, 170, "🙋", 60, { keys: enter(7.6) }),
    arrow("req", 170, 210, 424, 210, { text: "10 at once", keys: drawIn(8) }),
    chip("ok10", 890, 120, 340, "10 allowed · bucket empty", "ok", { size: 22, keys: enter(9.5) }),
    chip("r11", 890, 200, 340, "request 11 → 429", "bad", { size: 22, keys: enter(13) }),
    chip("t1", 890, 280, 340, "1 s later: 2 more allowed", "ok", { size: 22, keys: enter(18.5) }),
    para("avg", 100, 430, 1080, "Bursts up to **10**, but never more than **2 per second** on average.", 28, { keys: enter(25) }),
    para("state", 100, 500, 1080, "State per key: tokens left + time of the last refill.", 26, { tone: "ghost", keys: enter(31) }),
  ],
  say: [
    [0.3, "The most popular algorithm is the **token bucket**. Each key has a bucket that holds up to ten tokens."],
    [4.5, "It refills at a steady two tokens per second, and every request takes one token."],
    [8, "A client fires ten requests at once. The bucket was full, so all ten go through, and now it is empty."],
    [13, "The eleventh request, a moment later, finds no token. It gets a 429."],
    [18, "One second later, two tokens have dripped back in, so two more requests can pass."],
    [25, "So short bursts up to ten are fine, but the average can never go above two a second."],
    [31, "And the state is tiny: the tokens left, and the time of the last refill. You top the bucket up lazily, when the next request arrives."],
  ],
};

const QX = [430, 530, 630, 730];
const leaky: Scene = {
  id: "leaky",
  title: "Leaky bucket",
  dur: 26,
  actors: [
    emo("cli", 50, 150, "🙋", 60, { keys: enter(0.3) }),
    arrow("in", 160, 190, 394, 190, { text: "bursty", keys: drawIn(0.6) }),
    panel("q", 400, 110, 430, 170, "Queue", { tone: "warn", keys: enter(0.5) }),
    ...QX.map(
      (x, k): Actor =>
        chip(`q${k}`, x + 10, 170, 80, "req", "a", {
          size: 20,
          keys: [...enter(1.2 + k * 0.2), ...move(6 + k * 2.2, 1060, 170, 0.9), ...exit(6.7 + k * 2.2)],
        }),
    ),
    ...QX.map(
      (x, k): Actor =>
        chip(`w${k}`, x + 10, 170, 80, "req", "c", {
          size: 20,
          keys: [...enter(13 + k * 0.2), ...move(15 + k * 2.2, 1060, 170, 0.9), ...exit(15.7 + k * 2.2)],
        }),
    ),
    arrow("out", 836, 190, 1004, 190, { tone: "ok", text: "steady", keys: drawIn(3) }),
    box("wk", 1010, 140, 220, 100, "Servers", { tone: "c", keys: enter(3.2) }),
    para("tb", 100, 340, 1080, "**Token bucket**: lets a burst through, rejects the excess.", 26, { keys: enter(14) }),
    para("lb", 100, 410, 1080, "**Leaky bucket**: queues the burst and drains it at a constant rate. Smooth, but requests wait.", 26, {
      keys: enter(16),
    }),
    para("full", 100, 500, 1080, "Queue full → reject.", 26, { tone: "bad", keys: enter(21) }),
  ],
  say: [
    [0.3, "The **leaky bucket** is its cousin. Requests pour into a queue, and leak out to the servers at a constant rate."],
    [8, "However bursty the input, the output is perfectly smooth."],
    [14, "So the token bucket lets a burst through and rejects the excess, while the leaky bucket smooths the burst out, at the cost of waiting."],
    [21, "When the queue is full, new requests are rejected."],
  ],
};

const GY = [90, 240, 390];
const shared: Scene = {
  id: "shared",
  title: "Many gateways",
  dur: 32,
  actors: [
    emo("cli", 50, 250, "🙋", 60, { keys: enter(0.3) }),
    ...GY.flatMap((y, k): Actor[] => [
      arrow(`c${k}`, 160, 290, 374, y + 50, { keys: drawIn(6 + k * 0.4) }),
      box(`g${k}`, 380, y, 320, 100, `Gateway ${k + 1}`, {
        size: 28,
        sub: "local count",
        keys: [...enter(0.6 + k * 0.3), at(8 + k * 0.4, { sub: "100 / 100 ✓" }), at(15, { sub: "asks Redis" })],
      }),
      arrow(`r${k}`, 706, y + 50, 884, 290, { tone: "d", keys: drawIn(15.5 + k * 0.3) }),
    ]),
    txt("bad", 760, 230, 460, "**300** allowed\nwith a limit of 100", 30, { tone: "bad", keys: [...enter(10), ...exit(14.6)] }),
    box("redis", 890, 240, 300, 110, "Redis", { tone: "d", sub: "one counter per key", keys: enter(15) }),
    para("ms", 100, 520, 1080, "About a millisecond per check. Fine for most APIs.", 26, { tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "Real systems run many gateway servers behind a load balancer. What if each one keeps its own counter?"],
    [6, "The client's requests are spread across three servers. Each sees only a third of them and allows a hundred, so three hundred get through."],
    [15, "The fix is one shared counter per key, in a fast store like **Redis**. Every gateway checks and updates the same number."],
    [23, "That adds about a millisecond per request, which is fine for most APIs."],
  ],
};

const race: Scene = {
  id: "race",
  title: "The race",
  dur: 30,
  actors: [
    box("g1", 80, 90, 300, 90, "Gateway 1", { size: 28, keys: enter(0.3) }),
    box("g2", 80, 230, 300, 90, "Gateway 2", { size: 28, keys: enter(0.5) }),
    box("redis", 860, 150, 320, 110, "Redis", {
      tone: "d",
      sub: "count = 99",
      keys: [...enter(0.4), at(7, { sub: "count = 100", badge: "lost +1", tone: "bad" }), at(14, { badge: "", tone: "d", sub: "Lua: one step" })],
    }),
    arrow("r1", 386, 120, 854, 180, { text: "read → 99", keys: drawIn(2) }),
    arrow("r2", 386, 290, 854, 230, { text: "read → 99", keys: drawIn(2.6) }),
    txt("both", 400, 330, 440, "both write 100 · both allowed", 24, { tone: "bad", keys: [...enter(7), ...exit(13.6)] }),
    code(
      "lua",
      80,
      370,
      1100,
      180,
      "-- runs inside Redis as one step\nlocal tokens = refill(state, now)\nif tokens >= cost then tokens = tokens - cost end\nsave(key, tokens, now)",
      { size: 24, keys: [...enter(14), at(22, { hl: 1 }), at(24, { hl: 2 }), at(26, { hl: 3 })] },
    ),
  ],
  say: [
    [0.3, "There is a trap. If a gateway reads the counter and then writes it back, two requests can read the same value at the same moment."],
    [6, "Both see ninety-nine, both write a hundred, and both are allowed. Under load, many requests slip through this gap."],
    [14, "The fix is to make the check and the update one atomic step. Redis runs a small **Lua script** as a single operation, with nothing in between."],
    [22, "The script refills the bucket for the time that has passed, takes a token if there is one, and saves the new state."],
  ],
};

const scale: Scene = {
  id: "scale",
  title: "At scale",
  dur: 32,
  actors: [
    box("load", 80, 90, 340, 130, "500K / s", { size: 44, sub: "checks to make", tone: "a", keys: enter(0.3) }),
    arrow("to", 426, 155, 514, 155, { keys: drawIn(5) }),
    box("cl", 520, 90, 340, 130, "Redis cluster", { size: 32, sub: "sharded by key", tone: "d", keys: enter(5.3) }),
    para("p1", 80, 260, 1120, "One key always lives on one shard, so its count stays exact.", 26, { keys: enter(7) }),
    box("loc", 900, 90, 300, 130, "Local bucket", { size: 30, sub: "sync every ~200 ms", tone: "c", keys: enter(13) }),
    para("p2", 80, 320, 1120, "Hottest keys: a small bucket inside each gateway, synced with Redis. Slightly approximate, much faster.", 26, {
      keys: enter(13.5),
    }),
    chip("open", 80, 450, 540, "Redis down → fail open: allow", "ok", { size: 24, keys: enter(23) }),
    chip("closed", 660, 450, 540, "fail closed: reject everyone", "bad", { size: 24, keys: enter(24) }),
  ],
  say: [
    [0.3, "At large scale, say five hundred thousand checks a second, one Redis server is not enough."],
    [5, "Shard the counters by key across a Redis cluster. All the traffic for one key lands on one shard, so its count stays exact."],
    [13, "For the very hottest keys, each gateway can keep a small local bucket and sync with Redis every few hundred milliseconds. The limit becomes approximate, but checks stay in memory."],
    [23, "And decide what happens when Redis is down. Most APIs **fail open** and let traffic through, rather than reject every customer."],
  ],
};

const LAYER: [string, number, string, string, "info" | "a" | "c"][] = [
  ["edge", 70, "Edge / WAF", "per IP · loose", "info"],
  ["gw", 470, "API gateway", "per API key · plan", "a"],
  ["svc", 870, "Services", "per tenant · endpoint", "c"],
];
const layers: Scene = {
  id: "layers",
  title: "Layers of limits",
  dur: 30,
  actors: [
    ...LAYER.flatMap(([id, x, name, sub, tone], k): Actor[] => [
      box(id, x, 90, 340, 120, name, { size: 28, sub, tone, keys: enter(0.4 + k * 3.5) }),
      ...(k ? [arrow(`l${k}`, LAYER[k - 1][1] + 346, 150, x - 6, 150, { keys: drawIn(0.2 + k * 3.5, 0.4) })] : []),
    ]),
    emo("office", 70, 270, "🏢", 60, { keys: enter(14) }),
    para("nat", 190, 270, 1000, "An office or a mobile network can put thousands of people behind **one IP address**.", 26, { keys: enter(14) }),
    para("nat2", 190, 350, 1000, "Keep IP limits loose. Put the real limits on API keys and user ids.", 26, { tone: "ok", keys: enter(19) }),
    emo("cal", 70, 440, "📅", 60, { keys: enter(24) }),
    para("quota", 190, 450, 1000, "Longer **quotas** on top: 1M calls a month on the free plan.", 26, { keys: enter(24) }),
  ],
  say: [
    [0.3, "In practice there are several layers of limits. The edge limits each IP address loosely, mainly to stop floods and bots."],
    [7, "The API gateway applies the real limits per API key, based on the customer's plan, and services can add limits per tenant or per endpoint."],
    [14, "Be careful with IP limits. An office or a mobile network can put thousands of people behind one address, and they would all share one bucket."],
    [24, "On top of the per-second limits sit longer **quotas**, like a million calls a month on a free plan."],
  ],
};

const clients: Scene = {
  id: "clients",
  title: "Telling clients",
  dur: 30,
  actors: [
    code(
      "resp",
      80,
      80,
      640,
      220,
      "HTTP/1.1 429 Too Many Requests\nRetry-After: 2\nX-RateLimit-Limit: 100\nX-RateLimit-Remaining: 0\nX-RateLimit-Reset: 1767225600",
      { size: 22, keys: [...enter(0.4), at(0.8, { hl: 0 }), at(3, { hl: 1 }), at(6, { hl: 2 }), at(8, { hl: 3 }), at(10, { hl: 4 }), at(13, { hl: -1 })] },
    ),
    para("why", 760, 110, 440, "Tell the client **when** to come back, and how much budget is left.", 26, { keys: enter(6) }),
    para("p1", 80, 340, 1120, "Retry with **exponential backoff**: wait 1 s, then 2 s, 4 s, 8 s.", 26, { keys: enter(14) }),
    para("p2", 80, 410, 1120, "Add **jitter**, a random extra delay, so clients don't all retry at the same instant.", 26, { keys: enter(20) }),
    para("p3", 80, 490, 1120, "Good SDKs read Retry-After and slow down on their own.", 26, { tone: "ok", keys: enter(25.5) }),
  ],
  say: [
    [0.3, "A good limiter also tells clients what happened. Along with the 429, it sends a **Retry-After** header: wait two seconds."],
    [6, "Rate limit headers show the limit, how much is left, and when it resets, so well-behaved clients can pace themselves."],
    [14, "Clients should retry with **exponential backoff**: wait one second, then two, then four, then eight."],
    [20, "And add **jitter**, a random extra delay, so thousands of clients that failed together don't all retry in the same instant."],
  ],
};

const LLM: [string, number, string, string, "a" | "b" | "c"][] = [
  ["rpm", 70, "Requests / min", "how often", "a"],
  ["tpm", 470, "Tokens / min", "how much work", "b"],
  ["conc", 870, "Concurrency", "requests in flight", "c"],
];
const llm: Scene = {
  id: "llm",
  title: "LLM token limits",
  dur: 30,
  actors: [
    ...LLM.map(([id, x, name, sub, tone], k) => box(id, x, 90, 340, 120, name, { size: 28, sub, tone, keys: enter(6 + k * 1.2) })),
    chip("res", 70, 290, 520, "reserve: prompt + max output = 4,500", "warn", { size: 22, keys: enter(13) }),
    arrow("go", 596, 316, 684, 316, { keys: drawIn(20) }),
    chip("act", 690, 290, 520, "finished: 1,800 used → refund 2,700", "ok", { size: 22, keys: enter(20.4) }),
    para("honest", 70, 420, 1140, "The bucket stays honest without guessing the answer's length.", 26, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "LLM APIs add a twist. One request can cost ten tokens or a hundred thousand, so counting requests is not enough."],
    [6, "They limit **requests per minute**, **tokens per minute**, and how many requests can run at once."],
    [13, "But the length of the answer is unknown when the request arrives. So reserve the prompt tokens plus the maximum output up front…"],
    [20, "…then, when the answer finishes, refund what wasn't used. The bucket stays honest without guessing."],
  ],
};

const recap = recapScene(
  [
    "**Fixed windows** leak 2× at the edges; a **sliding window counter** fixes it",
    "**Token bucket**: bursts up to capacity, a steady average rate",
    "One shared counter per key in **Redis**, updated atomically with **Lua**",
    "Loose **per-IP** limits at the edge, real limits **per API key**",
    "Answer **429** with **Retry-After**; clients back off with **jitter**",
  ],
  [
    "Fixed windows are cheap but leak twice the limit at the edges. A sliding window counter fixes that with two numbers.",
    "The token bucket allows bursts up to its capacity, and holds a steady average rate.",
    "Across many servers, keep one counter per key in Redis, and update it atomically with a Lua script.",
    "Keep per-IP limits loose at the edge, and put the real limits on API keys.",
    "Answer with a 429 and Retry-After, and have clients back off with jitter.",
  ],
  "Now try the token bucket demo in this lesson, and send a burst yourself.",
);

const spec: ExplainerSpec = {
  slug: "rate-limiting",
  title: "Rate Limiting",
  subtitle: "Windows, token buckets and a shared counter",
  scenes: [intro, why, fixed, sliding, bucket, leaky, shared, race, scale, layers, clients, llm, recap],
};

export default spec;
