import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * An image CDN and avatar service from zero: edge, shield and origin layers, resizing on the fly with a
 * fixed set of sizes, versioned URLs for changed avatars, format negotiation in the cache key, and safety.
 */

const intro = introScene(
  "Image CDN",
  "the right image, from nearby",
  "Edge · shield · resize · versioned URLs",
  "🖼️ 🌍 🛡️ 🔁",
  [
    [0.4, "An image CDN and avatar service, explained from zero in about two minutes."],
    [5, "Every page shows dozens of images, so each one has to arrive fast and small."],
  ],
);

const layers: Scene = {
  id: "layers",
  title: "Edge, shield, origin",
  dur: 30,
  actors: [
    box("e", 40, 200, 220, 100, "Edge PoPs", { size: 24, sub: "200 cities", tone: "ok", keys: enter(0.3) }),
    box("s", 360, 200, 240, 100, "Origin shield", { size: 24, sub: "one regional cache", tone: "info", keys: enter(6) }),
    box("t", 700, 200, 230, 100, "Transformer", { size: 24, sub: "resize · encode", tone: "warn", keys: enter(12) }),
    box("o", 1010, 200, 200, 100, "Originals", { size: 24, tone: "ghost", keys: enter(12.5) }),
    arrow("a1", 260, 250, 360, 250, { text: "miss", keys: drawIn(6.3) }),
    arrow("a2", 600, 250, 700, 250, { text: "miss", keys: drawIn(12.3) }),
    arrow("a3", 930, 250, 1010, 250, { keys: drawIn(12.8) }),
    chip("n", 40, 380, 760, "no shield: 200 edges miss → 200 resizes of one image", "bad", { size: 20, keys: enter(18) }),
    para("p", 40, 470, 1160, "The shield collapses those misses into **one**.", 23, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "Images are served from edge locations close to users."],
    [6, "When an edge misses, it asks an origin shield, a single regional cache, instead of the origin itself."],
    [12, "Only a shield miss reaches the transformer, which resizes and encodes the original."],
    [18, "Without the shield, a new image missed at two hundred edges is resized two hundred times."],
    [24, "With it, that's resized once, and everyone shares the result."],
  ],
};

const sizes: Scene = {
  id: "sizes",
  title: "A fixed set of sizes",
  dur: 26,
  actors: [
    code("u", 60, 70, 760, 70, "/img/abc.jpg?w=317  ?w=318  ?w=319 …", { size: 21, keys: [...enter(0.3), at(7, { strike: true })] }),
    chip("b", 860, 80, 360, "every width is a cache miss", "bad", { size: 20, keys: enter(3) }),
    ...[64, 128, 256, 512, 1024].map((w, k) => chip(`w${k}`, 60 + k * 170, 190, 150, `${w}`, "ok", { size: 22, keys: enter(7 + k * 0.3) })),
    para("p", 60, 290, 1160, "Round requests up to the nearest allowed size. Caches stay hot, and nobody can flood you with odd sizes.", 22, { keys: enter(12) }),
    chip("f", 60, 400, 760, "WebP / AVIF by Accept header → Vary on format", "info", { size: 21, keys: enter(18) }),
  ],
  say: [
    [0.3, "If any width is allowed, every slightly different width is a separate cache miss and a fresh resize."],
    [7, "So allow a short list of sizes."],
    [12, "Round each request up to the nearest one. Caches stay hot, and attackers can't flood the transformer with odd sizes."],
    [18, "Modern formats like WebP and AVIF are chosen per browser, so the format has to be part of the cache key."],
  ],
};

const avatar: Scene = {
  id: "avatar",
  title: "Changing an avatar",
  dur: 26,
  actors: [
    code("o", 60, 70, 700, 70, "/avatar/u42.jpg   cached for 1 year", { size: 21, keys: enter(0.3) }),
    chip("s", 820, 80, 400, "new photo, old picture", "bad", { size: 21, keys: enter(5) }),
    code("v", 60, 200, 700, 70, "/avatar/u42.jpg?v=7   → v=8 on change", { size: 21, keys: enter(11) }),
    chip("ok", 820, 210, 400, "new URL: instant, no purge", "ok", { size: 21, keys: enter(14) }),
    para("p", 60, 330, 1160, "Cache forever, and change the **URL** when the content changes.", 23, { keys: enter(19) }),
  ],
  say: [
    [0.3, "Avatars are cached for a long time, which is great, until someone changes theirs."],
    [5, "Then people keep seeing the old picture for days, and purging every edge is slow."],
    [11, "Instead, put a version in the URL, and bump it whenever the avatar changes."],
    [19, "The new URL has never been cached, so it shows up instantly everywhere. Cache forever, change the URL."],
  ],
};

const safety: Scene = {
  id: "safety",
  title: "Safety and cost",
  dur: 24,
  actors: [
    chip("b", 60, 70, 640, "a 50 KB file that decodes to 20 gigapixels", "bad", { size: 21, keys: enter(0.3) }),
    chip("l", 60, 160, 640, "limit pixels, memory and time per resize", "ok", { size: 21, keys: enter(6) }),
    chip("t", 60, 280, 640, "long tail of old images gets evicted", "warn", { size: 21, keys: enter(11) }),
    chip("c", 60, 370, 640, "store popular derived sizes; resize the rest", "ok", { size: 21, keys: enter(16) }),
  ],
  say: [
    [0.3, "A tiny file can claim to be twenty gigapixels and crash the resizer. That's a decompression bomb."],
    [6, "Check dimensions before decoding, and cap pixels, memory and time for every resize."],
    [11, "Old, rarely viewed images get evicted from caches, so they keep being resized again."],
    [16, "Store the popular derived sizes, and only resize the rare ones on demand."],
  ],
};

const recap = recapScene(
  [
    "**Edge → shield → transformer** → originals",
    "A **fixed list of sizes**",
    "Format in the **cache key**",
    "**Versioned URLs**: cache forever",
    "Cap **pixels, memory, time** per resize",
  ],
  [
    "Serve from the edge, then a shield, then the transformer and originals.",
    "Allow a fixed list of sizes.",
    "Put the format in the cache key.",
    "Use versioned URLs, and cache forever.",
    "And cap pixels, memory and time for every resize.",
  ],
  "Now open the image CDN playground in this lesson, and try changing an avatar.",
);

const spec: ExplainerSpec = {
  slug: "image-cdn",
  title: "Image CDN",
  subtitle: "the right image, from nearby",
  scenes: [intro, layers, sizes, avatar, safety, recap],
};

export default spec;
