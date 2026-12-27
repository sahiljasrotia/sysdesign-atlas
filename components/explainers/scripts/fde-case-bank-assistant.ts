import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * A full FDE case at the invented Harbor Bank: request, discovery, version one, design, numbers, the pilot that
 * goes wrong, rollout and result, and presenting it in an interview.
 */

const intro = introScene(
  "A Bank Support Assistant",
  "one full FDE case study",
  "Discovery · version one · design · pilot · rollout",
  "🏦 💬 🧠 📈",
  [
    [0.4, "One full case study for a Forward Deployed Engineer, in about four minutes."],
    [5, "The bank and its numbers are invented, but the problems are the ones you'll meet."],
  ],
);

const request: Scene = {
  id: "request",
  title: "The request, and the problem",
  dur: 34,
  actors: [
    emo("m", 60, 85, "🧑‍💼", 64, { keys: enter(0.3) }),
    box("q", 190, 85, 620, 90, "“We want a chatbot. In three months?”", { size: 26, tone: "warn", keys: enter(0.6) }),
    para("f", 860, 85, 360, "400 agents\n18,000 chats a day\n9 minutes each", 24, { keys: enter(4) }),
    ...([["read 2", 2, "ghost"], ["search 4 min", 4, "bad"], ["write 2", 2, "ghost"], ["1", 1, "ghost"]] as [string, number, "ghost" | "bad"][]).map(([t, m, tone], k, all) => {
      const before = all.slice(0, k).reduce((a, b) => a + b[1], 0);
      return box(`b${k}`, 60 + before * 84, 230, m * 84 - 6, 75, t, { size: 22, tone, keys: k === 1 ? [...enter(10.6), at(13, { glow: true })] : enter(10 + k * 0.6) });
    }),
    para("p", 860, 235, 360, "6,000 policy files.\nOnly 1,900 are current.", 24, { tone: "bad", keys: enter(17) }),
    chip("c", 60, 360, 750, "compliance: no automatic answers to customers yet", "warn", { size: 23, keys: enter(22) }),
    box("r", 60, 455, 1160, 85, "Agents lose 4 minutes a chat finding the policy, and sometimes find an old one.", { size: 25, tone: "ok", keys: enter(27) }),
  ],
  say: [
    [0.3, "The head of support at Harbor Bank wants a chatbot, live in three months."],
    [4, "They have four hundred agents, and eighteen thousand chats a day."],
    [10, "You sit next to three agents for a morning. In a nine-minute chat, they spend four minutes searching for the right policy."],
    [17, "And of six thousand policy files, only about nineteen hundred are current. The old ones still show up."],
    [22, "Compliance also says: no automatic answers to customers in the first version."],
    [27, "Now you can say the real problem in one sentence, and the head of support agrees."],
  ],
};

const v1: Scene = {
  id: "v1",
  title: "Version one",
  dur: 30,
  actors: [
    box("a", 60, 90, 560, 120, "Policy + draft reply", { size: 29, sub: "inside the agent desktop, with sources", tone: "ok", keys: enter(0.5) }),
    chip("t", 60, 245, 560, "cards and refunds: 40% of chats", "info", { size: 24, keys: enter(6) }),
    chip("u", 60, 325, 560, "one team of 20 agents", "info", { size: 24, keys: enter(8.5) }),
    chip("m", 660, 95, 560, "main number: 9 → 7.5 minutes", "ok", { size: 24, keys: enter(12) }),
    chip("g", 660, 175, 560, "guard: repeat contacts don't go up", "warn", { size: 24, keys: enter(15) }),
    chip("s", 660, 255, 560, "stop if under 3 in 10 are used", "bad", { size: 24, keys: enter(18.5) }),
    para("n", 60, 440, 1160, "“The chatbot is still possible. **This is its first half**, and it pays for itself.”", 28, { keys: enter(23) }),
  ],
  say: [
    [0.3, "Version one shows the right policy and a draft reply, inside the tool the agents already use. The agent checks it, and sends it."],
    [6, "Only two topics, and only one team of twenty."],
    [12, "The main number is handling time. The guard number is customers who have to contact the bank again."],
    [18.5, "There's a stop rule too."],
    [23, "And you don't tell the customer they were wrong. You say, the chatbot is still possible, and this is its first half."],
  ],
};

