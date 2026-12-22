import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Scalability and availability, explained from zero: vertical vs horizontal with stateless servers,
 * availability math in series and in parallel, what each nine means, SLIs/SLOs/error budgets, and
 * limiting blast radius (failure domains, cells, graceful degradation).
 */

const intro = introScene(
  "Scalability & Availability",
  "grow, and stay up",
  "Stateless scale-out · availability math · nines · SLOs · cells",
  "📈 🟢 🧮 🧱",
  [
    [0.4, "Scalability and availability, explained from zero in about three minutes."],
    [4.5, "Handle more users, and stay up while parts of the system fail."],
  ],
);

const scale: Scene = {
  id: "scale",
  title: "Up or out",
  dur: 30,
  actors: [
    box("v", 60, 90, 420, 150, "Bigger machine", { size: 28, sub: "simple, but has a ceiling", tone: "warn", keys: enter(0.3) }),
    box("lb", 560, 90, 220, 150, "Load balancer", { size: 24, tone: "info", keys: enter(6) }),
    ...[0, 1, 2].map((k): Actor => box(`s${k}`, 900, 70 + k * 70, 300, 56, `server ${k + 1}`, { size: 22, tone: "ok", keys: enter(6.5 + k * 0.3) })),
    ...[0, 1, 2].map((k): Actor => arrow(`a${k}`, 786, 165, 894, 98 + k * 70, { keys: drawIn(7 + k * 0.3, 0.3) })),
    para("p", 60, 330, 1160, "Keep servers **stateless**. State lives in databases and caches, so any server can take any request.", 24, { keys: enter(13) }),
  ],
  say: [
    [0.3, "You can scale up, with a bigger machine. It's simple, but there is a ceiling, and it's one thing that can fail."],
    [6, "Or scale out: many servers behind a load balancer."],
    [13, "That works when servers are stateless. Keep state in databases and caches, so any server can handle any request, and you can add or lose servers freely."],
  ],
};

const math: Scene = {
  id: "math",
  title: "Availability math",
  dur: 34,
  actors: [
    para("h1", 60, 80, 400, "In a row", 24, { tone: "ghost", keys: enter(0.3) }),
    chip("a", 60, 130, 220, "99.9%", "info", { size: 22, keys: enter(0.5) }),
    chip("b", 320, 130, 220, "99.9%", "info", { size: 22, keys: enter(0.8) }),
    chip("ab", 600, 130, 260, "= 99.8%", "bad", { size: 22, keys: enter(6) }),
    para("h2", 60, 250, 400, "Side by side", 24, { tone: "ghost", keys: enter(14) }),
    chip("c", 60, 300, 220, "99.9%", "info", { size: 22, keys: enter(14) }),
    chip("d", 60, 370, 220, "99.9%", "info", { size: 22, keys: enter(14.3) }),
    chip("cd", 600, 335, 300, "= 99.9999%", "ok", { size: 22, keys: enter(16) }),
    para("p", 60, 470, 1160, "Add **redundancy**; remove dependencies from the request path.", 24, { keys: enter(23) }),
  ],
  say: [
    [0.3, "Availability multiplies. If a request needs two services in a row, each up ninety nine point nine percent of the time…"],
    [6, "…the request only succeeds ninety nine point eight percent of the time. Every dependency in a row costs you."],
    [14, "Put two copies side by side instead, and both must fail at once."],
    [16, "That's six nines."],
    [23, "So add redundancy, and remove dependencies from the request path."],
  ],
};

const NINES: [string, string, Tone][] = [
  ["99.9%", "8.7 hours down a year", "warn"],
  ["99.99%", "52 minutes a year", "info"],
  ["99.999%", "5 minutes a year", "ok"],
];
const nines: Scene = {
  id: "nines",
  title: "What a nine buys",
  dur: 24,
  actors: [
    ...NINES.flatMap(([n, t, tone], k): Actor[] => [
      chip(`n${k}`, 60, 90 + k * 90, 260, n, tone, { size: 24, keys: enter(0.5 + k * 4) }),
      para(`t${k}`, 360, 100 + k * 90, 860, t, 25, { keys: enter(0.5 + k * 4) }),
    ]),
    para("p", 60, 380, 1160, "Each extra nine costs far more than the one before.", 24, { tone: "ghost", keys: enter(14) }),
  ],
  say: [
    [0.3, "Three nines is almost nine hours of downtime a year."],
    [4.5, "Four nines, about fifty minutes."],
    [8.5, "Five nines, about five minutes."],
    [14, "Each extra nine costs far more than the one before, so pick the one users actually need."],
  ],
};

