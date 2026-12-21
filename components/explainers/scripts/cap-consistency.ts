import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * CAP and consistency, explained from zero: replicas and lag, what CAP really says (only during a
 * partition), PACELC (latency vs consistency the rest of the time), the consistency ladder,
 * read-your-writes, causal order, quorums (N=3, W=2, R=2), conflict resolution, and choosing per
 * operation.
 */

const intro = introScene(
  "CAP & Consistency",
  "what a read is allowed to see",
  "Replicas · partitions · PACELC · quorums · conflicts",
  "🌍 ✂️ ⚖️ 🔁",
  [
    [0.4, "CAP and consistency, explained from zero in about five minutes."],
    [5, "Once data lives in more than one place, you have to decide what a read is allowed to see."],
  ],
);

const replicas: Scene = {
  id: "replicas",
  title: "Copies drift",
  dur: 28,
  actors: [
    box("a", 120, 120, 340, 120, "Replica A", { size: 30, sub: "New York · x = 1", tone: "a", keys: [...enter(0.4), at(6, { sub: "New York · x = 2", glow: true }), at(10, { glow: false })] }),
    box("b", 820, 120, 340, 120, "Replica B", { size: 30, sub: "London · x = 1", tone: "c", keys: [...enter(0.6), at(20, { sub: "London · x = 2" })] }),
    arrow("rep", 466, 180, 814, 180, { text: "replicating… ~80 ms", keys: [...drawIn(8, 10)] }),
    emo("w", 150, 300, "✍️", 52, { keys: enter(5.5) }),
    txt("wt", 220, 310, 300, "writes x = 2", 26, { keys: enter(5.6) }),
    emo("r", 850, 300, "👀", 52, { keys: enter(11) }),
    txt("rt", 910, 310, 300, "reads x = 1", 26, { tone: "bad", keys: [...enter(11), at(20, { text: "now x = 2", tone: "ok" })] }),
    para("p", 120, 440, 1040, "For a moment, the two copies disagree. Every design decides what to do about that moment.", 26, { keys: enter(22) }),
  ],
  say: [
    [0.3, "We keep copies of data, called **replicas**, for safety and speed. Here is one in New York and one in London."],
    [5.5, "A user writes x equals 2 in New York. The change takes time to reach London."],
    [11, "If someone reads in London during that gap, they still see the old value: 1."],
    [20, "A moment later the copies agree again."],
    [22, "Every distributed design has to decide what to do about that moment."],
  ],
};

const partition: Scene = {
  id: "partition",
  title: "CAP",
  dur: 38,
  actors: [
    box("a", 120, 90, 340, 110, "Replica A", { size: 30, tone: "a", keys: enter(0.3) }),
    box("b", 820, 90, 340, 110, "Replica B", { size: 30, tone: "c", keys: enter(0.4) }),
    arrow("link", 466, 145, 814, 145, { tone: "ok", keys: [...drawIn(0.5), at(4, { tone: "bad", strike: true, text: "network partition" })] }),
    emo("cut", 600, 170, "✂️", 44, { keys: enter(4) }),
    chip("wr", 830, 230, 320, "a write arrives at B", "warn", { size: 22, keys: enter(8) }),
    panel("cp", 50, 310, 570, 230, "Choose Consistency (CP)", { tone: "info", keys: enter(12) }),
    para("cpt", 80, 370, 510, "Refuse the write, or the read, until the link is back. Never wrong, but some users get errors.", 24, {
      keys: enter(12.5),
    }),
    panel("ap", 660, 310, 570, 230, "Choose Availability (AP)", { tone: "ok", keys: enter(20) }),
    para("apt", 690, 370, 510, "Accept it on both sides. Always answers, but the copies differ and must be merged later.", 24, {
      keys: enter(20.5),
    }),
  ],
  say: [
    [0.3, "Now the network between the two replicas breaks. This is a **partition**, and on real networks it does happen."],
    [8, "A write arrives at London. London can't reach New York. What should it do?"],
    [12, "Option one: refuse until the link is back. Every answer is correct, but some users get errors. That is choosing **consistency**."],
    [20, "Option two: accept it, and merge the two sides later. Every request gets an answer, but the copies differ for a while. That is choosing **availability**."],
    [29, "That is all CAP says: during a partition, pick one. When there is no partition, it says nothing at all."],
  ],
};

