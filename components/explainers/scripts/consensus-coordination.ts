import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Consensus and coordination, explained from zero: why a majority, Raft leader election with terms
 * and random timeouts, log replication committed on a majority, leases with fencing tokens against
 * paused old leaders, and why wall clocks can't order events (Lamport/vector clocks, TrueTime/HLC).
 */

const intro = introScene(
  "Consensus & Leader Election",
  "agreeing when machines fail",
  "Majorities · Raft · leases · fencing tokens · clocks",
  "🗳️ 👑 🔒 ⏰",
  [
    [0.4, "Consensus and leader election, explained from zero in about three minutes."],
    [4.5, "Several machines must agree on one leader and one history, even while some of them crash."],
  ],
);

const election: Scene = {
  id: "election",
  title: "Electing a leader",
  dur: 36,
  actors: [
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      box(`n${k}`, 60 + k * 240, 90, 200, 100, `node ${k + 1}`, {
        size: 24,
        sub: "follower",
        tone: "ghost",
        keys: [
          ...enter(0.3 + k * 0.2),
          ...(k === 2 ? [at(5, { tone: "warn" as Tone, sub: "candidate · term 2" }), at(12, { tone: "ok" as Tone, sub: "leader · term 2" })] : []),
          ...(k === 4 ? [at(18, { tone: "bad" as Tone, sub: "down" })] : []),
          ...(k === 0 ? [at(19, { tone: "bad" as Tone, sub: "down" })] : []),
        ],
      }),
    ),
    ...[0, 1, 3].map((k, i): Actor => chip(`v${k}`, 70 + k * 240, 220, 180, "vote ✓", "ok", { size: 20, keys: enter(8 + i * 0.3) })),
    para("p1", 60, 330, 1160, "No word from a leader for a **random** timeout? Ask for votes. A **majority** wins.", 24, { keys: enter(5) }),
    para("p2", 60, 420, 1160, "5 nodes survive **2** failures: 3 can still form a majority.", 24, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "Raft is the algorithm most systems use. Every node starts as a follower, waiting to hear from a leader."],
    [5, "If a node hears nothing for a random timeout, it becomes a candidate, starts a new term, and asks the others for votes."],
    [8, "Once a majority votes for it…"],
    [12, "…it becomes the leader for that term. The random timeouts make it unlikely that two nodes ask at once."],
    [18, "Five nodes can lose two and still form a majority of three. In general, two f plus one nodes survive f failures."],
  ],
};

const log: Scene = {
  id: "log",
  title: "Replicating the log",
  dur: 30,
  actors: [
    box("ld", 60, 90, 280, 100, "Leader", { size: 26, tone: "ok", keys: enter(0.3) }),
    code("lg", 60, 220, 280, 150, "1  set x = 1\n2  set y = 7\n3  set x = 4", { size: 22, keys: enter(0.8) }),
    ...[0, 1, 2, 3].map((k): Actor => {
      const has = k < 2;
      return chip(`f${k}`, 500, 90 + k * 80, 460, has ? `follower ${k + 1}: has entry 3` : `follower ${k + 1}: not yet`, has ? "ok" : "ghost", { size: 20, keys: enter(5 + k * 0.4) });
    }),
    ...[0, 1, 2, 3].map((k): Actor => arrow(`a${k}`, 346, 140, 494, 116 + k * 80, { tone: "ghost", keys: drawIn(4.5 + k * 0.2, 0.3) })),
    para("c", 500, 430, 720, "Leader + 2 = **3 of 5** → entry 3 is **committed**.", 24, { tone: "ok", keys: enter(12) }),
  ],
  say: [
    [0.3, "Every change goes to the leader, which appends it to its log."],
    [5, "The leader sends each entry to the followers."],
    [12, "Once a majority has it, the entry is committed, and can never be lost, even if the leader dies a moment later."],
    [20, "A new leader can only be elected if its log is up to date, so committed entries always survive."],
  ],
};

