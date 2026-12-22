import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Live sports streaming at peak, explained from zero: the numbers, a redundant live pipeline,
 * multi-CDN with shields and request collapsing, protecting the join path (pre-scaling, cached
 * entitlements, retry with jitter, feature shedding), and degrading gracefully by capping bitrate.
 */

const intro = introScene(
  "Live Sports Streaming",
  "the last over, 25 million viewers",
  "Live pipeline · multi-CDN · join path · degrading gracefully",
  "🏏 📺 📈 🛡️",
  [
    [0.4, "Streaming a cricket final live to tens of millions, explained from zero in about three minutes."],
    [5, "The video is the easy part. The spikes are what break things."],
  ],
);

const numbers: Scene = {
  id: "numbers",
  title: "The numbers",
  dur: 30,
  actors: [
    box("v", 60, 80, 340, 130, "25M viewers", { size: 36, sub: "at the same moment", tone: "info", keys: enter(0.3) }),
    box("b", 470, 80, 340, 130, "× 2 Mbps", { size: 36, sub: "mostly phones", tone: "info", keys: enter(3) }),
    box("t", 880, 80, 340, 130, "50 Tbps", { size: 40, sub: "beyond any one CDN", tone: "warn", keys: enter(6) }),
    chip("s", 60, 270, 1160, "A wicket in the last over: +5 million viewers in under a minute", "bad", { size: 24, keys: enter(12) }),
    para("p", 60, 370, 1160, "Plan for the **jump**, not just the peak.", 28, { keys: enter(19) }),
  ],
  say: [
    [0.3, "Twenty-five million people watching at once…"],
    [3, "…at about two megabits each, mostly on phones…"],
    [6, "…is fifty terabits a second. No single CDN or data centre can serve that."],
    [12, "And the audience doesn't grow smoothly. A wicket in the last over brings five million more people in under a minute."],
    [19, "So you plan for the jump, not just the peak."],
  ],
};

const pipeline: Scene = {
  id: "pipeline",
  title: "A redundant live pipeline",
  dur: 30,
  actors: [
    emo("cam", 50, 110, "🎥", 50, { keys: enter(0.3) }),
    ...(["Ingest A", "Ingest B"] as const).map((s, k): Actor =>
      box(`i${k}`, 200, 60 + k * 120, 240, 90, s, { size: 26, tone: k === 0 ? "ok" : "ghost", keys: [...enter(1 + k * 0.4), ...(k === 0 ? [at(9, { tone: "bad" as Tone, sub: "feed lost" })] : [at(9.5, { tone: "ok" as Tone, sub: "takes over" })])] }),
    ),
    arrow("a1", 130, 125, 194, 105, { keys: drawIn(1) }),
    arrow("a2", 130, 145, 194, 225, { keys: drawIn(1.4) }),
    box("tx", 540, 110, 300, 110, "Transcode + package", { size: 24, sub: "2–4 s segments, every quality", tone: "info", keys: enter(4) }),
    arrow("a3", 446, 165, 534, 165, { keys: drawIn(4.3) }),
    box("o", 940, 110, 280, 110, "Origin", { size: 28, tone: "ok", keys: enter(6) }),
    arrow("a4", 846, 165, 934, 165, { keys: drawIn(6.3) }),
    para("p", 50, 310, 1170, "Two of everything, aligned by **timestamp**, so a switch doesn't skip or stall.", 25, { keys: enter(13) }),
    para("p2", 50, 400, 1170, "Commentary languages are extra **audio tracks**, not extra videos.", 24, { tone: "ghost", keys: enter(20) }),
  ],
  say: [
    [0.3, "The feed from the stadium goes to two ingest points, not one."],
    [4, "It's transcoded into every quality and cut into segments of a few seconds…"],
    [6, "…and published at the origin."],
    [9, "If one ingest loses the feed, the other takes over."],
    [13, "Both paths are aligned by timestamp, so switching between them doesn't skip or freeze the picture."],
    [20, "And each commentary language is an extra audio track, not a whole extra video."],
  ],
};

