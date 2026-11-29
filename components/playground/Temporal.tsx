"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

interface Act { name: string; comp: string; fail: number; dur: number }
interface Run {
  id: number; step: number; attempt: number; state: "running" | "waiting" | "timer" | "compensating" | "completed" | "failed" | "stuck";
  until: number; history: string[]; done: string[]; compensated: string[]; charges: number;
}
interface TState {
  tick: number; log: LogLine[]; acts: Act[]; runs: Run[]; nextRun: number; workerUp: boolean;
  cfg: { engine: "temporal" | "cron"; maxAttempts: number; backoff: number; saga: boolean; timer: number; nondeterministic: boolean; startRate: number };
  stats: { completed: number; failed: number; retries: number; compensations: number; doubleCharges: number; lostRuns: number; replays: number; nondet: number };
  script: { at: number; run: (s: TState) => void }[];
}
const emit = (s: TState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 220) s.log.shift(); };
const ACTS: Act[] = [
  { name: "reserveInventory", comp: "releaseInventory", fail: 0, dur: 1 },
  { name: "chargeCard", comp: "refundCard", fail: 0, dur: 2 },
  { name: "createShipment", comp: "cancelShipment", fail: 0, dur: 1 },
  { name: "sendEmail", comp: "", fail: 0, dur: 1 },
];

function init(): TState {
  return {
    tick: 0, log: [{ t: 0, text: "Order workflow: reserve → charge → ship → email, with a durable timer before shipping.", kind: "ok" }],
    acts: ACTS.map((a) => ({ ...a })), runs: [], nextRun: 1, workerUp: true,
    cfg: { engine: "temporal", maxAttempts: 5, backoff: 1, saga: true, timer: 0, nondeterministic: false, startRate: 0 },
    stats: { completed: 0, failed: 0, retries: 0, compensations: 0, doubleCharges: 0, lostRuns: 0, replays: 0, nondet: 0 }, script: [],
  };
}

export function start(s: TState) {
  const r: Run = { id: s.nextRun++, step: 0, attempt: 1, state: "running", until: s.tick + s.acts[0].dur, history: ["WorkflowExecutionStarted"], done: [], compensated: [], charges: 0 };
  s.runs.push(r);
  emit(s, `Workflow order-${r.id} started`, "info");
}

function finishStep(s: TState, r: Run) {
  const a = s.acts[r.step];
  if (a.name === "chargeCard") { r.charges++; if (r.charges > 1) { s.stats.doubleCharges++; emit(s, `order-${r.id}: card CHARGED AGAIN (${r.charges}×): the cron job re-ran a step it couldn't tell had completed`, "bad"); } }
  r.done.push(a.name); r.history.push(`ActivityTaskCompleted(${a.name})`);
  r.step++; r.attempt = 1;
  if (r.step >= s.acts.length) { r.state = "completed"; r.history.push("WorkflowExecutionCompleted"); s.stats.completed++; emit(s, `order-${r.id} COMPLETED`, "ok"); return; }
  if (s.acts[r.step].name === "createShipment" && s.cfg.timer) { r.state = "timer"; r.until = s.tick + s.cfg.timer; r.history.push(`TimerStarted(${s.cfg.timer})`); return; }
  r.state = "running"; r.until = s.tick + s.acts[r.step].dur;
}

function failStep(s: TState, r: Run) {
  const a = s.acts[r.step];
  r.history.push(`ActivityTaskFailed(${a.name}, attempt ${r.attempt})`);
  if (r.attempt < s.cfg.maxAttempts) {
    const wait = s.cfg.backoff * Math.pow(2, r.attempt - 1);
    r.attempt++; s.stats.retries++; r.state = "waiting"; r.until = s.tick + wait;
    emit(s, `order-${r.id}: ${a.name} failed; retry ${r.attempt}/${s.cfg.maxAttempts} in ${wait} tick(s) (exponential backoff)`, "warn");
    return;
  }
  emit(s, `order-${r.id}: ${a.name} failed ${s.cfg.maxAttempts}× → giving up${s.cfg.saga && r.done.some((d) => s.acts.find((x) => x.name === d)?.comp) ? "; running compensations" : ""}`, "bad");
  if (s.cfg.saga) { r.state = "compensating"; r.until = s.tick + 1; } else { r.state = "failed"; s.stats.failed++; emit(s, `order-${r.id} FAILED with side effects left behind: ${r.done.join(", ") || "none"}`, "bad"); }
}

