"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

interface Ev { id: number; key: string; et: number; arr: number; status?: "ok" | "late" | "dropped" }
interface Win { count: number; fired: boolean; updates: number; firedAt: number }
interface Snapshot { wins: Map<number, Win>; maxEt: number; offset: number; sinkLen: number }
interface FState {
  tick: number; log: LogLine[]; events: Ev[]; offset: number; nextId: number;
  cfg: { rate: number; maxDelay: number; lateProb: number; W: number; B: number; L: number; mode: "event" | "processing"; ckEvery: number; sink: "exactly" | "atleast"; par: number; cap: number; hot: boolean };
  wins: Map<number, Win>; maxEt: number; sink: { w: number; count: number; at: number; committed: boolean }[]; pending: { w: number; count: number; at: number }[];
  written: Set<number>; ck: Snapshot | null; subLoad: number[];
  stats: { dropped: number; updates: number; dupes: number; crashes: number; latencySum: number; latencyN: number; ckpts: number };
  script: { at: number; run: (s: FState) => void }[];
}
const emit = (s: FState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };
const hh = (k: string) => { let x = 0x811c9dc5; for (let i = 0; i < k.length; i++) { x ^= k.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x >>> 0; };

function init(): FState {
  return {
    tick: 0, log: [{ t: 0, text: "Kafka → keyBy(user) → 5-unit tumbling event-time window (count) → sink. Watermark = max event time − out-of-orderness.", kind: "ok" }],
    events: [], offset: 0, nextId: 1,
    cfg: { rate: 6, maxDelay: 0, lateProb: 0, W: 5, B: 2, L: 0, mode: "event", ckEvery: 5, sink: "exactly", par: 4, cap: 20, hot: false },
    wins: new Map(), maxEt: 0, sink: [], pending: [], written: new Set(), ck: null, subLoad: [],
    stats: { dropped: 0, updates: 0, dupes: 0, crashes: 0, latencySum: 0, latencyN: 0, ckpts: 0 }, script: [],
  };
}

const wm = (s: FState) => s.maxEt - s.cfg.B;
const truth = (s: FState, w: number) => s.events.filter((e) => Math.floor(e.et / s.cfg.W) === w).length;

function out(s: FState, w: number, count: number, update = false) {
  const rec = { w, count, at: s.tick };
  if (!update) { s.stats.latencySum += s.tick - (w + 1) * s.cfg.W; s.stats.latencyN++; }
  if (s.cfg.sink === "exactly") s.pending.push(rec);
  else {
    if (s.written.has(w) && !update) { s.stats.dupes++; emit(s, `At-least-once sink received window [${w * s.cfg.W}, ${(w + 1) * s.cfg.W}) AGAIN after replay: duplicate output`, "bad"); }
    s.written.add(w); s.sink.push({ ...rec, committed: true });
  }
}

function process(s: FState, e: Ev) {
  const W = s.cfg.W;
  const w = s.cfg.mode === "event" ? Math.floor(e.et / W) : Math.floor(s.tick / W);
  const win = s.wins.get(w) ?? { count: 0, fired: false, updates: 0, firedAt: 0 };
  if (s.cfg.mode === "event" && win.fired) {
    if (wm(s) >= (w + 1) * W + s.cfg.L) { e.status = "dropped"; s.stats.dropped++; if (s.stats.dropped <= 3 || s.stats.dropped % 20 === 0) emit(s, `Late event (t=${e.et}) for closed window [${w * W}, ${(w + 1) * W}) DROPPED to side output`, "bad"); return; }
    win.count++; win.updates++; s.stats.updates++; e.status = "late"; s.wins.set(w, win);
    out(s, w, win.count, true);
    emit(s, `Late event (t=${e.et}) within allowed lateness: window [${w * W}, ${(w + 1) * W}) re-fired with count ${win.count}`, "warn");
    return;
  }
  win.count++; e.status = "ok"; s.wins.set(w, win);
  if (s.cfg.mode === "event") s.maxEt = Math.max(s.maxEt, e.et);
}

function fire(s: FState) {
  const W = s.cfg.W;
  s.wins.forEach((win, w) => {
    const end = (w + 1) * W;
    const ready = s.cfg.mode === "event" ? wm(s) >= end : s.tick >= end;
    if (!win.fired && ready) { win.fired = true; win.firedAt = s.tick; out(s, w, win.count); }
  });
}

function checkpoint(s: FState) {
  s.ck = { wins: new Map([...s.wins].map(([k, v]) => [k, { ...v }])), maxEt: s.maxEt, offset: s.offset, sinkLen: s.sink.length };
  s.stats.ckpts++;
  if (s.cfg.sink === "exactly" && s.pending.length) { s.pending.forEach((p) => s.sink.push({ ...p, committed: true })); emit(s, `Checkpoint ${s.stats.ckpts} complete → sink transaction committed (${s.pending.length} result(s))`, "ok"); s.pending = []; }
}

export function crash(s: FState) {
  s.stats.crashes++;
  if (!s.ck) { s.wins = new Map(); s.maxEt = 0; s.offset = 0; }
  else { s.wins = new Map([...s.ck.wins].map(([k, v]) => [k, { ...v }])); s.maxEt = s.ck.maxEt; s.offset = s.ck.offset; }
  const lost = s.pending.length; s.pending = [];
  emit(s, `TaskManager CRASHED. Restored state from checkpoint ${s.stats.ckpts} and rewound Kafka to offset ${s.offset}; events since then are replayed.${s.cfg.sink === "exactly" ? ` ${lost} uncommitted sink write(s) aborted.` : " Results already written to the sink will be written again."}`, "bad");
}

function step(s: FState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  // generate events into Kafka
  for (let i = 0; i < s.cfg.rate; i++) {
    let delay = Math.floor(Math.random() * (s.cfg.maxDelay + 1));
    if (Math.random() * 100 < s.cfg.lateProb) delay += 6 + Math.floor(Math.random() * 6);
    const key = s.cfg.hot && Math.random() < 0.75 ? "user-1" : `user-${1 + Math.floor(Math.random() * 30)}`;
    s.events.push({ id: s.nextId++, key, et: Math.max(0, s.tick - delay), arr: s.tick });
  }
  // keyed processing with per-subtask capacity; a saturated subtask back-pressures the source
  s.subLoad = Array(s.cfg.par).fill(0);
  while (s.offset < s.events.length) {
    const e = s.events[s.offset];
    const sub = hh(e.key) % s.cfg.par;
    if (s.subLoad[sub] >= s.cfg.cap) break;
    s.subLoad[sub]++;
    process(s, e);
    s.offset++;
  }
  fire(s);
  if (s.tick % s.cfg.ckEvery === 0) checkpoint(s);
}

const SCN: (Scenario & { setup: (s: FState) => void })[] = [
  { id: "inorder", tag: "basics", title: "In-order events, event-time windows", watch: "Events arrive in order. Each 5-unit window fires once the watermark passes its end, and the counts match the truth column.", lesson: "Event-time windows group by when things happened, and the watermark says 'no more events older than this'.", setup: (s) => { s.cfg.maxDelay = 0; } },
  { id: "late-drop", tag: "failure", title: "Out-of-order events with a tight watermark", watch: "Events arrive up to 4 units late but the watermark allows only 0. Windows fire too early, late events are DROPPED and counts fall short of the truth.", lesson: "A watermark that's too aggressive gives fast but incomplete results.", setup: (s) => { s.cfg.maxDelay = 4; s.cfg.B = 0; } },
  { id: "late-ok", tag: "basics", title: "Bounded out-of-orderness = max delay", watch: "Same disorder, watermark delay 4: nothing is dropped and counts are exact, but every window fires ~4 units later.", lesson: "The watermark delay is a completeness-vs-latency dial.", setup: (s) => { s.cfg.maxDelay = 4; s.cfg.B = 4; } },
  { id: "lateness", tag: "gotcha", title: "Allowed lateness: fire early, then update", watch: "Watermark delay 1 for fast first results plus allowed lateness 6: late events re-fire their window with a corrected count instead of being dropped.", lesson: "Emit an early answer, then retract/update. Downstream must handle updates (upserts).", setup: (s) => { s.cfg.maxDelay = 4; s.cfg.B = 1; s.cfg.L = 6; } },
  { id: "proc-time", tag: "gotcha", title: "Processing-time windows miscount", watch: "Windows are assigned by arrival time. With network delays, events land in the wrong window: compare 'result' with 'truth'.", lesson: "Processing time is simple and fast but wrong for 'what happened when' (billing, analytics). Use event time.", setup: (s) => { s.cfg.mode = "processing"; s.cfg.maxDelay = 4; s.cfg.lateProb = 10; } },
  { id: "crash-eo", tag: "durability", title: "Crash + checkpoint, exactly-once sink", watch: "Checkpoint every 5 ticks; the job crashes at t13. State and Kafka offsets roll back to t10 and events are replayed. The transactional sink only commits on checkpoints: 0 duplicates.", lesson: "Checkpointed state + replayable source + 2-phase-commit sink = end-to-end exactly-once (results lag by the checkpoint interval).", setup: (s) => { s.script.push({ at: 13, run: crash }); s.script.push({ at: 27, run: crash }); } },
  { id: "crash-alo", tag: "durability", title: "Same crash, at-least-once sink", watch: "The sink writes results immediately. After the crash, replay re-fires windows that were already written: 'duplicate outputs' > 0.", lesson: "Without a transactional or idempotent sink you get at-least-once. Make the sink idempotent (upsert by window key).", setup: (s) => { s.cfg.sink = "atleast"; s.cfg.ckEvery = 8; s.script.push({ at: 14, run: crash }); s.script.push({ at: 30, run: crash }); } },
  { id: "hot", tag: "scale", title: "Hot key → backpressure", watch: "75% of events are user-1, so one subtask maxes out and back-pressures the whole source: 'source lag' grows even though other subtasks idle.", lesson: "keyBy skew can't be fixed by parallelism. Pre-aggregate (local combine), salt keys, or split the hot key.", setup: (s) => { s.cfg.hot = true; s.cfg.rate = 30; s.cfg.cap = 12; } },
  { id: "scale", tag: "scale", title: "Scale parallelism for uniform keys", watch: "Rate 60/tick with 2 subtasks of capacity 20: lag grows. At t10 parallelism goes to 6 and lag drains.", lesson: "With evenly distributed keys, throughput scales with parallelism (up to Kafka partitions).", setup: (s) => { s.cfg.rate = 60; s.cfg.par = 2; s.cfg.cap = 20; s.script.push({ at: 10, run: (x) => { x.cfg.par = 6; emit(x, "Rescaled job to parallelism 6 (from savepoint)", "ok"); } }); } },
];

export function FlinkPlayground() {
  const ref = useRef<FState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: FState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const firedWins = [...s.wins.entries()].filter(([, w]) => w.fired);
  const miscount = firedWins.filter(([w]) => (w + 2) * s.cfg.W + s.cfg.maxDelay + 12 < s.tick).reduce((a, [w, x]) => a + Math.abs(truth(s, w) - x.count), 0);
  const lag = s.events.length - s.offset;
  const metrics: Metric[] = [
    { label: "watermark", value: s.cfg.mode === "event" ? wm(s) : "n/a (proc time)" },
    { label: "source lag (events)", value: lag, tone: lag > 50 ? "bad" : undefined },
    { label: "late dropped", value: s.stats.dropped, tone: s.stats.dropped ? "bad" : undefined },
    { label: "late updates", value: s.stats.updates, tone: s.stats.updates ? "accent" : undefined },
    { label: "miscounted events", value: miscount, tone: miscount ? "bad" : "ok" },
    { label: "avg result latency", value: s.stats.latencyN ? `${(s.stats.latencySum / s.stats.latencyN).toFixed(1)} t` : "—" },
    { label: "duplicate outputs", value: s.stats.dupes, tone: s.stats.dupes ? "bad" : "ok" },
    { label: "checkpoints / crashes", value: `${s.stats.ckpts} / ${s.stats.crashes}` },
  ];
  const t0 = Math.max(0, s.tick - 30);
  const recent = s.events.filter((e) => e.arr > t0 - 2).slice(-160);
  const X = (t: number) => ((t - t0) / 32) * 100;
  const controls = (
    <>
      <G title="Stream">
        <label className="pg-slider">rate <input type="range" min={1} max={80} value={s.cfg.rate} onChange={(e) => act((x) => { x.cfg.rate = +e.target.value; })} /> <b>{s.cfg.rate}/t</b></label>
        <label className="pg-slider">max delay <input type="range" min={0} max={8} value={s.cfg.maxDelay} onChange={(e) => act((x) => { x.cfg.maxDelay = +e.target.value; })} /> <b>{s.cfg.maxDelay}</b></label>
        <label className="pg-slider">very late events <input type="range" min={0} max={30} value={s.cfg.lateProb} onChange={(e) => act((x) => { x.cfg.lateProb = +e.target.value; })} /> <b>{s.cfg.lateProb}%</b></label>
        <Toggle on={s.cfg.hot} label="Hot key (75% user-1)" onChange={(v) => act((x) => { x.cfg.hot = v; })} />
      </G>
      <G title="Windowing">
        <div className="pg-row"><span>time</span><Seg value={s.cfg.mode} options={[["event", "event time"], ["processing", "processing time"]]} onChange={(v) => act((x) => { x.cfg.mode = v; })} /></div>
        <label className="pg-slider">watermark delay <input type="range" min={0} max={8} value={s.cfg.B} onChange={(e) => act((x) => { x.cfg.B = +e.target.value; })} /> <b>{s.cfg.B}</b></label>
        <label className="pg-slider">allowed lateness <input type="range" min={0} max={10} value={s.cfg.L} onChange={(e) => act((x) => { x.cfg.L = +e.target.value; })} /> <b>{s.cfg.L}</b></label>
      </G>
      <G title="Fault tolerance & scale">
        <label className="pg-slider">checkpoint every <input type="range" min={2} max={15} value={s.cfg.ckEvery} onChange={(e) => act((x) => { x.cfg.ckEvery = +e.target.value; })} /> <b>{s.cfg.ckEvery}</b></label>
        <div className="pg-row"><span>sink</span><Seg value={s.cfg.sink} options={[["exactly", "exactly-once (2PC)"], ["atleast", "at-least-once"]]} onChange={(v) => act((x) => { x.cfg.sink = v; })} /></div>
        <button className="btn btn-sm" onClick={() => act(crash)}>💥 Crash TaskManager</button>
        <div className="pg-row"><span>parallelism</span><Seg value={s.cfg.par} options={[[1, "1"], [2, "2"], [4, "4"], [6, "6"], [8, "8"]]} onChange={(v) => act((x) => { x.cfg.par = v; })} /></div>
        <label className="pg-slider">subtask capacity <input type="range" min={5} max={60} value={s.cfg.cap} onChange={(e) => act((x) => { x.cfg.cap = +e.target.value; })} /> <b>{s.cfg.cap}/t</b></label>
      </G>
    </>
  );
  return (
    <Shell name="flink" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="fl-axis">
        {Array.from({ length: 8 }, (_, i) => Math.floor(t0 / s.cfg.W) + i).map((w) => {
          const win = s.wins.get(w);
          return <div key={w} className={`fl-win ${win?.fired ? (win.updates ? "is-updated" : "is-fired") : ""}`} style={{ left: `${X(w * s.cfg.W)}%`, width: `${(s.cfg.W / 32) * 100}%` }}><span>{win ? win.count : 0}{win?.updates ? `↻${win.updates}` : ""}</span></div>;
        })}
        {recent.map((e) => <span key={e.id} className={`fl-ev is-${e.status ?? "pending"}`} style={{ left: `${X(e.et + 0.5)}%`, top: `${20 + (hh(e.key) % 60)}%` }} title={`${e.key} event time ${e.et}, arrived ${e.arr}`} />)}
        {s.cfg.mode === "event" && <div className="fl-wm" style={{ left: `${X(wm(s))}%` }}><span>watermark {wm(s)}</span></div>}
        <div className="fl-now" style={{ left: `${X(s.tick)}%` }}><span>now</span></div>
      </div>
      <div className="small muted">x-axis = event time · green on time · orange late but accepted · red dropped · grey not processed yet (backpressure)</div>
      <div className="w-row">
        <div className="w-col">
          <div className="panel-label">Subtask load (keyed by user)</div>
          <div className="dy-parts">{s.subLoad.map((l, i) => <div key={i} className={`dy-part ${l >= s.cfg.cap ? "is-throttled" : ""}`}><div className="dy-bar"><div style={{ height: `${(l / s.cfg.cap) * 100}%` }} /></div><b>#{i}</b><span className="small">{l}/{s.cfg.cap}</span></div>)}</div>
        </div>
        <div className="w-col">
          <div className="panel-label">Sink (latest results) · result vs truth</div>
          <table className="cs-table"><thead><tr><th>window</th><th>result</th><th>truth</th><th>written</th></tr></thead><tbody>
            {s.sink.slice(-7).reverse().map((r, i) => { const tr = truth(s, r.w); return <tr key={i}><td>[{r.w * s.cfg.W}, {(r.w + 1) * s.cfg.W})</td><td className={r.count !== tr && (r.w + 2) * s.cfg.W + s.cfg.maxDelay + 12 < s.tick ? "cs-stale" : ""}>{r.count}</td><td>{tr}</td><td>t{r.at}</td></tr>; })}
          </tbody></table>
          {s.cfg.sink === "exactly" && <div className="small muted">{s.pending.length} result(s) in the open sink transaction, committed at the next checkpoint</div>}
        </div>
      </div>
    </Shell>
  );
}
