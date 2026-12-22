import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A metrics and monitoring system, explained from zero: labelled time series, collection, a buffered
 * ingestion pipeline, compressed storage, cardinality as the number-one risk, downsampling and
 * retention tiers, alerting that pages once, and monitoring the monitoring.
 */

const intro = introScene(
  "Metrics & Monitoring",
  "know before your users do",
  "Time series · ingestion · cardinality · downsampling · alerts",
  "📊 📈 🚨 🔍",
  [
    [0.4, "Designing a metrics and monitoring system like Prometheus or Datadog, explained from zero in about three minutes."],
    [6, "Millions of numbers a second in, and the right person paged when something breaks."],
  ],
);

const series: Scene = {
  id: "series",
  title: "Labelled time series",
  dur: 30,
  actors: [
    code("s", 60, 70, 1160, 70, 'http_requests_total{service="checkout", status="500", region="eu"}', { size: 22, keys: enter(0.3) }),
    ...["10:00:00 → 1,204", "10:00:15 → 1,231", "10:00:30 → 1,262"].map((v, k): Actor =>
      chip(`v${k}`, 60 + k * 390, 180, 360, v, "info", { size: 21, keys: enter(5 + k * 0.4) }),
    ),
    para("p", 60, 290, 1160, "A name plus labels is one **series**. Every 15 s it gets a new (time, value) sample.", 25, { keys: enter(10) }),
    para("p2", 60, 380, 1160, "Each **combination** of label values is a separate series.", 25, { tone: "warn", keys: enter(17) }),
  ],
  say: [
    [0.3, "Everything starts with a metric name and some labels: requests to checkout, with status five hundred, in Europe."],
    [5, "Every fifteen seconds, that series gets a new sample: a time and a value."],
    [10, "A name plus one set of label values is one time series."],
    [17, "And every different combination of label values is another series. Remember that."],
  ],
};

