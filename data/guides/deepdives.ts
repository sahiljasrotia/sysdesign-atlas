import { Guide } from "@/lib/types";

export const deepDiveGuides: Record<string, Guide> = {
  "deep-dives/kafka": {
    intro: [
      "Apache Kafka is a distributed, durable **log**. Producers append messages to **topics**, which are split into **partitions** spread across brokers. Consumers read partitions in order and track their position (offset). Messages stay for a configured retention period, so many independent consumers can read the same data and replay it.",
      "Kafka shines for high-throughput event streaming: millions of messages per second, fan-out to many systems and event-driven architectures. Its guarantees depend on configuration such as **acks**, replication factor and consumer offset handling.",
    ],
    analogy:
      "Kafka is like a set of numbered notebooks in a shared office. Writers always add new lines at the end of a notebook, never erase. Each reader keeps a bookmark in each notebook and can read at their own pace or flip back to re-read old pages.",
    how: [
      "A producer sends a message with a **key**; the key's hash picks the partition, so all messages for one key stay in order.",
      "The partition **leader** broker appends it; **followers** replicate it. The set of caught-up replicas is the **ISR**.",
      "With `acks=all`, the producer is acknowledged only after all ISR replicas have the message.",
      "Consumers in a **consumer group** split partitions among themselves; each partition is read by one consumer in the group.",
      "Consumers commit offsets after processing; if one crashes, another takes over its partitions from the last committed offset (a **rebalance**).",
    ],
    example: {
      title: "parallelism limit",
      lines: [
        "A topic with **12 partitions** and a consumer group of 4 → each consumer reads 3 partitions.",
        "Scale to 12 consumers → 1 partition each. Scale to 20 → **8 consumers sit idle**.",
        "So partition count caps consumer parallelism; choose it for future throughput (e.g. target 10 MB/s per partition).",
      ],
    },
    terms: [
      ["Partition", "An ordered, append-only log; the unit of parallelism and ordering."],
      ["Offset", "A message's position within a partition."],
      ["Consumer group", "Consumers sharing the work of reading a topic."],
      ["ISR", "In-sync replicas: followers fully caught up with the leader."],
      ["acks", "How many replicas must confirm a write before the producer is acknowledged."],
      ["Consumer lag", "How far a consumer is behind the newest message."],
    ],
    mistakes: [
      "Expecting ordering across partitions: it only exists within one.",
      "`acks=1` for critical data: a leader crash before replication loses messages.",
      "Committing offsets before processing, which loses messages when a consumer crashes.",
      "Hot keys that send most traffic to one partition.",
    ],
    inPractice: [
      "LinkedIn, Uber and Netflix process trillions of messages per day through Kafka.",
      "Managed options include Confluent Cloud, Amazon MSK and Redpanda (Kafka-compatible).",
    ],
    takeaways: [
      "Partition by key for ordering; partition count limits parallelism.",
      "`acks=all` + replication factor 3 + min.insync.replicas 2 for durability.",
      "Commit offsets after processing and make consumers idempotent.",
    ],
  },

  "deep-dives/redis": {
    intro: [
      "Redis is an in-memory data store that answers in under a millisecond. Beyond simple key-value caching, it offers data structures (lists, sets, sorted sets, hashes, streams, HyperLogLog, geo indexes) that make it useful for leaderboards, rate limiters, queues, sessions and distributed locks.",
      "Redis executes commands on a **single thread** per shard, which makes each command atomic and simple to reason about. That also means one slow command blocks everything on that shard. It scales out with **Redis Cluster**, which splits keys across 16,384 hash slots.",
    ],
    analogy:
      "Redis is like a super-fast assistant with a perfect short-term memory and a desk full of specialized organizers: a ranked scoreboard, a to-do list, a set of name tags. They do one task at a time, very quickly, so nobody's requests get mixed up.",
    how: [
      "Clients send commands such as `GET`, `INCR`, `ZADD`, `XADD`; each executes atomically.",
      "Data lives in RAM; durability comes from **RDB snapshots** and/or an **append-only file (AOF)**.",
      "**Replication** copies data to replicas asynchronously; **Sentinel** or Cluster handle failover.",
      "**Redis Cluster** maps each key to one of 16,384 slots via CRC16; slots are spread across primary nodes.",
      "**Lua scripts** and `MULTI/EXEC` let you run several operations atomically.",
    ],
    example: {
      title: "a leaderboard",
      lines: [
        "`ZADD leaderboard 4200 user:17` updates a score in O(log N).",
        "`ZREVRANGE leaderboard 0 9 WITHSCORES` returns the top 10 instantly, even with 10M players.",
        "`ZREVRANK leaderboard user:17` gives one player's rank without scanning anything.",
      ],
    },
    terms: [
      ["Sorted set", "A set ordered by score, ideal for rankings and time-ordered data."],
      ["TTL", "An expiry time set on a key."],
      ["Hash slot", "One of 16,384 buckets that Redis Cluster uses to place keys."],
      ["AOF / RDB", "Append-only log of writes, and periodic snapshots: two persistence modes."],
      ["Eviction policy", "How Redis frees memory when full, e.g. allkeys-lru."],
      ["Hot key", "A single key receiving a disproportionate share of traffic."],
    ],
    mistakes: [
      "Running `KEYS *` or huge `SMEMBERS` in production, blocking the single thread.",
      "Treating Redis as a durable primary database without understanding async replication loss.",
      "Big keys (a hash with millions of fields), which make operations slow and rebalancing hard.",
      "Using a single-instance lock (SETNX) for correctness-critical work without fencing tokens.",
    ],
    inPractice: [
      "Twitter/X timelines, GitHub job queues and Stack Overflow caching have all relied heavily on Redis.",
      "Managed options include AWS ElastiCache/MemoryDB, Redis Cloud and Valkey (open-source fork).",
    ],
    takeaways: [
      "Single-threaded and atomic per command: fast, but avoid slow commands.",
      "Pick the right data structure; it often replaces a whole service.",
      "Durability and locks need care; it's primarily a fast memory layer.",
    ],
  },

  "deep-dives/cassandra": {
    intro: [
      "Apache Cassandra is a distributed wide-column database designed for **massive write throughput** and **no single point of failure**. Every node is equal (no leader); data is spread with consistent hashing and replicated to several nodes, often across data centres.",
      "You model data **query-first**: each table is designed around one query, using a **partition key** to place data and **clustering columns** to sort it within the partition. Consistency is **tunable** per query with levels like ONE, QUORUM and ALL.",
    ],
    analogy:
      "Cassandra is like a chain of identical warehouses with no head office. Any warehouse can accept a delivery and forwards copies to the two others responsible for that product. When you ask for an item, you can accept the first answer (fast) or wait until two warehouses agree (safer).",
    how: [
      "The partition key is hashed onto a token ring; the owning node plus the next RF−1 nodes store replicas.",
      "Any node can be the **coordinator** for a request and forwards it to replicas.",
      "Writes go to a commit log and an in-memory **memtable**, later flushed to immutable **SSTables** (LSM tree) and compacted.",
      "With RF=3, **QUORUM** reads and writes (2 of 3) overlap, giving strong-enough consistency while tolerating one node down.",
      "Conflicts resolve by **last-write-wins** timestamps; deletes are written as **tombstones**.",
    ],
    example: {
      title: "modeling chat messages",
      lines: [
        "Query: latest messages in a channel.",
        "Table: `PRIMARY KEY ((channel_id, bucket), message_id)` with messages sorted descending by `message_id`.",
        "`bucket` (e.g. per 10 days) keeps each partition under ~100 MB, so a busy channel doesn't create a giant partition.",
      ],
    },
    terms: [
      ["Partition key", "Decides which nodes store a row; all rows with the same key live together."],
      ["Clustering column", "Sorts rows within a partition."],
      ["Replication factor", "Number of copies of each row."],
      ["Consistency level", "How many replicas must respond: ONE, QUORUM, ALL, LOCAL_QUORUM."],
      ["Tombstone", "A marker recording a delete, removed later by compaction."],
      ["SSTable", "Immutable sorted file on disk produced by flushing memtables."],
    ],
    mistakes: [
      "Modelling like a relational DB and needing joins or ad-hoc queries.",
      "Unbounded partitions (all events for a user forever) that grow to gigabytes.",
      "Heavy delete patterns that create tombstone buildup and slow reads.",
    ],
    inPractice: [
      "Apple, Netflix and Instagram have run very large Cassandra clusters.",
      "ScyllaDB (C++ rewrite) and Amazon Keyspaces offer Cassandra-compatible APIs.",
    ],
    takeaways: [
      "Leaderless, LSM-based and built for writes and availability.",
      "One table per query; bound partition sizes.",
      "Tune consistency per query; R + W > RF for overlap.",
    ],
  },

  "deep-dives/dynamodb": {
    intro: [
      "Amazon DynamoDB is a fully managed key-value and document database with single-digit-millisecond latency at virtually any scale. You don't manage servers; you design tables around a **partition key** (and optional sort key) and AWS spreads data across partitions automatically.",
      "Success with DynamoDB depends on **access-pattern-first** design and avoiding **hot partitions**. Secondary indexes, streams, transactions and TTL cover most needs without leaving the service.",
    ],
    analogy:
      "DynamoDB is like a giant, self-expanding set of lockers. Each locker is labelled by a key, and the building manager adds more lockers and moves things around as you grow. But if everyone keeps visiting the same locker, that single locker door becomes the bottleneck.",
    how: [
      "Each item has a **partition key** (hashed to pick a partition) and optional **sort key** (orders items within it).",
      "Each partition supports roughly **3,000 read units and 1,000 write units per second**; DynamoDB splits hot partitions over time.",
      "Queries fetch items by partition key, optionally filtered by sort-key ranges; Scans read everything and should be rare.",
      "**GSIs** (global secondary indexes) provide alternative keys for other access patterns, updated asynchronously.",
      "**DynamoDB Streams** emit item changes for triggers, replication and CDC; **TTL** deletes expired items for free.",
    ],
    example: {
      title: "single-table design for orders",
      lines: [
        "`PK = CUSTOMER#42`, `SK = ORDER#2026-11-30#981` → \"orders for customer 42 by date\" is one Query.",
        "`PK = ORDER#981`, `SK = ITEM#1…n` → all line items of an order in one Query.",
        "GSI on `status` + `createdAt` → \"all pending orders today\" for the fulfilment dashboard.",
      ],
    },
    terms: [
      ["Partition key", "Attribute hashed to place an item on a partition."],
      ["Sort key", "Orders items with the same partition key and enables range queries."],
      ["GSI / LSI", "Global and local secondary indexes for alternative access patterns."],
      ["RCU / WCU", "Read and write capacity units used for throughput and billing."],
      ["On-demand vs provisioned", "Pay per request, or reserve throughput in advance."],
      ["Adaptive capacity", "DynamoDB's automatic handling of uneven traffic across partitions."],
    ],
    mistakes: [
      "Low-cardinality partition keys (e.g. `status`), which create hot partitions.",
      "Relying on Scan for regular queries.",
      "Expecting GSIs to be strongly consistent; they're eventually consistent.",
    ],
    inPractice: [
      "Amazon.com's shopping cart and Prime Day traffic run on DynamoDB, peaking at tens of millions of requests per second.",
      "Lyft, Duolingo and Disney+ use it for high-scale, predictable access patterns.",
    ],
    takeaways: [
      "Design keys from access patterns before creating tables.",
      "Spread traffic with high-cardinality partition keys.",
      "Use GSIs, Streams and TTL instead of extra infrastructure.",
    ],
  },

  "deep-dives/postgres": {
    intro: [
      "PostgreSQL is a powerful open-source relational database and the sensible default for most applications. It offers ACID transactions, rich SQL, many index types, JSON support, extensions (PostGIS, pgvector) and strong correctness guarantees.",
      "Understanding how Postgres handles concurrency through **MVCC**, how its **indexes** work and how it scales with **replicas**, partitioning and connection pooling covers most interview questions about relational databases.",
    ],
    analogy:
      "MVCC is like a library that never erases a page. When someone edits a book, a new version of the page is added with a date stamp. Each reader sees the versions that existed when they started reading, so readers and writers never block each other. A cleaner (VACUUM) later removes pages nobody needs anymore.",
    how: [
      "Each row version has transaction IDs marking when it was created and deleted; transactions see a **snapshot**.",
      "Writes go to the **WAL** (write-ahead log) first for durability, then to data pages.",
      "**B-tree** indexes handle equality and range lookups; GIN handles JSON/full-text; GiST handles geo.",
      "**Streaming replication** ships WAL to read replicas; synchronous replicas trade latency for zero data loss.",
      "**VACUUM** reclaims dead row versions; connection poolers like PgBouncer handle many clients efficiently.",
    ],
    example: {
      title: "using EXPLAIN",
      lines: [
        "`SELECT * FROM orders WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 20` on 100M rows.",
        "Without an index: sequential scan, ~**8 seconds**.",
        "With `CREATE INDEX ON orders (customer_id, created_at DESC)`: index scan, ~**2 ms**. Column order matters.",
      ],
    },
    terms: [
      ["MVCC", "Multi-version concurrency control: readers see a consistent snapshot without blocking writers."],
      ["WAL", "Write-ahead log recording changes before they're applied."],
      ["Isolation level", "Read committed, repeatable read or serializable: how much concurrent transactions see of each other."],
      ["VACUUM", "Cleans up dead row versions left by MVCC."],
      ["Composite index", "An index on several columns, used left to right."],
      ["Connection pooling", "Reusing a small set of DB connections for many clients."],
    ],
    mistakes: [
      "Thousands of direct connections: each is a process, so use a pooler.",
      "Long-running transactions that block VACUUM and cause table bloat.",
      "Reading from async replicas right after a write and seeing stale data.",
    ],
    inPractice: [
      "Instagram, Notion and Reddit rely on Postgres, often with application-level sharding.",
      "Managed options: Amazon RDS/Aurora, Google Cloud SQL/AlloyDB, Neon, Supabase.",
    ],
    takeaways: [
      "MVCC lets reads and writes proceed without blocking.",
      "Index for your queries and verify with EXPLAIN.",
      "Scale reads with replicas, connections with pooling, writes with partitioning/sharding.",
    ],
  },

  "deep-dives/elasticsearch": {
    intro: [
      "Elasticsearch is a distributed search and analytics engine built on Apache Lucene. It's used for full-text search (products, documents, logs), filtering and aggregations. Its core is the **inverted index**, which maps each word to the documents containing it.",
      "It's typically a **secondary index**: data lives in a primary database and is copied into Elasticsearch, so search results can be slightly behind (near real-time, usually about 1 second).",
    ],
    analogy:
      "An inverted index is like the index at the back of a textbook. Instead of reading every page to find \"photosynthesis\", you look the word up and get the list of page numbers immediately.",
    how: [
      "Documents are analysed: text is split into tokens, lowercased, stemmed (\"running\" → \"run\"), and stop words removed.",
      "Tokens go into an inverted index inside immutable **segments**; a **refresh** (default 1 s) makes new documents searchable.",
      "An index is split into **shards** (spread across nodes) with **replicas** for availability and read throughput.",
      "A query is sent to every relevant shard; each returns its top hits, and a coordinator merges them (**scatter-gather**).",
      "Relevance is scored with **BM25**, combined with filters, boosts and aggregations.",
    ],
    example: {
      title: "product search",
      lines: [
        "Query: `wireless headphnes` (typo) with filters brand=Sony, price < 200.",
        "Fuzzy matching corrects \"headphnes\", BM25 ranks matches, filters cut the candidate set from 5M to 3K products.",
        "Aggregations return facet counts (brands, price ranges) in the same request in ~30 ms.",
      ],
    },
    terms: [
      ["Inverted index", "A map from terms to the documents that contain them."],
      ["Analyzer", "The pipeline that turns text into searchable tokens."],
      ["Shard / replica", "A partition of an index, and its copy."],
      ["BM25", "The default relevance scoring algorithm, based on term frequency and rarity."],
      ["Refresh interval", "How often new writes become visible to search."],
    ],
    mistakes: [
      "Using Elasticsearch as the primary source of truth.",
      "Too many small shards, which waste memory and slow cluster operations.",
      "Deep pagination with from/size; use `search_after` instead.",
    ],
    inPractice: [
      "Wikipedia, GitHub and Uber use Elasticsearch for search and log analytics.",
      "OpenSearch (AWS fork) and Solr are close alternatives; the ELK stack is common for logs.",
    ],
    takeaways: [
      "Inverted index + analyzers make text search fast and fuzzy.",
      "Sync from the source of truth via CDC; accept ~1 s lag.",
      "Size shards sensibly and paginate with search_after.",
    ],
  },

  "deep-dives/zookeeper": {
    intro: [
      "Apache ZooKeeper is a **coordination service**: a small, strongly consistent, replicated store that distributed systems use for leader election, configuration, service discovery, group membership and distributed locks. It's not for application data, only for small pieces of critical coordination state.",
      "Its data model is a tree of **znodes** (like a file system). Special node types (**ephemeral** and **sequential**) and **watches** make coordination recipes simple. etcd and Consul fill the same role in newer stacks.",
    ],
    analogy:
      "ZooKeeper is like a referee's notebook that every player trusts. It records who the captain is, who's on the field and the current rules. If a player leaves the field, their name is automatically erased, and anyone watching the page is told immediately.",
    how: [
      "An **ensemble** of 3 or 5 servers elects a leader using the ZAB consensus protocol; writes need a majority.",
      "Clients hold **sessions** with heartbeats; **ephemeral znodes** are deleted when the session ends.",
      "**Sequential znodes** get an increasing number appended, useful for queues, locks and elections.",
      "**Watches** notify clients once when a znode changes, so they can react without polling.",
      "Leader election recipe: each candidate creates an ephemeral sequential node; the lowest number is leader; others watch the node just before theirs.",
    ],
    example: {
      title: "leader election",
      lines: [
        "Three workers create `/election/n_0001`, `n_0002`, `n_0003`. The owner of 0001 is leader.",
        "Worker 1 crashes → its session expires → `n_0001` disappears.",
        "Worker 2 was watching 0001, gets notified, sees it's now the lowest and becomes leader. No herd of all workers waking up.",
      ],
    },
    terms: [
      ["Znode", "A node in ZooKeeper's tree that stores a small amount of data."],
      ["Ephemeral node", "A znode deleted automatically when its client session ends."],
      ["Watch", "A one-time notification of a znode change."],
      ["Ensemble", "The set of ZooKeeper servers replicating state."],
      ["ZAB", "ZooKeeper Atomic Broadcast, its consensus protocol."],
    ],
    mistakes: [
      "Storing large or high-churn data in ZooKeeper.",
      "All clients watching the same node, so one change wakes up thousands (herd effect).",
      "Ignoring session expiry: a paused leader may still think it's leader; use fencing.",
    ],
    inPractice: [
      "Hadoop, HBase and older Kafka versions depend on ZooKeeper.",
      "Kubernetes uses etcd for the same purpose; Kafka replaced ZooKeeper with KRaft.",
    ],
    takeaways: [
      "Small, strongly consistent state for coordination only.",
      "Ephemeral + sequential nodes + watches = elections and locks.",
      "Odd-sized ensembles (3/5) tolerate 1/2 failures.",
    ],
  },

  "deep-dives/flink": {
    intro: [
      "Apache Flink is a **stream processing** engine: it runs computations continuously over unbounded event streams, such as counting clicks per minute, detecting fraud patterns or joining streams, with low latency and correct results even when events arrive late or machines fail.",
      "Its standout features are **event-time processing** with watermarks, **stateful operators** whose state is checkpointed, and **exactly-once** guarantees when paired with suitable sources and sinks.",
    ],
    analogy:
      "Flink is like an assembly line that never stops. Each station (operator) keeps a notebook of running totals. Every few seconds, a photographer snapshots every notebook at the same moment (checkpoint). If a station breaks, the line restarts from the last photo and replays the parts since then, so nothing is double-counted.",
    how: [
      "A job is a graph of operators (map, filter, keyBy, window, join) that runs in parallel across task slots.",
      "`keyBy` partitions the stream so all events for a key go to the same parallel instance, which holds that key's **state**.",
      "Windows (tumbling, sliding, session) group events by **event time**; **watermarks** say when a window can close.",
      "Periodic **checkpoints** (Chandy-Lamport style barriers) snapshot all state to durable storage.",
      "On failure, Flink restores state from the last checkpoint and rewinds sources (e.g. Kafka offsets) to replay.",
    ],
    example: {
      title: "fraud rule",
      lines: [
        "Rule: alert if one card makes more than 3 transactions in 60 seconds from different countries.",
        "`keyBy(cardId)` → sliding 60 s window → count distinct countries → alert if > 1 and count > 3.",
        "State: one small record per active card. Throughput: hundreds of thousands of events/s with sub-second alerts.",
      ],
    },
    terms: [
      ["Stateful operator", "A processing step that remembers information across events."],
      ["Watermark", "A timestamp indicating no older events are expected (within tolerance)."],
      ["Checkpoint", "A consistent snapshot of all operator state for recovery."],
      ["Savepoint", "A manually triggered checkpoint used for upgrades and migrations."],
      ["Backpressure", "Slowing upstream operators when downstream ones can't keep up."],
    ],
    mistakes: [
      "Using processing time when correctness depends on when events actually happened.",
      "Unbounded state (never expiring keys) that grows until the job fails.",
      "Non-transactional sinks that duplicate output after recovery.",
    ],
    inPractice: [
      "Alibaba, Uber, Netflix and Stripe run Flink for real-time analytics and fraud detection.",
      "Managed options: Amazon Managed Service for Apache Flink, Confluent Cloud for Flink.",
    ],
    takeaways: [
      "Event time + watermarks give correct windowed results.",
      "Checkpointed state enables exactly-once processing.",
      "Key by entity, and give state a TTL.",
    ],
  },

  "deep-dives/temporal": {
    intro: [
      "Temporal is a **durable execution** platform. You write long-running business workflows (order fulfilment, onboarding, payments, AI agents) as ordinary code, and Temporal guarantees they run to completion even if servers crash, deploys happen or steps take days.",
      "It works by recording every step's result in an **event history**. If a worker dies, another one **replays** the workflow code against that history to rebuild its state and continues exactly where it left off.",
    ],
    analogy:
      "It's like following a recipe while a friend writes down every step you've completed. If you get called away mid-cooking, anyone can pick up the notebook, quickly re-trace what's done without re-doing it, and carry on from the next step.",
    how: [
      "You write a **workflow** function (deterministic orchestration logic) and **activities** (side effects: API calls, DB writes).",
      "Starting a workflow creates an event history in the Temporal server; workers poll **task queues** for work.",
      "When the workflow calls an activity, Temporal schedules it with **retries, timeouts and backoff**, and records the result.",
      "Timers (`sleep 3 days`) are durable: no worker holds a thread while waiting.",
      "On failure or redeploy, the workflow is **replayed**: completed steps return their recorded results instantly.",
    ],
    example: {
      title: "subscription renewal",
      lines: [
        "Workflow: charge card → if failed, wait 1 day and retry (up to 3×) → if still failing, email user and suspend.",
        "In plain code with Temporal, this is a loop with `sleep(1 day)`; it survives restarts across the whole 3 days.",
        "Without it, you'd need cron jobs, state tables and retry bookkeeping spread across services.",
      ],
    },
    terms: [
      ["Workflow", "Deterministic code that orchestrates steps and is durably persisted."],
      ["Activity", "A unit of side-effecting work, retried automatically."],
      ["Event history", "The recorded log of everything a workflow did."],
      ["Replay", "Re-running workflow code against history to rebuild state."],
      ["Determinism", "Workflow code must produce the same decisions on replay (no random/time calls directly)."],
    ],
    mistakes: [
      "Calling APIs, random or current time directly inside workflow code, which breaks replay.",
      "Changing workflow code without versioning while old executions are still running.",
      "Huge payloads in history; store large data elsewhere and pass references.",
    ],
    inPractice: [
      "Temporal grew out of Uber's Cadence; Netflix, Stripe, Snap and Coinbase use it for critical workflows.",
      "AWS Step Functions and Azure Durable Functions are related managed alternatives.",
    ],
    takeaways: [
      "Durable execution turns failure-prone multi-step flows into plain code.",
      "Workflows orchestrate deterministically; activities do side effects.",
      "Retries, timers and sagas come built in.",
    ],
  },

  "deep-dives/api-gateway": {
    intro: [
      "An **API gateway** is the single entry point in front of your backend services. It handles cross-cutting concerns such as authentication, rate limiting, routing, TLS, request transformation and observability, so individual services don't each reimplement them.",
      "Gateways simplify clients (one domain, one auth scheme) and protect services, but they become a critical dependency: they need to be highly available, fast and carefully configured.",
    ],
    analogy:
      "An API gateway is like a hotel reception desk. Guests don't wander into the kitchen or laundry room; they go to reception, which checks who they are, applies house rules and directs each request to the right department.",
    how: [
      "A client calls `api.example.com/orders/42`; TLS terminates at the gateway.",
      "The gateway **authenticates** (validates JWT/API key) and applies **rate limits** per key or tenant.",
      "It **routes** the request by path, header or version to the right service, with load balancing and health checks.",
      "It can apply timeouts, retries, circuit breaking, caching and request/response transformation.",
      "It emits logs, metrics and trace headers for every request.",
    ],
    example: {
      title: "rate limits per plan",
      lines: [
        "Free plan: 60 requests/min. Pro plan: 1,000 requests/min. Enterprise: custom.",
        "The gateway reads the plan from the API key and enforces limits with a token bucket in Redis.",
        "Backend services never see the over-limit traffic; clients get 429 with `Retry-After`.",
      ],
    },
    terms: [
      ["Reverse proxy", "A server that forwards client requests to backend servers."],
      ["BFF", "Backend for frontend: a gateway tailored to one client type, e.g. mobile."],
      ["TLS termination", "Decrypting HTTPS at the gateway before forwarding."],
      ["Request routing", "Choosing a backend service based on the request."],
      ["Service mesh", "Sidecar proxies handling service-to-service traffic, complementing the edge gateway."],
    ],
    mistakes: [
      "Putting business logic in the gateway, turning it into a monolith.",
      "A single gateway deployment as a single point of failure.",
      "Inconsistent timeouts between gateway and services, causing duplicate work.",
    ],
    inPractice: [
      "Kong, AWS API Gateway, Apigee, Envoy and NGINX are widely used.",
      "Netflix's Zuul and Amazon's internal gateways pioneered edge routing at scale.",
    ],
    takeaways: [
      "Centralize auth, rate limits, routing and observability at the edge.",
      "Keep business logic out of it.",
      "Run it highly available; it's on every request path.",
    ],
  },

  "deep-dives/cdc": {
    intro: [
      "**Change Data Capture (CDC)** streams every insert, update and delete from a database to other systems in near real time. Instead of the application writing to the database and also to a search index, cache or warehouse (and risking inconsistency), CDC reads the database's own **transaction log** and publishes changes as events.",
      "CDC is how you keep derived systems (Elasticsearch, Redis, data warehouses, microservices) in sync with a source of truth reliably and in order.",
    ],
    analogy:
      "CDC is like a court stenographer recording everything said in a courtroom. Instead of asking each witness to also send notes to the newspaper, the newspaper simply reads the official transcript, which is complete and in order.",
    how: [
      "The database writes every change to its log (Postgres WAL, MySQL binlog).",
      "A CDC connector (e.g. **Debezium**) reads the log, starting with an initial **snapshot** of existing data.",
      "Each change becomes an event `{before, after, op, ts}` published to Kafka, typically one topic per table, keyed by primary key.",
      "Consumers update search indexes, caches, warehouses or trigger business logic, idempotently.",
      "The connector tracks its log position, so it resumes after restarts without missing changes.",
    ],
    example: {
      title: "keeping search in sync",
      lines: [
        "Dual write: app updates Postgres, then Elasticsearch. If the second call fails, search is wrong forever.",
        "CDC: app updates only Postgres. Debezium emits `products` changes → indexer updates Elasticsearch within ~1 s.",
        "If Elasticsearch is down for 10 minutes, events wait in Kafka and are applied when it recovers.",
      ],
    },
    terms: [
      ["Transaction log", "The database's ordered record of all changes (WAL, binlog)."],
      ["Debezium", "Popular open-source CDC platform built on Kafka Connect."],
      ["Initial snapshot", "Copying existing data before streaming new changes."],
      ["Outbox pattern", "Writing domain events to an outbox table so CDC publishes them reliably."],
      ["Schema evolution", "Handling column changes without breaking consumers."],
    ],
    mistakes: [
      "Dual writes from application code instead of CDC or an outbox.",
      "Exposing raw table schemas as public events; internal refactors then break consumers.",
      "Letting a stalled connector hold the WAL, which fills the database disk.",
    ],
    inPractice: [
      "LinkedIn (Databus), Netflix (DBLog), Shopify and Airbnb use CDC to feed search and analytics.",
      "Managed options: AWS DMS, Google Datastream, Fivetran and Confluent connectors.",
    ],
    takeaways: [
      "Read the database log instead of dual writing.",
      "Key events by primary key to keep per-row order.",
      "Use the outbox pattern for clean domain events.",
    ],
  },

  "deep-dives/vector-databases": {
    intro: [
      "A vector database stores **embeddings** (lists of numbers representing meaning) and finds the ones most similar to a query vector. This powers semantic search, recommendations and retrieval-augmented generation (RAG) for LLMs.",
      "Comparing a query against millions of vectors one by one is too slow, so vector databases use **approximate nearest neighbour (ANN)** indexes such as **HNSW** or **IVF**, trading a tiny bit of accuracy for huge speedups.",
    ],
    analogy:
      "Imagine every document placed as a point on a huge map where similar topics sit close together. A vector search asks \"what's near this point?\" An ANN index is like a road network with highways and local streets that lets you reach the right neighbourhood quickly instead of visiting every house.",
    how: [
      "An embedding model converts text/images into vectors (e.g. 768 or 1,536 dimensions).",
      "Vectors are inserted with metadata (source, tenant, date) into an ANN index.",
      "**HNSW** builds a multi-layer graph; search starts at the top layer and greedily moves toward closer neighbours.",
      "Queries return the top-k by **cosine similarity** or dot product, usually with metadata **filters**.",
      "Tune recall vs latency (e.g. HNSW `ef_search`); combine with keyword search for **hybrid retrieval**.",
    ],
    example: {
      title: "memory sizing",
      lines: [
        "10M chunks × 1,536 dimensions × 4 bytes ≈ **61 GB** of raw vectors, plus ~30–50% for HNSW graph links.",
        "**Product quantization** compresses to ~1/16 of that, at a small recall cost.",
        "With HNSW, a top-10 query takes ~5 ms with ~95% recall instead of a ~2 s exact scan.",
      ],
    },
    terms: [
      ["Embedding", "A vector representation of content where similar meanings are close together."],
      ["ANN", "Approximate nearest neighbour search: fast, with high but not perfect recall."],
      ["HNSW", "Hierarchical navigable small world graph, a popular ANN index."],
      ["Recall@k", "Fraction of true nearest neighbours found in the top-k results."],
      ["Hybrid search", "Combining vector similarity with keyword (BM25) search."],
    ],
    mistakes: [
      "Mixing embeddings from different models in one index.",
      "Filtering after retrieval and ending up with too few results.",
      "Skipping keyword search, so exact names, codes and IDs are missed.",
    ],
    inPractice: [
      "Pinecone, Weaviate, Milvus, Qdrant and pgvector are common; Elasticsearch and OpenSearch support vectors too.",
      "Spotify, Notion AI and many RAG systems use vector retrieval for semantic search.",
    ],
    takeaways: [
      "Embeddings turn meaning into geometry.",
      "ANN indexes trade a little recall for big speed.",
      "Hybrid search + metadata filters work best in practice.",
    ],
  },

  "deep-dives/probabilistic-structures": {
    intro: [
      "Probabilistic data structures answer questions about huge datasets using a tiny, fixed amount of memory, in exchange for small, controlled errors. They answer things like \"have we seen this URL before?\", \"how many unique visitors today?\" or \"how often does this item appear?\".",
      "The three classics are **Bloom filters** (set membership), **HyperLogLog** (count distinct) and **Count-Min Sketch** (frequency). Each is far smaller than storing the raw data.",
    ],
    analogy:
      "A Bloom filter is like a bouncer with a fuzzy memory of faces. If they say \"never seen you\", that's definitely true. If they say \"I think you've been here\", they might occasionally be confusing you with someone similar.",
    how: [
      "**Bloom filter:** a bit array plus k hash functions. Adding sets k bits; checking tests them. Any 0 → definitely absent; all 1s → probably present.",
      "**HyperLogLog:** hashes each item and records the longest run of leading zeros per bucket; from that, it estimates the number of distinct items with ~1% error.",
      "**Count-Min Sketch:** a small 2D table of counters; each item increments one counter per row. The minimum across rows estimates its count (never underestimates).",
      "All three can be **merged** across machines, which makes them ideal for distributed counting.",
      "Size them from the acceptable error rate and expected item count.",
    ],
    example: {
      title: "memory savings",
      lines: [
        "Unique visitors: storing 100M user IDs exactly ≈ 1.6 GB. HyperLogLog: **12 KB** with ~0.8% error.",
        "Seen-URL check for 1B URLs at 1% false positives: Bloom filter ≈ **1.2 GB** vs tens of GB for a hash set.",
        "Top searched terms: Count-Min Sketch of a few MB tracks frequencies over billions of queries.",
      ],
    },
    terms: [
      ["False positive", "Saying an item is present when it isn't (Bloom filters can do this)."],
      ["False negative", "Saying an item is absent when it's present (Bloom filters never do this)."],
      ["Cardinality estimation", "Estimating the number of distinct elements."],
      ["HyperLogLog", "Algorithm estimating distinct counts in kilobytes."],
      ["Count-Min Sketch", "Fixed-size table that estimates item frequencies."],
    ],
    mistakes: [
      "Using them where exact answers are legally required (billing, balances).",
      "Undersizing a Bloom filter, so false positives grow rapidly as it fills.",
      "Expecting to delete from a standard Bloom filter (use a counting Bloom filter or cuckoo filter).",
    ],
    inPractice: [
      "Cassandra and HBase use Bloom filters to skip SSTables that can't contain a key.",
      "Redis offers `PFADD/PFCOUNT` (HyperLogLog); Google Analytics-style systems use HLL for unique counts.",
    ],
    takeaways: [
      "Trade tiny error for massive memory savings.",
      "Bloom: membership; HLL: distinct count; CMS: frequency.",
      "Mergeable, so perfect for distributed systems.",
    ],
  },

  "deep-dives/geo-search": {
    intro: [
      "Geospatial search answers \"what's near here?\": nearby drivers, restaurants, friends or delivery partners. Comparing every point's distance to the user doesn't scale, so systems use **spatial indexes** that group nearby locations into cells.",
      "The common approaches are **geohash** (string prefixes), **quadtrees** (adaptive square cells), **Google S2** and **Uber H3** (hexagons). The right one depends on whether points move often, how uneven density is and which databases you use.",
    ],
    analogy:
      "It's like organizing a country by postcodes. Nearby houses share the start of their postcode, so finding everything near you means looking up your postcode area and the neighbouring ones instead of checking every address.",
    how: [
      "Encode each location into a cell ID at a chosen precision (geohash string, quadtree node, S2/H3 cell).",
      "Store points indexed by cell ID: in Redis GEO, Postgres/PostGIS, Elasticsearch or an in-memory map.",
      "For a query, compute the user's cell plus the neighbouring cells covering the radius.",
      "Fetch candidates from those cells, then compute exact distance and filter.",
      "For moving objects (drivers), update cells frequently in memory; for static ones (shops), precompute and cache.",
    ],
    example: {
      title: "geohash vs H3",
      lines: [
        "Geohash cells are rectangles that distort near the poles and have neighbours at uneven distances.",
        "H3 hexagons have 6 equidistant neighbours, making \"k rings\" around a point clean for ETAs and surge zones.",
        "Quadtrees split dense downtown areas into small cells and leave empty countryside as big cells.",
      ],
    },
    terms: [
      ["Geohash", "Base32 string encoding of a location; longer means more precise."],
      ["Quadtree", "Tree that splits space into four quadrants until each has few points."],
      ["H3", "Uber's hierarchical hexagonal grid system."],
      ["S2", "Google's hierarchy of cells on a sphere, used in Maps."],
      ["k-ring", "All cells within k steps of a given cell."],
    ],
    mistakes: [
      "Searching only the centre cell and missing results across a boundary.",
      "Updating a persistent database index on every GPS ping of a moving object.",
      "Using fixed cell sizes for areas with wildly different density.",
    ],
    inPractice: [
      "Uber uses H3; Google Maps and Foursquare use S2; Redis GEO uses geohash under the hood.",
      "PostGIS powers many location apps with R-tree (GiST) indexes.",
    ],
    takeaways: [
      "Cells turn distance search into key lookups.",
      "Always search neighbouring cells, then filter by exact distance.",
      "Keep moving objects in memory; cache static ones.",
    ],
  },
};
