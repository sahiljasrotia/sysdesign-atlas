import { at, enter, exit, move, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Sharding and replication, explained from zero: why split and copy, range vs hash partitioning,
 * why hash mod N reshuffles everything, consistent hashing (drawn as a hash line that wraps around),
 * logical shards, choosing a shard key and hot partitions, leader/follower replication and lag,
 * failover and fencing tokens, multi-leader and leaderless, and a live reshard.
 */

const intro = introScene(
  "Sharding & Replication",
  "split it, then copy it",
  "Range vs hash · consistent hashing · leaders · failover · resharding",
  "🧩 📚 🔁 🧭",
  [
    [0.4, "Sharding and replication, explained from zero in about six minutes."],
    [5, "When one database server is not enough, you split the data, and then you copy each piece."],
  ],
);

const SH = [0, 1, 2, 3];
const why: Scene = {
  id: "why",
  title: "Why split and copy",
  dur: 28,
  actors: [
    box("one", 440, 80, 400, 130, "One database", {
      size: 32,
      sub: "50 TB · 200K writes / s",
      tone: "bad",
      keys: [...enter(0.4), at(3, { badge: "disk + CPU full" }), ...exit(8)],
    }),
    ...SH.flatMap((k): Actor[] => [
      box(`s${k}`, 60 + k * 300, 100, 260, 110, `Shard ${k + 1}`, { size: 28, sub: "¼ of the keys", tone: "a", keys: enter(8.4 + k * 0.3) }),
      chip(`r${k}a`, 70 + k * 300, 250, 115, "copy", "c", { size: 20, keys: enter(16 + k * 0.2) }),
      chip(`r${k}b`, 195 + k * 300, 250, 115, "copy", "c", { size: 20, keys: enter(16.1 + k * 0.2) }),
    ]),
    para("p1", 80, 360, 1120, "**Sharding** (partitioning): each machine holds part of the data. More machines → more capacity.", 26, {
      keys: enter(9),
    }),
    para("p2", 80, 440, 1120, "**Replication**: each part is copied to other machines, for safety and for more reads.", 26, { keys: enter(16) }),
  ],
  say: [
    [0.3, "Picture one database with fifty terabytes and two hundred thousand writes a second. No single machine can hold that."],
    [8, "So we split the data into pieces called **shards**, and give each shard its own machine. More machines means more capacity."],
    [16, "Then we copy every shard to a couple of other machines. That is **replication**: a dead disk loses nothing, and the copies can serve reads."],
  ],
};

const rangeHash: Scene = {
  id: "range-hash",
  title: "Range or hash?",
  dur: 34,
  actors: [
    panel("rp", 50, 80, 570, 420, "Range", { tone: "info", keys: enter(0.3) }),
    chip("r1", 80, 140, 160, "A – F", "a", { keys: enter(1) }),
    chip("r2", 250, 140, 160, "G – M", "b", { keys: enter(1.2) }),
    chip("r3", 420, 140, 170, "N – Z", "c", { keys: enter(1.4) }),
    para("rg", 80, 230, 510, "Scans are easy: \"all users from G to H\" hits one shard.", 24, { tone: "ok", keys: enter(4) }),
    para("rb", 80, 330, 510, "Key by time and every new write lands on the **last** shard.", 24, { tone: "bad", keys: enter(9) }),

    panel("hp", 660, 80, 570, 420, "Hash", { tone: "ok", keys: enter(15) }),
    chip("h", 690, 140, 510, "shard = hash(key) mod 4", "none", { keys: enter(15.5) }),
    para("hg", 690, 230, 510, "Keys spread evenly, even if they arrive in order.", 24, { tone: "ok", keys: enter(18) }),
    para("hb", 690, 330, 510, "But a range query must ask **every** shard.", 24, { tone: "bad", keys: enter(23) }),
  ],
  say: [
    [0.3, "How do you decide which key goes where? One way is by **range**: names A to F on shard one, G to M on shard two, and so on."],
    [4, "Range scans are cheap, because neighbouring keys live together."],
    [9, "But if the key is a timestamp, every new write lands on the last shard, and that one machine melts."],
    [15, "The other way is by **hash**: hash the key, and take it modulo the number of shards."],
    [18, "Keys spread evenly, even when they arrive in order."],
    [23, "The price: a query over a range of keys has to ask every shard."],
  ],
};

const modN: Scene = {
  id: "mod-n",
  title: "The mod N trap",
  dur: 26,
  actors: [
    chip("k1", 120, 100, 300, "key 17: mod 4 = 1", "a", { size: 24, keys: [...enter(0.5), at(7, { text: "key 17: mod 5 = 2", tone: "bad" })] }),
    chip("k2", 490, 100, 300, "key 42: mod 4 = 2", "a", { size: 24, keys: [...enter(0.8), at(7.3, { text: "key 42: mod 5 = 2", tone: "ok" })] }),
    chip("k3", 860, 100, 300, "key 99: mod 4 = 3", "a", { size: 24, keys: [...enter(1.1), at(7.6, { text: "key 99: mod 5 = 4", tone: "bad" })] }),
    txt("add", 120, 200, 1040, "add a fifth server", 28, { tone: "ghost", keys: enter(6) }),
    txt("big", 120, 280, 1040, "about **80%** of all keys move", 40, { tone: "bad", weight: 800, keys: enter(11) }),
    para("p", 120, 400, 1040, "Moving 40 of 50 terabytes just to add one machine is not a plan.", 26, { keys: enter(16) }),
  ],
  say: [
    [0.3, "Hash mod N has a nasty surprise. Here are three keys on four servers."],
    [6, "Add a fifth server, and the answer changes for most keys."],
    [11, "On average, about eighty percent of all keys now belong somewhere else."],
    [16, "Moving forty terabytes just to add one machine is not a plan."],
  ],
};

const NODES: [string, number, Tone][] = [
  ["A", 260, "a"],
  ["B", 620, "b"],
  ["C", 1000, "c"],
];
const ring: Scene = {
  id: "ring",
  title: "Consistent hashing",
  dur: 40,
  actors: [
    arrow("line", 90, 200, 1190, 200, { tone: "ghost", keys: drawIn(0.4, 1) }),
    txt("hs", 90, 120, 1100, "hash space: 0 → 2³², then wraps back to 0", 22, { tone: "ghost", keys: enter(0.8) }),
    ...NODES.map(([n, x, tone]): Actor => chip(`n${n}`, x - 45, 174, 90, n, tone, { size: 26, keys: enter(2 + x / 1000) })),
    chip("k1", 380, 260, 110, "key", "none", { size: 20, keys: [...enter(6), ...move(9, 575, 260), at(9.8, { tone: "b" })] }),
    chip("k2", 720, 260, 110, "key", "none", {
      size: 20,
      keys: [...enter(6.3), ...move(9.2, 955, 260), at(10, { tone: "c" }), ...move(18, 755, 260), at(18.8, { tone: "d", glow: true }), at(24, { glow: false })],
    }),
    txt("walk", 90, 330, 1100, "a key walks right to the next node; that node owns it", 24, { tone: "ghost", keys: enter(9) }),
    chip("nD", 765, 174, 90, "D", "d", { size: 26, keys: [...enter(16), at(16.4, { glow: true }), at(24, { glow: false })] }),
    para("one", 90, 390, 1100, "Add node D: only keys between B and D move. About **1/N** of the data, not 80%.", 26, {
      tone: "ok",
      keys: enter(19),
    }),
    para("v", 90, 460, 1100, "Each machine takes ~100 **virtual nodes** on the line, so load stays even and a new node takes a little from everyone.", 24, {
      keys: enter(27),
    }),
  ],
  say: [
    [0.3, "**Consistent hashing** fixes this. Picture the whole hash space as a line that wraps around, like a clock."],
    [2, "Each server is hashed to a point on it."],
    [6, "A key is hashed too, and walks forward to the next server. That server owns it."],
    [16, "Now add server D between B and C. Only the keys between B and D change owner."],
    [19, "That is about one Nth of the data, instead of most of it."],
    [27, "In practice each machine takes about a hundred points, called **virtual nodes**, so load stays even and a new machine takes a small slice from everyone."],
  ],
};

const logical: Scene = {
  id: "logical",
  title: "Logical shards",
  dur: 28,
  actors: [
    txt("t", 100, 80, 1080, "4,096 **logical** shards  →  4 machines", 34, { keys: enter(0.4) }),
    ...SH.map((k): Actor =>
      box(`m${k}`, 60 + k * 300, 170, 260, 120, `Machine ${k + 1}`, {
        size: 28,
        sub: "1,024 shards",
        tone: "a",
        keys: [...enter(1 + k * 0.3), ...(k === 0 ? [at(14, { sub: "768 shards" })] : [])],
      }),
    ),
    box("m5", 960, 340, 260, 110, "Machine 5", { size: 28, sub: "+256 shards", tone: "ok", keys: enter(12) }),
    arrow("mv", 190, 296, 954, 395, { tone: "ok", text: "move whole shards", keys: drawIn(13) }),
    para("dir", 60, 470, 860, "A small map says which machine holds each shard. Keys are never hashed again.", 24, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Another common trick: split the data into many small **logical** shards up front, say four thousand and ninety-six, and place them on a few machines."],
    [12, "To grow, add a machine and move whole shards onto it. The keys inside a shard never change."],
    [18, "A small map, kept in something like ZooKeeper, says which machine holds each shard."],
  ],
};

const key: Scene = {
  id: "key",
  title: "Choosing a shard key",
  dur: 32,
  actors: [
    chip("g", 80, 90, 520, "chat messages → conversation_id", "ok", { size: 22, keys: enter(0.5) }),
    para("gt", 640, 96, 560, "One conversation, one shard: reads never fan out.", 24, { keys: enter(1) }),
    chip("b", 80, 190, 520, "orders → created_at", "bad", { size: 22, keys: enter(8) }),
    para("bt", 640, 196, 560, "Every new order hits the same shard.", 24, { tone: "bad", keys: enter(8.5) }),
    chip("h", 80, 290, 520, "celebrity account → user_id", "warn", { size: 22, keys: enter(14) }),
    para("ht", 640, 296, 560, "One key gets millions of reads: a **hot partition**.", 24, { tone: "warn", keys: enter(14.5) }),
    chip("fix", 80, 400, 1120, "split hot keys: user_id#0 … user_id#9, and read all ten", "ok", { size: 22, keys: enter(21) }),
  ],
  say: [
    [0.3, "The most important choice is the **shard key**. Pick the field your most common query filters on. Chat messages by conversation, so one conversation lives on one shard."],
    [8, "A bad key is the creation time: every new order lands on the same shard."],
    [14, "And watch out for **hot partitions**. A celebrity's account can draw millions of reads to a single key."],
    [21, "For those, split the key with a suffix, from zero to nine, so ten shards share the load, and read all ten."],
  ],
};

const FOL = [0, 1];
const leader: Scene = {
  id: "leader",
  title: "Leader and followers",
  dur: 32,
  actors: [
    box("ld", 120, 200, 320, 120, "Leader", { size: 30, sub: "takes every write", tone: "a", keys: enter(0.4) }),
    ...FOL.flatMap((k): Actor[] => [
      box(`f${k}`, 840, 100 + k * 200, 320, 110, `Follower ${k + 1}`, {
        size: 28,
        sub: k ? "async · 200 ms behind" : "sync · confirms each write",
        tone: k ? "c" : "info",
        keys: enter(3 + k * 0.4),
      }),
      arrow(`l${k}`, 446, 250 + (k ? 20 : -20), 834, 155 + k * 200, { tone: "a", text: k ? "" : "change log", keys: drawIn(3.2 + k * 0.4) }),
    ]),
    para("r", 120, 460, 1040, "Reads can go to followers, so read capacity grows with each copy.", 26, { keys: enter(10) }),
    para("s", 120, 520, 1040, "**Semi-sync**: wait for one follower, not all. A dead leader loses nothing.", 26, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "The most common replication setup has one **leader**. Every write goes to it."],
    [3, "The leader streams its change log to **followers**, which apply the same changes in the same order."],
    [10, "Reads can go to the followers, so every extra copy adds read capacity."],
    [14, "Most followers are asynchronous: fast, but slightly behind. If the leader dies, its last few writes may be lost."],
    [20, "A common middle ground is **semi-sync**: wait for one follower to confirm, not all of them. Then a dead leader loses nothing."],
  ],
};

const failover: Scene = {
  id: "failover",
  title: "Failover",
  dur: 34,
  actors: [
    box("old", 120, 100, 320, 120, "Old leader", {
      size: 28,
      sub: "epoch 7",
      tone: "a",
      keys: [...enter(0.4), at(2, { tone: "bad", badge: "💤 frozen" }), at(14, { badge: "back!", sub: "still thinks: epoch 7" })],
    }),
    box("new", 840, 100, 320, 120, "New leader", { size: 28, sub: "promoted · epoch 8", tone: "ok", keys: enter(6) }),
    box("db", 480, 330, 320, 110, "Storage", { size: 28, sub: "highest epoch seen: 8", tone: "c", keys: enter(8) }),
    arrow("w8", 1000, 226, 760, 326, { tone: "ok", text: "write · epoch 8 ✓", keys: drawIn(9) }),
    arrow("w7", 280, 226, 520, 326, { tone: "bad", text: "write · epoch 7 ✗", keys: drawIn(16) }),
    txt("split", 120, 480, 1040, "Two leaders at once is **split brain**. The epoch number, a **fencing token**, stops it.", 26, {
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "When the leader stops answering, a follower is promoted. But was the old leader dead, or just paused?"],
    [6, "The new leader gets a higher **epoch** number: eight instead of seven. Every write it sends carries that number."],
    [14, "Now the old leader wakes up from a long pause, still believing it is in charge, and tries to write with epoch seven."],
    [16, "Storage has already seen epoch eight, so it rejects the stale write."],
    [20, "Two leaders at once is called **split brain**. A number that only goes up, a **fencing token**, keeps it from doing harm."],
  ],
};

const others: Scene = {
  id: "others",
  title: "Other setups",
  dur: 26,
  actors: [
    panel("ml", 50, 80, 570, 250, "Multi-leader", { tone: "warn", keys: enter(0.3) }),
    para("mlt", 80, 140, 510, "One leader per region, so writes stay local.\nTwo regions can edit the same row: conflicts must be merged.", 24, {
      keys: enter(0.8),
    }),
    panel("ll", 660, 80, 570, 250, "Leaderless", { tone: "info", keys: enter(10) }),
    para("llt", 690, 140, 510, "Write to any W replicas, read from R (Dynamo, Cassandra).\nStale copies are fixed by read repair and background sync.", 24, {
      keys: enter(10.5),
    }),
    para("p", 80, 390, 1120, "Most systems start with a single leader. Reach for the others when you must write in many regions.", 26, {
      tone: "ok",
      keys: enter(19),
    }),
  ],
  say: [
    [0.3, "Two other setups. **Multi-leader**: one leader per region, so writes stay local. But two regions can change the same row, and the conflict has to be merged."],
    [10, "**Leaderless**, like Cassandra: write to any W replicas, read from R. Stale copies are repaired when they are read, and by syncing in the background."],
    [19, "Most systems start with a single leader, and move on only when they must accept writes in many regions."],
  ],
};

const STEPS: [string, Tone][] = [
  ["1 · dual-write", "a"],
  ["2 · backfill", "b"],
  ["3 · verify", "c"],
  ["4 · switch reads", "info"],
  ["5 · stop old writes", "ok"],
];
const reshard: Scene = {
  id: "reshard",
  title: "Resharding live",
  dur: 28,
  actors: [
    ...STEPS.flatMap(([s, tone], k): Actor[] => [
      chip(`s${k}`, 60 + k * 238, 120, 206, s, tone, { size: 21, keys: enter(1 + k * 3.5) }),
      ...(k ? [arrow(`a${k}`, 60 + k * 238 - 28, 146, 60 + k * 238 - 4, 146, { keys: drawIn(0.8 + k * 3.5, 0.3) })] : []),
    ]),
    para("p1", 80, 250, 1120, "Every step can be rolled back until the last one.", 26, { keys: enter(18) }),
    para("p2", 80, 320, 1120, "Plan it before you need it: logical shards, tooling and a runbook.", 26, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Finally, moving data between shards while the system stays live. First, write to both the old and the new place."],
    [4.5, "Then copy the old data across in the background."],
    [8, "Check that both sides match."],
    [11.5, "Move reads over to the new shards, and finally stop writing to the old ones."],
    [18, "Every step can be undone until the last one. Plan it before you need it."],
  ],
};

const recap = recapScene(
  [
    "**Shard** to grow capacity, **replicate** for safety and reads",
    "Range keeps scans cheap; hash spreads load evenly",
    "**Consistent hashing** + virtual nodes: add a node, move ~1/N",
    "Pick the shard key your main query filters on; split hot keys",
    "Leader + followers; **fencing tokens** stop split brain",
  ],
  [
    "Shard to grow capacity, and replicate for safety and more reads.",
    "Range sharding keeps scans cheap. Hash sharding spreads load evenly.",
    "Consistent hashing with virtual nodes means adding a node moves only a small slice of the data.",
    "Pick the shard key your main query filters on, and split hot keys.",
    "Use a leader with followers, and fencing tokens to stop split brain.",
  ],
  "Now open the consistent hashing ring in this lesson and add a node yourself.",
);

const spec: ExplainerSpec = {
  slug: "sharding-replication",
  title: "Sharding & Replication",
  subtitle: "Split it, then copy it",
  scenes: [intro, why, rangeHash, modN, ring, logical, key, leader, failover, others, reshard, recap],
};

export default spec;