function step(s: TState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  for (let i = 0; i < s.cfg.startRate; i++) start(s);
  if (!s.workerUp) return;
  s.runs.forEach((r) => {
    if (r.state === "completed" || r.state === "failed" || r.state === "stuck") return;
    if (r.until > s.tick) return;
    if (r.state === "timer") { r.history.push("TimerFired"); r.state = "running"; r.until = s.tick + s.acts[r.step].dur; emit(s, `order-${r.id}: durable timer fired`, "info"); return; }
    if (r.state === "compensating") {
      const toUndo = [...r.done].reverse().find((d) => !r.compensated.includes(d) && s.acts.find((x) => x.name === d)?.comp);
      if (!toUndo) { r.state = "failed"; s.stats.failed++; emit(s, `order-${r.id} rolled back cleanly (saga compensations done)`, "ok"); return; }
      const comp = s.acts.find((x) => x.name === toUndo)!.comp;
      r.compensated.push(toUndo); r.history.push(`ActivityTaskCompleted(${comp})`); s.stats.compensations++;
      emit(s, `order-${r.id}: compensation ${comp}`, "warn"); r.until = s.tick + 1; return;
    }
    if (r.state === "waiting") { r.state = "running"; r.until = s.tick + s.acts[r.step].dur; return; }
    const a = s.acts[r.step];
    if (Math.random() * 100 < a.fail) failStep(s, r); else finishStep(s, r);
  });
}

export function crashWorker(s: TState, downFor = 4) {
  s.workerUp = false;
  emit(s, `Worker process CRASHED with ${s.runs.filter((r) => r.state !== "completed" && r.state !== "failed").length} workflow(s) in flight`, "bad");
  if (s.cfg.engine === "cron") {
    // Hand-rolled: in-memory progress is lost. The cron job restarts each order from its last saved status,
    // which was written before the side effect → steps re-run (double charge) or the order is forgotten.
    s.runs.forEach((r) => {
      if (r.state === "completed" || r.state === "failed") return;
      if (Math.random() < 0.3) { r.state = "stuck"; s.stats.lostRuns++; emit(s, `order-${r.id}: status row never updated → silently stuck forever`, "bad"); return; }
      if (r.step > 0) { r.step = Math.max(0, r.step - 1); r.done.pop(); }
    });
  }
  s.script.push({ at: s.tick + downFor, run: (x) => recover(x) });
}

function recover(s: TState) {
  s.workerUp = true;
  if (s.cfg.engine === "temporal") {
    s.runs.forEach((r) => {
      if (r.state === "completed" || r.state === "failed") return;
      s.stats.replays++;
      if (s.cfg.nondeterministic) { r.state = "stuck"; s.stats.nondet++; emit(s, `order-${r.id}: replay of event history doesn't match the new code → NonDeterministicWorkflowError (workflow blocked until fixed)`, "bad"); return; }
      r.until = s.tick + 1;
    });
    emit(s, `New worker started; ${s.cfg.nondeterministic ? "replay FAILED for in-flight workflows" : "replayed event histories and resumed every workflow exactly where it stopped"}`, s.cfg.nondeterministic ? "bad" : "ok");
  } else emit(s, "Cron restarted; it re-scans order statuses", "warn");
}

