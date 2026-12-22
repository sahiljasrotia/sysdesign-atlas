import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Flink, explained from zero: keyed state on parallel subtasks, event time and watermarks closing
 * windows, allowed lateness and side outputs, checkpoints with barriers and replay for exactly-once
 * state, and hot keys causing backpressure.
 */

const intro = introScene(
  "Flink",
  "stateful stream processing",
  "Keyed state · event time · watermarks · checkpoints",
  "🌊 ⏱️ 💧 📸",
  [
    [0.4, "Flink and stream processing, explained from zero in about three minutes."],
    [6, "Count clicks per ad, per minute, correctly, while events arrive late and machines crash."],
  ],
);

const keyed: Scene = {
  id: "keyed",
  title: "Keyed state",
  dur: 24,
  actors: [
    box("k", 60, 170, 240, 100, "Kafka", { size: 28, sub: "click events", tone: "info", keys: enter(0.3) }),
    arrow("kb", 306, 220, 434, 220, { text: "keyBy(ad)", keys: drawIn(5) }),
    ...(["ad 7: 1,204 · ad 9: 88", "ad 3: 512", "ad 5: 47 · ad 8: 930"] as const).map((s, k): Actor =>
      box(`s${k}`, 440, 70 + k * 120, 360, 96, `Subtask ${k + 1}`, { size: 24, sub: s, tone: "ok", keys: enter(5.5 + k * 0.3) }),
    ),
    para("p1", 860, 130, 360, "Each key's **state** lives on exactly one subtask.", 23, { keys: enter(10) }),
    para("p2", 60, 440, 1160, "No database round-trip per event: state is **local**, so it's fast.", 23, { tone: "ok", keys: enter(15) }),
  ],
  say: [
    [0.3, "A Flink job is a graph of operators, each running as parallel subtasks."],
    [5, "Key the stream by ad, and every click for one ad goes to the same subtask."],
    [10, "That subtask keeps the ad's running count as local state."],
    [15, "No database round trip per event. State sits right next to the code, which is why Flink is fast."],
  ],
};

