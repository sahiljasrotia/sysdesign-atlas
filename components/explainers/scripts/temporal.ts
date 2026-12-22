import { enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Temporal and durable execution, explained from zero: the hand-rolled status-column plumbing it
 * replaces, workflows as code with an event history and replay, activities with retries and
 * idempotency keys, durable timers and signals, and sagas plus versioning.
 */

const intro = introScene(
  "Temporal",
  "durable execution for long processes",
  "Workflows · replay · activities · timers · sagas",
  "🧵 🔁 ⏳ ↩️",
  [
    [0.4, "Temporal and durable workflows, explained from zero in about three minutes."],
    [6, "Charge, reserve, ship: a process that must finish, even when servers don't."],
  ],
);

const handrolled: Scene = {
  id: "handrolled",
  title: "The hand-rolled way",
  dur: 28,
  actors: [
    chip("s", 60, 80, 460, "orders.status = 'CHARGED'", "info", { size: 20, keys: enter(0.3) }),
    chip("c", 580, 80, 620, "cron every minute: find stuck orders", "warn", { size: 20, keys: enter(6) }),
    chip("r", 60, 160, 460, "retry_count, next_retry_at columns", "warn", { size: 20, keys: enter(8) }),
    chip("q", 580, 160, 300, "a queue per step", "warn", { size: 20, keys: enter(9.5) }),
    chip("f", 900, 160, 320, "refund if shipping fails", "warn", { size: 20, keys: enter(11) }),
    para("p1", 60, 270, 1160, "Every multi-step process rebuilds the same plumbing, and every copy has its own bugs.", 24, { tone: "bad", keys: enter(14) }),
    para("p2", 60, 350, 1160, "**Durable execution**: write the steps as ordinary code, and let the platform remember where you are.", 24, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "An order flow: charge the card, reserve stock, ship. Done by hand, it needs a status column…"],
    [6, "…a cron job that finds stuck orders, retry counters, a queue per step, and refunds when a later step fails."],
    [14, "Every team rebuilds that plumbing, and every copy has its own bugs."],
    [19, "Durable execution flips it around. Write the steps as ordinary code, and let the platform remember where you are."],
  ],
};

const replay: Scene = {
  id: "replay",
  title: "Event history and replay",
  dur: 34,
  actors: [
    code("wf", 60, 70, 560, 160, "async function order(o) {\n  await charge(o)\n  await reserve(o)\n  await ship(o)\n}", { size: 20, keys: enter(0.3) }),
    box("h", 680, 70, 540, 160, "Event history", { size: 28, sub: "charge ✓ · reserve ✓ · ship …", tone: "info", keys: enter(5) }),
    chip("w1", 60, 270, 560, "worker 1 crashes during ship", "bad", { size: 20, keys: enter(10) }),
    chip("w2", 660, 270, 560, "worker 2 replays history, resumes at ship", "ok", { size: 20, keys: enter(14) }),
    para("p1", 60, 370, 1160, "Replay **doesn't redo** finished steps: their results come from the history.", 24, { keys: enter(18) }),
    para("p2", 60, 450, 1160, "So workflow code must be **deterministic**: no random numbers, clocks or network calls directly.", 23, { tone: "warn", keys: enter(25) }),
  ],
  say: [
    [0.3, "In Temporal, the workflow is just a function: charge, reserve, ship."],
    [5, "As it runs, the platform records an event history of every completed step."],
    [10, "Now the worker crashes in the middle of shipping."],
    [14, "Another worker picks it up and replays the history. Charge and reserve aren't run again. Their results come straight from the history, and the code resumes at ship."],
    [25, "That's why workflow code must be deterministic: no random numbers, clocks or network calls directly. Those belong in activities."],
  ],
};

const activities: Scene = {
  id: "activities",
  title: "Activities and retries",
  dur: 26,
  actors: [
    code("rp", 60, 70, 1160, 70, "charge: retry { initial 1 s, backoff 2×, max 10 attempts }, timeout 30 s", { size: 21, keys: enter(5) }),
    box("a", 60, 180, 300, 100, "charge()", { size: 26, sub: "attempt 3 of 10", tone: "warn", keys: enter(0.3) }),
    arrow("k", 366, 230, 754, 230, { text: "Idempotency-Key: order-981", keys: drawIn(17) }),
    box("p", 760, 180, 460, 100, "Payment provider", { size: 26, sub: "same key → same charge", tone: "ok", keys: enter(17) }),
    para("p1", 60, 340, 1160, "Activities do the side effects, with **declarative retries** and timeouts.", 24, { keys: enter(5) }),
    para("p2", 60, 420, 1160, "A retry may repeat a call that already succeeded, so activities must be **idempotent**.", 23, { tone: "warn", keys: enter(11) }),
  ],
  say: [
    [0.3, "Side effects live in activities: calls to payment providers, databases, email."],
    [5, "Each has a declarative retry policy and timeouts. No retry loops in your code."],
    [11, "But a retry can repeat a call that actually succeeded, when only the reply was lost."],
    [17, "So activities must be idempotent. Pass an idempotency key, and the provider returns the same charge instead of a second one."],
  ],
};

const timers: Scene = {
  id: "timers",
  title: "Durable timers and signals",
  dur: 24,
  actors: [
    code("t", 60, 70, 1160, 100, "await sleep('7 days')        // durable: survives deploys and crashes\nif (!confirmed) await sendReminder(user)", { size: 20, keys: enter(0.3) }),
    chip("s", 60, 220, 560, "signal: user confirmed → skip reminder", "ok", { size: 20, keys: enter(9) }),
    para("p1", 60, 310, 1160, "Seven days pass with **no worker holding anything**. The timer lives in the platform.", 24, { keys: enter(3) }),
    para("p2", 60, 390, 1160, "Signals push events in; queries read state out. Human approvals become plain code.", 23, { tone: "ghost", keys: enter(16) }),
  ],
  say: [
    [0.3, "Timers are durable too. Sleep for seven days, and nothing is held in memory meanwhile. Deploys and crashes don't matter."],
    [9, "If the user confirms in the meantime, a signal tells the workflow, and the reminder is skipped."],
    [16, "Signals push events in, queries read state out, and a human approval that takes a week becomes a few lines of code."],
  ],
};

const saga: Scene = {
  id: "saga",
  title: "Sagas and versioning",
  dur: 26,
  actors: [
    chip("c", 60, 80, 220, "charge ✓", "ok", { size: 21, keys: enter(0.5) }),
    chip("r", 310, 80, 220, "reserve ✓", "ok", { size: 21, keys: enter(2) }),
    chip("s", 560, 80, 220, "ship ✗", "bad", { size: 21, keys: enter(4) }),
    chip("u1", 310, 170, 260, "↩ release stock", "warn", { size: 21, keys: enter(7) }),
    chip("u2", 60, 170, 220, "↩ refund", "warn", { size: 21, keys: enter(14) }),
    para("p1", 60, 270, 1160, "After each step, register its **compensation**. On failure, run them in **reverse**.", 24, { keys: enter(7) }),
    para("p2", 60, 350, 1160, "Changing workflow code? **Version** it: in-flight workflows replay the old path.", 23, { tone: "warn", keys: enter(17) }),
  ],
  say: [
    [0.3, "Multi-step failures use sagas. Charge succeeds, reserve succeeds, and shipping fails for good."],
    [7, "After each successful step, the workflow registered a compensation. Now they run in reverse: release the stock…"],
    [14, "…then refund the card."],
    [17, "And when you change workflow code, version it, because workflows already in flight will replay along the old path."],
  ],
};

const recap = recapScene(
  [
    "Workflows as code, with a durable **event history**",
    "Crash → **replay** → resume, nothing redone",
    "Activities: **retries**, timeouts, **idempotency** keys",
    "**Durable timers** and signals",
    "**Sagas**: compensate in reverse",
  ],
  [
    "Write workflows as code, backed by a durable event history.",
    "After a crash, replay resumes the workflow without redoing finished steps.",
    "Activities get retries and timeouts, and must be idempotent.",
    "Timers and signals are durable too.",
    "And sagas compensate in reverse order.",
  ],
  "Now open the workflow playground in this lesson, and crash the worker between charge and ship.",
);

const spec: ExplainerSpec = {
  slug: "temporal",
  title: "Temporal",
  subtitle: "durable execution for long processes",
  scenes: [intro, handrolled, replay, activities, timers, saga, recap],
};

export default spec;
