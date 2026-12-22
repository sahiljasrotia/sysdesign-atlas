import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Video streaming, explained from zero: resumable uploads straight to storage, transcoding as many
 * small chunk tasks, the bitrate ladder with segments and a manifest, adaptive bitrate in the player,
 * CDN edges with a shield and request collapsing, and the long tail.
 */

const intro = introScene(
  "Video Streaming",
  "upload once, play everywhere",
  "Uploads · transcoding · bitrate ladder · ABR · CDN",
  "🎬 📼 📶 🌍",
  [
    [0.4, "Designing a video platform like YouTube or Netflix, explained from zero in about three minutes."],
    [5, "One upload has to play smoothly on a phone on a train and on a 4K television."],
  ],
);

const upload: Scene = {
  id: "upload",
  title: "Upload straight to storage",
  dur: 30,
  actors: [
    emo("c", 60, 150, "🎥", 60, { keys: enter(0.3) }),
    box("api", 420, 50, 340, 110, "Upload API", { size: 28, sub: "signs an upload URL", tone: "info", keys: enter(2) }),
    arrow("a1", 140, 170, 414, 110, { text: "1 · may I upload?", keys: drawIn(2.2) }),
    box("s3", 860, 200, 340, 120, "Object storage", { size: 28, sub: "raw file, in parts", tone: "ok", keys: enter(6) }),
    arrow("a2", 140, 200, 854, 260, { text: "2 · 8 MB parts, directly", keys: drawIn(6.3) }),
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      chip(`p${k}`, 220 + k * 120, 330, 100, `part ${k + 1}`, k < 3 ? "ok" : "ghost", {
        size: 18,
        keys: [...enter(11 + k * 0.3), ...(k === 3 ? [at(16, { tone: "bad" as Tone, text: "lost" }), at(19, { tone: "ok" as Tone, text: "part 4" })] : []), ...(k === 4 ? [at(20, { tone: "ok" as Tone })] : [])],
      }),
    ),
    para("p", 60, 430, 1160, "Connection drops at part 4? Resume from part 4, not from zero.", 26, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "A creator uploads a two gigabyte video. Never stream those bytes through your own API servers."],
    [2, "Instead, the API signs an upload URL…"],
    [6, "…and the app sends the file straight to object storage, in parts of a few megabytes each."],
    [11, "Each part is stored on its own."],
    [16, "So when the train goes into a tunnel at part four, the upload resumes from part four, not from zero."],
  ],
};

const transcode: Scene = {
  id: "transcode",
  title: "Transcoding in small pieces",
  dur: 36,
  actors: [
    box("raw", 60, 60, 300, 110, "60-min 4K upload", { size: 26, tone: "warn", keys: enter(0.3) }),
    arrow("sp", 366, 115, 484, 115, { text: "split", keys: drawIn(3) }),
    ...[0, 1, 2, 3, 4, 5].map((k): Actor =>
      chip(`c${k}`, 490 + (k % 3) * 250, 60 + Math.floor(k / 3) * 70, 220, `chunk ${k + 1} → worker`, "info", {
        size: 19,
        keys: [...enter(3.3 + k * 0.2), ...(k === 4 ? [at(20, { tone: "bad" as Tone, text: "worker died" }), at(23, { tone: "ok" as Tone, text: "chunk 5 → retried" })] : [])],
      }),
    ),
    para("p1", 60, 250, 1160, "Hundreds of workers encode chunks **in parallel**: minutes instead of hours.", 26, { keys: enter(9) }),
    ...(["240p", "480p", "720p", "1080p", "4K"] as const).map((r, k): Actor =>
      chip(`r${k}`, 60 + k * 230, 350, 200, r, "ok", { size: 22, keys: enter(14 + k * 0.3) }),
    ),
    para("p2", 60, 450, 1160, "A machine dies? Only its chunk runs again.", 26, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "The raw file is huge and plays on nothing. It has to be transcoded."],
    [3, "Encoding a whole hour of 4K on one machine takes hours. So split it into small chunks first."],
    [9, "Hundreds of workers encode the chunks in parallel, and the video is ready in minutes."],
    [14, "Each chunk is encoded into a ladder of qualities, from 240p for a weak phone signal up to 4K."],
    [20, "And when a worker dies, only its chunk is retried. The job is a graph of small tasks, not one long one."],
  ],
};

const abr: Scene = {
  id: "abr",
  title: "Adaptive bitrate",
  dur: 38,
  actors: [
    box("m", 60, 60, 360, 130, "Manifest", { size: 30, sub: "every quality, every segment", tone: "info", keys: enter(0.3) }),
    ...[0, 1, 2, 3, 4, 5, 6].map((k): Actor =>
      chip(`s${k}`, 480 + k * 105, 90, 95, `${k * 4}s`, "ghost", { size: 18, keys: enter(3 + k * 0.15) }),
    ),
    emo("ph", 60, 260, "📱", 56, { keys: enter(8) }),
    chip("q", 160, 270, 360, "1080p · buffer 20 s", "ok", {
      size: 22,
      keys: [...enter(8), at(15, { text: "480p · buffer 6 s", tone: "warn" as Tone }), at(23, { text: "720p · buffer 15 s", tone: "ok" as Tone })],
    }),
    para("w", 580, 270, 640, "Signal drops in a tunnel…", 25, { tone: "warn", keys: [...enter(15), ...exit(22.6)] }),
    para("w2", 580, 270, 640, "…and climbs back slowly.", 25, { tone: "ok", keys: enter(23) }),
    para("p", 60, 400, 1160, "Before each segment, the player picks a quality from its **buffer** and recent speed. A short drop never freezes the picture.", 25, {
      keys: enter(28),
    }),
  ],
  say: [
    [0.3, "Each quality is cut into short segments, a few seconds each, and a manifest lists them all."],
    [3, "The player doesn't download a video. It downloads one segment after another."],
    [8, "Before every segment it chooses a quality. Here, 1080p with twenty seconds already buffered."],
    [15, "In a tunnel the speed drops, so the next segments come at 480p. The picture gets softer, but it never stops."],
    [23, "Out of the tunnel, it climbs back step by step, not all at once."],
    [28, "Players that look at the buffer, not just the last download speed, switch less and stall less."],
  ],
};

