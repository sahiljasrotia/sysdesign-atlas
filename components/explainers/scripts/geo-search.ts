import { at, enter, type Actor, type ExplainerSpec } from "../engine";
import { box, chip, code, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Proximity search, explained from zero: why scanning and separate lat/lng indexes fail, geohash cells
 * and prefixes, the cell-edge bug and the 8 neighbours, quadtrees and hexagon grids for uneven density,
 * and keeping moving objects in memory with TTLs.
 */

const intro = introScene(
  "Proximity & Geo Search",
  "find what's nearby, fast",
  "Geohash · neighbours · quadtrees · moving objects",
  "📍 🗺️ 🌳 🚗",
  [
    [0.4, "Proximity search, explained from zero in about three minutes."],
    [5, "Restaurants near me, drivers near me: fast, for millions of people."],
  ],
);

const scan: Scene = {
  id: "scan",
  title: "Why scanning fails",
  dur: 24,
  actors: [
    code("q", 60, 70, 1160, 70, "SELECT * FROM places ORDER BY distance(lat, lng, :me) LIMIT 20", { size: 21, keys: [...enter(0.3), at(5, { strike: true })] }),
    chip("c", 60, 180, 560, "distance to all 50M rows, every search", "bad", { size: 21, keys: enter(5) }),
    para("p1", 60, 270, 1160, "Index lat and lng separately? Each gives a **stripe** around the planet, not a box near you.", 24, { keys: enter(10) }),
    para("p2", 60, 350, 1160, "We need one key where **nearby places sort together**.", 24, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "The naive search computes the distance to every place and sorts."],
    [5, "Fifty million rows, for every single search. Far too slow."],
    [10, "Separate indexes on latitude and longitude don't help much. Each one matches a thin stripe around the whole planet."],
    [18, "What we need is a single key where nearby places sort next to each other."],
  ],
};

const geohash: Scene = {
  id: "geohash",
  title: "Geohash cells",
  dur: 28,
  actors: [
    para("h", 60, 70, 1160, "Interleave latitude and longitude bits, write them in base 32:", 24, { keys: enter(0.3) }),
    ...(["t", "td", "tdr", "tdr1", "tdr1y", "tdr1y7"] as const).map((s, k): Actor =>
      chip(`g${k}`, 60 + [0, 120, 260, 420, 600, 800][k], 150, [100, 120, 140, 160, 180, 200][k], s, k >= 4 ? "ok" : "info", { size: 21, keys: enter(6 + k * 0.6) }),
    ),
    code("t", 60, 250, 1160, 110, "5 chars  ≈ 5 km cell\n6 chars  ≈ 1.2 km cell\n7 chars  ≈ 150 m cell", { size: 20, keys: enter(12) }),
    para("p1", 60, 400, 1160, "A **shared prefix** means the same cell. Any B-tree or key-value store can index it.", 24, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "A geohash interleaves the bits of latitude and longitude and writes them as a short string."],
    [6, "Each extra character narrows the cell: from a huge region down to a city block."],
    [12, "Five characters is about a five kilometer cell, six about one, seven about a hundred and fifty meters."],
    [19, "Places in the same cell share a prefix, so a plain B-tree or key-value store can find them with a prefix scan."],
  ],
};

const edge: Scene = {
  id: "edge",
  title: "The cell-edge bug",
  dur: 28,
  actors: [
    ...Array.from({ length: 9 }, (_, k): Actor => {
      const c = k % 3;
      const r = Math.floor(k / 3);
      const centre = k === 4;
      return box(`c${k}`, 60 + c * 160, 70 + r * 120, 150, 110, centre ? "📍 you" : k === 5 ? "🍕 80 m" : "", {
        size: 24,
        tone: centre ? "info" : "ghost",
        keys: centre ? enter(0.3) : k === 5 ? [...enter(0.5), at(5, { tone: "warn" }), at(13, { tone: "ok" })] : [...enter(0.5), at(13, { tone: "ok" })],
      });
    }),
    para("r1", 600, 90, 620, "You're at the **edge** of your cell. The closest pizza is 80 m away, in the next cell.", 23, { tone: "warn", keys: enter(5) }),
    para("r2", 600, 230, 620, "Always search your cell **and its 8 neighbours**.", 23, { tone: "ok", keys: enter(13) }),
    para("r3", 600, 330, 620, "Pick a cell size close to the search radius.", 22, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "Here's the classic bug. You stand near the edge of your cell."],
    [5, "The closest pizza is eighty meters away, but across the border, in the next cell. Searching only your cell misses it."],
    [13, "So always search your cell and its eight neighbors, then compute exact distances for that short list."],
    [21, "And pick a cell size close to the search radius, so nine cells cover it."],
  ],
};

const trees: Scene = {
  id: "trees",
  title: "Uneven density",
  dur: 30,
  actors: [
    chip("qt", 60, 80, 700, "quadtree: split a cell when it holds > 100 places", "info", { size: 20, keys: enter(8) }),
    chip("dt", 60, 160, 700, "downtown: tiny cells · countryside: huge cells", "ok", { size: 20, keys: enter(11) }),
    chip("h3", 60, 260, 700, "H3 hexagons: every neighbour at the same distance", "info", { size: 20, keys: enter(16) }),
    para("p1", 60, 360, 1160, "Quadtrees suit **uneven, mostly static** data; constant moves make them costly to update.", 23, { keys: enter(23) }),
    para("p2", 60, 440, 1160, "S2 and H3 give hierarchical cells; Uber uses H3 hexagons.", 22, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "Fixed cells struggle with uneven density. A downtown cell can hold thousands of places, while a rural one holds none."],
    [8, "A quadtree splits any cell that gets too full into four, so downtown gets tiny cells and the countryside stays coarse."],
    [16, "Hexagon grids like H3 make every neighbor the same distance away, which keeps radius math simple."],
    [23, "Quadtrees suit uneven data that rarely moves. For things that move constantly, updating the tree gets expensive."],
  ],
};

const moving: Scene = {
  id: "moving",
  title: "Moving objects",
  dur: 26,
  actors: [
    chip("d", 60, 80, 560, "500,000 driver updates per second", "warn", { size: 21, keys: enter(0.3) }),
    box("r", 60, 170, 400, 110, "Redis GEO", { size: 28, sub: "sharded by city, in memory", tone: "info", keys: enter(7) }),
    chip("ttl", 520, 200, 420, "location expires after 30 s", "ok", { size: 20, keys: enter(13) }),
    box("h", 60, 320, 400, 100, "Location history", { size: 26, sub: "written separately, async", tone: "ghost", keys: enter(20) }),
    para("p", 60, 460, 1160, "Live positions in memory with TTLs; history in a separate store.", 23, { keys: enter(22) }),
  ],
  say: [
    [0.3, "Moving objects are different. Half a million drivers each send a location every few seconds."],
    [7, "Keep live positions in memory, in something like Redis geo sets, sharded by city."],
    [13, "Each location expires after thirty seconds, so a driver who goes offline simply disappears from searches."],
    [20, "Write the location history separately and asynchronously, for trips, billing and analytics."],
  ],
};

const recap = recapScene(
  [
    "One key where **nearby sorts together**",
    "**Geohash**: shared prefix = same cell",
    "Search the cell + **8 neighbours**",
    "**Quadtrees** and H3 handle uneven density",
    "Moving objects: **memory + TTLs**, history apart",
  ],
  [
    "Find one key where nearby places sort together.",
    "With a geohash, a shared prefix means the same cell.",
    "Always search the cell and its eight neighbors.",
    "Quadtrees and hexagon grids handle uneven density.",
    "And keep moving objects in memory with expiry, and their history somewhere else.",
  ],
  "Now open the geo search playground in this lesson, and stand right at a cell edge.",
);

const spec: ExplainerSpec = {
  slug: "geo-search",
  title: "Proximity & Geo Search",
  subtitle: "find what's nearby, fast",
  scenes: [intro, scan, geohash, edge, trees, moving, recap],
};

export default spec;
