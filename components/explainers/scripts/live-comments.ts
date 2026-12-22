import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Live comments, explained from zero: why polling melts the database, server-sent events, store then
 * publish once per video, routing a video's viewers to few realtime servers, sampling for giant
 * streams, reconnecting without gaps or storms, and spam.
 */

const intro = introScene(
  "Live Comments",
  "a million viewers, one second",
  "SSE · store then publish · routing · sampling · reconnects",
  "💬 📺 ⚡ 👥",
  [
    [0.4, "Designing live comments for a live video, explained from zero in about three minutes."],
    [5, "A comment should reach a million viewers within a second."],
  ],
);

const polling: Scene = {
  id: "polling",
  title: "Polling melts the database",
  dur: 30,
  actors: [
    emo("v", 60, 100, "👥👥👥", 40, { w: 200, keys: enter(0.3) }),
    para("n", 60, 170, 260, "1M viewers", 23, { tone: "warn", keys: enter(0.3) }),
    arrow("a", 270, 130, 694, 130, { text: "any new comments? every 2 s", tone: "bad", keys: drawIn(2) }),
    box("db", 700, 70, 420, 120, "Comments DB", { size: 28, sub: "500K reads / s, mostly empty", tone: "bad", keys: enter(4) }),
    para("p1", 60, 260, 1160, "Instead, keep a connection open and **push**. Comments only flow one way, so **server-sent events** are enough.", 25, {
      keys: enter(11),
    }),
    para("p2", 60, 370, 1160, "Plain HTTP, through proxies, and the browser reconnects on its own.", 24, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "A big match has a million viewers."],
    [2, "If each asks every two seconds, any new comments?…"],
    [4, "…the database answers half a million reads a second, and almost every answer is empty."],
    [11, "Instead, keep a connection open and push comments as they happen. They only flow from server to viewer, so server-sent events are enough."],
    [19, "It's plain HTTP, it passes through proxies, and the browser reconnects by itself."],
  ],
};

const write: Scene = {
  id: "write",
  title: "Store, then publish once",
  dur: 34,
  actors: [
    emo("w", 60, 100, "🙋", 50, { keys: enter(0.3) }),
    box("api", 200, 80, 280, 110, "Comment API", { size: 26, tone: "info", keys: enter(0.5) }),
    arrow("a1", 130, 135, 194, 135, { keys: drawIn(0.6) }),
    box("db", 200, 260, 280, 100, "Comments DB", { size: 26, sub: "1 · store", tone: "ok", keys: enter(3) }),
    arrow("a2", 340, 196, 340, 254, { keys: drawIn(3.3) }),
    box("ps", 600, 80, 300, 110, "Pub/sub", { size: 28, sub: "channel: video 9", tone: "info", keys: enter(7) }),
    arrow("a3", 486, 135, 594, 135, { text: "2 · publish", keys: drawIn(7.3) }),
    ...[0, 1, 2].map((k): Actor => box(`rt${k}`, 1000, 60 + k * 100, 220, 80, `Realtime ${k + 1}`, { size: 22, tone: "ok", keys: enter(11 + k * 0.2) })),
    ...[0, 1, 2].map((k): Actor => arrow(`r${k}`, 906, 135, 994, 100 + k * 100, { keys: drawIn(11 + k * 0.2, 0.3) })),
    para("p", 600, 380, 620, "Published **once** per video, not once per viewer.", 24, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "Someone posts a comment."],
    [3, "It's stored first, so nothing is lost if anything later fails."],
    [7, "Then it's published once, to the channel for that video."],
    [11, "Every realtime server with viewers of that video is subscribed, and each one pushes the comment to its own viewers."],
    [17, "The comment is published once per video, never once per viewer."],
  ],
};

