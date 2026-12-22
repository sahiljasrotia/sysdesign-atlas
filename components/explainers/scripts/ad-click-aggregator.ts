import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * An ad click aggregator, explained from zero: log the click on the server before redirecting,
 * count by event time with watermarks and late updates, dedupe by click id, exactly-once with
 * checkpoints and idempotent writes, fraud filtering, and the batch reconciliation behind the bill.
 */

const intro = introScene(
  "Ad Click Aggregator",
  "every click counted once",
  "Click path · event time · watermarks · dedupe · billing",
  "🖱️ 📊 💰 ⏱️",
  [
    [0.4, "Designing an ad click aggregator, explained from zero in about three minutes."],
    [5, "Count clicks per ad per minute, accurately enough to send a bill."],
  ],
);

const path: Scene = {
  id: "path",
  title: "Log, then redirect",
  dur: 30,
  actors: [
    emo("u", 60, 110, "🖱️", 54, { keys: enter(0.3) }),
    box("r", 360, 80, 340, 120, "Click server", { size: 28, sub: "/c?ad=7&click=k91", tone: "info", keys: enter(2) }),
    arrow("a1", 140, 140, 354, 140, { keys: drawIn(2.3) }),
    box("k", 860, 40, 360, 100, "Event log", { size: 26, sub: "Kafka", tone: "ok", keys: enter(5) }),
    arrow("a2", 706, 115, 854, 90, { text: "1 · log", keys: drawIn(5.3) }),
    chip("ad", 860, 190, 360, "2 · 302 → advertiser", "ok", { size: 21, keys: enter(8) }),
    arrow("a3", 706, 165, 854, 210, { keys: drawIn(8) }),
    para("p", 60, 300, 1160, "Counting in the browser loses clicks to ad blockers and closed tabs. Your **server** sees every one.", 25, {
      keys: enter(13),
    }),
  ],
  say: [
    [0.3, "A user clicks an ad. The link goes to your click server first, carrying the ad id and a unique click id."],
    [5, "The server writes the click to an event log…"],
    [8, "…and only then redirects the browser to the advertiser."],
    [13, "Counting from a script in the browser would miss clicks from ad blockers and tabs closed too soon. The server sees every one."],
  ],
};

