import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * From pilot to production: why pilots stall, a test set from real cases, gates agreed in advance, stages,
 * adoption and trust, quality that drifts after launch, proving value, and handing over.
 */

const intro = introScene(
  "From Pilot to Production",
  "why great demos stall",
  "Real test cases · gates · stages · trust · handover",
  "🎬 🧪 🚦 🏁",
  [
    [0.4, "From pilot to production, explained in about three and a half minutes."],
    [5, "The demo was a success. Three months later, nobody uses it. Here's why, and how to avoid it."],
  ],
);

const stall: Scene = {
  id: "stall",
  title: "Why good pilots stall",
  dur: 28,
  actors: [
    ...[
      ["easy demo questions", "real users ask unclear ones, with typos"],
      ["no starting number", "nobody can say whether it helped"],
      ["a separate tab", "busy people go back to old habits"],
      ["nobody owns it later", "policies change, answers go wrong"],
    ].flatMap(([a, b], k) => [
      chip(`c${k}`, 60, 90 + k * 95, 420, a, "bad", { size: 25, keys: enter(0.8 + k * 5) }),
      para(`p${k}`, 520, 100 + k * 95, 700, b, 25, { keys: enter(2.2 + k * 5) }),
    ]),
    para("n", 60, 490, 1160, "None of these is about the model. All four can be planned for.", 26, { tone: "ok", keys: enter(21.5) }),
  ],
  say: [
    [0.3, "First, the demo used easy questions. Real users write unclear ones, with typos."],
    [5.8, "Second, nobody measured the starting point, so nobody can say whether it helped."],
    [10.8, "Third, it lives in a separate tab, and busy people go back to what they know."],
    [15.8, "And fourth, nobody owns it after you leave. The policies change, and the answers go wrong."],
    [21.5, "None of these is about the model, and you can plan for all four."],
  ],
};

const testset: Scene = {
  id: "testset",
  title: "Test with real cases",
  dur: 32,
  actors: [
    box("d", 60, 90, 360, 110, "Demo questions", { size: 26, sub: "score: 95%", tone: "warn", keys: enter(0.5) }),
    box("r", 460, 90, 360, 110, "Real chats", { size: 26, sub: "score: 71%", tone: "bad", keys: [...enter(3), at(3, { glow: true }), at(8, { glow: false })] }),
    para("sm", 860, 105, 360, "Same assistant.\nWhich number do you trust?", 24, { keys: enter(5) }),
    ...["common", "rare but risky", "no answer exists", "not allowed to see"].map((t, k) => chip(`k${k}`, 60 + k * 295, 265, 275, t, k > 1 ? "warn" : "info", { size: 22, keys: enter(12 + k * 1.4) })),
    chip("n1", 60, 375, 760, "90% of 50 cases: really about 82% to 98%", "warn", { size: 24, keys: enter(20) }),
    chip("n2", 60, 460, 760, "90% of 200 cases: about 86% to 94%", "ok", { size: 24, keys: enter(24) }),
    para("n", 870, 380, 350, "Every reported bad answer joins the set.", 24, { keys: enter(27.5) }),
  ],
  say: [
    [0.3, "Here's one assistant with two scores. Ninety-five percent on questions the team wrote, and seventy-one on real chats."],
    [8, "So build your test set from a hundred to two hundred real cases."],
    [12, "Mix common questions, risky ones, some with no answer, and some that this user isn't allowed to see."],
    [20, "Small sets are noisy. Ninety percent of fifty cases could really be anything from eighty-two to ninety-eight."],
    [24, "Two hundred cases give you a much clearer answer."],
    [27.5, "And add every bad answer that users report, so the same mistake can't come back quietly."],
  ],
};

const gate: Scene = {
  id: "gate",
  title: "Gates and stages",
  dur: 34,
  actors: [
    ...["20 users", "10%", "50%", "100%"].map((t, k) => box(`s${k}`, 60 + k * 310, 110, 210, 90, t, { size: 28, tone: k === 3 ? "ok" : "info", keys: enter(0.5 + k * 2.2) })),
    ...[0, 1, 2].map((k) => arrow(`a${k}`, 270 + k * 310, 155, 370 + k * 310, 155, { text: "gate", tone: "warn", keys: drawIn(1.8 + k * 2.2, 0.5) })),
    chip("g1", 60, 265, 620, "85% of real cases pass", "ok", { size: 24, keys: enter(11) }),
    chip("g2", 60, 350, 620, "zero permission leaks", "bad", { size: 24, keys: enter(13.5) }),
    chip("g3", 60, 435, 620, "score drops? Step back a stage first", "warn", { size: 24, keys: enter(24) }),
    para("n", 740, 270, 480, "Agree on the bar **before** you see the result. Then an early launch is a talk about a number, not an opinion.", 25, { keys: enter(17.5) }),
    para("o", 740, 440, 480, "And give the customer an **off switch**.", 25, { keys: enter(28.5) }),
  ],
  say: [
    [0.3, "Then grow in stages. Twenty users, ten percent, half, and everyone. Between two stages, there's a gate."],
    [11, "For example, eighty-five percent of real cases must pass, with zero permission leaks. Some failures are never acceptable, whatever the average."],
    [17.5, "Agree on that bar before you see any results. When an executive wants to launch early, you talk about a number, not an opinion."],
    [24, "If quality drops, step back a stage first, and investigate second."],
    [28.5, "And give the customer an off switch they can use without calling you."],
  ],
};

