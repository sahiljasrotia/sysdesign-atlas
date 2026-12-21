import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Notifications, explained from zero: three kinds of traffic, the pipeline (API → router → lanes →
 * channel workers → feedback), priority lanes so OTPs never wait behind a campaign, provider rate
 * limits + retries with backoff, circuit breakers and failover, duplicates and how to stop them,
 * preferences/quiet hours/collapsing, and campaign pacing with a kill switch.
 */

const intro = introScene(
  "Notifications",
  "the right message, once, on time",
  "Pipeline · priority lanes · rate limits · failover · no duplicates",
  "🔔 ✉️ 📱 💬",
  [
    [0.4, "Designing a notification system for push, email and text messages, explained from zero in about four minutes."],
    [5, "A login code must arrive in seconds, even while a hundred-million-message campaign is going out."],
  ],
);

const KINDS: [string, string, Tone][] = [
  ["🔐 Transactional", "login codes, receipts · urgent", "bad"],
  ["❤️ Social", "likes, comments · soon", "info"],
  ["📣 Campaigns", "100M in an hour · can wait", "ghost"],
];
const kinds: Scene = {
  id: "kinds",
  title: "Three kinds of traffic",
  dur: 26,
  actors: [
    ...KINDS.map(([name, sub, tone], k): Actor => box(`k${k}`, 60 + k * 400, 110, 360, 140, name, { size: 28, sub, tone, keys: enter(0.3 + k * 4) })),
    para("lim", 60, 320, 1160, "And every provider caps how fast you can send, and sometimes fails. That shapes the design.", 26, { keys: enter(14) }),
  ],
  say: [
    [0.3, "There are three kinds of traffic. Transactional: login codes and receipts. They are urgent."],
    [4.3, "Social: likes and comments. They should arrive soon."],
    [8.3, "And campaigns: a hundred million messages in an hour, which can wait."],
    [14, "On top of that, every provider limits how fast you can send, and every provider sometimes fails."],
  ],
};

const STEPS: [string, string, Tone][] = [
  ["API", "202, idempotency key", "none"],
  ["Router", "opt-outs, quiet hours", "info"],
  ["Lanes", "per channel + priority", "a"],
  ["Workers", "rate limit, send", "b"],
  ["Feedback", "delivered, bounced", "ok"],
];
const pipeline: Scene = {
  id: "pipeline",
  title: "The pipeline",
  dur: 36,
  actors: [
    ...STEPS.map(([name, sub, tone], k): Actor => box(`p${k}`, 40 + k * 245, 130, 215, 110, name, { size: 26, sub, tone, keys: enter(0.5 + k * 5) })),
    ...[0, 1, 2, 3].map((k): Actor => arrow(`a${k}`, 261 + k * 245, 185, 279 + k * 245, 185, { keys: drawIn(5.2 + k * 5, 0.2) })),
    para("p", 40, 320, 1200, "The API never calls a provider itself. It saves the request, queues it and answers at once.", 25, { keys: enter(26) }),
  ],
  say: [
    [0.3, "Here is the pipeline. A service calls the API, which saves the request and answers right away."],
    [5.5, "A router checks the user's preferences: which channels they allow, and whether it is quiet hours where they live."],
    [10.5, "Each message goes onto a lane for its channel and priority."],
    [15.5, "Channel workers take a token from the provider's rate limiter and send."],
    [20.5, "And provider receipts flow back: delivered, bounced, or invalid device."],
    [26, "The API never waits on a provider. It stores the request, queues it, and returns."],
  ],
};

