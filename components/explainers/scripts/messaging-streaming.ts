import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Queues and streams, explained from zero: why go async, queue vs log, partitions and ordering,
 * consumer groups, at-most-once vs at-least-once + idempotent consumers, poison messages and
 * dead-letter queues, the transactional outbox, consumer lag, and picking Kafka / RabbitMQ / SQS.
 */

const intro = introScene(
  "Queues & Streams",
  "do it later, do it once",
  "Queues vs logs · partitions · delivery · outbox · lag",
  "📨 📜 🔁 🧾",
  [
    [0.4, "Queues and streams, explained from zero in about five minutes."],
    [5, "They let one service hand work to others, so the work happens later, safely, and only once in effect."],
  ],
);

const DOWN: [string, string][] = [
  ["email", "Email"],
  ["inv", "Invoice"],
  ["ana", "Analytics"],
];
const why: Scene = {
  id: "why",
  title: "Why async",
  dur: 32,
  actors: [
    box("ord", 80, 200, 300, 110, "Order service", { size: 28, tone: "a", keys: enter(0.3) }),
    ...DOWN.flatMap(([id, name], k): Actor[] => [
      arrow(`s${id}`, 386, 255, 874, 120 + k * 130, {
        tone: k === 1 ? "bad" : "none",
        text: k === 0 ? "calls, waits" : "",
        keys: [...drawIn(1.5 + k * 0.3), { t: 14.4, from: 14, o: 0 }],
      }),
      box(id, 880, 70 + k * 130, 300, 100, name, {
        size: 26,
        tone: "c",
        keys: [...enter(1.2 + k * 0.3), ...(k === 1 ? [at(6, { tone: "bad" as Tone, badge: "down" }), at(14, { tone: "c" as Tone, badge: "" })] : [])],
      }),
    ]),
    txt("fail", 80, 340, 300, "checkout fails 😕", 24, { tone: "bad", keys: [...enter(7), ...exit(13.6)] }),
    box("q", 470, 200, 280, 110, "Queue", { size: 28, sub: "order.placed", tone: "d", keys: enter(14) }),
    arrow("pub", 386, 255, 464, 255, { tone: "d", keys: drawIn(14.4, 0.4) }),
    ...DOWN.map(([id], k): Actor => arrow(`c${id}`, 756, 255, 874, 120 + k * 130, { tone: "d", keys: drawIn(16 + k * 0.3) })),
    para("p", 80, 450, 1120, "Checkout answers in milliseconds. A dead consumer just catches up later.", 26, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "When an order is placed, the order service also has to send an email, create an invoice and record analytics."],
    [6, "If it calls each one and waits, checkout is slow, and when the invoice service is down, checkout fails."],
    [14, "Instead, it publishes one event, order placed, to a queue, and answers the user straight away."],
    [16, "Each consumer reads the event in its own time."],
    [22, "Checkout stays fast, and a consumer that was down simply catches up when it returns."],
  ],
};

