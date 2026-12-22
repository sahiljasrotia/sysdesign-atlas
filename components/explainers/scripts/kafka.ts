import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Kafka, explained from zero: partitions and offsets, keys and per-key order, consumer groups and lag,
 * replication with acks and the in-sync set, delivery semantics with idempotent consumers and
 * dead-letter topics, and why hot keys and late partition changes hurt.
 */

const intro = introScene(
  "Kafka",
  "a replicated commit log",
  "Partitions · offsets · groups · acks · delivery",
  "📜 🔀 👥 ✅",
  [
    [0.4, "Kafka, the distributed commit log, explained from zero in about three minutes."],
    [6, "Order events pour in faster than any one service can handle them."],
  ],
);

const log: Scene = {
  id: "log",
  title: "Topics, partitions, offsets",
  dur: 28,
  actors: [
    chip("k", 60, 70, 560, "key = order 42  → hash % 3 = 1", "info", { size: 21, keys: enter(7) }),
    ...[0, 1, 2].map((k): Actor =>
      box(`p${k}`, 60, 150 + k * 90, 260, 70, `Partition ${k}`, { size: 22, tone: k === 1 ? "ok" : "info", keys: enter(0.5 + k * 0.2) }),
    ),
    ...[0, 1, 2].map((k): Actor =>
      chip(`o${k}`, 340, 160 + k * 90, 640, "offsets 0 · 1 · 2 · 3 · 4 · 5  → append", "ghost", {
        size: 20,
        keys: k === 1 ? [...enter(1.5), at(12, { tone: "ok", text: "… 5 · 6: order 42 · 7: order 42" })] : enter(1.5 + k * 0.2),
      }),
    ),
    para("t1", 60, 440, 1160, "Same key → same partition → **in order** for that key.", 25, { tone: "ok", keys: enter(12) }),
    para("t2", 60, 510, 1160, "Records stay until **retention** expires them, not when they're read: you can replay.", 23, { tone: "ghost", keys: enter(19) }),
  ],
  say: [
    [0.3, "A Kafka topic is split into partitions. Each partition is an append-only log, and every record gets the next offset."],
    [7, "The producer picks the partition, usually by hashing the key."],
    [12, "So every event for order forty-two lands in the same partition, in the order it was written."],
    [19, "And records aren't deleted when someone reads them. They stay until retention expires them, so any consumer can replay."],
  ],
};

const groups: Scene = {
  id: "groups",
  title: "Consumer groups and lag",
  dur: 30,
  actors: [
    ...[0, 1, 2].map((k): Actor => box(`p${k}`, 60, 70 + k * 85, 220, 65, `Partition ${k}`, { size: 21, tone: "info", keys: enter(0.3) })),
    box("c1", 520, 80, 240, 70, "Consumer 1", { size: 22, sub: "group: billing", tone: "ok", keys: enter(1.5) }),
    box("c2", 520, 200, 240, 70, "Consumer 2", { size: 22, sub: "group: billing", tone: "ok", keys: enter(1.5) }),
    arrow("a0", 286, 102, 514, 110, { keys: drawIn(2.5) }),
    arrow("a1", 286, 187, 514, 125, { keys: drawIn(2.7) }),
    arrow("a2", 286, 272, 514, 240, { keys: drawIn(2.9) }),
    chip("idle", 820, 90, 400, "3 partitions = at most 3 consumers", "warn", { size: 19, keys: enter(8) }),
    chip("g2", 820, 210, 400, "group: search, its own offsets", "info", { size: 19, keys: enter(14) }),
    para("t1", 60, 380, 1160, "Each group keeps its own **committed offset** per partition, so groups never compete.", 24, { keys: enter(14) }),
    para("t2", 60, 460, 1160, "**Lag** = newest offset − committed offset. Growing lag means: add consumers.", 23, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "Consumers join a consumer group, and the group splits the partitions between them. One partition goes to exactly one consumer in the group."],
    [8, "So the number of partitions caps the group's parallelism. A fourth consumer here would sit idle."],
    [14, "Another group, say search indexing, reads the same log with its own offsets. Groups never compete."],
    [21, "Lag is the gap between the newest offset and the group's committed offset. When it keeps growing, add consumers."],
  ],
};

const durability: Scene = {
  id: "durability",
  title: "Replicas and acks",
  dur: 38,
  actors: [
    box("l", 60, 110, 300, 100, "Broker 1", { size: 26, sub: "leader", tone: "ok", keys: enter(0.3) }),
    box("f1", 700, 60, 300, 90, "Broker 2", { size: 24, sub: "follower, in sync", tone: "info", keys: enter(1.5) }),
    box("f2", 700, 170, 300, 90, "Broker 3", { size: 24, sub: "follower, in sync", tone: "info", keys: enter(1.7) }),
    arrow("r1", 366, 150, 694, 105, { keys: drawIn(2.5) }),
    arrow("r2", 366, 170, 694, 215, { keys: drawIn(2.7) }),
    chip("a0", 60, 300, 340, "acks=0: fire and forget", "bad", { size: 20, keys: enter(8) }),
    chip("a1", 420, 300, 340, "acks=1: leader only", "warn", { size: 20, keys: enter(13) }),
    chip("a2", 780, 300, 440, "acks=all: every in-sync replica", "ok", { size: 20, keys: enter(19) }),
    para("p1", 60, 390, 1160, "Durable default: **3 replicas, acks=all, min.insync.replicas = 2**.", 24, { keys: enter(23) }),
    para("p2", 60, 470, 1160, "Lose a broker: the new leader comes **from the in-sync set**, so acknowledged data survives.", 23, { tone: "ok", keys: enter(31) }),
  ],
  say: [
    [0.3, "Each partition has a leader and followers on other brokers. Followers that are caught up form the in-sync replica set."],
    [8, "The producer's acks setting decides when a write counts. Acks zero: fire and forget."],
    [13, "Acks one: the leader has it, but it's gone if the leader dies before the followers copy it."],
    [19, "Acks all: every in-sync replica has it."],
    [23, "The standard durable setup is three replicas, acks all, and a minimum of two in sync. Kafka would rather refuse a write than risk it."],
    [31, "When a broker dies, the new leader comes from the in-sync set, so acknowledged data survives."],
  ],
};

