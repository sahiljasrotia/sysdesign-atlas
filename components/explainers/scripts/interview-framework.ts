import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * The interview framework, explained from zero: six timeboxed steps (scope, non-functional needs,
 * estimates, API + data model, simple architecture, deep dives), what each step is for, and the
 * signals a senior/staff candidate shows (driving, numbers, reasons, one-way doors).
 */

const intro = introScene(
  "The Interview Framework",
  "drive the conversation",
  "Scope · targets · estimates · API · design · deep dives",
  "🧭 📋 🧮 🏗️",
  [
    [0.4, "The system design interview framework, explained from zero in about three minutes."],
    [4.5, "Forty five minutes, a blank board, and a vague prompt. A plan keeps you in control."],
  ],
);

const STEPS: [string, string, Tone][] = [
  ["1 · Clarify scope · 5 min", "users, use cases, what's out", "info"],
  ["2 · Targets · 3 min", "latency, availability, consistency, cost", "info"],
  ["3 · Estimates · 3 min", "only numbers that change a decision", "a"],
  ["4 · API + data · 7 min", "key endpoints, entities, access patterns", "a"],
  ["5 · Design · 10 min", "simplest version, then evolve", "ok"],
  ["6 · Deep dives · 15 min", "the 2–3 hardest problems", "warn"],
];
const STEP_AT = [5, 9, 15, 18, 24, 28];
const flow: Scene = {
  id: "flow",
  title: "Six steps",
  dur: 38,
  actors: STEPS.flatMap(([label, note, tone], k): Actor[] => [
    chip(`s${k}`, 60, 70 + k * 78, 470, label, tone, { size: 21, keys: enter(STEP_AT[k]) }),
    para(`n${k}`, 570, 80 + k * 78, 650, note, 22, { tone: "ghost", keys: enter(STEP_AT[k] + 0.3) }),
  ]),
  say: [
    [0.3, "Here are six steps, each with a rough time budget."],
    [5, "First, clarify the scope. Then set targets: how fast, how available, how consistent, and at what cost."],
    [15, "Next, a few quick estimates, then the API and the data model."],
    [24, "Then the simplest architecture that works, and finally, the biggest block of time: deep dives on the hardest problems."],
  ],
};

const scope: Scene = {
  id: "scope",
  title: "Clarify before you draw",
  dur: 30,
  actors: [
    code("c", 60, 80, 560, 200, "Users:  riders, drivers\nIn:     request a ride, live tracking\nOut:    payments, ratings\nTarget: p99 < 200 ms · 99.99%", { size: 21, keys: enter(0.5) }),
    para("p1", 660, 90, 560, "Write it on the board. Every later choice **points back here**.", 24, { keys: enter(9) }),
    para("p2", 60, 340, 1160, "Estimate only what **changes a decision**: is one database enough, or do we shard?", 24, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "Before drawing a single box, pin down the problem: who the users are, what the system must do, and what you are leaving out."],
    [9, "Add the targets, and write it all on the board. Every later choice points back to this list."],
    [18, "Then estimate, but only the numbers that change a decision, like whether one database is enough."],
  ],
};

const design: Scene = {
  id: "design",
  title: "Start simple, then evolve",
  dur: 32,
  actors: [
    para("ap", 60, 80, 1160, "**Access patterns** pick the database, not the other way round.", 25, { keys: enter(0.3) }),
    emo("u", 60, 200, "🙋", 46, { keys: enter(9) }),
    box("api", 170, 180, 220, 100, "API", { size: 26, tone: "info", keys: enter(9.3) }),
    arrow("a1", 140, 230, 164, 230, { keys: drawIn(9.3, 0.2) }),
    box("svc", 470, 180, 240, 100, "Service", { size: 26, tone: "a", keys: enter(9.6) }),
    arrow("a2", 396, 230, 464, 230, { keys: drawIn(9.6, 0.2) }),
    box("db", 800, 180, 280, 100, "Database", { size: 26, tone: "b", keys: enter(9.9) }),
    arrow("a3", 716, 230, 794, 230, { keys: drawIn(9.9, 0.2) }),
    box("ca", 470, 370, 240, 80, "Cache", { size: 24, sub: "hot reads hurt", tone: "ok", keys: enter(19) }),
    arrow("a4", 590, 286, 590, 364, { tone: "ok", keys: drawIn(19, 0.3) }),
    box("q", 800, 370, 280, 80, "Queue", { size: 24, sub: "slow work hurt", tone: "ok", keys: enter(22) }),
    arrow("a5", 700, 286, 820, 364, { tone: "ok", keys: drawIn(22, 0.3) }),
  ],
  say: [
    [0.3, "Write three to five key endpoints and the main entities. How they are read and written picks the database, not the other way round."],
    [9, "Then draw the simplest design that works, and walk one request through it, end to end."],
    [19, "Only then add parts where something actually hurts: a cache for hot reads, a queue for slow work. Each with a reason."],
  ],
};

