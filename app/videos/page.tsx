import Link from "next/link";
import { allTopics, topicKey, tracks } from "@/data/tracks";
import { EXPLAINERS } from "@/components/explainers/registry";
import { pageMeta } from "@/data/site";

export const metadata = pageMeta(
  "Animated videos · SysDesign Atlas",
  "System design lessons explained from zero with animation, a voice-over and subtitles. Every chapter is marked on the timeline.",
  "/videos",
);

export default function VideosPage() {
  const list = allTopics.filter((t) => EXPLAINERS[topicKey(t.trackId, t.slug)]);
  const minutes = list.reduce((n, t) => n + EXPLAINERS[topicKey(t.trackId, t.slug)].minutes, 0);
  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / Videos
      </div>
      <section className="track-hero" data-track="hld">
        <span className="icon-tile">🎬</span>
        <h1>Animated videos</h1>
        <p className="lead">
          Lessons explained from zero with animation, a voice-over and subtitles. Pause any time; every chapter is marked on the
          timeline.
        </p>
        <p className="small muted">
          {list.length} of {allTopics.length} lessons have a video so far · {minutes} minutes in total. More are on the way.
        </p>
      </section>
      {tracks.map((tr) => {
        const items = list.filter((t) => t.trackId === tr.id);
        if (!items.length) return null;
        return (
          <section key={tr.id} className="video-group">
            <h2 className="video-group-title">
              {tr.icon} {tr.title} <span className="small muted">· {items.length} {items.length === 1 ? "video" : "videos"}</span>
            </h2>
            <ul className="video-grid">
              {items.map((t) => {
                const v = EXPLAINERS[topicKey(t.trackId, t.slug)];
                const href = `/${t.trackId}/${t.slug}#video`;
                return (
                  <li key={href} className="video-card" data-track={t.trackId}>
                    <Link href={href} className="video-thumb" aria-label={`Watch ${t.title}`}>
                      <span className="video-play" aria-hidden>
                        ▶
                      </span>
                      <span className="video-len">{v.minutes} min</span>
                    </Link>
                    <div className="video-body">
                      <span className="small muted">{t.trackShort}</span>
                      <h3>
                        <Link href={href}>{t.title}</Link>
                      </h3>
                      <p className="small muted">{t.summary}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}