const MSG = [0, 1, 2];
const queueLog: Scene = {
  id: "queue-log",
  title: "Queue vs log",
  dur: 36,
  actors: [
    panel("qp", 50, 80, 570, 420, "Queue · SQS, RabbitMQ", { tone: "warn", keys: enter(0.3) }),
    ...MSG.flatMap((k): Actor[] => [
      chip(`q${k}`, 90 + k * 170, 140, 150, `m${k + 1}`, "a", {
        size: 22,
        keys: [...enter(1 + k * 0.2), at(8 + k * 0.3, { strike: true, tone: "ghost" as Tone })],
      }),
      arrow(`qa${k}`, 165 + k * 170, 198, 165 + k * 170, 254, { keys: drawIn(4 + k * 1.2, 0.4) }),
      chip(`wk${k}`, 90 + k * 170, 260, 150, `worker ${"ABC"[k]}`, "c", { size: 20, keys: enter(2 + k * 0.2) }),
    ]),
    para("qt", 80, 380, 510, "Each message goes to **one** worker, then it is deleted.", 24, { keys: enter(7) }),

    panel("lp", 660, 80, 570, 420, "Log · Kafka, Kinesis", { tone: "info", keys: enter(13) }),
    code("log", 690, 140, 510, 64, "m1 │ m2 │ m3 │ m4 │ m5 │ m6 →", { size: 24, keys: enter(13.5) }),
    chip("ga", 690, 230, 510, "email group · at offset 6", "ok", { size: 22, keys: enter(16) }),
    chip("gb", 690, 300, 510, "analytics group · at offset 3", "b", { size: 22, keys: enter(17) }),
    para("lt", 690, 380, 510, "Messages stay for days. Every group reads all of them, at its own pace, and can replay.", 24, {
      keys: enter(21),
    }),
  ],
  say: [
    [0.3, "There are two kinds of tool. A **queue** hands each message to one worker. Once it is done, the message is deleted."],
    [7, "That is perfect for sharing out jobs among workers."],
    [13, "A **log**, like Kafka, is different. Messages are appended and kept, often for days."],
    [16, "Each consumer group just remembers how far it has read: its **offset**. The email group is at six, analytics is at three."],
    [21, "So many groups can read the same events, and any of them can rewind and replay history."],
  ],
};