const deep: Scene = {
  id: "deep",
  title: "Deep dives and trade-offs",
  dur: 32,
  actors: [
    ...["hot keys", "fan-out", "consistency"].map((t, k): Actor => chip(`d${k}`, 60 + k * 390, 80, 350, t, "warn", { size: 23, keys: enter(0.5 + k * 0.4) })),
    para("p1", 60, 190, 1160, "Pick the **2–3 hardest** problems and offer to go deep there.", 25, { keys: enter(2) }),
    para("p2", 60, 280, 1160, "\"Two options. I pick **X** because of our read/write ratio, and here's what would make me switch.\"", 24, { tone: "ok", keys: enter(10) }),
    para("p3", 60, 380, 1160, "Close with **what breaks**, how you'd monitor it, and how it evolves.", 24, { keys: enter(19) }),
  ],
  say: [
    [0.3, "Spend the most time on deep dives. Pick the two or three hardest problems, like hot keys, fan-out or consistency, and offer to go deep there."],
    [10, "For each choice, name the options, say why you picked one, and what would make you switch."],
    [19, "And close with what breaks: failure modes, how you would monitor it, and how the design would evolve."],
  ],
};

const SIGNALS: [string, string][] = [
  ["🧭", "You **drive**: propose the agenda and check in."],
  ["🔢", "Assumptions come **with numbers**, revisited when pushed."],
  ["🧩", "Every box has a **reason**. Say what breaks without it."],
  ["🚪", "Call out **one-way doors**: choices that are hard to undo."],
];
const signals: Scene = {
  id: "signals",
  title: "What senior looks like",
  dur: 30,
  actors: SIGNALS.flatMap(([e, t], k): Actor[] => [
    emo(`e${k}`, 60, 76 + k * 100, e, 44, { keys: enter(0.3 + k * 7) }),
    para(`t${k}`, 160, 80 + k * 100, 1060, t, 24, { keys: enter(0.3 + k * 7) }),
  ]),
  say: [
    [0.3, "What do interviewers look for at senior level? First, you drive. You propose the plan and check in, instead of waiting for prompts."],
    [7, "You state assumptions with numbers, and revisit them when pushed."],
    [14, "Every box has a reason to exist, and you can say what breaks without it."],
    [21, "And you point out one-way doors: the choices that would be expensive to undo later."],
  ],
};

const recap = recapScene(
  [
    "**Clarify** scope and targets first",
    "Estimate only what **changes a decision**",
    "API and data, then the **simplest design**",
    "Go deep on the **2–3 hardest problems**",
    "**Drive**, with numbers and reasons",
  ],
  [
    "Clarify the scope and the targets first.",
    "Estimate only what changes a decision.",
    "Sketch the API and the data, then the simplest design that works.",
    "Go deep on the two or three hardest problems.",
    "And drive the conversation, with numbers and reasons.",
  ],
  "Now try the practice questions at the end of this lesson, and answer them out loud.",
);

const spec: ExplainerSpec = {
  slug: "interview-framework",
  title: "The Interview Framework",
  subtitle: "Drive the conversation",
  scenes: [intro, flow, scope, design, deep, signals, recap],
};

export default spec;