const lanes: Scene = {
  id: "lanes",
  title: "Priority lanes",
  dur: 38,
  actors: [
    panel("one", 50, 80, 570, 320, "One shared queue", { tone: "bad", keys: enter(0.3) }),
    ...[0, 1, 2, 3, 4].map((k): Actor => chip(`q${k}`, 80 + k * 70, 150, 64, "📣", "ghost", { size: 20, keys: enter(1 + k * 0.1) })),
    chip("otp", 440, 150, 140, "🔐 OTP", "bad", { size: 20, keys: enter(3) }),
    para("w", 80, 240, 510, "2M promo texts ahead at 1,000 / s: the login code waits **half an hour**.", 23, { tone: "bad", keys: enter(5) }),
    panel("two", 660, 80, 570, 320, "A lane per priority", { tone: "ok", keys: enter(13) }),
    chip("l1", 690, 150, 510, "sms.transactional · own workers", "bad", { size: 20, keys: enter(14) }),
    chip("l2", 690, 220, 510, "sms.bulk · paced", "ghost", { size: 20, keys: enter(15) }),
    para("r", 690, 300, 510, "Reserve ~30% of the provider's budget for urgent lanes.", 22, { keys: enter(20) }),
    para("m", 50, 450, 1180, "Watch the **age of the oldest message** per lane, not just queue length.", 26, { tone: "warn", keys: enter(28) }),
  ],
  say: [
    [0.3, "With one shared queue, a promotional blast of two million texts goes in at ten o'clock."],
    [3, "At ten past, someone requests a login code."],
    [5, "It sits behind the whole campaign. At a thousand texts a second, that is half an hour, and the user can't log in."],
    [13, "So give each priority its own lane and its own workers. A backlog in one can't block another."],
    [20, "And if the lanes share a provider's limit, reserve part of it for urgent traffic."],
    [28, "Alert on the age of the oldest message in each lane. Fifty thousand queued likes is fine. One login code waiting ten seconds is an incident."],
  ],
};

const retries: Scene = {
  id: "retries",
  title: "Limits, retries, failover",
  dur: 40,
  actors: [
    chip("tb", 60, 100, 420, "token bucket per provider", "info", { size: 22, keys: enter(0.3) }),
    para("tb1", 510, 106, 700, "Workers wait for a token instead of hoping. 429s stay rare.", 24, { keys: enter(0.5) }),
    chip("tr", 60, 190, 420, "timeout, 5xx, 429 → retry", "warn", { size: 22, keys: enter(7) }),
    chip("pe", 60, 260, 420, "invalid number → never retry", "bad", { size: 22, keys: enter(9) }),
    code("bo", 510, 190, 700, 120, "wait 1s, 2s, 4s… ± random\nthen dead-letter queue + alert", { size: 22, keys: enter(12) }),
    box("cb", 60, 380, 340, 110, "Circuit breaker", { size: 26, sub: "too many failures → open", tone: "warn", keys: enter(20) }),
    arrow("fo", 406, 435, 584, 435, { text: "failover", keys: drawIn(23) }),
    box("p2", 590, 380, 300, 110, "Provider B", { size: 26, sub: "pre-registered", tone: "ok", keys: enter(23) }),
    para("hp", 920, 390, 300, "Half-open: a few probes decide when to go back.", 21, { tone: "ghost", keys: enter(28) }),
  ],
  say: [
    [0.3, "Every provider gets a token bucket on our side, sized to its limit. Workers wait for a token instead of sending and hoping."],
    [7, "Sort errors. Timeouts, server errors and four twenty nines are worth retrying."],
    [9, "An invalid number or a dead device is not. Fix the data instead."],
    [12, "Retry with growing, randomised waits, and after a few attempts, move the message to a dead-letter queue and alert someone."],
    [20, "When a provider is down, a circuit breaker opens after too many failures, and traffic fails over to a second provider."],
    [28, "After a cool-down, a few probe messages test the first provider, and if they succeed, traffic moves back."],
  ],
};

