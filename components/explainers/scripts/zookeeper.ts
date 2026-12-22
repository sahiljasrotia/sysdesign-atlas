import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * ZooKeeper and etcd, explained from zero: majority quorums and why ensembles are odd-sized, sessions,
 * ephemeral and sequential nodes and watches, the lock recipe without a herd, fencing a paused leader,
 * and what these systems are (and aren't) for.
 */

const intro = introScene(
  "ZooKeeper & etcd",
  "small, strongly consistent coordination",
  "Quorum · sessions · locks · fencing",
  "🗳️ 🔒 👀 🛡️",
  [
    [0.4, "ZooKeeper and etcd, explained from zero in about three minutes."],
    [6, "Small stores that a whole cluster trusts to agree on who's in charge."],
  ],
);

const quorum: Scene = {
  id: "quorum",
  title: "A majority must agree",
  dur: 32,
  actors: [
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      box(`s${k}`, 60 + k * 240, 90, 210, 90, `Server ${k + 1}`, {
        size: 24,
        sub: k === 0 ? "leader" : "follower",
        tone: k === 0 ? "ok" : "info",
        keys: k >= 3 ? [...enter(0.5 + k * 0.15), at(11, { tone: "bad", sub: "down" })] : k === 2 ? [...enter(0.8), at(16, { tone: "bad", sub: "down" })] : enter(0.5 + k * 0.15),
      }),
    ),
    chip("w", 60, 230, 560, "a write needs a majority: 3 of 5", "ok", { size: 21, keys: [...enter(6), at(16, { tone: "bad", text: "only 2 of 5 left → writes stop" })] }),
    para("p1", 60, 320, 1160, "Lose the majority and writes **stop**: consistency over availability.", 24, { tone: "warn", keys: enter(16) }),
    para("p2", 60, 400, 1160, "**2f + 1** servers survive f failures. Five survive two.", 24, { keys: enter(22) }),
    para("p3", 60, 480, 1160, "Why not four? It needs three to agree, so it survives only one, like three.", 23, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "ZooKeeper and etcd are small, replicated stores that run consensus across three or five servers."],
    [6, "A write needs a majority. With five servers, three must agree."],
    [11, "Lose two servers, and the other three still form a majority."],
    [16, "Lose a third, and writes stop. These systems choose consistency over availability."],
    [22, "In general, two f plus one servers survive f failures."],
    [27, "Why not four? Four still needs three to agree, so it survives only one failure, same as three."],
  ],
};

const sessions: Scene = {
  id: "sessions",
  title: "Sessions, ephemeral nodes, watches",
  dur: 32,
  actors: [
    box("c", 60, 80, 300, 100, "Worker 3", { size: 26, sub: "session alive", tone: "ok", keys: [...enter(0.3), at(10, { tone: "bad", sub: "stopped heartbeating" })] }),
    arrow("hb", 366, 130, 554, 130, { text: "heartbeats", keys: drawIn(1.5) }),
    chip("e", 560, 110, 520, "/workers/worker-3   (ephemeral)", "info", { size: 21, keys: [...enter(4), at(12, { strike: true, tone: "ghost" })] }),
    para("p1", 60, 240, 1160, "**Ephemeral** nodes vanish when their session expires: membership and failure detection for free.", 24, { keys: enter(10) }),
    para("p2", 60, 340, 1160, "**Sequential** nodes get an increasing suffix. **Watches** tell clients when something changes.", 23, { keys: enter(19) }),
    para("p3", 60, 430, 1160, 'Service discovery, config and "who\'s alive" are built from these pieces.', 22, { tone: "ghost", keys: enter(26) }),
  ],
  say: [
    [0.3, "Clients hold sessions kept alive by heartbeats."],
    [4, "A worker registers itself with an ephemeral node, which lives only as long as its session."],
    [10, "If the worker dies and stops heartbeating, the session expires and the node disappears. That's membership and failure detection for free."],
    [19, "Sequential nodes get an increasing number in their name, and watches notify clients when something changes."],
    [26, "Service discovery, configuration and who's alive are all built from these pieces."],
  ],
};