const SCN: (Scenario & { setup: (s: TState) => void })[] = [
  { id: "happy", tag: "basics", title: "Happy path & event history", watch: "Three orders run reserve → charge → ship → email. Click a run to see the event history Temporal persists for every step.", lesson: "Workflow code is ordinary code; Temporal records each step so it can resume after anything.", setup: (s) => { start(s); start(s); start(s); } },
  { id: "retries", tag: "failure", title: "Flaky payment API with retries", watch: "chargeCard fails 60% of the time. Each failure is retried with exponential backoff and most orders still complete.", lesson: "Retry policies live in configuration, not hand-written loops. Activities must be idempotent (idempotency key on the charge).", setup: (s) => { s.acts[1].fail = 60; for (let i = 0; i < 5; i++) start(s); } },
  { id: "saga", tag: "failure", title: "Permanent failure → saga compensation", watch: "createShipment always fails. After max attempts the workflow runs compensations in reverse: refundCard, releaseInventory.", lesson: "Long-running transactions across services = saga. Temporal makes compensations reliable.", setup: (s) => { s.acts[2].fail = 100; s.cfg.maxAttempts = 3; start(s); start(s); } },
  { id: "no-saga", tag: "gotcha", title: "Same failure without compensation", watch: "Compensation is off: failed orders leave a reserved item and a charged card behind.", lesson: "Every step with a side effect needs an undo, or a human runbook.", setup: (s) => { s.acts[2].fail = 100; s.cfg.maxAttempts = 3; s.cfg.saga = false; start(s); start(s); } },
  { id: "crash", tag: "durability", title: "Worker crash mid-flight", watch: "Orders are running when the worker dies at t3. A new worker replays history and every order resumes at the exact step: no double charges, none lost.", lesson: "Durable execution: state is the event history, not process memory.", setup: (s) => { for (let i = 0; i < 6; i++) start(s); s.script.push({ at: 3, run: (x) => crashWorker(x) }); } },
  { id: "cron", tag: "gotcha", title: "Same crash with a hand-rolled cron + DB status", watch: "The DIY version saves status before side effects. After the crash some orders re-run chargeCard (double charge) and some are silently stuck.", lesson: "This is why teams adopt workflow engines instead of status columns + cron + queues.", setup: (s) => { s.cfg.engine = "cron"; for (let i = 0; i < 8; i++) start(s); s.script.push({ at: 4, run: (x) => crashWorker(x) }); } },
  { id: "timer", tag: "basics", title: "Durable timers survive restarts", watch: "Each order waits 10 ticks before shipping (think 'ship after 30 days'). The worker crashes during the wait, yet the timers still fire.", lesson: "workflow.sleep(30 days) is just a persisted timer; no cron, no polling table.", setup: (s) => { s.cfg.timer = 10; for (let i = 0; i < 3; i++) start(s); s.script.push({ at: 6, run: (x) => crashWorker(x, 3) }); } },
  { id: "nondet", tag: "gotcha", title: "Deploying non-deterministic workflow code", watch: "A deploy changes the order of steps while workflows are in flight. On replay, history doesn't match the code: in-flight workflows get stuck with a non-determinism error.", lesson: "Workflow code must be deterministic. Use versioning (patched / getVersion) for changes; no random/time/IO inside workflows.", setup: (s) => { s.cfg.nondeterministic = true; for (let i = 0; i < 4; i++) start(s); s.script.push({ at: 3, run: (x) => { emit(x, "Deploy: workflow code changed without versioning", "warn"); crashWorker(x, 2); } }); } },
  { id: "load", tag: "scale", title: "Thousands of workflows", watch: "4 new orders per tick with a flaky email provider. Retries are absorbed while throughput stays steady.", lesson: "Workflows are cheap (state lives in the history). Scale workers horizontally on task-queue backlog.", setup: (s) => { s.cfg.startRate = 4; s.acts[3].fail = 30; } },
];