const eventtime: Scene = {
  id: "eventtime",
  title: "Event time and watermarks",
  dur: 30,
  actors: [
    chip("e1", 60, 80, 240, "10:00:12", "ok", { size: 20, keys: enter(0.5) }),
    chip("e2", 320, 80, 240, "10:00:40", "ok", { size: 20, keys: enter(1.5) }),
    chip("e3", 580, 80, 300, "10:00:05 (late phone)", "warn", { size: 20, keys: enter(3) }),
    chip("e4", 900, 80, 240, "10:01:03", "ok", { size: 20, keys: enter(4.5) }),
    para("p1", 60, 170, 1160, "Count by **event time**, when the click happened, not when it arrived.", 24, { keys: enter(8) }),
    box("w", 60, 250, 520, 100, "Window 10:00–10:01", { size: 26, sub: "open", tone: "info", keys: [...enter(13), at(23, { tone: "ok", sub: "closed: 1,204 clicks" })] }),
    chip("wm", 640, 280, 580, "watermark = newest event time − 5 s", "info", { size: 20, keys: [...enter(17), at(23, { text: "watermark 10:01:05 → close it" })] }),
    para("p2", 60, 400, 1160, "A **watermark** says: nothing older than T is still expected. Then the window closes.", 24, { tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "Events arrive out of order. A phone in a tunnel sends a click that happened at ten o'clock, long after newer clicks have arrived."],
    [8, "So count by event time, when the click happened, not when it arrived."],
    [13, "Each one-minute window stays open while events trickle in."],
    [17, "A watermark tracks progress: the newest event time seen, minus a few seconds of slack."],
    [23, "When the watermark passes ten oh one, Flink declares that minute complete and closes the window."],
  ],
};

const late: Scene = {
  id: "late",
  title: "Late events",
  dur: 32,
  actors: [
    chip("l", 60, 80, 560, "click @ 10:00:50 arrives at 10:01:20", "warn", { size: 21, keys: enter(0.3) }),
    chip("a", 60, 170, 560, "within allowed lateness → window updates", "ok", { size: 20, keys: enter(7) }),
    chip("s", 660, 170, 560, "later still → side output", "info", { size: 20, keys: enter(12) }),
    para("p1", 60, 270, 1160, "Longer watermark delay = **more complete**, but results come later. It's a dial.", 24, { keys: enter(18) }),
    para("p2", 60, 350, 1160, "One idle partition holds the watermark back for everyone. Mark sources **idle**.", 23, { tone: "warn", keys: enter(26) }),
  ],
  say: [
    [0.3, "And events later than the watermark? A click that happened at ten o'clock and fifty seconds arrives twenty seconds after its window closed."],
    [7, "Within the allowed lateness, the window fires again with a corrected count."],
    [12, "Later than that, the event goes to a side output, for a batch fix or an alert."],
    [18, "The watermark delay is the dial: wait longer for more complete results, or answer sooner and correct later."],
    [26, "And one idle partition can hold back the watermark for the whole job, so mark idle sources."],
  ],
};

const checkpoint: Scene = {
  id: "checkpoint",
  title: "Checkpoints and replay",
  dur: 34,
  actors: [
    box("src", 60, 90, 240, 100, "Kafka", { size: 26, sub: "offset 88,120", tone: "info", keys: enter(0.3) }),
    arrow("b1", 306, 140, 434, 140, { text: "barrier", keys: drawIn(2) }),
    box("op", 440, 90, 300, 100, "Operators", { size: 26, sub: "snapshot state", tone: "ok", keys: enter(6) }),
    arrow("b2", 746, 140, 874, 140, { keys: drawIn(8) }),
    box("st", 880, 90, 340, 100, "Checkpoint 41", { size: 26, sub: "state + offsets, durable", tone: "ok", keys: enter(8) }),
    chip("cr", 60, 240, 620, "crash → restore 41, rewind Kafka to 88,120", "warn", { size: 20, keys: enter(14) }),
    para("p1", 60, 330, 1160, "State is **exactly-once**: every event counts once in the restored state.", 24, { tone: "ok", keys: enter(21) }),
    para("p2", 60, 410, 1160, "End to end needs a **transactional or idempotent sink**, committed with each checkpoint.", 23, { keys: enter(25) }),
  ],
  say: [
    [0.3, "For fault tolerance, Flink takes checkpoints. A barrier flows through the job along with the events."],
    [6, "As it passes, each operator snapshots its state, and the source records its Kafka offsets, all into durable storage."],
    [14, "If a machine crashes, the job restores checkpoint forty-one and rewinds Kafka to the matching offsets."],
    [21, "So each event counts exactly once in the restored state."],
    [25, "For exactly once all the way to the output, the sink must be transactional, committing with each checkpoint, or idempotent."],
  ],
};

const hot: Scene = {
  id: "hot",
  title: "Hot keys and backpressure",
  dur: 28,
  actors: [
    ...[0, 1, 2].map((k): Actor =>
      box(`s${k}`, 60 + k * 400, 80, 360, 90, `Subtask ${k + 1}`, {
        size: 24,
        sub: k === 1 ? "ad 7: 60% of clicks" : "mostly idle",
        tone: k === 1 ? "bad" : "ghost",
        keys: enter(0.5 + k * 0.2),
      }),
    ),
    chip("bp", 60, 220, 700, "backpressure → the whole pipeline slows", "bad", { size: 21, keys: enter(8) }),
    chip("f1", 60, 310, 440, "pre-aggregate before keyBy", "ok", { size: 20, keys: enter(15) }),
    chip("f2", 540, 310, 480, "salt the hot key, merge later", "ok", { size: 20, keys: enter(17) }),
    para("p", 60, 410, 1160, "Very large state goes in RocksDB with **incremental checkpoints**.", 23, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "Hot keys hurt here too. If one ad gets sixty percent of clicks, one subtask does sixty percent of the work."],
    [8, "It falls behind, and backpressure slows the entire pipeline, while the other subtasks sit idle."],
    [15, "Pre-aggregate before the key-by, or salt the hot key and merge the partial counts later."],
    [22, "And very large state lives in RocksDB, with incremental checkpoints."],
  ],
};

const recap = recapScene(
  [
    "**keyBy** puts each key's state on one subtask",
    "Count by **event time**",
    "**Watermarks** close windows; lateness is a dial",
    "**Checkpoints** + replay = exactly-once state",
    "Hot keys cause **backpressure**: pre-aggregate",
  ],
  [
    "Keying the stream puts each key's state on one subtask.",
    "Count by event time, not arrival time.",
    "Watermarks close windows, and lateness is a dial.",
    "Checkpoints plus replay give exactly-once state.",
    "And hot keys cause backpressure, so pre-aggregate them.",
  ],
  "Now open the Flink playground in this lesson, and send late events into a closed window.",
);

const spec: ExplainerSpec = {
  slug: "flink",
  title: "Flink",
  subtitle: "stateful stream processing",
  scenes: [intro, keyed, eventtime, late, checkpoint, hot, recap],
};

export default spec;
