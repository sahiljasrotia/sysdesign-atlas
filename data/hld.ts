import { Topic } from "@/lib/types";

export const hld: Topic[] = [
  {
    slug: "url-shortener",
    title: "URL Shortener",
    level: "Core",
    minutes: 15,
    summary: "Classic warm-up: ID generation, read-heavy caching, redirects, analytics pipeline and abuse prevention.",
    tags: ["id-generation", "cache", "read-heavy"],
    diagram: `Client ──► CDN/Edge ──► API (stateless) ──► Redis (code→url)
                              │                  │ miss
                              │                  ▼
                              │            KV store (DynamoDB/Cassandra)
                              └──► Kafka (click events) ──► Flink ──► ClickHouse`,
    sections: [
      { h: "Requirements & numbers", items: ["100M new URLs/month (~40 writes/s), 100:1 read ratio (~4K reads/s, peaks 20K).", "5 years × 1.2B × 500 B ≈ **3 TB**. 7-char base62 = 3.5 trillion codes."] },
      {
        h: "Key design decisions",
        items: [
          "**ID generation**: counter ranges handed out by a coordinator (each node gets a block of 10K IDs) → base62. Or Snowflake ID. Avoid hash+collision checks at scale.",
          "Non-guessable codes: encrypt/shuffle counter (e.g. Feistel) so codes aren't sequential.",
          "**301 vs 302**: 301 is cached by browsers (less load, lost analytics); 302 for tracking.",
          "Cache hot codes in Redis + CDN edge redirect; KV store keyed by code.",
          "Click analytics async via Kafka; never on the redirect critical path.",
          "Abuse: malware URL scanning, rate limits per user, custom alias reservation.",
        ],
      },
    ],
    questions: ["How do you support custom aliases and expiry?", "How do you avoid ID collisions across regions?"],
    staff: ["Discusses multi-region read path with edge KV and a single-writer ID allocator per region."],
  },
  {
    slug: "news-feed",
    title: "Social News Feed",
    level: "Advanced",
    minutes: 20,
    summary: "Fan-out on write vs read, hybrid for celebrities, ranking, pagination, and feed storage.",
    tags: ["fan-out", "ranking", "timeline"],
    diagram: `Post ──► Post Service ──► Posts DB
               │
               └──► Fan-out workers (Kafka) ──► Feed cache per user (Redis sorted set, top ~800 ids)
Read: Feed Service ─► merge(user feed cache, pull celebrity posts) ─► Ranker (ML) ─► hydrate posts/users`,
    sections: [
      {
        h: "Core trade-off",
        items: [
          "**Push (fan-out on write)** — precompute timelines; fast reads; expensive for users with millions of followers.",
          "**Pull (fan-out on read)** — compute at read; cheap writes, slow reads.",
          "**Hybrid** — push for normal users, pull for celebrities (> ~10K followers) and merge at read time.",
          "Skip fan-out to inactive users; rebuild their feed lazily on login.",
        ],
      },
      {
        h: "Ranking & serving",
        items: [
          "Candidate generation (following, groups, recommendations) → lightweight scorer → heavy ranker → re-ranking for diversity/integrity.",
          "Cursor pagination using (score, postId); dedupe seen items.",
          "Hydration from post/user caches with batch multi-get.",
        ],
      },
    ],
    questions: ["A celebrity with 100M followers posts — what happens?", "How do you insert ads into the feed?"],
    staff: ["Separates feed infra (retrieval/storage) from ranking platform so ML teams can iterate independently."],
  },
  {
    slug: "chat-system",
    title: "Real-time Chat / Messaging",
    level: "Advanced",
    minutes: 20,
    summary: "WebSocket gateways, message ordering, delivery receipts, offline sync, group chat fan-out and presence.",
    tags: ["websocket", "real-time", "ordering"],
    diagram: `Client ◄─WS─► Gateway (conn registry: userId→gatewayId in Redis)
                 │
                 ▼
           Chat Service ──► Message store (Cassandra: partition=conversationId, cluster=msgSeq)
                 │
                 ├──► Router ──► recipient's Gateway ──► push to device
                 └──► Push notif service (APNs/FCM) if offline`,
    sections: [
      {
        h: "Key design decisions",
        items: [
          "Persistent connections on **stateless-ish gateways**; a session registry maps user→gateway.",
          "Per-conversation **monotonic sequence number** for ordering; client dedupes by clientMsgId.",
          "Delivery states: sent → delivered → read, acked back through the same path.",
          "Offline: device sync by `lastSeenSeq` per conversation; push notification to wake.",
          "Group chat: fan-out on write for small groups; for large channels, fan-out on read.",
          "Presence: heartbeats with TTL in Redis; publish changes only to interested friends (lazy).",
          "E2E encryption (Signal protocol) means server only routes ciphertext; multi-device complicates key management.",
        ],
      },
    ],
    questions: ["How do you handle 50M concurrent connections?", "How do you sync messages across multiple devices?"],
  },
  {
    slug: "ride-hailing",
    title: "Ride Hailing / Proximity Service",
    level: "Advanced",
    minutes: 20,
    summary: "Geospatial indexing (geohash, H3, quadtree), high-frequency location updates, matching and surge pricing.",
    tags: ["geospatial", "matching", "real-time"],
    sections: [
      {
        h: "Location pipeline",
        items: [
          "Drivers send location every ~4 s → 1M drivers = **250K writes/s**. Keep in memory (Redis GEO / custom in-memory grid), not in the primary DB.",
          "Index by **H3 hexagons** or geohash cells; query neighboring cells for nearby drivers.",
          "Shard the geo index by city/region; cities are natural cells.",
        ],
      },
      {
        h: "Matching & trips",
        items: [
          "Matching service scores candidates by ETA (routing engine), not straight-line distance.",
          "Offer to one driver at a time with timeout, or batch matching every few seconds for global optimality.",
          "Trip state machine stored durably (requested → accepted → arrived → in_progress → completed); idempotent transitions.",
          "Surge pricing: supply/demand per cell computed with stream processing.",
        ],
      },
    ],
    questions: ["Geohash vs quadtree vs H3?", "How do you prevent two riders being matched to the same driver?"],
  },
  {
    slug: "video-streaming",
    title: "Video Streaming Platform",
    level: "Advanced",
    minutes: 18,
    summary: "Upload, transcoding DAG, adaptive bitrate (HLS/DASH), CDN strategy and view counting at scale.",
    tags: ["cdn", "media", "pipeline"],
    diagram: `Upload (resumable, presigned S3) ─► Transcode DAG (split → encode N renditions → package HLS/DASH)
   ─► Object storage ─► CDN / Open Connect-style edge caches ─► Player (ABR)
Metadata DB + Search index; view events ─► Kafka ─► aggregation`,
    sections: [
      {
        h: "Key decisions",
        items: [
          "Chunked resumable upload directly to object storage via presigned URLs.",
          "Transcoding as a **DAG of parallel jobs** on chunked segments; GPU/ASIC encoders for cost.",
          "Adaptive bitrate: multiple renditions; player switches by bandwidth.",
          "Popular content pre-positioned at edge; long tail served from regional origin.",
          "View counts: approximate in real time (sharded counters), exact in batch.",
        ],
      },
    ],
    questions: ["How do you reduce CDN cost by 30%?", "How would you support live streaming with <5s latency?"],
  },
  {
    slug: "notification-system",
    title: "Notification System",
    level: "Core",
    minutes: 14,
    summary: "Multi-channel (push, email, SMS, in-app), templating, user preferences, priority queues, dedupe and retries.",
    tags: ["async", "queue", "fan-out"],
    sections: [
      {
        h: "Design",
        items: [
          "API → validation + preference check (opt-outs, quiet hours) → per-channel queues → channel workers → providers (APNs, FCM, SES, Twilio).",
          "**Priority lanes**: OTPs/transactional never wait behind marketing campaigns.",
          "Idempotency key per notification; dedupe window in Redis.",
          "Retries with backoff; provider failover; DLQ.",
          "Campaign fan-out to 100M users: batch, throttle per provider rate limits, schedule by timezone.",
          "Tracking: delivered/opened/clicked events back into analytics.",
        ],
      },
    ],
    questions: ["How do you guarantee OTP delivery latency under a marketing blast?"],
  },
  {
    slug: "payment-system",
    title: "Payment System & Ledger",
    level: "Staff+",
    minutes: 22,
    summary: "Payment orchestration, PSP integration, double-entry ledger, idempotency, reconciliation and exactly-once money movement.",
    tags: ["payments", "ledger", "consistency", "idempotency"],
    diagram: `Checkout ─► Payment Service (idempotency key) ─► Payment state machine (DB)
                   │                                   │
                   ▼                                   ▼
             PSP adapter (Stripe/Adyen) ◄── webhooks ── Ledger (double-entry, append-only)
                                                       │
                                     Daily reconciliation vs PSP settlement files`,
    sections: [
      {
        h: "Correctness first",
        items: [
          "**Idempotency keys** at every boundary: client → payment service → PSP.",
          "Payment as a **state machine** (created → authorized → captured → settled / failed / refunded) with persisted transitions.",
          "**Double-entry ledger**: every movement is balanced debit + credit entries; immutable; balances derived.",
          "Unknown outcomes (timeout from PSP): mark `PENDING`, query status / await webhook; never blindly retry a charge without the same idempotency key.",
          "**Reconciliation** jobs compare internal ledger with PSP and bank settlement files; discrepancies go to ops queue.",
          "Strong consistency (serializable or single-writer per account); shard ledger by account id.",
        ],
      },
      {
        h: "Compliance & ops",
        items: ["PCI DSS scope reduction via tokenization (never store PAN).", "Audit logs, four-eyes approvals for manual adjustments, fraud scoring before authorization."],
      },
    ],
    questions: ["The PSP call times out — did the charge happen?", "How do you design wallet balance updates under high concurrency?"],
    staff: ["Talks about reconciliation as a first-class product, financial reporting, and a migration plan between PSPs."],
  },
  {
    slug: "typeahead",
    title: "Search Autocomplete / Typeahead",
    level: "Core",
    minutes: 12,
    summary: "Trie with top-K precomputation, offline aggregation, low-latency serving and personalization.",
    tags: ["trie", "search", "low-latency"],
    sections: [
      {
        h: "Design",
        items: [
          "Offline: aggregate query logs (Spark) weekly/daily → build trie with **top-K suggestions cached at each node**.",
          "Serve from in-memory trie shards (by prefix) or a KV of prefix → top-K list.",
          "Real-time trending: streaming counts with decay merged in at serving time.",
          "Client debouncing (~100 ms), browser caching of prefixes, CDN for short prefixes.",
          "Filtering: blocklist for unsafe terms; personalization re-ranks with user history.",
        ],
      },
    ],
    questions: ["How do you update suggestions in near real time for breaking news?"],
  },
  {
    slug: "web-crawler",
    title: "Distributed Web Crawler",
    level: "Advanced",
    minutes: 15,
    summary: "URL frontier, politeness, dedupe with Bloom filters/simhash, and crawling billions of pages.",
    tags: ["crawler", "bloom-filter", "queue"],
    sections: [
      {
        h: "Design",
        items: [
          "**URL frontier**: priority queues (importance) + per-host queues (politeness, robots.txt, crawl-delay).",
          "Fetchers with async I/O, DNS cache; parse → extract links → normalize → dedupe (Bloom filter on URL hash).",
          "Content dedupe via **SimHash/MinHash** near-duplicate detection.",
          "Store raw pages in object storage; metadata in Bigtable-style store.",
          "Recrawl scheduling by change frequency; trap detection (infinite calendars).",
        ],
      },
    ],
    questions: ["How do you crawl 1B pages in a week?", "How do you avoid overloading a small website?"],
  },
  {
    slug: "job-scheduler",
    title: "Distributed Job Scheduler",
    level: "Advanced",
    minutes: 15,
    summary: "Cron at scale: time-bucketed storage, leasing, at-least-once execution, retries and fairness.",
    tags: ["scheduler", "leases", "workflow"],
    sections: [
      {
        h: "Design",
        items: [
          "Jobs stored with `next_run_at`; partitioned into **time buckets** (e.g. minute) and shards.",
          "Scheduler nodes own shards (via etcd leases), poll due jobs, enqueue to a work queue.",
          "Workers claim with **visibility timeout / lease**; heartbeats extend lease; idempotent job handlers.",
          "Retries with backoff, max attempts, DLQ; per-tenant concurrency limits for fairness.",
          "For complex multi-step flows use a durable workflow engine (Temporal).",
        ],
      },
    ],
    questions: ["How do you make sure a job isn't executed twice by two schedulers?"],
  },
  {
    slug: "collaborative-editor",
    title: "Collaborative Document Editor",
    level: "Staff+",
    minutes: 18,
    summary: "OT vs CRDTs, real-time sync, presence, offline editing, versioning and snapshotting.",
    tags: ["crdt", "ot", "real-time"],
    sections: [
      {
        h: "Design",
        items: [
          "**OT** — central server transforms concurrent ops; proven (Google Docs), needs a central sequencer per doc.",
          "**CRDT** (Yjs, Automerge) — merge without coordination; great for offline/P2P; metadata overhead.",
          "One **document session owner** (sticky routing by docId) holds in-memory state, broadcasts ops over WebSocket.",
          "Persist op log + periodic snapshots; compaction.",
          "Presence/cursors are ephemeral — don't persist them.",
          "Permissions checked at session join and on each op batch.",
        ],
      },
    ],
    questions: ["How do you handle a user editing offline for 2 days?", "What happens when the session owner node dies?"],
  },
  {
    slug: "ticket-booking",
    title: "Ticket Booking (High Contention)",
    level: "Advanced",
    minutes: 15,
    summary: "Seat holds, preventing double-booking, virtual waiting rooms and flash-sale traffic.",
    tags: ["concurrency", "inventory", "flash-sale"],
    sections: [
      {
        h: "Design",
        items: [
          "Seat **hold with TTL** (e.g. 10 min) via conditional update: `UPDATE seats SET status='HELD', hold_until=... WHERE id=? AND status='AVAILABLE'`.",
          "Optimistic concurrency (version column) or Redis atomic ops for hot events, with DB as source of truth.",
          "**Virtual waiting room** — token-gated admission at a controlled rate during on-sale.",
          "Payment completes → confirm booking; expired holds released by sweeper or TTL keys.",
          "Pre-scale and pre-warm caches for known on-sale times.",
        ],
      },
    ],
    questions: ["10M users hit 'buy' for 50K seats at once — what happens?"],
  },
  {
    slug: "metrics-monitoring",
    title: "Metrics & Monitoring System",
    level: "Advanced",
    minutes: 15,
    summary: "Time-series ingestion, storage compression, downsampling, querying and alerting at millions of samples/sec.",
    tags: ["time-series", "observability"],
    sections: [
      {
        h: "Design",
        items: [
          "Agents push (or Prometheus pull) → ingestion gateway → Kafka → TSDB writers.",
          "TSDB: series id = metric + labels; **Gorilla compression** (delta-of-delta timestamps, XOR floats).",
          "Downsample older data (raw 15 d → 1 min 90 d → 1 h 2 y).",
          "Cardinality limits per tenant — the #1 operational risk.",
          "Alerting engine evaluates rules on a schedule; dedupe/route via Alertmanager-like service.",
        ],
      },
    ],
    questions: ["How do you protect the system from a team emitting a userId label?"],
  },
];
