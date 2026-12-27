import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Turning a vague customer request into a small plan: six opening questions, minutes per step, checking the data,
 * rules / model / person, cutting to version one, the two numbers and a stop rule, and running the interview round.
 */

const intro = introScene(
  "A Vague Customer Problem",
  "from 'we want AI' to a plan",
  "Six questions · one user · real data · version one",
  "❓ 🔍 ✂️ 🎯",
  [
    [0.4, "How to break down a vague customer problem, in about three and a half minutes."],
    [5, "This is the skill that Forward Deployed Engineers use on day one, and it's a full interview round."],
  ],
);

const vague: Scene = {
  id: "vague",
  title: "They describe a solution",
  dur: 26,
  actors: [
    emo("m", 60, 90, "🧑‍💼", 72, { keys: enter(0.3) }),
    box("q", 200, 90, 460, 100, "“We want an AI chatbot.”", { size: 28, tone: "warn", keys: enter(0.6) }),
    arrow("a", 430, 190, 430, 310, { text: "", keys: drawIn(6) }),
    box("p", 200, 310, 460, 110, "The real problem", { size: 28, sub: "agents can't find the right policy", tone: "ok", keys: enter(7) }),
    chip("x", 740, 100, 480, "build the first thing they say", "bad", { size: 23, keys: enter(13) }),
    chip("y", 740, 320, 480, "find the problem behind it", "ok", { size: 23, keys: enter(18.5) }),
    para("n", 740, 180, 480, "Three months on a chatbot, when search was broken.", 22, { tone: "ghost", keys: enter(14.5) }),
  ],
  say: [
    [0.3, "Customers often describe a solution, such as a chatbot, because that's what they've seen."],
    [6, "Your job is to find the problem behind it. Perhaps their agents just can't find the right policy."],
    [13, "Building the first thing they say is the most expensive mistake in this job."],
    [18.5, "In an interview, the vague sentence is the test. Do you ask, or do you start drawing?"],
  ],
};

const QS: [string, string][] = [
  ["Who?", "one person, not a department"],
  ["Today?", "show me the last real case"],
  ["Cost?", "time, money or risk"],
  ["Data?", "20 real examples this week"],
  ["Danger?", "what if the answer is wrong?"],
  ["Done?", "what would success look like?"],
];
const six: Scene = {
  id: "six",
  title: "Six questions",
  dur: 34,
  actors: QS.map(([a, b], k) =>
    box(`q${k}`, 60 + (k % 3) * 395, 100 + Math.floor(k / 3) * 185, 370, 145, a, { size: 34, sub: b, tone: k === 4 ? "bad" : k === 5 ? "ok" : "info", keys: enter(4 + k * 4.6) }),
  ),
  say: [
    [0.3, "Six questions open almost any problem."],
    [4, "Who has it? Ask for a person, not a department."],
    [8.6, "What do they do today? Ask to see the last real case, step by step."],
    [13.2, "What does it cost them, in time, money or risk?"],
    [17.8, "What data exists? Ask to see twenty real examples this week."],
    [22.4, "How dangerous is a wrong answer? A bad film tip and a bad loan decision need very different designs."],
    [27, "And what would make them say, this is done, it worked?"],
  ],
};

