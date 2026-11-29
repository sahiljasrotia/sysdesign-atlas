import Link from "next/link";
import { notFound } from "next/navigation";
import { roadmaps, getRoadmap } from "@/data/roadmaps";
import { ProgressBar } from "@/components/Progress";
import { RoadmapItemRow } from "@/components/RoadmapItemRow";

type P = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return roadmaps.map((r) => ({ slug: r.slug }));
}

export async function generateMetadata({ params }: P) {
  const r = getRoadmap((await params).slug);
  return { title: r ? `${r.title} · SysDesign Atlas` : "Not found" };
}

export default async function RoadmapPage({ params }: P) {
  const r = getRoadmap((await params).slug);
  if (!r) notFound();
  const ids = r.phases.flatMap((p) => p.items.map((i) => i.id));

  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / <Link href="/roadmaps">Roadmaps</Link> / {r.title}
      </div>
      <h1>
        {r.icon} {r.title}
      </h1>
      <p className="lead">{r.summary}</p>
      <p className="small muted">
        <strong>Who it&apos;s for:</strong> {r.audience}
      </p>
      <ProgressBar ids={ids} />

      <div className="panel outcomes">
        <div className="panel-label">By the end you will</div>
        <ul className="bullets">
          {r.outcomes.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      </div>

      <ol className="timeline">
        {r.phases.map((p, pi) => (
          <li key={p.title} className="phase">
            <div className="phase-marker">{pi + 1}</div>
            <div className="panel phase-body">
              <div className="phase-head">
                <h2>{p.title}</h2>
                <span className="chip">{p.weeks}</span>
              </div>
              <p className="muted">{p.goal}</p>
              <ProgressBar ids={p.items.map((i) => i.id)} />
              <ul className="checklist">
                {p.items.map((it) => (
                  <RoadmapItemRow key={it.id} item={it} />
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
