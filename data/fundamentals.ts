import { Topic } from "@/lib/types";

export const fundamentals: Topic[] = [
  {
    slug: "interview-framework",
    title: "The Senior/Staff Interview Framework",
    level: "Core",
    minutes: 12,
    summary:
      "A repeatable 45–60 minute structure that lets you drive the conversation, surface trade-offs early, and show staff-level judgment instead of just drawing boxes.",
    tags: ["framework", "communication", "interview"],
    sections: [
      {
        h: "The 6-step flow (timeboxed for 45 min)",
        items: [
          "**1. Clarify scope (5 min)** — users, core use cases, what is explicitly out of scope. Write them down on the board.",
          "**2. Non-functional requirements (3 min)** — latency targets (p99), availability (99.9 vs 99.99), consistency needs, durability, compliance, cost envelope.",
          "**3. Estimates (3 min)** — QPS (avg + peak), storage/year, bandwidth, working set for cache. Only compute numbers that change a decision.",
          "**4. API + data model (7 min)** — 3–5 key endpoints, entities, access patterns. Access patterns pick the database, not the other way around.",
          "**5. High-level architecture (10 min)** — the simplest design that works, then evolve. Narrate the request path end to end.",
          "**6. Deep dives + trade-offs (15 min)** — pick the 2–3 hardest problems (hot keys, fan-out, consistency, failure modes) and go deep. Close with bottlenecks, monitoring and evolution.",
        ],
      },
      {
        h: "Signals interviewers look for at 9+ years",
        items: [
          "You **drive** — you propose the agenda and check in, instead of waiting for prompts.",
          "You state **assumptions with numbers** and revisit them when the interviewer pushes.",
          "Every component has a **reason to exist**; you can say what breaks if you remove it.",
          "You talk about **failure modes, operability, migration, and cost** without being asked.",
          "You know when *not* to build something: buy vs build, managed services, phased rollouts.",
        ],
      },
      {
        h: "Phrases that help",
        items: [
          "\"Let me start with a simple version and then scale the parts that actually hurt.\"",
          "\"There are two reasonable options here; I'll pick X because of our read/write ratio, and here is what would make me switch.\"",
          "\"The interesting part of this problem is ___ — do you want me to go deep there?\"",
        ],
      },
    ],
    questions: [
      "How do you decide which deep dive to spend time on?",
      "What do you do if the interviewer changes a requirement mid-way?",
    ],
    staff: [
      "Frames the problem in business terms (what metric does this system move?) before technology.",
      "Discusses team topology, ownership boundaries and rollout plan — not just the runtime architecture.",
      "Explicitly calls out irreversible (one-way door) decisions vs. cheap-to-change ones.",
    ],
  },
  {
    slug: "back-of-envelope",
    title: "Back-of-the-Envelope Estimation",
    level: "Core",
    minutes: 10,
    summary:
      "Fast, defensible numbers for QPS, storage, bandwidth and memory — plus the latency table every engineer should know.",
    tags: ["estimation", "capacity"],
    sections: [
      {
        h: "Handy constants",
        items: [
          "1 day ≈ **86,400 s ≈ 10^5 s**. 1M requests/day ≈ **12 QPS**. 1B/day ≈ **12K QPS**.",
          "Peak ≈ **2–3× average** (consumer), up to 10× for flash events.",
          "1 KB × 1B rows = **1 TB**. Replication ×3, plus ~30% index/overhead.",
          "A single modern server: ~**10–50K simple HTTP RPS**, 64–512 GB RAM, NVMe ~1–3 GB/s.",
          "Single Postgres primary: comfortably **~5–20K writes/s** with tuning; reads scale with replicas.",
          "Redis: **~100K+ ops/s per core-bound shard**; Kafka: **~100 MB/s+ per broker**.",
        ],
      },
      {
        h: "Latency numbers (orders of magnitude)",
        items: [
          "L1 cache ~1 ns · main memory ~100 ns · compress 1 KB ~2 µs",
          "SSD random read ~16–100 µs · read 1 MB sequential from memory ~3 µs, SSD ~50 µs",
          "Round trip within a datacenter ~0.5 ms · cross-region (US↔EU) ~80–150 ms",
          "LLM: time-to-first-token ~200–800 ms; decode ~30–150 tokens/s per stream (model dependent)",
        ],
      },
      {
        h: "Method",
        items: [
          "Start from **DAU × actions/user/day** → requests/day → QPS → peak QPS.",
          "Storage = objects/day × size × retention × replication.",
          "Cache working set: apply 80/20 — cache ~20% of daily read objects.",
          "Round aggressively. The goal is the **order of magnitude** that decides architecture (1 box vs. sharded fleet).",
        ],
      },
    ],
    questions: [
      "Estimate storage for 500M users posting 2 photos/day for 5 years.",
      "How many servers to handle 1M concurrent WebSocket connections?",
    ],
  },
  {
    slug: "scalability-availability",
    title: "Scalability, Availability & SLOs",
    level: "Core",
    minutes: 10,
    summary:
      "Vertical vs horizontal scale, statelessness, redundancy math, and how to talk SLIs/SLOs/error budgets like an owner.",
    tags: ["scalability", "reliability", "sre"],
    sections: [
      {
        h: "Key ideas",
        items: [
          "**Stateless services** scale horizontally behind a load balancer; push state into databases, caches or sticky shards.",
          "Availability in series multiplies: two 99.9% dependencies → **99.8%**. In parallel: 1 − (0.001)² = 99.9999%.",
          "99.9% = 8.7 h/year downtime; 99.99% = 52 min/year; 99.999% = 5 min/year.",
          "**SLI** = what you measure (success rate, p99 latency). **SLO** = target. **Error budget** = 1 − SLO, spent on releases and experiments.",
          "Degrade gracefully: load shedding, feature flags, serving stale cache, read-only mode.",
        ],
      },
      {
        h: "Failure domains",
        items: [
          "Process → host → rack → AZ → region → cloud provider. Design for at least **AZ failure** by default.",
          "**Cell-based architecture**: split users into independent cells to cap blast radius.",
          "Avoid hidden shared dependencies (single DNS, single config service, single auth).",
        ],
      },
    ],
    tradeoffs: [
      ["Vertical scaling", "Early stage, strong consistency, simple ops", "Hard ceiling, expensive, single failure domain"],
      ["Horizontal scaling", "Large scale, elastic load", "Distributed complexity: partitioning, consistency, coordination"],
      ["Multi-region active-active", "Global users, 99.99%+", "Conflict resolution, cost ~2×+, complex testing"],
    ],
    questions: ["How would you take a service from 99.9% to 99.99%?", "What is a cell-based architecture and why use it?"],
    staff: ["Ties SLOs to user journeys and business impact; uses error budgets to govern release velocity across teams."],
  },
  {
    slug: "cap-consistency",
    title: "CAP, PACELC & Consistency Models",
    level: "Advanced",
    minutes: 12,
    summary:
      "What CAP actually says, why PACELC is more useful, and the spectrum from linearizable to eventual consistency.",
    tags: ["consistency", "distributed-systems"],
    sections: [
      {
        h: "CAP and PACELC",
        items: [
          "CAP: during a **network partition**, choose Consistency or Availability. Without partitions, it says nothing.",
          "**PACELC**: if Partition → A or C; **Else → Latency or Consistency**. This is the everyday trade-off.",
          "Spanner/CockroachDB: PC/EC. Dynamo/Cassandra (default): PA/EL. MongoDB: configurable.",
        ],
      },
      {
        h: "Consistency spectrum",
        items: [
          "**Linearizable** — behaves as a single copy; every read sees the latest committed write.",
          "**Sequential / serializable** — transactions appear in some total order (serializable ≠ linearizable).",
          "**Causal** — causally related writes are seen in order; concurrent writes may differ.",
          "**Read-your-writes, monotonic reads** — session guarantees; often all a product needs.",
          "**Eventual** — replicas converge if writes stop.",
        ],
      },
      {
        h: "Quorums",
        items: [
          "N replicas, W write acks, R read replicas. **R + W > N** gives overlapping quorums (not full linearizability by itself).",
          "Sloppy quorum + hinted handoff improves availability at the cost of consistency.",
          "Conflict resolution: last-write-wins (lossy), vector clocks, **CRDTs**, app-level merge.",
        ],
      },
    ],
    questions: [
      "A user updates their profile and refreshes — the old value shows. Which guarantee is missing and how do you fix it?",
      "When would you accept eventual consistency in a payments system?",
    ],
    staff: ["Chooses consistency per operation (e.g. balance = strong, feed = eventual) rather than per system."],
  },
  {
    slug: "caching",
    title: "Caching Strategies",
    level: "Core",
    minutes: 12,
    summary:
      "Cache-aside, write-through, write-back, invalidation, stampedes, hot keys and multi-layer caching from browser to DB.",
    tags: ["cache", "redis", "performance"],
    sections: [
      {
        h: "Patterns",
        items: [
          "**Cache-aside (lazy)** — app reads cache, on miss reads DB and populates. Most common; risk of stale data.",
          "**Read-through / write-through** — cache sits in front of DB; writes go to both synchronously.",
          "**Write-back (write-behind)** — write to cache, flush async. Fast, risk of data loss.",
          "**Refresh-ahead** — proactively refresh hot keys before TTL expiry.",
        ],
      },
      {
        h: "Hard problems",
        items: [
          "**Invalidation**: delete-on-write beats update-on-write (avoids race ordering). Use CDC (Debezium) to invalidate from the DB log.",
          "**Thundering herd / stampede**: request coalescing (single-flight), locks, probabilistic early expiry, stale-while-revalidate.",
          "**Hot keys**: local in-process cache (L1), key replication with random suffix, read from replicas.",
          "**Penetration** (misses for non-existent keys): cache negative results, Bloom filter.",
          "**Avalanche** (mass expiry): add TTL jitter.",
        ],
      },
      {
        h: "Layers",
        items: ["Browser → CDN → API gateway → in-process (Caffeine) → distributed (Redis/Memcached) → DB buffer pool."],
      },
    ],
    tradeoffs: [
      ["Redis", "Rich data types, persistence, pub/sub, Lua", "Single-threaded per shard; cluster ops overhead"],
      ["Memcached", "Pure KV, multi-threaded, simple", "No persistence/replication, fewer types"],
      ["In-process cache", "Sub-µs latency, hot keys", "Per-node inconsistency, memory pressure, invalidation fan-out"],
    ],
    questions: [
      "Design a cache for a product catalog with 100M items and 1% hot items.",
      "How do you keep cache and DB consistent during concurrent writes?",
    ],
  },
  {
    slug: "load-balancing-networking",
    title: "Load Balancing, Proxies & Networking",
    level: "Core",
    minutes: 10,
    summary: "L4 vs L7, algorithms, health checks, DNS/GSLB, service mesh, and connection-level concerns for long-lived traffic.",
    tags: ["load-balancer", "networking"],
    sections: [
      {
        h: "Essentials",
        items: [
          "**L4** (TCP/UDP, NLB) — fast, protocol-agnostic. **L7** (HTTP, ALB/Envoy/Nginx) — routing by path/header, TLS termination, retries.",
          "Algorithms: round robin, least connections, **power of two choices**, consistent hashing (for stickiness/cache locality).",
          "Health checks: active + passive (outlier detection). Drain connections on deploy.",
          "Global: GeoDNS / Anycast / GSLB for region routing; latency-based routing.",
          "**Service mesh** (Envoy/Istio): mTLS, retries, circuit breaking, observability as sidecars or ambient.",
        ],
      },
      {
        h: "L4 vs L7: what each balancer can see",
        items: [
          "An **L4** balancer works with TCP/UDP connections. It sees only IP addresses and ports, picks a server **once per connection** (usually by hashing source/destination IP and port) and forwards packets. It never reads the HTTP request.",
          "An **L7** balancer ends the connection and the TLS session, parses every HTTP request and decides **per request** using the path, host, headers or cookies: `/api/*` to the API pool, `/images/*` to static servers, `X-Tenant: gold` to a dedicated pool.",
          "L4 is faster (microseconds), cheaper and protocol-agnostic: databases, MQTT, game traffic over UDP. L7 adds roughly a millisecond but gives retries, rewrites, auth, a WAF, caching and canaries by header or cookie.",
          "With **HTTP/2 and gRPC**, many requests share one connection. An L4 balancer pins all of them to one server; an L7 proxy balances each call.",
          "Typical setup: **L4 at the edge** (static IPs, absorbs connection floods) in front of an **L7 fleet** (Envoy / ALB) that does the smart routing.",
        ],
      },
      {
        h: "Resilience patterns",
        items: [
          "Timeouts everywhere; **retries with exponential backoff + jitter**; retry budgets to avoid amplification.",
          "**Circuit breaker**, bulkheads, load shedding (drop lowest priority first), backpressure.",
          "HTTP/2 & gRPC multiplex streams — balance per request, not per connection.",
        ],
      },
    ],
    tradeoffs: [
      ["L4 (AWS NLB, Maglev, IPVS)", "Any TCP/UDP protocol, huge connection counts, static IPs, lowest latency", "No routing by path/header, no retries or TLS-aware features, per-connection balancing"],
      ["L7 (AWS ALB, Envoy, NGINX)", "HTTP APIs and websites: path/host routing, TLS, retries, WAF, canaries", "More CPU and latency per request; only for protocols it understands"],
      ["Client-side / mesh balancing", "Service-to-service gRPC at scale", "Logic in every client or sidecar; needs service discovery"],
      ["DNS / GSLB", "Choosing a region or data centre", "Slow to react (DNS caching); coarse-grained"],
    ],
    questions: ["What can an L7 load balancer do that an L4 one cannot, and what does it cost?", "Why does round-robin perform poorly with gRPC?", "How do retries cause a metastable failure and how do you prevent it?"],
  },
  {
    slug: "databases-storage",
    title: "Choosing Databases & Storage Engines",
    level: "Core",
    minutes: 14,
    summary: "SQL vs NoSQL by access pattern, B-tree vs LSM, indexes, isolation levels, and object/columnar stores.",
    tags: ["database", "sql", "nosql", "storage"],
    sections: [
      {
        h: "Pick by access pattern",
        items: [
          "**Relational (Postgres/MySQL)** — transactions, joins, constraints. Default choice until proven otherwise.",
          "**Wide-column (Cassandra/ScyllaDB/Bigtable)** — massive write throughput, partition-key access, time series.",
          "**Document (MongoDB/DynamoDB)** — flexible schema, single-entity lookups, key-value at scale.",
          "**Search (Elasticsearch/OpenSearch)** — full-text, faceting; not a source of truth.",
          "**Columnar OLAP (ClickHouse, BigQuery, Snowflake, Druid)** — analytics, aggregations.",
          "**Graph (Neo4j)** — multi-hop traversals. **Vector (pgvector, Pinecone, Milvus)** — ANN similarity.",
          "**Object storage (S3)** — blobs, data lake, cheap durable storage (11 nines).",
        ],
      },
      {
        h: "Engine internals",
        items: [
          "**B-tree**: in-place updates, great reads, write amplification on random writes.",
          "**LSM tree**: memtable → SSTables + compaction; great write throughput, read amplification mitigated with Bloom filters.",
          "WAL for durability; MVCC for concurrent reads without locks.",
          "Isolation: read committed → repeatable read → snapshot → serializable. Know **write skew** and **lost update** anomalies.",
        ],
      },
    ],
    tradeoffs: [
      ["Postgres", "Most OLTP workloads < few TB", "Write scaling needs sharding (Citus) or partitioning"],
      ["DynamoDB", "Predictable KV at any scale, serverless", "Design-for-access-patterns upfront; hot partitions; limited querying"],
      ["Cassandra", "Write-heavy, multi-DC, time series", "No joins, tunable consistency, tombstone pain"],
    ],
    questions: ["Why do LSM engines suit write-heavy workloads?", "Explain write skew with an on-call scheduling example."],
  },
  {
    slug: "sharding-replication",
    title: "Partitioning, Sharding & Replication",
    level: "Advanced",
    minutes: 14,
    summary: "Partition strategies, consistent hashing, rebalancing, leader/follower and leaderless replication, and replication lag.",
    tags: ["sharding", "replication", "consistent-hashing"],
    diagram: `            hash(key) on ring
        ┌──────── NodeA ────────┐
   vnode A3                 vnode B1
     │                          │
   NodeC ──── ring 0..2^32 ──── NodeB
     │                          │
   vnode C2                 vnode A1
        └──────── NodeB ────────┘
 key → walk clockwise → first vnode → owner (+ N-1 replicas)`,
    sections: [
      {
        h: "Partitioning",
        items: [
          "**Range** — good for scans; risk of hot ranges (e.g. timestamps).",
          "**Hash** — even distribution; loses range queries.",
          "**Consistent hashing + virtual nodes** — adding a node moves ~1/N keys.",
          "**Directory-based** — lookup service maps key → shard; flexible, but another critical dependency.",
          "Choose shard key by **highest-cardinality, most-common access filter**; avoid cross-shard transactions.",
        ],
      },
      {
        h: "Replication",
        items: [
          "**Single leader** — simple, read replicas, async lag. Failover risk: split brain → use fencing tokens.",
          "**Multi-leader** — multi-region writes, conflicts must be resolved.",
          "**Leaderless (Dynamo-style)** — quorum reads/writes, read repair, anti-entropy with Merkle trees.",
          "Sync vs async vs **semi-sync** (one sync follower).",
        ],
      },
      {
        h: "Rebalancing & resharding",
        items: [
          "Pre-split into many logical shards (e.g. 4096) mapped onto fewer physical nodes.",
          "Online migration: dual-write → backfill → verify → cutover reads → stop old writes.",
        ],
      },
    ],
    questions: ["How do you reshard a live 50 TB MySQL cluster without downtime?", "How do you handle a celebrity hot partition?"],
    staff: ["Plans resharding before it's needed: logical shards, tooling, runbooks, and the cost curve of each step."],
  },
  {
    slug: "messaging-streaming",
    title: "Queues, Streams & Event-Driven Architecture",
    level: "Core",
    minutes: 14,
    summary: "Kafka vs RabbitMQ vs SQS, delivery semantics, ordering, consumer groups, DLQs and exactly-once realities.",
    tags: ["kafka", "queue", "events", "async"],
    sections: [
      {
        h: "Core concepts",
        items: [
          "**Queue** (SQS, RabbitMQ) — message consumed once, deleted. Work distribution.",
          "**Log/stream** (Kafka, Kinesis, Pulsar) — append-only, retained, replayable, multiple consumer groups.",
          "Ordering only **within a partition**; choose the partition key = ordering scope (e.g. orderId).",
          "Delivery: at-most-once, **at-least-once (default) + idempotent consumers**, effectively-once (Kafka transactions within Kafka).",
          "Dead-letter queues, retry topics with delays, poison-pill handling.",
          "Backpressure: consumer lag as autoscaling signal.",
        ],
      },
      {
        h: "Event-driven patterns",
        items: [
          "**Transactional outbox** — write business row + event row in one DB transaction; relay publishes.",
          "**CDC** (Debezium) — stream DB changes to Kafka.",
          "**Event sourcing + CQRS** — store events as source of truth, build read models.",
          "Choreography vs orchestration (Temporal, Step Functions) for workflows.",
        ],
      },
    ],
    tradeoffs: [
      ["Kafka", "High-throughput streams, replay, many consumers", "Ops-heavy, partition count planning, no per-message ack"],
      ["RabbitMQ", "Complex routing, per-message ack, priority", "Lower throughput, limited replay"],
      ["SQS", "Managed, zero-ops work queues", "FIFO limits, visibility timeout tuning, no replay"],
    ],
    questions: ["How do you guarantee an email is sent exactly once?", "Your Kafka consumer lag is growing — walk through debugging."],
  },
  {
    slug: "distributed-transactions",
    title: "Distributed Transactions: 2PC, Sagas, Outbox",
    level: "Advanced",
    minutes: 12,
    summary: "Keeping data correct across services: why 2PC is rarely used, how sagas compensate, and idempotency everywhere.",
    tags: ["saga", "transactions", "microservices", "idempotency"],
    sections: [
      {
        h: "Options",
        items: [
          "**2PC** — coordinator prepare/commit; blocking on coordinator failure; fine inside one DB system (Spanner), painful across services.",
          "**Saga** — sequence of local transactions with **compensating actions**. Orchestrated (central workflow) or choreographed (events).",
          "**Outbox + idempotent consumers** — the backbone of reliable async integration.",
          "**TCC (Try-Confirm-Cancel)** — reserve resources, then confirm/cancel.",
        ],
      },
      {
        h: "Idempotency",
        items: [
          "Client sends **Idempotency-Key**; server stores key → result with TTL; repeat returns stored result.",
          "Use unique constraints / conditional writes (`INSERT ... ON CONFLICT DO NOTHING`, DynamoDB condition expressions).",
          "Design compensations to be idempotent and commutative where possible.",
        ],
      },
    ],
    questions: ["Design order checkout across inventory, payment and shipping services.", "What happens if a compensation fails?"],
    staff: ["Uses a durable workflow engine (Temporal) and defines semantic-lock / pending states visible to users."],
  },
  {
    slug: "consensus-coordination",
    title: "Consensus, Leader Election & Clocks",
    level: "Staff+",
    minutes: 14,
    summary: "Raft/Paxos intuition, leases, fencing tokens, ZooKeeper/etcd usage, and logical vs physical time.",
    tags: ["raft", "consensus", "clocks"],
    sections: [
      {
        h: "Raft in 5 bullets",
        items: [
          "Nodes are follower/candidate/leader; terms increase monotonically.",
          "Leader election via randomized timeouts; majority vote wins.",
          "Leader appends to log, replicates; entry **committed once a majority** has it.",
          "Safety: only nodes with up-to-date logs can win elections.",
          "Cluster of 2f+1 tolerates f failures (3 → 1, 5 → 2).",
        ],
      },
      {
        h: "Coordination primitives",
        items: [
          "etcd / ZooKeeper / Consul for config, leader election, service discovery, distributed locks.",
          "**Leases** with TTL; **fencing tokens** (monotonic) so a paused old leader can't corrupt storage.",
          "Distributed locks over Redis (Redlock) are controversial — prefer consensus-backed locks for correctness.",
        ],
      },
      {
        h: "Time",
        items: [
          "Physical clocks drift; NTP is not ordering. **Lamport clocks** give total order consistent with causality; **vector clocks** detect concurrency.",
          "**Hybrid Logical Clocks** (CockroachDB); **TrueTime** bounded uncertainty (Spanner commit-wait).",
          "Snowflake IDs: timestamp + worker + sequence — roughly time-ordered unique IDs.",
        ],
      },
    ],
    questions: ["Design a distributed lock service.", "Why can't you use wall-clock timestamps to order events across servers?"],
  },
  {
    slug: "rate-limiting",
    title: "Rate Limiting & Quotas",
    level: "Core",
    minutes: 10,
    summary: "Token bucket, leaky bucket, sliding windows, distributed counters, and multi-tier quotas (incl. LLM token quotas).",
    tags: ["rate-limit", "api", "redis"],
    sections: [
      {
        h: "Algorithms",
        items: [
          "**Token bucket** — capacity + refill rate; allows bursts. Most common.",
          "**Leaky bucket** — smooths output at constant rate.",
          "**Fixed window** — simple, bursty at edges. **Sliding log** — precise, memory heavy. **Sliding window counter** — weighted blend, good default.",
        ],
      },
      {
        h: "Distributed design",
        items: [
          "Central Redis with atomic Lua scripts (INCR + EXPIRE, or token bucket state).",
          "Local token buckets with periodic sync for ultra-low latency (approximate).",
          "Return `429` + `Retry-After` + `X-RateLimit-*` headers.",
          "Tiered: per-IP at edge, per-API-key at gateway, per-tenant at service; **LLM: tokens-per-minute + requests-per-minute + concurrency**.",
        ],
      },
    ],
    code: {
      lang: "lua",
      src: `-- token bucket in Redis (KEYS[1]=bucket, ARGV: capacity, refill/sec, now_ms, cost)
local b = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local cap, rate, now, cost = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local tokens = tonumber(b[1]) or cap
local ts = tonumber(b[2]) or now
tokens = math.min(cap, tokens + (now - ts) / 1000 * rate)
local allowed = tokens >= cost
if allowed then tokens = tokens - cost end
redis.call('HMSET', KEYS[1], 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(cap / rate * 1000))
return allowed and 1 or 0`,
    },
    questions: ["Design a rate limiter for 1M API keys at 500K RPS.", "How would you rate-limit by LLM tokens when the output length is unknown upfront?"],
  },
  {
    slug: "api-design",
    title: "API Design: REST, gRPC, GraphQL, Real-time",
    level: "Core",
    minutes: 10,
    summary: "Protocol choice, pagination, versioning, idempotency, and push mechanisms (WebSocket, SSE, long polling).",
    tags: ["api", "grpc", "websocket"],
    sections: [
      {
        h: "Choosing",
        items: [
          "**REST/JSON** — public APIs, cacheable, universal tooling.",
          "**gRPC/Protobuf** — internal service-to-service, streaming, strong contracts.",
          "**GraphQL** — client-driven aggregation for many UIs; watch N+1 and query cost limits.",
          "**WebSocket** — bi-directional (chat, collaboration). **SSE** — server push one-way (LLM token streaming, notifications). Long polling as fallback.",
        ],
      },
      {
        h: "Good practices",
        items: [
          "**Cursor pagination** over offset for large/changing datasets.",
          "Versioning: additive changes, deprecate with telemetry; URL or header versions.",
          "Idempotency keys for POST; ETags for optimistic concurrency (`If-Match`).",
          "Consistent error model; correlation IDs; rate-limit headers.",
        ],
      },
    ],
    questions: ["Why do LLM APIs use SSE instead of WebSockets?", "How would you design pagination for an infinite feed?"],
  },
  {
    slug: "observability",
    title: "Observability & Operability",
    level: "Advanced",
    minutes: 10,
    summary: "Metrics, logs, traces, golden signals, alerting on SLOs, and designing systems that are debuggable at 3 AM.",
    tags: ["observability", "sre", "monitoring"],
    sections: [
      {
        h: "Pillars",
        items: [
          "**Metrics** (Prometheus) — cheap, aggregated; watch label cardinality.",
          "**Logs** — structured JSON, sampled at high volume; centralized (Loki/ELK).",
          "**Traces** (OpenTelemetry) — request path across services; tail-based sampling for errors/slow.",
          "Golden signals: **latency, traffic, errors, saturation**. RED for services, USE for resources.",
        ],
      },
      {
        h: "Operability",
        items: [
          "Alert on **SLO burn rate** (multi-window), not on CPU.",
          "Runbooks, dashboards per user journey, feature flags, safe deploys (canary, blue/green, automatic rollback).",
          "Chaos engineering & game days; blameless postmortems.",
        ],
      },
    ],
    questions: ["p99 latency doubled after a deploy but averages look fine — how do you investigate?"],
  },
  {
    slug: "security-multitenancy",
    title: "Security, AuthN/Z & Multi-tenancy",
    level: "Advanced",
    minutes: 10,
    summary: "OAuth2/OIDC, JWT vs sessions, RBAC/ABAC, secrets, encryption, and tenant isolation models for SaaS.",
    tags: ["security", "auth", "saas"],
    sections: [
      {
        h: "Identity",
        items: [
          "**OIDC** for login, **OAuth2** for delegated access. Short-lived access tokens + refresh tokens.",
          "JWT: stateless but hard to revoke — keep TTL short, maintain denylist for critical revocations.",
          "Authorization: RBAC → ABAC → ReBAC (Google Zanzibar / OpenFGA) for fine-grained sharing.",
          "Service-to-service: mTLS + workload identity (SPIFFE).",
        ],
      },
      {
        h: "Multi-tenancy",
        items: [
          "**Pool** (shared tables, tenant_id + row-level security) → **bridge** (schema per tenant) → **silo** (DB/stack per tenant).",
          "Noisy-neighbor control: per-tenant quotas, rate limits, workload isolation, cell assignment.",
          "Encryption at rest with per-tenant keys (KMS envelope encryption) for enterprise customers.",
        ],
      },
    ],
    questions: ["Design permissions for a Google Drive–style sharing model.", "How would you isolate a huge enterprise tenant?"],
  },
  {
    slug: "multi-region",
    title: "Multi-Region & Disaster Recovery",
    level: "Staff+",
    minutes: 12,
    summary: "Active-passive vs active-active, RPO/RTO, data residency, global databases and the real cost of going multi-region.",
    tags: ["multi-region", "dr", "reliability"],
    sections: [
      {
        h: "Models",
        items: [
          "**Backup & restore** (hours RTO) → **pilot light** → **warm standby** → **active-active** (seconds RTO).",
          "**RPO** = acceptable data loss; **RTO** = acceptable downtime. They drive sync vs async replication.",
          "Active-active writes need conflict handling or **home-region per user** (partition users by region).",
          "Global DBs: Spanner, CockroachDB, DynamoDB Global Tables (LWW), Aurora Global (single writer).",
        ],
      },
      {
        h: "Real-world concerns",
        items: [
          "Data residency (GDPR, India DPDP) can force regional data partitioning.",
          "Test failover regularly — untested DR is not DR.",
          "Watch for global singletons: auth, config, DNS, CI/CD, rate limit counters.",
        ],
      },
    ],
    questions: ["Design a payments platform that survives a full region outage with RPO=0.", "What breaks when you move from single-region to active-active?"],
    staff: ["Quantifies cost vs revenue-at-risk and proposes a phased path (warm standby first) instead of jumping to active-active."],
  },
];
