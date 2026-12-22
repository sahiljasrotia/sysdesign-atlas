import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Monolith to microservices, explained from zero: whether and where to split, a router in front
 * (strangler fig), parallel runs, ramping with rollback, splitting the shared database with CDC
 * instead of dual writes, sagas instead of shared transactions, and the distributed monolith.
 */

const intro = introScene(
  "Monolith to Microservices",
  "strangle it, don't rewrite it",
  "Seams · router · parallel runs · data · sagas",
  "🏛️ 🌿 🔀 🧩",
  [
    [0.4, "Carving services out of a live monolith, explained from zero in about three minutes."],
    [5, "No big-bang rewrite. One piece at a time, with a way back."],
  ],
);

const why: Scene = {
  id: "why",
  title: "Why, and where to cut",
  dur: 30,
  actors: [
    chip("g", 60, 80, 560, "Teams block each other's deploys", "ok", { size: 22, keys: enter(0.3) }),
    chip("g2", 60, 150, 560, "One part needs to scale differently", "ok", { size: 22, keys: enter(2) }),
    chip("b", 660, 80, 560, "\"Microservices are modern\"", "bad", { size: 22, keys: [...enter(5), at(7, { strike: true })] }),
    para("p1", 60, 250, 1160, "Cut along a **seam**: a part with its own data and few calls in or out, like Orders.", 25, { keys: enter(10) }),
    para("p2", 60, 340, 1160, "Start with something valuable but not the scariest part.", 24, { tone: "ghost", keys: enter(18) }),
  ],
  say: [
    [0.3, "First, be sure there's a reason. Teams blocking each other's deploys is one."],
    [2, "A part that needs to scale very differently is another."],
    [5, "Fashion is not."],
    [10, "Then cut along a seam: a part with its own data and few calls in or out, like orders."],
    [18, "Pick something valuable, but not the scariest part of the system, for the first one."],
  ],
};

