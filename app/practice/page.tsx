import Link from "next/link";
import { allTopics } from "@/data/tracks";
import { Practice } from "@/components/Practice";
import { pageMeta } from "@/data/site";

export const metadata = pageMeta(
  "Mock interview practice · SysDesign Atlas",
  "Draw a random system design interview question, start the timer and answer out loud, with questions from every track.",
  "/practice",
);

export default function PracticePage() {
  const prompts = allTopics.flatMap((t) =>
    t.questions.map((q) => ({ q, track: t.trackShort, trackId: t.trackId, title: t.title, href: `/${t.trackId}/${t.slug}` }))
  );
  return (
    <>
      <div className="crumbs">
        <Link href="/">Home</Link> / Practice
      </div>
      <h1>🎲 Mock interview practice</h1>
      <p className="lead">
        Draw a random question, start the timer and answer out loud using the framework. {prompts.length} questions across
        all tracks.
      </p>
      <Practice prompts={prompts} />
    </>
  );
}
