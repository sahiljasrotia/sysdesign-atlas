import { at, enter, exit, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Long-running tasks, explained from zero: 202 + job id, queue and workers with a status store, how
 * the client finds out (poll, push, webhook), leases and heartbeats, idempotent handlers, retries and
 * a dead-letter queue, fairness and autoscaling, and when to reach for a workflow engine.
 */

const intro = introScene(
  "Long-running Tasks",
  "don't make the user wait on the line",
  "Queues · workers · job status · leases · retries · fairness",
  "⏳ 📬 ⚙️ ✅",
  [
    [0.4, "Long-running tasks, explained from zero in about three minutes."],
    [4.5, "A report that takes ten minutes, a video to transcode, an export of a user's data: none of it belongs inside an HTTP request."],
  ],
);

const shape: Scene = {
  id: "shape",
  title: "The shape",
  dur: 38,
  actors: [
    emo("u", 60, 200, "🙋", 50, { keys: enter(0.3) }),
    arrow("a1", 150, 192, 284, 192, { text: "export", keys: drawIn(1, 0.3) }),
    box("api", 290, 170, 220, 100, "API", { size: 28, tone: "info", keys: enter(1.3) }),
    arrow("a2", 286, 262, 150, 262, { tone: "ok", text: "202 · job 77", keys: drawIn(4) }),
    arrow("a3", 516, 220, 634, 220, { keys: drawIn(8, 0.3) }),
    box("q", 640, 170, 200, 100, "Queue", { size: 28, tone: "b", keys: enter(8.3) }),
    arrow("a4", 846, 220, 944, 220, { keys: drawIn(12, 0.3) }),
    box("w", 950, 170, 240, 100, "Workers", { size: 28, tone: "a", keys: enter(12.3) }),
    code("st", 640, 330, 550, 60, "job 77: RUNNING · 40%", { size: 22, keys: [...enter(16), at(24, { text: "job 77: DONE · link ready" })] }),
    arrow("a5", 1070, 276, 1000, 324, { tone: "ghost", keys: drawIn(16, 0.3) }),
  ],
  say: [
    [0.3, "The user asks for an export."],
    [4, "The API checks the request and answers right away: two oh two accepted, here is your job id."],
    [8, "The job goes onto a queue."],
    [12, "Workers pick jobs off the queue and do the heavy work."],
    [16, "As they go, they update a status store: running, forty percent…"],
    [24, "…and finally done, with a link to the result."],
  ],
};

const tell: Scene = {
  id: "tell",
  title: "Telling the user",
  dur: 26,
  actors: [
    chip("p", 60, 110, 340, "poll GET /jobs/77", "info", { size: 22, keys: enter(0.5) }),
    chip("s", 460, 110, 340, "push over SSE", "a", { size: 22, keys: enter(5) }),
    chip("w", 860, 110, 340, "webhook or email", "ok", { size: 22, keys: enter(10) }),
    para("p1", 60, 220, 1160, "Polling every few seconds is fine for one page. For jobs that take hours, send an email.", 24, { keys: enter(15) }),
  ],
  say: [
    [0.3, "How does the user find out? The page can poll the status every few seconds."],
    [5, "Or the server can push the update over server-sent events."],
    [10, "Or, for other systems, call a webhook. For people, send an email."],
    [15, "Polling is fine for a page that's open. For a job that takes hours, an email is kinder."],
  ],
};

const leases: Scene = {
  id: "leases",
  title: "Workers die",
  dur: 38,
  actors: [
    box("w", 60, 110, 320, 110, "Worker B", { size: 28, sub: "holds job 77 · lease 60 s", tone: "a", keys: [...enter(0.3), at(6, { tone: "bad" as Tone, sub: "crashed 💥" })] }),
    chip("hb", 420, 140, 400, "heartbeat: still alive", "ok", { size: 22, keys: [...enter(2), ...exit(6)] }),
    arrow("ar", 386, 165, 714, 165, { tone: "ghost", text: "lease expires", keys: drawIn(10) }),
    box("w2", 720, 110, 320, 110, "Worker C", { size: 28, sub: "takes job 77", tone: "ok", keys: enter(11) }),
    para("p1", 60, 280, 1160, "So a job **will** sometimes run twice. Make handlers **idempotent**: writing the same export twice must be harmless.", 24, {
      keys: enter(16),
    }),
    para("p2", 60, 380, 1160, "Retry with growing delays; after N failures, park it in a **dead-letter queue** and alert someone.", 24, { keys: enter(25) }),
  ],
  say: [
    [0.3, "A worker takes a job with a lease, say sixty seconds, and keeps renewing it with heartbeats while it works."],
    [6, "If the worker crashes, the heartbeats stop."],
    [10, "The lease expires, and another worker takes the job."],
    [16, "That means a job will sometimes run twice. So handlers must be idempotent: producing the same export twice has to be harmless."],
    [25, "Failed jobs retry with growing delays. After a few failures, park the job in a dead-letter queue and alert someone."],
  ],
};

const fair: Scene = {
  id: "fair",
  title: "Fairness and scale",
  dur: 30,
  actors: [
    emo("t", 60, 96, "⚖️", 46, { keys: enter(0.3) }),
    para("t1", 160, 100, 1060, "One customer queues 50,000 exports. Give each tenant **its own share**, so others aren't stuck behind them.", 24, { keys: enter(0.3) }),
    emo("a", 60, 206, "📈", 46, { keys: enter(9) }),
    para("a1", 160, 210, 1060, "**Autoscale** workers on queue depth and the age of the oldest job.", 24, { keys: enter(9) }),
    emo("w", 60, 316, "🧭", 46, { keys: enter(16) }),
    para("w1", 160, 320, 1060, "Many steps, or waits of hours? Use a **workflow engine** instead of a bare queue.", 24, { keys: enter(16) }),
  ],
  say: [
    [0.3, "One customer queues fifty thousand exports. Give each customer a fair share of the workers, so nobody else is stuck behind them."],
    [9, "Scale the worker pool on the queue's depth and on the age of the oldest job."],
    [16, "And when a job has many steps, or waits of hours, move up to a workflow engine instead of a bare queue."],
  ],
};

const recap = recapScene(
  [
    "Answer **202 + job id** right away",
    "Queue → workers → **status store**",
    "Tell the user: **poll, push, webhook or email**",
    "**Leases + heartbeats**, idempotent handlers, a **dead-letter queue**",
    "Per-tenant **fairness**; autoscale on queue age",
  ],
  [
    "Answer at once, with a job id.",
    "A queue feeds workers, which update a status store.",
    "Tell the user by polling, push, a webhook or an email.",
    "Use leases with heartbeats, idempotent handlers, and a dead-letter queue.",
    "And share workers fairly, scaling on the age of the oldest job.",
  ],
  "Now open the workflow playground in this lesson, and crash a worker mid-job yourself.",
);

const spec: ExplainerSpec = {
  slug: "long-running-tasks",
  title: "Long-running Tasks",
  subtitle: "Don't make the user wait on the line",
  scenes: [intro, shape, tell, leases, fair, recap],
};

export default spec;
