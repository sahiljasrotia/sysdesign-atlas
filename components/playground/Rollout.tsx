"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Pilot → production. 1 tick = 1 working day. 400 support agents handle 18,000 chats a day. The assistant drafts
   answers with some true quality q on REAL chats. What the team sees is the score on its test set, which only equals q
   if the set is made of real cases. Trust follows quality slowly upwards and quickly downwards; use = trust × how easy
   the tool is to reach. Agents who meet the tool while it is below the bar may give up on it, and come back only slowly.
   A right draft saves 2.2 min, a wrong one costs 4 min. Numbers are illustrative. */

const AGENTS = 400, CHATS = 18_000, GAIN = 2.2, LOSS = 4, BAR = 0.85, FLOOR = 0.8;
const STAGES: [string, number][] = [["pilot (20)", 0.05], ["10%", 0.1], ["50%", 0.5], ["100%", 1]];
const DAYS_PER_STAGE = 5;
const QUIT = 1.2, RETURN = 0.01;   // share giving up per day for each point below the bar; share coming back per day

interface St {
  tick: number; log: LogLine[];
  set: "real" | "demo"; gate: boolean; place: "inside" | "tab"; loop: boolean; owner: boolean; plan: "staged" | "bigbang";
  q: number; trust: number; stage: number; since: number; drift: number; newModel: "none" | "waiting" | "live"; off: boolean;
  gone: number; seen: number;   // share of all agents who gave up / who have ever had access
  now: { use: number; hours: number; wrong: number; score: number };
  stats: { hours: number; wrong: number };
  hist: { q: number; score: number; use: number }[];
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const pct = (x: number) => `${Math.round(x * 100)}%`;

function init(): St {
  return {
    tick: 0, log: [], set: "real", gate: true, place: "inside", loop: true, owner: true, plan: "staged",
    q: 0.71, trust: 0.4, stage: 0, since: 0, drift: 0, newModel: "none", off: false, gone: 0, seen: 0,
    now: { use: 0, hours: 0, wrong: 0, score: 0 }, stats: { hours: 0, wrong: 0 }, hist: [], script: [],
  };
}

const score = (s: St) => (s.set === "demo" ? 0.95 : s.q);   // easy questions always look good

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // ── quality ──
  if (s.loop) s.q += (0.93 - s.q) * 0.09;                   // read bad answers, fix, re-test
  if (s.drift > 0) {
    if (s.owner) { emit(s, "The content owner updates the changed policies the same day. Quality is not affected.", "ok"); s.drift = 0; }
    else { s.q -= s.drift; emit(s, `Policies changed and nobody updated the assistant. Real quality falls to ${pct(s.q)}.`, "bad"); s.drift = 0; }
  }
  if (s.newModel === "waiting") {
    if (s.gate && s.set === "real") { emit(s, "New model tested on the real cases first: it scores 14 points lower. Not released; the prompt gets adjusted.", "ok"); s.newModel = "none"; }
    else { s.q = Math.max(0.4, s.q - 0.14); s.newModel = "live"; emit(s, `New model released without a real test. Real quality falls to ${pct(s.q)}${s.set === "demo" ? "; the demo set still says 95%" : ""}.`, "bad"); }
  }
  s.now.score = score(s);

  // ── stages and gates ──
  s.since++;
  if (!s.off) {
    if (s.plan === "bigbang" && s.stage < 3) { s.stage = 3; s.since = 0; emit(s, "Launched to all 400 agents on day one.", "warn"); }
    else if (s.stage < 3 && s.since >= DAYS_PER_STAGE) {
      if (!s.gate || s.now.score >= BAR) { s.stage++; s.since = 0; emit(s, `Moved up to ${STAGES[s.stage][0]}. Test score ${pct(s.now.score)}.`, s.gate ? "ok" : "info"); }
      else if (s.since % 3 === 0) emit(s, `Gate: ${pct(s.now.score)} is below the agreed ${pct(BAR)}. Stay at ${STAGES[s.stage][0]} and fix.`, "warn");
    }
    if (s.gate && s.stage > 0 && s.now.score < FLOOR && s.plan === "staged") { s.stage--; s.since = 0; emit(s, `Score below ${pct(FLOOR)}: step back to ${STAGES[s.stage][0]}.`, "warn"); }
  }