const ingest: Scene = {
  id: "ingest",
  title: "Collect, buffer, store",
  dur: 34,
  actors: [
    box("a", 50, 90, 240, 110, "Agents", { size: 28, sub: "scrape every 15 s", tone: "info", keys: enter(0.3) }),
    arrow("a1", 296, 145, 364, 145, { keys: drawIn(3) }),
    box("q", 370, 90, 240, 110, "Kafka", { size: 28, sub: "absorbs bursts", tone: "info", keys: enter(3) }),
    arrow("a2", 616, 145, 684, 145, { keys: drawIn(6) }),
    box("i", 690, 90, 260, 110, "Ingesters", { size: 28, sub: "recent data in memory", tone: "ok", keys: enter(6) }),
    arrow("a3", 956, 145, 1004, 145, { keys: drawIn(10) }),
    box("st", 1010, 90, 220, 110, "Blocks", { size: 28, sub: "compressed", tone: "ok", keys: enter(10) }),
    para("p1", 50, 270, 1180, "A queue in front means a burst or a slow ingester doesn't drop data.", 25, { keys: enter(13) }),
    para("p2", 50, 360, 1180, "Neighbouring samples barely change, so storing only the **differences** shrinks each one to ~1–2 bytes.", 25, {
      tone: "ok",
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "Agents collect the numbers from every service…"],
    [3, "…and send them through a queue, which absorbs bursts…"],
    [6, "…to ingesters that keep the last couple of hours in memory, with a write-ahead log for safety…"],
    [10, "…and then write compressed blocks to storage."],
    [13, "With the queue in front, a burst or a slow ingester doesn't drop data."],
    [20, "Compression is huge here. Neighbouring timestamps and values barely change, so storing only the differences gets each sample down to a byte or two."],
  ],
};

const cardinality: Scene = {
  id: "cardinality",
  title: "Cardinality, the number-one risk",
  dur: 32,
  actors: [
    chip("ok", 60, 80, 560, "status × region × service = 600 series", "ok", { size: 21, keys: enter(0.3) }),
    chip("bad", 60, 170, 560, "+ user_id label = 600 × 2M users", "bad", { size: 21, keys: enter(5) }),
    para("b", 660, 176, 560, "1.2 billion series. Memory runs out.", 24, { tone: "bad", keys: enter(7) }),
    para("p1", 60, 280, 1160, "Never put unbounded values (user ids, URLs with ids, request ids) in labels. They belong in **logs or traces**.", 24, {
      keys: enter(12),
    }),
    para("p2", 60, 380, 1160, "Enforce a **limit** per service, and reject new series beyond it.", 24, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "Labels with a few values each multiply to a few hundred series. Fine."],
    [5, "Now someone adds a user id label. Two million users times six hundred…"],
    [7, "…is over a billion series, and the ingesters run out of memory."],
    [12, "Unbounded values, like user ids or request ids, never go in labels. They belong in logs and traces."],
    [20, "And the system enforces a series limit per service, rejecting new series beyond it."],
  ],
};

const downsample: Scene = {
  id: "downsample",
  title: "Downsample old data",
  dur: 28,
  actors: [
    ...(["raw 15 s · 15 days", "5 min · 90 days", "1 hour · 2 years"] as const).map((s, k): Actor =>
      chip(`t${k}`, 60 + k * 390, 90, 360, s, (["ok", "info", "ghost"] as Tone[])[k], { size: 22, keys: enter(0.5 + k * 2) }),
    ),
    para("p1", 60, 200, 1160, "A 1-year chart doesn't need a point every 15 seconds. Keep min, max, sum and count per bucket.", 25, { keys: enter(7) }),
    para("p2", 60, 300, 1160, "The 30-day dashboard reads a few thousand points per line, not 170,000.", 25, { tone: "ok", keys: enter(15) }),
  ],
  say: [
    [0.3, "Keep raw samples for a couple of weeks…"],
    [2.5, "…five-minute rollups for a few months…"],
    [4.5, "…and hourly ones for years."],
    [7, "A chart of the last year doesn't need a point every fifteen seconds. Each rollup keeps the min, max, sum and count."],
    [15, "So a thirty-day dashboard reads a few thousand points per line instead of a hundred and seventy thousand."],
  ],
};

const alerts: Scene = {
  id: "alerts",
  title: "Alerts that page once",
  dur: 36,
  actors: [
    code("r", 60, 70, 1160, 70, "alert: error rate > 5%   for: 5m   group by: service", { size: 22, keys: enter(0.3) }),
    para("p1", 60, 180, 1160, "**for 5m**: a 30-second blip doesn't wake anyone.", 25, { keys: enter(5) }),
    chip("s", 60, 260, 560, "200 pods alerting at once", "bad", { size: 22, keys: [...enter(11), at(16, { text: "1 page: checkout is failing", tone: "ok" as Tone })] }),
    para("p2", 660, 266, 560, "**Grouped**, with a link to the runbook.", 23, { tone: "ok", keys: enter(16) }),
    para("p3", 60, 370, 1160, "And monitor the monitoring from **outside**, so it can't go down silently with production.", 24, {
      tone: "warn",
      keys: enter(24),
    }),
  ],
  say: [
    [0.3, "An alert is a rule: error rate above five percent, for five minutes."],
    [5, "The for five minutes part means a thirty-second blip doesn't wake anyone up."],
    [11, "When a shared dependency fails, two hundred pods alert together."],
    [16, "Grouping turns that into one page, checkout is failing, with a link to the runbook."],
    [24, "And watch the monitoring system from somewhere else, so it can't fail silently along with production."],
  ],
};

const recap = recapScene(
  [
    "A name + labels = one **series**",
    "Agents → **queue** → ingesters → compressed blocks",
    "Guard **cardinality**: no ids in labels",
    "**Downsample** into retention tiers",
    "Alert **for** a duration, **grouped**; watch from outside",
  ],
  [
    "A name plus labels is one series.",
    "Agents, then a queue, then ingesters, then compressed blocks.",
    "Guard cardinality. No ids in labels.",
    "Downsample old data into retention tiers.",
    "Alert only after a duration, group alerts, and watch the monitoring from outside.",
  ],
  "Now open the metrics playground in this lesson, and add a user id label.",
);

const spec: ExplainerSpec = {
  slug: "metrics-monitoring",
  title: "Metrics & Monitoring",
  subtitle: "Know before your users do",
  scenes: [intro, series, ingest, cardinality, downsample, alerts, recap],
};

export default spec;