const pacelc: Scene = {
  id: "pacelc",
  title: "PACELC",
  dur: 32,
  actors: [
    txt("f", 100, 80, 1080, "if **P**artition → **A** or **C**   ·   **E**lse → **L**atency or **C**onsistency", 32, { keys: enter(0.4) }),
    box("wait", 120, 170, 480, 130, "Wait for London", { size: 30, sub: "+80 ms per write · always consistent", tone: "info", keys: enter(5) }),
    box("go", 680, 170, 480, 130, "Answer now", { size: 30, sub: "fast · London lags briefly", tone: "ok", keys: enter(9) }),
    chip("sp", 120, 360, 480, "Spanner, CockroachDB: PC / EC", "info", { size: 22, keys: enter(16) }),
    chip("cs", 680, 360, 480, "Cassandra, DynamoDB default: PA / EL", "ok", { size: 22, keys: enter(19) }),
    para("p", 120, 460, 1040, "Partitions are rare. Latency is the trade-off you pay on **every** request.", 26, { keys: enter(24) }),
  ],
  say: [
    [0.3, "**PACELC** adds the part CAP leaves out. If there is a partition, choose availability or consistency. Else, choose latency or consistency."],
    [5, "Even on a healthy network, a write that waits for London to confirm pays the trip across the ocean, every time."],
    [9, "Or it answers straight away, and London catches up a moment later."],
    [16, "Spanner and CockroachDB choose consistency both times. Cassandra and DynamoDB, by default, choose availability and low latency."],
    [24, "Partitions are rare. Latency is a cost you pay on every single request, so this is the trade-off you live with day to day."],
  ],
};

const LADDER: [string, string, Tone][] = [
  ["Linearizable", "acts like one copy: every read sees the latest write", "info"],
  ["Serializable", "transactions look as if they ran one at a time", "b"],
  ["Causal", "a reply is never seen before its question", "a"],
  ["Read-your-writes", "you always see your own changes", "c"],
  ["Eventual", "copies agree once writes stop", "ok"],
];
const ladder: Scene = {
  id: "ladder",
  title: "The consistency ladder",
  dur: 34,
  actors: [
    ...LADDER.map(([name, sub, tone], k): Actor =>
      box(`l${k}`, 220, 70 + k * 98, 840, 84, name, { size: 28, sub, tone, keys: enter(0.5 + k * 5) }),
    ),
    txt("up", 1080, 90, 180, "stronger\nslower", 22, { tone: "info", keys: enter(26) }),
    txt("down", 1080, 440, 180, "weaker\nfaster", 22, { tone: "ok", keys: enter(26) }),
    arrow("ar", 1170, 170, 1170, 430, { tone: "ghost", keys: drawIn(26) }),
  ],
  say: [
    [0.3, "Consistency is not on or off. It is a ladder. At the top, **linearizable**: the system acts like a single copy, and every read sees the latest write."],
    [5.5, "**Serializable** is about transactions: they behave as if they ran one at a time, in some order."],
    [10.5, "**Causal**: things that depend on each other are seen in order. A reply never shows up before its question."],
    [15.5, "**Read-your-writes**: you always see your own changes, even if others see them a little later."],
    [20.5, "And **eventual**: if writes stop, every copy ends up the same."],
    [26, "Higher rungs need more coordination, so they are slower and less available."],
  ],
};

const ryw: Scene = {
  id: "ryw",
  title: "Read your writes",
  dur: 32,
  actors: [
    emo("u", 60, 150, "🙋", 60, { keys: enter(0.3) }),
    arrow("w", 170, 160, 424, 140, { text: "name = Sam", keys: drawIn(1) }),
    box("ld", 430, 90, 300, 100, "Leader", { tone: "a", sub: "Sam", keys: enter(0.8) }),
    arrow("rep", 736, 150, 990, 244, { tone: "ghost", text: "lagging", keys: drawIn(2) }),
    box("fl", 900, 250, 300, 100, "Follower", { tone: "c", sub: "Samantha", keys: [...enter(1), at(22, { sub: "Sam" })] }),
    arrow("r", 170, 220, 894, 300, { tone: "bad", text: "refresh → reads the follower", keys: [...drawIn(5), { t: 14.4, from: 14, o: 0.2 }] }),
    chip("old", 60, 380, 420, "shows the old name 😕", "bad", { keys: [...enter(7), ...exit(14)] }),
    para("f1", 60, 450, 1160, "Fix: for a few seconds after a write, read **that user's** data from the leader.", 26, { tone: "ok", keys: enter(14) }),
    para("f2", 60, 510, 1160, "Or remember the version you wrote, and only accept replicas that have caught up to it.", 26, { keys: enter(20) }),
  ],
  say: [
    [0.3, "Here is a bug every big app has had. A user renames themselves to Sam."],
    [5, "They refresh the page, and the read goes to a follower that hasn't caught up yet."],
    [7, "So they see their old name, and think the save failed."],
    [14, "The fix is a session guarantee, **read your writes**. For a few seconds after a write, read that user's data from the leader."],
    [20, "Or remember the version you just wrote, and only read from replicas that have reached it. Everyone else can still read any replica."],
  ],
};

