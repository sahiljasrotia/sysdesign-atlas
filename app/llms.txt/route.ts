import { SITE_DESC, SITE_URL } from "@/data/site";
import { AUTHOR } from "@/data/schema";
import { tracks } from "@/data/tracks";
import { roadmaps } from "@/data/roadmaps";

export const dynamic = "force-static";

/** A plain-text guide to the site for AI assistants (llmstxt.org). */
export function GET() {
  const line = (title: string, path: string, about: string) => `- [${title}](${SITE_URL}${path}): ${about}`;
  const body = [
    "# SysDesign Atlas",
    `> ${SITE_DESC}`,
    `Written and built by ${AUTHOR.name} (${AUTHOR.url}). Free to read, no sign-up.`,
    ...tracks.map((t) => [`## ${t.title}`, "", ...t.topics.map((x) => line(x.title, `/${t.id}/${x.slug}`, x.summary))].join("\n")),
    ["## Roadmaps", "", ...roadmaps.map((r) => line(r.title, `/roadmaps/${r.slug}`, r.summary))].join("\n"),
    [
      "## More",
      "",
      line("Glossary", "/glossary", "Key system design, distributed systems and AI terms, each linked to its lesson."),
      line("Mock interview practice", "/practice", "Random interview questions with a timer."),
      line("Animated videos", "/videos", "Lessons explained with animation, a voice-over and subtitles."),
    ].join("\n"),
  ].join("\n\n");
  return new Response(`${body}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