const design: Scene = {
  id: "design",
  title: "The design",
  dur: 36,
  actors: [
    panel("z", 300, 75, 920, 340, "Bank's own cloud, EU region", { keys: enter(3) }),
    box("ag", 60, 230, 190, 90, "Agent", { size: 26, tone: "info", keys: enter(0.5) }),
    box("api", 340, 230, 210, 90, "Assistant", { size: 26, tone: "info", keys: enter(3.5) }),
    box("pf", 340, 125, 210, 75, "Permissions", { size: 23, tone: "warn", keys: enter(6) }),
    box("ix", 660, 125, 230, 75, "Current policies", { size: 23, tone: "ok", keys: enter(7.5) }),
    box("ps", 990, 125, 200, 75, "Policy system", { size: 22, tone: "ghost", keys: enter(12) }),
    box("ll", 660, 240, 230, 80, "Model", { size: 26, sub: "drafts from sources", tone: "a", keys: enter(16.5) }),
    box("ru", 340, 335, 210, 65, "Rules", { size: 23, tone: "bad", keys: enter(22) }),
    arrow("a1", 250, 275, 340, 275, { keys: drawIn(3.6, 0.4) }),
    arrow("a2", 445, 230, 445, 200, { keys: drawIn(6.3, 0.3) }),
    arrow("a3", 550, 162, 660, 162, { keys: drawIn(7.8, 0.5) }),
    arrow("a4", 990, 162, 890, 162, { keys: drawIn(12.5, 0.5) }),
    arrow("a5", 550, 280, 660, 280, { keys: drawIn(16.8, 0.5) }),
    arrow("a6", 445, 320, 445, 335, { keys: drawIn(22.2, 0.3) }),
    para("sy", 915, 240, 290, "on every change, plus a nightly check", 21, { tone: "ghost", keys: enter(13) }),
    chip("rt", 60, 450, 760, "“refunds above €500 need a supervisor” is code", "bad", { size: 24, keys: enter(23) }),
    chip("au", 60, 530, 760, "audit: question, sources, draft, what was sent", "info", { size: 24, keys: enter(29) }),
  ],
  say: [
    [0.3, "Here's the design. Everything runs in the bank's own cloud account, in the European Union."],
    [6, "First a permission check, then a search over current policies only. Cleaning up that content helps more than any choice of model."],
    [12, "The index is updated whenever a policy changes, plus a nightly check for deleted ones."],
    [16.5, "The model writes a draft using only the passages that were found. If nothing fits, it says so."],
    [22, "Limits are plain rules in code. The model never decides who gets a refund."],
    [29, "And everything is logged for the auditors."],
  ],
};

const numbers: Scene = {
  id: "numbers",
  title: "The numbers",
  dur: 32,
  actors: [
    code("c", 60, 85, 760, 135, "18,000 chats / 10 h     → 0.5 per second\npeak ×2, 3 drafts each  → 3 model calls/s\n4,300 tokens per call   → 775,000 per minute", { size: 23, keys: enter(0.5) }),
    para("q", 870, 95, 350, "Ask for this quota in **week two**, not at launch.", 25, { tone: "warn", keys: enter(12) }),
    box("co", 60, 290, 360, 110, "≈ $900 a day", { size: 30, sub: "model cost, example prices", tone: "bad", keys: enter(16) }),
    box("va", 460, 290, 360, 110, "≈ $11,000 a day", { size: 30, sub: "450 hours at $25", tone: "ok", keys: enter(20) }),
    para("n", 870, 295, 350, "Only if the saved time is **really used** for other work.", 24, { keys: enter(24.5) }),
  ],
  say: [
    [0.3, "Now the numbers. Eighteen thousand chats in ten hours is one every two seconds."],
    [5.5, "Double it for the peak, with three drafts per chat, and you get three model calls a second. That's about seven hundred and seventy-five thousand tokens a minute."],
    [12, "Ask for that quota in week two, not on launch day."],
    [16, "With our example prices, the model costs about nine hundred dollars a day."],
    [20, "The saved time is worth about eleven thousand, if it's really used for other work."],
  ],
};

const wrong: Scene = {
  id: "wrong",
  title: "The pilot goes wrong",
  dur: 36,
  actors: [
    box("a", 60, 90, 270, 100, "95%", { size: 38, sub: "on the demo set", tone: "ok", keys: enter(0.5) }),
    box("b", 360, 90, 270, 100, "22%", { size: 38, sub: "of drafts are used", tone: "bad", keys: [...enter(3), at(3, { glow: true }), at(8, { glow: false })] }),
    para("r", 690, 100, 530, "Read **50 ignored drafts** together with two agents.", 26, { keys: enter(8) }),
    chip("c0", 60, 245, 570, "two questions in one message (18)", "warn", { size: 23, keys: enter(12.5) }),
    chip("c1", 60, 325, 570, "the bank's own short forms (15)", "warn", { size: 23, keys: enter(15.5) }),
    chip("c2", 60, 405, 570, "the panel loads too late (9)", "warn", { size: 23, keys: enter(18.5) }),
    chip("f0", 690, 245, 530, "split the message", "ok", { size: 23, keys: enter(22) }),
    chip("f1", 690, 325, 530, "add the bank's glossary", "ok", { size: 23, keys: enter(23.2) }),
    chip("f2", 690, 405, 530, "search when the chat opens", "ok", { size: 23, keys: enter(24.4) }),
    para("n", 60, 500, 1160, "Score on **real** chats: 71% → **88%**.   Drafts used: 22% → **61%**.", 28, { tone: "ok", keys: enter(28.5) }),
  ],
  say: [
    [0.3, "Week six. The demo set scores ninety-five percent, but agents use only twenty-two percent of the drafts."],
    [8, "Don't guess. Read fifty ignored drafts together with two agents."],
    [12.5, "Some messages held two questions. Some used the bank's own short forms. And sometimes the panel loaded after the agent had already found the policy."],
    [22, "Three causes, and three simple fixes."],
    [28.5, "The honest score on real chats was seventy-one percent. Two weeks later it's eighty-eight, and use has almost tripled."],
  ],
};