  // ── people ──
  const goal = Math.min(1, Math.max(0.05, (s.q - 0.55) / 0.3));
  s.trust += (goal - s.trust) * (goal > s.trust ? 0.12 : 0.35);
  const share = s.off ? 0 : STAGES[s.stage][1];
  s.now.use = s.trust * (s.place === "inside" ? 0.85 : 0.25);
  s.seen = Math.max(s.seen, share);
  const quitters = s.seen ? s.gone * (share / s.seen) : 0;                 // those who gave up, among agents with access today
  if (share > 0) s.gone += s.q < BAR ? (share - quitters) * Math.min(0.5, (BAR - s.q) * QUIT) : -s.gone * RETURN;
  const active = Math.max(0, share - quitters);
  const used = CHATS * active * s.now.use;
  s.now.wrong = used * (1 - s.q);
  s.now.hours = (used * (s.q * GAIN - (1 - s.q) * LOSS)) / 60;
  s.stats.hours += s.now.hours; s.stats.wrong += s.now.wrong;
  if (s.q < BAR && s.now.wrong > 500 && s.tick % 4 === 0) emit(s, `${Math.round(s.now.wrong).toLocaleString()} wrong drafts were used today. ${Math.round(s.gone * AGENTS)} agents have given up on the tool.`, "bad");
  s.hist.push({ q: s.q, score: s.now.score, use: s.now.use }); if (s.hist.length > 60) s.hist.shift();
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A careful rollout",
    watch: "The assistant starts at 71% on real chats. The gate keeps it with 20 pilot users until the score reaches 85%, while bad answers are read and fixed every day. Then it grows: 10%, 50%, and 100% on day 21. Agents trust it, only about 10 gave up on it early, and by day 30 it saves more than 400 hours a day.",
    lesson: "Get good while small, then grow. The slow weeks at the start pay for everything after them.",
    setup: () => {},
  },
  {
    id: "demo", tag: "gotcha", title: "The demo questions lie",
    watch: "The test set was written by the project team and always says 95%. The gate opens every 5 days, but the real quality is 71% and nobody reads the bad answers. Agents who get bad drafts give up: more than 350 of 400 by t24, and almost no time is saved. At t25 the test set is replaced with real chats. The gate now sees the truth and steps back, and fixing begins. Quality recovers in two weeks. The people come back much more slowly.",
    lesson: "A test set of easy questions measures your optimism. Take the cases from real chats.",
    setup: (s) => { s.set = "demo"; s.loop = false; fix(s, 25, (x) => { x.set = "real"; x.loop = true; emit(x, "New test set: 200 real chats, bad ones included. Bad answers are now read daily.", "ok"); }); },
  },
  {
    id: "bang", tag: "failure", title: "Launch to everyone on day one",
    watch: "Same assistant, same daily fixing, but all 400 agents get it on day one at 71%. It saves more hours at first, simply because more people have it. But about 200 agents give up in the first ten days, and they return only slowly. Compare 'hours saved (total)': the careful rollout starts far behind, overtakes at about day 30 and stays ahead.",
    lesson: "The size of the first launch decides how many people meet your worst version.",
    setup: (s) => { s.plan = "bigbang"; s.gate = false; },
  },
  {
    id: "tab", tag: "gotcha", title: "It lives in another tab",
    watch: "Quality is fine and the rollout is careful, but the assistant is a separate website. Agents in the middle of a chat don't switch, so use stays below 25% and most of the value never arrives. At t30 it moves into the agent desktop. Nothing about the AI changes.",
    lesson: "Where the tool lives can matter more than how clever it is.",
    setup: (s) => { s.place = "tab"; fix(s, 30, (x) => { x.place = "inside"; emit(x, "The assistant now appears inside the agent desktop.", "ok"); }); },
  },
  {
    id: "drift", tag: "failure", title: "The policies change",
    watch: "Everything is live and good. The FDE has left, nobody owns the content and nobody reads bad answers any more. At t8 and t16 the bank changes its policies. The code is the same, but the answers are now wrong. After the first change the score is 82%: worse, but still above the 80% line, so nothing happens. After the second it's 74%, and the gate steps back to the pilot. At t24 a content owner is named and daily fixing starts again, and at t38 another policy change does no harm.",
    lesson: "An assistant without a content owner has an expiry date.",
    setup: (s) => { s.stage = 3; s.q = 0.92; s.trust = 0.95; s.owner = false; s.loop = false; at(s, 8, (x) => { x.drift = 0.1; }); at(s, 16, (x) => { x.drift = 0.08; }); at(s, 38, (x) => { x.drift = 0.1; }); fix(s, 24, (x) => { x.owner = true; x.loop = true; emit(x, "Named content owner in the policy team; bad answers are read daily again.", "ok"); }); },
  },
  {
    id: "model", tag: "failure", title: "A 'better' model arrives",
    watch: "At t6 the provider releases a new model with better public scores. The team switches the same day, without testing on its own cases. It ignores part of the prompt, and real quality falls by 14 points for all 400 agents. The quality is repaired in about two weeks, but more than 90 agents have given up by then, and most of them are still gone on day 40. Turn the Quality gate on and press Reset: the new model is tested first and never reaches a user.",
    lesson: "Better in general isn't better for you. Fix the model version and test before you switch.",
    setup: (s) => { s.stage = 3; s.q = 0.92; s.trust = 0.95; s.gate = false; at(s, 6, (x) => { x.newModel = "waiting"; }); },
  },
];

