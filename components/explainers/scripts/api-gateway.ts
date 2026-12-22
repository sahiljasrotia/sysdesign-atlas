import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * The API gateway, explained from zero: what the front door does, per-key quotas, timeouts and
 * retry storms, circuit breakers, canary releases with automatic rollback, and keeping business
 * logic out of it.
 */

const intro = introScene(
  "API Gateway",
  "the front door for every request",
  "Auth · quotas · retries · breakers · canaries",
  "🚪 🎫 🚦 🛡️",
  [
    [0.4, "The API gateway, explained from zero in about three minutes."],
    [5, "Every request passes through it, so it can protect everything behind it, or sink it."],
  ],
);

const role: Scene = {
  id: "role",
  title: "One front door",
  dur: 28,
  actors: [
    emo("c", 60, 190, "📱", 54, { keys: enter(0.3) }),
    arrow("in", 130, 220, 214, 220, { keys: drawIn(0.8) }),
    box("g", 220, 150, 360, 140, "API Gateway", { size: 30, sub: "every request", tone: "info", keys: enter(0.5) }),
    ...(["Orders", "Users", "Search"] as const).map((s, k): Actor => box(`s${k}`, 760, 70 + k * 110, 300, 90, s, { size: 26, tone: "ok", keys: enter(4 + k * 0.3) })),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 586, 220, 754, 115 + k * 110, { keys: drawIn(4.2 + k * 0.2) })),
    chip("f0", 60, 400, 120, "TLS", "ok", { size: 19, keys: enter(8) }),
    chip("f1", 200, 400, 200, "auth (JWT)", "ok", { size: 19, keys: enter(9) }),
    chip("f2", 420, 400, 200, "rate limits", "ok", { size: 19, keys: enter(10) }),
    chip("f3", 640, 400, 160, "routing", "ok", { size: 19, keys: enter(11) }),
    chip("f4", 820, 400, 160, "caching", "ok", { size: 19, keys: enter(12) }),
    chip("f5", 1000, 400, 210, "logs, traces", "ok", { size: 19, keys: enter(13) }),
    para("p", 60, 490, 1160, "It's on **every** request's path: stateless, many copies, no single point of failure.", 23, { tone: "warn", keys: enter(18) }),
  ],
  say: [
    [0.3, "Every request from every client enters through the gateway."],
    [4, "It routes each one to the right service."],
    [8, "On the way, it terminates TLS, checks the token, applies rate limits, routes, caches, and records logs and traces. Services don't each reimplement that."],
    [18, "Because it sits on every request's path, it must be stateless and run as many copies. It can never be a single point of failure."],
  ],
};

const ratelimit: Scene = {
  id: "ratelimit",
  title: "Quotas per key",
  dur: 28,
  actors: [
    box("k1", 60, 80, 360, 100, "Customer A", { size: 26, sub: "40,000 req/s, a buggy loop", tone: "bad", keys: enter(0.3) }),
    box("k2", 60, 210, 360, 100, "Everyone else", { size: 26, sub: "normal traffic", tone: "ok", keys: enter(1) }),
    box("g", 520, 140, 300, 110, "Gateway", { size: 28, sub: "quota per API key", tone: "info", keys: enter(10) }),
    arrow("a1", 426, 130, 514, 180, { tone: "bad", keys: drawIn(10) }),
    arrow("a2", 426, 260, 514, 210, { keys: drawIn(10) }),
    chip("r", 880, 120, 340, "A: 429 Too Many Requests", "warn", { size: 20, keys: enter(10.5) }),
    chip("s", 880, 220, 340, "others: served normally", "ok", { size: 20, keys: enter(17) }),
    para("p1", 60, 360, 1160, "Limit per **API key** (and per IP), so one customer can't take everyone down.", 24, { keys: enter(17) }),
    para("p2", 60, 440, 1160, "Counters live in Redis, or each gateway node enforces an approximate local share.", 23, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "One customer ships a bug that sends forty thousand requests a second."],
    [6, "Without limits, the backend drowns and everyone suffers."],
    [10, "The gateway enforces a quota per API key. Customer A gets 429, too many requests…"],
    [17, "…and everyone else is served normally."],
    [21, "Counters live in a shared store like Redis, or each gateway node enforces an approximate share locally."],
  ],
};

