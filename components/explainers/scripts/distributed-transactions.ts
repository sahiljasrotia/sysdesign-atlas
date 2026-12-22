import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Distributed transactions, explained from zero: no shared transaction across services, two-phase
 * commit and why it blocks, sagas with compensations, the transactional outbox, and idempotency
 * keys / conditional inserts so retries are safe.
 */

const intro = introScene(
  "Distributed Transactions",
  "correct data across services",
  "2PC · sagas · outbox · idempotency",
  "🧾 🔁 📮 🔑",
  [
    [0.4, "Distributed transactions, explained from zero in about three minutes."],
    [4.5, "One order touches stock, payments and shipping, each with its own database. How do you keep them in agreement?"],
  ],
);

const tpc: Scene = {
  id: "tpc",
  title: "Two-phase commit",
  dur: 36,
  actors: [
    box("co", 460, 70, 360, 100, "Coordinator", { size: 26, tone: "info", keys: [...enter(0.3), at(14, { tone: "bad" as Tone, sub: "crashed 💥" })] }),
    ...["Stock", "Payments", "Shipping"].map((t, k): Actor =>
      box(`p${k}`, 60 + k * 420, 300, 320, 100, t, { size: 24, tone: "a", keys: [...enter(1 + k * 0.3), at(16, { tone: "warn" as Tone, sub: "locked, waiting…" })] }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`r${k}`, 640, 176, 220 + k * 420, 294, { keys: drawIn(2 + k * 0.2, 0.4) })),
    para("ask", 850, 100, 380, "prepare? → yes, then commit", 22, { tone: "ghost", keys: enter(2.5) }),
    para("p", 60, 450, 1160, "Fine inside one database system. Across services, **rarely used**.", 24, { tone: "ghost", keys: enter(24) }),
  ],
  say: [
    [0.3, "The textbook answer is two-phase commit. A coordinator asks every participant: can you commit? Each one locks its rows and says yes."],
    [8, "Then the coordinator tells them all to commit."],
    [14, "But if the coordinator crashes between the two phases…"],
    [16, "…every participant is stuck holding locks, unable to decide on its own."],
    [24, "So it works inside one database system, but across services it's rarely used."],
  ],
};

const saga: Scene = {
  id: "saga",
  title: "Sagas: undo instead of lock",
  dur: 32,
  actors: [
    chip("s1", 60, 90, 340, "reserve stock ✓", "ok", { size: 21, keys: enter(0.5) }),
    chip("s2", 470, 90, 340, "charge card ✓", "ok", { size: 21, keys: enter(1.5) }),
    chip("s3", 880, 90, 340, "book courier ✗", "bad", { size: 21, keys: enter(6) }),
    arrow("bk", 1000, 148, 650, 210, { tone: "warn", keys: drawIn(9, 0.4) }),
    chip("c2", 470, 210, 340, "refund card", "warn", { size: 21, keys: enter(9.5) }),
    arrow("bk2", 464, 236, 406, 236, { tone: "warn", keys: drawIn(10.7, 0.3) }),
    chip("c1", 60, 210, 340, "release stock", "warn", { size: 21, keys: enter(11) }),
    para("p", 60, 330, 1160, "Each step commits locally. Each has a **compensation**, run in reverse when a later step fails.", 24, { keys: enter(15) }),
    para("q", 60, 430, 1160, "Compensations retry until they succeed, so they must be safe to repeat.", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "The common answer is a saga. Each step commits in its own service right away."],
    [6, "If a later step fails…"],
    [9, "…the earlier steps are undone, in reverse order, by compensations: refund the card, release the stock."],
    [15, "Nothing is locked across services. Instead, every step that changes something has a matching undo."],
    [23, "A compensation can fail too, so it is retried until it succeeds, and must be safe to repeat."],
  ],
};

const outbox: Scene = {
  id: "outbox",
  title: "The outbox",
  dur: 32,
  actors: [
    code("tx", 60, 70, 560, 155, "BEGIN\n  INSERT INTO orders …\n  INSERT INTO outbox (event) …\nCOMMIT", { size: 21, keys: enter(0.5) }),
    arrow("a1", 626, 145, 734, 145, { keys: drawIn(7, 0.3) }),
    box("rl", 740, 95, 200, 100, "Relay", { size: 24, tone: "info", keys: enter(7) }),
    arrow("a2", 946, 145, 1014, 145, { keys: drawIn(9, 0.3) }),
    box("k", 1020, 95, 200, 100, "Kafka", { size: 24, tone: "b", keys: enter(9) }),
    para("p1", 60, 270, 1160, "The row and its event **commit together**, so they can never disagree.", 24, { tone: "ok", keys: enter(14) }),
    para("p2", 60, 360, 1160, "Consumers may see an event twice, so they must be **idempotent**.", 24, { keys: enter(21) }),
  ],
  say: [
    [0.3, "How does a service save its change and announce it, without one happening and not the other? Write the event into an outbox table, in the same transaction."],
    [7, "A relay reads the outbox and publishes each event to Kafka."],
    [14, "The row and the event commit together, so they can never disagree."],
    [21, "The relay may publish an event twice, so consumers must handle duplicates."],
  ],
};

const idem: Scene = {
  id: "idem",
  title: "Safe to retry",
  dur: 32,
  actors: [
    code("rq", 60, 80, 700, 60, "POST /payments   Idempotency-Key: 7f3a", { size: 21, keys: enter(0.3) }),
    chip("f", 60, 180, 540, "1st time: charge, store the result", "ok", { size: 20, keys: enter(5) }),
    chip("r", 640, 180, 580, "retry: return the stored result", "info", { size: 20, keys: enter(9) }),
    code("db", 60, 300, 1160, 60, "INSERT INTO payments … ON CONFLICT (order_id) DO NOTHING", { size: 21, keys: enter(16) }),
    para("p", 60, 400, 1160, "Or let a **unique constraint** turn the duplicate into a no-op.", 24, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Retries are everywhere, so every write must be safe to repeat. The client sends an idempotency key with the request."],
    [5, "The first time, the server does the work and stores the result under that key."],
    [9, "A retry with the same key gets the stored result back, and the card isn't charged twice."],
    [16, "Or let the database do it. A unique constraint turns the duplicate insert into a no-op."],
  ],
};

const recap = recapScene(
  [
    "No shared transaction across services",
    "**2PC** blocks if the coordinator dies",
    "**Sagas**: local commits + compensations",
    "**Outbox**: row and event commit together",
    "**Idempotency keys** make retries safe",
  ],
  [
    "There's no shared transaction across services.",
    "Two-phase commit blocks if the coordinator dies.",
    "Sagas use local commits, with compensations to undo.",
    "An outbox commits the row and its event together.",
    "And idempotency keys make every retry safe.",
  ],
  "Now open the saga runner in this lesson, and make a step fail yourself.",
);

const spec: ExplainerSpec = {
  slug: "distributed-transactions",
  title: "Distributed Transactions",
  subtitle: "Correct data across services",
  scenes: [intro, tpc, saga, outbox, idem, recap],
};

export default spec;
