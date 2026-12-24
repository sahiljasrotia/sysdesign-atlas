import Link from "next/link";
import { OG_IMAGES } from "@/data/site";
import { notFound } from "next/navigation";
import { tracks, getTrack, topicKey } from "@/data/tracks";
import { DoneDot, ProgressBar } from "@/components/Progress";
import { Level } from "@/lib/types";
import { visuals, widgets } from "@/data/visuals";

export function generateStaticParams() {
  return tracks.map((t) => ({ track: t.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ track: string }> }) {
  const t = getTrack((await params).track);
  if (!t) return { title: "Not found" };
  const title = `${t.title} · SysDesign Atlas`;
  return { title, alternates: { canonical: `/${t.id}` }, openGraph: { images: OG_IMAGES, title, url: `/${t.id}` }, twitter: { card: "summary_large_image", images: OG_IMAGES.map((i) => i.url), title } };
}

const order: Level[] = ["Core", "Advanced", "Staff+"];

export default async function TrackPage({ params }: { params: Promise<{ track: string }> }) {
  const track = getTrack((await params).track);
  if (!track) notFound();

  const minutes = track.topics.reduce((a, t) => a + t.minutes, 0);
  const pgCount = track.topics.filter((t) => widgets[topicKey(track.id, t.slug)]).length;
  const LEVEL_NOTE: Record<Level, string> = {
    Core: "Foundations every senior engineer is expected to know cold.",
    Advanced: "Where interviews go deep: trade-offs, failure modes and scale.",
    "Staff+": "Org-scale judgement: multi-region, correctness under failure, cost.",
  };

  return (
    <div data-track={track.id}>
      <div className="crumbs">
        <Link href="/">Home</Link> / {track.short}
      </div>
      <section className="track-hero">
        <span className="icon-tile">{track.icon}</span>
        <h1>{track.title}</h1>
        <p className="lead">{track.blurb}</p>
        <div className="track-stats">
          <span><b>{track.topics.length}</b> lessons</span>
          <span><b>{Math.round(minutes / 6) / 10}</b> hours</span>
          <span><b>{pgCount}</b> with simulators / playgrounds</span>
        </div>
        <ProgressBar ids={track.topics.map((t) => topicKey(track.id, t.slug))} />
      </section>

      {order.map((lvl) => {
        const list = track.topics.filter((t) => t.level === lvl);
        if (!list.length) return null;
        return (
          <section key={lvl}>
            <div className="section-head">
              <div>
                <h2><span className={`level level-${lvl.replace("+", "p")}`}>{lvl}</span></h2>
                <p>{LEVEL_NOTE[lvl]}</p>
              </div>
            </div>
            <div className="grid">
              {list.map((t) => {
                const key = topicKey(track.id, t.slug);
                const w = widgets[key];
                return (
                  <Link key={t.slug} href={`/${track.id}/${t.slug}`} className="card card-link" data-track={track.id}>
                    <div className="card-top">
                      <span className="num-badge">{String(track.topics.indexOf(t) + 1).padStart(2, "0")}</span>
                      <DoneDot id={key} />
                    </div>
                    <h3>{t.title}</h3>
                    <p>{t.summary}</p>
                    <div className="card-meta" style={{ marginTop: "auto", paddingTop: 10 }}>
                      <span>⏱ {t.minutes} min</span>
                      {visuals[key] && <span>🗺 diagram</span>}
                      {w && <span>{w.endsWith("-pg") ? "🎛 playground" : "🎛 simulator"}</span>}
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
