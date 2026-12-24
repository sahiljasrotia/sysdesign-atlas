import { at, enter, type ExplainerSpec } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Retries, timeouts and backpressure from zero: timeouts, retry storms and metastable failure, backoff with
 * jitter, retrying at one layer only, bounded queues and load shedding, and circuit breakers.
 */

const intro = introScene(
  "Retries & Backpressure",
  "how a blip becomes an outage",
  "Timeouts · jitter · bounded queues · breakers",
  "🔁 ⏳ 🚦 🧯",
  [
    [0.4, "Retries, timeouts and backpressure, explained from zero in about two minutes."],
    [5, "Retries feel safe. Done carelessly, they turn a five-second blip into an hour-long outage."],
  ],
);

const storm: Scene = {
  id: "storm",
  title: "The retry storm",
  dur: 30,
  actors: [
    chip("a", 60, 70, 560, "service at 70% load, healthy", "ok", { size: 21, keys: enter(0.3) }),
    chip("b", 60, 160, 560, "5 s blip: requests time out", "warn", { size: 21, keys: enter(5) }),
    chip("c", 60, 250, 560, "every client retries 3×: load ×4", "bad", { size: 21, keys: enter(10) }),
    chip("d", 60, 340, 560, "blip is over, but it stays down", "bad", { size: 21, keys: [...enter(16), at(16, { glow: true })] }),
    para("p", 680, 90, 540, "This is a **metastable failure**: the retries themselves keep it overloaded.", 23, { keys: enter(21) }),
  ],
  say: [
    [0.3, "Picture a healthy service running at seventy percent of its capacity."],
    [5, "It has a five-second hiccup, and some requests time out."],
    [10, "Every client retries, three times. Now the service gets several times its normal traffic."],
    [16, "The hiccup is long gone, but the service can't recover, because it's drowning in retries."],
    [21, "That's called a metastable failure. The cause has gone, and the overload keeps itself going."],
  ],
};

const backoff: Scene = {
  id: "backoff",
  title: "Backoff, jitter, budgets",
  dur: 30,
  actors: [
    code("c", 60, 70, 760, 110, "delay = random(0, min(cap, base × 2^attempt))\n// exponential backoff with full jitter", { size: 21, keys: enter(0.3) }),
    chip("nj", 60, 230, 560, "no jitter: everyone retries in sync", "bad", { size: 21, keys: enter(7) }),
    chip("j", 60, 320, 560, "jitter spreads retries out", "ok", { size: 21, keys: enter(12) }),
    chip("bud", 60, 410, 560, "retry budget: at most 10% extra", "ok", { size: 21, keys: enter(18) }),
    para("p", 680, 240, 540, "Only retry what's **safe**: idempotent calls, and errors that might pass.", 22, { tone: "ghost", keys: enter(24) }),
  ],
  say: [
    [0.3, "First, wait longer between attempts: double the delay each time, up to a cap."],
    [7, "But if every client waits exactly the same time, they all retry at the same instant, in waves."],
    [12, "Add randomness, called jitter, and the retries spread out evenly."],
    [18, "Then add a retry budget. Retries may add at most ten percent extra traffic, then they stop."],
    [24, "And only retry calls that are safe to repeat, for errors that might go away."],
  ],
};

const layers: Scene = {
  id: "layers",
  title: "Retry at one layer",
  dur: 24,
  actors: [
    ...["App", "API", "Service", "DB"].map((t, k) => box(`l${k}`, 60 + k * 290, 100, 240, 90, t, { size: 24, tone: k === 3 ? "bad" : "info", keys: enter(0.3 + k * 0.3) })),
    chip("x", 60, 250, 700, "3 retries at each of 3 layers = 64 calls", "bad", { size: 21, keys: enter(5) }),
    chip("o", 60, 340, 700, "retry at one layer; others fail fast", "ok", { size: 21, keys: enter(12) }),
    para("p", 60, 440, 1160, "Pass a **deadline** down, so inner calls stop when the caller has given up.", 22, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Retries also multiply across layers."],
    [5, "Three retries at each of three layers turns one failing database call into sixty-four."],
    [12, "So retry at one layer only, usually the outermost, and let the others fail fast."],
    [17, "And pass a deadline down the chain, so inner services stop working on requests the caller already gave up on."],
  ],
};

const queues: Scene = {
  id: "queues",
  title: "Bounded queues, shedding",
  dur: 28,
  actors: [
    chip("u", 60, 70, 640, "unbounded queue: everything waits, everything times out", "bad", { size: 20, keys: enter(0.3) }),
    chip("b", 60, 160, 640, "bounded queue: reject the excess fast with 429/503", "ok", { size: 20, keys: enter(7) }),
    chip("g", 60, 250, 640, "goodput stays at capacity instead of zero", "ok", { size: 21, keys: enter(13) }),
    chip("cb", 60, 370, 640, "circuit breaker: stop calling a dead dependency", "info", { size: 21, keys: [...enter(18), at(18, { glow: true })] }),
    para("p", 760, 90, 460, "A request nobody waits for any more is wasted work.", 22, { tone: "ghost", keys: enter(4) }),
  ],
  say: [
    [0.3, "Under overload, an unbounded queue just grows. Requests wait so long that they all time out, and useful work drops to zero."],
    [7, "A bounded queue rejects the excess immediately, with a clear error that tells clients to back off."],
    [13, "The service keeps doing useful work at full capacity instead of none."],
    [18, "And a circuit breaker stops calling a dependency that's clearly down, then tests it now and then, so it can recover."],
  ],
};

const recap = recapScene(
  [
    "Retries can cause **metastable failure**",
    "**Exponential backoff + jitter**",
    "A **retry budget**; retry only safe calls",
    "Retry at **one layer**, pass deadlines",
    "**Bounded queues**, shed load, **circuit breakers**",
  ],
  [
    "Careless retries can cause metastable failure.",
    "Use exponential backoff with jitter.",
    "Set a retry budget, and retry only safe calls.",
    "Retry at one layer, and pass deadlines down.",
    "Bound your queues, shed load, and use circuit breakers.",
  ],
  "Now open the retries playground in this lesson, and start a retry storm.",
);

const spec: ExplainerSpec = {
  slug: "retries-backpressure",
  title: "Retries & Backpressure",
  subtitle: "how a blip becomes an outage",
  scenes: [intro, storm, backoff, layers, queues, recap],
};

export default spec;
