"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* A ChatGPT-style service on a fleet of 100 GPUs, 1 tick = 1 s. Load is a fluid model in "token-equivalents":
   each request costs its output tokens (decode) plus its uncached input tokens / 10 (prefill is ~10× cheaper per
   token). A GPU's capacity depends on batching (continuous vs static) and on context length (long prompts take
   KV-cache memory, so fewer sequences fit). Paid, free and an abusive API key queue for that capacity under FIFO
   or priority + quotas. One paid user's chat is drawn: thinking → streaming at 30 tokens/s → done. */

const GPUS = 100, CD_CONT = 2000, CD_STATIC = 900, OUT = 400, SPEED = 30, PREFILL = 10_000, WINDOW = 128_000;
const GPU_HOUR = 2.5, LAM_PAID = 50, LAM_FREE = 150;
const QA = [
  ["Explain consistent hashing in two sentences.", "Consistent hashing places servers and keys on the same ring and gives each key to the next server clockwise. When a server joins or leaves, only the keys between it and its neighbour move, instead of almost every key as with hash mod N, which is why caches and databases use it to add capacity without a reshuffle."],
  ["Why do we stream tokens instead of returning the whole answer?", "Generating a long answer takes many seconds because the model produces one token at a time. Streaming sends each token as soon as it exists, so the reader starts within half a second and reads while the rest is generated. The total time is the same, but waiting thirteen seconds for a blank screen feels broken."],
  ["What is a KV cache?", "During generation the model keeps the attention keys and values of every token it has already processed. Reusing them means each new token only needs work for itself rather than the whole prompt again. The cache lives in GPU memory, so long conversations take more of it and fewer requests fit on a GPU at once."],
];

