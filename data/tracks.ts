import { Track, Topic } from "@/lib/types";
import { fundamentals } from "./fundamentals";
import { hld } from "./hld";
import { lld } from "./lld";
import { aiSystemDesign, aiFundamentals } from "./ai";
import { deepDives } from "./deepdives";
import { patterns } from "./patterns";
import { caseStudies } from "./casestudies";
import { storageInternals } from "./storage";
import { hldMore } from "./hld2";
import { fundamentalsMore } from "./fundamentals2";
import { fdeTopics } from "./fde";

export const tracks: Track[] = [
  {
    id: "fundamentals",
    title: "Distributed Systems Fundamentals",
    short: "Fundamentals",
    icon: "🧱",
    blurb: "The building blocks every HLD answer is made of: caching, sharding, consistency, queues, consensus.",
    topics: [...fundamentals, ...fundamentalsMore],
  },
  {
    id: "hld",
    title: "High-Level Design Case Studies",
    short: "HLD",
    icon: "🏗️",
    blurb: "End-to-end designs of real-world systems with numbers, diagrams and the deep dives interviewers push on.",
    topics: [...hld, ...hldMore],
  },
  {
    id: "deep-dives",
    title: "Technology Deep Dives",
    short: "Deep Dives",
    icon: "🔬",
    blurb: "Kafka, Redis, Cassandra, Postgres and more, each with a full playground where you break things and watch what happens.",
    topics: [...deepDives, ...storageInternals],
  },
  {
    id: "patterns",
    title: "System Design Patterns",
    short: "Patterns",
    icon: "🧭",
    blurb: "Real-time updates, contention, multi-step processes, scaling reads and writes, large blobs, long-running tasks: the moves that recur in every interview.",
    topics: patterns,
  },
  {
    id: "case-studies",
    title: "Engineering Case Studies",
    short: "Case Studies",
    icon: "📚",
    blurb: "How real companies built, scaled and broke systems: Instagram's early stack, Stripe's idempotency keys, Discord's message store, the Dynamo paper and GitLab's backup failure.",
    topics: caseStudies,
  },
  {
    id: "lld",
    title: "Low-Level Design & OOD",
    short: "LLD",
    icon: "🧩",
    blurb: "SOLID, patterns, concurrency and the classic machine-coding problems with working code.",
    topics: lld,
  },
  {
    id: "ai-system-design",
    title: "AI / ML System Design",
    short: "AI Design",
    icon: "🤖",
    blurb: "RAG, LLM serving, agents, gateways, recommenders and ML platforms, plus six Forward Deployed Engineer lessons on shipping AI at real customers.",
    topics: [...aiSystemDesign, ...fdeTopics],
  },
  {
    id: "ai-fundamentals",
    title: "AI & LLM Fundamentals",
    short: "AI Basics",
    icon: "🧠",
    blurb: "Transformers, embeddings, training, inference optimization, agent patterns and MCP — explained for engineers.",
    topics: aiFundamentals,
  },
];

export function getTrack(id: string) {
  return tracks.find((t) => t.id === id);
}

export function getTopic(trackId: string, slug: string): { track: Track; topic: Topic } | undefined {
  const track = getTrack(trackId);
  const topic = track?.topics.find((t) => t.slug === slug);
  return track && topic ? { track, topic } : undefined;
}

export const allTopics = tracks.flatMap((t) =>
  t.topics.map((topic) => ({ trackId: t.id, trackShort: t.short, ...topic }))
);

export const topicKey = (trackId: string, slug: string) => `${trackId}/${slug}`;
