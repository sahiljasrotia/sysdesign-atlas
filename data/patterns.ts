import { Topic } from "@/lib/types";

/** Cross-cutting patterns that recur across system design problems. */
export const patterns: Topic[] = [
  {
    slug: "realtime-updates",
    title: "Real-time Updates",
    level: "Advanced",
    minutes: 15,
    summary: "Getting server-side changes to clients fast: polling, long polling, SSE, WebSockets, and the pub/sub layer that routes each update to the right connection.",
    tags: ["websocket", "sse", "pub-sub", "pattern"],
    sections: [
      { h: "Client ↔ server mechanisms", items: [
        "**Short polling**: simplest, works everywhere, but wastes requests and adds up to one interval of latency.",
        "**Long polling**: server holds the request until data arrives; good fallback, one request per update.",
        "**SSE**: one long HTTP response streaming events server → client; auto-reconnect; perfect for feeds, notifications, LLM tokens.",
        "**WebSocket**: full-duplex; needed for chat, collaboration, games. Stateful connections complicate load balancing and deploys.",
      ] },
      { h: "Server-side fan-out", items: [
        "Connection servers keep a map userId → socket; a **pub/sub layer** (Redis pub/sub, Kafka, NATS) routes updates to whichever server holds the user.",
        "Consistent hashing of users to connection servers reduces fan-out; a connection registry (Redis) tells producers where to send.",
        "Plan for reconnect storms after deploys: jittered reconnects, resume tokens / last-event-id.",
      ] },
      { h: "Choosing", items: [
        "Low frequency + many clients → polling or SSE. Two-way interactive → WebSocket. Mobile background → push notifications (APNs/FCM).",
        "Hot topics (a live event with millions of viewers): fan-out on read via CDN-cached snapshots plus sampled pushes.",
      ] },
    ],
    questions: ["Design live comments for a stream with 5M viewers.", "How do you deliver a message to a user connected to one of 500 WebSocket servers?"],
  },
  {
    slug: "dealing-with-contention",
    title: "Dealing with Contention",
    level: "Advanced",
    minutes: 15,
    summary: "Many users competing for the same resource (the last ticket, a hot inventory row, a bank balance). Pessimistic locks, optimistic concurrency, atomic ops, reservations and queues.",
    tags: ["concurrency", "locking", "inventory", "pattern"],
    sections: [
      { h: "Single database", items: [
        "**Atomic conditional updates**: `UPDATE seats SET held_by = :u WHERE id = :s AND held_by IS NULL` is the simplest correct answer.",
        "**Pessimistic**: `SELECT … FOR UPDATE` (or SKIP LOCKED for work queues). **Optimistic**: version column, retry on conflict.",
        "**Serializable isolation** for invariants spanning rows (write skew). See the Postgres lab.",
      ] },
      { h: "At scale", items: [
        "**Reservations with TTL** (hold for 10 min, then confirm or release): separate the scarce resource from slow payment.",
        "**Queue / single writer per key**: serialize all operations for one hot entity through a partition (Kafka key, actor).",
        "**Split the hot row**: inventory buckets (100 units in 10 rows of 10), counters sharded and summed.",
        "**Virtual waiting rooms** to admit users at the rate the system can handle.",
        "Distributed locks only with fencing; prefer the database's own guarantees.",
      ] },
    ],
    questions: ["10M users try to buy 50K concert tickets at 10:00. Walk through your design.", "How do you prevent overselling inventory across two warehouses?"],
  },
  {
    slug: "multi-step-processes",
    title: "Multi-step Processes",
    level: "Advanced",
    minutes: 12,
    summary: "Business flows spanning several services and minutes-to-days of time: orchestration vs choreography, sagas, durable workflows and idempotency.",
    tags: ["saga", "workflow", "orchestration", "pattern"],
    sections: [
      { h: "Options", items: [
        "**Choreography**: services react to each other's events. Loosely coupled, but the flow is implicit and hard to debug.",
        "**Orchestration**: a coordinator drives the steps. Explicit flow, one place for retries, timeouts and compensations.",
        "**Durable workflow engines** (Temporal, Step Functions) persist progress so crashes resume exactly where they stopped. Try the Temporal playground.",
      ] },
      { h: "Correctness", items: [
        "Every step **idempotent** (idempotency keys); every side effect has a **compensation** (saga).",
        "Use the transactional outbox / CDC so state changes and events can't diverge.",
        "Model states explicitly (PENDING → CHARGED → SHIPPED …) and make transitions conditional.",
      ] },
    ],
    questions: ["Design order checkout across inventory, payment and shipping.", "What happens if a compensation itself fails?"],
  },
  {
    slug: "scaling-reads",
    title: "Scaling Reads",
    level: "Core",
    minutes: 12,
    summary: "Most systems are read-heavy. The ladder from indexes to caches, replicas, denormalized read models and CDNs, and the consistency each step costs.",
    tags: ["cache", "replicas", "cdn", "pattern"],
    sections: [
      { h: "The ladder", items: [
        "**Optimize queries**: indexes, covering indexes, avoid N+1, pagination.",
        "**Cache**: in-process L1 → Redis/Memcached (cache-aside) → CDN for static and cacheable API responses.",
        "**Read replicas**: scale reads horizontally; handle replica lag (read-your-writes routing).",
        "**Denormalize / precompute**: materialized views, read models built via CDC, fan-out on write for feeds.",
        "**Search / analytics stores** for query shapes the primary DB is bad at.",
      ] },
      { h: "Hot spots", items: [
        "A single hot key defeats sharding: local caching, key replication, request coalescing. See the Redis playground.",
        "Thundering herds on expiry: single-flight, jittered TTLs, stale-while-revalidate.",
      ] },
    ],
    questions: ["Your product page gets 1M reads/s for one item during a sale. What do you do?"],
  },
  {
    slug: "scaling-writes",
    title: "Scaling Writes",
    level: "Advanced",
    minutes: 12,
    summary: "When one primary can't absorb the writes: batching, async buffering, partitioning/sharding, write-optimized storage and reducing what you write.",
    tags: ["sharding", "partitioning", "batching", "pattern"],
    sections: [
      { h: "Techniques", items: [
        "**Vertical first**: bigger box, faster disks, fewer indexes, batch inserts.",
        "**Buffer with a queue/log** (Kafka) to absorb spikes and write in batches downstream.",
        "**Partition / shard** by a high-cardinality key that matches access patterns; avoid cross-shard transactions.",
        "**Write-optimized engines** (LSM: Cassandra, RocksDB, DynamoDB) for append-heavy workloads.",
        "**Write less**: aggregate before writing (counts per minute instead of per event), sample, compress, TTL old data.",
      ] },
      { h: "Hot keys and limits", items: [
        "Per-partition limits (DynamoDB ~1,000 WCU per key): write sharding with suffixes, then merge on read. See the DynamoDB playground.",
        "Counters: shard them or use CRDT/approximate counts.",
      ] },
    ],
    questions: ["Ingest 1M metric samples per second.", "Design a like counter for a post getting 100K likes/s."],
  },
  {
    slug: "large-blobs",
    title: "Handling Large Blobs",
    level: "Core",
    minutes: 10,
    summary: "Uploading and serving big files (videos, images, documents) without routing bytes through your app servers: presigned URLs, multipart/resumable uploads, CDNs and metadata consistency.",
    tags: ["s3", "upload", "cdn", "pattern"],
    sections: [
      { h: "Upload", items: [
        "Client asks the API for a **presigned URL**, then uploads **directly to object storage** (S3/GCS). App servers never touch the bytes.",
        "**Multipart / resumable** uploads (5–100 MB parts, in parallel) survive flaky networks; retry only failed parts.",
        "Track state in a metadata DB (PENDING → UPLOADED → PROCESSED); confirm via storage event notification, not only the client's word.",
        "Post-processing (thumbnails, transcoding, virus scan) runs async off the storage event.",
      ] },
      { h: "Download", items: [
        "Serve via a **CDN** with signed URLs / cookies for private content; range requests for video seeking.",
        "Content-addressed keys (hash) give dedup and immutable caching.",
      ] },
    ],
    questions: ["Design Dropbox-style file upload with resume and dedup.", "How do you keep the metadata DB and S3 consistent?"],
  },
  {
    slug: "long-running-tasks",
    title: "Long-running Tasks",
    level: "Core",
    minutes: 10,
    summary: "Work that takes seconds to hours (reports, video processing, LLM batch jobs) moves off the request path into queues and workers, with status tracking and safe retries.",
    tags: ["queue", "workers", "async", "pattern"],
    sections: [
      { h: "Shape", items: [
        "API validates and enqueues a job, returns **202 Accepted + job id** immediately.",
        "Workers pull from the queue, update a **status store**, and write results to storage.",
        "Clients learn about completion by polling the status endpoint, SSE/WebSocket, or a webhook / email.",
      ] },
      { h: "Reliability", items: [
        "Visibility timeouts / leases + heartbeats for long jobs; idempotent handlers (jobs will run twice).",
        "Retries with backoff, max attempts, dead-letter queue, and alerting.",
        "Priorities and per-tenant fairness (separate queues or weighted scheduling); autoscale workers on queue depth.",
        "Multi-step or very long jobs → a workflow engine (Temporal) instead of a bare queue.",
      ] },
    ],
    questions: ["Design 'export my data' for 10M users.", "How do you cancel a job that's already running?"],
  },
];