const BAR: [string, number, "ghost" | "bad"][] = [["read 2", 2, "ghost"], ["search for the policy: 4 min", 4, "bad"], ["write 2", 2, "ghost"], ["close", 1, "ghost"]];
const minutes: Scene = {
  id: "minutes",
  title: "Put minutes on each step",
  dur: 28,
  actors: [
    para("h", 60, 85, 900, "One support chat: **9 minutes**", 28, { keys: enter(0.3) }),
    ...BAR.map(([t, m, tone], k) => {
      const before = BAR.slice(0, k).reduce((a, b) => a + b[1], 0);
      return box(`b${k}`, 60 + before * 128, 150, m * 128 - 8, 100, t, { size: 24, tone, keys: k === 1 ? [...enter(5 + k), at(13, { glow: true })] : enter(5 + k) });
    }),
    chip("no", 60, 330, 560, "start with a robot that writes everything", "bad", { size: 23, keys: enter(17) }),
    chip("yes", 60, 420, 560, "start with the search", "ok", { size: 23, keys: enter(19.5) }),
    para("n", 680, 335, 540, "Who will do **what differently** on Monday morning? If you can't say, keep asking.", 25, { keys: enter(23) }),
  ],
  say: [
    [0.3, "Now find one user and one decision. Take a support agent, handling one chat."],
    [5, "Write down the steps, and put minutes next to each. Two minutes reading, four searching, two writing, and one closing."],
    [13, "Now it's obvious. Searching is the slowest step."],
    [17, "So don't start with a robot that writes everything. Start with the search."],
    [23, "And ask yourself: who will do what differently on Monday morning?"],
  ],
};