const eventTime: Scene = {
  id: "eventtime",
  title: "Count by event time",
  dur: 40,
  actors: [
    ...["10:00", "10:01", "10:02"].map((m, k): Actor =>
      box(`w${k}`, 60 + k * 300, 70, 260, 110, m, {
        size: 30,
        sub: k === 0 ? "closed: 1,204" : "open",
        tone: k === 0 ? "ok" : "info",
        keys: [...enter(0.5 + k * 0.3), ...(k === 0 ? [at(22, { sub: "updated: 1,205", tone: "warn" as Tone })] : [])],
      }),
    ),
    chip("late", 960, 100, 260, "📱 click @10:00:58", "warn", { size: 19, keys: enter(11) }),
    para("wm", 60, 230, 1160, "Arrived at 10:02 from a phone in a tunnel. Group by **when it happened**, not when it arrived.", 24, { keys: enter(11) }),
    para("p1", 60, 320, 1160, "A **watermark** says: we've probably seen everything up to 10:01. Close those windows and publish.", 24, {
      keys: enter(16),
    }),
    para("p2", 60, 410, 1160, "A later straggler still counts: it **updates** the closed minute.", 24, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Clicks are counted in one-minute windows."],
    [11, "But a phone clicks at ten o'clock and fifty-eight seconds, loses signal, and the click arrives at ten-oh-two. It belongs to the ten o'clock minute, when it happened, not when it arrived."],
    [16, "A watermark tracks how far event time has safely progressed. When it passes a minute, that window is published."],
    [22, "A very late click still counts. It sends an update to the minute that was already published."],
  ],
};

const dedupe: Scene = {
  id: "dedupe",
  title: "Dedupe and exactly-once",
  dur: 36,
  actors: [
    chip("c1", 60, 80, 360, "click k91", "ok", { size: 22, keys: enter(0.3) }),
    chip("c2", 460, 80, 360, "click k91 (retry)", "ghost", { size: 22, keys: [...enter(2), at(6, { strike: true })] }),
    para("p1", 860, 86, 360, "Seen k91 → drop it", 23, { tone: "ok", keys: enter(6) }),
    para("p2", 60, 190, 1160, "The aggregator **checkpoints** its counts and its position in the log together.", 25, { keys: enter(12) }),
    para("p3", 60, 280, 1160, "After a crash it rewinds to the checkpoint, so nothing is lost and nothing is counted twice.", 25, { keys: enter(19) }),
    para("p4", 60, 370, 1160, "Writes to the results store are **upserts** keyed by (ad, minute), so a repeat write is harmless.", 25, {
      tone: "ok",
      keys: enter(26),
    }),
  ],
  say: [
    [0.3, "Clicks get retried by browsers and networks."],
    [2, "So the same click id can arrive twice."],
    [6, "Keep recent click ids, and drop any you've already counted."],
    [12, "The aggregator also saves checkpoints: its counts and its position in the log, together."],
    [19, "If it crashes, it restarts from the checkpoint and replays from there. Nothing is lost and nothing is counted twice."],
    [26, "And results are written as upserts keyed by ad and minute, so writing the same result again does no harm."],
  ],
};

const hotfraud: Scene = {
  id: "hotfraud",
  title: "Hot ads and fraud",
  dur: 30,
  actors: [
    chip("h", 60, 80, 560, "One ad gets 60% of clicks", "warn", { size: 22, keys: enter(0.3) }),
    para("h2", 660, 86, 560, "Split it across partitions, then add up.", 23, { tone: "ok", keys: enter(3) }),
    chip("f", 60, 170, 560, "A click farm: 500 clicks, one device", "bad", { size: 22, keys: enter(9) }),
    para("f2", 660, 176, 560, "Filter it out before it reaches the bill.", 23, { tone: "ok", keys: enter(12) }),
    para("p", 60, 290, 1160, "Advertisers only pay for **valid** clicks, and they can ask why.", 25, { keys: enter(18) }),
  ],
  say: [
    [0.3, "One viral ad can take most of the clicks. Split it across partitions and add the parts up, like any hot key."],
    [9, "And some clicks are fake. A click farm sends five hundred clicks from one device."],
    [12, "Filter those out before they reach the bill."],
    [18, "Advertisers only pay for valid clicks, and they will ask you to prove it."],
  ],
};

const recon: Scene = {
  id: "recon",
  title: "Fast numbers, then the invoice",
  dur: 28,
  actors: [
    box("fast", 60, 80, 520, 120, "Stream", { size: 30, sub: "dashboard, within seconds", tone: "info", keys: enter(0.3) }),
    box("slow", 700, 80, 520, 120, "Nightly batch", { size: 30, sub: "recount the raw log", tone: "ok", keys: enter(5) }),
    para("p1", 60, 260, 1160, "The batch job recounts everything from the stored raw clicks. Where they differ, the batch wins.", 25, { keys: enter(10) }),
    para("p2", 60, 360, 1160, "The invoice comes from the **reconciled** numbers.", 25, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "The stream gives dashboards numbers within seconds."],
    [5, "But every night, a batch job recounts everything from the raw click log, which is kept."],
    [10, "Where the two disagree, the batch wins."],
    [17, "And the invoice is built from those reconciled numbers."],
  ],
};

const recap = recapScene(
  [
    "**Log** on the server, then redirect",
    "Windows by **event time**; watermarks; late updates",
    "**Dedupe** by click id",
    "**Checkpoints** + **idempotent** upserts",
    "Filter fraud; **reconcile** before billing",
  ],
  [
    "Log the click on the server, then redirect.",
    "Count in windows by event time, with watermarks and late updates.",
    "Deduplicate by click id.",
    "Checkpoints plus idempotent upserts give exactly once.",
    "Filter fraud, and reconcile before you bill.",
  ],
  "Now open the click aggregation playground in this lesson, and replay clicks after a crash.",
);

const spec: ExplainerSpec = {
  slug: "ad-click-aggregator",
  title: "Ad Click Aggregator",
  subtitle: "Every click counted once",
  scenes: [intro, path, eventTime, dedupe, hotfraud, recon, recap],
};

export default spec;
