import Link from "next/link";
import { tracks, allTopics, topicKey } from "@/data/tracks";
import { roadmaps } from "@/data/roadmaps";
import { visuals, widgets } from "@/data/visuals";
import { ProgressBar, ResetProgress } from "@/components/Progress";
import { Search } from "@/components/Search";
import { JsonLd } from "@/components/JsonLd";
import { siteSchema } from "@/data/schema";
import { SITE_DESC } from "@/data/site";

export const metadata = { alternates: { canonical: "/" } };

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
  const playgrounds = new Set(Object.values(widgets).filter((w) => w.endsWith("-pg"))).size;
  const simulators = new Set(Object.values(widgets)).size;
  const diagrams = Object.keys(visuals).length;

  return (
    <>
      <JsonLd data={siteSchema(SITE_DESC)} />
      <section className="hero2">
        <div>
          <span className="hero-badge"><span>New</span> {playgrounds} technology playgrounds with 150+ break-it scenarios</span>
          <h1>
            System design, <span className="accent">learned by doing.</span>
          </h1>
          <p className="lead">
            Interactive lessons for engineers with 9+ years of experience: distributed systems, HLD, LLD and AI system design.
            Animate request flows, kill brokers, race transactions, and see exactly what breaks and why.
          </p>
          <div className="hero-ctas">
            <Link href="/roadmaps/12-week-interview-prep" className="btn btn-primary btn-lg">Start the 12-week plan →</Link>
            <Link href="/deep-dives/kafka" className="btn btn-lg">Open the Kafka playground</Link>
          </div>
          <Search items={searchItems} />
        </div>
        <div className="hero-card">
          <div className="hero-stats">
            <div className="stat"><div className="stat-v">{allTopics.length}</div><div className="stat-l">step-by-step lessons</div></div>
            <div className="stat"><div className="stat-v">{diagrams}</div><div className="stat-l">interactive diagrams</div></div>
            <div className="stat"><div className="stat-v">{simulators}</div><div className="stat-l">simulators & playgrounds</div></div>
            <div className="stat"><div className="stat-v">{roadmaps.length}</div><div className="stat-l">career & interview roadmaps</div></div>
          </div>
          <div>
            <div className="small muted" style={{ marginBottom: 6 }}>Your progress</div>
            <ProgressBar ids={allIds} />
          </div>
          <ResetProgress />
        </div>
      </section>

      <div className="section-head">
        <div>
          <h2>Learning tracks</h2>
          <p>Pick a track, or follow a roadmap below. Every lesson ends with interview questions.</p>
        </div>
      </div>
      <div className="grid">
        {tracks.map((t) => (
          <Link key={t.id} href={`/${t.id}`} className="card card-link" data-track={t.id}>
            <div className="card-top">
              <span className="icon-tile">{t.icon}</span>
              <span className="card-meta"><span><b>{t.topics.length}</b> lessons</span></span>
            </div>
            <h3>{t.title}</h3>
            <p>{t.blurb}</p>
            <div className="card-foot">
              <ProgressBar ids={t.topics.map((x) => topicKey(t.id, x.slug))} />
            </div>
          </Link>
        ))}
      </div>

      <div className="section-head">
        <div>
          <h2>Roadmaps</h2>
          <p>Structured plans you can tick off: interview prep, Staff+ growth and the move into AI engineering.</p>
        </div>
        <Link href="/roadmaps" className="btn">All roadmaps →</Link>
      </div>
      <div className="grid">
        {roadmaps.map((r) => (
          <Link key={r.slug} href={`/roadmaps/${r.slug}`} className="card card-link">
            <div className="card-top">
              <span className="icon-tile">{r.icon}</span>
              <span className="card-meta"><span><b>{r.phases.length}</b> phases</span><span><b>{r.phases.reduce((a, p) => a + p.items.length, 0)}</b> milestones</span></span>
            </div>
            <h3>{r.title}</h3>
            <p>{r.summary}</p>
            <div className="card-foot">
              <ProgressBar ids={r.phases.flatMap((p) => p.items.map((i) => i.id))} />
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