export function RolloutPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => { n.now.score = score(n); emit(n, `${STAGES[n.stage][0]}: ${pct(n.q)} of real chats get a right draft. Test score: ${pct(score(n))}.`, "ok"); };
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current; const n = init();
    const sc = SCN.find((x) => x.id === active); if (sc) sc.setup(n);
    n.script = n.script.filter((x) => !x.fix);
    Object.assign(n, { set: o.set, gate: o.gate, place: o.place, loop: o.loop, owner: o.owner, plan: o.plan });
    hello(n); ref.current = n; force();
  };

  const share = s.off ? 0 : STAGES[s.stage][1];
  const gap = s.now.score - s.q;
  const metrics: Metric[] = [
    { label: "real quality", value: pct(s.q), tone: s.q < BAR ? "bad" : "ok" },
    { label: "test score", value: pct(s.now.score), tone: gap > 0.05 ? "bad" : "ok" },
    { label: "agents with access", value: Math.round(AGENTS * share) },
    { label: "used, by agents who stayed", value: pct(s.now.use), tone: s.now.use < 0.3 ? "bad" : "ok" },
    { label: "hours saved today", value: Math.round(s.now.hours).toLocaleString(), tone: s.now.hours < 0 ? "bad" : "ok" },
    { label: "wrong drafts used today", value: Math.round(s.now.wrong).toLocaleString(), tone: s.q < BAR && s.now.wrong > 500 ? "bad" : undefined },
    { label: "agents who gave up", value: Math.round(s.gone * AGENTS), tone: s.gone > 0.1 ? "bad" : "ok" },
    { label: "hours saved (total)", value: Math.round(s.stats.hours).toLocaleString(), tone: s.stats.hours < 0 ? "bad" : "ok" },
    { label: "wrong drafts used (total)", value: Math.round(s.stats.wrong).toLocaleString() },
  ];

  const controls = (
    <>
      <G title="Measuring">
        <Seg value={s.set} options={[["real", "test set: real chats"], ["demo", "test set: demo questions"]]} onChange={(v) => act((x) => { x.set = v; })} />
        <Toggle on={s.gate} label="Quality gate (85%, step back below 80%)" onChange={(v) => act((x) => { x.gate = v; })} />
        <Toggle on={s.loop} label="Read and fix bad answers daily" onChange={(v) => act((x) => { x.loop = v; })} />
      </G>
      <G title="Rolling out">
        <Seg value={s.plan} options={[["staged", "in stages"], ["bigbang", "everyone on day one"]]} onChange={(v) => act((x) => { x.plan = v; })} />
        <Seg value={s.place} options={[["inside", "inside the agent desktop"], ["tab", "separate tab"]]} onChange={(v) => act((x) => { x.place = v; })} />
        <Toggle on={s.owner} label="Someone owns the content" onChange={(v) => act((x) => { x.owner = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.drift = 0.1; emit(x, "The bank changes several policies.", "warn"); })}>Policies change</button>
          <button className="btn" onClick={() => act((x) => { x.newModel = "waiting"; emit(x, "The provider releases a new model.", "warn"); })}>New model</button>
          <button className="btn" onClick={() => act((x) => { x.off = !x.off; emit(x, x.off ? "Off switch used: nobody sees drafts." : "Switched on again.", x.off ? "warn" : "ok"); })}>{s.off ? "Switch on" : "Off switch"}</button>
        </div>
      </G>
    </>
  );

  const W = 400, H = 100;
  const line = (k: "q" | "score" | "use") => s.hist.map((h, i) => `${(i / 59) * W},${H - h[k] * H}`).join(" ");
  return (
    <Shell name="rollout" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        {STAGES.map(([l, f], i) => (
          <span key={l} style={{ opacity: s.off || i > s.stage ? 0.45 : 1 }}><em>{i === s.stage && !s.off ? "now" : i < s.stage ? "done" : "later"}</em><b>{i === s.stage && !s.off ? "● " : ""}{l}</b><em>{Math.round(AGENTS * f)} agents</em></span>
        ))}
      </div>
      <div className="sim-label">Last 60 days: real quality <span style={{ color: "var(--ok, #16a34a)" }}>━</span> test score <span style={{ color: "var(--accent, #4f46e5)" }}>━</span> drafts used (agents who stayed) <span style={{ color: "var(--warn, #d97706)" }}>━</span> 85% bar <span style={{ color: "var(--muted, #888)" }}>┅</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 130, background: "var(--panel, transparent)", borderRadius: 8 }} preserveAspectRatio="none" role="img" aria-label="Real quality, test score and use over time">
        <line x1="0" x2={W} y1={H - BAR * H} y2={H - BAR * H} stroke="var(--muted, #888)" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <polyline points={line("score")} fill="none" stroke="var(--accent, #4f46e5)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <polyline points={line("q")} fill="none" stroke="var(--ok, #16a34a)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <polyline points={line("use")} fill="none" stroke="var(--warn, #d97706)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="small muted">In real life you can only see the test score and the use. &apos;Real quality&apos; is visible here so that you can compare.</p>
    </Shell>
  );
}

export const __rollout = { init, step, SCN };
