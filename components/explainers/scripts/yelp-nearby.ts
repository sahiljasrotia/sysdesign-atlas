import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Nearby places, explained from zero: why the primary database can't serve search, geo cells and
 * their neighbours, an adaptive radius, ranking by distance, open status and a Bayesian rating,
 * opening hours in the place's time zone, and keeping the index fresh with change data capture.
 */

const intro = introScene(
  "Nearby Places",
  "pizza near me, open now",
  "Geo cells · radius · ranking · opening hours · CDC",
  "📍 🍕 ⭐ 🕙",
  [
    [0.4, "Designing nearby search like Yelp, explained from zero in about three minutes."],
    [5, "Find good places near you, that are open right now."],
  ],
);

const cells: Scene = {
  id: "cells",
  title: "Geo cells",
  dur: 36,
  actors: [
    ...Array.from({ length: 9 }, (_, k): Actor =>
      box(`g${k}`, 80 + (k % 3) * 130, 60 + Math.floor(k / 3) * 110, 120, 100, k === 4 ? "📍" : "", {
        size: 34,
        tone: k === 4 ? "ok" : "info",
        keys: [...enter(0.5 + k * 0.1), ...(k !== 4 ? [at(9, { tone: "warn" as Tone })] : [])],
      }),
    ),
    para("p1", 540, 70, 680, "Cut the map into cells. Each place is stored with its **cell id** (a geohash, or S2).", 25, { keys: enter(3) }),
    para("p2", 540, 190, 680, "Search your cell **and its 8 neighbours**: the closest pizza may sit just across a border.", 25, { tone: "warn", keys: enter(9) }),
    para("p3", 540, 320, 680, "A filter on the cell list, instead of measuring the distance to every place on Earth.", 24, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "Measuring the distance to every place on Earth, for every search, is hopeless."],
    [3, "So cut the map into cells, and store each place with its cell id, like a geohash or an S2 cell."],
    [9, "A search looks at your cell and its eight neighbours, because the nearest pizza may be just across a cell border."],
    [17, "Now a search is a filter on a short list of cell ids, done in a search index, not the primary database."],
  ],
};

const radius: Scene = {
  id: "radius",
  title: "An adaptive radius",
  dur: 30,
  actors: [
    chip("d", 60, 80, 540, "Downtown, 1 km: 400 places", "warn", { size: 22, keys: enter(0.3) }),
    chip("s", 640, 80, 580, "Suburbs, 1 km: 0 places", "bad", { size: 22, keys: enter(3) }),
    para("p1", 60, 180, 1160, "A fixed radius fails both ways.", 26, { keys: enter(6) }),
    ...["500 m", "1 km", "2 km", "4 km"].map((r, k): Actor =>
      chip(`r${k}`, 60 + k * 230, 270, 200, r, k === 3 ? "ok" : "ghost", { size: 22, keys: enter(10 + k * 1.2) }),
    ),
    para("p2", 60, 360, 1160, "Start small and **double** until you have enough matches, say 20.", 25, { tone: "ok", keys: enter(15) }),
  ],
  say: [
    [0.3, "How far to search? Downtown, one kilometre holds four hundred places."],
    [3, "In the suburbs, the same kilometre holds none, and the user sees no results while there's pizza three kilometres away."],
    [6, "A fixed radius fails both ways."],
    [10, "So start small, and double the radius…"],
    [15, "…until there are enough matches, say twenty."],
  ],
};

