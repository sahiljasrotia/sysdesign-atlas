import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { box, chip, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Gossip and DHTs from zero: epidemic spread in O(log N) rounds, heartbeats, suspicion and indirect probes,
 * partitions, consistent hashing with virtual nodes, and finger-table routing.
 */

const intro = introScene(
  "Gossip & DHTs",
  "no central server needed",
  "Gossip · failure detection · hash ring · routing",
  "🗣️ 💓 💍 🧭",
  [
    [0.4, "Gossip protocols and distributed hash tables, explained from zero in about two minutes."],
    [5, "How does a cluster of thousands of nodes know who's alive, and who owns which key, with no one in charge?"],
  ],
);

const spread: Scene = {
  id: "spread",
  title: "Gossip spreads fast",
  dur: 28,
  actors: [
    ...Array.from({ length: 16 }, (_, k): Actor => {
      const round = k === 0 ? 0 : k < 3 ? 1 : k < 9 ? 2 : 3;
      return box(`n${k}`, 60 + (k % 8) * 140, 80 + Math.floor(k / 8) * 110, 120, 90, `${k}`, {
        size: 24,
        tone: round === 0 ? "ok" : "ghost",
        keys: [...enter(0.3), ...(round ? [at(4 + round * 4, { tone: "ok" })] : [])],
      });
    }),
    chip("f", 60, 330, 640, "each round, swap state with 2 random peers", "info", { size: 21, keys: enter(3) }),
    chip("l", 60, 420, 640, "1,000 nodes: about 10 rounds", "ok", { size: 21, keys: enter(18) }),
    para("p", 760, 330, 460, "Constant work per node; lost messages just slow it a little.", 22, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "Node zero learns something new, like a config change."],
    [3, "Every second, each node swaps what it knows with a couple of random peers."],
    [8, "The news spreads like a rumor: a few nodes, then many, then everyone."],
    [18, "Because it multiplies each round, even a thousand nodes hear it in about ten rounds."],
    [22, "Each node does the same small amount of work, and lost messages only slow things down a little."],
  ],
};

const detect: Scene = {
  id: "detect",
  title: "Who is dead?",
  dur: 30,
  actors: [
    chip("h", 60, 70, 640, "heartbeat counter: bumped every round", "info", { size: 21, keys: enter(0.3) }),
    chip("q", 60, 160, 640, "node 7's counter stops for 5 rounds", "warn", { size: 21, keys: enter(5) }),
    chip("ip", 60, 250, 640, "ask 3 peers to probe it (indirect)", "info", { size: 21, keys: enter(10) }),
    chip("s", 60, 340, 640, "suspect → still quiet → dead", "bad", { size: 21, keys: enter(15) }),
    chip("fp", 60, 430, 640, "short timeouts on a lossy network: false deaths", "bad", { size: 20, keys: enter(21) }),
    para("p", 760, 90, 460, "A higher heartbeat from node 7 **refutes** the suspicion.", 22, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "Each node bumps its own heartbeat counter every round, and gossip carries those counters around."],
    [5, "If node seven's counter stops moving for a while, something's wrong."],
    [10, "Before blaming it, ask a few other nodes to try reaching it. Maybe it's only your own link."],
    [15, "If nobody can, mark it suspect, and only later, dead. A newer heartbeat cancels the suspicion."],
    [21, "Skip those steps on a lossy network, and healthy nodes keep getting declared dead."],
  ],
};

const split: Scene = {
  id: "split",
  title: "Partitions",
  dur: 22,
  actors: [
    chip("a", 60, 70, 520, "nodes 0–7 think 8–15 are dead", "warn", { size: 21, keys: enter(0.3) }),
    chip("b", 640, 70, 520, "nodes 8–15 think 0–7 are dead", "warn", { size: 21, keys: enter(0.8) }),
    chip("h", 60, 170, 640, "network heals: heartbeats flow, views merge", "ok", { size: 21, keys: enter(7) }),
    para("p", 60, 280, 1160, "Gossip views can **disagree**. Use it for \"who's probably up\", and consensus for decisions like leadership.", 23, { keys: enter(13) }),
  ],
  say: [
    [0.3, "When the network splits, each half decides the other half is dead. Both views are consistent from the inside."],
    [7, "When it heals, the newer heartbeats flow across and everyone agrees again."],
    [13, "So gossip is right for who's probably alive, but decisions like who leads need a real consensus protocol."],
  ],
};

const ring: Scene = {
  id: "ring",
  title: "Who owns a key?",
  dur: 30,
  actors: [
    chip("m", 60, 70, 640, "hash(key) mod N: add a node, 94% of keys move", "bad", { size: 20, keys: enter(0.3) }),
    chip("r", 60, 160, 640, "hash ring: a key belongs to the next node clockwise", "ok", { size: 20, keys: enter(6) }),
    chip("v", 60, 250, 640, "64 virtual nodes each: ~6% moves, evenly", "ok", { size: 20, keys: enter(12) }),
    chip("f", 60, 360, 640, "finger table: jumps of 1, 2, 4, 8… → log N hops", "info", { size: 20, keys: enter(18) }),
    chip("fm", 60, 450, 640, "or everyone knows the ring: 1 hop (Cassandra)", "info", { size: 20, keys: enter(24) }),
  ],
  say: [
    [0.3, "Now, which node holds a key? Hashing modulo the node count breaks badly: add one node and almost every key moves."],
    [6, "On a hash ring, a key belongs to the next node clockwise, so a new node only takes over the slice before it."],
    [12, "Give each node many virtual positions, and the load evens out, with a little taken from everyone."],
    [18, "To find the owner, a finger table keeps pointers one, two, four, eight steps away, so each hop halves the distance."],
    [24, "Inside a data center, systems like Cassandra simply let every node know the whole ring, for one hop."],
  ],
};

const recap = recapScene(
  [
    "Gossip reaches everyone in **O(log N)** rounds",
    "Heartbeats; **indirect probes**; suspect → dead",
    "Views can disagree: **consensus** for decisions",
    "**Hash ring + virtual nodes**: little moves",
    "Routing: **1 hop** or **log N** hops",
  ],
  [
    "Gossip reaches everyone in a logarithmic number of rounds.",
    "Detect failures with heartbeats, indirect probes, and suspicion before death.",
    "Gossip views can disagree, so use consensus for decisions.",
    "A hash ring with virtual nodes moves few keys.",
    "And routing takes one hop, or a logarithmic number of hops.",
  ],
  "Now open the gossip playground in this lesson, and split the network in two.",
);

const spec: ExplainerSpec = {
  slug: "gossip-dht",
  title: "Gossip & DHTs",
  subtitle: "no central server needed",
  scenes: [intro, spread, detect, split, ring, recap],
};

export default spec;
