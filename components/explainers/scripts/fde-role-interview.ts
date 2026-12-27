import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * The Forward Deployed Engineer role from zero: what the job is, one deployment from start to end, how it
 * differs from similar roles, the interview rounds, what interviewers look for, and how to tell your stories.
 */

const intro = introScene(
  "Forward Deployed Engineer",
  "the role and the interview",
  "The job · similar roles · interview rounds · your stories",
  "🤝 🧭 🛠️ 🎤",
  [
    [0.4, "The Forward Deployed Engineer, or FDE, explained from zero in about three and a half minutes."],
    [5, "What the job is, how the interview works, and how to use the experience you already have."],
  ],
);

const job: Scene = {
  id: "job",
  title: "The job in one picture",
  dur: 32,
  actors: [
    box("c", 60, 130, 300, 120, "Customer", { sub: "knows the business", tone: "info", keys: enter(0.3) }),
    box("p", 920, 130, 300, 120, "Product team", { sub: "knows the product", tone: "c", keys: enter(5) }),
    box("f", 490, 130, 300, 120, "You: the FDE", { sub: "understands both", tone: "ok", keys: [...enter(10), at(10, { glow: true }), at(16, { glow: false })] }),
    arrow("a1", 490, 190, 360, 190, { keys: drawIn(11) }),
    arrow("a2", 790, 190, 920, 190, { keys: drawIn(12) }),
    chip("d", 60, 340, 560, "a finished demo: not done", "bad", { size: 24, keys: enter(18) }),
    chip("u", 60, 430, 560, "used every day + a number moved: done", "ok", { size: 24, keys: enter(23) }),
    para("n", 680, 345, 540, "You write **production code**, in the customer's world: their data, their login, their rules.", 24, { keys: enter(14) }),
  ],
  say: [
    [0.3, "A big customer knows its own business, but not your product."],
    [5, "The product team knows the product, but not that customer's old systems, odd data and strict rules."],
    [10, "The Forward Deployed Engineer stands in the middle. You work with one customer at a time, and you write production code in their world."],
    [18, "A finished demo doesn't count as done."],
    [23, "You're done when people use it every day, and a number they care about has moved."],
  ],
};

const STEPS = ["Discover", "Scope", "Build", "Pilot", "Production", "Hand over"];
const line: Scene = {
  id: "line",
  title: "One deployment, start to end",
  dur: 30,
  actors: [
    ...STEPS.map((t, k) => box(`s${k}`, 50 + k * 200, 130, 170, 90, t, { size: 23, tone: k === 0 || k === 5 ? "ok" : "info", keys: enter(0.3 + k * 2.4) })),
    ...STEPS.slice(1).map((_, k) => arrow(`a${k}`, 220 + k * 200, 175, 250 + k * 200, 175, { keys: drawIn(1.8 + k * 2.4, 0.4) })),
    arrow("back1", 1135, 220, 1135, 330, { tone: "warn", keys: drawIn(18, 0.5) }),
    box("prod", 790, 330, 430, 100, "Your product team", { size: 26, sub: "builds it once, for every customer", tone: "c", keys: enter(18.5) }),
    para("n", 60, 335, 660, "Three customers need the same connector? It should become a **product feature**, not a third copy.", 25, { keys: enter(21) }),
  ],
  say: [
    [0.3, "You own the whole line. Discover the real problem, and agree on a small first version."],
    [6, "Build it inside their environment, and test it with a few real users."],
    [11, "Then take it to production, and hand it over to their team."],
    [18, "And you bring back what you learned."],
    [21, "If three customers need the same connector, your product team should build it once, properly."],
  ],
};

const ROLES: [string, string, string][] = [
  ["Backend engineer", "builds one product for many customers", "the product"],
  ["Solutions architect", "designs and advises, others often build", "the design"],
  ["Consultant", "delivers advice or a project", "the project"],
  ["FDE", "builds it and stays until it works", "that customer's result"],
];
const roles: Scene = {
  id: "roles",
  title: "FDE vs similar roles",
  dur: 30,
  actors: [
    para("h1", 340, 75, 520, "what they do", 21, { tone: "ghost", keys: enter(0.3) }),
    para("h2", 900, 75, 320, "judged on", 21, { tone: "ghost", keys: enter(0.3) }),
    ...ROLES.flatMap(([r, w, j], k) => [
      box(`r${k}`, 60, 115 + k * 95, 250, 76, r, { size: 23, tone: k === 3 ? "ok" : "ghost", keys: k === 3 ? [...enter(16.5), at(17, { glow: true })] : enter(0.8 + k * 5) }),
      para(`w${k}`, 340, 137 + k * 95, 540, w, 24, { keys: enter(1.2 + k * 5) }),
      para(`j${k}`, 900, 137 + k * 95, 320, `**${j}**`, 24, { tone: k === 3 ? "ok" : "none", keys: enter(1.6 + k * 5) }),
    ]),
    para("n", 60, 520, 1160, "Titles aren't used consistently. Ask: who writes the production code, and who owns the outcome?", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "A backend engineer builds one product for many customers, and is judged on that product."],
    [5.6, "A solutions architect designs and advises, but somebody else often builds it."],
    [10.8, "A consultant usually delivers advice, or a project."],
    [16, "An FDE builds it, stays until it works, and is judged on that customer's result."],
    [23, "Job titles vary, so read the duties. Who writes the production code, and who owns the outcome?"],
  ],
};

