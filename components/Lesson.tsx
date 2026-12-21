"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Topic, VizSpec } from "@/lib/types";
import { Inline } from "./Inline";
import { useProgress } from "./Progress";
import { ArchDiagram } from "./ArchDiagram";
import { WIDGETS } from "./widgets";
import { VisualBoundary } from "./VisualBoundary";
import { EXPLAINERS } from "./explainers/registry";

// the video player and its script load only when someone opens the Video tab
const ExplainerView = dynamic(() => import("./explainers/ExplainerView"), {
  ssr: false,
  loading: () => <p className="muted">Loading video…</p>,
});

type Step =
  | { kind: "intro"; label: string; tag: string }
  | { kind: "section"; label: string; tag: string; items: string[]; si: number }
  | { kind: "tradeoffs"; label: string; tag: string }
  | { kind: "staff"; label: string; tag: string; items: string[] }
  | { kind: "quiz"; label: string; tag: string };

interface Props {
  topic: Topic;
  progressId: string;
  trackShort: string;
  lessonNo: number;
  lessonCount: number;
  prev?: { href: string; title: string };
  next?: { href: string; title: string };
  viz?: VizSpec;
  widget?: string;
  /** Side-by-side comparison visual (WIDGETS id) */
  compare?: string;
  hasGuide?: boolean;
}

type Tab = "arch" | "video" | "sim" | "cmp" | "code" | "map";

function buildSteps(t: Topic): Step[] {
  const s: Step[] = [{ kind: "intro", label: "Overview", tag: "Overview" }];
  t.sections.forEach((sec, si) => s.push({ kind: "section", label: sec.h, tag: "Concept", items: sec.items, si }));
  if (t.tradeoffs) s.push({ kind: "tradeoffs", label: "Trade-offs", tag: "Compare" });
  if (t.staff) s.push({ kind: "staff", label: "Staff+ signals", tag: "Level up", items: t.staff });
  s.push({ kind: "quiz", label: "Check yourself", tag: "Practice" });
  return s;
}