export function TemporalPlayground() {
  const ref = useRef<TState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const s = ref.current;
  const act = (fn: (s: TState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); setSel(1); force(); };
  const inflight = s.runs.filter((r) => !["completed", "failed", "stuck"].includes(r.state)).length;
  const metrics: Metric[] = [
    { label: "engine", value: s.cfg.engine === "temporal" ? "Temporal" : "cron + DB status" },
    { label: "worker", value: s.workerUp ? "up" : "DOWN", tone: s.workerUp ? "ok" : "bad" },
    { label: "in flight", value: inflight },
    { label: "completed", value: s.stats.completed, tone: "ok" },
    { label: "failed (compensated)", value: s.stats.failed },
    { label: "retries", value: s.stats.retries },
    { label: "compensations", value: s.stats.compensations },
    { label: "double charges", value: s.stats.doubleCharges, tone: s.stats.doubleCharges ? "bad" : "ok" },
    { label: "stuck / lost", value: s.stats.lostRuns + s.stats.nondet, tone: s.stats.lostRuns + s.stats.nondet ? "bad" : "ok" },
  ];
  const selRun = s.runs.find((r) => r.id === sel);
  const controls = (
    <>
      <G title="Workflows">
        <div className="chips">
          <button className="btn btn-sm btn-primary" onClick={() => act(start)}>+ start order</button>
          <button className="btn btn-sm" onClick={() => act((x) => { for (let i = 0; i < 20; i++) start(x); })}>+20</button>
        </div>
        <label className="pg-slider">auto start <input type="range" min={0} max={10} value={s.cfg.startRate} onChange={(e) => act((x) => { x.cfg.startRate = +e.target.value; })} /> <b>{s.cfg.startRate}/t</b></label>
        <div className="pg-row"><span>engine</span><Seg value={s.cfg.engine} options={[["temporal", "Temporal"], ["cron", "cron + status"]]} onChange={(v) => act((x) => { x.cfg.engine = v; })} /></div>
      </G>
      <G title="Activity failure rates">
        {s.acts.map((a) => <label key={a.name} className="pg-slider">{a.name} <input type="range" min={0} max={100} step={5} value={a.fail} onChange={(e) => act(() => { a.fail = +e.target.value; })} /> <b>{a.fail}%</b></label>)}
      </G>
      <G title="Policies">
        <label className="pg-slider">max attempts <input type="range" min={1} max={10} value={s.cfg.maxAttempts} onChange={(e) => act((x) => { x.cfg.maxAttempts = +e.target.value; })} /> <b>{s.cfg.maxAttempts}</b></label>
        <label className="pg-slider">initial backoff <input type="range" min={1} max={5} value={s.cfg.backoff} onChange={(e) => act((x) => { x.cfg.backoff = +e.target.value; })} /> <b>{s.cfg.backoff}</b></label>
        <label className="pg-slider">timer before ship <input type="range" min={0} max={20} value={s.cfg.timer} onChange={(e) => act((x) => { x.cfg.timer = +e.target.value; })} /> <b>{s.cfg.timer}</b></label>
        <Toggle on={s.cfg.saga} label="Saga compensations" onChange={(v) => act((x) => { x.cfg.saga = v; })} />
        <Toggle on={s.cfg.nondeterministic} label="Deploy non-deterministic code" onChange={(v) => act((x) => { x.cfg.nondeterministic = v; })} />
        <button className="btn btn-sm" disabled={!s.workerUp} onClick={() => act((x) => crashWorker(x))}>💥 Crash worker</button>
      </G>
    </>
  );
  return (
    <Shell name="temporal" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="tp-runs">
        {s.runs.slice(-24).map((r) => (
          <button key={r.id} className={`tp-run is-${r.state} ${sel === r.id ? "is-sel" : ""}`} onClick={() => setSel(r.id)}>
            <b>order-{r.id}</b>
            <div className="tp-steps">
              {s.acts.map((a, i) => <span key={a.name} className={`tp-step ${r.compensated.includes(a.name) ? "is-comp" : r.done.includes(a.name) ? "is-done" : i === r.step && !["completed", "failed"].includes(r.state) ? "is-cur" : ""}`} title={a.name}>{a.name.replace(/[A-Z].*/, "")}</span>)}
            </div>
            <span className="small">{r.state}{r.state === "waiting" ? ` (attempt ${r.attempt})` : ""}{r.charges > 1 ? ` · charged ${r.charges}×` : ""}</span>
          </button>
        ))}
        {!s.runs.length && <div className="muted">Start an order or load a scenario.</div>}
      </div>
      {selRun && (
        <div className="rd-lock">
          <div className="rd-db-head"><b>Event history: order-{selRun.id}</b><span className="small muted">{selRun.history.length} events persisted</span></div>
          <ol className="tp-history">{selRun.history.map((h, i) => <li key={i}><code>{h}</code></li>)}</ol>
        </div>
      )}
    </Shell>
  );
}
