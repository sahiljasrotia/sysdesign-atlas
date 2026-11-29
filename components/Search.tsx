"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export interface SearchItem {
  href: string;
  title: string;
  track: string;
  level: string;
  summary: string;
  tags: string[];
}

export function Search({ items }: { items: SearchItem[] }) {
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const terms = s.split(/\s+/);
    return items
      .map((it) => {
        const hay = `${it.title} ${it.summary} ${it.tags.join(" ")} ${it.track}`.toLowerCase();
        const ok = terms.every((t) => hay.includes(t));
        const score = (it.title.toLowerCase().includes(s) ? 10 : 0) + terms.filter((t) => it.tags.some((g) => g.includes(t))).length;
        return { it, ok, score };
      })
      .filter((x) => x.ok)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }, [q, items]);

  return (
    <div className="search">
      <input
        className="search-input"
        placeholder="Search topics — try “kafka”, “rag”, “consistent hashing”, “lru”…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search topics"
      />
      {q && (
        <ul className="search-results">
          {results.length === 0 && <li className="muted">No matches</li>}
          {results.map(({ it }) => (
            <li key={it.href}>
              <Link href={it.href}>
                <span className="pill">{it.track}</span> <strong>{it.title}</strong>
                <span className="muted small"> — {it.summary.slice(0, 90)}…</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