const PARTS: [string, string, Tone][] = [
  ["P0", "o7:created  o7:paid  o7:shipped", "a"],
  ["P1", "o3:created  o3:paid", "b"],
  ["P2", "o9:created", "c"],
];
const partitions: Scene = {
  id: "partitions",
  title: "Partitions and order",
  dur: 34,
  actors: [
    ...PARTS.flatMap(([p, msgs, tone], k): Actor[] => [
      chip(`p${k}`, 80, 100 + k * 90, 90, p, tone, { size: 24, keys: enter(0.5 + k * 0.3) }),
      code(`l${k}`, 190, 96 + k * 90, 600, 60, msgs, { size: 22, keys: enter(3 + k * 0.4) }),
      box(`c${k}`, 880, 92 + k * 90, 300, 68, `consumer ${k + 1}`, { size: 24, tone, keys: enter(14 + k * 0.3) }),
      arrow(`a${k}`, 796, 126 + k * 90, 874, 126 + k * 90, { keys: drawIn(14.2 + k * 0.3, 0.3) }),
    ]),
    para("key", 80, 390, 1120, "Partition key = **order id** → every event of one order lands in one partition, in order.", 26, { keys: enter(6) }),
    para("only", 80, 450, 1120, "No order **between** partitions. One consumer per partition; extra consumers sit idle.", 26, {
      tone: "warn",
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "To scale, a topic is split into **partitions**. Each message has a key, and the key decides the partition."],
    [6, "Use the order id as the key, and every event for order seven lands in the same partition, in the order it happened: created, paid, shipped."],
    [14, "A consumer group gives each partition to exactly one consumer, so they work in parallel."],
    [20, "Two limits. There is no order between partitions, only within one. And consumers beyond the number of partitions sit idle."],
  ],
};

const delivery: Scene = {
  id: "delivery",
  title: "Delivery guarantees",
  dur: 36,
  actors: [
    panel("amo", 50, 80, 570, 230, "At most once", { tone: "bad", keys: enter(0.3) }),
    code("amoc", 80, 140, 510, 64, "commit offset → process", { size: 24, keys: enter(0.8) }),
    para("amot", 80, 230, 510, "Crash in between: the message is **lost**.", 24, { tone: "bad", keys: enter(4) }),
    panel("alo", 660, 80, 570, 230, "At least once", { tone: "warn", keys: enter(9) }),
    code("aloc", 690, 140, 510, 64, "process → commit offset", { size: 24, keys: enter(9.5) }),
    para("alot", 690, 230, 510, "Crash in between: it runs **twice**.", 24, { tone: "warn", keys: enter(13) }),
    code("idem", 120, 360, 1040, 110, "INSERT INTO processed (event_id) VALUES ($1) ON CONFLICT DO NOTHING;\n-- 0 rows inserted? already done, skip", {
      size: 22,
      keys: enter(19),
    }),
    txt("eo", 120, 500, 1040, "at least once + idempotent consumer = **effectively once**", 28, { tone: "ok", keys: enter(27) }),
  ],
  say: [
    [0.3, "Now the guarantees. If a consumer saves its offset first and then processes, a crash in between loses the message. That is **at most once**."],
    [9, "If it processes first and then saves the offset, a crash in between means the message is processed again. That is **at least once**, and it is the usual choice."],
    [19, "So make consumers **idempotent**: record each event id when you handle it, and skip ids you have already seen."],
    [27, "At least once delivery plus an idempotent consumer gives you effectively once. True exactly once across systems doesn't exist."],
  ],
};

const dlq: Scene = {
  id: "dlq",
  title: "Poison messages",
  dur: 28,
  actors: [
    chip("bad", 80, 100, 300, "m42: bad JSON", "bad", { size: 24, keys: [...enter(0.4), at(3, { badge: "fails ×∞" })] }),
    txt("stuck", 420, 108, 760, "every message behind it waits", 24, { tone: "bad", keys: [...enter(3.5), ...exit(9.6)] }),
    chip("r1", 80, 220, 250, "retry in 1 min", "warn", { size: 22, keys: enter(10) }),
    arrow("a1", 336, 246, 384, 246, { keys: drawIn(10.5, 0.3) }),
    chip("r2", 390, 220, 250, "retry in 10 min", "warn", { size: 22, keys: enter(11) }),
    arrow("a2", 646, 246, 694, 246, { keys: drawIn(11.5, 0.3) }),
    box("dlqb", 700, 200, 480, 100, "Dead-letter queue", { size: 26, sub: "a person looks · fix · replay", tone: "bad", keys: enter(12.5) }),
    para("p", 80, 360, 1120, "Main traffic keeps flowing. Alert when the dead-letter queue is not empty.", 26, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Some messages can never succeed, like one with broken JSON. Retrying it forever blocks everything behind it in the partition."],
    [10, "So move it aside: to a retry topic that tries again after a minute, then after ten, and finally to a **dead-letter queue**."],
    [19, "The main flow keeps moving. Alert when the dead-letter queue is not empty, fix the cause, and replay the messages."],
  ],
};

const outbox: Scene = {
  id: "outbox",
  title: "Transactional outbox",
  dur: 36,
  actors: [
    box("svc", 80, 90, 280, 100, "Order service", { size: 26, tone: "a", keys: enter(0.3) }),
    arrow("db1", 366, 140, 534, 140, { tone: "ok", text: "1 · save order", keys: drawIn(1.5) }),
    box("db", 540, 90, 260, 100, "Database", { size: 26, tone: "c", keys: enter(1.2) }),
    arrow("pub", 220, 196, 220, 270, { tone: "bad", text: "2 · publish", keys: [...drawIn(3), { t: 13.4, from: 13, o: 0 }] }),
    txt("crash", 260, 300, 600, "💥 crash here → order saved, event lost", 24, { tone: "bad", keys: [...enter(5), ...exit(12.6)] }),
    code("tx", 80, 280, 760, 130, "BEGIN;\n  INSERT INTO orders …;\n  INSERT INTO outbox (event) …;\nCOMMIT;", { size: 22, keys: enter(13) }),
    arrow("relay", 806, 196, 940, 260, { tone: "d", text: "relay", keys: drawIn(20) }),
    box("k", 900, 270, 300, 100, "Kafka", { size: 26, tone: "d", keys: enter(20.4) }),
    para("p", 80, 450, 1120, "Both rows commit together. A relay, or change data capture, publishes the outbox rows.", 26, {
      tone: "ok",
      keys: enter(24),
    }),
  ],
  say: [
    [0.3, "A common bug: the service saves the order to its database, then publishes the event."],
    [5, "If it crashes in between, the order exists, but no event was ever sent. Nobody gets an email or an invoice."],
    [13, "The fix is the **transactional outbox**. Write the order and the event into the same database, in one transaction."],
    [20, "A separate relay reads the outbox table and publishes to Kafka. Change data capture can do the same job, by reading the database's log."],
    [28, "Either both rows exist, or neither does, so no event is ever lost."],
  ],
};

const lag: Scene = {
  id: "lag",
  title: "Consumer lag",
  dur: 26,
  actors: [
    box("lg", 80, 90, 520, 130, "Lag: 2.4 million", { size: 38, sub: "messages not yet read", tone: "bad", keys: [...enter(0.4), at(11, { text: "Lag: 12,000", tone: "ok" as Tone })] }),
    chip("c1", 680, 100, 520, "consumers: 3", "c", { size: 24, keys: [...enter(1), at(7, { text: "consumers: 12 (= partitions)", tone: "ok" as Tone })] }),
    para("p1", 80, 270, 1120, "Lag is the best signal to autoscale consumers on, up to the number of partitions.", 26, { keys: enter(7) }),
    para("p2", 80, 340, 1120, "Choose enough partitions up front. Adding them later reshuffles which key goes where.", 26, {
      tone: "warn",
      keys: enter(15),
    }),
  ],
  say: [
    [0.3, "Watch **consumer lag**: how many messages are written but not yet read. A growing lag means consumers can't keep up."],
    [7, "Lag is the best signal to scale consumers on. Add consumers, up to the number of partitions, and the lag drains."],
    [15, "So choose enough partitions up front. Adding more later changes which partition each key goes to, and that can break ordering."],
  ],
};

const PICK: [string, string, string, Tone][] = [
  ["Kafka", "streams, replay, many readers", "more to operate", "info"],
  ["RabbitMQ", "routing, acks, priority", "less replay, less throughput", "warn"],
  ["SQS", "managed job queues, zero ops", "no replay, FIFO limits", "ok"],
];
const pick: Scene = {
  id: "pick",
  title: "Which one?",
  dur: 24,
  actors: [
    ...PICK.flatMap(([name, good, cost, tone], k): Actor[] => [
      box(`b${k}`, 50 + k * 400, 100, 380, 120, name, { size: 32, sub: good, tone, keys: enter(0.5 + k * 5) }),
      para(`c${k}`, 60 + k * 400, 240, 360, cost, 24, { tone: "ghost", keys: enter(2 + k * 5) }),
    ]),
    para("p", 80, 360, 1120, "Jobs for workers → a queue. Events many teams read, or replay → a log.", 28, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "Which one to use? **Kafka** for high-volume event streams that many teams read and replay. It takes more work to run."],
    [5.5, "**RabbitMQ** for flexible routing, acknowledgements per message, and priorities."],
    [10.5, "**SQS** for simple job queues with nothing to operate."],
    [16, "A simple rule: jobs for workers go on a queue. Events that many teams read, or need to replay, go on a log."],
  ],
};

const recap = recapScene(
  [
    "Publish an event, answer fast; consumers catch up on their own",
    "**Queue**: one worker per message. **Log**: kept, replayable, many groups",
    "Partition by the key that needs order, like **order id**",
    "**At least once** + idempotent consumers; poison messages to a **DLQ**",
    "**Outbox**: the row and the event commit together",
  ],
  [
    "Publish an event and answer fast. Consumers catch up on their own.",
    "A queue gives each message to one worker. A log keeps messages, so many groups can read and replay them.",
    "Partition by the key that needs ordering, like the order id.",
    "Deliver at least once, make consumers idempotent, and send poison messages to a dead-letter queue.",
    "And use an outbox, so the row and the event commit together.",
  ],
  "Now open the partitions and consumers demo in this lesson, and add a consumer yourself.",
);

const spec: ExplainerSpec = {
  slug: "messaging-streaming",
  title: "Queues & Streams",
  subtitle: "Do it later, do it once",
  scenes: [intro, why, queueLog, partitions, delivery, dlq, outbox, lag, pick, recap],
};

export default spec;