const lock: Scene = {
  id: "lock",
  title: "A lock without a herd",
  dur: 30,
  actors: [
    chip("l1", 60, 80, 400, "lock-0001  → holds the lock", "ok", { size: 20, keys: enter(0.5) }),
    chip("l2", 60, 150, 400, "lock-0002  watches 0001", "info", { size: 20, keys: enter(1) }),
    chip("l3", 60, 220, 400, "lock-0003  watches 0002", "info", { size: 20, keys: enter(1.5) }),
    chip("herd", 500, 150, 720, "everyone watches 0001 → 1,000 clients wake at once", "bad", { size: 20, keys: [...enter(9), at(16, { strike: true, tone: "ghost" })] }),
    para("p1", 60, 320, 1160, "Each waiter watches **only the node before it**. When 0001 goes, only 0002 wakes.", 24, { tone: "ok", keys: enter(16) }),
    para("p2", 60, 400, 1160, "Holder crashes? Its ephemeral node vanishes and the lock passes on, in order.", 23, { keys: enter(24) }),
  ],
  say: [
    [0.3, "Here's the lock recipe. Each client creates an ephemeral, sequential node under the lock."],
    [6, "The lowest number holds the lock."],
    [9, "If every waiter watched that node, a release would wake a thousand clients at once: the herd effect."],
    [16, "Instead, each waiter watches only the node just before it. When the holder finishes, only the next client wakes."],
    [24, "And if the holder crashes, its ephemeral node disappears, so the lock passes on, in order."],
  ],
};

const fencing: Scene = {
  id: "fencing",
  title: "Fencing a paused leader",
  dur: 36,
  actors: [
    box("a", 60, 80, 340, 100, "Leader A", { size: 26, sub: "token 33", tone: "ok", keys: [...enter(0.3), at(6, { tone: "warn", sub: "paused, session expired" })] }),
    box("b", 460, 80, 340, 100, "Leader B", { size: 26, sub: "token 34", tone: "ok", keys: enter(12) }),
    box("s", 860, 80, 360, 100, "Storage", { size: 26, sub: "highest token seen: 34", tone: "info", keys: enter(12.5) }),
    chip("rej", 860, 210, 360, "A writes with 33 → rejected", "bad", { size: 20, keys: enter(21) }),
    para("p1", 60, 320, 1160, "The service never splits brain. Your **clients** still can: a paused leader wakes up and acts.", 23, { keys: enter(16) }),
    para("p2", 60, 410, 1160, "Pass a **fencing token**: the zxid, the etcd revision or a lease ID. Storage refuses older tokens.", 23, { tone: "ok", keys: enter(26) }),
  ],
  say: [
    [0.3, "The coordination service itself never ends up with two leaders. A minority can't elect anyone."],
    [6, "But clients can still misbehave. Leader A freezes in a long pause, and its session expires."],
    [12, "Leader B is elected with a higher token."],
    [16, "Then A wakes up and tries to write, still thinking it leads."],
    [21, "Storage has already seen token thirty-four, so it rejects thirty-three."],
    [26, "So every lock or leadership should carry a fencing token, like ZooKeeper's transaction ID or etcd's revision, and the resource must check it."],
  ],
};

const use: Scene = {
  id: "use",
  title: "What they're for",
  dur: 24,
  actors: [
    chip("u0", 60, 80, 540, "elect one scheduler or shard owner", "ok", { size: 20, keys: enter(0.5) }),
    chip("u1", 640, 80, 580, "locks where correctness matters", "ok", { size: 20, keys: enter(3) }),
    chip("u2", 60, 160, 540, "service membership", "ok", { size: 20, keys: enter(5) }),
    chip("u3", 640, 160, 580, "cluster metadata: Kubernetes, Kafka", "ok", { size: 20, keys: enter(7) }),
    chip("no", 60, 260, 540, "a general database", "bad", { size: 20, keys: [...enter(12), at(13, { strike: true })] }),
    para("p", 60, 350, 1160, "Small data, modest writes, **strong guarantees**. Keep it that way.", 24, { keys: enter(16) }),
  ],
  say: [
    [0.3, "Use them to elect a single scheduler or shard owner, for locks where correctness matters, for membership, and for cluster metadata. Kubernetes keeps all its state in etcd."],
    [12, "Don't use them as a general database. They hold small data, take modest write rates, and give strong guarantees. Keep it that way."],
  ],
};

const recap = recapScene(
  [
    "A **majority** must agree: 3 or 5 servers",
    "**Ephemeral** nodes = membership for free",
    "Locks: sequential nodes, **watch your predecessor**",
    "A paused leader needs a **fencing token**",
    "Coordination only, not a database",
  ],
  [
    "A majority must agree, so run three or five servers.",
    "Ephemeral nodes give you membership for free.",
    "For locks, use sequential nodes and watch only your predecessor.",
    "A paused leader can still act, so use a fencing token.",
    "And keep them for coordination, not as a database.",
  ],
  "Now open the coordination playground in this lesson, and pause the leader past its session.",
);

const spec: ExplainerSpec = {
  slug: "zookeeper",
  title: "ZooKeeper & etcd",
  subtitle: "small, strongly consistent coordination",
  scenes: [intro, quorum, sessions, lock, fencing, use, recap],
};

export default spec;