const delivery: Scene = {
  id: "delivery",
  title: "Many CDNs, one shield",
  dur: 34,
  actors: [
    ...(["CDN 1", "CDN 2", "CDN 3"] as const).map((c, k): Actor =>
      box(`c${k}`, 60, 50 + k * 110, 260, 90, c, { size: 28, tone: (k === 0 ? "warn" : "info") as Tone, keys: [...enter(0.5 + k * 0.3), ...(k === 0 ? [at(12, { sub: "90% full → spill" })] : [])] }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`s${k}`, 326, 95 + k * 110, 524, 205, { keys: drawIn(5 + k * 0.2) })),
    box("sh", 530, 150, 300, 110, "Origin shield", { size: 26, sub: "one fetch per segment", tone: "ok", keys: enter(5) }),
    arrow("so", 836, 205, 934, 205, { text: "1", keys: drawIn(6) }),
    box("o", 940, 150, 280, 110, "Origin", { size: 28, tone: "ok", keys: enter(6) }),
    para("p", 60, 400, 1160, "A new segment appears; every edge misses at once. The shield **collapses** them into one fetch.", 25, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Spread viewers over several CDNs, steering each one by live capacity and playback quality."],
    [5, "All the CDNs fetch from an origin shield, never from the origin itself."],
    [12, "When one CDN gets close to full, new viewers spill over to the others."],
    [18, "Live has one dangerous moment: a new segment appears, and every edge misses it at once. The shield collapses those requests into a single fetch."],
  ],
};

const join: Scene = {
  id: "join",
  title: "Protect the join path",
  dur: 40,
  actors: [
    para("h", 60, 60, 1160, "Video scales through CDNs. But **every new viewer** hits your APIs:", 26, { keys: enter(0.3) }),
    ...(["login", "subscription check", "DRM licence", "ads"] as const).map((s, k): Actor =>
      chip(`j${k}`, 60 + k * 290, 130, 260, s, "warn", { size: 22, keys: enter(2 + k * 0.4) }),
    ),
    chip("f1", 60, 230, 560, "Pre-scale hours before the match", "ok", { size: 22, keys: enter(9) }),
    chip("f2", 660, 230, 560, "Signed tokens checked at the edge", "ok", { size: 22, keys: enter(15) }),
    chip("f3", 60, 310, 560, "Retry with backoff + jitter", "ok", { size: 22, keys: enter(21) }),
    chip("f4", 660, 310, 560, "Turn off chat and reactions first", "ok", { size: 22, keys: enter(28) }),
    para("p", 60, 420, 1160, "Autoscaling takes minutes. A wicket takes **seconds**.", 26, { tone: "warn", keys: enter(12) }),
  ],
  say: [
    [0.3, "Here is what really breaks. Video bytes scale through the CDNs, but every viewer who joins hits your own APIs…"],
    [2, "…login, the subscription check, a DRM licence, and ads."],
    [9, "So scale these up hours before the match, from forecasts."],
    [12, "Autoscaling reacts in minutes. A wicket brings millions in seconds."],
    [15, "Make each join cheap: signed tokens that the edge can check without calling you."],
    [21, "Clients retry with backoff and jitter, so failed joins don't come back multiplied."],
    [28, "And under pressure, switch off the extras, like chat and reactions, before the video suffers."],
  ],
};

const degrade: Scene = {
  id: "degrade",
  title: "Degrade gracefully",
  dur: 30,
  actors: [
    chip("cap", 60, 80, 560, "CDNs near capacity", "warn", { size: 23, keys: enter(0.3) }),
    chip("cap2", 660, 80, 560, "cap the ladder at 720p", "ok", { size: 23, keys: enter(3) }),
    para("p1", 60, 180, 1160, "Rewrite the manifest so nobody gets 4K. Softer video for everyone beats buffering for some.", 25, { keys: enter(6) }),
    chip("rain", 60, 290, 560, "Rain delay, everyone leaves", "info", { size: 23, keys: enter(14) }),
    chip("rain2", 660, 290, 560, "\"resuming soon\" slate + jittered rejoin", "ok", { size: 21, keys: enter(17) }),
    para("p2", 60, 390, 1160, "When play resumes, 20M reconnect at once. Spread them out.", 25, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "When the CDNs get close to their limit, don't wait for them to fall over."],
    [3, "Cap the quality ladder at 720p."],
    [6, "Rewriting the manifest means nobody gets 4K for a while. Slightly softer video for everyone beats buffering for some."],
    [14, "Rain delays are their own spike. Everyone leaves…"],
    [17, "…so show a resuming soon slate from the CDN…"],
    [21, "…because when play restarts, twenty million people reconnect at once. Spread them out with jitter."],
  ],
};

const recap = recapScene(
  [
    "Plan for the **jump**, not just the peak",
    "**Two** of everything in the live pipeline",
    "**Multi-CDN**, a shield, request collapsing",
    "**Pre-scale** the join path; cheap, cached checks",
    "**Cap bitrate** and shed extras before video",
  ],
  [
    "Plan for the jump, not just the peak.",
    "Two of everything in the live pipeline.",
    "Several CDNs, one shield, and request collapsing.",
    "Pre-scale the join path, and make its checks cheap and cached.",
    "Cap the bitrate and shed the extras before the video suffers.",
  ],
  "Now try the practice questions for this lesson, and plan the last over of the final.",
);

const spec: ExplainerSpec = {
  slug: "live-sports-streaming",
  title: "Live Sports Streaming",
  subtitle: "The last over, 25 million viewers",
  scenes: [intro, numbers, pipeline, delivery, join, degrade, recap],
};

export default spec;
