import { Guide } from "@/lib/types";

export const fundamentalsGuides: Record<string, Guide> = {
  "fundamentals/interview-framework": {
    intro: [
      "A system design interview is not a quiz with one right answer. It is a 45–60 minute conversation where the interviewer watches **how you think**: how you turn a vague prompt (\"design WhatsApp\") into concrete requirements, how you choose between options, and how you reason about what breaks.",
      "Senior and staff candidates usually fail for process reasons, not knowledge gaps: they jump straight to boxes and arrows, spend 20 minutes on the database schema, or never get to failure modes. A simple, repeatable framework fixes that and keeps you in control of the clock.",
    ],
    analogy:
      "Think of an architect meeting a client. A good architect doesn't start drawing walls. They first ask how many people will live there, what the budget is and whether it needs to survive earthquakes, then sketch a rough plan, and only then zoom into the tricky parts like the staircase or the foundation.",
    how: [
      "**Clarify scope (≈5 min).** Ask who the users are, the 2–3 core features, and what is explicitly out of scope. Write them down so you and the interviewer agree.",
      "**Non-functional requirements (≈3 min).** Scale (daily users), latency targets (p99), availability (99.9% vs 99.99%), consistency needs and cost. These drive almost every later decision.",
      "**Back-of-the-envelope estimates (≈3 min).** Requests per second, storage per year, bandwidth. Only compute numbers that change a decision, such as \"does this fit on one database?\".",
      "**API and data model (≈7 min).** List the 3–5 key endpoints and the main entities. Your read/write patterns pick the database, not the other way around.",
      "**High-level design (≈10 min).** Draw the simplest design that works and walk a request through it end to end.",
      "**Deep dives (≈15 min).** Pick the 2–3 hardest problems (hot keys, fan-out, consistency, failure) and go deep. Ask the interviewer which they care about most.",
      "**Wrap up.** Name bottlenecks, what you'd monitor, and how the design evolves at 10× scale.",
    ],
    example: {
      title: "opening a \"design a URL shortener\" interview",
      lines: [
        "**You:** \"Before designing, let me confirm scope: users create short links and get redirected. Analytics and custom aliases are nice-to-have. Is that right?\"",
        "**You:** \"Assume 100M new links/month and 100 reads per write. That's ~40 writes/s and ~4,000 reads/s (peaks ~20K/s). 5 years × 1.2B links × 500 B ≈ 3 TB.\"",
        "**Conclusion:** a single relational DB could store it, but reads dominate, so a cache in front is the first scaling lever. You've now justified your architecture with numbers in under 10 minutes.",
      ],
    },
    terms: [
      ["Functional requirements", "What the system must do: features such as \"send a message\" or \"upload a photo\"."],
      ["Non-functional requirements", "How well it must do it: latency, availability, durability, consistency, cost."],
      ["p99 latency", "The latency 99% of requests are faster than. Tail latency is what users notice."],
      ["Deep dive", "Focused discussion of one hard part of the design, usually where the interview is won or lost."],
      ["One-way door", "A decision that is expensive to reverse (data model, shard key), so it deserves extra care."],
    ],
    mistakes: [
      "Drawing boxes before agreeing on requirements: you end up designing the wrong system.",
      "Spending half the interview on estimates or the schema and never reaching failure modes.",
      "Listing technologies (\"Kafka, Redis, Cassandra\") without saying **why** each one is there.",
      "Waiting for the interviewer to drive. Seniors propose the agenda and check in.",
    ],
    inPractice: [
      "Real design reviews (RFCs) at companies like Google, Amazon and Uber follow the same shape: context, goals/non-goals, proposal, alternatives, risks.",
      "Amazon's \"working backwards\" and Google's design docs both force requirements and non-goals before solutions.",
    ],
    takeaways: [
      "Requirements and numbers first; boxes second.",
      "Every component needs a reason to exist that you can say out loud.",
      "Spend the most time on the hardest 2–3 problems and on what fails.",
    ],
  },

  "fundamentals/back-of-envelope": {
    intro: [
      "Back-of-the-envelope estimation means quickly computing rough numbers (requests per second, storage, bandwidth, memory) to decide what kind of system you need. The goal is the **order of magnitude**, not precision: is this 10 requests per second or 100,000? 1 GB or 1 PB?",
      "These numbers turn opinions into decisions. If writes are 50/s, a single Postgres server is fine. If they are 500,000/s, you need sharding, queues and a write-optimized store, and you can say so with confidence.",
    ],
    analogy:
      "It's like planning a wedding. You don't need the exact guest count to the person, but you must know whether it's 50 or 5,000 people, because that decides whether you book a restaurant or a stadium.",
    how: [
      "Start from **daily active users (DAU) × actions per user per day** to get requests per day.",
      "Convert to per second: a day has ~86,400 seconds, so round to **10⁵**. 1M requests/day ≈ 12/s; 1B/day ≈ 12,000/s.",
      "Multiply by a **peak factor** (2–3× for normal apps, 10× for flash events) to size for the busiest moment.",
      "Storage = objects per day × size × retention days × replication factor (usually 3).",
      "Bandwidth = requests/s × response size. Cache size ≈ 20% of daily read volume (the 80/20 rule).",
      "Compare against single-machine limits (a DB node does ~10K writes/s, a server ~10–50K simple requests/s) to decide whether you need to scale out.",
    ],
    example: {
      title: "a photo-sharing app",
      lines: [
        "500M DAU, each uploads **1 photo/day** of 500 KB and views 100 photos/day.",
        "Uploads: 500M / 10⁵ s ≈ **5,000 writes/s** (peak ~15,000/s).",
        "Views: 500M × 100 / 10⁵ ≈ **500,000 reads/s**, so reads dominate 100:1 and need CDN + cache.",
        "Storage/year: 500M × 500 KB × 365 ≈ **91 PB**, ×3 replicas ≈ 270 PB, so object storage (S3), not a database.",
      ],
    },
    terms: [
      ["QPS", "Queries (requests) per second."],
      ["Peak factor", "How much busier the busiest moment is than the average."],
      ["Replication factor", "How many copies of data are stored for durability (commonly 3)."],
      ["Working set", "The subset of data that is accessed frequently and is worth caching."],
      ["Order of magnitude", "A factor of 10. Estimates aim to be right within one."],
    ],
    mistakes: [
      "Being too precise (\"11,574 QPS\"). Round aggressively; 12K is fine.",
      "Forgetting peaks: averages hide the 10× spike that takes you down.",
      "Forgetting replication and indexes when sizing storage.",
      "Computing numbers that don't change any decision. Estimate only what matters.",
    ],
    inPractice: [
      "Capacity planning teams at Netflix, Meta and Google use the same math, with real telemetry, to pre-provision for launches and events.",
      "Cloud cost forecasts start from the same requests × size × retention formula.",
    ],
    takeaways: [
      "1 day ≈ 10⁵ seconds; 1M/day ≈ 12/s.",
      "Size for peak, not average, and remember ×3 replication.",
      "Use estimates to decide: one box, or a distributed system?",
    ],
  },

  "fundamentals/scalability-availability": {
    intro: [
      "**Scalability** is the ability to handle more load by adding resources. **Availability** is the percentage of time the system works. They are related but different: a system can scale to millions of users and still be down for an hour a week.",
      "The two basic ways to scale are **vertical** (a bigger machine) and **horizontal** (more machines). Horizontal scaling is how large systems grow, but it only works cleanly when servers are **stateless**, meaning any server can handle any request because state lives in a shared database or cache.",
    ],
    analogy:
      "A restaurant can scale vertically by hiring a faster chef, but there's a limit to how fast one person can cook. It scales horizontally by adding more chefs who all follow the same recipes and share the same pantry. If the pantry is the only one in town, though, the whole restaurant stops when it's closed.",
    how: [
      "Make app servers stateless and put them behind a **load balancer** so you can add or remove servers freely.",
      "Move state into **databases, caches and object storage** that are themselves replicated.",
      "Remove single points of failure: run at least two of everything across **availability zones** (separate data centres).",
      "Define **SLIs** (what you measure, like success rate) and **SLOs** (targets, like 99.9%). The gap is your **error budget**.",
      "Plan **graceful degradation**: serve cached or partial results, shed low-priority load, or go read-only instead of failing completely.",
    ],
    example: {
      title: "availability math",
      lines: [
        "**Services in series multiply:** a request that needs a load balancer (99.99%), app (99.9%) and database (99.9%) is available 0.9999 × 0.999 × 0.999 ≈ **99.79%**, about 18 hours of downtime a year.",
        "**Redundancy in parallel adds nines:** two independent app servers at 99.9% each: 1 − 0.001² = **99.9999%**.",
        "**Nines in time:** 99.9% ≈ 8.8 h/year, 99.99% ≈ 53 min/year, 99.999% ≈ 5 min/year.",
      ],
    },
    terms: [
      ["Horizontal scaling", "Adding more machines that share the load."],
      ["Vertical scaling", "Moving to a bigger, faster machine."],
      ["Stateless service", "A server that keeps no user data between requests, so any instance can serve anyone."],
      ["SLO / SLI", "Service Level Objective (target) and Indicator (the metric measured against it)."],
      ["Error budget", "Allowed unreliability (1 − SLO), spent on releases and experiments."],
      ["Availability zone", "An isolated data centre within a cloud region."],
    ],
    mistakes: [
      "Storing sessions in server memory, which breaks horizontal scaling and load balancing.",
      "Calling a system highly available while it depends on one database, one region or one DNS provider.",
      "Chasing 99.999% when the business only needs 99.9%: each extra nine costs far more.",
    ],
    inPractice: [
      "AWS publishes SLAs per service (for example 99.99% for many) and customers architect across zones to meet their own SLOs.",
      "Google SRE popularized error budgets: when the budget is spent, feature launches pause until reliability recovers.",
    ],
    takeaways: [
      "Stateless servers + shared state = easy horizontal scaling.",
      "Dependencies in series lower availability; redundancy raises it.",
      "Set SLOs from user needs and degrade gracefully instead of failing hard.",
    ],
  },

  "fundamentals/cap-consistency": {
    intro: [
      "When data is copied across several machines, those copies can briefly disagree. **Consistency models** describe what a reader is guaranteed to see. The strictest (**linearizable**) makes the system behave like a single copy; the loosest (**eventual**) only promises that copies converge if writes stop.",
      "The **CAP theorem** says that during a network partition (machines can't talk to each other) a system must choose between **consistency** (refuse some requests) and **availability** (answer, possibly with stale data). **PACELC** adds the everyday trade-off: even without partitions, you trade **latency** against consistency.",
    ],
    analogy:
      "Imagine two bank branches whose phone line goes down. Either they stop allowing withdrawals until the line is back (consistent but unavailable), or they keep serving customers and reconcile later, risking someone overdrawing (available but inconsistent).",
    how: [
      "Data is replicated to N nodes. A write goes to some of them; a read asks some of them.",
      "**Quorums:** if you wait for W nodes on writes and read from R nodes, and **R + W > N**, every read set overlaps the latest write set.",
      "**Strong consistency** typically uses a leader or consensus (Raft/Paxos), adding latency per write.",
      "**Eventual consistency** acknowledges quickly and syncs in the background, so reads may be stale for a while.",
      "Most products need **session guarantees** such as read-your-own-writes, which are cheaper than global strong consistency.",
    ],
    example: {
      title: "N = 3 replicas",
      lines: [
        "**W = 2, R = 2 → R + W = 4 > 3:** a read always touches at least one replica with the newest write. Survives 1 node down.",
        "**W = 1, R = 1 → 2 ≤ 3:** fastest, but a read can hit a replica that missed the write → stale data.",
        "**W = 3, R = 1:** reads are fast and fresh, but any single node failure blocks writes.",
      ],
    },
    terms: [
      ["Partition", "A network failure that splits nodes into groups that can't communicate."],
      ["Linearizability", "Every operation appears to happen instantly at one point in time, like a single copy."],
      ["Eventual consistency", "Replicas converge to the same value if no new writes arrive."],
      ["Quorum", "The minimum number of replicas that must respond for an operation to succeed."],
      ["Read-your-writes", "A user always sees their own latest changes, even if others may not yet."],
    ],
    mistakes: [
      "Saying \"we pick CA\": partitions happen in any distributed system, so the real choice is C vs A when they do.",
      "Assuming quorums alone guarantee linearizability (clock skew and sloppy quorums can still break it).",
      "Using strong consistency everywhere and paying latency for data like likes or view counts.",
    ],
    inPractice: [
      "Google Spanner and CockroachDB favour consistency (CP); Cassandra and DynamoDB default to availability with tunable consistency.",
      "Bank balances use strong consistency; social feeds and view counters tolerate eventual consistency.",
    ],
    takeaways: [
      "CAP only matters during partitions; PACELC is the daily latency-vs-consistency trade-off.",
      "R + W > N gives overlapping reads and writes.",
      "Choose consistency per operation, not per system.",
    ],
  },

  "fundamentals/caching": {
    intro: [
      "A **cache** stores copies of frequently used data in fast memory so you don't recompute or re-fetch it. Reading from Redis takes under a millisecond; a database query can take 5–50 ms. Because most traffic hits a small set of popular items, a cache can absorb 90%+ of reads.",
      "Caching is easy to add and hard to get right. The difficult parts are **keeping cached data fresh** (invalidation) and **protecting the database** when many cache entries disappear at once.",
    ],
    analogy:
      "A cache is like keeping your most-used spices on the counter instead of walking to the basement pantry each time. It's much faster, but if someone replaces the pantry jar with a new brand, your counter jar is now out of date until you refresh it.",
    how: [
      "**Cache-aside (most common):** the app checks the cache; on a miss it reads the database and stores the result with a TTL (time to live).",
      "On writes, update the database and then **delete** the cache key so the next read reloads fresh data.",
      "Add **TTL jitter** (±10–30%) so thousands of keys don't expire at the same moment.",
      "Protect hot keys with **request coalescing**: when one popular key expires, let one request rebuild it while the others wait.",
      "Use multiple layers: browser → CDN → in-process cache → distributed cache → database.",
    ],
    example: {
      title: "a product page",
      lines: [
        "Traffic: **10,000 reads/s**; database query cost 20 ms; Redis lookup 0.5 ms.",
        "With a **95% hit ratio**, only 500 reads/s reach the database instead of 10,000: a 20× reduction.",
        "Average latency ≈ 0.95 × 0.5 ms + 0.05 × 20.5 ms ≈ **1.5 ms** instead of 20 ms.",
        "If all keys expire together, the DB suddenly gets 10,000 reads/s: that's why jitter and coalescing matter.",
      ],
    },
    terms: [
      ["Hit ratio", "The share of reads served from the cache."],
      ["TTL", "Time to live: how long an entry stays before it expires."],
      ["Cache-aside", "The app manages the cache itself: read cache, fall back to DB, populate cache."],
      ["Invalidation", "Removing or updating stale cached entries after the source data changes."],
      ["Thundering herd", "Many requests miss the same key at once and overload the backend."],
      ["Eviction policy", "How the cache chooses what to drop when memory is full (LRU, LFU, TTL)."],
    ],
    mistakes: [
      "Updating the cache on write instead of deleting it: concurrent requests can leave stale values.",
      "Same TTL for everything, which causes synchronized expiry (an \"avalanche\").",
      "Caching personalized data under a shared key and leaking one user's data to another.",
      "Treating the cache as the source of truth: caches can be evicted or lost at any time.",
    ],
    inPractice: [
      "Facebook's Memcache fleet serves billions of reads per second in front of MySQL.",
      "Twitter/X timelines are precomputed and served from Redis; Netflix uses EVCache for personalization data.",
    ],
    takeaways: [
      "Cache-aside + delete-on-write is the safe default.",
      "Add jitter and request coalescing to protect the database.",
      "The cache is a performance layer, never the source of truth.",
    ],
  },

  "fundamentals/load-balancing-networking": {
    intro: [
      "A **load balancer** spreads incoming requests across many servers so no single server is overwhelmed, and it routes around servers that fail. It's the front door of almost every scalable web system.",
      "Load balancers work at **Layer 4** (TCP connections, very fast, no knowledge of HTTP) or **Layer 7** (HTTP-aware: route by path or header, terminate TLS, retry). Choosing the right balancing algorithm and adding timeouts, retries and circuit breakers is what keeps a system stable under stress.",
    ],
    analogy:
      "A load balancer is like the host at a busy restaurant who seats each new group at a table whose waiter isn't overloaded, and stops seating people in a section whose waiter has gone home sick.",
    how: [
      "Clients connect to the load balancer's address (often via DNS).",
      "The balancer picks a healthy backend using an algorithm: round robin, least connections, or **power of two choices** (pick two at random, use the less busy).",
      "**Health checks** remove servers that stop responding; draining lets in-flight requests finish during deploys.",
      "Layer 7 balancers can route `/api` to one service and `/images` to another, terminate HTTPS and add retries.",
      "Resilience: set **timeouts** everywhere, retry with **exponential backoff and jitter**, cap retries with a budget, and use **circuit breakers** to fail fast when a dependency is sick.",
    ],
    example: {
      title: "why round robin can hurt",
      lines: [
        "4 servers, one of them is **3× slower** because of a noisy neighbour.",
        "Round robin still sends it 25% of traffic, so its queue grows and p99 latency spikes for a quarter of users.",
        "**Least connections** sends fewer requests to the slow server because it has more open connections.",
        "Result: the same hardware, but a stable p99, just by changing the algorithm.",
      ],
    },
    terms: [
      ["L4 load balancer", "Balances TCP/UDP connections without understanding HTTP."],
      ["L7 load balancer", "HTTP-aware proxy that can route, rewrite, retry and terminate TLS."],
      ["Health check", "Periodic probe that marks a backend healthy or unhealthy."],
      ["Circuit breaker", "Stops calling a failing dependency for a while so it can recover."],
      ["Exponential backoff", "Waiting longer between each retry (1 s, 2 s, 4 s…), plus random jitter."],
    ],
    mistakes: [
      "Retrying immediately and forever, which multiplies load on an already struggling service (retry storm).",
      "No timeouts: one slow dependency ties up every thread.",
      "Round robin with long-lived gRPC/HTTP2 connections: balance per request, not per connection.",
    ],
    inPractice: [
      "AWS ALB/NLB, Google Cloud Load Balancing, Nginx, HAProxy and Envoy are the common choices.",
      "Netflix popularized circuit breakers (Hystrix) and Lyft built Envoy, now the base of many service meshes.",
    ],
    takeaways: [
      "Load balancers spread load and route around failures.",
      "Least-connections / power-of-two beat round robin with uneven servers.",
      "Timeouts, backoff with jitter and circuit breakers prevent cascading failure.",
    ],
  },

  "fundamentals/databases-storage": {
    intro: [
      "Choosing a database is about matching how your data is **read and written** (access patterns) to how the database stores it. Relational databases like Postgres are the right default for most transactional data. Other stores exist because some workloads (huge write rates, full-text search, analytics, similarity search) don't fit well.",
      "Under the hood, most databases use one of two storage engines: **B-trees**, which update data in place and are great for reads, or **LSM trees**, which append writes and merge them later, which is great for write-heavy workloads.",
    ],
    analogy:
      "A B-tree is like a carefully organized filing cabinet: finding a file is fast, but inserting one may mean shuffling folders. An LSM tree is like dropping new papers into an inbox and periodically sorting the inbox into the cabinet: adding is instant, but finding something may mean checking the inbox and the cabinet.",
    how: [
      "List your access patterns: \"get user by id\", \"latest 50 messages in a chat\", \"search products by text\", \"sum sales per day\".",
      "Default to a **relational DB** for transactions, joins and constraints.",
      "Use **wide-column / key-value** stores (Cassandra, DynamoDB) for massive writes accessed by key.",
      "Use **search engines** (Elasticsearch) for text, **columnar stores** (ClickHouse, BigQuery) for analytics, **object storage** (S3) for files and **vector DBs** for embeddings.",
      "Understand isolation levels and indexes in whatever you pick; they decide correctness and speed.",
    ],
    example: {
      title: "matching stores to an e-commerce app",
      lines: [
        "Orders, payments, inventory → **Postgres** (transactions, constraints).",
        "Product search with typos and filters → **Elasticsearch**, fed from Postgres via CDC.",
        "Clickstream at 200K events/s → **Kafka → ClickHouse** for dashboards.",
        "Product images → **S3 + CDN**. Shopping-cart sessions → **Redis** or DynamoDB.",
      ],
    },
    terms: [
      ["B-tree", "Balanced tree index that updates pages in place; fast reads and range scans."],
      ["LSM tree", "Log-structured merge tree: writes go to memory and immutable files, merged by compaction."],
      ["Index", "An extra data structure that makes lookups by certain columns fast, at a write cost."],
      ["ACID", "Atomicity, Consistency, Isolation, Durability: guarantees of a transaction."],
      ["Columnar storage", "Stores each column together, making aggregations over many rows fast."],
    ],
    mistakes: [
      "Picking NoSQL \"for scale\" before proving a relational DB can't handle it.",
      "Using a search index or cache as the source of truth.",
      "Adding indexes for every column, which slows every write.",
    ],
    inPractice: [
      "Instagram ran on Postgres for years; Discord moved messages to Cassandra and then ScyllaDB for write throughput.",
      "Uber and Shopify use MySQL heavily; Netflix uses Cassandra for viewing history.",
    ],
    takeaways: [
      "Access patterns choose the database.",
      "Relational is the default; specialize only when a workload demands it.",
      "B-trees favour reads, LSM trees favour writes.",
    ],
  },

  "fundamentals/sharding-replication": {
    intro: [
      "When one database server can't hold all the data or handle all the writes, you split the data across many servers. This is **sharding** (or partitioning). Separately, you keep **copies** of each piece on several servers so a failure doesn't lose data. This is **replication**.",
      "The hardest decision is the **shard key**: the field used to decide which server owns each record. A good key spreads data and traffic evenly and keeps related data together; a bad one creates hot servers and painful cross-shard queries.",
    ],
    analogy:
      "A library too big for one building splits its books across several branches by the first letter of the author's surname (sharding), and keeps a photocopy of every rare book in a second branch in case of fire (replication).",
    how: [
      "Choose a shard key with many distinct values that matches your most common query (for example `user_id`).",
      "Map keys to shards with **hash partitioning** (even spread) or **range partitioning** (good for scans, risk of hot ranges).",
      "Use **consistent hashing** with virtual nodes so adding a server moves only ~1/N of the keys.",
      "Replicate each shard: one **leader** takes writes and **followers** copy them (or use leaderless quorums).",
      "Plan **resharding** early: create many logical shards (e.g. 4,096) mapped onto fewer physical servers, so growth means moving logical shards, not rehashing everything.",
    ],
    example: {
      title: "adding a server",
      lines: [
        "With `hash(key) % N`, going from 4 to 5 servers moves **~80% of keys**, a huge migration.",
        "With **consistent hashing**, adding the 5th server moves only **~20%** (1/5) of keys.",
        "With **virtual nodes** (each server owns many small ranges), the load also stays evenly balanced.",
      ],
    },
    terms: [
      ["Shard / partition", "A subset of the data owned by one server or group of replicas."],
      ["Shard key", "The field that decides which shard a record belongs to."],
      ["Consistent hashing", "Hashing scheme where adding/removing a node remaps only a small fraction of keys."],
      ["Leader / follower", "The replica that accepts writes, and replicas that copy from it."],
      ["Replication lag", "How far a follower is behind the leader."],
      ["Hot partition", "A shard receiving far more traffic than others."],
    ],
    mistakes: [
      "Sharding by a low-cardinality key (country, status) that puts most data on one shard.",
      "Sharding by timestamp, so all new writes hit the newest shard.",
      "Needing cross-shard transactions for common operations: redesign the key instead.",
    ],
    inPractice: [
      "Vitess (YouTube, Slack) shards MySQL; Citus shards Postgres; DynamoDB and Cassandra shard automatically by partition key.",
      "Instagram shards by user id with thousands of logical shards on fewer physical hosts.",
    ],
    takeaways: [
      "Sharding scales writes and storage; replication provides durability and read scale.",
      "The shard key is a one-way door: pick for even spread and locality.",
      "Consistent hashing + virtual nodes make growth cheap.",
    ],
  },

  "fundamentals/messaging-streaming": {
    intro: [
      "Message queues and streams let one part of a system hand work to another **asynchronously**. The sender doesn't wait for the receiver, which smooths traffic spikes, decouples teams and lets work be retried safely.",
      "**Queues** (SQS, RabbitMQ) delete a message once a worker processes it, which suits task distribution. **Logs/streams** (Kafka, Kinesis) keep messages for days, so many independent consumers can read them and even replay history, which suits event-driven architectures.",
    ],
    analogy:
      "A queue is like a ticket rail in a restaurant kitchen: each order slip is taken by one cook and then gone. A stream is like a newspaper archive: anyone can come in, read from any date, and the papers stay on the shelf for others.",
    how: [
      "A **producer** publishes a message to a topic or queue.",
      "The broker stores it durably (replicated across servers).",
      "**Consumers** read and process it; queues delete after acknowledgement, logs track each consumer's position (offset).",
      "Delivery is usually **at-least-once**: messages can be delivered twice, so consumers must be **idempotent**.",
      "Failed messages go to a **dead-letter queue** after a few retries so they don't block everything else.",
    ],
    example: {
      title: "order placed",
      lines: [
        "Checkout writes the order and publishes `OrderPlaced` (1 message).",
        "Email service, inventory service, analytics and search indexer each consume it independently (4 consumer groups).",
        "During a sale, checkout publishes 50,000 events/s; email can only send 5,000/s. The topic buffers the backlog and email catches up later, and checkout never slows down.",
      ],
    },
    terms: [
      ["Producer / consumer", "The service that sends messages, and the one that processes them."],
      ["Topic / partition", "A named stream, split into ordered partitions for parallelism."],
      ["Offset", "A consumer's position in a partition of the log."],
      ["At-least-once", "Every message is delivered, possibly more than once."],
      ["Dead-letter queue (DLQ)", "Where messages go after repeatedly failing processing."],
      ["Transactional outbox", "Writing the event to the database in the same transaction as the data, then publishing it."],
    ],
    mistakes: [
      "Assuming exactly-once delivery: design idempotent consumers instead.",
      "Writing to the database and the queue separately (dual write); a crash in between loses events.",
      "Expecting global ordering in Kafka: order is only guaranteed within a partition.",
    ],
    inPractice: [
      "LinkedIn created Kafka for activity streams; Uber, Netflix and Airbnb run some of the largest Kafka clusters.",
      "AWS SQS powers background work queues for countless apps; RabbitMQ is common for complex routing.",
    ],
    takeaways: [
      "Async messaging absorbs spikes and decouples services.",
      "Queues distribute work; logs enable fan-out and replay.",
      "Plan for duplicates: idempotent consumers + outbox + DLQ.",
    ],
  },

  "fundamentals/distributed-transactions": {
    intro: [
      "Inside one database, a transaction makes several changes all-or-nothing. Across **several services**, each with its own database, there is no shared transaction, yet a checkout still needs inventory reserved, payment taken and shipping booked, or none of them.",
      "The classic answer, **two-phase commit (2PC)**, locks resources across systems and blocks if the coordinator fails, so it's rarely used between microservices. Instead, systems use **sagas**: a sequence of local transactions, each with a **compensating action** that undoes it if a later step fails.",
    ],
    analogy:
      "Booking a holiday: you book the flight, then the hotel, then the car. If the car rental fails, you don't freeze the world. You cancel the hotel and the flight. Each booking had an undo action, and you ran them in reverse.",
    how: [
      "Break the business operation into steps owned by different services.",
      "Each step runs as a **local transaction** in its own service.",
      "If step N fails, run the **compensations** for steps N−1 … 1 in reverse order (refund, release, cancel).",
      "Coordinate either by **orchestration** (a central workflow tells each service what to do) or **choreography** (services react to each other's events).",
      "Make every step and compensation **idempotent** using idempotency keys, because retries will happen.",
    ],
    example: {
      title: "checkout saga",
      lines: [
        "1. Reserve inventory ✓ → 2. Charge card ✓ → 3. Book shipping ✗ (carrier API down after 3 retries).",
        "Compensate in reverse: **refund card** ✓ → **release inventory** ✓.",
        "The customer sees \"order failed, you were not charged\", and no money or stock is stuck.",
      ],
    },
    terms: [
      ["Two-phase commit", "Protocol where a coordinator asks all participants to prepare, then commit; blocks on coordinator failure."],
      ["Saga", "A sequence of local transactions with compensating actions."],
      ["Compensation", "An action that semantically undoes a completed step (refund, cancel)."],
      ["Orchestration", "A central coordinator drives the saga's steps."],
      ["Choreography", "Services trigger each other through events without a central coordinator."],
      ["Idempotency key", "A unique id that lets a server recognize and ignore duplicate requests."],
    ],
    mistakes: [
      "Forgetting that compensations can fail too: they need retries and alerting.",
      "Non-idempotent steps, so a retried charge bills the customer twice.",
      "Choreography across many services, where nobody can see the whole flow when it breaks.",
    ],
    inPractice: [
      "Uber built Cadence (now Temporal) to run sagas and long workflows reliably.",
      "AWS Step Functions and Temporal are commonly used for orchestrated sagas in payments and fulfilment.",
    ],
    takeaways: [
      "Avoid 2PC across services; use sagas.",
      "Every step needs an idempotent compensation.",
      "Orchestration is easier to observe than choreography for complex flows.",
    ],
  },

  "fundamentals/consensus-coordination": {
    intro: [
      "**Consensus** is how a group of machines agree on a value, such as \"who is the leader\" or \"what is the next log entry\", even if some machines crash. Algorithms like **Raft** and **Paxos** make this possible as long as a **majority** of machines is alive.",
      "Consensus underpins coordination services (ZooKeeper, etcd), distributed databases (Spanner, CockroachDB) and Kafka's metadata. Closely related is the problem of **time**: clocks on different machines drift, so you can't simply order events by timestamp.",
    ],
    analogy:
      "A committee of five votes on decisions. As long as three are present, they can make binding decisions and everyone later learns the outcome. If only two show up, nothing can be decided, which is better than two different halves deciding contradictory things.",
    how: [
      "Nodes are followers by default. If a follower stops hearing from the leader, it becomes a **candidate** and asks for votes.",
      "A candidate that gets votes from a **majority** becomes leader for a new **term**.",
      "The leader appends client commands to its log and replicates them to followers.",
      "An entry is **committed** once a majority stores it; then it is applied everywhere.",
      "A cluster of **2f + 1** nodes tolerates **f** failures: 3 nodes tolerate 1, 5 tolerate 2.",
    ],
    example: {
      title: "a 5-node cluster",
      lines: [
        "Leader dies → after a randomized timeout (150–300 ms), node 3 becomes candidate, gets 3 of 4 remaining votes → new leader. Writes resume within a second.",
        "Two more nodes die (2 of 5 left) → no majority possible → the cluster **refuses writes** rather than risk two leaders.",
        "Why 3 or 5, not 4? 4 nodes need 3 for a majority and still only tolerate 1 failure.",
      ],
    },
    terms: [
      ["Raft", "Understandable consensus algorithm using leader election and log replication."],
      ["Quorum / majority", "More than half the nodes; needed to elect leaders and commit entries."],
      ["Term", "A numbered period with at most one leader."],
      ["Lease", "A time-limited grant of leadership or a lock."],
      ["Fencing token", "An increasing number checked by storage to reject stale leaders."],
      ["Logical clock", "A counter (Lamport, vector clock) that orders events without trusting wall-clock time."],
    ],
    mistakes: [
      "Building your own consensus instead of using etcd/ZooKeeper or a database that has it.",
      "Using a lock with a TTL without fencing: a paused process can act after its lock expired.",
      "Ordering events across machines by wall-clock timestamps.",
    ],
    inPractice: [
      "Kubernetes stores cluster state in etcd (Raft); Kafka moved from ZooKeeper to its own Raft (KRaft).",
      "Google Spanner uses Paxos plus TrueTime (GPS/atomic clocks) for globally consistent transactions.",
    ],
    takeaways: [
      "Consensus needs a majority; 2f + 1 nodes survive f failures.",
      "Use proven systems (etcd, ZooKeeper) rather than writing your own.",
      "Never trust wall clocks for ordering; fence stale leaders.",
    ],
  },

  "fundamentals/rate-limiting": {
    intro: [
      "A **rate limiter** caps how many requests a client can make in a time window: for example 100 requests per minute per API key. It protects your system from abuse, keeps one noisy customer from hurting everyone else, and controls costs.",
      "The most popular algorithm is the **token bucket**: each client has a bucket that refills at a steady rate; each request takes a token; when the bucket is empty, requests are rejected with HTTP **429 Too Many Requests**. It allows short bursts while enforcing an average rate.",
    ],
    analogy:
      "A token bucket is like a cinema that hands out 10 free tickets per hour per person, and you can save up to 10. You can watch several films back to back if you saved tickets, but you can't watch 50 films in an hour.",
    how: [
      "Identify the client: API key, user id, or IP address.",
      "Keep per-client state: tokens remaining and the last refill time.",
      "On each request, add tokens for elapsed time (up to capacity), then take one if available.",
      "If no token is available, return **429** with a `Retry-After` header.",
      "In a distributed system, keep the counters in **Redis** and update them atomically with a Lua script, or use approximate local limiters for very high scale.",
    ],
    example: {
      title: "token bucket with capacity 10, refill 2/s",
      lines: [
        "A client sends a burst of 10 requests at t=0 → all 10 succeed (bucket now 0).",
        "The 11th request at t=0.1s → **429** (only 0.2 tokens refilled).",
        "At t=1s the bucket has 2 tokens → 2 more requests succeed.",
        "Sustained rate can't exceed **2 requests/s** on average, but short bursts up to 10 are fine.",
      ],
    },
    terms: [
      ["Token bucket", "Algorithm that refills tokens at a fixed rate and allows bursts up to capacity."],
      ["Leaky bucket", "Processes requests at a constant rate, smoothing bursts."],
      ["Sliding window", "Counts requests over a rolling time window for smoother limits than fixed windows."],
      ["HTTP 429", "Status code meaning \"too many requests\"."],
      ["Quota", "A larger budget over a longer period (e.g. 1M calls per month)."],
    ],
    mistakes: [
      "Fixed windows that allow 2× the limit at the boundary between two windows.",
      "Non-atomic read-then-write counters that let concurrent requests slip through.",
      "Rate limiting only by IP, which punishes many users behind one corporate or mobile NAT.",
    ],
    inPractice: [
      "Stripe, GitHub and Twitter/X publish per-key rate limits and return 429 with retry headers.",
      "LLM APIs limit both requests per minute and tokens per minute.",
    ],
    takeaways: [
      "Token bucket = average rate + allowed bursts.",
      "Use atomic counters (Redis + Lua) when distributed.",
      "Limit per key/tenant at the gateway and tell clients when to retry.",
    ],
  },

  "fundamentals/api-design": {
    intro: [
      "An API is the contract between your system and its clients. Good APIs are predictable, hard to misuse and evolve without breaking existing clients. The main styles are **REST** over JSON (public APIs), **gRPC** (fast internal service-to-service calls) and **GraphQL** (clients ask for exactly the fields they need).",
      "For pushing data to clients in real time, you choose between polling, long polling, **Server-Sent Events** (server → client stream) and **WebSockets** (two-way). Details like pagination, versioning, idempotency and error formats matter as much as the style.",
    ],
    analogy:
      "An API is like a restaurant menu. A clear menu with stable item names lets customers order without visiting the kitchen; changing what \"Dish #12\" means overnight upsets everyone who ordered it yesterday.",
    how: [
      "Model resources and actions: `GET /orders/{id}`, `POST /orders`.",
      "Use **cursor-based pagination** (`?after=abc123&limit=50`) for large or changing lists.",
      "Make POSTs safe to retry with an **Idempotency-Key** header.",
      "Version additively: add fields, don't rename or remove; deprecate with warnings and telemetry.",
      "Return consistent errors with codes and messages, plus rate-limit headers.",
    ],
    example: {
      title: "why cursor pagination",
      lines: [
        "Offset pagination: `?offset=10000&limit=50` makes the DB scan and skip 10,000 rows, and items shift if new rows are inserted.",
        "Cursor pagination: `?after=order_98765&limit=50` uses an index seek → constant cost, and no duplicates or gaps as the list changes.",
      ],
    },
    terms: [
      ["REST", "Resource-oriented HTTP API style using standard verbs and status codes."],
      ["gRPC", "High-performance RPC framework using Protocol Buffers and HTTP/2."],
      ["GraphQL", "Query language where clients specify exactly which fields they need."],
      ["Server-Sent Events", "A long-lived HTTP response streaming events from server to client."],
      ["WebSocket", "A full-duplex connection for two-way real-time messaging."],
      ["Idempotent", "Calling it many times has the same effect as calling it once."],
    ],
    mistakes: [
      "Breaking changes without versioning: renaming fields silently breaks mobile apps that can't update instantly.",
      "Offset pagination on big tables.",
      "Non-idempotent POSTs, so a network retry creates duplicate orders or payments.",
    ],
    inPractice: [
      "Stripe's API is the gold standard: idempotency keys, dated versions, consistent errors.",
      "LLM APIs stream tokens with SSE; Slack and WhatsApp use WebSockets.",
    ],
    takeaways: [
      "REST for public, gRPC for internal, GraphQL for flexible UIs.",
      "Cursor pagination and idempotency keys by default.",
      "Evolve APIs additively; never break existing clients.",
    ],
  },

  "fundamentals/observability": {
    intro: [
      "**Observability** is how well you can understand what your system is doing from the outside, especially when it misbehaves at 3 AM. It rests on three signals: **metrics** (numbers over time), **logs** (event records) and **traces** (the path of one request across services).",
      "Good observability turns \"the site is slow\" into \"p99 latency of the checkout service doubled after deploy 4821 because calls to the tax API are timing out\" in minutes instead of hours.",
    ],
    analogy:
      "Metrics are a car's dashboard (speed, fuel, temperature). Logs are the trip diary. Traces are a GPS recording of one specific journey, showing exactly where the time was spent.",
    how: [
      "Instrument services with **OpenTelemetry** to emit metrics, logs and traces with shared request ids.",
      "Track the **golden signals**: latency, traffic, errors and saturation.",
      "Define SLOs per user journey and alert on **error-budget burn rate**, not on CPU spikes.",
      "Use **distributed tracing** to see which service in a chain is slow.",
      "Build dashboards per journey and link every alert to a runbook.",
    ],
    example: {
      title: "debugging a latency spike",
      lines: [
        "Alert: checkout SLO burn rate 10× for 5 minutes.",
        "Metrics: p99 latency up from 300 ms to 2.1 s since 14:02; error rate flat.",
        "Trace of a slow request: 1.8 s spent in `tax-service → GET /rates`.",
        "Logs for tax-service: connection pool exhausted after a config change at 14:01 → roll back → fixed at 14:11.",
      ],
    },
    terms: [
      ["Metric", "A numeric measurement over time, such as request rate or p99 latency."],
      ["Trace / span", "A trace is one request's journey; each step inside it is a span."],
      ["Golden signals", "Latency, traffic, errors and saturation."],
      ["Cardinality", "How many unique label combinations a metric has; too many explodes storage."],
      ["Burn rate", "How fast you are consuming your error budget."],
    ],
    mistakes: [
      "Alerting on causes (CPU 80%) instead of symptoms users feel (errors, latency).",
      "Putting user ids or request ids into metric labels, which explodes cardinality and cost.",
      "Logs without request ids, so you can't connect them across services.",
    ],
    inPractice: [
      "Prometheus + Grafana, Datadog, Honeycomb and New Relic are common stacks; OpenTelemetry is the standard instrumentation.",
      "Google's SRE book introduced the golden signals and SLO burn-rate alerting.",
    ],
    takeaways: [
      "Metrics, logs and traces answer different questions; you need all three.",
      "Alert on SLO burn, not raw resource usage.",
      "Propagate request ids everywhere.",
    ],
  },

  "fundamentals/security-multitenancy": {
    intro: [
      "Security in system design starts with two questions: **who are you?** (authentication) and **what are you allowed to do?** (authorization). Modern systems use **OIDC/OAuth2** for login and delegated access, short-lived tokens, and an authorization model that can express rules like \"Alice can edit this document\".",
      "**Multi-tenancy** means many customers (tenants) share the same system. The design challenge is isolating their data and performance so one tenant can never see another's data or slow everyone down.",
    ],
    analogy:
      "An office building: the front desk checks your ID (authentication), your keycard only opens your company's floor (authorization), and companies share the building's elevators and power, but a party on one floor shouldn't cut the power for everyone (noisy neighbours).",
    how: [
      "Users log in with an identity provider (OIDC); the app receives a short-lived **access token** (often a JWT) and a refresh token.",
      "Every request carries the token; services validate it and extract the user and tenant.",
      "Authorization checks use roles (RBAC), attributes (ABAC) or relationships (ReBAC, like Google Zanzibar) to decide access to each resource.",
      "Service-to-service calls use **mTLS** and workload identities so internal traffic is authenticated too.",
      "Tenancy: shared tables with a `tenant_id` and row-level security (pool), separate schemas (bridge), or separate databases (silo) for the largest customers.",
    ],
    example: {
      title: "Google-Drive-style sharing",
      lines: [
        "Relationship tuples: `doc:123#owner@alice`, `doc:123#viewer@group:eng`, `group:eng#member@bob`.",
        "Check: can Bob view doc:123? → viewer@group:eng → Bob is a member of eng → **allowed**.",
        "This scales to billions of checks with a dedicated authorization service such as OpenFGA or SpiceDB.",
      ],
    },
    terms: [
      ["Authentication (AuthN)", "Verifying who a user or service is."],
      ["Authorization (AuthZ)", "Deciding what an authenticated identity may do."],
      ["OAuth2 / OIDC", "Standards for delegated access and for login on top of OAuth2."],
      ["JWT", "A signed token carrying claims such as user id and expiry."],
      ["RBAC / ReBAC", "Role-based and relationship-based access control."],
      ["Row-level security", "Database policies that restrict rows to the current tenant or user."],
    ],
    mistakes: [
      "Long-lived JWTs that can't be revoked when an account is compromised.",
      "Checking permissions only in the UI and not on the server.",
      "Forgetting the `tenant_id` filter in one query, leaking another customer's data.",
    ],
    inPractice: [
      "Google Zanzibar powers sharing in Drive and YouTube; OpenFGA and SpiceDB are open-source equivalents.",
      "Salesforce and Slack run pooled multi-tenancy with strong per-tenant isolation and per-tenant encryption keys for enterprise customers.",
    ],
    takeaways: [
      "AuthN proves identity; AuthZ checks permissions on every request.",
      "Prefer short-lived tokens and server-side checks.",
      "Isolate tenants in data, performance and encryption keys.",
    ],
  },

  "fundamentals/multi-region": {
    intro: [
      "Running in **multiple regions** (data centres in different parts of the world) protects against an entire region failing and lowers latency for global users. It is also one of the most expensive and complex things you can do, so it should be justified by real availability or latency needs.",
      "Two numbers guide the design: **RPO** (how much data you can afford to lose) and **RTO** (how long you can be down). Near-zero RPO needs synchronous cross-region replication, which adds latency to every write.",
    ],
    analogy:
      "A business with one office can lose everything in a flood. Opening a second office in another city that keeps copies of every file means work continues after a disaster, but now every important document has to be sent to both offices, which takes time and coordination.",
    how: [
      "Choose a model: **backup & restore** (hours to recover), **pilot light** or **warm standby** (minutes), or **active-active** (seconds).",
      "Route users to the nearest healthy region with GeoDNS or anycast and health checks.",
      "Replicate data: asynchronously for low latency (some data loss on failover) or synchronously for zero loss (slower writes).",
      "For active-active writes, avoid conflicts by giving each user a **home region**, or use a globally consistent database.",
      "Test failover regularly; an untested disaster-recovery plan usually fails when needed.",
    ],
    example: {
      title: "choosing a model",
      lines: [
        "Internal tool, RTO 4 h, RPO 1 h → nightly backups + infrastructure-as-code to rebuild. Cheap.",
        "E-commerce site, RTO 5 min, RPO 1 min → warm standby with async replication. ~1.5× cost.",
        "Payments, RTO < 1 min, RPO 0 → active-active on a synchronously replicated database (Spanner/CockroachDB). ~2–3× cost, higher write latency.",
      ],
    },
    terms: [
      ["RPO", "Recovery Point Objective: maximum acceptable data loss, measured in time."],
      ["RTO", "Recovery Time Objective: maximum acceptable downtime."],
      ["Active-active", "Several regions serve traffic at the same time."],
      ["Warm standby", "A scaled-down copy in another region ready to take over."],
      ["Data residency", "Legal requirement to keep certain data within a country or region."],
    ],
    mistakes: [
      "Hidden global dependencies (one DNS provider, one auth service, one config store) that defeat the multi-region setup.",
      "Never testing failover.",
      "Active-active writes without a conflict strategy, leading to silent data loss.",
    ],
    inPractice: [
      "Netflix runs active-active across AWS regions and practises region evacuation with chaos exercises.",
      "Many banks run warm standby; Spanner-based systems at Google run globally consistent active-active.",
    ],
    takeaways: [
      "RPO and RTO decide the model and the cost.",
      "Async replication = fast but lossy failover; sync = safe but slower writes.",
      "Practise failover, and hunt for hidden single-region dependencies.",
    ],
  },
};
