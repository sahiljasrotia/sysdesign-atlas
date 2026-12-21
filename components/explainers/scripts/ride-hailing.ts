import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Ride hailing, explained from zero: the location firehose (1.25M pings/s, memory not a database),
 * hexagon cells and ring search, ranking by road ETA, the dispatch loop, never assigning a driver
 * twice (compare-and-set with an expiry), greedy vs batch matching, surge, and failures (ghost
 * drivers, lost index shard).
 */

const intro = introScene(
  "Ride Hailing",
  "find a car, never twice",
  "Location firehose · geo cells · dispatch · compare-and-set · surge",
  "🚕 📍 🗺️ ⚡",
  [
    [0.4, "Designing a ride hailing app like Uber, explained from zero in about four minutes."],
    [5, "Two hard parts: a flood of location updates, and making sure one driver is never given to two riders."],
  ],
);

const firehose: Scene = {
  id: "firehose",
  title: "The location firehose",
  dur: 34,
  actors: [
    ...[0, 1, 2, 3, 4].map((k): Actor => emo(`c${k}`, 60 + k * 90, 110, "🚗", 44, { keys: enter(0.3 + k * 0.15) })),
    txt("ping", 40, 190, 500, "one ping every 4 s", 24, { tone: "ghost", keys: enter(2) }),
    box("n", 620, 90, 600, 130, "1.25M updates / s", { size: 44, sub: "5M drivers online at peak", tone: "warn", keys: enter(4) }),
    arrow("a1", 300, 250, 300, 320, { keys: drawIn(10, 0.3) }),
    box("ls", 120, 326, 360, 100, "Location service", { size: 26, sub: "in memory, by city", tone: "info", keys: enter(10) }),
    arrow("a2", 486, 376, 664, 376, { keys: drawIn(15, 0.3) }),
    box("k", 670, 326, 220, 100, "Kafka", { size: 26, tone: "b", keys: enter(15) }),
    para("kc", 920, 330, 320, "surge, trip map, ETAs, fraud", 22, { tone: "ghost", keys: enter(16) }),
    para("lossy", 120, 480, 1080, "If memory is lost, the next pings rebuild it **within 4 seconds**.", 26, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Every driver's phone sends its position about every four seconds."],
    [4, "With five million drivers online, that is one and a quarter million updates a second. Far too many for a normal database."],
    [10, "So positions live **in memory**, in a location service split by city."],
    [15, "Each ping is also copied to Kafka, for surge pricing, the rider's map, and arrival time models. None of them slow down the write."],
    [22, "And losing that memory is fine. The next round of pings rebuilds it within four seconds."],
  ],
};

const HEX: [number, number][] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0.5, -0.87],
  [-0.5, -0.87],
  [0.5, 0.87],
  [-0.5, 0.87],
];
const cells: Scene = {
  id: "cells",
  title: "Searching nearby",
  dur: 38,
  actors: [
    ...HEX.map(([dx, dy], k): Actor =>
      chip(`h${k}`, 300 + dx * 160 - 70, 290 + dy * 160 - 26, 140, k === 0 ? "rider cell" : "ring 1", k === 0 ? "a" : "ghost", {
        size: 20,
        keys: [...enter(k === 0 ? 4 : 9 + k * 0.15), ...(k > 0 ? [at(16, { tone: "info" as Tone })] : [])],
      }),
    ),
    emo("r", 272, 326, "🙋", 36, { keys: enter(4) }),
    emo("d", 432, 326, "🚗", 34, { keys: enter(6) }),
    para("p0", 640, 100, 580, "Split the map into **hexagon cells**, about half a kilometre across.", 25, { keys: enter(0.3) }),
    para("p1", 640, 200, 580, "A driver 50 m away can sit in the **next cell**.", 25, { tone: "warn", keys: enter(6) }),
    para("p2", 640, 290, 580, "So search your cell **plus the ring** around it: 7 cells.", 25, { tone: "ok", keys: enter(9) }),
    para("p3", 640, 400, 580, "Rank by **driving time**, not distance: a river or highway can add 10 minutes.", 25, { keys: enter(21) }),
  ],
  say: [
    [0.3, "To find nearby drivers, split the map into cells. Uber uses hexagons, about half a kilometre across."],
    [4, "The index is just: for each cell, which drivers are in it."],
    [6, "But a driver fifty metres away can be just across a cell border."],
    [9, "So search the rider's cell and the ring of six around it. If there are too few drivers, widen to the next ring."],
    [21, "Then rank by driving time on real roads, not straight-line distance. A driver across a river can be ten minutes away."],
  ],
};

