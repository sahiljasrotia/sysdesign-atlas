import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * An LLM chat app, explained from zero: streaming tokens, continuous batching on GPUs, the KV cache,
 * routing a conversation to the replica that already has its prefix, separate queues per tier,
 * token-based rate limits, and resumable streams.
 */

const intro = introScene(
  "LLM Chat App",
  "tokens, GPUs and queues",
  "Streaming · batching · KV cache · routing · tiers",
  "🤖 💬 ⚡ 🧮",
  [
    [0.4, "Designing a chat app on top of a large language model, like ChatGPT, explained from zero in about three minutes."],
    [6, "The expensive part is the GPUs, and everything is built around using them well."],
  ],
);

const stream: Scene = {
  id: "stream",
  title: "Stream the answer",
  dur: 28,
  actors: [
    emo("u", 60, 100, "🙋", 50, { keys: enter(0.3) }),
    chip("w", 160, 110, 520, "whole answer after 20 s", "bad", { size: 22, keys: [...enter(2), at(9, { strike: true })] }),
    chip("s", 160, 200, 520, "first words after 0.5 s", "ok", { size: 22, keys: enter(9) }),
    para("p1", 720, 116, 500, "Feels broken.", 25, { tone: "bad", keys: enter(3) }),
    para("p2", 720, 206, 500, "Feels instant.", 25, { tone: "ok", keys: enter(9.5) }),
    para("p", 60, 320, 1160, "Send tokens as they're generated, over **server-sent events**. What matters most: time to the first token.", 25, {
      keys: enter(14),
    }),
  ],
  say: [
    [0.3, "A long answer takes the model twenty seconds to write."],
    [2, "Waiting for all of it feels broken."],
    [9, "So stream it. The first words appear in half a second, and the rest flows in as it's generated."],
    [14, "Tokens travel over server-sent events, and the number users notice most is the time to the first token."],
  ],
};

const batching: Scene = {
  id: "batching",
  title: "Continuous batching",
  dur: 38,
  actors: [
    para("h", 60, 60, 1160, "A GPU writes the next token for **many** answers in one step.", 26, { keys: enter(0.3) }),
    ...[0, 1, 2, 3].map((k): Actor =>
      chip(`s${k}`, 60, 140 + k * 64, 520, `slot ${k + 1}: answer ${k === 1 ? "done" : "writing…"}`, k === 1 ? "ghost" : "info", {
        size: 21,
        keys: [...enter(1 + k * 0.2), ...(k === 1 ? [at(15, { text: "slot 2: new request", tone: "ok" as Tone })] : [])],
      }),
    ),
    para("st", 640, 150, 580, "**Static**: slot 2 sits idle until the longest answer ends.", 24, { tone: "bad", keys: enter(7) }),
    para("co", 640, 260, 580, "**Continuous**: a waiting request takes slot 2 at the very next step.", 24, { tone: "ok", keys: enter(15) }),
    para("p", 60, 430, 1160, "Roughly twice the answers from the same GPUs.", 25, { tone: "ok", keys: enter(23) }),
  ],
  say: [
    [0.3, "A GPU doesn't answer one person at a time. Each step, it writes the next token for a whole batch of answers."],
    [7, "With static batching, a slot whose answer finished early sits idle until the longest answer in the batch is done."],
    [15, "With continuous batching, a waiting request takes the free slot at the very next step."],
    [23, "That roughly doubles how many answers the same GPUs can produce."],
  ],
};

