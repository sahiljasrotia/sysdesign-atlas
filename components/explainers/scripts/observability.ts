import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Observability, explained from zero: metrics, logs and traces and what each is good for, the four
 * golden signals, alerting on SLO burn rate instead of CPU, a worked "p99 doubled after a deploy"
 * investigation, and safe operations (canaries, automatic rollback, runbooks, blameless postmortems).
 */

const intro = introScene(
  "Observability",
  "debuggable at 3 AM",
  "Metrics · logs · traces · golden signals · alerts",
  "📊 📜 🧵 🚨",
  [
    [0.4, "Observability, explained from zero in about three minutes."],
    [4.5, "When something breaks at three in the morning, can you tell what, where and why, fast?"],
  ],
);

const pillars: Scene = {
  id: "pillars",
  title: "Metrics, logs, traces",
  dur: 32,
  actors: [
    emo("m", 60, 86, "📊", 44, { keys: enter(0.3) }),
    para("m1", 160, 90, 1060, "**Metrics**: cheap numbers over time. Is something wrong? Watch label count.", 24, { keys: enter(0.3) }),
    emo("l", 60, 196, "📜", 44, { keys: enter(9) }),
    para("l1", 160, 200, 1060, "**Logs**: structured events. What exactly happened? Sample at high volume.", 24, { keys: enter(9) }),
    emo("t", 60, 306, "🧵", 44, { keys: enter(17) }),
    para("t1", 160, 310, 1060, "**Traces**: one request across every service. Where did the time go?", 24, { keys: enter(17) }),
  ],
  say: [
    [0.3, "Three kinds of signal. Metrics are cheap numbers over time. They tell you that something is wrong. Keep their labels few, or costs explode."],
    [9, "Logs are structured events. They tell you exactly what happened to one request. At high volume, sample them."],
    [17, "Traces follow one request through every service, and show where the time went."],
  ],
};

const golden: Scene = {
  id: "golden",
  title: "The four golden signals",
  dur: 24,
  actors: [
    ...(
      [
        ["Latency", "how slow, at p99", "info"],
        ["Traffic", "how much demand", "a"],
        ["Errors", "how many fail", "bad"],
        ["Saturation", "how full", "warn"],
      ] as [string, string, Tone][]
    ).map(([t, s], k): Actor => box(`g${k}`, 60 + k * 290, 100, 260, 130, t, { size: 26, sub: s, tone: (["info", "a", "bad", "warn"] as Tone[])[k], keys: enter(0.5 + k * 3) })),
    para("p", 60, 300, 1160, "Watch the **p99**, not the average: averages hide the unlucky users.", 24, { keys: enter(14) }),
  ],
  say: [
    [0.3, "For every service, watch four signals. Latency: how slow it is."],
    [3.5, "Traffic: how much demand there is."],
    [6.5, "Errors: how many requests fail."],
    [9.5, "And saturation: how close it is to full."],
    [14, "Look at the slowest one percent of requests, not the average. Averages hide the unlucky users."],
  ],
};

const alerts: Scene = {
  id: "alerts",
  title: "Alert on what users feel",
  dur: 30,
  actors: [
    chip("cpu", 60, 90, 540, "CPU at 85%", "ghost", { size: 22, keys: [...enter(0.3), at(4, { strike: true })] }),
    chip("burn", 660, 90, 560, "error budget burning 10× too fast", "bad", { size: 22, keys: enter(6) }),
    para("p1", 60, 200, 1160, "High CPU may hurt nobody. A fast **burn rate** means users are hurting **now**.", 24, { keys: enter(6.5) }),
    para("p2", 60, 290, 1160, "Check a short and a long window, so blips don't page anyone.", 23, { tone: "ghost", keys: enter(16) }),
    para("p3", 60, 380, 1160, "Every alert links a **runbook**: what to check, what to do.", 24, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Don't page someone because CPU is high. That may hurt nobody."],
    [6, "Alert when the error budget is burning too fast. That means users are hurting right now."],
    [16, "Check both a short and a long window, so brief blips don't wake anyone."],
    [22, "And link every alert to a runbook: what to check, and what to do."],
  ],
};

const debug: Scene = {
  id: "debug",
  title: "A worked example",
  dur: 36,
  actors: [
    chip("s", 60, 80, 1160, "After a deploy: p99 latency doubled, the average looks fine", "warn", { size: 22, keys: enter(0.3) }),
    box("t1", 60, 190, 340, 90, "Dashboards", { size: 24, sub: "only one endpoint slow", tone: "info", keys: enter(6) }),
    arrow("a1", 406, 235, 464, 235, { keys: drawIn(11, 0.3) }),
    box("t2", 470, 190, 340, 90, "Slow traces", { size: 24, sub: "+400 ms in one call", tone: "a", keys: enter(11) }),
    arrow("a2", 816, 235, 874, 235, { keys: drawIn(17, 0.3) }),
    box("t3", 880, 190, 340, 90, "Logs", { size: 24, sub: "new query, no index", tone: "bad", keys: enter(17) }),
    code("fix", 60, 340, 1160, 60, "roll back first, fix second", { size: 22, keys: enter(24) }),
  ],
  say: [
    [0.3, "Here's how they work together. After a deploy, the slowest requests take twice as long, but the average looks fine."],
    [6, "Dashboards show only one endpoint is slow."],
    [11, "Its slowest traces show four hundred extra milliseconds in one database call."],
    [17, "The logs for those requests show a new query that has no index."],
    [24, "Roll back first, then fix it. Recovering users comes before finding the root cause."],
  ],
};

const safe: Scene = {
  id: "safe",
  title: "Ship safely",
  dur: 26,
  actors: [
    emo("c", 60, 86, "🐤", 44, { keys: enter(0.3) }),
    para("c1", 160, 90, 1060, "**Canary**: send 1% of traffic to the new version first; roll back automatically if it's worse.", 24, { keys: enter(0.3) }),
    emo("f", 60, 196, "🚩", 44, { keys: enter(8) }),
    para("f1", 160, 200, 1060, "**Feature flags**: turn a feature off without a deploy.", 24, { keys: enter(8) }),
    emo("p", 60, 306, "📝", 44, { keys: enter(14) }),
    para("p1", 160, 310, 1060, "**Blameless postmortems**: fix the system, not the person.", 24, { keys: enter(14) }),
  ],
  say: [
    [0.3, "Prevention matters too. Send one percent of traffic to a new version first, and roll back automatically if it looks worse."],
    [8, "Feature flags let you switch a feature off without a deploy."],
    [14, "And after an incident, write a blameless postmortem. Fix the system, not the person."],
  ],
};

const recap = recapScene(
  [
    "**Metrics**: is it wrong? **Logs**: what? **Traces**: where?",
    "Golden signals: **latency, traffic, errors, saturation**",
    "Alert on **burn rate**, not CPU",
    "**Canaries**, flags, runbooks, blameless postmortems",
  ],
  [
    "Metrics tell you something is wrong, logs tell you what, and traces tell you where.",
    "Watch latency, traffic, errors and saturation.",
    "Alert on how fast the error budget burns, not on CPU.",
    "And ship with canaries, flags, runbooks, and blameless postmortems.",
  ],
  "Now try the practice question at the end of this lesson, and debug a slow deploy yourself.",
);

const spec: ExplainerSpec = {
  slug: "observability",
  title: "Observability & Operability",
  subtitle: "Debuggable at 3 AM",
  scenes: [intro, pillars, golden, alerts, debug, safe, recap],
};

export default spec;
