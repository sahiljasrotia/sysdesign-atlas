"use client";

import { ReactNode } from "react";

export function Slider({
  label, value, min, max, step = 1, onChange, suffix = "",
}: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string;
}) {
  return (
    <label className="w-slider">
      <span className="w-slider-top">
        <span>{label}</span>
        <b>
          {value}
          {suffix}
        </b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "ok" | "bad" | "accent" }) {
  return (
    <div className={`w-stat ${tone ? `w-${tone}` : ""}`}>
      <div className="w-stat-v">{value}</div>
      <div className="w-stat-l">{label}</div>
    </div>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <div className="w-hint">💡 {children}</div>;
}

export const PALETTE = ["#e2654a", "#3b82c4", "#2f8f5b", "#b8862b", "#8b5cf6", "#d9467a", "#0f9aa8", "#6b7280"];

/** Deterministic 32-bit FNV-1a hash. */
export function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic PRNG for reproducible demo data. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const fmt = (n: number, d = 1) =>
  n >= 1e12 ? `${(n / 1e12).toFixed(d)}T` : n >= 1e9 ? `${(n / 1e9).toFixed(d)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(d)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(d)}K` : n.toFixed(n < 10 ? d : 0);

export const bytes = (b: number) =>
  b >= 1e15 ? `${(b / 1e15).toFixed(1)} PB` : b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e3).toFixed(1)} KB`;