const routing: Scene = {
  id: "routing",
  title: "Route viewers by video",
  dur: 30,
  actors: [
    chip("bad", 60, 80, 560, "Viewers on random servers", "bad", { size: 22, keys: [...enter(0.3), at(9, { strike: true })] }),
    para("b2", 660, 86, 560, "Every server subscribes to every video.", 23, { tone: "bad", keys: enter(2) }),
    chip("good", 60, 170, 560, "Same video → same few servers", "ok", { size: 22, keys: enter(9) }),
    para("g2", 660, 176, 560, "Each comment touches a handful of servers.", 23, { tone: "ok", keys: enter(11) }),
    para("p", 60, 290, 1160, "Route by video id (consistent hashing). A huge stream spreads over more servers; a small one fits on one.", 24, {
      keys: enter(17),
    }),
  ],
  say: [
    [0.3, "Where do viewers connect? If they land on random servers…"],
    [2, "…then every server ends up subscribed to every video, and every comment goes everywhere."],
    [9, "So route viewers by video id."],
    [11, "Viewers of the same video share a few servers, and each comment touches only those."],
    [17, "A huge stream spreads across more servers, and a tiny one fits on a single server."],
  ],
};

const giant: Scene = {
  id: "giant",
  title: "Giant streams: sample and batch",
  dur: 30,
  actors: [
    chip("f", 60, 80, 560, "5,000 comments a second", "warn", { size: 23, keys: enter(0.3) }),
    para("f2", 660, 86, 560, "No human can read that.", 24, { tone: "warn", keys: enter(0.5) }),
    chip("s", 60, 170, 560, "Show ~20 a second: friends, top fans", "ok", { size: 21, keys: enter(5) }),
    chip("b", 60, 250, 560, "Send them in batches every 500 ms", "ok", { size: 21, keys: enter(11) }),
    para("p", 60, 350, 1160, "Fewer, better comments, and far fewer messages on the wire.", 25, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "A final can get five thousand comments a second. Nobody can read that."],
    [5, "So each viewer is shown a sample, maybe twenty a second, preferring friends and top fans."],
    [11, "And they're sent in small batches every half second, not one message per comment."],
    [17, "Viewers get fewer, better comments, and the servers send far fewer messages."],
  ],
};

const reconnect: Scene = {
  id: "reconnect",
  title: "Reconnect without gaps or storms",
  dur: 34,
  actors: [
    box("rt", 60, 80, 320, 110, "Realtime 2", { size: 28, tone: "ok", keys: [...enter(0.3), at(3, { tone: "bad" as Tone, sub: "crashed" })] }),
    para("n", 440, 90, 780, "100K viewers lose their connection at once.", 24, { tone: "bad", keys: enter(3) }),
    chip("j", 440, 160, 780, "reconnect after a random 0–10 s delay", "ok", { size: 21, keys: enter(8) }),
    chip("id", 60, 250, 1160, "Last-Event-ID: c-88213  → send me what I missed", "info", { size: 21, keys: enter(15) }),
    para("p", 60, 340, 1160, "Spread out, the reconnects don't crush the other servers; with the last id, nobody sees a gap.", 24, {
      tone: "ok",
      keys: enter(22),
    }),
    para("x", 60, 440, 1160, "Spam waves? Rate-limit per user and filter before publishing.", 23, { tone: "ghost", keys: [...enter(28)] }),
  ],
  say: [
    [0.3, "A realtime server crashes."],
    [3, "A hundred thousand viewers lose their connection at the same moment."],
    [8, "If they all reconnect instantly, they knock over the next server. So each waits a random few seconds first."],
    [15, "When they reconnect, they send the id of the last comment they saw, and get what they missed."],
    [22, "No storm, and no gaps."],
    [28, "And for spam, rate-limit each user and filter comments before they're published."],
  ],
};

const recap = recapScene(
  [
    "Don't poll: **push** with server-sent events",
    "**Store**, then **publish once** per video",
    "Route viewers **by video**",
    "**Sample** and **batch** giant streams",
    "**Jittered** reconnects that resume from the last id",
  ],
  [
    "Don't poll. Push with server-sent events.",
    "Store the comment, then publish it once per video.",
    "Route viewers by video.",
    "Sample and batch the giant streams.",
    "Reconnect with jitter, and resume from the last id seen.",
  ],
  "Now open the live comments playground in this lesson, and send every comment to everyone.",
);

const spec: ExplainerSpec = {
  slug: "live-comments",
  title: "Live Comments",
  subtitle: "A million viewers, one second",
  scenes: [intro, polling, write, routing, giant, reconnect, recap],
};

export default spec;