const cdn: Scene = {
  id: "cdn",
  title: "CDN, shield and collapsing",
  dur: 38,
  actors: [
    emo("crowd", 50, 90, "👥👥👥", 40, { w: 200, keys: enter(0.3) }),
    para("n", 50, 160, 220, "200K press play", 22, { tone: "warn", keys: enter(0.3) }),
    box("e", 330, 70, 260, 110, "Edge", { size: 30, sub: "near viewers", tone: "info", keys: enter(3) }),
    box("sh", 680, 70, 260, 110, "Shield", { size: 30, sub: "one per region", tone: "info", keys: enter(8) }),
    box("o", 1020, 70, 200, 110, "Origin", { size: 30, tone: "ok", keys: enter(8) }),
    arrow("a1", 260, 125, 324, 125, { keys: drawIn(3.3) }),
    arrow("a2", 596, 125, 674, 125, { keys: drawIn(8.3) }),
    arrow("a3", 946, 125, 1014, 125, { text: "1", keys: drawIn(8.6) }),
    chip("col", 330, 230, 610, "200K requests for segment 1 → one fetch upstream", "ok", { size: 21, keys: enter(15) }),
    para("p1", 50, 330, 1170, "**Request collapsing**: the edge holds identical misses while the first one fetches.", 25, { keys: enter(15) }),
    para("p2", 50, 420, 1170, "Edges ask the shield, not the origin, so the origin sees a handful of requests, not thousands.", 25, {
      tone: "ghost",
      keys: enter(24),
    }),
  ],
  say: [
    [0.3, "A premiere starts, and two hundred thousand people press play in the same minute."],
    [3, "Segments are served from CDN edges near the viewers, never from your servers directly."],
    [8, "Behind the edges sits a shield cache, one per region, and only the shield talks to the origin."],
    [15, "The trick that saves the premiere is request collapsing. Two hundred thousand requests for segment one reach the edge at once. It sends one fetch upstream and makes the rest wait for it."],
    [24, "With a shield in between, the origin sees a handful of requests instead of thousands of cache misses."],
  ],
};

const tail: Scene = {
  id: "tail",
  title: "The long tail",
  dur: 30,
  actors: [
    chip("hot", 60, 80, 520, "Top 10%: most of the views", "ok", { size: 23, keys: enter(0.3) }),
    para("h", 620, 86, 600, "Always warm at the edges.", 24, { tone: "ok", keys: enter(0.5) }),
    chip("cold", 60, 170, 520, "The other 90%: a few views each", "ghost", { size: 23, keys: enter(5) }),
    para("c", 620, 176, 600, "Served from regional caches or the origin. A slower first second is fine.", 24, { tone: "ghost", keys: enter(5.3) }),
    chip("pre", 60, 280, 520, "New season tonight?", "info", { size: 23, keys: enter(13) }),
    para("pp", 620, 286, 600, "**Push** it to the edges overnight, before anyone asks.", 24, { tone: "info", keys: enter(13.3) }),
    para("cost", 60, 400, 1160, "Bandwidth is the biggest bill, so the most-watched videos get the slowest, most efficient encodes.", 25, {
      tone: "warn",
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "Views follow a long tail. A small share of videos gets most of the views, and those stay warm at the edges."],
    [5, "The rest get a few views each. Caching all of them everywhere would be wasteful, so they come from regional caches or the origin."],
    [13, "When you know a hit is coming, like a new season tonight, push it to the edges overnight before anyone asks."],
    [20, "And because bandwidth is the biggest bill, the most watched videos are worth re-encoding with slower, more efficient codecs."],
  ],
};

const recap = recapScene(
  [
    "Upload in **parts**, straight to storage, resumable",
    "Transcode **chunks in parallel** into a quality ladder",
    "Short **segments + manifest**; the player adapts",
    "Edges, a **shield**, and **request collapsing**",
    "Warm the **hits**, pre-position what's coming",
  ],
  [
    "Upload in parts, straight to storage, so it can resume.",
    "Transcode small chunks in parallel into a ladder of qualities.",
    "Short segments and a manifest let the player adapt as it goes.",
    "Edges, a shield, and request collapsing protect the origin.",
    "Keep the hits warm, and push what's coming before it's asked for.",
  ],
  "Now open the streaming playground in this lesson, and run the premiere with two hundred thousand viewers.",
);

const spec: ExplainerSpec = {
  slug: "video-streaming",
  title: "Video Streaming",
  subtitle: "Upload once, play everywhere",
  scenes: [intro, upload, transcode, abr, cdn, tail, recap],
};

export default spec;
