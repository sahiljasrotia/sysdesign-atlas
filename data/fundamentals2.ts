import { Topic } from "@/lib/types";

/** Fundamentals added in batch 2 (resilience, data safety, modelling, membership, geo, sketches). */
export const fundamentalsMore: Topic[] = [
  {
    slug: "retries-backpressure",
    title: "Retries, Timeouts & Backpressure",
    level: "Core",
    minutes: 22,
    summary: "How services fail under load and how to keep a small problem small: timeouts and deadlines, retries with exponential backoff and jitter, retry budgets, idempotency, circuit breakers, bounded queues and load shedding, and the metastable failures you get when these are missing.",
    tags: ["resilience", "retries", "timeouts", "backpressure", "load-shedding"],
    diagram: `Client ─(timeout 300 ms, deadline header)─► Edge ─► API ─► Service ─► DB
Retry only at one layer, with backoff + full jitter, within a budget (≤ 10% extra traffic), only if idempotent
Circuit breaker per dependency: closed → open (fail fast) → half-open (probe) → closed
Service: bounded queue → shed early (503 + Retry-After) · skip requests whose deadline has passed
Overload signal: queue time ↑ → reject / degrade before latency explodes`,
    sections: [
      {
        h: "Why this matters",
        items: [
          "Most outages are not one component dying; they're a small slowdown that the rest of the system turns into a big one. Timeouts, retries and queues decide which way it goes.",
          "Done right, a 3-second blip costs a handful of failed requests. Done wrong, the same blip leaves the system down long after the cause has gone (a **metastable failure**).",
          "The tools are simple; the skill is using them together and knowing their side effects.",
        ],
      },
      {
        h: "Timeouts and deadlines",
        items: [
          "Every network call needs a **timeout**. Without one, a slow dependency holds threads, connections and memory until the caller runs out.",
          "Set timeouts from the dependency's latency distribution (a bit above its p99.9), not from a default like 30 s; and make each layer's timeout shorter than the one above it.",
          "Propagate a **deadline** (an absolute time, e.g. a `grpc-timeout` or `X-Request-Deadline` header) down the call chain. Each service checks it before doing work and skips requests whose caller has already given up.",
          "Work done after the caller left is pure waste, and during overload it's most of the work.",
        ],
      },
      {
        h: "Retries done right",
        items: [
          "Retry only **transient** errors (timeouts, 503, connection resets), never client errors (400, 403, 404), and only **idempotent** operations or ones with an idempotency key.",
          "Use **exponential backoff** (e.g. 100 ms, 200 ms, 400 ms… capped) with **full jitter** (wait a random time between 0 and the backoff). Without jitter, clients that failed together retry together.",
          "Cap attempts (2–3 retries) and use a **retry budget**: retries may add at most ~10% to normal traffic; beyond that, fail fast. This keeps retries helpful during blips and harmless during outages.",
          "Retry at **one layer**, usually the outermost client or the edge. If each of 3 layers retries 3 times, one failing call can become 64 attempts at the bottom.",
        ],
      },
      {
        h: "Metastable failures",
        items: [
          "A trigger (a deploy, a GC pause, a failover) pushes the system past capacity briefly. Requests time out, clients retry, the extra load keeps the system past capacity, and so on, even after the trigger is gone.",
          "Signs: goodput near zero while CPU is at 100%, queues full of requests whose callers have left, and recovery only after load is cut (by draining, restarting, or blocking traffic).",
          "Prevent it by limiting the work that can be added during trouble: retry budgets, jitter, deadlines, bounded queues, and load shedding that keeps goodput high under overload.",
        ],
      },
      {
        h: "Backpressure and load shedding",
        items: [
          "**Backpressure** means telling the sender to slow down instead of buffering without limit: bounded queues, TCP flow control, consumer lag limits, `429`/`503` with `Retry-After`.",
          "An **unbounded queue** under sustained overload makes everyone wait longer than their timeout; the server stays busy but serves nobody in time.",
          "A **bounded queue** with **load shedding** rejects the excess immediately and serves the rest quickly. Shed by priority where you can: health checks and paying customers first, background jobs last.",
          "Use queue time (not just queue length) as the signal; LIFO or CoDel-style queues help, because the newest request is the one whose caller is still waiting.",
        ],
      },
      {
        h: "Circuit breakers and bulkheads",
        items: [
          "A **circuit breaker** watches calls to one dependency. When the error rate crosses a threshold it **opens** and calls fail immediately (or use a fallback) for a cool-down period; then it goes **half-open** and lets a few probes through; success closes it.",
          "It protects the caller (no threads stuck waiting on a dead dependency) and the dependency (room to recover without a flood).",
          "**Bulkheads** give each dependency its own pool of threads or connections, so one slow dependency can't use up everything.",
          "Fallbacks should be cheap and safe: cached data, a default, a degraded page; not a call to another struggling service.",
        ],
      },
      {
        h: "Idempotency",
        items: [
          "A retry is only safe if doing the operation twice has the same effect as once. Reads and `PUT`/`DELETE` usually are; `POST` (create, charge, send) usually isn't.",
          "Make unsafe operations safe with an **idempotency key** chosen by the client: the server stores key → result and returns the stored result on a repeat.",
          "Message consumers face the same problem with at-least-once delivery: deduplicate by message id or make the effect idempotent (upserts, version checks).",
        ],
      },
      {
        h: "Putting it together",
        items: [
          "Client: timeout from the SLO, deadline header, 2 retries with full jitter within a budget, idempotency keys on writes, circuit breaker per dependency.",
          "Service: check deadlines before work, bounded queues, shed early with `503 + Retry-After`, separate pools per dependency, degrade gracefully.",
          "Test it: inject latency and errors (chaos testing), and run load tests past capacity to check that goodput stays flat instead of collapsing.",
          "Watch: retries per request, timeout rate, queue time, shed rate, breaker state changes, goodput vs offered load.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Retry with exponential backoff, full jitter, a retry budget and a deadline.
const budget = new TokenBucket({ ratePerSec: 0.1 * expectedRps, burst: 50 });   // retries ≤ ~10% of traffic

async function call<T>(fn: (signal: AbortSignal) => Promise<T>, deadline: number, maxRetries = 2): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error("deadline exceeded");
    try {
      return await fn(AbortSignal.timeout(Math.min(left, 300)));            // per-try timeout, never past the deadline
    } catch (e) {
      if (!isTransient(e) || attempt >= maxRetries || !budget.take()) throw e;
      const cap = Math.min(2_000, 100 * 2 ** attempt);
      await sleep(Math.random() * cap);                                     // full jitter
    }
  }
}

// Server side: don't start work nobody is waiting for; shed early when the queue is too long.
function admit(req: Request): Response | null {
  const deadline = Number(req.headers.get("x-request-deadline"));
  if (deadline && deadline < Date.now()) return new Response(null, { status: 504 });
  if (queue.waitMs() > 250) return new Response(null, { status: 503, headers: { "retry-after": "1" } });
  return null;
}`,
    },
    tradeoffs: [
      ["Retries with backoff + jitter", "Transient errors, idempotent calls", "Added latency; extra load if unbudgeted"],
      ["Retry budget", "Any client at scale", "Some requests fail that a retry might have saved"],
      ["Short timeouts", "Latency-sensitive paths", "False timeouts if set below the real tail"],
      ["Deadline propagation", "Multi-hop call chains", "Every service must read and honour it"],
      ["Bounded queue + shedding", "Overload is possible", "Callers see 503s instead of slow success"],
      ["Circuit breaker", "Calls to dependencies that can fail hard", "Tuning; can open on a brief blip"],
      ["Bulkheads", "Several dependencies with different health", "More pools to size"],
    ],
    questions: [
      "Why should retries use jitter? What happens without it?",
      "Three layers each retry 3 times. What's the worst-case amplification?",
      "What is a metastable failure, and how do you get out of one?",
      "Unbounded queue vs bounded queue with load shedding under sustained overload: what happens to goodput?",
      "How do you choose a timeout for a downstream call?",
      "What does deadline propagation buy you?",
      "Describe the states of a circuit breaker.",
      "Which operations are safe to retry, and how do you make the others safe?",
    ],
    staff: [
      "Thinks in goodput, not throughput, and designs so goodput stays flat past capacity.",
      "Limits the extra work failures can create: one retry layer, budgets, jitter, deadlines.",
      "Prefers fast, explicit rejection (backpressure) to slow, silent queueing.",
      "Validates the design with fault injection and overload tests, and has a runbook for shedding load to break a metastable loop.",
    ],
  },
  {
    slug: "backups-recovery",
    title: "Backups, Restores & Incident Response",
    level: "Core",
    minutes: 22,
    summary: "Protecting data against the things replication can't: mistakes, bugs, attackers and broken backup jobs. RPO and RTO, full/incremental/continuous backups and point-in-time recovery, delayed replicas, the 3-2-1 rule and immutable copies, retention policies, restore drills, and how to run the incident when it happens.",
    tags: ["backups", "disaster-recovery", "rpo-rto", "retention", "incidents"],
    diagram: `Primary DB ─► replicas (hardware failure)   ─► delayed replica, 1 h behind (mistakes, fast)
          ─► nightly base backup + hourly incrementals ─► backup bucket (same account)
          ─► continuous WAL / binlog archive ─────────┘      └─► copy to separate account, object lock (attackers)
Daily restore drill: restore last night's backup → run checks → alert on failure
Retention: 35 daily + 12 monthly (longer than the time it can take to notice a problem)`,
    sections: [
      {
        h: "What backups are for",
        items: [
          "Replication and multi-zone storage protect against hardware: a disk, a node, a zone. They copy everything, including mistakes, instantly.",
          "Backups protect against **logical** failures: an operator's `DROP TABLE`, a bug that writes bad data, a migration gone wrong, an attacker deleting things, and a provider or region problem.",
          "Two numbers define what you need: **RPO** (recovery point objective: how much data you can afford to lose) and **RTO** (recovery time objective: how long you can be down while restoring).",
          "Set them per dataset with the business: payments might need RPO of seconds and RTO under an hour; analytics might accept a day of each.",
        ],
      },
      {
        h: "Kinds of backup",
        items: [
          "**Full**: a complete copy (a storage snapshot or a physical copy of the data files). Simple to restore; expensive to take often.",
          "**Incremental / differential**: only what changed since the last backup. Cheap to take; a restore needs the full plus the chain.",
          "**Continuous log archiving** (WAL in Postgres, binlog in MySQL): ship the change log as it's written. With a base backup, it lets you restore to any second: **point-in-time recovery (PITR)**.",
          "**Logical dumps** (SQL or rows) are portable and good for single-table restores, but slow to restore at size because every index is rebuilt.",
          "**Delayed replica**: a replica that applies changes an hour late. For a mistake you catch quickly, stop it before the bad change and promote it: minutes, not hours.",
        ],
      },
      {
        h: "Where copies live: 3-2-1 and immutability",
        items: [
          "**3-2-1**: at least 3 copies, on 2 different kinds of storage, with 1 off-site. Modern versions add: 1 immutable, 0 unverified.",
          "An attacker with admin credentials can delete a database and every backup in the same account. Keep one copy in a **separate account** (different credentials) with **object lock / WORM** so it can't be deleted before its retention ends.",
          "Keep a copy in another region (or provider) so a regional incident doesn't take the backups with it.",
          "Encrypt backups, and keep the keys recoverable separately; a backup you can't decrypt is gone.",
        ],
      },
      {
        h: "Retention",
        items: [
          "Retention must be longer than the time it can take to **notice** a problem. Silent corruption is often found weeks later; with 7-day retention, every clean backup has expired by then.",
          "A common shape: 35 daily, 12 monthly, a few yearly, with log archives covering the daily window.",
          "Legal requirements can push both ways: keep financial records for years, but delete personal data when asked (GDPR). Plan how deletion requests interact with backups (expire them on schedule, or keep per-user encryption keys and delete the key).",
          "Storage cost grows with retention; tier old backups to cold storage.",
        ],
      },
      {
        h: "Test restores, not backups",
        items: [
          "Backup jobs fail silently: an expired credential, a full disk, a version mismatch that writes empty files while reporting success.",
          "Run **automated restore drills**: every day, restore the latest backup into a scratch environment, run integrity checks and a few queries, compare row counts, and alert on any failure.",
          "Measure the restore: the time it took is your real RTO. If it's longer than the target, change the method (snapshots, parallel restore, delayed replicas), not the target.",
          "Practise the human part too: a runbook that someone other than its author has followed recently.",
        ],
      },
      {
        h: "During an incident",
        items: [
          "**Stop the bleeding** first: pause the job or deploy causing damage, revoke credentials, put the app in read-only or maintenance mode if writes make it worse.",
          "**Preserve evidence**: don't overwrite the damaged database; restore to a new instance and copy data back selectively.",
          "Pick the restore point carefully: just before the bad change (PITR to a transaction or timestamp), and know what happened after it that you'll need to re-apply.",
          "One **incident commander**, one communicator, written timeline. Update status pages and stakeholders on a schedule, even when there's no news.",
          "Afterwards: a blameless post-mortem with concrete follow-ups (guard rails on production access, restore drills, alerting).",
        ],
      },
      {
        h: "Preventing the incident",
        items: [
          "Make destructive operations hard: separate production credentials, no ad-hoc writes without review, `--dry-run` defaults, confirmation of the target environment.",
          "Soft deletes and tombstones for user-facing data; trash folders with delayed purge.",
          "Migrations that can be rolled back, run on a copy first, and applied in small steps.",
          "Monitor data, not just systems: row counts, sudden drops in table size, checksums on critical columns.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Nightly restore drill: restore last night's backup, check it, report.
async function restoreDrill() {
  const backup = await backups.latest({ kind: "full" });
  const started = Date.now();
  const scratch = await db.restoreToNewInstance(backup.id, { pitrTo: backup.endTime });
  try {
    const checks = await Promise.all([
      scratch.query("select count(*) from orders where created_at > now() - interval '2 days'"),
      scratch.query("select pg_database_size(current_database())"),
      scratch.runIntegrityChecks(),                        // indexes, constraints, checksums
    ]);
    const ok = checks[0].rows[0].count > 0 && checks[1].rows[0].size > 0.8 * expectedSize() && checks[2].ok;
    metrics.gauge("backup.restore_seconds", (Date.now() - started) / 1000);   // your real RTO
    if (!ok) await pager.alert("Restore drill failed: backup restored but data checks did not pass", { backup });
  } catch (e) {
    await pager.alert("Restore drill failed: could not restore last night's backup", { backup, error: String(e) });
  } finally {
    await scratch.destroy();
  }
}`,
    },
    tradeoffs: [
      ["Nightly full only", "Low-change, low-stakes data", "RPO up to a day"],
      ["PITR (base + log archive)", "Transactional data", "Log storage; replay time on restore"],
      ["Delayed replica", "Fast recovery from human error", "A whole extra replica; only covers the delay window"],
      ["Storage snapshots", "Fast restore of large volumes", "Tied to one provider/region unless copied"],
      ["Logical dumps", "Portability, single-table restores", "Slow restores at size"],
      ["Separate-account immutable copy", "Ransomware, compromised admins", "Extra cost; slower restore across accounts"],
      ["Long retention", "Silent corruption, compliance", "Cost; interaction with deletion requests"],
    ],
    questions: [
      "Why isn't a replica a backup?",
      "Define RPO and RTO, and give targets for a payments database.",
      "How does point-in-time recovery work?",
      "Your backups have been empty files for a week and nobody noticed. What process would have caught it?",
      "How long should you keep backups? What drives the answer?",
      "An attacker gets admin access to your cloud account. What survives?",
      "Walk through the first hour after someone drops a production table.",
      "Restoring takes 15 hours and the target is 2. What do you change?",
    ],
    staff: [
      "Separates failure classes (hardware vs logical vs malicious) and maps each to a protection.",
      "Gets RPO/RTO agreed per dataset and chooses mechanisms to meet them, then proves it with drills.",
      "Insists on an immutable, separately credentialed copy and on retention longer than detection time.",
      "Runs incidents calmly: stop the damage, preserve evidence, restore to a side instance, communicate, post-mortem.",
    ],
  },
  {
    slug: "data-modeling",
    title: "Data Modelling Patterns",
    level: "Core",
    minutes: 22,
    summary: "How to shape data for the queries you'll run: start from access patterns, choose partition and sort keys, index what you filter and sort by, decide what to embed and what to reference, denormalise aggregates safely, and avoid the classic traps (hot keys, monotonic keys, unbounded partitions, N+1 queries, scatter-gather reads).",
    tags: ["data-modeling", "schema", "partitioning", "indexes", "denormalization"],
    diagram: `1. List access patterns:  "last 20 orders for a user" · "order by id" · "orders per product" · ...
2. Pick keys:  partition key = what most queries filter by (user_id) · sort key = how they order (created_at)
3. Shape rows: embed what's read together (order + items) · reference what's shared or huge (product)
4. Precompute: counters / summaries updated idempotently (or in the same transaction)
5. Check:      each hot query → 1 partition, few rows, 1–2 round trips · no key grows without bound`,
    sections: [
      {
        h: "Start from access patterns",
        items: [
          "Write down every important query with its frequency and latency target before drawing tables: \"get a user's last 20 orders (5K/s, p99 20 ms)\", \"count orders per product (4K/s)\", \"admin search by email (rare)\".",
          "Relational databases forgive a model that doesn't fit the queries (you can add indexes and joins later); key-value and wide-column stores don't. Either way, the hot queries decide the model.",
          "Separate **OLTP** (many small, known queries) from **analytics** (big, ad-hoc scans). Don't distort the transactional model to serve dashboards; stream changes to a warehouse.",
        ],
      },
      {
        h: "Keys and indexes",
        items: [
          "In a partitioned store, the **partition key** decides which node holds a row; the **sort key** (clustering key) orders rows inside it. A good key puts everything one hot query needs in one partition, already sorted.",
          "`orders` keyed by `(user_id, created_at DESC)` answers \"last 20 orders\" with one partition and a 20-row range read.",
          "In a relational database the same idea is a **composite index** matching the filter then the sort: `INDEX (user_id, created_at DESC)`. Without it, the query scans every row of the user (or the table).",
          "Secondary indexes cost on every write and, in distributed stores, may be global (another partitioned table, eventually consistent) or local (per partition, queried everywhere). Add them for real query patterns only.",
        ],
      },
      {
        h: "Choosing a partition key",
        items: [
          "High cardinality and even traffic: user id, account id, device id. Avoid keys with a few values (country, status) or a long tail where one value dominates.",
          "**Monotonic keys** (timestamps, auto-increment ids) send all new writes to the newest partition. Hash them, prefix them, or partition by something else and sort by time.",
          "Partitioning by a key you don't query by (e.g. a hash of order id) spreads writes perfectly but turns \"orders for a user\" into a **scatter-gather** across every partition, with the tail latency of the slowest one.",
          "**Heavy hitters** (a reseller account, a celebrity) need **write sharding**: split their key into buckets, `(user_id, hash(order_id) % 8)`, and read all buckets for that user.",
        ],
      },
      {
        h: "Bounded partitions",
        items: [
          "A partition that grows forever (all events for a device since 2019) eventually hits size limits, slows compaction and repairs, and makes reads of recent data slower.",
          "Add a time bucket to the key: `(device_id, month)`. Recent queries hit one bucket; older buckets are rarely touched and can be archived.",
          "Pick the bucket size so the biggest key stays well under the store's limits (often tens of MB to a few GB per partition key).",
        ],
      },
      {
        h: "Embed or reference",
        items: [
          "**Embed** data that's read together, owned by one parent and bounded in size: order items inside the order, addresses inside the customer.",
          "**Reference** data that's shared (product catalogue), large, updated independently, or unbounded (a user's comments).",
          "Loading children one query at a time is the **N+1** pattern: 1 query for 20 orders, then 20 for items, then 40 for products. Fix with a join, a batched `IN (...)` query, a data loader, or embedding.",
          "Embedding copies data; decide what happens when the source changes (snapshot the price at order time, and that's usually exactly what you want).",
        ],
      },
      {
        h: "Denormalised aggregates",
        items: [
          "Counting on read (`COUNT(*)` over millions of rows on every product page) is the most expensive query in many systems. Store the aggregate instead.",
          "Update it **in the same transaction** as the change when the database allows it (correct, but the counter row can become a hot spot), or **asynchronously** from change events (scales, but lags).",
          "Asynchronous updates must be **idempotent**: events are delivered at least once, so a naive `+1` drifts upward. Record applied event ids, or recompute from a source and store the result.",
          "Keep a way to rebuild every derived value from the source of truth, and run it to fix drift.",
        ],
      },
      {
        h: "Common relationship patterns",
        items: [
          "**One-to-many**: child rows keyed by the parent (`(order_id, line_no)`), or embedded when small.",
          "**Many-to-many**: a join table with both directions indexed (`user_groups (user_id, group_id)` + `(group_id, user_id)`), or an adjacency list in single-table designs.",
          "**Hierarchies**: parent pointers for simple trees; materialised paths or closure tables when you need whole subtrees quickly.",
          "**Single-table design** (DynamoDB style): several entity types in one table with overloaded keys (`PK = USER#42`, `SK = ORDER#2024-…`) so one query returns a user and their recent orders together.",
          "**Versioned / temporal** data: append new versions with valid-from/valid-to instead of updating in place when history matters.",
        ],
      },
      {
        h: "Evolving the model",
        items: [
          "Schemas change. Use **expand and contract**: add the new column/table, dual-write, backfill, switch reads, then remove the old one; each step is deployable and reversible.",
          "Version document schemas (`schema_version` field) and upgrade lazily on read or with a background job.",
          "Measure: slow-query logs, rows read per query, partition heat maps and key sizes tell you when the model no longer fits.",
        ],
      },
    ],
    code: {
      lang: "sql",
      src: `-- Access pattern: a user's latest orders (5K/s).  Partition by user, sort by time; big accounts bucketed.
CREATE TABLE orders (
  user_id     bigint      NOT NULL,
  bucket      smallint    NOT NULL DEFAULT 0,      -- 0 for normal users; 0..7 for heavy hitters
  created_at  timestamptz NOT NULL,
  order_id    bigint      NOT NULL,
  items       jsonb       NOT NULL,                -- embedded: always read with the order, bounded
  total_cents bigint      NOT NULL,
  PRIMARY KEY (user_id, bucket, created_at, order_id)
) PARTITION BY HASH (user_id);

-- Access pattern: "ordered N times" on product pages (4K/s): precomputed, idempotent updates.
CREATE TABLE product_order_counts (product_id bigint PRIMARY KEY, n bigint NOT NULL);
CREATE TABLE applied_events (event_id uuid PRIMARY KEY);   -- dedupe at-least-once delivery

-- consumer, per order.created event (one transaction):
INSERT INTO applied_events VALUES ($event_id) ON CONFLICT DO NOTHING;   -- 0 rows → already applied, stop
UPDATE product_order_counts SET n = n + 1 WHERE product_id = ANY($product_ids);`,
    },
    tradeoffs: [
      ["Partition by the query key", "One dominant read pattern", "Other patterns need indexes or copies"],
      ["Hash the key", "Even writes, no range queries", "Range/grouped reads scatter"],
      ["Time-bucketed keys", "Event and time-series data", "Reads across buckets need several queries"],
      ["Write sharding (buckets)", "Heavy-hitter keys", "Reads must fan out over the buckets"],
      ["Embed", "Read together, bounded, single owner", "Duplication; large documents"],
      ["Reference", "Shared or unbounded data", "Joins or extra round trips"],
      ["Counter in the same transaction", "Correctness first, moderate rates", "Hot counter rows"],
      ["Async idempotent counters", "High rates", "Seconds of lag; dedupe storage"],
    ],
    questions: [
      "Model orders so that \"a user's last 20 orders\" is one partition and one range read.",
      "Why is created_at a bad partition key for an orders table?",
      "One customer generates 30% of all writes. What do you do?",
      "When do you embed and when do you reference?",
      "Explain the N+1 query problem and three ways to fix it.",
      "How would you show \"ordered 12,483 times\" on a product page at 4K requests/s?",
      "Your async counter is slowly drifting upward. Why?",
      "How do you change a column's type on a large, busy table without downtime?",
    ],
    staff: [
      "Starts every design with a table of access patterns, rates and latency targets.",
      "Spots hot keys, monotonic keys and unbounded partitions before they ship, and plans buckets.",
      "Keeps derived data rebuildable and its updates idempotent.",
      "Plans schema evolution as expand/contract migrations and watches query metrics to know when to remodel.",
    ],
  },
  {
    slug: "gossip-dht",
    title: "Gossip Protocols & DHTs",
    level: "Advanced",
    minutes: 22,
    summary: "How large clusters keep track of who's in them without a central server, and how they find which node owns a key: epidemic gossip and its O(log N) spread, heartbeat-based failure detection with suspicion and indirect probes (SWIM, phi accrual), anti-entropy, and distributed hash tables: consistent hashing, virtual nodes, finger-table routing and what moves when nodes join.",
    tags: ["gossip", "membership", "failure-detection", "dht", "consistent-hashing"],
    diagram: `Every second, each node: bump own heartbeat → pick k random peers → exchange membership tables (keep max heartbeat)
Member quiet > T rounds → ask 3 peers to probe it (indirect) → suspect → still quiet → dead (a higher heartbeat refutes)
Ring: hash(node#v) for 64 virtual nodes each · key k belongs to the first vnode clockwise of hash(k)
Lookup: full membership → 1 hop (Dynamo/Cassandra) · finger table (2^i jumps) → O(log N) hops (Chord/Kademlia)
Join: new node takes ~1/N of keys, a little from everyone (vnodes) · mod-N hashing would move ~all keys`,
    sections: [
      {
        h: "Why gossip",
        items: [
          "A cluster needs every node to know the current members, their state and some shared metadata (schema version, token ranges). A central registry is a bottleneck and a single point of failure at thousands of nodes.",
          "**Gossip**: every interval, each node picks a few random peers and exchanges what it knows. Information spreads like an epidemic: the number of informed nodes grows exponentially, so everyone knows in **O(log N) rounds**.",
          "Each node does constant work per round regardless of cluster size, and the protocol shrugs off lost messages and failed nodes; redundancy is built in.",
          "Used for membership and metadata in Cassandra, Consul/Serf, Redis Cluster, ScyllaDB, Akka Cluster and many others.",
        ],
      },
      {
        h: "Gossip mechanics",
        items: [
          "Each node keeps a table: member → (heartbeat counter or version, state, last time it advanced). It increments its own heartbeat every round.",
          "**Push**, **pull** or **push-pull** exchanges; push-pull converges fastest. Peers usually send digests first (member + version) and then only the newer entries.",
          "**Fanout** (peers per round) trades bandwidth for speed and robustness to loss.",
          "Merging keeps the highest version per entry, so it's order-independent and idempotent: the same update arriving twice, or late, does no harm.",
          "**Anti-entropy**: beyond membership, nodes can periodically compare data (e.g. Merkle trees of key ranges) and repair differences, so replicas converge even if some writes were missed.",
        ],
      },
      {
        h: "Failure detection",
        items: [
          "A member whose heartbeat stops advancing for T rounds is considered failed. T trades detection speed against false positives: short T on a lossy or busy network declares healthy nodes dead.",
          "**Suspicion**: mark a quiet member *suspect* first and *dead* only if it stays quiet; a higher heartbeat from it (or about it) refutes the suspicion.",
          "**Indirect probes** (SWIM): before suspecting, ask a few other members to ping the target. If any of them reaches it, the problem is your link, not the node.",
          "**Phi accrual** (Cassandra, Akka): instead of a fixed timeout, compute how unlikely the current silence is given the observed heartbeat inter-arrival times, and act on a threshold.",
          "False positives are expensive: they trigger rebalancing, hinted handoff or leader changes. Tune for the network you actually have.",
        ],
      },
      {
        h: "Partitions and what gossip can't decide",
        items: [
          "During a network partition each side marks the other side dead; both views are internally consistent. When the partition heals, higher heartbeats flow across and views merge.",
          "Gossip membership is **eventually consistent**. It's right for \"who's probably up\" and for routing; it's wrong for decisions that need agreement (who is leader, who holds a lock).",
          "Use consensus (Raft, Paxos) or quorums for those, and let gossip inform them.",
          "Keep probing members you consider dead (at a low rate), or a healed partition never rejoins.",
        ],
      },
      {
        h: "Distributed hash tables",
        items: [
          "A **DHT** maps keys to nodes without a central directory. Most use **consistent hashing**: nodes and keys are hashed onto a ring; a key belongs to the first node clockwise.",
          "With plain `hash(key) mod N`, adding one node remaps almost every key. On a ring, a joining node takes over only the arc before it: about 1/N of keys.",
          "**Virtual nodes**: give each physical node many positions (tokens) on the ring. Load evens out, a joining node takes a little from everyone, and a failed node's load spreads over many others instead of one neighbour.",
          "Replication: store each key on the next R distinct nodes clockwise (skipping vnodes of the same node, and ideally the same rack/zone).",
        ],
      },
      {
        h: "Routing: finding the owner",
        items: [
          "**Full membership** (Dynamo, Cassandra): every node knows the whole ring via gossip and routes in one hop. Great up to thousands of nodes; table size and gossip traffic grow with N.",
          "**Successor pointers only**: forward around the ring; O(N) hops. Correct but useless at scale.",
          "**Finger tables** (Chord): node n keeps pointers to the owners of n + 2^i for i = 0…log N. Each hop at least halves the remaining distance: O(log N) hops with O(log N) state.",
          "**Kademlia** (BitTorrent, IPFS, Ethereum): XOR distance and k-buckets; lookups in O(log N) with parallel queries, and routing tables refreshed by normal traffic.",
          "Open peer-to-peer DHTs must also handle churn (nodes leaving constantly) and attacks (Sybil nodes); data-centre DHTs mostly don't.",
        ],
      },
      {
        h: "Joining and leaving",
        items: [
          "A joining node contacts a seed, learns the ring, picks tokens, and streams the data for its new ranges from the current owners before it starts serving them.",
          "Graceful leave: hand ranges off, then announce. Crash: replicas cover reads; the system re-replicates the lost copies in the background (repair).",
          "Bootstrapping, decommissioning and repair all move data; throttle them so they don't hurt foreground traffic.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// One gossip round on node \`me\` (push-pull), with suspicion and indirect probes.
type Entry = { hb: number; seenAt: number; state: "alive" | "suspect" | "dead"; suspectAt?: number };

async function round(me: string, table: Map<string, Entry>, now: number) {
  table.get(me)!.hb++; table.get(me)!.seenAt = now;
  for (const peer of pickRandom(liveMembers(table, me), FANOUT)) {
    const theirs = await rpc(peer, "exchange", digest(table));     // they reply with entries newer than ours
    for (const [id, e] of theirs) {
      const ours = table.get(id);
      if (!ours || e.hb > ours.hb) table.set(id, { hb: e.hb, seenAt: now, state: "alive" }); // newer heartbeat refutes suspicion
    }
  }
  for (const [id, e] of table) {
    if (id === me) continue;
    if (e.state === "alive" && now - e.seenAt > TIMEOUT) {
      const helpers = pickRandom(liveMembers(table, me, id), 3);
      if (await anyReaches(helpers, id)) { e.seenAt = now; continue; }   // our link is bad, not the node
      e.state = "suspect"; e.suspectAt = now;
    } else if (e.state === "suspect" && now - e.suspectAt! > SUSPECT_FOR) e.state = "dead";
  }
}

// Owner of a key on a ring with virtual nodes (sorted array of {token, node}).
const owner = (ring: { token: number; node: string }[], key: string) => {
  const h = hash32(key); let lo = 0, hi = ring.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ring[m].token < h) lo = m + 1; else hi = m; }
  return ring[lo % ring.length].node;
};`,
    },
    tradeoffs: [
      ["Gossip membership", "Hundreds to thousands of nodes", "Eventually consistent; can disagree during partitions"],
      ["Higher fanout", "Lossy networks, faster convergence", "More bandwidth per round"],
      ["Short failure timeout", "Fast failover", "False positives and churn"],
      ["Suspicion + indirect probes", "Real networks with transient loss", "Slower detection"],
      ["Full membership routing", "Data-centre clusters", "State and gossip grow with N"],
      ["Finger tables / Kademlia", "Very large or open networks", "O(log N) hops; more routing logic"],
      ["Virtual nodes", "Even load, smooth rebalancing", "Bigger ring metadata; more ranges to repair"],
    ],
    questions: [
      "Why does gossip reach every node in O(log N) rounds?",
      "How does a node decide that another node is dead? What makes it a false positive?",
      "What do suspicion and indirect probes add?",
      "Two halves of the cluster can't see each other. What does each half believe, and what happens when they reconnect?",
      "Why not use gossip to elect a leader?",
      "Compare hash mod N with consistent hashing when a node joins.",
      "What problem do virtual nodes solve?",
      "How does a Chord finger table give O(log N) lookups?",
    ],
    staff: [
      "Uses gossip for what it's good at (membership, metadata, routing) and consensus for decisions that need agreement.",
      "Tunes failure detection to the measured network and understands the cost of false positives.",
      "Explains consistent hashing, vnodes and replica placement across failure domains.",
      "Plans for data movement on join/leave/repair and throttles it.",
    ],
  },
  {
    slug: "geofencing",
    title: "Geofencing & Location Streams",
    level: "Advanced",
    minutes: 20,
    summary: "Turning a firehose of GPS fixes into reliable enter/exit events: indexing fences by cell (geohash, S2, H3) so each fix tests only a couple of candidates, exact point-in-polygon checks, per-device state, hysteresis and dwell against GPS jitter, sequence numbers against out-of-order fixes, segment checks for fast crossings, and partitioning by device.",
    tags: ["geospatial", "streaming", "geofence", "s2", "geohash"],
    askedAt: ["Uber", "DoorDash", "Lyft", "Instacart"],
    diagram: `Device → fix {deviceId, seq, lat, lng, accuracy, ts} every 5 s → stream partitioned by deviceId
Worker: cell = S2(lat,lng) → candidate fences from cell index (1–2) → exact point-in-polygon
State per (device, fence): inside? since? → transition (with margin + dwell) → enter/exit event
Drop fix if seq ≤ lastSeq · test segment lastFix→fix for small fences · accuracy > 100 m → ignore
Fence edits → rebuild cell covering → publish index to every worker`,
    sections: [
      {
        h: "The problem",
        items: [
          "Fences are regions: an airport pickup zone, a restaurant's 50 m radius, a city's surge area, a delivery zone. Devices send location fixes every few seconds.",
          "The system must emit **events on transitions**: \"driver entered airport queue\", \"courier arrived at restaurant\", \"customer left delivery area\". Not \"is inside\" on every fix.",
          "Scale: hundreds of thousands of devices × a fix every 5 s = ~100k fixes/s, against thousands to millions of fences.",
          "Correctness traps: GPS noise, late or reordered fixes, sparse fixes and huge or tiny fences.",
        ],
      },
      {
        h: "Finding candidate fences",
        items: [
          "Testing every fence for every fix is O(fences) per fix: hundreds of millions of checks per second.",
          "**Cell index**: cover each fence with cells (geohash prefixes, S2 cells, H3 hexagons). Store cell → fence ids. For a fix, compute its cell and look up candidates: O(1).",
          "Then run an **exact test** on candidates only: point-in-polygon (ray casting) or distance for circles.",
          "**Cell size**: too coarse and each cell lists many fences; too fine and big fences need enormous coverings. Use a mixed-level covering (S2 `RegionCoverer` with min/max levels) so big fences use a few big cells.",
          "Alternatives: an R-tree in memory (good for static polygons), or PostGIS/Elasticsearch geo queries when volume is modest.",
        ],
      },
      {
        h: "State and events",
        items: [
          "Keep per (device, fence): inside or not, since when, last fix used. Emit an event only when it changes.",
          "State lives with the device: partition the stream by device id so one worker owns all of a device's state. The fence index is read-mostly and small: replicate it to every worker.",
          "Partitioning by map area seems natural but concentrates load (airports, stadiums, downtown at rush hour) and moves devices between workers as they travel.",
          "Events go to a durable stream for consumers (dispatch, notifications, analytics); include fence id, device id, fix seq and timestamp so consumers can deduplicate.",
        ],
      },
      {
        h: "GPS jitter: hysteresis and dwell",
        items: [
          "Fixes wander by 5–50 m (much worse near tall buildings). A device parked at a boundary flips in and out on every fix.",
          "**Hysteresis**: enter when inside; exit only when clearly outside (e.g. 50 m beyond the edge).",
          "**Dwell**: require N consecutive fixes (or T seconds) inside before entering.",
          "Discard fixes with poor reported **accuracy**, and consider the accuracy radius: \"definitely inside\" vs \"possibly inside\".",
          "Trade-off: every safeguard delays real events. Tune per use case (arrival notification vs billing).",
        ],
      },
      {
        h: "Ordering and gaps",
        items: [
          "Mobile networks deliver fixes late and out of order; offline devices upload a batch later. Applying fixes in arrival order makes devices jump back in time.",
          "Attach a per-device **sequence number** (or device timestamp) and ignore anything older than the last applied fix. For backfilled batches, replay them in order and decide whether to emit late events or only record history.",
          "**Sparse fixes** (battery saving, tunnels) mean a car can cross a small fence between two fixes. Test the **segment** between consecutive fixes against candidate fences, or ask the device to sample faster near fences.",
          "On-device geofencing (iOS/Android region monitoring) saves battery and catches crossings, but is limited in fence count and timing; servers often combine both.",
        ],
      },
      {
        h: "Fence changes and scale",
        items: [
          "Fence edits (new restaurant, resized zone) rebuild that fence's covering and publish a new index version to workers; devices currently inside a deleted fence get an exit.",
          "Million-fence systems shard the index by cell range or keep it in a shared in-memory store; most products fit in memory per worker.",
          "Hot spots: very busy cells (airport) need enough workers by device, not by area. Rate-limit and coalesce fixes from devices that report too often.",
          "Store raw fixes in cheap storage for replay, debugging and model training.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `type Fix = { device: string; seq: number; lat: number; lng: number; accuracyM: number };
type FenceState = { inside: boolean; pending: number };

function onFix(fix: Fix, dev: DeviceState, index: CellIndex) {
  if (fix.seq <= dev.lastSeq || fix.accuracyM > 100) return;         // stale or too inaccurate
  const prev = dev.lastFix; dev.lastSeq = fix.seq; dev.lastFix = fix;

  const cands = new Set([...index.lookup(cellOf(fix)), ...(prev ? index.lookupSegment(prev, fix) : [])]);
  for (const fenceId of cands) {
    const f = index.fence(fenceId), st = dev.fences.get(fenceId) ?? { inside: false, pending: 0 };
    const d = signedDistanceM(f, fix);                               // < 0 inside
    if (!st.inside) {
      if (d < 0 && ++st.pending >= DWELL_FIXES) { st.inside = true; emit("enter", fix, f); }
      else if (d >= 0) {
        st.pending = 0;
        if (prev && segmentCrosses(f, prev, fix)) emit("pass", fix, f);  // drove straight through
      }
    } else if (d > EXIT_MARGIN_M) { st.inside = false; emit("exit", fix, f); }
    dev.fences.set(fenceId, st);
  }
  // fences we were inside but that are no longer candidates: we're far outside
  for (const [id, st] of dev.fences) if (st.inside && !cands.has(id)) { st.inside = false; emit("exit", fix, index.fence(id)); }
}`,
    },
    tradeoffs: [
      ["Cell index + exact test", "Thousands+ of fences", "Index build and memory; covering size choice"],
      ["R-tree in memory", "Static polygons, modest count", "Harder to update and shard"],
      ["Hysteresis + dwell", "Noisy GPS, user-facing events", "Delays real enter/exit"],
      ["Sequence numbers", "Mobile networks, offline batches", "Needs per-device state"],
      ["Segment checks", "Sparse fixes, small fences", "More candidate lookups per fix"],
      ["Partition by device", "Even load, state locality", "Fence index replicated everywhere"],
      ["On-device geofencing", "Battery, offline", "OS limits on count and latency"],
    ],
    questions: [
      "How do you avoid testing every fence for every fix?",
      "How would you pick cell sizes for fences ranging from 30 m to 10 km?",
      "A courier waiting at a restaurant keeps triggering 'arrived'. Why, and how do you fix it?",
      "Fixes arrive out of order. What goes wrong and how do you prevent it?",
      "How do you catch a car that drove through a small zone between two fixes?",
      "Would you partition by geography or by device? Why?",
      "What happens to devices inside a fence when the fence is deleted or resized?",
    ],
    staff: [
      "Separates candidate lookup (index) from exact testing and sizes cells deliberately.",
      "Treats location as noisy, late and sparse, and designs explicit safeguards for each.",
      "Chooses device-keyed partitioning with a replicated fence index, and explains why area partitioning creates hot spots.",
      "Thinks about fence edits, event deduplication and replay.",
    ],
  },
  {
    slug: "percentiles-sampling",
    title: "Percentiles at Scale & Sampling",
    level: "Advanced",
    minutes: 20,
    summary: "Measuring latency distributions across thousands of hosts without storing every request: why you can't average percentiles, fixed-bucket histograms vs t-digest/HDR/DDSketch, how t-digest's centroids and compression work, windowed digests, and reservoir sampling for picking a fair, fixed-size sample from an endless stream.",
    tags: ["observability", "t-digest", "histograms", "percentiles", "reservoir-sampling"],
    diagram: `Host: every 10 s, latencies → t-digest (~50 centroids, <1 KB) or fixed-bucket histogram → metrics pipeline
Central: merge digests of all hosts × intervals in the window → read p50, p99, p99.9
Never: avg(p99 per host) · Never: p99 since process start
Traces: keep k examples; item n replaces a random slot with probability k/n (reservoir) → uniform sample, O(k) memory`,
    sections: [
      {
        h: "Why percentiles, and why they're awkward",
        items: [
          "Averages hide tails: a service with a 50 ms mean can have 1% of users waiting 2 s. SLOs are written on percentiles (p99 < 300 ms).",
          "An exact percentile needs every value (or a sort of them). At a million requests per second across a fleet that's impossible to ship and store.",
          "**Percentiles don't compose**: you can't average or sum p99s across hosts or minutes. The p99 of the union is a property of the combined distribution, not of the parts' p99s.",
          "So each host should ship a **mergeable summary** of its distribution, and the backend merges summaries before reading percentiles.",
        ],
      },
      {
        h: "Fixed-bucket histograms",
        items: [
          "Count values into predefined buckets (Prometheus: `le=\"0.1\"`, `le=\"0.25\"`…). Merging is just adding counts: perfect, cheap, works across any number of hosts and intervals.",
          "Accuracy is limited to bucket width: `histogram_quantile` interpolates linearly inside the bucket, which can be far off in the tail.",
          "Choose bounds around your SLO thresholds, or use exponential buckets. Newer formats (Prometheus native histograms, OpenTelemetry exponential histograms) pick bounds automatically with bounded relative error.",
          "**HDR Histogram** and **DDSketch** are bucketed designs with guaranteed relative error (e.g. 1%), using logarithmic buckets.",
        ],
      },
      {
        h: "t-digest",
        items: [
          "Keeps a sorted list of **centroids** (mean, count). Centroids near the middle of the distribution may hold many points; centroids near the tails hold very few, so extreme quantiles stay accurate.",
          "A **scale function** k(q) limits each centroid's size based on its quantile position; the **compression δ** controls how many centroids there are (≈ δ/2 for the common variants).",
          "**Add**: buffer points, then sort with existing centroids and merge neighbours while the size limit allows.",
          "**Merge** two digests: concatenate centroids and run the same compression. Results are approximately as accurate as a digest of all the raw data.",
          "**Query**: walk cumulative counts and interpolate between centroid means.",
          "Error is relative to rank, smallest at the tails. δ = 100 is a common default: a few hundred bytes, roughly 1% accuracy at p99.",
        ],
      },
      {
        h: "Windows",
        items: [
          "Percentiles since process start (or all time) get diluted: a regression barely moves them.",
          "Keep a digest (or histogram) **per interval** (10 s, 1 min) and merge the intervals in the window you're asking about. Store intervals, roll them up into coarser intervals for long retention.",
          "Exponentially decaying digests exist but are harder to reason about; fixed intervals are easier to merge and replay.",
        ],
      },
      {
        h: "Reservoir sampling",
        items: [
          "Sometimes you want examples, not statistics: 100 representative requests to debug, or a uniform sample of a stream for analysis.",
          "**Algorithm R**: keep the first k items; for item n > k, pick j uniformly in [0, n); if j < k, replace slot j. Every item seen so far is in the reservoir with probability k/n, using O(k) memory and no knowledge of the stream length.",
          "\"Keep the first k\" is biased to the start; \"keep the last k\" only reflects the current moment.",
          "Variants: **weighted** reservoir sampling (A-Res: key = u^(1/w), keep top k) when items matter differently; **per-window** reservoirs reset each interval; **stratified** sampling keeps a reservoir per class (per endpoint, per error type) so rare classes aren't drowned out.",
          "Reservoirs from different hosts can be merged by weighted resampling, using each reservoir's n.",
        ],
      },
      {
        h: "Tracing and sampling decisions",
        items: [
          "**Head sampling** decides at the start of a request (keep 1%): cheap, but misses most errors and slow requests.",
          "**Tail sampling** decides after the trace completes: keep all errors and slow traces, plus a uniform sample of the rest. Needs buffering in a collector.",
          "Record the sampling rate with each kept item so counts can be scaled back up correctly.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Reservoir sampling (Algorithm R): uniform k-sample of an unbounded stream.
class Reservoir<T> {
  private items: T[] = []; private n = 0;
  constructor(private k: number) {}
  offer(x: T) {
    this.n++;
    if (this.items.length < this.k) this.items.push(x);
    else { const j = Math.floor(Math.random() * this.n); if (j < this.k) this.items[j] = x; }
  }
  sample() { return this.items; }  // each item seen so far is here with probability k / n
}

// Global p99 for the last minute: merge per-host, per-10s digests (never average host p99s).
function p99LastMinute(store: DigestStore, service: string, now: number) {
  const parts = store.get(service, { from: now - 60_000, to: now });   // hosts × 6 intervals
  return TDigest.merge(parts, { compression: 100 }).quantile(0.99);
}`,
    },
    tradeoffs: [
      ["Fixed buckets", "Cheap, exact merges, SLO thresholds known", "Coarse between bounds"],
      ["Exponential / HDR / DDSketch", "Bounded relative error everywhere", "More buckets; range limits"],
      ["t-digest", "Accurate tails, tiny size", "Approximate merges; rank-based error"],
      ["Higher δ", "More accuracy", "More centroids, more bytes"],
      ["Per-interval digests", "Windows, regressions visible", "Storage per interval"],
      ["Reservoir sample", "Uniform examples in O(k)", "Rare events still rare"],
      ["Tail-based trace sampling", "Keep errors and slow traces", "Buffering in collectors"],
    ],
    questions: [
      "Why is the average of per-host p99s not the fleet p99?",
      "How does Prometheus compute a quantile from a histogram, and where does it go wrong?",
      "Explain how a t-digest stays accurate at p99.9 with only ~50 centroids.",
      "What does the compression parameter trade off?",
      "Your dashboard shows p99 since deploy. What's wrong with that?",
      "How does reservoir sampling guarantee a uniform sample without knowing the stream length?",
      "How would you sample traces so errors are never missed?",
    ],
    staff: [
      "Insists on mergeable summaries and rejects averaged percentiles.",
      "Chooses bucket bounds or sketch types based on the SLO and error budget.",
      "Designs per-interval storage with roll-ups for long retention.",
      "Explains reservoir, weighted and stratified sampling, and tail-based tracing.",
    ],
  },
];
