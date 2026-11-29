"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { useProgress } from "../Progress";

export interface Scenario {
  id: string;
  title: string;
  /** What to look at once the scenario is loaded */
  watch: string;
  /** The lesson the scenario proves */
  lesson: string;
  tag?: "basics" | "scale" | "failure" | "durability" | "gotcha";
}

export interface Metric {
  label: string;
  value: ReactNode;
  tone?: "ok" | "bad" | "accent";
}

export interface LogLine {
  t: number;
  text: string;
  kind?: "info" | "ok" | "warn" | "bad";
}

/** Fixed-rate simulation clock. `cb` is called once per tick while running. */
export function useTicker(running: boolean, speed: number, cb: () => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => ref.current(), Math.max(40, 450 / speed));
    return () => clearInterval(id);
  }, [running, speed]);
}

export function Shell({
  noClock,
  name,
  scenarios,
  active,
  onLoad,
  running,
  setRunning,
  speed,
  setSpeed,
  onStep,
  onReset,
  tick,
  metrics,
  log,
  controls,
  children,
}: {
  /** Interactive (non-simulated) playgrounds hide the run/step clock */
  noClock?: boolean;
  name: string;
  scenarios: Scenario[];
  active: string | null;
  onLoad: (id: string) => void;
  running: boolean;
  setRunning: (r: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;
  onStep: () => void;
  onReset: () => void;
  tick: number;
  metrics: Metric[];
  log: LogLine[];
  controls: ReactNode;
  children: ReactNode;
}) {
  const { isDone, toggle } = useProgress();
  const [filter, setFilter] = useState<string>("all");
  const cur = scenarios.find((s) => s.id === active);
  const tags = ["all", ...Array.from(new Set(scenarios.map((s) => s.tag ?? "basics")))];
  const tried = scenarios.filter((s) => isDone(`pg:${name}:${s.id}`)).length;

  const load = (id: string) => {
    onLoad(id);
    if (!isDone(`pg:${name}:${id}`)) toggle(`pg:${name}:${id}`);
  };

  return (
    <div className="pg">
      <div className="pg-top">
        <div className="pg-transport" style={noClock ? { display: "none" } : undefined}>
          <button className={`btn ${running ? "" : "btn-primary"}`} onClick={() => setRunning(!running)}>
            {running ? "❚❚ Pause" : "▶ Run"}
          </button>
          <button className="btn" onClick={onStep} disabled={running} title="Advance one tick">
            Step
          </button>
          <button className="btn btn-ghost" onClick={onReset}>
            ↺ Reset
          </button>
          <label className="pg-speed small">
            speed
            <input type="range" min={0.5} max={6} step={0.5} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
            <b>{speed}×</b>
          </label>
          <span className="small muted">tick {tick}</span>
        </div>
        <div className="pg-metrics">
          {metrics.map((m) => (
            <div key={m.label} className={`pg-metric ${m.tone ? `w-${m.tone}` : ""}`}>
              <b>{m.value}</b>
              <span>{m.label}</span>
            </div>
          ))}
        </div>
      </div>

      {cur && (
        <div className="pg-scenario-now">
          <div>
            <span className="chip">Scenario</span> <b>{cur.title}</b>
          </div>
          <div className="small">
            <b>Watch:</b> {cur.watch}
          </div>
          <div className="small muted">
            <b>Lesson:</b> {cur.lesson}
          </div>
        </div>
      )}

      <div className="pg-body">
        <div className="pg-stage">{children}</div>
        <aside className="pg-side">
          <div className="pg-panel">
            <div className="panel-label">
              Scenarios · {tried}/{scenarios.length} tried
            </div>
            <div className="chips" style={{ marginBottom: 8 }}>
              {tags.map((t) => (
                <button key={t} className={`chip-btn small ${filter === t ? "is-active" : ""}`} onClick={() => setFilter(t)}>
                  {t}
                </button>
              ))}
            </div>
            <ul className="pg-scenarios">
              {scenarios
                .filter((s) => filter === "all" || (s.tag ?? "basics") === filter)
                .map((s) => (
                  <li key={s.id} className={s.id === active ? "is-active" : ""}>
                    <button onClick={() => load(s.id)}>
                      <span className="pg-check">{isDone(`pg:${name}:${s.id}`) ? "✓" : "○"}</span>
                      <span>{s.title}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </div>
          <div className="pg-panel">
            <div className="panel-label">Controls</div>
            {controls}
          </div>
        </aside>
      </div>

      <div className="pg-log">
        <div className="panel-label">Event log</div>
        <ol>
          {log.slice(-60).reverse().map((l, i) => (
            <li key={`${l.t}-${i}`} className={`pg-log-${l.kind ?? "info"}`}>
              <span className="pg-log-t">t{l.t}</span> {l.text}
            </li>
          ))}
          {!log.length && <li className="muted">Nothing yet. Press ▶ Run or load a scenario.</li>}
        </ol>
      </div>
    </div>
  );
}

/** Small labelled control group. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pg-group">
      <div className="pg-group-title">{title}</div>
      <div className="pg-group-body">{children}</div>
    </div>
  );
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="pg-seg">
      {options.map(([v, l]) => (
        <button key={String(v)} className={value === v ? "is-active" : ""} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="pg-toggle">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