const rank: Scene = {
  id: "rank",
  title: "Rank: near, open, good",
  dur: 36,
  actors: [
    chip("a", 60, 80, 540, "Luigi's · 5.0 ★ · 1 review", "warn", { size: 22, keys: enter(0.3) }),
    chip("b", 640, 80, 580, "Bella · 4.7 ★ · 1,240 reviews", "ok", { size: 22, keys: enter(0.6) }),
    para("p1", 60, 180, 1160, "A plain average puts Luigi's first. A **Bayesian average** starts every place near the overall mean, and lets reviews pull it away.", 24, {
      keys: enter(6),
    }),
    chip("a2", 60, 300, 540, "Luigi's → 4.1", "ghost", { size: 22, keys: enter(14) }),
    chip("b2", 640, 300, 580, "Bella → 4.7", "ok", { size: 22, keys: enter(14.3) }),
    para("p2", 60, 400, 1160, "The final score mixes distance, rating, open now, and how well it matches the query.", 24, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "Ranking. Luigi's has one five-star review. Bella has twelve hundred reviews averaging four point seven."],
    [6, "A plain average ranks Luigi's first, which is silly. A Bayesian average starts every place near the overall mean, and lets its reviews pull it away."],
    [14, "One review barely moves Luigi's. Twelve hundred keep Bella high."],
    [22, "The final score blends distance, rating, whether it's open, and how well it matches what was typed."],
  ],
};

const hours: Scene = {
  id: "hours",
  title: "Open now, in whose time zone?",
  dur: 26,
  actors: [
    chip("h", 60, 80, 560, "Mon–Sat 11:00–02:00", "info", { size: 22, keys: enter(0.3) }),
    chip("t", 660, 80, 560, "Asia/Kolkata", "info", { size: 22, keys: enter(0.6) }),
    para("p1", 60, 180, 1160, "Hours are stored in the place's **local time** and checked in its time zone, not the server's.", 25, { keys: enter(4) }),
    para("p2", 60, 280, 1160, "Closing after midnight belongs to the day it opened. 23:30 on Saturday? Still open.", 25, { tone: "ok", keys: enter(11) }),
  ],
  say: [
    [0.3, "Open now sounds easy. A place's hours are stored with its time zone."],
    [4, "Check them in the place's local time, never the server's."],
    [11, "And hours that run past midnight belong to the day they started, so half past eleven on Saturday is still open."],
  ],
};

const fresh: Scene = {
  id: "fresh",
  title: "Keep the index fresh",
  dur: 32,
  actors: [
    box("db", 60, 80, 250, 110, "Places DB", { size: 28, sub: "source of truth", tone: "ok", keys: enter(0.3) }),
    arrow("a1", 316, 135, 464, 135, { text: "change log", keys: drawIn(5) }),
    box("k", 470, 80, 210, 110, "Kafka", { size: 28, tone: "info", keys: enter(5) }),
    arrow("a2", 686, 135, 774, 135, { keys: drawIn(7) }),
    box("ix", 780, 80, 440, 110, "Search index", { size: 28, sub: "updated in seconds", tone: "info", keys: enter(7) }),
    chip("bad", 60, 250, 1160, "Nightly rebuild: a place that closed this morning stays listed all day", "bad", { size: 21, keys: enter(12) }),
    para("p", 60, 350, 1160, "**Change data capture** reads the database's own log, so the index can't miss a change.", 25, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "The search index is a copy of the places database."],
    [5, "Each change in the database is read from its change log into Kafka…"],
    [7, "…and an indexer applies it within seconds."],
    [12, "Compare a nightly rebuild, where a place that closed this morning stays in results all day, and people walk to a locked door."],
    [19, "Change data capture reads the database's own log, so no change is skipped, and the app never has to write to two places."],
  ],
};

const recap = recapScene(
  [
    "Search a **cell and its neighbours**, in a search index",
    "**Adaptive radius**: double until enough",
    "**Bayesian** ratings; blend distance, open, match",
    "Opening hours in the **place's** time zone",
    "**CDC** keeps the index fresh",
  ],
  [
    "Search a cell and its neighbours, in a search index.",
    "Use an adaptive radius: double it until there are enough results.",
    "Bayesian ratings, blended with distance, open status and match.",
    "Check opening hours in the place's own time zone.",
    "And change data capture keeps the index fresh.",
  ],
  "Now open the nearby search playground in this lesson, and try a fixed one kilometre radius.",
);

const spec: ExplainerSpec = {
  slug: "yelp-nearby",
  title: "Nearby Places",
  subtitle: "Pizza near me, open now",
  scenes: [intro, cells, radius, rank, hours, fresh, recap],
};

export default spec;