const fencing: Scene = {
  id: "fencing",
  title: "Leases and fencing tokens",
  dur: 34,
  actors: [
    box("ls", 460, 70, 360, 90, "Lock service", { size: 24, sub: "etcd, ZooKeeper", tone: "info", keys: enter(0.3) }),
    box("a", 60, 230, 340, 100, "Node A · token 33", { size: 22, tone: "a", keys: [...enter(1), at(6, { tone: "warn" as Tone, sub: "paused 💤 lease expired" })] }),
    box("b", 880, 230, 340, 100, "Node B · token 34", { size: 22, tone: "ok", keys: enter(11) }),
    box("st", 460, 400, 360, 100, "Storage", { size: 24, tone: "b", keys: [...enter(12), at(19, { sub: "rejects 33: already saw 34", tone: "ok" as Tone })] }),
    arrow("w2", 1000, 336, 826, 430, { tone: "ok", text: "write · 34", keys: drawIn(13, 0.4) }),
    arrow("w1", 280, 336, 454, 430, { tone: "bad", text: "write · 33", keys: drawIn(17, 0.4) }),
  ],
  say: [
    [0.3, "Locks and leadership come with a lease: they expire unless renewed. Each grant also gets a number that only goes up, a fencing token."],
    [6, "Node A holds token thirty three, then freezes in a long pause. Its lease runs out."],
    [11, "Node B gets the lock with token thirty four, and writes."],
    [17, "Then A wakes up, still believing it holds the lock, and tries to write."],
    [19, "Storage rejects it, because it has already seen a higher token. The paused node can't corrupt anything."],
  ],
};

const clocks: Scene = {
  id: "clocks",
  title: "Don't trust the clock",
  dur: 30,
  actors: [
    emo("c1", 60, 80, "🕰️", 44, { keys: enter(0.3) }),
    code("t1", 160, 80, 380, 56, "server A  10:00:00.120", { size: 21, keys: enter(0.3) }),
    emo("c2", 600, 80, "🕰️", 44, { keys: enter(0.6) }),
    code("t2", 700, 80, 380, 56, "server B  10:00:00.095", { size: 21, keys: enter(0.6) }),
    para("p", 60, 180, 1160, "Wall clocks **drift**. Never order events across servers by timestamp.", 24, { tone: "bad", keys: enter(5) }),
    chip("l", 60, 270, 560, "Lamport clock: a counter, +1 per event", "info", { size: 20, keys: enter(11) }),
    chip("v", 660, 270, 560, "Vector clock: spots concurrent edits", "a", { size: 20, keys: enter(16) }),
    chip("h", 60, 360, 1160, "Spanner's TrueTime, hybrid clocks: real time with a known error bound", "ok", { size: 20, keys: enter(21) }),
  ],
  say: [
    [0.3, "One more trap: time. Every server's clock drifts a little."],
    [5, "So you can't order events across servers by their timestamps. A later event can carry an earlier time."],
    [11, "A Lamport clock is just a counter passed along with every message. It gives an order that respects cause and effect."],
    [16, "Vector clocks go further, and can tell when two edits happened concurrently."],
    [21, "And systems like Spanner use real time with a known error bound, waiting out the uncertainty."],
  ],
};

const recap = recapScene(
  [
    "A **majority** decides; 2f + 1 nodes survive f failures",
    "Raft: **random timeouts**, terms, votes",
    "An entry is committed once a **majority** has it",
    "**Leases + fencing tokens** stop paused leaders",
    "Don't order events by **wall clocks**",
  ],
  [
    "A majority decides. Two f plus one nodes survive f failures.",
    "Raft elects a leader with random timeouts, terms, and votes.",
    "An entry is committed once a majority has it.",
    "Leases and fencing tokens stop a paused old leader.",
    "And never order events by wall clocks.",
  ],
  "Now open the Raft election in this lesson, and kill the leader yourself.",
);

const spec: ExplainerSpec = {
  slug: "consensus-coordination",
  title: "Consensus & Leader Election",
  subtitle: "Agreeing when machines fail",
  scenes: [intro, election, log, fencing, clocks, recap],
};

export default spec;
