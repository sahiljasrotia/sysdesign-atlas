import Link from "next/link";
import { roadmaps } from "@/data/roadmaps";
import { ProgressBar } from "@/components/Progress";
import { pageMeta } from "@/data/site";

export const metadata = pageMeta(
  "Roadmaps · SysDesign Atlas",
  "Structured plans for system design interview prep and long-term growth into Staff, Principal and AI engineering roles.",
  "/roadmaps",
);

export default function Roadmaps() {
  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / Roadmaps
      </div>
      <h1>🗺️ Roadmaps</h1>
      <p className="lead">
        Structured plans for interview prep and long-term growth into Staff, Principal and AI engineering roles. Tick items
        off as you go; progress is saved in your browser.
      </p>
      <div className="grid">
        {roadmaps.map((r) => (
          <Link key={r.slug} href={`/roadmaps/${r.slug}`} className="card card-link">
            <div className="card-top">
              <span className="card-icon">{r.icon}</span>
            </div>
            <h3>{r.title}</h3>
            <p className="small muted">{r.audience}</p>
            <p className="muted">{r.summary}</p>
            <div className="card-foot">
              <span className="small muted">{r.phases.reduce((a, p) => a + p.items.length, 0)} milestones</span>
              <ProgressBar ids={r.phases.flatMap((p) => p.items.map((i) => i.id))} />
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
