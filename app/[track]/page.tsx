import Link from "next/link";
import { notFound } from "next/navigation";
import { tracks, getTrack, topicKey } from "@/data/tracks";
import { DoneDot, ProgressBar } from "@/components/Progress";
import { Level } from "@/lib/types";

export function generateStaticParams() {
  return tracks.map((t) => ({ track: t.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ track: string }> }) {
  const t = getTrack((await params).track);
  return { title: t ? `${t.title} · SysDesign Atlas` : "Not found" };
}

const order: Level[] = ["Core", "Advanced", "Staff+"];

export default async function TrackPage({ params }: { params: Promise<{ track: string }> }) {
  const track = getTrack((await params).track);
  if (!track) notFound();

  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / {track.short}
      </div>
      <h1>
        {track.icon} {track.title}
      </h1>
      <p className="lead">{track.blurb}</p>
      <ProgressBar ids={track.topics.map((t) => topicKey(track.id, t.slug))} />

      {order.map((lvl) => {
        const list = track.topics.filter((t) => t.level === lvl);
        if (!list.length) return null;
        return (
          <section key={lvl}>
            <h2 className="section-title">
              <span className={`level level-${lvl.replace("+", "p")}`}>{lvl}</span>
            </h2>
            <div className="grid">
              {list.map((t) => (
                <Link key={t.slug} href={`/${track.id}/${t.slug}`} className="card card-link">
                  <div className="card-top">
                    <span className="num-badge">{String(track.topics.indexOf(t) + 1).padStart(2, "0")}</span>
                    <DoneDot id={topicKey(track.id, t.slug)} />
                  </div>
                  <h3>{t.title}</h3>
                  <p className="muted">{t.summary}</p>
                  <div className="tags">
                    <span className="small muted">⏱ {t.minutes} min</span>
                    {t.tags.slice(0, 3).map((g) => (
                      <span key={g} className="tag">
                        {g}
                      </span>
                    ))}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
