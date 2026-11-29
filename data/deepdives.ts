import { Topic } from "@/lib/types";

/**
 * Technology deep dives. Each lesson follows the same arc:
 * how it works → when to reach for it → scaling → durability/failure → performance & limits → gotchas,
 * and pairs with a hands-on playground covering the scenarios interviewers probe.
 */
export const deepDives: Topic[] = [
  {
    slug: "kafka",
    title: "Kafka",
    level: "Advanced",
    minutes: 25,
    summary:
      "A distributed, partitioned, replicated commit log. Learn it by breaking it: kill brokers, crash consumers, flood partitions, flip acks and commit modes, and watch what actually happens to your data.",
    tags: ["kafka", "streaming", "queue", "event-driven"],
    sections: [
      {
        h: "How it works",
        items: [
          "A **topic** is split into **partitions**. Each partition is an append-only log; every record gets a monotonically increasing **offset**.",
          "Producers choose the partition, usually **hash(key) % partitions**. Same key → same partition → strict order for that key. No key → round-robin/sticky batches.",
          "Each partition has a **leader** replica and followers on other brokers (**replication factor**). Followers that are caught up form the **ISR** (in-sync replicas).",
          "The **high watermark** is the highest offset replicated to every ISR member. Consumers can only read up to it, so they never see a record that could be lost on failover.",
          "Consumers in a **consumer group** split partitions between them (one partition → one consumer). Each group tracks its own **committed offset** per partition, so groups are independent readers.",
          "Records stay until **retention** (time or size) expires them, not until they're consumed. That's what enables replay and backfills.",
        ],
      },
      {
        h: "When to use it in an interview",
        items: [
          "**Decoupling + buffering**: absorb spikes between a fast producer and slower consumers (order events, clickstreams, notifications).",
          "**Fan-out**: many independent services react to the same event stream (search indexing, analytics, emails).",
          "**Ordered processing per entity**: all events for one ride / order / account processed in sequence.",
          "**Event sourcing, CDC and stream processing** (Flink / Kafka Streams) on top of a durable log.",
          "Not ideal for: per-message priority, delayed delivery, request/response, tiny scale (SQS is simpler), or millions of low-traffic topics.",
        ],
      },
      {
        h: "Scaling",
        items: [
          "Throughput scales with **partitions**: they spread across brokers and set the **max parallelism of a consumer group**. Extra consumers beyond partitions sit idle.",
          "Choose the key for **even distribution and the ordering you need**. A celebrity / hot key creates a hot partition that more consumers can't fix: salt the key or split the entity.",
          "Adding partitions later **remaps keys** (hash % N changes), breaking per-key ordering. Over-provision partitions up front.",
          "**Consumer lag** (high watermark − committed offset) is the signal to scale consumers.",
          "Rebalances are stop-the-world with eager assignment; use **cooperative-sticky** assignment and **static membership** to reduce pauses.",
        ],
      },
      {
        h: "Durability & fault tolerance",
        items: [
          "**acks=0**: fire-and-forget. **acks=1**: leader wrote it, lost if the leader dies before followers fetch. **acks=all**: every ISR member has it.",
          "**min.insync.replicas=2 with RF=3 and acks=all** is the standard durable setup: survives one broker loss and refuses writes rather than risk them when ISR shrinks.",
          "When a leader dies, a new leader is elected **from the ISR**, so committed data survives. With **unclean leader election** a stale replica can lead: available but lossy.",
          "RF=1 means a broker loss takes its partitions **offline** until it returns.",
        ],
      },
      {
        h: "Delivery semantics & failure handling",
        items: [
          "Producer retries + **enable.idempotence** dedupes per partition (producer id + sequence). Without it, a lost ack becomes a **duplicate write**.",
          "Consumers: **commit after processing → at-least-once** (crash = reprocess = duplicates), **commit before processing → at-most-once** (crash = loss).",
          "**Exactly-once** inside Kafka uses transactions (read-process-write). For external side effects, make consumers **idempotent** (dedupe table, upserts, idempotency keys).",
          "A **poison message** blocks its partition (head-of-line). Use bounded retries → **retry topic** → **dead-letter topic**, and alert on the DLQ.",
          "Use the **transactional outbox** or CDC so a DB write and its event can't diverge.",
        ],
      },
      {
        h: "Performance & retention",
        items: [
          "Fast because of **sequential disk I/O, the page cache, zero-copy sends and batching + compression** (linger.ms, batch.size).",
          "A broker handles hundreds of MB/s; a cluster handles millions of messages per second. Keep messages small (≤ ~1 MB); put blobs in S3 and send a pointer.",
          "Retention by **time or size**; **log compaction** keeps only the latest value per key (changelogs, state snapshots).",
          "If a consumer falls behind retention, its offset becomes invalid and it **skips** data (auto.offset.reset). Size retention for the worst-case outage.",
        ],
      },
    ],
    tradeoffs: [
      ["Kafka", "High throughput, replay, many consumer groups, ordered per key", "Ops-heavy, partition planning, no per-message ack/delay/priority"],
      ["SQS / SQS FIFO", "Simple managed work queues, per-message visibility timeout", "No replay or fan-out without SNS; FIFO throughput limits"],
      ["Kinesis", "Managed Kafka-like stream on AWS", "Shard limits, shorter retention by default, fewer knobs"],
      ["RabbitMQ", "Rich routing, priorities, per-message acks", "Lower throughput, messages deleted once consumed"],
      ["Pulsar", "Tiered storage, multi-tenancy, queue + stream semantics", "Smaller ecosystem, more moving parts (BookKeeper)"],
    ],
    questions: [
      "How do you guarantee that all events for one order are processed in order?",
      "A consumer crashes mid-batch. What happens, and how do you prevent double-charging?",
      "Your lag is growing on one partition only. What's wrong and how do you fix it?",
      "Which producer and topic settings make a write durable, and what do they cost?",
      "How would you handle a message that always fails processing?",
    ],
    staff: [
      "Sizes partitions from target throughput ÷ per-consumer throughput and plans for 2–3 years of growth.",
      "Separates durability settings by topic criticality (payments: acks=all, minISR=2; telemetry: acks=1).",
      "Talks about schema evolution (Schema Registry, compatible changes), multi-region (MirrorMaker / cluster linking) and cost (tiered storage).",
    ],
  },
  {
    slug: "redis",
    title: "Redis",
    level: "Advanced",
    minutes: 22,
    summary:
      "An in-memory data structure server used as cache, rate limiter, lock service, leaderboard and queue. Explore stampedes, hot keys, eviction, failover loss, persistence and lock safety hands-on.",
    tags: ["redis", "cache", "in-memory", "locks"],
    sections: [
      {
        h: "How it works",
        items: [
          "Single-threaded command execution per instance (I/O threads help networking): each command is atomic, which is why `INCR`, `SETNX` and Lua scripts are race-free.",
          "Rich types: strings, hashes, lists, sets, **sorted sets** (leaderboards, time-ordered feeds), streams, HyperLogLog, bitmaps, geo indexes.",
          "**Redis Cluster** splits 16,384 hash slots across masters; a key's slot = CRC16(key) mod 16384. Hash tags `{user:1}` co-locate related keys for multi-key ops.",
          "Each master has replicas fed by **asynchronous replication**; Sentinel or Cluster promotes a replica when the master fails.",
        ],
      },
      {
        h: "When to use it in an interview",
        items: [
          "**Cache** in front of a database (cache-aside), session store, feature flags.",
          "**Rate limiting** (token bucket in Lua), **counters**, **leaderboards / top-K** with sorted sets.",
          "**Distributed locks** for efficiency (avoid duplicate work), not correctness, unless fenced.",
          "**Pub/Sub or Streams** for lightweight fan-out and job queues; **geo** for nearby search at moderate scale.",
          "Not the source of truth for data you can't lose: replication is async and memory is expensive.",
        ],
      },
      {
        h: "Caching failure modes",
        items: [
          "**Avalanche**: many keys expire together → DB spike. Add TTL jitter, refresh-ahead.",
          "**Stampede / thundering herd**: one hot key expires → hundreds of concurrent misses. Use single-flight, a short rebuild lock, or stale-while-revalidate.",
          "**Penetration**: requests for ids that don't exist always miss. Cache negatives briefly or use a Bloom filter.",
          "**Stale data**: invalidate by **deleting** on write (or via CDC); updating the cache on write races with concurrent readers.",
        ],
      },
      {
        h: "Scaling & hot keys",
        items: [
          "Scale reads with replicas and writes/memory with more cluster shards (slots migrate online).",
          "A single **hot key** lives on one shard: no amount of sharding spreads it. Use an in-process L1 cache, replicate the key under suffixes (`item:1#0..9`), or read from replicas.",
          "Big keys (huge hashes/lists) block the event loop and make migrations slow; split them.",
        ],
      },
      {
        h: "Durability, failover & memory",
        items: [
          "**RDB** snapshots (compact, fast restart, minutes of loss) vs **AOF** (append log, `everysec` ≈ 1 s of loss). Many run both.",
          "Async replication means a failover can **lose acknowledged writes**; `WAIT` reduces but doesn't eliminate the window.",
          "`maxmemory-policy`: **allkeys-lru/lfu** for caches, **volatile-ttl**, or **noeviction** (writes fail with OOM) for Redis-as-database.",
        ],
      },
      {
        h: "Distributed locks done right",
        items: [
          "`SET lock token NX PX 30000` acquires; release with a Lua compare-and-delete so you never delete someone else's lock.",
          "A GC pause or network stall can outlive the TTL, leaving **two holders**. Protect the resource with a **fencing token** that storage checks.",
          "Redlock across 5 independent masters improves availability but still relies on timing; use etcd/ZooKeeper when correctness depends on the lock.",
        ],
      },
    ],
    tradeoffs: [
      ["Redis", "Rich data structures, sub-ms latency, Lua atomicity", "Memory cost, async replication, single-threaded hot keys"],
      ["Memcached", "Simple multi-threaded KV cache", "No persistence, replication or data types"],
      ["DynamoDB DAX / app L1", "Managed or in-process caching", "Narrower feature set; L1 needs invalidation fan-out"],
    ],
    questions: [
      "A popular product's cache entry expires and the database falls over. What happened and how do you prevent it?",
      "How would you build a rate limiter for 1M API keys with Redis?",
      "Can Redis lose a write that returned OK? When?",
      "Implement a leaderboard with top-100 and 'my rank' queries.",
    ],
    staff: [
      "Separates cache tiers by blast radius and defines what happens when Redis is fully down (fallback, load shedding).",
      "Treats lock correctness explicitly: efficiency locks vs correctness locks with fencing.",
    ],
  },
  {
    slug: "cassandra",
    title: "Cassandra",
    level: "Advanced",
    minutes: 22,
    summary:
      "A leaderless, wide-column database built for massive write throughput and multi-datacenter availability. Tune consistency levels, kill nodes, skew clocks and resurrect deleted data to see how it really behaves.",
    tags: ["cassandra", "nosql", "wide-column", "consistency"],
    sections: [
      {
        h: "How it works",
        items: [
          "Data is modelled as **partitions** (partition key) containing rows ordered by **clustering columns**: one query should read one partition.",
          "Partition key → token → owned by RF consecutive nodes on a **consistent-hashing ring** (vnodes spread ranges evenly). No leader: any node can coordinate.",
          "Writes go to a **commit log + memtable**, flushed to immutable **SSTables**, merged by **compaction** (LSM tree). Writes are cheap; reads may touch several SSTables (Bloom filters help).",
          "Conflicts resolve by **last-write-wins** on cell timestamps; deletes are **tombstones**.",
        ],
      },
      {
        h: "When to use it in an interview",
        items: [
          "Very high write throughput with predictable access by key: chat messages, activity feeds, time series, IoT, audit logs.",
          "**Multi-region active-active** with tunable per-request consistency (LOCAL_QUORUM).",
          "Avoid it for ad-hoc queries, joins, aggregations, transactions across partitions, or frequently updated counters.",
          "Design **query-first**: one table per access pattern, denormalized.",
        ],
      },
      {
        h: "Tunable consistency",
        items: [
          "Per request: ONE, QUORUM, ALL, LOCAL_QUORUM, EACH_QUORUM… **R + W > RF** gives overlapping replica sets, so reads see the latest write.",
          "RF=3 + QUORUM tolerates one replica down; with two down, QUORUM fails while ONE still answers (with weaker guarantees).",
          "**Lightweight transactions** (IF NOT EXISTS / IF version = x) use Paxos for compare-and-set at ~4× the latency.",
        ],
      },
      {
        h: "Healing replicas",
        items: [
          "**Hinted handoff**: coordinators keep writes for a down replica for a window (default 3 h) and replay them.",
          "**Read repair**: mismatching replicas seen during a read are fixed.",
          "**Anti-entropy repair** (Merkle trees) must run regularly, at least once per **gc_grace_seconds** (default 10 days). Otherwise a node that missed a tombstone can **resurrect deleted data** after tombstones are purged.",
        ],
      },
      {
        h: "Gotchas interviewers probe",
        items: [
          "**Hot / wide partitions**: one celebrity key overloads its replicas; bound partitions with time buckets (`user#2024-11`).",
          "**Tombstone-heavy** reads (queues on Cassandra) get slow; don't model queues this way.",
          "**Clock skew** silently drops writes under LWW; avoid read-modify-write.",
          "Secondary indexes and ALLOW FILTERING scan the cluster; prefer another denormalized table.",
        ],
      },
    ],
    tradeoffs: [
      ["Cassandra / ScyllaDB", "Write-heavy, multi-DC, predictable key access", "No joins, LWW semantics, repair operations"],
      ["DynamoDB", "Same model, fully managed", "Vendor lock-in, partition throughput limits, cost at scale"],
      ["Postgres (sharded)", "Relational queries + transactions", "Write scaling and resharding are hard work"],
    ],
    questions: [
      "Design the messages table for a chat app with 'latest 50 messages in a conversation'.",
      "Which consistency levels give read-your-writes, and what do they cost during a node failure?",
      "How can deleted data come back in Cassandra?",
    ],
    staff: ["Plans repair, compaction strategy (STCS vs LCS vs TWCS) and partition-size limits as part of the data model, not afterthoughts."],
  },
  {
    slug: "dynamodb",
    title: "DynamoDB",
    level: "Advanced",
    minutes: 20,
    summary:
      "AWS's fully managed key-value / document store with single-digit-ms latency at any scale, as long as you respect partition limits. Throttle a hot key, shard it, spike traffic, lag a GSI and race conditional writes.",
    tags: ["dynamodb", "nosql", "aws", "key-value"],
    sections: [
      {
        h: "How it works",
        items: [
          "Items are addressed by a **partition key** (hashed to a physical partition) and optional **sort key** (ordered within the partition → range queries).",
          "Each physical partition is capped at roughly **1,000 WCU and 3,000 RCU per second and ~10 GB**; partitions split automatically as data or throughput grows.",
          "Data is replicated across 3 AZs. **Eventually consistent** reads (default, half price) may lag; **strongly consistent** reads go to the leader.",
          "**GSIs** are separate tables maintained asynchronously (always eventually consistent); **LSIs** share the partition key and must be created up front.",
        ],
      },
      {
        h: "When to use it in an interview",
        items: [
          "Known access patterns at high scale with no ops: sessions, carts, user profiles, idempotency keys, leaderboard shards, ticket holds.",
          "**Single-table design**: model entities so each access pattern is one Query on PK (+ SK prefix).",
          "Avoid for ad-hoc analytics, complex joins, or unknown query patterns (export to S3 / a warehouse instead).",
        ],
      },
      {
        h: "Scaling & hot keys",
        items: [
          "Table capacity is spread across partitions; a **hot partition key** throttles even when the table has headroom (adaptive capacity helps, but not past the per-partition ceiling).",
          "**Write sharding**: append a suffix (`customer#42#7`) to spread writes, then read all suffixes in parallel.",
          "Avoid timestamps/dates as partition keys; put time in the sort key.",
          "**On-demand** absorbs spikes up to 2× the previous peak instantly; **provisioned + auto scaling** is cheaper for steady load but reacts in minutes.",
        ],
      },
      {
        h: "Consistency & concurrency",
        items: [
          "**Conditional writes** (`ConditionExpression`) are compare-and-set: optimistic locking with a version attribute, idempotent creates (`attribute_not_exists`), seat holds.",
          "**Atomic counters** with `UpdateExpression ADD`; **transactions** (TransactWriteItems) for up to 100 items, at 2× cost.",
          "Streams (DynamoDB Streams / Kinesis) give ordered per-item change events for CDC, materialized views and fan-out.",
        ],
      },
      {
        h: "Gotchas interviewers probe",
        items: [
          "**Scan** reads the whole table and burns capacity; production paths should always Query.",
          "A hot or low-cardinality **GSI** can throttle base-table writes (back-pressure).",
          "400 KB item limit: store blobs in S3 with a pointer.",
          "Global tables are multi-region active-active with **last-writer-wins**, so avoid concurrent cross-region writes to the same item.",
        ],
      },
    ],
    tradeoffs: [
      ["DynamoDB", "Predictable key access, zero ops, massive scale", "Access patterns fixed up front; hot partitions; cost at very high volume"],
      ["Cassandra", "Same model, self-hosted, multi-cloud", "You run it: repairs, compaction, upgrades"],
      ["Postgres / Aurora", "Flexible queries, joins, transactions", "Write scaling and sharding are manual"],
    ],
    questions: [
      "Design the table for a ticketing system that holds a seat for 10 minutes.",
      "Writes for one celebrity's feed are throttled. What are your options?",
      "How do you make a 'create order' API idempotent with DynamoDB?",
    ],
    staff: ["Models cost explicitly (RCU/WCU, GSIs double write cost) and chooses capacity mode per table based on the traffic shape."],
  },
  {
    slug: "postgres",
    title: "PostgreSQL",
    level: "Advanced",
    minutes: 25,
    summary:
      "The default choice for most systems. Step through two concurrent transactions to see lost updates, write skew, phantoms and deadlocks, and which isolation level or technique fixes each. Plus replica lag and index choice.",
    tags: ["postgres", "sql", "transactions", "mvcc"],
    sections: [
      {
        h: "How it works",
        items: [
          "**MVCC**: every UPDATE writes a new row version; readers see a **snapshot**, so readers never block writers and vice versa. VACUUM later removes dead versions.",
          "Durability via the **WAL** (write-ahead log), which also feeds streaming replication and logical decoding (CDC).",
          "Indexes: **B-tree** (default), GIN (JSONB, arrays, full-text), GiST (geo/ranges), BRIN (huge append-only tables); partial and covering indexes.",
        ],
      },
      {
        h: "Isolation levels in practice",
        items: [
          "**READ COMMITTED** (default): new snapshot per statement. Allows non-repeatable reads, phantoms and **lost updates** with read-modify-write in app code.",
          "**REPEATABLE READ**: one snapshot per transaction (no phantoms in PG). Concurrent updates to the same row fail with a **serialization error**, so you must retry. Still allows **write skew**.",
          "**SERIALIZABLE** (SSI): detects dangerous read/write dependency cycles and aborts one transaction. Fully serializable, at the cost of more retries.",
        ],
      },
      {
        h: "Concurrency techniques",
        items: [
          "**Atomic UPDATE** (`SET balance = balance + 10`) for simple arithmetic.",
          "**Pessimistic**: `SELECT … FOR UPDATE` (or `FOR UPDATE SKIP LOCKED` for job queues).",
          "**Optimistic**: version column + `WHERE version = :v`, retry on 0 rows.",
          "**Constraints** do the heavy lifting: UNIQUE, CHECK, exclusion constraints (no overlapping bookings).",
          "Acquire locks in a consistent order to avoid deadlocks; keep transactions short.",
        ],
      },
      {
        h: "Scaling",
        items: [
          "Scale reads with **replicas** (async → replica lag; route read-your-writes to the primary).",
          "**Connection pooling** (PgBouncer) is mandatory at scale: each connection is a process.",
          "**Partitioning** (declarative, by time/tenant) for big tables; **sharding** via Citus or app-level routing when one primary can't keep up (~10–50K writes/s with tuning).",
          "Cache hot reads (Redis) and push analytics to a warehouse or read replica.",
        ],
      },
      {
        h: "When to use it in an interview",
        items: [
          "Default for transactional data with relationships: users, orders, payments, inventory, bookings.",
          "Strong consistency, constraints, joins and rich querying; JSONB for semi-structured fields; pgvector for moderate vector search; PostGIS for geo.",
          "Reach for something else when single-primary write throughput or multi-region writes become the bottleneck.",
        ],
      },
    ],
    tradeoffs: [
      ["Postgres", "ACID, rich SQL, extensions, the safe default", "Single-primary writes, vertical scaling first"],
      ["MySQL", "Huge ecosystem, simple replication", "Weaker defaults (gap locks, fewer index types)"],
      ["CockroachDB / Spanner", "Distributed SQL, multi-region strong consistency", "Higher latency per write, cost, operational novelty"],
    ],
    questions: [
      "Two users buy the last item at the same time. Walk through how you prevent overselling.",
      "What anomaly does REPEATABLE READ still allow, and how do you prevent it?",
      "A user updates their profile and the page shows the old value. Why, and how do you fix it?",
      "When does the planner ignore your index?",
    ],
    staff: ["Pairs isolation level with retry policy and idempotency, and plans the path from one primary → replicas → partitioning → sharding with clear triggers."],
  },
];
