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
  "hld/video-streaming": {
    minutes: 3,
    load: () => import("./scripts/video-streaming"),
    voice: () => import("./voice/hld--video-streaming.json"),
  },
  "hld/payment-system": {
    minutes: 4,
    load: () => import("./scripts/payment-system"),
    voice: () => import("./voice/hld--payment-system.json"),
  },
  "hld/web-crawler": {
    minutes: 3,
    load: () => import("./scripts/web-crawler"),
    voice: () => import("./voice/hld--web-crawler.json"),
  },
  "hld/job-scheduler": {
    minutes: 3,
    load: () => import("./scripts/job-scheduler"),
    voice: () => import("./voice/hld--job-scheduler.json"),
  },
  "hld/collaborative-editor": {
    minutes: 3,
    load: () => import("./scripts/collaborative-editor"),
    voice: () => import("./voice/hld--collaborative-editor.json"),
  },
  "hld/live-sports-streaming": {
    minutes: 3,
    load: () => import("./scripts/live-sports-streaming"),
    voice: () => import("./voice/hld--live-sports-streaming.json"),
  },
  "hld/dropbox": {
    minutes: 3,
    load: () => import("./scripts/dropbox"),
    voice: () => import("./voice/hld--dropbox.json"),
  },
  "hld/top-k": {
    minutes: 3,
    load: () => import("./scripts/top-k"),
    voice: () => import("./voice/hld--top-k.json"),
  },
  "hld/ad-click-aggregator": {
    minutes: 3,
    load: () => import("./scripts/ad-click-aggregator"),
    voice: () => import("./voice/hld--ad-click-aggregator.json"),
  },
  "hld/live-comments": {
    minutes: 3,
    load: () => import("./scripts/live-comments"),
    voice: () => import("./voice/hld--live-comments.json"),
  },
  "hld/yelp-nearby": {
    minutes: 3,
    load: () => import("./scripts/yelp-nearby"),
    voice: () => import("./voice/hld--yelp-nearby.json"),
  },
  "hld/chatgpt": {
    minutes: 3,
    load: () => import("./scripts/chatgpt"),
    voice: () => import("./voice/hld--chatgpt.json"),
  },
  "hld/metrics-monitoring": {
    minutes: 3,
    load: () => import("./scripts/metrics-monitoring"),
    voice: () => import("./voice/hld--metrics-monitoring.json"),
  },
  "hld/zero-downtime-db-migration": {
    minutes: 3,
    load: () => import("./scripts/zero-downtime-db-migration"),
    voice: () => import("./voice/hld--zero-downtime-db-migration.json"),
  },
  "hld/online-schema-change": {
    minutes: 3,
    load: () => import("./scripts/online-schema-change"),
    voice: () => import("./voice/hld--online-schema-change.json"),
  },
  "hld/live-resharding": {
    minutes: 3,
    load: () => import("./scripts/live-resharding"),
    voice: () => import("./voice/hld--live-resharding.json"),
  },
  "hld/monolith-to-microservices": {
    minutes: 3,
    load: () => import("./scripts/monolith-to-microservices"),
    voice: () => import("./voice/hld--monolith-to-microservices.json"),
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
  "deep-dives/kafka": {
    minutes: 3,
    load: () => import("./scripts/kafka"),
    voice: () => import("./voice/deep-dives--kafka.json"),
  },
  "deep-dives/redis": {
    minutes: 3,
    load: () => import("./scripts/redis"),
    voice: () => import("./voice/deep-dives--redis.json"),
  },
  "deep-dives/cassandra": {
    minutes: 3,
    load: () => import("./scripts/cassandra"),
    voice: () => import("./voice/deep-dives--cassandra.json"),
  },
  "deep-dives/dynamodb": {
    minutes: 3,
    load: () => import("./scripts/dynamodb"),
    voice: () => import("./voice/deep-dives--dynamodb.json"),
  },
  "deep-dives/postgres": {
    minutes: 3,
    load: () => import("./scripts/postgres"),
    voice: () => import("./voice/deep-dives--postgres.json"),
  },
  "deep-dives/elasticsearch": {
    minutes: 3,
    load: () => import("./scripts/elasticsearch"),
    voice: () => import("./voice/deep-dives--elasticsearch.json"),
  },
  "deep-dives/zookeeper": {
    minutes: 3,
    load: () => import("./scripts/zookeeper"),
    voice: () => import("./voice/deep-dives--zookeeper.json"),
  },
  "deep-dives/flink": {
    minutes: 3,
    load: () => import("./scripts/flink"),
    voice: () => import("./voice/deep-dives--flink.json"),
  },
  "deep-dives/temporal": {
    minutes: 3,
    load: () => import("./scripts/temporal"),
    voice: () => import("./voice/deep-dives--temporal.json"),
  },
  "deep-dives/api-gateway": {
    minutes: 3,
    load: () => import("./scripts/api-gateway"),
    voice: () => import("./voice/deep-dives--api-gateway.json"),
  },
  "deep-dives/cdc": {
    minutes: 3,
    load: () => import("./scripts/cdc"),
    voice: () => import("./voice/deep-dives--cdc.json"),
  },
  "deep-dives/vector-databases": {
    minutes: 3,
    load: () => import("./scripts/vector-databases"),
    voice: () => import("./voice/deep-dives--vector-databases.json"),
  },
  "deep-dives/probabilistic-structures": {
    minutes: 3,
    load: () => import("./scripts/probabilistic-structures"),
    voice: () => import("./voice/deep-dives--probabilistic-structures.json"),
  },
  "deep-dives/geo-search": {
    minutes: 3,
    load: () => import("./scripts/geo-search"),
    voice: () => import("./voice/deep-dives--geo-search.json"),
  },
  "deep-dives/storage-engines": {
    minutes: 3,
    load: () => import("./scripts/storage-engines"),
    voice: () => import("./voice/deep-dives--storage-engines.json"),
  },
  "deep-dives/mvcc-isolation": {
    minutes: 3,
    load: () => import("./scripts/mvcc-isolation"),
    voice: () => import("./voice/deep-dives--mvcc-isolation.json"),
  },
  "deep-dives/indexing-query-planning": {
    minutes: 3,
    load: () => import("./scripts/indexing-query-planning"),
    voice: () => import("./voice/deep-dives--indexing-query-planning.json"),
  },
  "deep-dives/log-structured-storage": {
    minutes: 3,
    load: () => import("./scripts/log-structured-storage"),
    voice: () => import("./voice/deep-dives--log-structured-storage.json"),
  },
  "hld/object-storage": {
    minutes: 3,
    load: () => import("./scripts/object-storage"),
    voice: () => import("./voice/hld--object-storage.json"),
  },
  "hld/photo-sharing": {
    minutes: 3,
    load: () => import("./scripts/photo-sharing"),
    voice: () => import("./voice/hld--photo-sharing.json"),
  },
  "hld/flash-sale": {
    minutes: 2,
    load: () => import("./scripts/flash-sale"),
    voice: () => import("./voice/hld--flash-sale.json"),
  },
  "hld/search-service": {
    minutes: 2,
    load: () => import("./scripts/search-service"),
    voice: () => import("./voice/hld--search-service.json"),
  },
  "hld/image-cdn": {
    minutes: 2,
    load: () => import("./scripts/image-cdn"),
    voice: () => import("./voice/hld--image-cdn.json"),
  },
  "fundamentals/retries-backpressure": {
    minutes: 2,
    load: () => import("./scripts/retries-backpressure"),
    voice: () => import("./voice/fundamentals--retries-backpressure.json"),
  },
  "fundamentals/backups-recovery": {
    minutes: 2,
    load: () => import("./scripts/backups-recovery"),
    voice: () => import("./voice/fundamentals--backups-recovery.json"),
  },
  "fundamentals/data-modeling": {
    minutes: 2,
    load: () => import("./scripts/data-modeling"),
    voice: () => import("./voice/fundamentals--data-modeling.json"),
  },
  "fundamentals/gossip-dht": {
    minutes: 2,
    load: () => import("./scripts/gossip-dht"),
    voice: () => import("./voice/fundamentals--gossip-dht.json"),
  },
  "fundamentals/geofencing": {
    minutes: 2,
    load: () => import("./scripts/geofencing"),
    voice: () => import("./voice/fundamentals--geofencing.json"),
  },
  "fundamentals/percentiles-sampling": {
    minutes: 2,
    load: () => import("./scripts/percentiles-sampling"),
    voice: () => import("./voice/fundamentals--percentiles-sampling.json"),
  },
  "ai-system-design/fde-role-interview": {
    minutes: 4,
    load: () => import("./scripts/fde-role-interview"),
    voice: () => import("./voice/ai-system-design--fde-role-interview.json"),
  },
  "ai-system-design/fde-problem-decomposition": {
    minutes: 4,
    load: () => import("./scripts/fde-problem-decomposition"),
    voice: () => import("./voice/ai-system-design--fde-problem-decomposition.json"),
  },
  "ai-system-design/fde-enterprise-integration": {
    minutes: 4,
    load: () => import("./scripts/fde-enterprise-integration"),
    voice: () => import("./voice/ai-system-design--fde-enterprise-integration.json"),
  },
  "ai-system-design/fde-customer-environment": {
    minutes: 4,
    load: () => import("./scripts/fde-customer-environment"),
    voice: () => import("./voice/ai-system-design--fde-customer-environment.json"),
  },
  "ai-system-design/fde-pilot-to-production": {
    minutes: 4,
    load: () => import("./scripts/fde-pilot-to-production"),
    voice: () => import("./voice/ai-system-design--fde-pilot-to-production.json"),
  },
  "ai-system-design/fde-case-bank-assistant": {
    minutes: 4,
    load: () => import("./scripts/fde-case-bank-assistant"),
    voice: () => import("./voice/ai-system-design--fde-case-bank-assistant.json"),
  },
};