const rounds: Scene = {
  id: "rounds",
  title: "The interview rounds",
  dur: 34,
  actors: [
    chip("r0", 60, 80, 540, "1 · Customer case: a vague problem", "warn", { size: 23, keys: [...enter(5), at(5, { glow: true }), at(11, { glow: false })] }),
    chip("r1", 60, 165, 540, "2 · Practical coding: messy data", "info", { size: 23, keys: enter(11) }),
    chip("r2", 60, 250, 540, "3 · AI design: often RAG or an agent", "info", { size: 23, keys: enter(16) }),
    chip("r3", 60, 335, 540, "4 · Behavioural: difficult customers", "info", { size: 23, keys: enter(21) }),
    chip("r4", 60, 420, 540, "+ maybe a take-home or presentation", "ghost", { size: 23, keys: enter(25) }),
    para("n0", 660, 90, 560, "The most different from a normal software loop.", 24, { tone: "warn", keys: enter(7) }),
    para("n1", 660, 175, 560, "Closer to real work than to puzzles.", 24, { keys: enter(13) }),
    para("n2", 660, 260, 560, "With private data, permissions and their cloud.", 24, { keys: enter(18) }),
    para("n4", 60, 515, 1160, "Companies rarely publish the exact process. **Ask your recruiter for the rounds.**", 25, { keys: enter(0.5) }),
  ],
  say: [
    [0.3, "Companies rarely publish their exact interview process, so ask your recruiter. These types come up most often."],
    [5, "A customer case: you get a vague problem, and turn it into a plan. This is the round that surprises most engineers."],
    [11, "Practical coding: clean messy data, call an API, or fix a bug in code you didn't write."],
    [16, "AI system design, often a document assistant or an agent, with the customer's limits added."],
    [21, "And behavioural questions about difficult customers, unclear goals and saying no."],
    [25, "Some companies add a take-home project or a presentation."],
  ],
};

const signals: Scene = {
  id: "signals",
  title: "What interviewers look for",
  dur: 30,
  actors: [
    para("h1", 60, 80, 560, "weak", 23, { tone: "bad", keys: enter(0.3) }),
    para("h2", 660, 80, 560, "strong", 23, { tone: "ok", keys: enter(0.3) }),
    ...[
      ["starts drawing boxes", "asks about users, data, success"],
      ["'the support department'", "'an agent answering a card question'"],
      ["promises everything", "says what version one leaves out"],
      ["hides the risk", "says how to test it in week one"],
    ].flatMap(([a, b], k) => [
      chip(`b${k}`, 60, 125 + k * 100, 540, a, "bad", { size: 23, keys: enter(1 + k * 6) }),
      chip(`g${k}`, 660, 125 + k * 100, 560, b, "ok", { size: 23, keys: enter(3 + k * 6) }),
    ]),
  ],
  say: [
    [0.3, "Weak candidates start drawing boxes. Strong candidates first ask about users, data and success."],
    [6.6, "They name one real person with one decision, not a whole department."],
    [12.6, "They cut the scope, and can explain why leaving something out is safe."],
    [18.6, "And they're honest about risk. They say what might fail, and how to find out in the first week."],
  ],
};

const STORY = ["the person", "what you asked", "what you left out", "what you built", "what changed", "do differently"];
const stories: Scene = {
  id: "stories",
  title: "Your backend stories count",
  dur: 28,
  actors: [
    ...STORY.map((t, k) => box(`s${k}`, 60 + (k % 3) * 395, 90 + Math.floor(k / 3) * 135, 365, 100, `${k + 1}. ${t}`, { size: 26, tone: k === 4 ? "ok" : "info", keys: enter(6 + k * 1.8) })),
    para("n", 60, 390, 1160, "A difficult partner integration, a migration, an incident you explained to the business: these are FDE stories already.", 25, { keys: enter(0.4) }),
    para("g", 60, 490, 1160, "Never built with LLMs? Build one small RAG app with real documents, and talk about **what broke**.", 25, { tone: "warn", keys: enter(20) }),
  ],
  say: [
    [0.3, "You probably have good stories already: a difficult integration, a migration, an incident you explained to the business."],
    [6, "Tell each one in the same order. The person with the problem, what you asked, and what you left out."],
    [12, "Then what you built, the number that changed, and what you'd do differently."],
    [20, "If you've never built with language models, make one small app with real documents, and talk honestly about what broke."],
  ],
};

const recap = recapScene(
  [
    "One customer, production code, **their world**",
    "Done = **used daily** and a number has moved",
    "Repeated custom work becomes a **product feature**",
    "The **customer case** is the round to practise most",
    "**Ask before you build**, and cut scope clearly",
  ],
  [
    "An FDE writes production code for one customer, in that customer's world.",
    "The work is done when people use it daily, and a number has moved.",
    "Work that repeats should become part of the product.",
    "Practise the customer case more than any other round.",
    "And always ask before you build.",
  ],
  "Next, the lesson on breaking down a vague problem, where you can practise a real customer meeting.",
);

const spec: ExplainerSpec = {
  slug: "fde-role-interview",
  title: "The Forward Deployed Engineer",
  subtitle: "the role and the interview",
  scenes: [intro, job, line, roles, rounds, signals, stories, recap],
};

export default spec;
