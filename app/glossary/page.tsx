import Link from "next/link";
import { guides } from "@/data/guides";
import { allTopics, topicKey } from "@/data/tracks";
import { GlossaryList, GlossaryEntry } from "@/components/GlossaryList";
import { pageMeta } from "@/data/site";

export const metadata = pageMeta(
  "Glossary · SysDesign Atlas",
  "Every key system design, distributed systems and AI term in one place, with a short definition and a link to the lesson that explains it.",
  "/glossary",
);

export default function GlossaryPage() {
  const seen = new Map<string, GlossaryEntry>();
  for (const t of allTopics) {
    const g = guides[topicKey(t.trackId, t.slug)];
    if (!g) continue;
    for (const [term, def] of g.terms) {
      const key = term.toLowerCase();
      if (!seen.has(key)) seen.set(key, { term, def, href: `/${t.trackId}/${t.slug}#g-terms`, lesson: t.title, track: t.trackShort });
    }
  }
  const entries = [...seen.values()].sort((a, b) => a.term.localeCompare(b.term, "en", { sensitivity: "base" }));
  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / Glossary
      </div>
      <section className="track-hero" data-track="patterns">
        <span className="icon-tile">📚</span>
        <h1>Glossary</h1>
        <p className="lead">
          {entries.length} terms from across every lesson, each with a short definition and a link to the guide that explains
          it in depth.
        </p>
      </section>
      <GlossaryList entries={entries} />
    </>
  );
}
