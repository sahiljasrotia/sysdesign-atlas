import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Cassandra, explained from zero: partitions and clustering columns, query-first tables, the token ring
 * with no leader, the LSM write path with last-write-wins and tombstones, tunable consistency, and how
 * replicas heal, including how skipped repair brings deleted data back.
 */

const intro = introScene(
  "Cassandra",
  "leaderless, write-heavy, multi-datacenter",
  "Partitions · ring · LSM writes · quorum · repair",
  "💍 ✍️ ⚖️ 🪦",
  [
    [0.4, "Cassandra, explained from zero in about three minutes."],
    [5, "A chat app writes millions of messages a minute, across three continents."],
  ],
);

const model: Scene = {
  id: "model",
  title: "Partitions and clustering",
  dur: 28,
  actors: [
    code(
      "t",
      60,
      70,
      1160,
      150,
      "CREATE TABLE messages (\n  convo_id uuid, sent_at timeuuid, author text, body text,\n  PRIMARY KEY ((convo_id), sent_at)\n) WITH CLUSTERING ORDER BY (sent_at DESC);",
      { size: 20, keys: enter(0.3) },
    ),
    chip("pk", 60, 260, 520, "partition key: convo_id → which nodes", "info", { size: 20, keys: enter(6) }),
    chip("ck", 640, 260, 580, "clustering: sent_at → order inside", "ok", { size: 20, keys: enter(10) }),
    para("p1", 60, 350, 1160, '"Latest 50 messages" is **one partition, already sorted**.', 25, { tone: "ok", keys: enter(15) }),
    para("p2", 60, 430, 1160, "Design **query-first**: one table per access pattern, denormalized. No joins.", 24, { tone: "warn", keys: enter(21) }),
  ],
  say: [
    [0.3, "Cassandra stores data in partitions. Here, every message in a conversation lives in one partition."],
    [6, "The partition key decides which nodes own the data."],
    [10, "Clustering columns sort rows inside the partition, newest first."],
    [15, "So the latest fifty messages are one partition, already in order. One read."],
    [21, "That's the rule: design query first. One table per access pattern, denormalized, and no joins."],
  ],
};

const ring: Scene = {
  id: "ring",
  title: "A ring with no leader",
  dur: 26,
  actors: [
    ...[0, 1, 2, 3, 4, 5].map((k): Actor =>
      box(`n${k}`, 60 + k * 195, 90, 175, 80, `Node ${k + 1}`, {
        size: 22,
        keys:
          k >= 1 && k <= 3
            ? [...enter(0.5 + k * 0.15), at(5, { tone: "ok", sub: "replica" })]
            : k === 5
              ? [...enter(1.3), at(10, { tone: "info", sub: "coordinator" })]
              : enter(0.5),
      }),
    ),
    chip("key", 60, 220, 600, "token(convo 9) → nodes 2, 3, 4  (RF = 3)", "info", { size: 20, keys: enter(5) }),
    para("p1", 60, 310, 1160, "**No leader.** Any node can take a request and coordinate it.", 25, { keys: enter(10) }),
    para("p2", 60, 390, 1160, "Each node owns many small ranges, so adding a node moves only a slice.", 23, { tone: "ghost", keys: enter(17) }),
  ],
  say: [
    [0.3, "Nodes form a ring. The partition key is hashed to a token, and the next three nodes around the ring hold copies."],
    [5, "With a replication factor of three, conversation nine lives on nodes two, three and four."],
    [10, "There's no leader. Any node can take a request, here node six, and coordinate it to the replicas."],
    [17, "Each node owns many small ranges, so adding a node moves only a slice of the data."],
  ],
};

const writes: Scene = {
  id: "writes",
  title: "Writes are appends",
  dur: 36,
  actors: [
    box("cl", 60, 80, 300, 90, "Commit log", { size: 24, sub: "append, for crashes", tone: "info", keys: enter(0.3) }),
    box("mt", 60, 200, 300, 90, "Memtable", { size: 24, sub: "sorted, in memory", tone: "info", keys: enter(1) }),
    arrow("fl", 366, 245, 494, 245, { text: "flush", keys: drawIn(6) }),
    ...[0, 1, 2].map((k): Actor => box(`s${k}`, 500, 70 + k * 80, 260, 64, `SSTable ${k + 1}`, { size: 20, tone: "ghost", keys: enter(6.2 + k * 0.3) })),
    arrow("cp", 766, 182, 894, 182, { text: "compaction", keys: drawIn(11) }),
    box("big", 900, 130, 320, 104, "SSTable", { size: 24, sub: "merged, newest wins", tone: "ok", keys: enter(11.5) }),
    para("p1", 60, 340, 1160, "Writes are **appends**: cheap and fast. Reads may check several files; Bloom filters skip most.", 24, { keys: enter(17) }),
    para("p2", 60, 420, 1160, "Conflicts: **last write wins** by timestamp. A delete is a marker: a **tombstone**.", 24, { tone: "warn", keys: enter(27) }),
  ],
  say: [
    [0.3, "A write is appended to the commit log for safety, and added to a sorted table in memory."],
    [6, "When the memtable fills, it's flushed to disk as an immutable SSTable."],
    [11, "In the background, compaction merges SSTables and keeps the newest version of each row."],
    [17, "So writes are just appends, which is why Cassandra takes huge write volumes. A read may check several files, and Bloom filters let it skip most of them."],
    [27, "Conflicts are settled by timestamp: the last write wins. And a delete doesn't remove anything yet. It writes a marker called a tombstone."],
  ],
};

