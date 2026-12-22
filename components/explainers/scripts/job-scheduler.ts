import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A job scheduler, explained from zero: time buckets instead of table scans, a durable store plus
 * an in-memory timer, claims with leases and heartbeats, at-least-once delivery and idempotent
 * handlers, retries with backoff and a dead-letter queue, and the top-of-the-hour herd.
 */

const intro = introScene(
  "Job Scheduler",
  "on time, effectively once",
  "Time buckets · leases · heartbeats · retries · the herd",
  "⏰ 🗓️ ⚙️ 🔁",
  [
    [0.4, "Designing a distributed job scheduler, explained from zero in about three minutes."],
    [5, "Millions of jobs, each one run when it's due, and effectively once."],
  ],
);

const buckets: Scene = {
  id: "buckets",
  title: "Find due jobs without scanning",
  dur: 32,
  actors: [
    code("bad", 60, 70, 760, 70, "SELECT * FROM jobs WHERE run_at <= now()", { size: 22, keys: [...enter(0.3), at(6, { strike: true })] }),
    para("b", 860, 80, 360, "Scans 100M rows every second.", 23, { tone: "bad", keys: enter(3) }),
    ...["10:00", "10:01", "10:02", "10:03"].map((m, k): Actor =>
      box(`m${k}`, 60 + k * 290, 200, 250, 100, m, { size: 30, sub: k === 1 ? "37 jobs due" : "a bucket", tone: k === 1 ? "ok" : "info", keys: enter(8 + k * 0.3) }),
    ),
    para("p", 60, 360, 1160, "Store jobs in **minute buckets**. Each minute, read just that one bucket.", 26, { tone: "ok", keys: enter(14) }),
    para("p2", 60, 450, 1160, "An in-memory timer then fires each job at its exact second.", 25, { tone: "ghost", keys: enter(21) }),
  ],
  say: [
    [0.3, "The naive scheduler asks the database every second: which jobs are due?"],
    [3, "With a hundred million jobs, that scans the table again and again."],
    [8, "Instead, store each job in a bucket for the minute it's due."],
    [14, "Each minute, the dispatcher reads only that one bucket, a small, fast read."],
    [21, "Then an in-memory timer fires each job at its exact second."],
  ],
};

const lease: Scene = {
  id: "lease",
  title: "Claims, leases, heartbeats",
  dur: 38,
  actors: [
    box("job", 60, 80, 300, 110, "Job 42", { size: 30, sub: "due now", tone: "info", keys: enter(0.3) }),
    box("w1", 520, 50, 300, 100, "Worker A", { size: 28, tone: "ok", keys: [...enter(2), at(14, { tone: "bad" as Tone, sub: "crashed" })] }),
    box("w2", 520, 200, 300, 100, "Worker B", { size: 28, tone: "ghost", keys: [...enter(2), at(22, { tone: "ok" as Tone, sub: "claims it" })] }),
    arrow("c1", 366, 120, 514, 100, { text: "claim", keys: drawIn(4) }),
    chip("l", 880, 75, 340, "lease: 30 s", "info", {
      size: 22,
      keys: [...enter(5), at(9, { text: "heartbeat → 30 s more", tone: "ok" as Tone }), at(16, { text: "no heartbeat…", tone: "warn" as Tone }), at(21, { text: "lease expired", tone: "bad" as Tone })],
    }),
    arrow("c2", 366, 160, 514, 250, { text: "re-claim", tone: "ok", keys: drawIn(22) }),
    code("q", 60, 340, 1160, 90, "UPDATE runs SET owner=$w, lease_until=now()+'30 s'\n WHERE id=42 AND (owner IS NULL OR lease_until < now())", {
      size: 20,
      keys: enter(28),
    }),
    para("p", 60, 470, 1160, "A claim is one conditional update, so only one worker gets it.", 24, { keys: enter(28) }),
  ],
  say: [
    [0.3, "A worker claims a due job, and gets a lease: thirty seconds to finish or check in."],
    [9, "While it works, it sends heartbeats, and each one extends the lease."],
    [14, "Worker A crashes. No more heartbeats."],
    [21, "When the lease expires, the job is free again, and worker B claims it."],
    [28, "The claim itself is one conditional update: take it only if nobody holds a live lease. Exactly one worker wins."],
  ],
};