const retries: Scene = {
  id: "retries",
  title: "Timeouts and retry storms",
  dur: 30,
  actors: [
    box("g", 60, 100, 300, 100, "Gateway", { size: 28, sub: "retries ×3", tone: "warn", keys: enter(0.3) }),
    arrow("t", 366, 150, 674, 150, { text: "1,000 → 3,000 req/s", tone: "bad", keys: drawIn(7) }),
    box("s", 680, 100, 400, 100, "Inventory", { size: 28, sub: "slow", tone: "warn", keys: [...enter(0.5), at(7, { tone: "bad", sub: "slow, now 3× the load" })] }),
    para("p1", 60, 260, 1160, "Retrying a slow service **multiplies** its load: a retry storm.", 24, { tone: "bad", keys: enter(7) }),
    chip("r0", 60, 340, 400, "retry only idempotent calls", "ok", { size: 20, keys: enter(16) }),
    chip("r1", 500, 340, 260, "backoff + jitter", "ok", { size: 20, keys: enter(18) }),
    chip("r2", 800, 340, 420, "retry budget: ≤ 10% extra", "ok", { size: 20, keys: enter(20) }),
    para("p2", 60, 430, 1160, "And a **timeout** on every upstream call, so slow never becomes stuck.", 23, { keys: enter(25) }),
  ],
  say: [
    [0.3, "Retries look harmless. The inventory service slows down, so the gateway retries each request up to three times."],
    [7, "A thousand requests a second become three thousand, sent to a service that was already struggling. That's a retry storm."],
    [16, "Retry only idempotent calls, back off with random jitter, and cap retries with a budget, say ten percent extra traffic."],
    [25, "And put a timeout on every upstream call, so slow never turns into stuck."],
  ],
};

const breaker: Scene = {
  id: "breaker",
  title: "Circuit breakers",
  dur: 28,
  actors: [
    chip("c", 60, 90, 340, "closed: calls flow", "ok", { size: 21, keys: enter(0.3) }),
    arrow("a1", 406, 110, 454, 110, { keys: drawIn(7) }),
    chip("o", 460, 90, 320, "open: fail fast", "bad", { size: 21, keys: enter(7) }),
    arrow("a2", 786, 110, 834, 110, { keys: drawIn(19) }),
    chip("h", 840, 90, 380, "half-open: one probe", "warn", { size: 21, keys: enter(19) }),
    chip("t", 60, 190, 560, "trip: 50% errors in 10 s", "info", { size: 20, keys: enter(7.5) }),
    para("p1", 60, 280, 1160, "Open means instant errors or a fallback, instead of threads piling up on a dying service.", 24, { keys: enter(12) }),
    para("p2", 60, 360, 1160, "After a pause, one probe goes through. Success closes the breaker; failure opens it again.", 23, { tone: "ghost", keys: enter(19) }),
  ],
  say: [
    [0.3, "A circuit breaker watches each dependency. While it's healthy, the breaker is closed and calls flow."],
    [7, "When errors pass a threshold, say half the calls in ten seconds, it opens."],
    [12, "Now calls fail fast, or get a fallback, instead of piling up threads waiting on a dying service."],
    [19, "After a pause it goes half-open and lets one probe through. Success closes it again. Failure opens it again."],
  ],
};

const canary: Scene = {
  id: "canary",
  title: "Canaries, and what stays out",
  dur: 26,
  actors: [
    box("g", 60, 140, 300, 110, "Gateway", { size: 28, sub: "weighted routing", tone: "info", keys: enter(0.3) }),
    box("v1", 560, 70, 340, 100, "checkout v1", { size: 26, sub: "95%", tone: "ok", keys: enter(1) }),
    box("v2", 560, 210, 340, 100, "checkout v2", { size: 26, sub: "5%, canary", tone: "warn", keys: [...enter(1.3), at(7, { tone: "bad", sub: "errors up → rolled back" })] }),
    arrow("a1", 366, 180, 554, 120, { keys: drawIn(1.5) }),
    arrow("a2", 366, 210, 554, 260, { keys: drawIn(1.7) }),
    para("p1", 60, 360, 1160, "Send 5% to the new version; roll back **automatically** when its error rate rises.", 24, { keys: enter(7) }),
    para("p2", 60, 440, 1160, "Keep **business logic** out of the gateway. Per-client aggregation belongs in a BFF.", 23, { tone: "warn", keys: enter(13) }),
  ],
  say: [
    [0.3, "The gateway also makes releases safer. Send five percent of traffic to the new checkout version."],
    [7, "If its error rate climbs above the old version's, roll it back automatically."],
    [13, "One warning: keep business logic out of the gateway. If a mobile app needs data combined from several services, put that in a backend for frontend."],
  ],
};

const recap = recapScene(
  [
    "One **stateless** front door, many copies",
    "**Quotas per key**: a 429 for the noisy one",
    "Timeouts; retry only idempotent calls, with a **budget**",
    "**Circuit breakers** fail fast",
    "Canaries with **automatic rollback**",
  ],
  [
    "One stateless front door, running as many copies.",
    "Quotas per key, so the noisy customer gets a 429.",
    "Timeouts everywhere, and retries only for idempotent calls, within a budget.",
    "Circuit breakers fail fast.",
    "And canary releases roll back automatically.",
  ],
  "Now open the gateway playground in this lesson, and turn on retries while the backend is slow.",
);

const spec: ExplainerSpec = {
  slug: "api-gateway",
  title: "API Gateway",
  subtitle: "the front door for every request",
  scenes: [intro, role, ratelimit, retries, breaker, canary, recap],
};

export default spec;