const data: Scene = {
  id: "data",
  title: "Check the data first",
  dur: 28,
  actors: [
    box("s", 60, 90, 440, 100, "“It's all in SharePoint.”", { size: 27, tone: "warn", keys: enter(0.3) }),
    arrow("a1", 500, 120, 640, 110, { keys: drawIn(4) }),
    arrow("a2", 500, 165, 640, 215, { keys: drawIn(5.5) }),
    chip("g", 650, 85, 570, "300 clean pages?", "ok", { size: 25, keys: enter(4.3) }),
    chip("b", 650, 190, 570, "or 40,000 files, 4 versions of each?", "bad", { size: 25, keys: enter(5.8) }),
    ...["exists", "access", "correct", "up to date", "allowed"].map((t, k) => box(`c${k}`, 60 + k * 236, 310, 216, 80, `${t}?`, { size: 25, tone: "info", keys: enter(10.5 + k * 1.1) })),
    para("n", 60, 450, 1160, "Read **20 to 50 real cases by hand**. An hour of reading teaches more than a week of planning.", 25, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Next, look at the data before you design anything. 'It's all in SharePoint' can mean three hundred clean pages."],
    [5.6, "Or forty thousand files, with four versions of each."],
    [10, "Check five things. Does it exist, can you get access, is it correct, is it up to date, and are you allowed to use it?"],
    [18, "Then read twenty to fifty real cases by hand. It'll teach you more than a week of planning."],
  ],
};

const COLS: [string, string, "info" | "a" | "ok", string][] = [
  ["Rules", "clear, fixed logic", "info", "refunds over $500 need approval"],
  ["A model", "messy language, small mistakes are OK", "a", "find, summarise, draft"],
  ["A person", "mistakes are costly", "ok", "checks it and presses send"],
];
const parts: Scene = {
  id: "parts",
  title: "Rules, a model, or a person?",
  dur: 28,
  actors: [
    ...COLS.flatMap(([a, b, tone, ex], k) => [
      box(`c${k}`, 60 + k * 395, 90, 370, 150, a, { size: 32, sub: b, tone, keys: enter(0.8 + k * 5.5) }),
      para(`e${k}`, 70 + k * 395, 270, 350, ex, 24, { keys: enter(2.5 + k * 5.5) }),
    ]),
    chip("n", 60, 400, 760, "“This part doesn't need AI” is a strong signal", "ok", { size: 25, keys: enter(23) }),
  ],
  say: [
    [0.3, "Then decide who does each part. Use plain rules when the logic is clear and fixed. They're cheap and easy to explain."],
    [6.2, "Use a model for messy language, when a few mistakes can be handled. Finding, summarising and drafting."],
    [11.7, "Keep a person where a mistake is costly or can't be undone."],
    [17, "Most good first versions mix all three."],
    [23, "Saying that a part doesn't need AI is a strong sign in an interview, not a weak one."],
  ],
};

const v1: Scene = {
  id: "v1",
  title: "Version one, and two numbers",
  dur: 34,
  actors: [
    chip("a", 60, 80, 560, "fewer topics: cards and refunds only", "info", { size: 23, keys: enter(3) }),
    chip("b", 60, 160, 560, "fewer users: one team of 20", "info", { size: 23, keys: enter(5) }),
    chip("c", 60, 240, 560, "less automation: suggest, don't send", "info", { size: 23, keys: enter(7) }),
    chip("s", 60, 335, 560, "never cut: permissions, logs, off switch", "bad", { size: 23, keys: enter(10.5) }),
    box("m", 680, 80, 540, 100, "Main number", { size: 26, sub: "handling time: 9 → 7.5 minutes", tone: "ok", keys: enter(16) }),
    box("g", 680, 205, 540, 100, "Guard number", { size: 26, sub: "repeat contacts must not go up", tone: "warn", keys: enter(20.5) }),
    box("x", 680, 330, 540, 100, "Stop rule", { size: 26, sub: "under 3 in 10 used after 4 weeks: stop", tone: "bad", keys: enter(26) }),
    para("n", 60, 480, 1160, "Measure the **starting point** before you build, or nobody can prove it helped.", 25, { keys: enter(23.5) }),
  ],
  say: [
    [0.3, "Now cut it down to something small, real and useful. Fewer topics, fewer users, and less automation."],
    [10.5, "But never cut the safety parts: permissions, logging, and an off switch."],
    [16, "Agree on one main number the customer already cares about, such as handling time."],
    [20.5, "Add a guard number that must not get worse, and measure both before you build."],
    [26, "And write a stop rule. It shows confidence, and it protects both sides."],
  ],
};

const round: Scene = {
  id: "round",
  title: "In the interview",
  dur: 26,
  actors: [
    box("a", 60, 90, 360, 120, "1. Say it back", { size: 27, sub: "“Did I get that right?”", tone: "info", keys: enter(0.5) }),
    box("b", 460, 90, 360, 120, "2. A fact changes", { size: 27, sub: "“Half the data is missing.”", tone: "warn", keys: enter(7) }),
    box("c", 860, 90, 360, 120, "3. Week one", { size: 27, sub: "who, which examples, what demo", tone: "ok", keys: enter(17) }),
    arrow("a1", 420, 150, 460, 150, { keys: drawIn(6.5, 0.4) }),
    arrow("a2", 820, 150, 860, 150, { keys: drawIn(16.5, 0.4) }),
    chip("y", 60, 290, 760, "say what changes, and what stays the same", "ok", { size: 25, keys: enter(11) }),
    chip("n", 60, 380, 760, "don't defend the old plan", "bad", { size: 25, keys: enter(13.5) }),
  ],
  say: [
    [0.3, "In the interview, say the problem back in one sentence, and ask whether you got it right."],
    [7, "The interviewer may change a fact halfway. Half the data is missing, or legal says no."],
    [11.5, "Say what changes and what stays the same. Don't defend the old plan."],
    [17, "Finish with your first week: who you'd meet, which examples you'd read, and what you'd show on Friday."],
  ],
};

const recap = recapScene(
  [
    "**Who, Today, Cost, Data, Danger, Done**",
    "One user, one decision, **minutes per step**",
    "Look at **real data** before designing",
    "**Rules, a model and a person**, each where it fits",
    "Small version one, **two numbers**, a stop rule",
  ],
  [
    "Ask six questions: who, today, cost, data, danger, done.",
    "Find one user, one decision, and the slowest step.",
    "Read real data before you design.",
    "Mix rules, a model and a person.",
    "Then build a small version one, with two numbers and a stop rule.",
  ],
  "Now open the discovery playground in this lesson. You have thirty minutes with a customer. Choose your questions well.",
);

const spec: ExplainerSpec = {
  slug: "fde-problem-decomposition",
  title: "Breaking Down a Vague Customer Problem",
  subtitle: "from 'we want AI' to a plan",
  scenes: [intro, vague, six, minutes, data, parts, v1, round, recap],
};

export default spec;