const delivery: Scene = {
  id: "delivery",
  title: "Delivery and poison messages",
  dur: 38,
  actors: [
    chip("c1", 60, 70, 560, "commit after processing → at-least-once", "info", { size: 21, keys: enter(0.3) }),
    chip("c2", 660, 70, 560, "commit before processing → at-most-once", "bad", { size: 21, keys: enter(8) }),
    para("p1", 60, 160, 1160, "Crash before the commit and the batch runs **again**, so consumers must be **idempotent**.", 24, { keys: enter(14) }),
    code("k", 60, 250, 1160, 70, "INSERT INTO charges (event_id, …) VALUES (…) ON CONFLICT (event_id) DO NOTHING", { size: 20, keys: enter(16) }),
    chip("bad", 60, 370, 300, "poison message", "bad", { size: 21, keys: enter(23) }),
    arrow("x1", 366, 390, 434, 390, { keys: drawIn(25) }),
    chip("rt", 440, 370, 280, "retry topic", "warn", { size: 21, keys: enter(25) }),
    arrow("x2", 726, 390, 794, 390, { keys: drawIn(28) }),
    chip("dl", 800, 370, 360, "dead-letter topic", "info", { size: 21, keys: enter(28) }),
    para("p2", 60, 460, 1160, "One bad message must not block its whole partition.", 23, { tone: "ghost", keys: enter(33) }),
  ],
  say: [
    [0.3, "Now delivery. If a consumer commits its offset after processing, a crash in between means the batch is processed again. That's at-least-once."],
    [8, "Commit before processing, and a crash loses the batch instead. That's at-most-once."],
    [14, "Duplicates are the price of not losing data, so consumers must be idempotent. Record each event ID, and ignore one you've already applied."],
    [23, "And a message that always fails would block its partition forever. Retry it a few times, then move it to a retry topic, and finally to a dead-letter topic with an alert."],
    [33, "One bad message must never stall everything behind it."],
  ],
};

const scale: Scene = {
  id: "scale",
  title: "Hot keys and partition counts",
  dur: 30,
  actors: [
    chip("h", 60, 70, 560, "celebrity key → one partition at 90%", "bad", { size: 21, keys: enter(0.3) }),
    para("p1", 60, 160, 1160, "More consumers can't help a hot key: one partition, one consumer. **Salt the key** or split the entity.", 24, { keys: enter(6) }),
    chip("a", 60, 270, 560, "add partitions later: hash % N changes", "bad", { size: 21, keys: enter(14) }),
    para("p2", 60, 360, 1160, "Keys **move** and per-key order breaks. Over-provision partitions up front.", 24, { tone: "warn", keys: enter(17) }),
    para("p3", 60, 450, 1160, "Fast because of **sequential writes, the page cache, batching and compression**.", 23, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "Partitions are also where scaling hurts. A celebrity key sends all its events to one partition."],
    [6, "Adding consumers can't help, because one partition is read by one consumer. Salt the key, or split the entity."],
    [14, "And adding partitions later changes hash mod N, so keys move and per-key ordering breaks. Choose plenty of partitions up front."],
    [23, "Kafka itself is fast because it writes sequentially, leans on the page cache, and batches and compresses records."],
  ],
};

const recap = recapScene(
  [
    "A topic = **partitions**: append-only logs with **offsets**",
    "Same key → same partition → **ordered**",
    "Groups split partitions; **lag** says when to scale",
    "**acks=all**, 3 replicas, min in-sync **2**",
    "At-least-once + **idempotent** consumers + a **dead-letter topic**",
  ],
  [
    "A topic is a set of partitions, each an append-only log with offsets.",
    "The same key goes to the same partition, so it stays in order.",
    "Consumer groups split the partitions, and lag tells you when to scale.",
    "For durability: acks all, three replicas, and at least two in sync.",
    "Expect at-least-once delivery, make consumers idempotent, and park poison messages in a dead-letter topic.",
  ],
  "Now open the Kafka playground in this lesson, and kill the leader broker with acks set to one.",
);

const spec: ExplainerSpec = {
  slug: "kafka",
  title: "Kafka",
  subtitle: "a replicated commit log",
  scenes: [intro, log, groups, durability, delivery, scale, recap],
};

export default spec;