const DISPATCH: [string, Tone][] = [
  ["ride requested", "none"],
  ["nearby, ranked by ETA", "info"],
  ["reserve best driver", "warn"],
  ["offer, 15 s to accept", "a"],
  ["accepted → en route", "ok"],
];
const dispatch: Scene = {
  id: "dispatch",
  title: "Dispatch",
  dur: 32,
  actors: [
    ...DISPATCH.map(([s, tone], k): Actor => chip(`s${k}`, 30 + k * 245, 150, 222, s, tone, { size: 17, keys: enter(0.5 + k * 4) })),
    ...[0, 1, 2, 3].map((k): Actor => arrow(`a${k}`, 254 + k * 245, 176, 273 + k * 245, 176, { keys: drawIn(4.3 + k * 4, 0.2) })),
    arrow("back", 876, 262, 631, 262, { tone: "bad", text: "declined or timed out → next driver", keys: drawIn(19) }),
    para("idem", 70, 330, 1140, "The request carries an id, so a double tap never creates two rides.", 25, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "Now dispatch. The rider requests a ride."],
    [4.5, "The service finds nearby drivers, ranked by arrival time."],
    [8.5, "It reserves the best one."],
    [12.5, "And sends that driver an offer, which they have about fifteen seconds to accept."],
    [16.5, "Accept, and the car is on its way."],
    [19, "Decline, or no answer, and the driver is released and the next one gets the offer."],
    [25, "The request carries an id, so a double tap never creates two rides."],
  ],
};