const dupes: Scene = {
  id: "dupes",
  title: "No duplicates",
  dur: 36,
  actors: [
    ...([
      ["caller retries after a timeout", "idempotency key on the API"],
      ["queue redelivers after a crash", "queued → sending, conditional update"],
      ["worker crashes after sending", "our id as the provider's idempotency key"],
    ] as const).flatMap(([cause, fix], k): Actor[] => [
      chip(`c${k}`, 60, 110 + k * 110, 500, cause, "bad", { size: 21, keys: enter(0.5 + k * 8) }),
      arrow(`a${k}`, 566, 136 + k * 110, 634, 136 + k * 110, { keys: drawIn(3 + k * 8, 0.2) }),
      chip(`f${k}`, 640, 110 + k * 110, 580, fix, "ok", { size: 21, keys: enter(3.2 + k * 8) }),
    ]),
    para("p", 60, 470, 1160, "Where a provider has no key, accept a rare duplicate rather than a lost login code.", 24, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "Duplicates come from three places. The calling service retries after a timeout…"],
    [3, "…so the API takes an idempotency key, and a repeat returns the original notification."],
    [8.5, "The queue redelivers after a worker crash…"],
    [11, "…so a worker first claims the message with a conditional update, and the second worker finds it already taken."],
    [16.5, "And a worker can crash right after the provider sent it…"],
    [19, "…so pass our notification id to the provider as its idempotency key, where the provider supports one."],
    [27, "Where it doesn't, a rare duplicate is better than a lost login code."],
  ],
};

const noise: Scene = {
  id: "noise",
  title: "Respect the user",
  dur: 34,
  actors: [
    emo("o", 60, 100, "🚫", 46, { keys: enter(0.3) }),
    para("o1", 160, 104, 1060, "Check opt-outs **at send time**: unsubscribed at 9:59 means no 10:00 blast.", 24, { keys: enter(0.3) }),
    emo("q", 60, 200, "🌙", 46, { keys: enter(7) }),
    para("q1", 160, 204, 1060, "Quiet hours in the **user's** timezone. Login codes bypass them.", 24, { keys: enter(7) }),
    emo("c", 60, 300, "❤️", 46, { keys: enter(13) }),
    para("c1", 160, 304, 1060, "**Collapse** bursts: 300 likes become one push now and one summary later.", 24, { keys: enter(13) }),
    emo("k", 60, 400, "🛑", 46, { keys: enter(21) }),
    para("k1", 160, 404, 1060, "Campaigns are **paced**, and workers check a **kill switch** before each send.", 24, { keys: enter(21) }),
  ],
  say: [
    [0.3, "Finally, respect the user. Check opt-outs at send time. Someone who unsubscribed at nine fifty-nine must not get the ten o'clock blast."],
    [7, "Hold non-urgent messages during quiet hours, in the user's own timezone. Login codes go straight through."],
    [13, "Collapse bursts. Three hundred likes on a viral post become one push now, and one summary later."],
    [21, "And pace campaigns deliberately, with a kill switch the workers check before every send. A broken link stops within seconds, not after two million messages."],
  ],
};

const recap = recapScene(
  [
    "API answers at once; a **pipeline** does the sending",
    "**Priority lanes** so login codes never wait",
    "Token buckets, **backoff with jitter**, a circuit breaker",
    "Three sources of **duplicates**, three fixes",
    "Opt-outs at send time, quiet hours, **kill switch**",
  ],
  [
    "The API answers at once, and a pipeline does the sending.",
    "Give each priority its own lane, so login codes never wait.",
    "Respect provider limits, retry with random backoff, and fail over with a circuit breaker.",
    "Stop duplicates at the API, the queue, and the provider.",
    "And check opt-outs at send time, with a kill switch for campaigns.",
  ],
  "Now open the notifications playground in this lesson, and launch a campaign with one shared queue.",
);

const spec: ExplainerSpec = {
  slug: "notification-system",
  title: "Notifications",
  subtitle: "The right message, once, on time",
  scenes: [intro, kinds, pipeline, lanes, retries, dupes, noise, recap],
};

export default spec;
