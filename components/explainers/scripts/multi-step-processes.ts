import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Multi-step processes, explained from zero: why chained calls break, choreography vs orchestration,
 * sagas with compensations, idempotent steps, the outbox, and durable workflow engines that resume
 * after a crash.
 */

const intro = introScene(
  "Multi-step Processes",
  "many services, minutes to days",
  "Choreography · orchestration · sagas · idempotency · workflow engines",
  "🧾 💳 📦 🚚",
  [
    [0.4, "Multi-step processes, explained from zero in about three minutes."],
    [4.5, "Charge the card, reserve the stock, book the courier. Any step can fail, and you can't just roll everything back."],
  ],
);

const STEPS: [string, Tone][] = [
  ["charge card", "ok"],
  ["reserve stock", "ok"],
  ["book courier", "bad"],
];
const chain: Scene = {
  id: "chain",
  title: "Why chained calls break",
  dur: 32,
  actors: [
    ...STEPS.map(([s, tone], k): Actor =>
      chip(`s${k}`, 60 + k * 400, 120, 340, s, "none", { size: 24, keys: [...enter(0.5 + k * 2), at(5 + k * 2, { tone, text: k === 2 ? "book courier ✗" : `${s} ✓` })] }),
    ),
    ...[0, 1].map((k): Actor => arrow(`a${k}`, 406 + k * 400, 146, 454 + k * 400, 146, { keys: drawIn(2.3 + k * 2, 0.2) })),
    para("p1", 60, 240, 1160, "Card charged, stock reserved, no courier. **No database transaction spans three services.**", 25, { tone: "bad", keys: enter(12) }),
    para("p2", 60, 340, 1160, "And if the server crashes halfway, the state in its memory is simply gone.", 25, { tone: "warn", keys: enter(20) }),
  ],
  say: [
    [0.3, "Picture checkout as three calls in a row: charge the card, reserve the stock, book a courier."],
    [5, "The first two work. The courier service is down."],
    [12, "Now the card is charged and the stock is held, with no delivery. And there is no database transaction that spans three services to roll it all back."],
    [20, "Worse, if the server crashes halfway, the progress it kept in memory is gone."],
  ],
};

const styles: Scene = {
  id: "styles",
  title: "Who drives the steps",
  dur: 38,
  actors: [
    panel("c", 50, 80, 570, 360, "Choreography", { tone: "info", keys: enter(0.3) }),
    para("c1", 80, 140, 510, "Each service reacts to the previous one's event.", 23, { keys: enter(1) }),
    code("cc", 80, 210, 510, 90, "payment.done → stock\nstock.done   → courier", { size: 20, keys: enter(3) }),
    para("c2", 80, 330, 510, "Loosely coupled, but the flow lives nowhere. **Hard to debug.**", 23, { tone: "warn", keys: enter(8) }),
    panel("o", 660, 80, 570, 360, "Orchestration", { tone: "ok", keys: enter(15) }),
    para("o1", 690, 140, 510, "One coordinator calls each step and records progress.", 23, { keys: enter(16) }),
    code("oc", 690, 210, 510, 90, "order 42: CHARGED → RESERVED\n          → waiting for courier", { size: 19, keys: enter(18) }),
    para("o2", 690, 330, 510, "One place for retries, timeouts, undo, and \"**where is my order?**\"", 23, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "There are two ways to run the steps. **Choreography**: each service listens for the previous service's event and does its part."],
    [8, "It is loosely coupled, but the overall flow is written down nowhere, which makes it hard to debug."],
    [15, "**Orchestration**: one coordinator calls each step in turn and records where every order is."],
    [22, "That gives you one place for retries, timeouts and undo, and an easy answer when support asks: where is my order?"],
  ],
};

