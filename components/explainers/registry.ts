import type { ExplainerSpec, VoiceTrack } from "./engine";

export interface ExplainerEntry {
  /** rounded length, shown on buttons before the script has loaded */
  minutes: number;
  load: () => Promise<{ default: ExplainerSpec }>;
  /** pre-generated voice-over (scripts/voice-explainer.mts); without it the player uses the device's voice */
  voice?: () => Promise<{ default: VoiceTrack }>;
}

/** Animated explainer videos, keyed by "<track>/<slug>". Scripts are code-split and load on demand. */
export const EXPLAINERS: Record<string, ExplainerEntry> = {
  "fundamentals/caching": {
    minutes: 5,
    load: () => import("./scripts/caching"),
    voice: () => import("./voice/fundamentals--caching.json"),
  },
  "fundamentals/cap-consistency": {
    minutes: 5,
    load: () => import("./scripts/cap-consistency"),
    voice: () => import("./voice/fundamentals--cap-consistency.json"),
  },
  "fundamentals/sharding-replication": {
    minutes: 6,
    load: () => import("./scripts/sharding-replication"),
    voice: () => import("./voice/fundamentals--sharding-replication.json"),
  },
  "fundamentals/load-balancing-networking": {
    minutes: 5,
    load: () => import("./scripts/load-balancing"),
    voice: () => import("./voice/fundamentals--load-balancing-networking.json"),
  },
  "fundamentals/messaging-streaming": {
    minutes: 5,
    load: () => import("./scripts/messaging-streaming"),
    voice: () => import("./voice/fundamentals--messaging-streaming.json"),
  },
  "fundamentals/rate-limiting": {
    minutes: 6,
    load: () => import("./scripts/rate-limiting"),
    voice: () => import("./voice/fundamentals--rate-limiting.json"),
  },
  "hld/url-shortener": {
    minutes: 6,
    load: () => import("./scripts/url-shortener"),
    voice: () => import("./voice/hld--url-shortener.json"),
  },
  "hld/news-feed": {
    minutes: 6,
    load: () => import("./scripts/news-feed"),
    voice: () => import("./voice/hld--news-feed.json"),
  },
  "hld/chat-system": {
    minutes: 5,
    load: () => import("./scripts/chat-system"),
    voice: () => import("./voice/hld--chat-system.json"),
  },
  "hld/ride-hailing": {
    minutes: 4,
    load: () => import("./scripts/ride-hailing"),
    voice: () => import("./voice/hld--ride-hailing.json"),
  },
  "hld/ticket-booking": {
    minutes: 4,
    load: () => import("./scripts/ticket-booking"),
    voice: () => import("./voice/hld--ticket-booking.json"),
  },
  "hld/typeahead": {
    minutes: 4,
    load: () => import("./scripts/typeahead"),
    voice: () => import("./voice/hld--typeahead.json"),
  },
  "hld/notification-system": {
    minutes: 4,
    load: () => import("./scripts/notification-system"),
    voice: () => import("./voice/hld--notification-system.json"),
  },
  "patterns/realtime-updates": {
    minutes: 3,
    load: () => import("./scripts/realtime-updates"),
    voice: () => import("./voice/patterns--realtime-updates.json"),
  },
  "patterns/dealing-with-contention": {
    minutes: 3,
    load: () => import("./scripts/dealing-with-contention"),
    voice: () => import("./voice/patterns--dealing-with-contention.json"),
  },
  "patterns/multi-step-processes": {
    minutes: 3,
    load: () => import("./scripts/multi-step-processes"),
    voice: () => import("./voice/patterns--multi-step-processes.json"),
  },
  "patterns/scaling-reads": {
    minutes: 3,
    load: () => import("./scripts/scaling-reads"),
    voice: () => import("./voice/patterns--scaling-reads.json"),
  },
  "patterns/scaling-writes": {
    minutes: 3,
    load: () => import("./scripts/scaling-writes"),
    voice: () => import("./voice/patterns--scaling-writes.json"),
  },
  "patterns/large-blobs": {
    minutes: 3,
    load: () => import("./scripts/large-blobs"),
    voice: () => import("./voice/patterns--large-blobs.json"),
  },
  "patterns/long-running-tasks": {
    minutes: 3,
    load: () => import("./scripts/long-running-tasks"),
    voice: () => import("./voice/patterns--long-running-tasks.json"),
  },
  "fundamentals/interview-framework": {
    minutes: 3,
    load: () => import("./scripts/interview-framework"),
    voice: () => import("./voice/fundamentals--interview-framework.json"),
  },
  "fundamentals/back-of-envelope": {
    minutes: 3,
    load: () => import("./scripts/back-of-envelope"),
    voice: () => import("./voice/fundamentals--back-of-envelope.json"),
  },
  "fundamentals/scalability-availability": {
    minutes: 3,
    load: () => import("./scripts/scalability-availability"),
    voice: () => import("./voice/fundamentals--scalability-availability.json"),
  },
  "fundamentals/databases-storage": {
    minutes: 2,
    load: () => import("./scripts/databases-storage"),
    voice: () => import("./voice/fundamentals--databases-storage.json"),
  },
  "fundamentals/distributed-transactions": {
    minutes: 3,
    load: () => import("./scripts/distributed-transactions"),
    voice: () => import("./voice/fundamentals--distributed-transactions.json"),
  },
  "fundamentals/consensus-coordination": {
    minutes: 3,
    load: () => import("./scripts/consensus-coordination"),
    voice: () => import("./voice/fundamentals--consensus-coordination.json"),
  },
  "fundamentals/api-design": {
    minutes: 3,
    load: () => import("./scripts/api-design"),
    voice: () => import("./voice/fundamentals--api-design.json"),
  },
  "fundamentals/observability": {
    minutes: 3,
    load: () => import("./scripts/observability"),
    voice: () => import("./voice/fundamentals--observability.json"),
  },
  "fundamentals/security-multitenancy": {
    minutes: 3,
    load: () => import("./scripts/security-multitenancy"),
    voice: () => import("./voice/fundamentals--security-multitenancy.json"),
  },
  "fundamentals/multi-region": {
    minutes: 3,
    load: () => import("./scripts/multi-region"),
    voice: () => import("./voice/fundamentals--multi-region.json"),
  },
};