const cas: Scene = {
  id: "cas",
  title: "Never assign twice",
  dur: 42,
  actors: [
    box("d1", 60, 90, 250, 90, "Dispatcher A", { size: 24, sub: "rider 1", tone: "a", keys: enter(0.3) }),
    box("d2", 60, 260, 250, 90, "Dispatcher B", { size: 24, sub: "rider 2", tone: "b", keys: enter(0.3) }),
    box("drv", 860, 170, 340, 110, "Driver D", { size: 28, sub: "available", tone: "info", keys: [...enter(1), at(15, { sub: "offered → ride 1", tone: "ok" as Tone, badge: "CAS" })] }),
    arrow("x1", 316, 135, 854, 205, { text: "both pick D", keys: drawIn(2) }),
    arrow("x2", 316, 305, 854, 245, { keys: [...drawIn(2), at(15, { tone: "bad" as Tone, strike: true })] }),
    code("q", 60, 390, 1140, 80, "UPDATE drivers SET status='offered', ride=$r, expires=now()+15s\n WHERE id=$d AND status='available'", { size: 21, keys: enter(9) }),
    para("p", 60, 500, 1140, "1 row → you won. 0 rows → try the next driver. **The expiry** frees D if anyone crashes.", 24, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Here is the race. Two riders on the same street request in the same second. Two dispatchers both see driver D as the best choice."],
    [9, "The location index can't stop this. It is a fast, slightly stale view. The guarantee comes from the driver's state record, with one conditional update: set D to offered, only if D is still available."],
    [15, "Exactly one dispatcher wins. The other sees zero rows changed and moves to its next candidate in milliseconds."],
    [21, "The reservation has an expiry. If a dispatcher crashes, or the driver never answers, D goes back to the pool on their own."],
    [30, "Keep driver state sharded by city, so this is a single-partition write. No distributed transaction needed."],
  ],
};

const batch: Scene = {
  id: "batch",
  title: "Greedy or batch",
  dur: 30,
  actors: [
    panel("g", 50, 80, 570, 330, "Greedy", { tone: "warn", keys: enter(0.3) }),
    para("g1", 80, 140, 510, "Each request takes the closest driver the moment it arrives.", 24, { keys: enter(1) }),
    para("g2", 80, 240, 510, "Simple, but rider 1 can grab the only driver close to rider 2.", 24, { tone: "warn", keys: enter(5) }),
    panel("b", 660, 80, 570, 330, "Batch", { tone: "ok", keys: enter(11) }),
    para("b1", 690, 140, 510, "Collect requests for 1–2 s, then assign to minimise **total** pickup time.", 24, { keys: enter(12) }),
    para("b2", 690, 240, 510, "Costs a short wait. Works because each city is on one shard.", 24, { tone: "ghost", keys: enter(18) }),
  ],
  say: [
    [0.3, "How do you pick which rider gets which driver? The greedy way takes the closest driver the moment each request arrives."],
    [5, "It is simple, but locally good choices add up badly. Rider one can grab the only driver near rider two."],
    [11, "Batch matching waits a second or two, then assigns all riders and drivers in the area together, minimising the total pickup time."],
    [18, "It costs a short wait, and needs the whole area in one place, which a city shard gives you."],
  ],
};

const surge: Scene = {
  id: "surge",
  title: "Surge and failures",
  dur: 36,
  actors: [
    code("s", 60, 90, 560, 100, "per cell, per minute:\n  demand / supply → ×1.8", { size: 22, keys: enter(0.3) }),
    para("s1", 660, 100, 560, "Smoothed across neighbouring cells and over time, and capped, so prices don't flicker.", 24, { keys: enter(3) }),
    emo("g", 60, 260, "👻", 50, { keys: enter(12) }),
    para("g1", 160, 266, 1060, "**Ghost drivers**: an app was killed. Drop drivers with no ping for 30 s.", 25, { keys: enter(12) }),
    emo("x", 60, 380, "💥", 50, { keys: enter(21) }),
    para("x1", 160, 386, 1060, "**An index shard dies**: a replica takes over, or it refills from pings in seconds. Trips are safe in the durable store.", 25, {
      keys: enter(21),
    }),
  ],
  say: [
    [0.3, "Surge pricing is a stream job. Per cell, per minute, it compares demand with available drivers."],
    [3, "The multiplier is smoothed across neighbouring cells and over time, and capped, so prices don't flicker every few seconds."],
    [12, "Two failures to plan for. Ghost drivers: an app was killed but still looks available. Drop any driver with no ping for thirty seconds."],
    [21, "And an index shard dies. A replica takes over, or it simply refills from the next pings. Trips themselves live in a durable store, so none are lost."],
  ],
};

const recap = recapScene(
  [
    "Locations live **in memory**, rebuilt by the next ping",
    "Hexagon **cells + ring search**, ranked by road ETA",
    "Reserve a driver with **compare-and-set + expiry**",
    "**Batch** matching beats greedy for total pickup time",
    "Evict **ghost drivers**; trips stay in a durable store",
  ],
  [
    "Keep locations in memory. The next ping rebuilds them.",
    "Search the rider's cell and the ring around it, and rank by driving time.",
    "Reserve a driver with a conditional update that expires.",
    "Match in small batches to cut the total pickup time.",
    "And evict ghost drivers, while trips stay in a durable store.",
  ],
  "Now open the dispatch playground in this lesson, and put a rider at a cell border.",
);

const spec: ExplainerSpec = {
  slug: "ride-hailing",
  title: "Ride Hailing",
  subtitle: "Find a car, never twice",
  scenes: [intro, firehose, cells, dispatch, cas, batch, surge, recap],
};

export default spec;