const router: Scene = {
  id: "router",
  title: "A router in front",
  dur: 34,
  actors: [
    box("r", 60, 140, 260, 110, "Router", { size: 30, sub: "by path", tone: "info", keys: enter(0.3) }),
    box("mono", 520, 60, 400, 110, "Monolith", { size: 30, sub: "everything else", tone: "ghost", keys: enter(2) }),
    box("svc", 520, 240, 400, 110, "orders-svc", { size: 30, sub: "/orders/*", tone: "ok", keys: enter(6) }),
    arrow("a1", 326, 175, 514, 115, { keys: drawIn(2) }),
    arrow("a2", 326, 215, 514, 295, { text: "1% → 100%", tone: "ok", keys: drawIn(6) }),
    para("p", 60, 410, 1160, "Like a strangler fig, the new service grows around the old code, until the old path carries nothing.", 24, {
      keys: enter(13),
    }),
    para("p2", 60, 490, 1160, "Rollback is a routing change.", 24, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Put a router in front of the monolith."],
    [2, "At first, it sends everything to the monolith as before."],
    [6, "Then the new orders service takes over the orders paths, starting with one percent of traffic, and growing."],
    [13, "Like a strangler fig, the new service grows around the old code until the old path carries nothing."],
    [22, "And rolling back is just a routing change."],
  ],
};

const parallel: Scene = {
  id: "parallel",
  title: "Parallel runs",
  dur: 30,
  actors: [
    chip("m", 60, 80, 520, "monolith: total $40.00", "info", { size: 22, keys: enter(0.3) }),
    chip("s", 660, 80, 560, "orders-svc: total $39.99", "warn", { size: 22, keys: enter(2) }),
    para("p1", 60, 180, 1160, "Send real requests to both, serve the monolith's answer, and **compare**.", 25, { keys: enter(5) }),
    para("p2", 60, 270, 1160, "Every difference is hidden behaviour: a rounding rule nobody wrote down.", 25, { tone: "warn", keys: enter(12) }),
    para("p3", 60, 360, 1160, "Ramp up only when the differences stop.", 25, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Before users see the new service, run it in parallel."],
    [5, "Real requests go to both. Users get the monolith's answer, and the two are compared."],
    [12, "Every difference is hidden behaviour, like a rounding rule nobody wrote down."],
    [19, "Ramp traffic up only when the differences stop."],
  ],
};

const data: Scene = {
  id: "data",
  title: "Split the data",
  dur: 36,
  actors: [
    chip("bad", 60, 70, 560, "orders-svc reads the monolith's tables", "bad", { size: 21, keys: [...enter(0.3), at(8, { strike: true })] }),
    para("b2", 660, 76, 560, "Any schema change breaks both.", 23, { tone: "bad", keys: enter(3) }),
    box("od", 60, 170, 360, 100, "Orders DB", { size: 26, sub: "owned by orders-svc", tone: "ok", keys: enter(8) }),
    arrow("c", 426, 220, 794, 220, { text: "CDC while both exist", keys: drawIn(13) }),
    box("md", 800, 170, 420, 100, "Monolith DB", { size: 26, sub: "old readers still work", tone: "ghost", keys: enter(13) }),
    para("p1", 60, 320, 1160, "Stream changes with **CDC**, not dual writes from code: a crash between two writes leaves them disagreeing.", 24, {
      keys: enter(17),
    }),
    para("p2", 60, 420, 1160, "Transactions that spanned both become **sagas**: steps with undo actions.", 24, { tone: "ok", keys: enter(25) }),
  ],
  say: [
    [0.3, "The hardest part is the data. If the new service keeps reading the monolith's tables…"],
    [3, "…then any schema change breaks both, and nothing has really been split."],
    [8, "So orders get their own database, owned by the service."],
    [13, "While old code still needs that data, stream changes across with change data capture."],
    [17, "Not dual writes from the code. A crash between the two writes leaves them disagreeing."],
    [25, "And transactions that used to span both become sagas: a series of steps, each with an undo."],
  ],
};

const distributed: Scene = {
  id: "distributed",
  title: "Don't build a distributed monolith",
  dur: 28,
  actors: [
    ...(["orders", "pricing", "stock", "users"] as const).map((s, k): Actor =>
      chip(`c${k}`, 60 + k * 290, 80, 260, s, "warn", { size: 22, keys: enter(0.3 + k * 0.3) }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`x${k}`, 326 + k * 290, 106, 344 + k * 290, 106, { tone: "bad", keys: drawIn(1.5 + k * 0.3, 0.2) })),
    para("p1", 60, 180, 1160, "Every request calls four services in a chain, and they must deploy together. All the cost, none of the benefit.", 24, {
      tone: "bad",
      keys: enter(4),
    }),
    para("p2", 60, 290, 1160, "Each service owns its data, deploys alone, and copies what it needs from **events**.", 25, { tone: "ok", keys: enter(13) }),
  ],
  say: [
    [0.3, "Watch out for the distributed monolith."],
    [4, "If every request calls four services in a chain, and they all have to deploy together, you've paid all the cost of microservices and got none of the benefit."],
    [13, "Each service should own its data, deploy on its own, and keep copies of what it needs from events."],
  ],
};

const recap = recapScene(
  [
    "Split for a **reason**, along a **seam**",
    "A **router** in front; ramp from 1%",
    "**Parallel runs** surface hidden behaviour",
    "Each service **owns its data**; CDC, not dual writes",
    "**Sagas** for cross-service steps; deploy alone",
  ],
  [
    "Split for a real reason, along a seam.",
    "Put a router in front, and ramp up from one percent.",
    "Parallel runs bring hidden behaviour to the surface.",
    "Each service owns its data, synced by CDC, not dual writes.",
    "Sagas for steps across services, and every service deploys alone.",
  ],
  "Now open the service extraction playground in this lesson, and try a big-bang cutover.",
);

const spec: ExplainerSpec = {
  slug: "monolith-to-microservices",
  title: "Monolith to Microservices",
  subtitle: "Strangle it, don't rewrite it",
  scenes: [intro, why, router, parallel, data, distributed, recap],
};

export default spec;