interface Chat { q: number; phase: "think" | "stream" | "done" | "lost"; left: number; shown: number; total: number; pause: number; note?: string }
interface St {
  tick: number; log: LogLine[]; seed: number; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  stream: boolean; batching: "continuous" | "static"; context: "summary" | "full"; routing: "sticky" | "random"; policy: "priority" | "fifo"; limits: boolean; resume: boolean;
  freeMul: number; abuse: number; blip: boolean;
  qP: number; qF: number; regen: number;
  // derived
  cap: number; served: number; waitP: number; waitF: number; ttftP: number; ttftF: number; inTok: number; inUnc: number; hitR: number; costK: number;
  rejected: number; failed: number; lost: number; lostTot: number; wasted: number; overWin: number;
  chat: Chat;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1000)}K` : Math.round(n).toLocaleString());
const tokens = (txt: string) => Math.round(txt.split(" ").length / 0.75);

function init(): St {
  return {
    tick: 0, log: [], seed: 5, flags: {}, script: [],
    stream: true, batching: "continuous", context: "summary", routing: "sticky", policy: "priority", limits: true, resume: true,
    freeMul: 1, abuse: 0, blip: false, qP: 0, qF: 0, regen: 0,
    cap: 0, served: 0, waitP: 0, waitF: 0, ttftP: 0, ttftF: 0, inTok: 0, inUnc: 0, hitR: 0, costK: 0,
    rejected: 0, failed: 0, lost: 0, lostTot: 0, wasted: 0, overWin: 0,
    chat: { q: 0, phase: "think", left: 0, shown: 0, total: tokens(QA[0][1]), pause: 0 },
  };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  /* per-request cost */
  s.inTok = s.context === "summary" ? 3000 : 18_000;
  s.hitR = s.routing === "sticky" ? 0.8 : 0.05;
  s.inUnc = s.inTok * (1 - s.hitR);
  s.overWin = s.context === "full" ? 0.04 : 0;
  const cost = OUT + s.inUnc / 10;
  const abuseCost = OUT + 30_000 / 10;
  /* capacity: batching and KV-cache memory */
  const kvFactor = (1 + 3000 / 12_000) / (1 + s.inTok / 12_000);
  const perGpu = (s.batching === "continuous" ? CD_CONT : CD_STATIC) * kvFactor;
  s.cap = GPUS * perGpu;

  /* arrivals (requests/s) */
  const lamP = LAM_PAID * (1 + (s.regen ? s.regen / (LAM_PAID + LAM_FREE * s.freeMul) : 0));
  let lamF = LAM_FREE * s.freeMul * (1 + (s.regen ? s.regen / (LAM_PAID + LAM_FREE * s.freeMul) : 0));
  let lamA = s.abuse;
  s.rejected = 0;
  if (s.limits && lamA > 1) { s.rejected += lamA - 1; lamA = 1; once(s, "tpm", "Per-key limit: the script's key gets 429s past ~1 request/s (its tokens-per-minute budget).", "ok"); }
  if (s.policy === "priority" && s.waitF > 10) { const cut = lamF * 0.5; s.rejected += cut; lamF -= cut; once(s, "cap", "Free queue over 10 s: new free requests get \"at capacity, try again shortly\" instead of waiting.", "warn"); }
  const dP = lamP * cost + lamA * abuseCost, dF = lamF * cost;

  /* serve */
  let servedP: number, servedF: number;
  if (s.policy === "priority") { servedP = Math.min(s.qP + dP, s.cap); servedF = Math.min(s.qF + dF, s.cap - servedP); }
  else { const tot = s.qP + dP + s.qF + dF, sv = Math.min(tot, s.cap); servedP = tot ? sv * (s.qP + dP) / tot : 0; servedF = sv - servedP; }
  s.qP = s.qP + dP - servedP; s.qF = s.qF + dF - servedF;
  const maxQ = s.cap * 60;
  s.failed = 0;
  if (s.qP + s.qF > maxQ) { const over = s.qP + s.qF - maxQ; s.failed = over / cost; const fP = s.qP / (s.qP + s.qF); s.qP -= over * fP; s.qF -= over * (1 - fP); }
  s.served = servedP + servedF;
  s.waitP = s.policy === "priority" ? s.qP / s.cap : (s.qP + s.qF) / s.cap;
  s.waitF = s.policy === "priority" ? s.qF / Math.max(1, s.cap - Math.min(s.cap, dP)) : (s.qP + s.qF) / s.cap;
  s.waitF = Math.min(s.waitF, 60);
  const base = 0.15 + s.inUnc / PREFILL + (s.batching === "static" ? (OUT / SPEED) / 2 : 0);
  s.ttftP = base + s.waitP; s.ttftF = base + s.waitF;
  s.costK = 1000 * cost * GPU_HOUR / (perGpu * 3600);

  if (s.waitP > 2 && s.policy === "fifo") once(s, "fifo", `One queue for everyone: free traffic fills it and paid users wait ${s.waitP.toFixed(0)} s behind it.`, "bad");
  if (s.abuse && !s.limits && s.waitP > 2) once(s, "abuse", `One API key sends ${s.abuse} requests/s with 30K-token prompts (${k(s.abuse * abuseCost)} token-eq/s, more than the fleet). Every paid user queues behind it.`, "bad");
  if (s.batching === "static") once(s, "static", `Static batching: a batch starts together and ends when its longest answer ends. Finished slots sit idle and new requests wait for the next batch: ${k(CD_STATIC)} tokens/s per GPU instead of ${k(CD_CONT)}, and ~${((OUT / SPEED) / 2).toFixed(0)} s extra before the first token.`, "bad");
  if (s.context === "full") once(s, "full", `Every message resends the whole conversation: 18K input tokens on average, 4% of long chats exceed the ${k(WINDOW)} window and fail, and the KV cache fills GPU memory so fewer requests fit per GPU.`, "bad");
  if (s.routing === "random") once(s, "rand", "Requests land on any replica, so the cached prefix (system prompt + earlier turns) is almost never there: 95% of input tokens are prefilled again.", "bad");

  /* disconnects */
  const active = (s.served / cost) * (OUT / SPEED);
  s.lost = 0;
  const drops = s.blip ? active * 0.03 : 0;
  if (drops) {
    if (s.resume) once(s, "resume", "Generation is decoupled from the connection: tokens go to a per-message stream buffer and the client reconnects with (messageId, offset).", "ok");
    else { s.lost = drops; s.lostTot += drops; s.wasted += drops * OUT / 2; once(s, "lost", `Phones switch networks and tabs refresh: ~${k(drops)} streams drop per second. Generation is tied to the connection, so the half-written answer is thrown away and the user hits Regenerate.`, "bad"); }
  }
  s.regen = s.resume ? 0 : drops;

  /* our paid user's chat */
  const c = s.chat;
  if (c.phase === "done" || c.phase === "lost") { if (--c.pause <= 0) { c.q = (c.q + (c.phase === "done" ? 1 : 0)) % QA.length; Object.assign(c, { phase: "think", left: s.ttftP, shown: 0, total: tokens(QA[c.q][1]), note: c.phase === "lost" ? "regenerating…" : undefined }); } }
  else if (c.phase === "think") { c.left -= 1; if (c.left <= 0) { c.phase = "stream"; c.shown = Math.min(c.total, SPEED * -c.left); } }
  else if (c.phase === "stream") {
    if (s.blip && c.shown > c.total * 0.3 && !s.flags[`cut${c.q}${s.tick > 25 ? "b" : "a"}`]) {
      s.flags[`cut${c.q}${s.tick > 25 ? "b" : "a"}`] = true;
      if (s.resume) c.note = "connection dropped · reconnected and continued from token " + Math.round(c.shown);
      else { c.phase = "lost"; c.pause = 2; c.note = "network error · answer lost"; }
    }
    if (c.phase === "stream") { c.shown = Math.min(c.total, c.shown + SPEED); if (c.shown >= c.total) { c.phase = "done"; c.pause = 3; } }
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Evening peak",
    watch: "50 paid and 150 free requests/s on 100 GPUs. Answers stream over SSE; GPUs use continuous batching; prompts are a summary of older turns plus recent ones, and requests go to the replica that already holds the conversation's cached prefix. At 0:10 free traffic doubles; the fleet runs hot but first tokens still arrive in under a second.",
    lesson: "Stream tokens, batch continuously, keep prompts short and cache-friendly, and plan GPU capacity in tokens/s.",
    setup: (s) => { at(s, 10, (x) => { x.freeMul = 2; emit(x, "Evening peak: free traffic doubles.", "warn"); }); },
  },
  {
    id: "nostream", tag: "gotcha", title: "Return the whole answer at once",
    watch: "The API waits until the model has finished and returns the full answer. A 400-token answer takes ~13 s to generate, so users stare at a spinner for 13 s even though the first words existed after half a second. At 0:15 the chat service streams tokens over server-sent events.",
    lesson: "Stream: perceived latency is time to first token, not time to last.",
    setup: (s) => { s.stream = false; fix(s, 15, "Streaming ON: tokens are sent over SSE as they're generated.", (x) => { x.stream = true; }); },
  },
  {
    id: "static", tag: "gotcha", title: "Static batching",
    watch: "Each GPU runs requests in fixed batches: the batch ends when its longest answer ends, finished slots sit idle, and new requests wait for the next batch. Throughput per GPU is less than half and every request waits seconds before its first token; at the 0:05 peak queues build. At 0:20 the server uses continuous batching: a finished sequence's slot is refilled at the next decoding step.",
    lesson: "Continuous (in-flight) batching keeps GPUs full and first tokens fast.",
    setup: (s) => { s.batching = "static"; at(s, 5, (x) => { x.freeMul = 2; }); fix(s, 20, "Continuous batching ON (vLLM / TensorRT-LLM style).", (x) => { x.batching = "continuous"; x.qP = 0; x.qF = 0; }); },
  },
  {
    id: "context", tag: "gotcha", title: "Resend the whole conversation",
    watch: "Every message sends the entire history: 18K input tokens on average, growing every turn. Prefill costs more, long chats overflow the 128K window and fail, and big KV caches mean fewer sequences fit on a GPU, so the fleet saturates at the 0:05 peak. At 0:20 the context builder sends the system prompt, a running summary of older turns and the last few turns: ~3K tokens.",
    lesson: "Budget the context: summary + recent turns + retrieved memory, not the whole transcript.",
    setup: (s) => { s.context = "full"; at(s, 5, (x) => { x.freeMul = 2; }); fix(s, 20, "Context = system prompt + summary of older turns + last turns (~3K tokens).", (x) => { x.context = "summary"; x.qP = 0; x.qF = 0; }); },
  },
  {
    id: "routing", tag: "scale", title: "Routing ignores the KV cache",
    watch: "Requests go to any replica, so the cached prefix (system prompt and previous turns) is almost never on the GPU that gets the request: 95% of input tokens are prefilled again. At the 0:05 peak that extra work overloads the fleet. At 0:20 the gateway routes by conversation id (with a prefix-aware fallback), and ~80% of input tokens come from cache.",
    lesson: "Route to where the KV cache is; prompt caching saves compute and latency.",
    setup: (s) => { s.routing = "random"; at(s, 5, (x) => { x.freeMul = 2; }); fix(s, 20, "Sticky routing by conversation id; cached prefixes are reused.", (x) => { x.routing = "sticky"; x.qP = 0; x.qF = 0; }); },
  },
  {
    id: "tiers", tag: "scale", title: "A viral launch floods the free tier",
    watch: "At 0:05 free traffic jumps 4×. With one FIFO queue, paying users wait behind free ones and first tokens take 20+ s for everyone. At 0:20 paid requests get their own priority queue and free users get per-user quotas and an honest \"at capacity\" message when their queue is too long.",
    lesson: "Separate queues per tier, quotas, and graceful shedding protect the customers who pay.",
    setup: (s) => { s.policy = "fifo"; at(s, 5, (x) => { x.freeMul = 4; emit(x, "Launch goes viral: free traffic ×4.", "warn"); }); fix(s, 20, "Priority queue for paid; free tier gets quotas and an at-capacity message.", (x) => { x.policy = "priority"; x.qF += x.qP; x.qP = 0; }); },
  },
  {
    id: "abuse", tag: "failure", title: "One API key hammers the fleet",
    watch: "At 0:05 a paid API key starts a script: 100 requests/s, each with a 30K-token prompt. That alone needs more GPU than the whole fleet has, and every paying user queues behind it. At 0:15 per-key rate limits (requests and tokens per minute) return 429s past the key's budget.",
    lesson: "Rate-limit by tokens, not just requests, per key and per user.",
    setup: (s) => { s.limits = false; at(s, 5, (x) => { x.abuse = 100; }); fix(s, 15, "Per-key limits ON: requests/min and tokens/min.", (x) => { x.limits = true; x.qP = 0; }); },
  },
  {
    id: "disconnect", tag: "failure", title: "Connections drop mid-answer",
    watch: "From 0:05 phones switch networks and people refresh tabs: 3% of open streams drop each second. The generation is tied to the HTTP connection, so the partial answer is lost, the GPU work is wasted, and users regenerate. At 0:25 the model writes tokens to a per-message stream buffer and the client resumes from its last offset.",
    lesson: "Decouple generation from the connection; make streams resumable.",
    setup: (s) => { s.resume = false; at(s, 5, (x) => { x.blip = true; }); fix(s, 25, "Resumable streams: tokens go to a stream buffer keyed by messageId; clients reconnect with their offset.", (x) => { emit(x, `Before: ${k(x.lostTot)} answers lost, ${k(x.wasted)} GPU tokens wasted.`, "bad"); x.resume = true; x.lostTot = 0; x.wasted = 0; }); },
  },
];

export function AssistantPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "50 paid + 150 free requests/s on 100 GPUs.", "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { stream: o.stream, batching: o.batching, context: o.context, routing: o.routing, policy: o.policy, limits: o.limits, resume: o.resume });
    hello(n); ref.current = n; setActive(null); force();
  };

  const firstP = s.stream ? s.ttftP : s.ttftP + OUT / SPEED, firstF = s.stream ? s.ttftF : s.ttftF + OUT / SPEED;
  const util = s.cap ? s.served / s.cap : 0, perGpuCap = s.cap / GPUS;
  const metrics: Metric[] = [
    { label: s.stream ? "paid: first token after" : "paid: answer appears after", value: s.tick ? `${firstP >= 60 ? "60+" : firstP.toFixed(1)} s` : "—", tone: firstP > 2 ? "bad" : "ok" },
    { label: s.stream ? "free: first token after" : "free: answer appears after", value: s.tick ? `${firstF >= 60 ? "60+" : firstF.toFixed(1)} s` : "—", tone: firstF > 5 ? "bad" : "ok" },
    { label: "GPU load", value: s.tick ? `${Math.min(100, Math.round(util * 100))}%` : "—", tone: util > 0.97 ? "bad" : "ok" },
    { label: "max tokens/s per GPU", value: k(perGpuCap), tone: perGpuCap < 1200 ? "bad" : "ok" },
    { label: "input tokens per request", value: `${k(s.inTok)}${s.overWin ? " · 4% over window" : ""}`, tone: s.inTok > 10_000 ? "bad" : "ok" },
    { label: "prefix cache hit", value: `${Math.round(s.hitR * 100)}%`, tone: s.hitR < 0.5 ? "bad" : "ok" },
    { label: "GPU cost per 1K messages", value: s.tick ? `$${s.costK.toFixed(2)}` : "—", tone: s.costK > 0.3 ? "bad" : "ok" },
    { label: "rejected (429) · timed out", value: `${k(s.rejected)}/s · ${k(s.failed)}/s`, tone: s.failed > 0 ? "bad" : "ok" },
    { label: "answers lost to disconnects", value: `${k(s.lostTot)}${s.wasted ? ` · ${k(s.wasted)} tokens wasted` : ""}`, tone: s.lost > 0 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Serving">
        <Toggle on={s.stream} label="Stream tokens (SSE)" onChange={(v) => act((x) => { x.stream = v; })} />
        <Seg value={s.batching} options={[["continuous", "continuous batching"], ["static", "static batching"]]} onChange={(v) => act((x) => { x.batching = v; })} />
        <Seg value={s.routing} options={[["sticky", "route by conversation"], ["random", "any replica"]]} onChange={(v) => act((x) => { x.routing = v; })} />
        <Seg value={s.context} options={[["summary", "summary + recent turns"], ["full", "whole history"]]} onChange={(v) => act((x) => { x.context = v; })} />
      </G>
      <G title="Fairness">
        <Seg value={s.policy} options={[["priority", "paid priority + quotas"], ["fifo", "one FIFO queue"]]} onChange={(v) => act((x) => { x.policy = v; })} />
        <Toggle on={s.limits} label="Per-key token limits" onChange={(v) => act((x) => { x.limits = v; })} />
        <Toggle on={s.resume} label="Resumable streams" onChange={(v) => act((x) => { x.resume = v; })} />
      </G>
      <G title="Events">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => act((x) => { x.freeMul = x.freeMul > 1 ? 1 : 4; })}>{s.freeMul > 1 ? "End free surge" : "Free surge ×4"}</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.abuse = x.abuse ? 0 : 100; })}>{s.abuse ? "Stop script" : "Abusive script"}</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.blip = !x.blip; })}>{s.blip ? "Stable network" : "Flaky networks"}</button>
        </div>
      </G>
    </>
  );

  const c = s.chat, [q, a] = QA[c.q];
  const words = a.split(" "), nWords = Math.round(c.shown * 0.75);
  const visible = !s.stream && c.phase === "stream" ? "" : words.slice(0, c.phase === "done" ? words.length : nWords).join(" ");
  const slots = 32, busy = Math.round(Math.min(1, util) * slots), idle = s.batching === "static" ? Math.round(busy * 0.55) : 0;
  const bar = (v: number, max: number, bad: boolean) => <span className={`sim-bar ${bad ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /><em>{v >= 60 ? "60+" : v.toFixed(1)} s</em></span>;
  return (
    <Shell name="assistant" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{Math.floor(s.tick / 60)}:{String(s.tick % 60).padStart(2, "0")}</b></span>
        <span><em>paid</em><b>{LAM_PAID} req/s</b></span>
        <span><em>free</em><b>{k(LAM_FREE * s.freeMul)} req/s</b></span>
        {s.abuse > 0 && <span><em>script</em><b>{s.abuse} req/s</b></span>}
        <span><em>fleet</em><b>{GPUS} GPUs · {k(s.cap)} tok/s</b></span>
      </div>
      <div className="sim-grid cols-2">
        <div className="sim-card"><span className="small strong">Paid queue wait</span>{bar(s.waitP, 20, s.waitP > 2)}</div>
        <div className="sim-card"><span className="small strong">Free queue wait</span>{bar(s.waitF, 20, s.waitF > 5)}</div>
      </div>
      <div className="sim-label">One GPU&apos;s batch slots · green = generating{s.batching === "static" ? " · grey = finished, idle until the batch ends" : ""}</div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${slots}, 1fr)`, gap: 2 }}>
        {[...Array(slots).keys()].map((i) => <span key={i} style={{ height: 12, borderRadius: 2, background: i < busy - idle ? "var(--ok)" : i < busy ? "var(--muted)" : "var(--border)", opacity: i < busy - idle ? 0.85 : i < busy ? 0.45 : 1 }} />)}
      </div>
      <div className="sim-label">A paid user&apos;s chat</div>
      <div className="sim-card" style={{ gap: 6, minHeight: 150 }}>
        <span className="small" style={{ alignSelf: "flex-end", background: "color-mix(in srgb, var(--accent) 14%, var(--panel))", padding: "4px 8px", borderRadius: 8 }}>{q}</span>
        <span className="small" style={{ lineHeight: 1.5 }}>
          {visible}
          {c.phase === "think" && <span className="muted">thinking… {c.note ? `(${c.note})` : ""}</span>}
          {c.phase === "stream" && !s.stream && <span className="muted">waiting for the complete answer… ({Math.round((c.shown / c.total) * 100)}% generated)</span>}
          {c.phase === "stream" && s.stream && <span style={{ color: "var(--accent)" }}> ▍</span>}
        </span>
        {c.note && c.phase !== "think" && <span className="small" style={{ color: c.phase === "lost" ? "var(--bad)" : "var(--ok)" }}>— {c.note} —</span>}
      </div>
    </Shell>
  );
}
