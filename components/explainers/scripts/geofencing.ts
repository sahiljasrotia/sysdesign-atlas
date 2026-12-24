import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Geofencing from zero: a cell index for candidate fences, exact tests, per-device state and transition
 * events, hysteresis and dwell against GPS jitter, sequence numbers, segment checks, partition by device.
 */

const intro = introScene(
  "Geofencing",
  "the courier has arrived",
  "Cell index · jitter · late fixes · fast crossings",
  "📍 🛵 🗺️ 🔔",
  [
    [0.4, "Geofencing, explained from zero in about two minutes."],
    [5, "Turn a flood of GPS locations into reliable events, like the courier has arrived."],
  ],
);

const index: Scene = {
  id: "index",
  title: "Which fences to check",
  dur: 28,
  actors: [
    chip("b", 60, 70, 640, "80,000 fixes/s × 5,000 fences = 400M checks/s", "bad", { size: 20, keys: [...enter(0.3), at(7, { strike: true })] }),
    box("f", 60, 170, 220, 90, "GPS fix", { size: 24, tone: "ghost", keys: enter(5) }),
    box("c", 380, 170, 260, 90, "Cell index", { size: 24, sub: "cell → fences", tone: "info", keys: enter(7) }),
    box("e", 740, 170, 300, 90, "Exact test", { size: 24, sub: "1–2 candidates", tone: "ok", keys: enter(11) }),
    arrow("a1", 280, 215, 380, 215, { keys: drawIn(7.3) }),
    arrow("a2", 640, 215, 740, 215, { keys: drawIn(11.3) }),
    para("p", 60, 320, 1160, "Cells from **S2, H3 or geohash**. Big fences get a few big cells, small ones fine cells.", 22, { keys: enter(16) }),
    chip("s", 60, 420, 640, "emit events only when inside/outside changes", "ok", { size: 21, keys: enter(21) }),
  ],
  say: [
    [0.3, "Checking every fix against every fence means hundreds of millions of checks a second."],
    [5, "Instead, map each fix to a map cell."],
    [7, "An index lists the few fences that overlap that cell."],
    [11, "Only those candidates get an exact inside or outside test."],
    [16, "Cover big fences with a few large cells, and small fences with fine ones."],
    [21, "Keep each device's state per fence, and emit an event only when it changes."],
  ],
};

const jitter: Scene = {
  id: "jitter",
  title: "GPS jitter",
  dur: 28,
  actors: [
    chip("j", 60, 70, 640, "courier parked at the edge: in, out, in, out", "bad", { size: 21, keys: enter(0.3) }),
    chip("n", 60, 160, 640, "\"your courier has arrived\" × 6 in a minute", "bad", { size: 21, keys: enter(5) }),
    chip("d", 60, 270, 640, "dwell: enter after 2 fixes inside", "ok", { size: 21, keys: enter(11) }),
    chip("h", 60, 360, 640, "hysteresis: exit only 50 m outside", "ok", { size: 21, keys: enter(16) }),
    para("p", 760, 90, 460, "Fixes wander by 10–50 m. Every safeguard also **delays** real events.", 22, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "GPS fixes wander by tens of meters. A courier parked at the edge of a zone flips in and out."],
    [5, "And the customer gets six arrival notifications in a minute."],
    [11, "So require two fixes inside before calling it an entry."],
    [16, "And only call it an exit when the courier is clearly outside, by a margin."],
    [22, "The trade-off is that real events arrive a little later."],
  ],
};

const time: Scene = {
  id: "time",
  title: "Late and sparse fixes",
  dur: 28,
  actors: [
    chip("o", 60, 70, 640, "an old fix arrives after a newer one", "bad", { size: 21, keys: enter(0.3) }),
    chip("s", 60, 160, 640, "sequence number per device: drop older ones", "ok", { size: 21, keys: enter(6) }),
    chip("g", 60, 270, 640, "fix every 30 s: drove straight through a zone", "bad", { size: 21, keys: enter(12) }),
    chip("seg", 60, 360, 640, "test the path between two fixes", "ok", { size: 21, keys: enter(18) }),
  ],
  say: [
    [0.3, "Mobile networks deliver fixes late and out of order. Applied as they arrive, a car seems to jump backwards."],
    [6, "Number each device's fixes, and ignore any fix older than the last one applied."],
    [12, "And to save battery, apps report less often. A car can drive straight through a small zone between fixes."],
    [18, "So also test the straight line between consecutive fixes against the candidate fences."],
  ],
};

const scale: Scene = {
  id: "scale",
  title: "Splitting the work",
  dur: 22,
  actors: [
    chip("a", 60, 70, 640, "split by map area: the airport worker melts", "bad", { size: 21, keys: enter(0.3) }),
    chip("d", 60, 160, 640, "split by device id; copy the fence index to all", "ok", { size: 21, keys: enter(7) }),
    para("p", 60, 270, 1160, "Device state lives with the device. The fence index is small and read-mostly.", 23, { keys: enter(13) }),
  ],
  say: [
    [0.3, "Splitting work by map area sounds natural, but busy places like airports overload one worker."],
    [7, "Split by device id instead, and give every worker a copy of the fence index."],
    [13, "Each device's state then lives in one place, and the index is small enough to copy everywhere."],
  ],
};

const recap = recapScene(
  [
    "**Cell index** → candidates → exact test",
    "Per-device state; events on **transitions**",
    "**Dwell + hysteresis** against jitter",
    "**Sequence numbers**; check the **path**",
    "Partition **by device**",
  ],
  [
    "Use a cell index for candidates, then an exact test.",
    "Keep per-device state, and emit events on transitions.",
    "Use dwell and hysteresis against jitter.",
    "Drop stale fixes with sequence numbers, and check the path between fixes.",
    "And partition the work by device.",
  ],
  "Now open the geofencing playground in this lesson, and park a courier right at the edge.",
);

const spec: ExplainerSpec = {
  slug: "geofencing",
  title: "Geofencing",
  subtitle: "the courier has arrived",
  scenes: [intro, index, jitter, time, scale, recap],
};

export default spec;
