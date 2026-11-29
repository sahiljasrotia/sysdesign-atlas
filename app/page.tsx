import Link from "next/link";
import { tracks, allTopics, topicKey } from "@/data/tracks";
import { roadmaps } from "@/data/roadmaps";
import { ProgressBar, ResetProgress } from "@/components/Progress";
import { Search } from "@/components/Search";

export default function Home() {
  const allIds = allTopics.map((t) => topicKey(t.trackId, t.slug));
  const searchItems = allTopics.map((t) => ({
    href: `/${t.trackId}/${t.slug}`,
    title: t.title,
    track: t.trackShort,
    level: t.level,
    summary: t.summary,
    tags: t.tags,
  }));

  return (
    <>
      <section className="hero">
        <p className="eyebrow">For engineers with 9+ years of experience</p>
        <h1>
          Master <span className="accent">HLD, LLD &amp; AI system design</span>, one bite-sized step at a time.
        </h1>
        <p className="lead">
          {allTopics.length} step-by-step lessons with architecture diagrams, trade-off tables, code, interview questions and
          the &ldquo;staff+ signals&rdquo; that separate senior answers from principal ones. Plus roadmaps you can tick off.
        </p>
        <Search items={searchItems} />
        <div className="hero-progress">
          <span className="muted small">Overall progress</span>
          <ProgressBar ids={allIds} />
          <ResetProgress />
        </div>
      </section>

      <h2 className="section-title">Learning tracks</h2>
      <div className="grid">
        {tracks.map((t, i) => (
          <Link key={t.id} href={`/${t.id}`} className="card card-link">
            <div className="card-top">
              <span className="num-badge">{String(i + 1).padStart(2, "0")}</span>
              <span className="card-icon">{t.icon}</span>
            </div>
            <h3>{t.title}</h3>
            <p className="muted">{t.blurb}</p>
            <div className="card-foot">
              <span className="small muted">{t.topics.length} lessons</span>
              <ProgressBar ids={t.topics.map((x) => topicKey(t.id, x.slug))} />
            </div>
          </Link>
        ))}
      </div>

      <h2 className="section-title">Roadmaps</h2>
      <div className="grid">
        {roadmaps.map((r) => (
          <Link key={r.slug} href={`/roadmaps/${r.slug}`} className="card card-link">
            <div className="card-top">
              <span className="card-icon">{r.icon}</span>
            </div>
            <h3>{r.title}</h3>
            <p className="muted">{r.summary}</p>
            <div className="card-foot">
              <span className="small muted">{r.phases.length} phases</span>
              <ProgressBar ids={r.phases.flatMap((p) => p.items.map((i) => i.id))} />
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
