import { Guide } from "@/lib/types";

export const patternGuides: Record<string, Guide> = {
  "patterns/realtime-updates": {
    intro: [
      "Many products need the server to tell the client that something changed: a new chat message, a price update, a teammate's cursor, a delivery driver's location. This pattern is about choosing the right **delivery mechanism** to the client and the right **routing mechanism** inside your backend.",
      "Options range from simple **polling**, to **long polling**, **Server-Sent Events (SSE)** and **WebSockets**. Behind them, a pub/sub layer (Redis Pub/Sub, Kafka, or a dedicated service) routes updates to whichever server holds each user's connection.",
    ],
    analogy:
      "Polling is like repeatedly asking \"are we there yet?\". Long polling is asking once and the driver only answers when you arrive. SSE is the driver giving a running commentary. WebSockets are a two-way walkie-talkie.",
    how: [
      "Pick the client protocol: **polling** for rare updates, **SSE** for server→client streams, **WebSockets** for two-way, high-frequency interaction.",
      "Clients connect to **real-time servers** that hold connections; a registry records which server holds which user or topic.",
      "When an update occurs, the producing service publishes it to a **pub/sub** channel.",
      "Real-time servers subscribed to that channel push it to their connected clients.",
      "On reconnect, clients fetch missed updates using the last event ID or sequence number.",
    ],
    example: {
      title: "choosing a mechanism",
      lines: [
        "Order status (changes a few times per hour) → polling every 30 s is fine and simplest.",
        "LLM token streaming or live scores → **SSE** (works over plain HTTP, auto-reconnect).",
        "Multiplayer game or collaborative editor → **WebSockets** (low-latency two-way).",
      ],
    },
    terms: [
      ["Polling", "The client asks for updates at fixed intervals."],
      ["Long polling", "The server holds the request open until there's an update or a timeout."],
      ["SSE", "A long-lived HTTP response streaming events to the client."],
      ["WebSocket", "A persistent, full-duplex connection."],
      ["Connection registry", "A map of which server holds each client's connection."],
    ],
    mistakes: [
      "WebSockets everywhere, even for rare one-way updates.",
      "No plan for missed messages during reconnects.",
      "Stateful connections without a strategy for deploys (drain and reconnect with jitter).",
    ],
    inPractice: [
      "Slack, Discord and WhatsApp use WebSockets; ChatGPT streams over SSE.",
      "Many dashboards just poll, which is often the right call.",
    ],
    takeaways: [
      "Pick the simplest mechanism that meets the latency and direction needs.",
      "Use pub/sub to route updates to the servers holding connections.",
      "Design for reconnects and missed events.",
    ],
  },

  "patterns/dealing-with-contention": {
    intro: [
      "**Contention** happens when many requests try to change the same thing at the same time: the last concert seat, a limited-stock product, a shared bank balance, a popular counter. Without care, you get double bookings, oversold stock or lost updates.",
      "The main tools are **pessimistic locking** (lock first, then change), **optimistic concurrency** (change only if nobody else did), **atomic operations** in the database, and for extreme hotspots, **queueing** or **sharding** the contended resource.",
    ],
    analogy:
      "Pessimistic locking is locking the bathroom door. Optimistic concurrency is walking into a shared document and, before saving, checking nobody changed it since you opened it. Queueing is taking a numbered ticket at the deli counter.",
    how: [
      "Identify the contended resource and how hot it really is (writes per second to one row/key).",
      "Low contention: **optimistic concurrency**, `UPDATE ... SET qty = qty - 1, version = version + 1 WHERE id = ? AND version = ?`; retry on conflict.",
      "High contention, short critical section: **pessimistic** `SELECT ... FOR UPDATE` within a transaction.",
      "Cross-service or cross-database: a **distributed lock** with lease and fencing token, or redesign so one service owns the resource.",
      "Extreme hotspots: serialize through a **queue**, or split the counter into N sub-counters and sum them.",
    ],
    example: {
      title: "flash sale: 1,000 units, 100,000 buyers",
      lines: [
        "Naive read-then-write: many buyers read qty = 1 at the same time → **oversold**.",
        "Atomic conditional update: `UPDATE stock SET qty = qty - 1 WHERE sku = ? AND qty > 0`; exactly 1,000 succeed.",
        "At 100K attempts/s on one row, even that saturates; pre-split inventory into 10 buckets of 100 or queue requests.",
      ],
    },
    terms: [
      ["Race condition", "A bug where the outcome depends on the timing of concurrent operations."],
      ["Optimistic concurrency", "Detecting conflicts at write time using versions, then retrying."],
      ["Pessimistic locking", "Acquiring a lock before reading and modifying data."],
      ["Lost update", "One write silently overwrites another concurrent write."],
      ["Fencing token", "A monotonically increasing number that rejects writes from stale lock holders."],
    ],
    mistakes: [
      "Checking a condition in application code and then writing without a condition or lock.",
      "Holding locks across slow network calls (payments, third-party APIs).",
      "Distributed locks without expiry or fencing.",
    ],
    inPractice: [
      "Ticketmaster seat holds, Amazon inventory reservations and bank transfers all rely on these techniques.",
      "DynamoDB conditional writes and Postgres `FOR UPDATE` are everyday tools.",
    ],
    takeaways: [
      "Let the database enforce invariants atomically.",
      "Optimistic for low contention, pessimistic for short high-contention sections.",
      "Queue or shard true hotspots.",
    ],
  },

  "patterns/multi-step-processes": {
    intro: [
      "Many business operations involve several steps across different services and long waits: place order → charge → ship → deliver; or onboarding → verify identity → approve. Any step can fail, time out or need a retry, and the process may last minutes or weeks.",
      "This pattern is about making such processes **reliable**: persisting progress, retrying safely, compensating when something fails and keeping visibility into where each instance is.",
    ],
    analogy:
      "It's like a relay race with a race official holding a clipboard. The official records every baton hand-off, so if a runner trips, they know exactly which leg to re-run, and if the race must be cancelled, they know which steps to undo.",
    how: [
      "Model the process as an explicit **state machine** or **workflow** with named steps.",
      "Persist progress after every step (workflow engine history or a state table).",
      "Make every step **idempotent** and retry with backoff and timeouts.",
      "Define **compensations** for steps that need undoing if later steps fail (the saga pattern).",
      "Use a workflow engine (Temporal, Step Functions) or event choreography with an outbox, and expose status for support teams.",
    ],
    example: {
      title: "food delivery order",
      lines: [
        "Steps: authorize payment → restaurant accepts (wait up to 5 min) → assign courier → pickup → deliver → capture payment.",
        "Restaurant doesn't respond in 5 min → compensation: void the authorization and notify the customer.",
        "A workflow engine keeps each order's state durable, so a deploy in the middle doesn't lose any orders.",
      ],
    },
    terms: [
      ["Workflow engine", "A system that durably runs multi-step processes with retries and timers."],
      ["State machine", "A model with explicit states and allowed transitions."],
      ["Saga", "A sequence of local transactions with compensating actions."],
      ["Compensation", "An action that semantically undoes a completed step."],
      ["Durable timer", "A wait that survives restarts, like \"retry in 24 hours\"."],
    ],
    mistakes: [
      "Chaining synchronous HTTP calls and hoping none fail.",
      "Keeping process state only in memory.",
      "No visibility: support can't answer \"where is my order?\".",
    ],
    inPractice: [
      "Uber, Netflix and Stripe orchestrate long-running flows with Temporal/Cadence.",
      "AWS Step Functions is common for serverless multi-step processes.",
    ],
    takeaways: [
      "Make the process explicit and persist every step.",
      "Idempotent steps + retries + compensations.",
      "Prefer a workflow engine over homemade cron-and-flags systems.",
    ],
  },

  "patterns/scaling-reads": {
    intro: [
      "Most systems read far more than they write, often 10:1 to 1000:1. Scaling reads means serving that volume quickly without overloading the primary database.",
      "The toolkit, roughly in order of how often you'll reach for it: **indexes and query tuning**, **caching** (in-process, distributed, CDN), **read replicas**, **denormalization / precomputed views**, and finally **sharding**.",
    ],
    analogy:
      "A popular library doesn't build a second library first. It puts bestsellers on a display table by the door (cache), makes photocopies for a reading room (replicas), and prepares summary sheets for common questions (precomputed views).",
    how: [
      "Optimize first: add the right **indexes**, remove N+1 queries, select only needed columns.",
      "Add **caching**: CDN for static and public content, Redis for hot objects, cache-aside with TTL + jitter.",
      "Add **read replicas** for read traffic that can tolerate slight staleness; route read-your-writes to the primary.",
      "**Denormalize** or precompute (materialized views, feed lists, counters) for expensive queries.",
      "**Shard** when the dataset or working set no longer fits on a single node.",
    ],
    example: {
      title: "a product page at 50K reads/s",
      lines: [
        "Primary database alone handles ~5K reads/s for this query → **10× overloaded**.",
        "CDN caches the static page shell, Redis caches product data (95% hit ratio) → 2.5K reads/s reach the DB.",
        "Two read replicas share that load, leaving headroom for traffic spikes.",
      ],
    },
    terms: [
      ["Read replica", "A copy of the database that serves reads, updated from the primary."],
      ["Replication lag", "How far a replica trails the primary."],
      ["Denormalization", "Storing redundant data to avoid joins at read time."],
      ["Materialized view", "A stored, precomputed query result."],
      ["Cache hit ratio", "The fraction of reads served from cache."],
    ],
    mistakes: [
      "Adding replicas or caches before fixing missing indexes.",
      "Reading from a lagging replica right after a write (users don't see their own changes).",
      "Caching without an invalidation plan.",
    ],
    inPractice: [
      "Facebook (Memcache + MySQL replicas), Wikipedia (Varnish CDN + replicas) and Reddit rely on these layers.",
      "Stack Overflow serves huge traffic from a few heavily tuned SQL servers plus Redis.",
    ],
    takeaways: [
      "Tune queries first; it's the cheapest win.",
      "Cache aggressively; replicas for the remainder.",
      "Precompute expensive reads; shard last.",
    ],
  },

  "patterns/scaling-writes": {
    intro: [
      "Writes are harder to scale than reads: they can't be served from a cache, every replica must apply them, and they often need ordering and durability. When a single database primary can't keep up, you need different strategies.",
      "The main levers are **batching**, **asynchronous writes via queues**, **write-optimized storage** (LSM-based databases), **sharding/partitioning** and reducing contention on **hot keys**.",
    ],
    analogy:
      "A post office swamped with letters doesn't make one clerk work faster. It batches letters into sacks, adds more sorting counters for different postcodes (sharding), and lets people drop letters in a box to be processed later (queue) instead of waiting at the desk.",
    how: [
      "Measure: how many writes per second, how big, how bursty, and which keys are hottest.",
      "**Batch** small writes together (e.g. buffer 100 ms of events into one insert).",
      "Put a **queue** (Kafka/SQS) in front to absorb spikes; workers write at a sustainable rate.",
      "Choose a **write-optimized store** (Cassandra, ScyllaDB, DynamoDB) for very high write rates.",
      "**Shard** by a high-cardinality key; split hot keys (e.g. counter sharding with N sub-keys).",
    ],
    example: {
      title: "like counter on a viral post",
      lines: [
        "50K likes/s on one post → a single row update becomes a lock hotspot.",
        "Split into 100 sub-counters (`post:1:likes:0..99`), each receiving ~500 writes/s.",
        "Reads sum the 100 values (cached for a second). Alternatively, buffer in a stream and aggregate per second.",
      ],
    },
    terms: [
      ["Write amplification", "Extra physical writes per logical write (indexes, replicas, compaction)."],
      ["Batching", "Grouping many small writes into fewer large ones."],
      ["Hot key", "A key receiving a disproportionate share of writes."],
      ["Counter sharding", "Splitting a single counter into many sub-counters."],
      ["LSM tree", "Storage engine optimized for sequential writes."],
    ],
    mistakes: [
      "Too many indexes on write-heavy tables.",
      "Synchronous writes to many systems in the request path.",
      "Timestamp-based shard keys, so all new writes land on one shard.",
    ],
    inPractice: [
      "Discord, Netflix and Uber use Cassandra/ScyllaDB for write-heavy data.",
      "Analytics pipelines batch events via Kafka into columnar stores.",
    ],
    takeaways: [
      "Batch, buffer and go async where latency allows.",
      "Pick a write-optimized store and shard by a good key.",
      "Split hot keys deliberately.",
    ],
  },

  "patterns/large-blobs": {
    intro: [
      "Large binary objects (videos, images, PDFs, backups, ML models) don't belong in your database or flowing through your application servers. They belong in **object storage** (S3, GCS, Azure Blob) with a CDN in front for downloads.",
      "The key pattern is **direct upload and download with pre-signed URLs**: your server authorizes the action and hands out a short-lived URL; the client transfers bytes straight to and from storage.",
    ],
    analogy:
      "Instead of a receptionist carrying every heavy package to the warehouse, they hand you a signed pass that lets you drive straight to the loading dock yourself. The receptionist only records the delivery.",
    how: [
      "The client asks your API to upload; the API checks permissions and creates a metadata row (status = pending).",
      "The API returns a **pre-signed URL** (valid for a few minutes) for a specific object key.",
      "The client uploads directly to storage, using **multipart, resumable** uploads for big files (e.g. 5–100 MB parts in parallel).",
      "Storage emits an event when the upload completes; workers validate, scan, generate thumbnails or transcode, then mark the metadata ready.",
      "Downloads go through a **CDN** using signed URLs or cookies for private content.",
    ],
    example: {
      title: "uploading a 4 GB video",
      lines: [
        "Through your app servers: 4 GB per upload ties up server memory and bandwidth; one network blip restarts everything.",
        "Direct multipart: 80 parts of 50 MB uploaded in parallel; a failed part is retried alone.",
        "Your servers only handle two small API calls: start upload and complete upload.",
      ],
    },
    terms: [
      ["Object storage", "Flat, highly durable storage for files addressed by key (S3, GCS)."],
      ["Pre-signed URL", "A temporary URL granting limited access to one object."],
      ["Multipart upload", "Uploading a file in independent parts that are combined at the end."],
      ["Lifecycle policy", "Rules that move or delete objects over time (e.g. to cold storage)."],
      ["Content-addressed storage", "Naming objects by the hash of their content to enable dedupe."],
    ],
    mistakes: [
      "Storing large files as database BLOBs.",
      "Proxying uploads and downloads through application servers.",
      "Marking a file ready before validation and malware scanning finish.",
    ],
    inPractice: [
      "Dropbox, YouTube and Slack uploads go directly to object storage with signed URLs.",
      "S3 stores hundreds of trillions of objects with 11 nines of designed durability.",
    ],
    takeaways: [
      "Bytes to object storage, metadata to the database.",
      "Pre-signed, resumable direct uploads.",
      "Process asynchronously and serve through a CDN.",
    ],
  },

  "patterns/long-running-tasks": {
    intro: [
      "Some work takes far longer than a user will wait for an HTTP response: video transcoding, report generation, bulk imports, AI batch jobs, sending a million emails. Doing it inside the request causes timeouts, wasted retries and unhappy users.",
      "The pattern is to **accept the request quickly**, return a **job ID**, process the work **asynchronously** on workers, and let the client check status or get notified when it's done.",
    ],
    analogy:
      "It's like dropping off clothes at the dry cleaner. You don't stand at the counter for two days; you get a ticket, go home, and they text you when it's ready.",
    how: [
      "The API validates the request, creates a job record (`status = queued`) and returns **202 Accepted** with a job ID.",
      "The job is placed on a **queue**; workers pick it up and update status (running, progress %, succeeded, failed).",
      "Workers send **heartbeats** or hold a lease, so a crashed worker's job gets retried.",
      "Clients poll `GET /jobs/{id}` or receive a webhook, push notification or SSE event on completion.",
      "Split very large jobs into chunks for parallelism and partial retries; failed jobs go to a DLQ after max attempts.",
    ],
    example: {
      title: "exporting 10M rows to CSV",
      lines: [
        "Synchronous: request runs 8 minutes → load balancer timeout at 60 s → user retries → now two exports run.",
        "Async: `POST /exports` returns `202 {jobId}` in 50 ms; 20 workers export 500K-row chunks in parallel.",
        "When done, the result is put in S3 and the user gets an email with a signed download link.",
      ],
    },
    terms: [
      ["202 Accepted", "HTTP status meaning the request was accepted for later processing."],
      ["Job queue", "A queue of work items consumed by background workers."],
      ["Heartbeat", "A periodic signal that a worker is still alive and working."],
      ["Dead-letter queue", "Where jobs go after repeatedly failing."],
      ["Webhook", "An HTTP callback to notify a client of completion."],
    ],
    mistakes: [
      "Doing long work in the request thread.",
      "No job status, so users retry and create duplicates.",
      "No timeouts or heartbeats, so stuck jobs stay \"running\" forever.",
    ],
    inPractice: [
      "GitHub Actions, YouTube processing and Stripe report exports all use async jobs with status APIs.",
      "Celery, Sidekiq, BullMQ, SQS + Lambda and Temporal are common implementations.",
    ],
    takeaways: [
      "Accept fast, process async, report status.",
      "Leases + heartbeats + retries + DLQ for reliability.",
      "Chunk big jobs for parallelism and partial recovery.",
    ],
  },
};