const saga: Scene = {
  id: "saga",
  title: "Sagas: undo by compensating",
  dur: 34,
  actors: [
    chip("f1", 60, 110, 340, "charge card ✓", "ok", { size: 23, keys: enter(0.3) }),
    chip("f2", 460, 110, 340, "reserve stock ✓", "ok", { size: 23, keys: enter(0.6) }),
    chip("f3", 860, 110, 340, "book courier ✗", "bad", { size: 23, keys: enter(0.9) }),
    chip("u2", 460, 230, 340, "release stock", "warn", { size: 23, keys: enter(6) }),
    chip("u1", 60, 230, 340, "refund card", "warn", { size: 23, keys: enter(9) }),
    arrow("b2", 1030, 170, 806, 250, { tone: "warn", keys: drawIn(5.5, 0.4) }),
    arrow("b1", 454, 256, 406, 256, { tone: "warn", keys: drawIn(8.6, 0.3) }),
    para("p", 60, 350, 1160, "Each step that has a side effect also has a **compensation**, run in reverse order.", 25, { keys: enter(14) }),
    para("q", 60, 430, 1160, "A compensation can fail too, so it must be retried until it succeeds.", 23, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "Since you can't roll back across services, you undo by compensating. This is called a **saga**."],
    [5.5, "The courier step failed, so release the stock…"],
    [9, "…then refund the card. Compensations run in reverse order."],
    [14, "So every step with a side effect needs a matching undo step, designed up front."],
    [22, "And a compensation can fail too, so it is retried until it succeeds."],
  ],
};

const safe: Scene = {
  id: "safe",
  title: "Steps that are safe to repeat",
  dur: 32,
  actors: [
    emo("i", 60, 96, "🔁", 46, { keys: enter(0.3) }),
    para("i1", 160, 100, 1060, "Retries mean a step **will** run twice. Pass an **idempotency key**, so the second charge is a no-op.", 25, { keys: enter(0.3) }),
    emo("o", 60, 216, "📮", 46, { keys: enter(9) }),
    para("o1", 160, 220, 1060, "Save the state change and its event in **one transaction** (an outbox), so they can't disagree.", 25, { keys: enter(9) }),
    emo("s", 60, 336, "🗺️", 46, { keys: enter(18) }),
    para("s1", 160, 340, 1060, "Name the states (PENDING → CHARGED → SHIPPED) and only move between them with **conditional** updates.", 25, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Retries mean a step will sometimes run twice. So every call carries an idempotency key, and charging the same key again does nothing."],
    [9, "Save each state change and the event announcing it in one transaction, an outbox, so they can never disagree."],
    [18, "And name the states explicitly. Move from charged to shipped only with a conditional update, so a late or duplicate message can't move an order backwards."],
  ],
};

const engine: Scene = {
  id: "engine",
  title: "Workflow engines",
  dur: 32,
  actors: [
    code("w", 60, 90, 620, 190, "await charge(order)\nawait reserve(order)\nawait sleep('5 min')   // durable\nawait bookCourier(order)", { size: 22, keys: enter(0.3) }),
    box("cr", 760, 110, 420, 120, "💥 worker crashes", { size: 26, tone: "bad", keys: [...enter(8), at(13, { text: "✓ resumes at step 3", tone: "ok" as Tone })] }),
    para("p", 60, 330, 1160, "Engines like **Temporal** or **Step Functions** save every step's result, so a crash or deploy resumes exactly where it stopped.", 25, {
      keys: enter(17),
    }),
  ],
  say: [
    [0.3, "Workflow engines make all of this much easier. You write the steps as ordinary code, including a wait of five minutes, or five days."],
    [8, "If the worker crashes halfway…"],
    [13, "…another worker picks the workflow up and resumes at exactly the step it reached."],
    [17, "Engines like Temporal or Step Functions record every step's result, so crashes and deploys never lose an order."],
  ],
};

const recap = recapScene(
  [
    "No transaction spans services: plan for **partial failure**",
    "**Orchestration** keeps the flow in one visible place",
    "**Sagas**: every side effect has a compensation",
    "**Idempotency keys**, an outbox, explicit states",
    "A **workflow engine** resumes after crashes",
  ],
  [
    "No transaction spans services, so plan for partial failure.",
    "Orchestration keeps the whole flow in one visible place.",
    "In a saga, every side effect has a compensation.",
    "Use idempotency keys, an outbox, and explicit states.",
    "And let a workflow engine resume after crashes.",
  ],
  "Now open the workflow playground in this lesson, and crash a worker halfway yourself.",
);

const spec: ExplainerSpec = {
  slug: "multi-step-processes",
  title: "Multi-step Processes",
  subtitle: "Many services, minutes to days",
  scenes: [intro, chain, styles, saga, safe, engine, recap],
};

export default spec;
