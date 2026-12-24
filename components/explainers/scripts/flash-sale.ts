import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A product catalog with a flash sale, from zero: never oversell (atomic decrement), split hot stock rows,
 * a waiting room to admit buyers at a safe rate, expiring holds, staggered cache expiry, and bots.
 */

const intro = introScene(
  "Flash Sale",
  "5,000 units, 2 million buyers",
  "Atomic stock · waiting room · holds · bots",
  "🛒 ⏱️ 🎟️ 🤖",
  [
    [0.4, "A flash sale, explained from zero in about two minutes."],
    [5, "Five thousand units go on sale at noon, and two million people press buy in the same second."],
  ],
);

const oversell: Scene = {
  id: "oversell",
  title: "Never oversell",
  dur: 28,
  actors: [
    code("bad", 60, 70, 700, 110, "stock = SELECT stock …   -- 1\nUPDATE … SET stock = 0  -- two buyers did this", { size: 21, keys: [...enter(0.3), at(9, { strike: true })] }),
    chip("r", 820, 90, 400, "13,200 sold of 5,000", "bad", { size: 22, keys: enter(5) }),
    code("ok", 60, 240, 1000, 90, "UPDATE items SET stock = stock - 1\nWHERE id = :id AND stock > 0     -- 0 rows → sold out", { size: 21, keys: enter(9) }),
    para("p", 60, 400, 1160, "The check and the write must be **one atomic step**: a conditional update, or a Lua script in Redis.", 23, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "The classic bug: read the stock, check it, then write the new value."],
    [5, "Two buyers read one unit at the same moment, and both buy it. Under real load, you sell thousands you don't have."],
    [9, "Do the check and the write in one statement: decrement only if stock is above zero. Zero rows changed means sold out."],
    [17, "In Redis, a small Lua script does the same thing atomically."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "One hot row",
  dur: 24,
  actors: [
    chip("h", 60, 70, 640, "every buyer locks the same row: p99 7 s", "bad", { size: 21, keys: enter(0.3) }),
    ...Array.from({ length: 10 }, (_, k) => box(`b${k}`, 60 + k * 112, 190, 100, 70, "500", { size: 22, tone: "info", keys: enter(6 + k * 0.15) })),
    chip("s", 60, 300, 640, "split stock into 10 buckets of 500", "ok", { size: 21, keys: enter(7) }),
    para("n", 60, 400, 1160, "Each buyer tries a random bucket; empty buckets are skipped.", 22, { tone: "ghost", keys: enter(13) }),
  ],
  say: [
    [0.3, "Even atomic updates queue up when everyone hits one row. Latency climbs to seconds."],
    [6, "So split the stock into buckets, say ten buckets of five hundred."],
    [13, "Each buyer decrements a random bucket, and skips to another if it's empty. Ten times less contention."],
  ],
};

const room: Scene = {
  id: "room",
  title: "The waiting room",
  dur: 28,
  actors: [
    box("u", 40, 180, 220, 100, "2M buyers", { size: 26, tone: "warn", keys: enter(0.3) }),
    box("w", 380, 180, 300, 100, "Waiting room", { size: 26, sub: "queue position, at the edge", tone: "info", keys: enter(5) }),
    box("c", 800, 180, 380, 100, "Checkout", { size: 26, sub: "admit 2,000 per second", tone: "ok", keys: enter(10) }),
    arrow("a1", 260, 230, 380, 230, { keys: drawIn(5.5) }),
    arrow("a2", 680, 230, 800, 230, { text: "tokens", keys: drawIn(10.5) }),
    chip("t", 40, 360, 700, "signed token: no token, no checkout", "ok", { size: 21, keys: enter(16) }),
    chip("s", 40, 440, 700, "static sale page from the CDN, cache never all expires at once", "info", { size: 20, keys: enter(21) }),
  ],
  say: [
    [0.3, "Two million people can't all reach checkout at once, so put a waiting room in front."],
    [5, "It runs at the edge and gives everyone a place in line."],
    [10, "Checkout admits buyers at a rate it can actually handle, say two thousand a second."],
    [16, "Admitted buyers get a signed token. Checkout rejects anyone without one, so nobody skips the line."],
    [21, "The sale page itself is static, served by the CDN, with cache expiry staggered so it never all expires at noon."],
  ],
};

const holds: Scene = {
  id: "holds",
  title: "Holds and bots",
  dur: 26,
  actors: [
    chip("h", 60, 70, 640, "cart holds a unit, buyer leaves: stock stuck", "bad", { size: 21, keys: enter(0.3) }),
    chip("x", 60, 160, 640, "hold expires after 10 minutes, unit goes back", "ok", { size: 21, keys: enter(6) }),
    chip("b", 60, 280, 640, "bots buy everything in 2 seconds", "bad", { size: 21, keys: enter(12) }),
    chip("l", 60, 370, 640, "1 per account · device checks · rate limits", "ok", { size: 21, keys: enter(17) }),
  ],
  say: [
    [0.3, "Adding to the cart reserves a unit. If people walk away, that stock is stuck and the sale looks sold out."],
    [6, "Give every hold an expiry, maybe ten minutes, and return the unit when it lapses."],
    [12, "And bots will try to buy everything in the first two seconds."],
    [17, "Limit one per account, check devices, and rate-limit hard at the edge."],
  ],
};

const recap = recapScene(
  [
    "Check and decrement in **one atomic step**",
    "Split hot stock into **buckets**",
    "A **waiting room** admits a safe rate",
    "**Expiring holds** return stock",
    "Static pages, staggered expiry, **limits for bots**",
  ],
  [
    "Check and decrement stock in one atomic step.",
    "Split hot stock into buckets.",
    "Use a waiting room to admit buyers at a safe rate.",
    "Make holds expire, so stock comes back.",
    "And serve static pages with staggered expiry, and limit bots.",
  ],
  "Now open the flash sale playground in this lesson, and try reading stock, then writing it.",
);

const spec: ExplainerSpec = {
  slug: "flash-sale",
  title: "Flash Sale",
  subtitle: "5,000 units, 2 million buyers",
  scenes: [intro, oversell, hot, room, holds, recap],
};

export default spec;
