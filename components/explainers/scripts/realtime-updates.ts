import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Real-time updates, explained from zero: the four ways to get a change from server to client
 * (polling, long polling, SSE, WebSockets), how to choose, the server side (connection servers,
 * registry, pub/sub), and reconnects with a last-event id.
 */

const intro = introScene(
  "Real-time Updates",
  "tell the client something changed",
  "Polling · long polling · SSE · WebSockets · pub/sub · reconnects",
  "📡 🔔 ⚡ 🔁",
  [
    [0.4, "Real-time updates, explained from zero in about three minutes."],
    [4.5, "A new message, a price change, a driver moving on the map: how does the server tell the client?"],
  ],
);

const MECH: [string, string, string, Tone][] = [
  ["Polling", "\"Anything new?\" every N seconds", "simple, wasteful, up to N s late", "ghost"],
  ["Long polling", "Server holds the request until news", "one request per update", "info"],
  ["SSE", "One HTTP response that keeps streaming", "server → client only, auto-reconnect", "a"],
  ["WebSocket", "A two-way pipe that stays open", "chat, games, editors; stateful", "b"],
];
const mechanisms: Scene = {
  id: "mechanisms",
  title: "Four ways to push",
  dur: 40,
  actors: MECH.flatMap(([name, what, note, tone], k): Actor[] => [
    chip(`n${k}`, 60, 90 + k * 115, 260, name, tone, { size: 24, keys: enter(0.5 + k * 8) }),
    para(`w${k}`, 350, 84 + k * 115, 870, what, 25, { keys: enter(0.8 + k * 8) }),
    para(`t${k}`, 350, 122 + k * 115, 870, note, 21, { tone: "ghost", keys: enter(2 + k * 8) }),
  ]),
  say: [
    [0.3, "There are four ways. **Polling**: the client asks every few seconds whether anything changed. Simple, but most answers are no, and news can be a whole interval late."],
    [8.5, "**Long polling**: the client asks, and the server holds the request open until there is news. One request per update."],
    [16.5, "**Server-sent events**: one HTTP response that never ends, streaming events to the client. It reconnects on its own. This is how chat assistants stream their answers."],
    [24.5, "**WebSockets**: a two-way connection that stays open. Needed for chat, games and shared editors, but each connection is state a server must hold."],
  ],
};

const choose: Scene = {
  id: "choose",
  title: "Picking one",
  dur: 30,
  actors: [
    emo("o", 60, 96, "📦", 46, { keys: enter(0.3) }),
    para("o1", 160, 100, 1060, "Order status, a few changes an hour → **poll every 30 s**. Often the right call.", 25, { keys: enter(0.3) }),
    emo("s", 60, 206, "📈", 46, { keys: enter(7) }),
    para("s1", 160, 210, 1060, "Live scores, AI answers streaming in → **SSE**.", 25, { keys: enter(7) }),
    emo("w", 60, 316, "🎮", 46, { keys: enter(13) }),
    para("w1", 160, 320, 1060, "Chat, multiplayer, collaborative editing → **WebSocket**.", 25, { keys: enter(13) }),
    emo("p", 60, 426, "📱", 46, { keys: enter(19) }),
    para("p1", 160, 430, 1060, "App in the background → a **push notification** instead.", 25, { keys: enter(19) }),
  ],
  say: [
    [0.3, "Pick the simplest one that meets your needs. Order status changes a few times an hour, so polling every thirty seconds is fine."],
    [7, "Live scores or an AI answer streaming in only flow one way, so server-sent events fit."],
    [13, "Chat, games and shared editing need both directions, so use WebSockets."],
    [19, "And when the app is in the background, none of these work. Send a push notification."],
  ],
};