const once: Scene = {
  id: "once",
  title: "At-least-once, so be idempotent",
  dur: 30,
  actors: [
    chip("a", 60, 80, 560, "Worker A sent the email, then froze", "warn", { size: 22, keys: enter(0.3) }),
    chip("b", 60, 160, 560, "Lease expired → B sends it again", "bad", { size: 22, keys: enter(5) }),
    para("p1", 60, 270, 1160, "A scheduler can't promise exactly once. It promises **at least once**.", 26, { keys: enter(10) }),
    code("k", 60, 360, 1160, 70, "send_email(key = job_42_run_7)   // the provider ignores a repeated key", { size: 21, keys: enter(16) }),
    para("p2", 60, 460, 1160, "Handlers must be **idempotent**: a second run does no harm.", 25, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "Leases have a catch. Worker A sends the email, then freezes before it reports done."],
    [5, "Its lease expires, and worker B runs the job again. The email goes twice."],
    [10, "No scheduler can promise exactly once. It can promise at least once."],
    [16, "So pass a key made from the job and the run number, and let the email provider ignore a repeat."],
    [22, "Handlers must be idempotent. Running twice must do no harm."],
  ],
};

const retries: Scene = {
  id: "retries",
  title: "Retries, backoff, dead letters",
  dur: 30,
  actors: [
    ...["1 s", "4 s", "16 s", "1 min", "5 min"].map((d, k): Actor =>
      chip(`r${k}`, 60 + k * 200, 90, 180, `retry ${k + 1}: ${d}`, "warn", { size: 18, keys: enter(0.5 + k * 0.5) }),
    ),
    arrow("dl", 1050, 145, 1050, 214, { tone: "bad", keys: drawIn(9) }),
    chip("dlq", 840, 220, 380, "dead-letter queue", "bad", { size: 22, keys: enter(9.3) }),
    para("p1", 60, 220, 740, "Wait longer each time, plus **random jitter**, so 10,000 failed jobs don't retry together.", 24, { keys: enter(4) }),
    para("p2", 60, 340, 1160, "After the last try, park it for a human. One bad job never blocks the rest.", 25, { tone: "ok", keys: enter(13) }),
  ],
  say: [
    [0.3, "Jobs fail, often because something they call is down. So retry, waiting longer each time."],
    [4, "Add random jitter, so ten thousand jobs that failed together don't all retry in the same second."],
    [9, "After the last attempt, move the job to a dead-letter queue."],
    [13, "A person looks at it later, and one broken job never blocks the others."],
  ],
};

const herd: Scene = {
  id: "herd",
  title: "The top-of-the-hour herd",
  dur: 30,
  actors: [
    code("cron", 60, 70, 520, 70, "0 * * * *   (every hour, on the hour)", { size: 21, keys: enter(0.3) }),
    chip("spike", 640, 80, 580, "1M jobs due at exactly 10:00:00", "bad", { size: 22, keys: [...enter(3), ...exit(12.6)] }),
    chip("spread", 640, 80, 580, "spread over 10:00 to 10:05", "ok", { size: 22, keys: enter(13) }),
    para("p1", 60, 200, 1160, "Most jobs don't care about the exact second. Add a small **random offset** when they're created.", 25, {
      keys: enter(8),
    }),
    para("p2", 60, 300, 1160, "And give each tenant its own share of workers, so one customer's million jobs can't delay everyone.", 25, {
      tone: "ghost",
      keys: enter(18),
    }),
  ],
  say: [
    [0.3, "People love round numbers. Every hourly cron job fires at exactly the top of the hour…"],
    [3, "…so a million jobs come due in the same second."],
    [8, "Most of them don't care about the exact second. Add a small random offset when the job is created."],
    [13, "The spike flattens into a few calm minutes."],
    [18, "And give each tenant a fair share of workers, so one customer's million jobs can't delay everyone else's."],
  ],
};

const recap = recapScene(
  [
    "**Minute buckets** plus an in-memory timer",
    "Claims with **leases** and **heartbeats**",
    "**At least once**, so handlers are **idempotent**",
    "**Backoff with jitter**, then a dead-letter queue",
    "**Spread** round-number jobs; fair share per tenant",
  ],
  [
    "Minute buckets, plus an in-memory timer.",
    "Claims with leases, kept alive by heartbeats.",
    "At least once, so handlers are idempotent.",
    "Backoff with jitter, then a dead-letter queue.",
    "Spread out round-number jobs, and give each tenant a fair share.",
  ],
  "Now open the scheduler playground in this lesson, and crash a worker that has no lease.",
);

const spec: ExplainerSpec = {
  slug: "job-scheduler",
  title: "Job Scheduler",
  subtitle: "On time, effectively once",
  scenes: [intro, buckets, lease, once, retries, herd, recap],
};

export default spec;