const slo: Scene = {
  id: "slo",
  title: "SLIs, SLOs and error budgets",
  dur: 32,
  actors: [
    chip("i", 60, 80, 340, "SLI: what you measure", "info", { size: 21, keys: enter(0.3) }),
    chip("o", 460, 80, 340, "SLO: the target", "a", { size: 21, keys: enter(5) }),
    chip("b", 860, 80, 360, "Error budget: 1 − SLO", "warn", { size: 21, keys: enter(10) }),
    code("c", 60, 190, 1160, 60, "SLO 99.9% of requests succeed  →  budget 0.1% ≈ 43 minutes a month", { size: 21, keys: enter(10.5) }),
    para("p1", 60, 300, 1160, "Budget left? **Ship features.**", 25, { tone: "ok", keys: enter(18) }),
    para("p2", 60, 380, 1160, "Budget spent? **Slow down** and fix reliability.", 25, { tone: "bad", keys: enter(21) }),
  ],
  say: [
    [0.3, "Talk about reliability like an owner. An SLI is what you measure, like the share of requests that succeed."],
    [5, "An SLO is the target for it, say ninety nine point nine percent."],
    [10, "The error budget is what's left over: about forty three minutes of failure a month."],
    [18, "While there's budget left, ship features and take risks."],
    [21, "Once it's spent, slow down and fix reliability first."],
  ],
};

const blast: Scene = {
  id: "blast",
  title: "Limit the blast radius",
  dur: 32,
  actors: [
    ...["process", "host", "zone", "region"].map((t, k): Actor =>
      chip(`f${k}`, 60 + k * 290, 80, 250, t, k === 2 ? "ok" : "ghost", { size: 22, keys: enter(0.3 + k * 0.4) }),
    ),
    para("z", 60, 180, 1160, "By default, survive losing a whole **zone**.", 24, { keys: enter(3) }),
    emo("ce", 60, 266, "🧱", 44, { keys: enter(10) }),
    para("c", 160, 270, 1060, "**Cells**: split users into independent copies of the stack, so one failure hits a few.", 24, { keys: enter(10) }),
    emo("de", 60, 376, "🪂", 44, { keys: enter(19) }),
    para("d", 160, 380, 1060, "**Degrade**: serve stale data, shed load, or go read-only instead of going down.", 24, { keys: enter(19) }),
  ],
  say: [
    [0.3, "Failures come in sizes: a process, a machine, a whole zone, a region."],
    [3, "Design to survive losing a whole zone, by default."],
    [10, "Cells go further. Split users across independent copies of the stack, so one bad deploy or failure only hits a few of them."],
    [19, "And degrade gracefully. Serve slightly stale data, shed load, or go read-only, instead of going down."],
  ],
};

const recap = recapScene(
  [
    "Scale out with **stateless** servers",
    "Dependencies in a row **multiply** failure",
    "**Redundancy** multiplies uptime",
    "SLO + **error budget** set the pace",
    "Cap the blast radius: **zones, cells, degrade**",
  ],
  [
    "Scale out with stateless servers.",
    "Dependencies in a row multiply the chance of failure.",
    "Redundant copies multiply uptime.",
    "An SLO and its error budget set how fast you ship.",
    "And cap the blast radius with zones, cells, and graceful degradation.",
  ],
  "Now open the availability math tool in this lesson, and add a redundant copy yourself.",
);

const spec: ExplainerSpec = {
  slug: "scalability-availability",
  title: "Scalability & Availability",
  subtitle: "Grow, and stay up",
  scenes: [intro, scale, math, nines, slo, blast, recap],
};

export default spec;