export function Lesson({ topic, progressId, trackShort, lessonNo, lessonCount, prev, next, viz, widget, compare, hasGuide }: Props) {
  const W = widget ? WIDGETS[widget] : undefined;
  const C = compare ? WIDGETS[compare] : undefined;
  const video = EXPLAINERS[progressId];
  const tabs: { id: Tab; label: string }[] = [
    ...(viz ? [{ id: "arch" as Tab, label: "🗺 Architecture" }] : []),
    ...(video ? [{ id: "video" as Tab, label: `🎬 Video (${video.minutes} min)` }] : []),
    ...(W ? [{ id: "sim" as Tab, label: `🎛 ${W.label}` }] : []),
    ...(C ? [{ id: "cmp" as Tab, label: `⚖ ${C.label}` }] : []),
    ...(topic.code ? [{ id: "code" as Tab, label: `</> Code` }] : []),
    { id: "map" as Tab, label: "☰ Lesson map" },
  ];
  const [tab, setTab] = useState<Tab>(tabs[0].id);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const visualRef = useRef<HTMLElement>(null);
  // Full playgrounds need the whole width; other lessons can opt in with the expand button
  const [wide, setWide] = useState<boolean>(!!widget?.endsWith("-pg"));
  const steps = useMemo(() => buildSteps(topic), [topic]);
  const [i, setI] = useState(0);
  const [revealed, setRevealed] = useState<number[]>([]);
  const { isDone, toggle } = useProgress();
  const done = isDone(progressId);

  useEffect(() => {
    const m = window.location.hash.match(/step-(\d+)/);
    if (m) setI(Math.min(steps.length - 1, Math.max(0, Number(m[1]) - 1)));
    if (video && window.location.hash === "#video") {
      setTab("video");
      setWide(true);
    }
  }, [steps.length, video]);

  const openVideo = () => {
    setTab("video");
    setWide(true);
    requestAnimationFrame(() => visualRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const go = useCallback(
    (n: number) => {
      const k = Math.min(steps.length - 1, Math.max(0, n));
      setI(k);
      history.replaceState(null, "", `#step-${k + 1}`);
    },
    [steps.length]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight") go(i + 1);
      if (e.key === "ArrowLeft") go(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [i, go]);

  const step = steps[i];

  // Switch between diagram and simulator to match the current step, when the lesson says which fits better
  useEffect(() => {
    if (!viz || (!viz.simFor && !viz.compareFor)) return;
    // never pull someone out of a video they are watching
    if (tabRef.current === "video") return;
    const s = steps[i];
    if (s.kind !== "section") return;
    if (C && viz.compareFor?.includes(s.si)) setTab("cmp");
    else if (W && viz.simFor?.includes(s.si)) setTab("sim");
    else setTab("arch");
  }, [i, viz, W, C, steps]);
  const isLast = i === steps.length - 1;

  return (
    <div className={`lesson ${wide ? "is-wide" : ""}`}>
      <div className="lesson-head">
        <h1>{topic.title}</h1>
        <div className="lesson-meta">
          <span className="num-badge">{String(lessonNo).padStart(2, "0")}</span>
          <div>
            <div className="strong">{trackShort}</div>
            <div className="small muted">
              Lesson {lessonNo} of {lessonCount} · ⏱ {topic.minutes} min ·{" "}
              <span className={`level level-${topic.level.replace("+", "p")}`}>{topic.level}</span>
            </div>
          </div>
        </div>
        {video && (
          <button type="button" className="btn video-btn" onClick={openVideo}>
            🎬 Watch the {video.minutes}-minute animated video
          </button>
        )}
      </div>

      <div className="lesson-grid">
        {/* Visual panel */}
        <section className="panel visual" ref={visualRef}>
          <div className="vis-tabs" role="tablist">
            {tabs.length > 1 &&
              tabs.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={`vis-tab ${tab === t.id ? "is-active" : ""}`} onClick={() => setTab(t.id)}>
                  {t.label}
                </button>
              ))}
            <button className="vis-tab vis-expand" onClick={() => setWide(!wide)} title={wide ? "Side-by-side layout" : "Full-width visual"}>
              {wide ? "⇲ Collapse" : "⤢ Expand"}
            </button>
          </div>
          {tab === "arch" && viz ? (
            <VisualBoundary resetKey={`arch-${i}`}>
              <ArchDiagram spec={viz} focus={step.kind === "section" ? viz.focus?.[step.si] ?? null : null} />
            </VisualBoundary>
          ) : tab === "video" && video ? (
            <VisualBoundary resetKey="video">
              <ExplainerView id={progressId} />
            </VisualBoundary>
          ) : tab === "sim" && W ? (
            <VisualBoundary resetKey="sim">
              <W.C />
            </VisualBoundary>
          ) : tab === "cmp" && C ? (
            <VisualBoundary resetKey="cmp">
              <C.C />
            </VisualBoundary>
          ) : tab === "code" && topic.code ? (
            <>
              <div className="panel-label">Code · {topic.code.lang}</div>
              <CodeBlock src={topic.code.src} />
            </>
          ) : null}
          {tab === "map" && (
            <>
              {topic.diagram && !viz && <pre className="diagram">{topic.diagram}</pre>}
              <div className="stack">
                {steps.map((s, k) => (
                  <button
                    key={k}
                    className={`stack-block ${k === i ? "is-active" : ""} ${k < i ? "is-past" : ""}`}
                    style={{ marginLeft: `${k * 14}px` }}
                    onClick={() => go(k)}
                  >
                    <span className="stack-num">{k + 1}</span>
                    {s.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {step.kind === "tradeoffs" && topic.tradeoffs && (
            <div className="table-wrap visual-table">
              <table>
                <thead>
                  <tr>
                    <th>Option</th>
                    <th>Choose when</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {topic.tradeoffs.map(([o, w, c]) => (
                    <tr key={o}>
                      <td>
                        <strong>{o}</strong>
                      </td>
                      <td>{w}</td>
                      <td>{c}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

        </section>

        {/* Explanation side */}
        <aside className="side">
          <section className="panel step-card">
            <div className="step-top">
              <span className="eyebrow">
                Step {i + 1} / {steps.length}
              </span>
              <span className="chip">{step.tag}</span>
            </div>
            <h2>{step.label === "Overview" ? topic.title : step.label}</h2>

            {step.kind === "intro" && (
              <>
                <p>{topic.summary}</p>
                <div className="tags">
                  {topic.tags.map((g) => (
                    <span key={g} className="tag">
                      {g}
                    </span>
                  ))}
                </div>
                {topic.askedAt && topic.askedAt.length > 0 && (
                  <div className="asked-at" title="Based on publicly shared interview reports">
                    <span className="asked-label">Often asked at</span>
                    {topic.askedAt.map((c) => (
                      <span key={c} className="asked-co">
                        {c}
                      </span>
                    ))}
                  </div>
                )}
                <div className="notice">
                  <span className="notice-title">How to use this lesson</span>
                  Read each step, then explain it out loud as if you were in the interview. Use ← → keys to move.
                </div>
                {hasGuide && (
                  <a href="#guide" className="guide-jump">
                    📖 New to this topic? Read the full guide first: introduction, analogy, worked example and key terms ↓
                  </a>
                )}
              </>
            )}

            {(step.kind === "section" || step.kind === "staff") && (
              <ul className="bullets">
                {step.items.map((it, k) => (
                  <li key={k}>
                    <Inline text={it} />
                  </li>
                ))}
              </ul>
            )}

            {step.kind === "tradeoffs" && (
              <>
                <p>There is no free lunch. Compare the options in the table, then practise saying:</p>
                <div className="notice">
                  <span className="notice-title">Say it like a senior</span>
                  &ldquo;I&apos;ll pick X because of our access pattern; if Y changes, I&apos;d switch to Z.&rdquo;
                </div>
              </>
            )}

            {step.kind === "quiz" && (
              <>
                <p className="muted">Answer each one out loud before revealing the next.</p>
                <ol className="questions">
                  {topic.questions.map((q, k) =>
                    k === 0 || revealed.includes(k - 1) ? (
                      <li key={k}>
                        <span>{q}</span>
                        {!revealed.includes(k) && k < topic.questions.length - 1 && (
                          <button className="link-btn" onClick={() => setRevealed([...revealed, k])}>
                            Answered → next question
                          </button>
                        )}
                      </li>
                    ) : null
                  )}
                </ol>
              </>
            )}

            <div className="step-nav">
              <button className="btn btn-ghost" onClick={() => go(i - 1)} disabled={i === 0}>
                ← Back
              </button>
              {!isLast ? (
                <button className="btn btn-primary" onClick={() => go(i + 1)}>
                  Next: {steps[i + 1].label} →
                </button>
              ) : (
                <button className={`btn ${done ? "btn-done" : "btn-primary"}`} onClick={() => toggle(progressId)}>
                  {done ? "✓ Lesson completed" : "Mark lesson complete"}
                </button>
              )}
            </div>
          </section>

          <section className="panel steps-panel">
            <div className="steps-head">
              <span className="panel-label">Lesson steps</span>
              <span className="small muted">
                {i + 1} / {steps.length}
              </span>
            </div>
            <ul className="steps-list">
              {steps.map((s, k) => (
                <li key={k} className={k === i ? "is-active" : ""}>
                  <button onClick={() => go(k)}>
                    <span>{s.label}</span>
                    <span className="count">{k < i ? "✓" : k + 1}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <nav className="pager">
        {prev ? <Link href={prev.href}>← {prev.title}</Link> : <span />}
        {next ? <Link href={next.href}>{next.title} →</Link> : <span />}
      </nav>
    </div>
  );
}

function CodeBlock({ src }: { src: string }) {
  return (
    <pre className="code">
      {src.split("\n").map((line, k) => (
        <div key={k} className="code-line">
          <span className="ln">{k + 1}</span>
          <span>{line || " "}</span>
        </div>
      ))}
    </pre>
  );
}