const server: Scene = {
  id: "server",
  title: "Finding the right server",
  dur: 40,
  actors: [
    box("svc", 60, 230, 230, 100, "Order service", { size: 24, tone: "a", keys: enter(0.3) }),
    arrow("p1", 296, 280, 424, 280, { text: "publish", keys: drawIn(6) }),
    box("ps", 430, 230, 230, 100, "Pub/sub", { size: 26, sub: "Redis, Kafka, NATS", tone: "b", keys: enter(6) }),
    ...[0, 1, 2].map((k): Actor =>
      box(`cs${k}`, 780, 90 + k * 150, 240, 100, `Connection server ${k + 1}`, {
        size: 21,
        sub: `${["40K", "38K", "41K"][k]} sockets`,
        tone: k === 1 ? "ok" : "info",
        keys: [...enter(1 + k * 0.2), ...(k === 1 ? [at(13, { badge: "Ana" })] : [])],
      }),
    ),
    arrow("p2", 666, 280, 774, 290, { tone: "ok", keys: drawIn(13) }),
    emo("ana", 1060, 250, "📱", 44, { keys: enter(15) }),
    arrow("p3", 1026, 290, 1064, 290, { keys: drawIn(15, 0.3) }),
    para("reg", 60, 400, 640, "A **registry** remembers which server holds each user, so only that server gets the update.", 23, { keys: enter(22) }),
  ],
  say: [
    [0.3, "Now the server side. Clients hold open connections to connection servers. Each one holds tens of thousands of sockets."],
    [6, "When an order changes, the order service doesn't know which server Ana is on. It publishes the update to a pub/sub layer."],
    [13, "The connection server that holds Ana's socket is subscribed, picks it up, and pushes it down to her phone."],
    [22, "A registry that maps each user to their server lets you send the update only where it is needed, instead of to every server."],
  ],
};

const reconnect: Scene = {
  id: "reconnect",
  title: "Reconnects",
  dur: 34,
  actors: [
    emo("t", 60, 96, "🚇", 46, { keys: enter(0.3) }),
    para("t1", 160, 100, 1060, "Ana goes through a tunnel. Updates 41 and 42 go out while she's offline.", 25, { keys: enter(0.3) }),
    code("c", 160, 190, 760, 60, "reconnect  Last-Event-ID: 40   →  41, 42", { size: 23, keys: enter(7) }),
    para("c1", 160, 280, 1060, "Every event has an id, so the client can say where it left off.", 25, { tone: "ok", keys: enter(10) }),
    emo("d", 60, 380, "🚀", 46, { keys: enter(18) }),
    para("d1", 160, 384, 1060, "Deploys drop **every** socket at once: drain slowly, and reconnect with **random delays**.", 25, { tone: "warn", keys: enter(18) }),
  ],
  say: [
    [0.3, "Connections drop. Ana goes into a tunnel, and two updates go out while she is gone."],
    [7, "When she reconnects, her client says: the last event I saw was forty. The server sends forty-one and forty-two."],
    [10, "So give every event an id, and keep recent events long enough to replay them."],
    [18, "Deploys are the big one: restarting a connection server drops every socket at once. Drain servers slowly, and have clients reconnect after a random delay."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Millions watching one thing",
  dur: 28,
  actors: [
    box("ev", 60, 120, 360, 130, "Live final", { size: 30, sub: "5M viewers", tone: "warn", keys: enter(0.3) }),
    panel("pp", 480, 100, 740, 170, "Pushing every event to 5M sockets", { tone: "bad", keys: [...enter(4), ...exit(12)] }),
    para("pp1", 510, 160, 680, "is a fan-out storm.", 26, { tone: "bad", keys: [...enter(4), ...exit(12)] }),
    panel("ok", 480, 100, 740, 170, "Instead", { tone: "ok", keys: enter(12.4) }),
    para("ok1", 510, 156, 680, "Clients fetch a **CDN-cached snapshot** every few seconds; push only a sample of events.", 24, { keys: enter(12.6) }),
  ],
  say: [
    [0.3, "One special case: a live final with five million viewers."],
    [4, "Pushing every event to five million sockets is a fan-out storm."],
    [12, "Instead, clients fetch a snapshot that the CDN caches for a few seconds, and only a sample of events is pushed live."],
  ],
};

const recap = recapScene(
  [
    "Polling, long polling, **SSE**, **WebSocket**: simplest that fits",
    "Connection servers + a **registry** + **pub/sub** route each update",
    "Event **ids** let clients resume after a drop",
    "Drain on deploys; reconnect with **random delays**",
  ],
  [
    "Choose the simplest of polling, long polling, server-sent events and WebSockets that fits.",
    "Connection servers, a registry and pub/sub route each update to the right socket.",
    "Give events ids, so clients can resume after a drop.",
    "And drain on deploys, with clients reconnecting after random delays.",
  ],
  "Now open the polling versus push demo in this lesson, and compare them yourself.",
);

const spec: ExplainerSpec = {
  slug: "realtime-updates",
  title: "Real-time Updates",
  subtitle: "Tell the client something changed",
  scenes: [intro, mechanisms, choose, server, reconnect, hot, recap],
};

export default spec;
