import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { chip, code, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * API design, explained from zero: REST vs gRPC vs GraphQL by audience, push (WebSocket, SSE,
 * long polling), offset vs cursor pagination, evolving without breaking clients (additive changes,
 * idempotency keys, ETags), and a consistent error model with correlation ids and rate-limit headers.
 */

const intro = introScene(
  "API Design",
  "contracts other people build on",
  "REST · gRPC · GraphQL · push · pagination · versioning",
  "🔌 📜 📄 🔁",
  [
    [0.4, "API design, explained from zero in about three minutes."],
    [4.5, "An API is a promise. Once others build on it, changing it is expensive, so choose carefully."],
  ],
);

const KINDS: [string, string, Tone][] = [
  ["REST + JSON", "public APIs: cacheable, every tool speaks it", "ok"],
  ["gRPC", "service to service: fast, typed, streams", "a"],
  ["GraphQL", "many screens fetching exactly what they need", "info"],
];
const choose: Scene = {
  id: "choose",
  title: "Pick by who calls it",
  dur: 30,
  actors: [
    ...KINDS.flatMap(([k, t, tone], i): Actor[] => [
      chip(`k${i}`, 60, 80 + i * 100, 340, k, tone, { size: 23, keys: enter(0.5 + i * 7) }),
      para(`t${i}`, 440, 90 + i * 100, 780, t, 23, { keys: enter(0.8 + i * 7) }),
    ]),
    para("w", 60, 400, 1160, "GraphQL needs **query cost limits**, or one request can ask for everything.", 23, { tone: "warn", keys: enter(20) }),
  ],
  say: [
    [0.3, "Pick by who calls it. For public APIs, REST with JSON: it's cacheable, and every tool speaks it."],
    [7, "Between your own services, gRPC: compact, strongly typed, with streaming built in."],
    [14, "GraphQL suits many screens that each want different fields from many sources."],
    [20, "But it needs limits on query cost, or one request can ask for everything."],
  ],
};

const push: Scene = {
  id: "push",
  title: "When the server needs to talk first",
  dur: 24,
  actors: [
    emo("w", 60, 86, "💬", 44, { keys: enter(0.3) }),
    para("w1", 160, 90, 1060, "**WebSocket**: both directions. Chat, games, live editing.", 24, { keys: enter(0.3) }),
    emo("s", 60, 186, "📡", 44, { keys: enter(6) }),
    para("s1", 160, 190, 1060, "**SSE**: server to client only. AI answers streaming in, notifications.", 24, { keys: enter(6) }),
    emo("l", 60, 286, "⏳", 44, { keys: enter(13) }),
    para("l1", 160, 290, 1060, "**Long polling**: the fallback when nothing else gets through.", 24, { tone: "ghost", keys: enter(13) }),
  ],
  say: [
    [0.3, "Sometimes the server must speak first. WebSockets carry messages both ways, for chat, games and live editing."],
    [6, "Server-sent events only flow from server to client, which is exactly what streaming AI answers need."],
    [13, "And long polling is the fallback when nothing else gets through a network."],
  ],
};

const paging: Scene = {
  id: "paging",
  title: "Pagination",
  dur: 32,
  actors: [
    code("o", 60, 80, 560, 60, "GET /posts?offset=10000&limit=20", { size: 20, keys: enter(0.3) }),
    para("o1", 60, 170, 560, "Scans and skips 10,000 rows. New posts shift the pages: **duplicates and gaps**.", 23, {
      tone: "bad",
      keys: enter(3),
    }),
    code("c", 660, 80, 560, 60, "GET /posts?after=post_8812&limit=20", { size: 20, keys: enter(12) }),
    para("c1", 660, 170, 560, "Starts right after the last item seen. **Fast and stable**, at any depth.", 23, { tone: "ok", keys: enter(15) }),
    para("p", 60, 340, 1160, "Use **cursors** for large or changing lists, like feeds.", 24, { keys: enter(23) }),
  ],
  say: [
    [0.3, "Lists need pages. Offset paging says: skip ten thousand, give me twenty."],
    [3, "The database still reads and skips those rows, and when new posts arrive, pages shift, so users see duplicates or miss items."],
    [12, "Cursor paging says: give me twenty after this item."],
    [15, "It starts right where the last page ended, so it's fast at any depth and stable while the list changes."],
    [23, "Use cursors for anything large or changing, like a feed."],
  ],
};

const evolve: Scene = {
  id: "evolve",
  title: "Change without breaking anyone",
  dur: 34,
  actors: [
    chip("a", 60, 80, 560, "add fields: safe", "ok", { size: 22, keys: enter(0.3) }),
    chip("r", 660, 80, 560, "rename or remove: breaks clients", "bad", { size: 22, keys: [...enter(2), at(9, { text: "remove only after usage drops to zero", tone: "warn" as Tone })] }),
    code("i", 60, 190, 1160, 56, "POST /orders   Idempotency-Key: 4c1e   → a retry never creates a second order", { size: 20, keys: enter(14) }),
    code("e", 60, 280, 1160, 56, "PUT /docs/9   If-Match: \"v7\"   → 412 if someone changed it first", { size: 20, keys: enter(20) }),
    para("x", 60, 380, 1160, "One error format everywhere, a **request id** in every response, and rate-limit headers.", 23, { keys: enter(26) }),
  ],
  say: [
    [0.3, "Evolve the API by adding, never by breaking. New fields are safe."],
    [2, "Renaming or removing breaks clients."],
    [9, "So deprecate first, watch usage, and remove only once nobody calls it."],
    [14, "Let clients retry safely: an idempotency key means a retried request never creates a second order."],
    [20, "And an ETag with If-Match stops one client from silently overwriting another's change."],
    [26, "Finally, use one error format everywhere, return a request id for support, and tell clients their rate limits."],
  ],
};

const recap = recapScene(
  [
    "**REST** outside, **gRPC** inside, **GraphQL** for many screens",
    "**SSE** to stream down, **WebSocket** for both ways",
    "**Cursor** pagination for big, changing lists",
    "Evolve by **adding**; idempotency keys and ETags",
  ],
  [
    "REST for public APIs, gRPC between services, and GraphQL for many screens.",
    "SSE to stream from the server, and WebSockets for both directions.",
    "Cursor pagination for big, changing lists.",
    "And evolve by adding, with idempotency keys and ETags for safe writes.",
  ],
  "Now open the REST versus GraphQL versus gRPC comparison in this lesson, and compare them yourself.",
);

const spec: ExplainerSpec = {
  slug: "api-design",
  title: "API Design",
  subtitle: "Contracts other people build on",
  scenes: [intro, choose, push, paging, evolve, recap],
};

export default spec;
