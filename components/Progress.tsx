"use client";

import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from "react";

const KEY = "sda-progress-v1";

interface Ctx {
  done: Set<string>;
  ready: boolean;
  toggle: (id: string) => void;
  isDone: (id: string) => boolean;
  reset: () => void;
}

const ProgressContext = createContext<Ctx | null>(null);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setDone(new Set(JSON.parse(raw)));
    } catch {}
    setReady(true);
  }, []);

  const persist = (s: Set<string>) => {
    try {
      localStorage.setItem(KEY, JSON.stringify([...s]));
    } catch {}
  };

  const toggle = useCallback((id: string) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      persist(next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setDone(new Set());
    persist(new Set());
  }, []);

  return (
    <ProgressContext.Provider value={{ done, ready, toggle, isDone: (id) => done.has(id), reset }}>
      {children}
    </ProgressContext.Provider>
  );
}

export function useProgress() {
  const ctx = useContext(ProgressContext);
  if (!ctx) throw new Error("useProgress must be used inside ProgressProvider");
  return ctx;
}

export function DoneToggle({ id, label = "Mark as done" }: { id: string; label?: string }) {
  const { isDone, toggle } = useProgress();
  const d = isDone(id);
  return (
    <button className={`btn ${d ? "btn-done" : ""}`} onClick={() => toggle(id)} aria-pressed={d}>
      {d ? "✓ Completed" : label}
    </button>
  );
}

export function DoneDot({ id }: { id: string }) {
  const { isDone } = useProgress();
  return isDone(id) ? <span className="dot-done" title="Completed">✓</span> : null;
}

export function ProgressBar({ ids, label }: { ids: string[]; label?: string }) {
  const { done, ready } = useProgress();
  const n = ready ? ids.filter((i) => done.has(i)).length : 0;
  const pct = ids.length ? Math.round((n / ids.length) * 100) : 0;
  return (
    <div className="progress" aria-label={label ?? "progress"}>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="progress-text">
        {n}/{ids.length} · {pct}%
      </span>
    </div>
  );
}

export function ResetProgress() {
  const { reset } = useProgress();
  return (
    <button
      className="btn btn-ghost"
      onClick={() => {
        if (confirm("Reset all progress on this device?")) reset();
      }}
    >
      Reset progress
    </button>
  );
}