const consistency: Scene = {
  id: "consistency",
  title: "Tunable consistency",
  dur: 34,
  actors: [
    chip("f", 60, 70, 700, "R + W > RF  →  reads overlap the latest write", "ok", { size: 21, keys: enter(0.3) }),
    ...[0, 1, 2].map((k): Actor =>
      box(`r${k}`, 60 + k * 300, 160, 260, 90, `Replica ${k + 1}`, {
        size: 24,
        tone: "info",
        keys: k === 2 ? [...enter(1), at(16, { tone: "bad", sub: "down" })] : k === 1 ? [...enter(1), at(20, { tone: "bad", sub: "down" })] : enter(1),
      }),
    ),
    chip("qw", 60, 300, 360, "QUORUM write: 2 of 3", "ok", { size: 20, keys: enter(10) }),
    chip("qr", 460, 300, 360, "QUORUM read: 2 of 3", "ok", { size: 20, keys: enter(11) }),
    para("p1", 60, 390, 1160, "One replica down? QUORUM still works. Two down: QUORUM fails, ONE answers, maybe stale.", 23, { keys: enter(16) }),
    para("p2", 60, 470, 1160, "Need compare-and-set? **Lightweight transactions** use Paxos, at about 4× the latency.", 23, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "Consistency is chosen per request. If the replicas you write to and the replicas you read from add up to more than three, they overlap, so the read sees the latest write."],
    [10, "The usual choice is quorum: two of three for writes, and two of three for reads."],
    [16, "With one replica down, quorum still works."],
    [20, "With two down, quorum fails. Level one still answers, but it might be stale."],
    [27, "For compare-and-set, lightweight transactions run Paxos, at about four times the latency."],
  ],
};

const repair: Scene = {
  id: "repair",
  title: "Repair, or deletes come back",
  dur: 40,
  actors: [
    chip("hh", 60, 70, 560, "hinted handoff: replay writes a node missed", "ok", { size: 20, keys: enter(0.3) }),
    chip("rr", 660, 70, 560, "read repair: fix mismatches on read", "ok", { size: 20, keys: enter(5) }),
    box("n", 60, 170, 360, 100, "Node 3", { size: 26, sub: "down during a delete", tone: "warn", keys: enter(10) }),
    box("o", 480, 170, 360, 100, "Other replicas", { size: 26, sub: "tombstone, purged after 10 days", tone: "ghost", keys: enter(15) }),
    box("z", 900, 170, 320, 100, "Zombie row", { size: 26, sub: "copied back by repair", tone: "bad", keys: enter(20) }),
    para("p1", 60, 320, 1160, "Run **full repair** within gc_grace_seconds (10 days), or deleted data **comes back**.", 24, { tone: "bad", keys: enter(28) }),
    para("p2", 60, 400, 1160, "And bound partitions with time buckets (**convo#2026-12**) so none grows forever.", 23, { keys: enter(33) }),
  ],
  say: [
    [0.3, "Replicas drift, so Cassandra heals them. Hinted handoff replays writes a node missed while it was down. Read repair fixes mismatches seen during a read."],
    [10, "But here's the famous trap. Node three is down while a row is deleted."],
    [15, "The other replicas keep the tombstone, then purge it after ten days."],
    [20, "Node three comes back with the old row and no tombstone. Repair copies the row back. Deleted data has come back to life."],
    [28, "So run full repair more often than the tombstone grace period."],
    [33, "And bound partitions with time buckets, so no partition grows forever."],
  ],
};

const recap = recapScene(
  [
    "Partition key → nodes; **clustering** → order",
    "Design **query-first**, one table per pattern",
    "Writes are appends; **last write wins**",
    "**R + W > RF**, usually QUORUM",
    "**Repair** within the grace period, or deletes come back",
  ],
  [
    "The partition key picks the nodes, and clustering columns set the order.",
    "Design query first, with one table per access pattern.",
    "Writes are appends, and the last write wins.",
    "Overlap reads and writes, usually with quorum.",
    "And repair within the grace period, or deleted data comes back.",
  ],
  "Now open the Cassandra playground in this lesson, and take two replicas down during a quorum read.",
);

const spec: ExplainerSpec = {
  slug: "cassandra",
  title: "Cassandra",
  subtitle: "leaderless, write-heavy, multi-datacenter",
  scenes: [intro, model, ring, writes, consistency, repair, recap],
};

export default spec;