const rollout: Scene = {
  id: "rollout",
  title: "Rollout and result",
  dur: 32,
  actors: [
    ...["20", "40", "200", "400"].map((t, k) => box(`s${k}`, 60 + k * 230, 95, 170, 85, t, { size: 32, tone: k === 3 ? "ok" : "info", keys: enter(0.5 + k * 1.4) })),
    ...[0, 1, 2].map((k) => arrow(`a${k}`, 230 + k * 230, 137, 290 + k * 230, 137, { keys: drawIn(1.4 + k * 1.4, 0.4) })),
    para("l", 980, 105, 240, "agents, about a week per step", 22, { tone: "ghost", keys: enter(5) }),
    chip("x", 60, 240, 720, "at 200: a new card fee, nobody updated the policy", "bad", { size: 23, keys: enter(8) }),
    chip("y", 60, 325, 720, "step back in 5 minutes, name content owners", "ok", { size: 23, keys: enter(12.5) }),
    box("r", 60, 430, 460, 105, "9.0 → 7.6 minutes", { size: 31, sub: "target was 7.5", tone: "ok", keys: enter(18) }),
    para("n", 570, 435, 650, "Repeat contacts unchanged. Slightly short of the target, **and you say so**.", 26, { keys: enter(22) }),
    para("h", 830, 245, 390, "Two bank engineers run it **alone for two weeks** before you leave.", 24, { keys: enter(26) }),
  ],
  say: [
    [0.3, "Then you grow, one step a week, and only when the gate is open."],
    [8, "At two hundred agents, a new card fee goes live, and nobody updated the policy. Wrong drafts appear within an hour."],
    [12.5, "You step back in five minutes, and every policy team gets a content owner."],
    [18, "After three months, handling time is down from nine minutes to seven point six."],
    [22, "That's slightly short of the target, and you say so plainly."],
    [26, "Before you leave, two of the bank's engineers run it alone for two weeks."],
  ],
};

const present: Scene = {
  id: "present",
  title: "Telling it in an interview",
  dur: 30,
  actors: [
    box("a", 60, 90, 1160, 120, "One minute first", { size: 28, sub: "problem → version one → the gate → the result", tone: "info", keys: enter(0.5) }),
    chip("b", 60, 255, 760, "“Scoping, architecture or rollout: which is useful?”", "ok", { size: 23, keys: enter(8) }),
    chip("c", 60, 345, 760, "“Now there's no internet.” What stays, what changes?", "warn", { size: 23, keys: enter(13) }),
    chip("d", 60, 435, 760, "“Next time, I'd read 50 real chats first.”", "ok", { size: 23, keys: enter(22) }),
    para("n", 870, 340, 350, "The interface stays. The model moves onto their GPUs. Updates become bundles.", 23, { keys: enter(16) }),
  ],
  say: [
    [0.3, "In an interview, tell the whole story in one minute first."],
    [8, "Then let them choose where to go deeper."],
    [13, "Expect a change, for example, a data centre with no internet. Say what stays: the interface. And what changes: the model runs on their hardware, and updates come as bundles."],
    [22, "And say what you'd do differently. Here, read fifty real chats before building the first test set."],
  ],
};

const recap = recapScene(
  [
    "A chatbot request, a **search problem**",
    "**Current content** matters more than the model",
    "**Rules** for limits, a **person** presses send",
    "Real chats: 95% was really **71%**",
    "Report the honest result: **7.6, not 7.5**",
  ],
  [
    "They asked for a chatbot, but the problem was search.",
    "Clean, current content mattered more than the model.",
    "Rules set the limits, and a person presses send.",
    "Real chats showed that ninety-five percent was really seventy-one.",
    "And the honest result builds more trust than a perfect one.",
  ],
  "Now open the rollout playground in this lesson, and run this pilot yourself.",
);

const spec: ExplainerSpec = {
  slug: "fde-case-bank-assistant",
  title: "A Support Assistant for a Bank",
  subtitle: "one full FDE case study",
  scenes: [intro, request, v1, design, numbers, wrong, rollout, present, recap],
};

export default spec;