const kv: Scene = {
  id: "kv",
  title: "The KV cache, and routing",
  dur: 38,
  actors: [
    para("p1", 60, 60, 1160, "Reading the prompt fills a **KV cache** in GPU memory. Long conversations make it big.", 25, { keys: enter(0.3) }),
    box("r1", 60, 160, 300, 110, "Replica 1", { size: 26, sub: "has conversation 42", tone: "ok", keys: enter(8) }),
    box("r2", 480, 160, 300, 110, "Replica 2", { size: 26, sub: "cold", tone: "ghost", keys: enter(8.3) }),
    box("r3", 900, 160, 300, 110, "Replica 3", { size: 26, sub: "cold", tone: "ghost", keys: enter(8.6) }),
    chip("m", 60, 330, 720, "Next message in conversation 42 → replica 1", "ok", { size: 22, keys: enter(14) }),
    arrow("a", 210, 324, 210, 276, { tone: "ok", keys: drawIn(14.3) }),
    para("p2", 60, 420, 1160, "Its prefix is already cached: the earlier messages aren't read again. Route by **conversation**, not at random.", 24, {
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "Before writing, the model reads the whole conversation so far, and stores what it computed in a KV cache in GPU memory."],
    [8, "That cache lives on one replica."],
    [14, "So send the next message of conversation forty-two back to the same replica."],
    [20, "The earlier messages are already processed, so the first token comes sooner and the GPU does less work. Random load balancing would throw that away."],
  ],
};

const tiers: Scene = {
  id: "tiers",
  title: "Tiers and limits",
  dur: 34,
  actors: [
    chip("v", 60, 80, 1160, "A viral launch: free users flood in, and GPUs can't be added in seconds", "warn", { size: 21, keys: enter(0.3) }),
    box("paid", 60, 170, 520, 110, "Paid queue", { size: 28, sub: "served first", tone: "ok", keys: enter(6) }),
    box("free", 700, 170, 520, 110, "Free queue", { size: 28, sub: "smaller model, quotas", tone: "info", keys: enter(8) }),
    para("p1", 60, 330, 1160, "A request that would wait a minute is told **\"at capacity\" now**, instead of timing out.", 24, { keys: enter(14) }),
    para("p2", 60, 420, 1160, "Rate-limit by **tokens**, not requests: one huge prompt costs as much as a hundred small ones.", 24, {
      tone: "ghost",
      keys: enter(21),
    }),
  ],
  say: [
    [0.3, "A launch goes viral, and demand outruns the GPUs, which can't be added in seconds."],
    [6, "So paying customers get their own queue, served first…"],
    [8, "…and the free tier gets quotas, and a smaller model when things are busy."],
    [14, "A request that would wait a full minute is told right away that we're at capacity."],
    [21, "And rate limits count tokens, not requests, because one giant prompt costs as much as a hundred small ones."],
  ],
};

const resume: Scene = {
  id: "resume",
  title: "Resumable answers",
  dur: 26,
  actors: [
    chip("d", 60, 80, 560, "Phone loses signal mid-answer", "warn", { size: 22, keys: enter(0.3) }),
    para("p1", 60, 170, 1160, "The answer keeps generating on the server, saved as it goes.", 25, { keys: enter(4) }),
    chip("r", 60, 260, 560, "Reconnect: \"send from token 312\"", "ok", { size: 22, keys: enter(10) }),
    para("p2", 60, 350, 1160, "No wasted GPU work, and no half answer.", 25, { tone: "ok", keys: enter(15) }),
  ],
  say: [
    [0.3, "Phones drop connections in the middle of answers."],
    [4, "So the answer keeps generating on the server, and is saved as it goes."],
    [10, "When the app reconnects, it asks for the rest, starting from the last token it received."],
    [15, "No GPU work is wasted, and nobody is left with half an answer."],
  ],
};

const recap = recapScene(
  [
    "**Stream** tokens; time to first token matters most",
    "**Continuous batching** keeps GPUs full",
    "Route by **conversation** to reuse the KV cache",
    "Separate **queues per tier**; reject early",
    "Limit by **tokens**; make answers **resumable**",
  ],
  [
    "Stream tokens, because time to the first token matters most.",
    "Continuous batching keeps the GPUs full.",
    "Route by conversation, to reuse the KV cache.",
    "Separate queues per tier, and reject early when full.",
    "Limit by tokens, and make answers resumable.",
  ],
  "Now open the chat assistant playground in this lesson, and switch to static batching.",
);

const spec: ExplainerSpec = {
  slug: "chatgpt",
  title: "LLM Chat App",
  subtitle: "Tokens, GPUs and queues",
  scenes: [intro, stream, batching, kv, tiers, resume, recap],
};

export default spec;