const RQ = [0, 1, 2];
const quorum: Scene = {
  id: "quorum",
  title: "Quorums",
  dur: 36,
  actors: [
    txt("n", 100, 70, 1080, "N = 3 copies   ·   W = 2 must confirm a write   ·   R = 2 are asked on a read", 28, { keys: enter(0.4) }),
    ...RQ.map((k): Actor =>
      box(`r${k}`, 120 + k * 380, 180, 280, 110, `Replica ${k + 1}`, {
        size: 28,
        sub: "v1",
        tone: "none",
        keys: [
          ...enter(1 + k * 0.3),
          ...(k < 2 ? [at(6, { sub: "v2 ✓", tone: "ok" as Tone })] : []),
          ...(k > 0 ? [at(13, { glow: true })] : []),
          ...(k === 1 ? [at(18, { badge: "overlap" })] : []),
          at(24, { glow: false }),
        ],
      }),
    ),
    chip("wr", 120, 330, 660, "write v2 → replicas 1 and 2 confirm", "ok", { size: 22, keys: enter(6) }),
    chip("rd", 500, 400, 660, "read → replicas 2 and 3 answer", "info", { size: 22, keys: enter(13) }),
    txt("rule", 100, 490, 1080, "**R + W > N** → every read touches at least one fresh copy", 30, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "Leaderless databases like Cassandra use **quorums**. Keep three copies. A write must be confirmed by two. A read asks two."],
    [6, "A write of version 2 reaches replicas one and two. Replica three is behind."],
    [13, "A read asks replicas two and three. Three is stale, but two has the new version, and the newest one wins."],
    [18, "Because two plus two is more than three, any read set and any write set overlap in at least one copy."],
    [26, "Lower W or R to go faster and stay up through more failures, and you give up that overlap."],
  ],
};

const conflicts: Scene = {
  id: "conflicts",
  title: "Conflicts",
  dur: 34,
  actors: [
    chip("na", 80, 90, 520, "New York: cart = [book, pen]", "a", { size: 22, keys: enter(0.4) }),
    chip("lo", 680, 90, 520, "London: cart = [book, lamp]", "c", { size: 22, keys: enter(1) }),
    box("lww", 80, 190, 360, 140, "Last write wins", { size: 28, sub: "keeps one · loses the pen", tone: "bad", keys: enter(6) }),
    box("vc", 460, 190, 360, 140, "Version vectors", { size: 28, sub: "detect it · app merges", tone: "warn", keys: enter(12) }),
    box("crdt", 840, 190, 360, 140, "CRDT", { size: 28, sub: "merges automatically", tone: "ok", keys: enter(18) }),
    chip("m", 380, 380, 520, "merged: [book, pen, lamp]", "ok", { size: 24, keys: enter(22) }),
    para("p", 80, 470, 1120, "Shopping carts, counters and sets merge well. Bank balances don't: keep those strongly consistent.", 26, {
      keys: enter(27),
    }),
  ],
  say: [
    [0.3, "If both sides accepted writes during a partition, you now have a conflict. New York added a pen, London added a lamp."],
    [6, "**Last write wins** keeps whichever has the later timestamp. It is simple, and it silently loses data."],
    [12, "**Version vectors** detect that the two writes happened at the same time, and hand both versions to the app to merge."],
    [18, "**CRDTs** are data types built to merge on their own, like sets and counters. The cart becomes book, pen and lamp."],
    [27, "Carts, counters and sets merge well. Bank balances don't, so keep those strongly consistent."],
  ],
};

const OPS: [string, string, Tone][] = [
  ["Account balance", "strong", "info"],
  ["Username taken?", "strong", "info"],
  ["Like counter", "eventual", "ok"],
  ["News feed", "eventual", "ok"],
  ["Your own profile", "read-your-writes", "c"],
];
const perOp: Scene = {
  id: "per-op",
  title: "Choose per operation",
  dur: 26,
  actors: [
    ...OPS.flatMap(([op, model, tone], k): Actor[] => [
      para(`o${k}`, 200, 90 + k * 76, 460, op, 28, { keys: enter(1 + k * 2.5) }),
      chip(`m${k}`, 700, 80 + k * 76, 380, model, tone, { size: 24, keys: enter(1.4 + k * 2.5) }),
    ]),
    para("p", 200, 490, 900, "Pay for strong consistency only where being wrong costs money or trust.", 26, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "Good designs don't pick one model for the whole system. They choose per operation."],
    [3.5, "A balance and a username check must be strong. A like counter and a news feed can be eventual."],
    [11, "And a user's own profile needs read-your-writes."],
    [16, "Pay for strong consistency only where being wrong costs money or trust."],
  ],
};

const recap = recapScene(
  [
    "**CAP**: only during a partition, choose consistency or availability",
    "**PACELC**: the rest of the time, latency vs consistency",
    "A ladder: linearizable → causal → read-your-writes → eventual",
    "**Quorums**: R + W > N makes reads and writes overlap",
    "Merge conflicts with **CRDTs** or app logic; choose per operation",
  ],
  [
    "CAP only applies during a partition: choose consistency or availability.",
    "PACELC covers the rest of the time: latency against consistency.",
    "Consistency is a ladder, from linearizable down to eventual.",
    "With quorums, R plus W greater than N makes reads and writes overlap.",
    "Merge conflicts with CRDTs or app logic, and choose the model per operation.",
  ],
  "Now try the quorum simulator in this lesson, and break a replica yourself.",
);

const spec: ExplainerSpec = {
  slug: "cap-consistency",
  title: "CAP & Consistency",
  subtitle: "What a read is allowed to see",
  scenes: [intro, replicas, partition, pacelc, ladder, ryw, quorum, conflicts, perOp, recap],
};

export default spec;
