"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

interface Prompt {
  q: string;
  track: string;
  trackId: string;
  title: string;
  href: string;
}

const PRESETS = [
  { label: "Quick (10 min)", s: 600 },
  { label: "Deep dive (25 min)", s: 1500 },
  { label: "Full round (45 min)", s: 2700 },
];

export function Practice({ prompts }: { prompts: Prompt[] }) {
  const tracks = useMemo(() => [...new Set(prompts.map((p) => p.track))], [prompts]);
  const [filter, setFilter] = useState<string>("All");
  const [current, setCurrent] = useState<Prompt | null>(null);
  const [total, setTotal] = useState(PRESETS[1].s);
  const [left, setLeft] = useState(PRESETS[1].s);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setLeft((x) => (x > 0 ? x - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (left === 0) setRunning(false);
  }, [left]);

  const draw = () => {
    const pool = filter === "All" ? prompts : prompts.filter((p) => p.track === filter);
    setCurrent(pool[Math.floor(Math.random() * pool.length)]);
    setLeft(total);
    setRunning(false);
  };

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");

  return (
    <div className="practice">
      <div className="panel">
        <div className="panel-label">Track</div>
        <div className="chips">
          {["All", ...tracks].map((t) => (
            <button key={t} className={`chip-btn ${filter === t ? "is-active" : ""}`} onClick={() => setFilter(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="panel-label" style={{ marginTop: 16 }}>
          Time box
        </div>
        <div className="chips">
          {PRESETS.map((p) => (
            <button
              key={p.s}
              className={`chip-btn ${total === p.s ? "is-active" : ""}`}
              onClick={() => {
                setTotal(p.s);
                setLeft(p.s);
                setRunning(false);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button className="btn btn-primary" style={{ marginTop: 20 }} onClick={draw}>
          🎲 Draw a question
        </button>
      </div>

      {current && (
        <div className="panel question-card">
          <span className="chip">{current.track}</span>
          <h2>{current.q}</h2>
          <p className="small muted">
            From lesson: <Link href={current.href}>{current.title}</Link>
          </p>
          <div className="timer">
            <span className={left < 60 ? "danger" : ""}>
              {mm}:{ss}
            </span>
            <button className="btn" onClick={() => setRunning((r) => !r)}>
              {running ? "Pause" : left === total ? "Start" : "Resume"}
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => {
                setLeft(total);
                setRunning(false);
              }}
            >
              Reset
            </button>
          </div>
          <div className="notice">
            <span className="notice-title">Checklist</span>
            Requirements → estimates → API &amp; data model → high-level design → deep dives → bottlenecks, failure modes,
            evolution.
          </div>
        </div>
      )}
    </div>
  );
}
