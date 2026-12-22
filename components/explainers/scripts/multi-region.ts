import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Multi-region and disaster recovery, explained from zero: RPO and RTO, the ladder from backup and
 * restore to active-active, writes in active-active (conflicts vs a home region per user), data
 * residency and hidden global singletons, and testing failover / a phased path.
 */

const intro = introScene(
  "Multi-Region & Disaster Recovery",
  "when a whole region goes dark",
  "RPO · RTO · standby · active-active · residency",
  "🌍 🔥 🛟 🔁",
  [
    [0.4, "Multi-region and disaster recovery, explained from zero in about three minutes."],
    [4.5, "Whole cloud regions do go down. What happens to your users, and your data, when one does?"],
  ],
);

const targets: Scene = {
  id: "targets",
  title: "Two numbers first",
  dur: 30,
  actors: [
    box("rpo", 60, 90, 540, 130, "RPO", { size: 32, sub: "how much data you may lose", tone: "warn", keys: enter(0.3) }),
    box("rto", 680, 90, 540, 130, "RTO", { size: 32, sub: "how long you may be down", tone: "info", keys: enter(6) }),
    para("p1", 60, 280, 1160, "RPO = 0 means **synchronous** replication: every write waits for the other region.", 24, { keys: enter(12) }),
    para("p2", 60, 370, 1160, "Seconds of RPO allow **async** replication: faster, but the last writes can be lost.", 24, { tone: "ghost", keys: enter(19) }),
  ],
  say: [
    [0.3, "Start with two numbers. RPO is how much recent data you can afford to lose."],
    [6, "RTO is how long you can afford to be down."],
    [12, "An RPO of zero means synchronous replication: every write waits until the other region has it, which adds latency."],
    [19, "If losing a few seconds of writes is acceptable, replicate asynchronously. It's faster, but the newest writes can be lost."],
  ],
};

const LADDER: [string, string, Tone][] = [
  ["Backup & restore", "hours to recover · cheapest", "ghost"],
  ["Pilot light", "data copied; servers off", "info"],
  ["Warm standby", "a smaller copy, always running", "a"],
  ["Active-active", "seconds · about 2× the cost", "ok"],
];
const ladder: Scene = {
  id: "ladder",
  title: "The recovery ladder",
  dur: 30,
  actors: [
    ...LADDER.map(([t, s, tone], k): Actor => box(`l${k}`, 60 + k * 80, 380 - k * 95, 560, 80, t, { size: 23, sub: s, tone, keys: enter(0.5 + k * 5) })),
    para("p", 60, 500, 1160, "Each step up recovers faster and **costs more**.", 24, { keys: enter(21) }),
  ],
  say: [
    [0.3, "Recovery comes in steps. Backup and restore is cheapest, but takes hours."],
    [5, "A pilot light keeps data copied to the other region, with servers ready to start."],
    [10, "A warm standby runs a smaller copy of everything, all the time."],
    [15, "And active-active serves real traffic from both regions, recovering in seconds, at about twice the cost."],
    [21, "Each step up recovers faster, and costs more."],
  ],
};

const writes: Scene = {
  id: "writes",
  title: "Writes in two places",
  dur: 34,
  actors: [
    box("eu", 60, 90, 420, 110, "EU region", { size: 26, tone: "info", keys: enter(0.3) }),
    box("us", 800, 90, 420, 110, "US region", { size: 26, tone: "a", keys: enter(0.5) }),
    chip("c1", 60, 240, 420, "name = \"Ana B.\"", "warn", { size: 21, keys: enter(3) }),
    chip("c2", 800, 240, 420, "name = \"Ana Brown\"", "warn", { size: 21, keys: [...enter(3.3), at(9, { strike: true, tone: "ghost" as Tone })] }),
    arrow("x", 486, 266, 794, 266, { tone: "bad", text: "same row, same moment", keys: drawIn(4) }),
    para("p1", 60, 330, 1160, "Last write wins? One edit **silently disappears**.", 24, { tone: "bad", keys: enter(9) }),
    para("p2", 60, 420, 1160, "Better: give each user a **home region**, and send all their writes there.", 24, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "Active-active is hardest for writes. Both regions accept them."],
    [3, "If the same record is edited in both places at the same moment, they conflict."],
    [9, "Last write wins is simple, but one edit silently disappears."],
    [17, "A common fix: give each user a home region, and send all of their writes there. Conflicts can't happen, and reads can still be served anywhere."],
  ],
};

const traps: Scene = {
  id: "traps",
  title: "Hidden traps",
  dur: 30,
  actors: [
    emo("r", 60, 86, "🏛️", 44, { keys: enter(0.3) }),
    para("r1", 160, 90, 1060, "**Data residency**: some laws keep users' data in their country.", 24, { keys: enter(0.3) }),
    emo("g", 60, 196, "🕳️", 44, { keys: enter(8) }),
    para("g1", 160, 200, 1060, "**Global singletons**: one auth service, one DNS, one config store. Lose it, lose everything.", 24, {
      keys: enter(8),
    }),
    emo("t", 60, 316, "🧪", 44, { keys: enter(17) }),
    para("t1", 160, 320, 1060, "**Untested failover is not failover.** Drill it regularly.", 24, { tone: "warn", keys: enter(17) }),
  ],
  say: [
    [0.3, "Watch for three traps. Data residency laws can require that some users' data stays in their country."],
    [8, "Hidden global singletons, like one auth service or one config store, take every region down together."],
    [17, "And a failover you've never tested probably won't work. Practise it regularly."],
  ],
};

const path: Scene = {
  id: "path",
  title: "A sensible path",
  dur: 24,
  actors: [
    chip("s1", 60, 100, 340, "backups, tested", "info", { size: 22, keys: enter(0.3) }),
    arrow("a1", 406, 126, 454, 126, { keys: drawIn(3, 0.2) }),
    chip("s2", 460, 100, 340, "warm standby", "a", { size: 22, keys: enter(3) }),
    arrow("a2", 806, 126, 854, 126, { keys: drawIn(7, 0.2) }),
    chip("s3", 860, 100, 360, "active-active", "ok", { size: 22, keys: enter(7) }),
    code("c", 60, 220, 1160, 60, "cost of downtime per hour  vs  cost of the next step", { size: 22, keys: enter(12) }),
  ],
  say: [
    [0.3, "Don't jump straight to active-active. Start with tested backups…"],
    [3, "…move to a warm standby…"],
    [7, "…and go active-active only where the business needs it."],
    [12, "Compare what an hour of downtime costs with what the next step costs. That makes the decision for you."],
  ],
};

const recap = recapScene(
  [
    "**RPO**: data you may lose. **RTO**: time you may be down",
    "Ladder: backup → pilot light → **warm standby** → active-active",
    "Active-active writes: **home region** per user",
    "Beware residency laws and **global singletons**",
    "**Test failover**; climb the ladder by cost",
  ],
  [
    "RPO is the data you may lose, and RTO is the time you may be down.",
    "Climb from backups, to a pilot light, to a warm standby, to active-active.",
    "For active-active writes, give each user a home region.",
    "Beware residency laws and hidden global singletons.",
    "And test your failover, climbing the ladder only as far as the cost justifies.",
  ],
  "Now try the practice questions at the end of this lesson, starting with a payments platform that loses no data.",
);

const spec: ExplainerSpec = {
  slug: "multi-region",
  title: "Multi-Region & Disaster Recovery",
  subtitle: "When a whole region goes dark",
  scenes: [intro, targets, ladder, writes, traps, path, recap],
};

export default spec;