const trust: Scene = {
  id: "trust",
  title: "Trust: slow up, fast down",
  dur: 30,
  actors: [
    box("t", 60, 90, 420, 110, "Inside their tool", { size: 27, sub: "no extra tab, no extra login", tone: "ok", keys: enter(0.5) }),
    box("s", 510, 90, 340, 110, "Show the source", { size: 27, sub: "checking takes seconds", tone: "ok", keys: enter(5.5) }),
    box("c", 880, 90, 340, 110, "Find a champion", { size: 27, sub: "a respected colleague", tone: "ok", keys: enter(10) }),
    arrow("u1", 60, 430, 560, 320, { tone: "ok", keys: drawIn(14.5, 2.5) }),
    para("ul", 60, 310, 380, "trust, week by week", 24, { tone: "ok", keys: enter(15) }),
    arrow("dn", 560, 320, 640, 470, { tone: "bad", keys: drawIn(18.5, 0.4) }),
    para("dl", 660, 400, 560, "a few bad answers in week one can cost you **months**", 26, { tone: "bad", keys: enter(19) }),
    para("n", 660, 310, 560, "So start narrow, and start good.", 26, { keys: enter(24) }),
  ],
  say: [
    [0.3, "Quality isn't enough. People have to use it. So put it inside the tool they already work in."],
    [5.5, "Show the source next to each answer. People trust what they can check."],
    [10, "And find a respected colleague who helps the others."],
    [14.5, "Trust grows slowly, week by week."],
    [18.5, "And it falls fast. A few bad answers at the start can cost you months."],
    [24, "That's why you begin with a narrow topic, and do it well."],
  ],
};

const drift: Scene = {
  id: "drift",
  title: "After launch",
  dur: 30,
  actors: [
    box("p", 60, 90, 360, 100, "A policy changes", { size: 26, tone: "warn", keys: enter(2) }),
    box("m", 60, 220, 360, 100, "A new model arrives", { size: 26, tone: "warn", keys: enter(9.5) }),
    box("q", 860, 155, 360, 100, "Quality falls", { size: 28, sub: "with no code change", tone: "bad", keys: enter(4) }),
    arrow("a1", 420, 140, 860, 190, { keys: drawIn(3.5) }),
    arrow("a2", 420, 270, 860, 225, { keys: drawIn(10.5) }),
    chip("o", 60, 380, 560, "name a content owner", "ok", { size: 25, keys: enter(6.5) }),
    chip("v", 60, 460, 560, "fix the model version, test, then switch", "ok", { size: 25, keys: enter(13) }),
    chip("r", 660, 380, 560, "read 20 real cases every week", "ok", { size: 25, keys: enter(19) }),
    para("n", 660, 460, 560, "A dashboard won't show you a **polite answer that's wrong**.", 24, { keys: enter(22) }),
  ],
  say: [
    [0.3, "After the launch, the world keeps changing while your prompt stays the same. A policy is updated, and the answers are suddenly wrong."],
    [6.5, "So name one person who owns the content."],
    [9.5, "A new model can also change the behaviour, even when it's better in general. Fix the version, test it on your own cases, then switch."],
    [19, "And read twenty real cases yourself, every week. A dashboard won't show you a polite answer that's wrong."],
  ],
};

const value: Scene = {
  id: "value",
  title: "Prove it, then leave",
  dur: 32,
  actors: [
    box("a", 60, 100, 300, 100, "18,000", { size: 34, sub: "chats a day", tone: "info", keys: enter(1.5) }),
    para("x", 385, 125, 50, "×", 40, { keys: enter(3) }),
    box("b", 440, 100, 300, 100, "1.5 min", { size: 34, sub: "saved per chat", tone: "info", keys: enter(3.4) }),
    para("e", 765, 125, 50, "=", 40, { keys: enter(5.5) }),
    box("c", 820, 100, 400, 100, "450 hours a day", { size: 34, sub: "minus what it costs to run", tone: "ok", keys: [...enter(6), at(6, { glow: true }), at(11, { glow: false })] }),
    para("n", 60, 240, 1160, "Be careful: saved minutes are money only if the team **handles more work** or the queue gets shorter.", 24, { tone: "warn", keys: enter(11) }),
    ...[["service", "one owner"], ["content", "the one everybody forgets"], ["test set", "one owner"]].map(([t, u], k) => box(`o${k}`, 60 + k * 395, 330, 370, 100, `Who owns the ${t}?`, { size: 24, sub: u, tone: k === 1 ? "warn" : "info", keys: enter(17 + k * 1.5) })),
    chip("w", 60, 490, 760, "practice week: they run it, you only watch", "ok", { size: 24, keys: enter(24.5) }),
  ],
  say: [
    [0.3, "Prove the value in the customer's units. Eighteen thousand chats a day, one and a half minutes saved on each, is four hundred and fifty hours a day."],
    [11, "But be careful with claims. Saved minutes only become money if the team handles more work, or the queue gets shorter."],
    [17, "Then prepare to leave. Name an owner for the service, the content and the test set."],
    [24.5, "And do a practice week. They run it, and you only watch. What they ask you is what's missing from your notes."],
  ],
};

const recap = recapScene(
  [
    "Test on **real cases**, not demo questions",
    "Agree on the **gate** before the result",
    "Grow in **stages**, and step back early",
    "Put it in **their tool**, and show sources",
    "**Name a content owner** before you leave",
  ],
  [
    "Test on real cases, not on demo questions.",
    "Agree on the gate before you see the result.",
    "Grow in stages, and step back early.",
    "Put it inside their tool, and show the sources.",
    "And name a content owner before you leave.",
  ],
  "Now open the rollout playground in this lesson, and launch to everyone on day one. Then compare it with the careful rollout.",
);

const spec: ExplainerSpec = {
  slug: "fde-pilot-to-production",
  title: "From Pilot to Production",
  subtitle: "why great demos stall",
  scenes: [intro, stall, testset, gate, trust, drift, value, recap],
};

export default spec;
