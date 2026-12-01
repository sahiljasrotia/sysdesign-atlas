"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Inline } from "./Inline";

export interface GlossaryEntry { term: string; def: string; href: string; lesson: string; track: string }

export function GlossaryList({ entries }: { entries: GlossaryEntry[] }) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? entries.filter((e) => `${e.term} ${e.def} ${e.lesson}`.toLowerCase().includes(s)) : entries;
  }, [q, entries]);
  const groups = useMemo(() => {
    const m = new Map<string, GlossaryEntry[]>();
    filtered.forEach((e) => {
      const c = e.term[0].toUpperCase();
      const k = /[A-Z]/.test(c) ? c : "#";
      m.set(k, [...(m.get(k) ?? []), e]);
    });
    return [...m.entries()];
  }, [filtered]);

  return (
    <div className="glossary">
      <input className="search-input" placeholder={`Search ${entries.length} terms: try "quorum", "watermark", "idempotency"…`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search glossary" />
      <nav className="glossary-letters" aria-label="Jump to letter">
        {groups.map(([l]) => <a key={l} href={`#letter-${l}`}>{l}</a>)}
      </nav>
      {groups.map(([l, list]) => (
        <section key={l} id={`letter-${l}`} className="glossary-group">
          <h2>{l}</h2>
          <dl className="guide-terms">
            {list.map((e) => (
              <div key={e.term}>
                <dt>{e.term}</dt>
                <dd>
                  <Inline text={e.def} />
                  <Link href={e.href} className="glossary-src">{e.track} · {e.lesson} →</Link>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!filtered.length && <p className="muted">No terms match “{q}”.</p>}
    </div>
  );
}
