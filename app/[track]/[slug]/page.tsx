import Link from "next/link";
import { OG_IMAGES } from "@/data/site";
import { notFound } from "next/navigation";
import { tracks, getTopic, topicKey } from "@/data/tracks";
import { Lesson } from "@/components/Lesson";
import { visuals, widgets, compares } from "@/data/visuals";
import { guides } from "@/data/guides";
import { GuideArticle } from "@/components/GuideArticle";
import { JsonLd } from "@/components/JsonLd";
import { lessonSchema } from "@/data/schema";

type P = { params: Promise<{ track: string; slug: string }> };

export function generateStaticParams() {
  return tracks.flatMap((t) => t.topics.map((x) => ({ track: t.id, slug: x.slug })));
}

export async function generateMetadata({ params }: P) {
  const { track, slug } = await params;
  const r = getTopic(track, slug);
  if (!r) return { title: "Not found" };
  const title = `${r.topic.title} · SysDesign Atlas`;
  const url = `/${track}/${slug}`;
  return {
    title,
    description: r.topic.summary,
    alternates: { canonical: url },
    openGraph: { images: OG_IMAGES, type: "article", siteName: "SysDesign Atlas", url, title, description: r.topic.summary },
    twitter: { card: "summary_large_image", images: OG_IMAGES.map((i) => i.url), title, description: r.topic.summary },
  };
}

export default async function TopicPage({ params }: P) {
  const { track: trackId, slug } = await params;
  const found = getTopic(trackId, slug);
  if (!found) notFound();
  const { track, topic } = found;
  const idx = track.topics.findIndex((t) => t.slug === slug);
  const prev = track.topics[idx - 1];
  const next = track.topics[idx + 1];
  const guide = guides[topicKey(track.id, topic.slug)];

  return (
    <div data-track={track.id}>
      <JsonLd data={lessonSchema(track, topic)} />
      <div className="crumbs">
        <Link href="/">Home</Link> / <Link href={`/${track.id}`}>{track.short}</Link> / {topic.title}
      </div>
      <Lesson
        topic={topic}
        progressId={topicKey(track.id, topic.slug)}
        trackShort={track.short}
        lessonNo={idx + 1}
        lessonCount={track.topics.length}
        prev={prev ? { href: `/${track.id}/${prev.slug}`, title: prev.title } : undefined}
        next={next ? { href: `/${track.id}/${next.slug}`, title: next.title } : undefined}
        viz={visuals[topicKey(track.id, topic.slug)]}
        widget={widgets[topicKey(track.id, topic.slug)]}
        compare={compares[topicKey(track.id, topic.slug)]}
        hasGuide={!!guide}
      />
      {guide && <GuideArticle guide={guide} title={topic.title} />}
    </div>
  );
}
