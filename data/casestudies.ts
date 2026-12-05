import { Topic } from "@/lib/types";

/** Engineering case studies: how real companies built, scaled and broke systems, and what to take from each. */
export const caseStudies: Topic[] = [
  {
    slug: "instagram-early-architecture",
    title: "Instagram's Early Architecture (3 Engineers, 30M Users)",
    level: "Core",
    minutes: 25,
    summary:
      "How a tiny team ran one of the fastest-growing apps of its time on boring, proven parts: stateless Django servers, photos in S3 behind a CDN, PostgreSQL split into thousands of logical shards, time-ordered IDs generated inside the database, Redis for feeds and a job queue for fan-out.",
    tags: ["case-study", "postgres", "sharding", "id-generation", "redis", "simplicity"],
    diagram: `iPhone app (filters applied on the phone) ─► load balancer ─► nginx ─► Django app servers (stateless)
   ├─► PostgreSQL: thousands of logical shards (schemas) on a handful of servers, read replicas, pgbouncer
   ├─► Redis: feeds, sessions, photo → user lookups      memcached: rendered objects
   ├─► job queue ─► workers: fan-out to followers' feeds, push notifications, share to other networks
   └─► S3 (original + resized photos) ─► CDN ─► every viewer`,
    sections: [
      {
        h: "The situation: tiny team, explosive growth",
        items: [
          "Instagram launched on iPhone in October 2010 and gained about a million users in its first two months. By the Facebook acquisition in 2012 it had roughly 30 million users and about a dozen employees, with only a few of them engineers.",
          "That ratio is the whole story: every hour spent babysitting servers was an hour not spent on the product. The architecture was chosen to need as little operating as possible.",
          "The workload is classic social media: upload a photo once, show it in many followers' feeds, read far more than write, and expect sudden spikes (a celebrity joins, an Android launch).",
          "In an interview, this is the model answer to \"design Instagram\" at an early-stage scale, before reaching for exotic infrastructure.",
        ],
      },
      {
        h: "Principles: keep it simple, use proven tools",
        items: [
          "**Don't reinvent the wheel.** Pick well-understood technology (Python/Django, PostgreSQL, Redis, nginx, S3) whose failure modes are documented on the internet.",
          "**Keep it very simple.** Fewer moving parts means fewer 3 a.m. pages. A new component had to remove more work than it added.",
          "**Run on someone else's hardware.** Everything ran on Amazon EC2; nobody on the team racked servers.",
          "**Measure everything.** Graph every server and every cache hit rate, so you scale the thing that's actually slow rather than the thing you guessed.",
        ],
      },
      {
        h: "The request path: stateless app servers",
        items: [
          "Requests hit a load balancer, then nginx, then Django application servers (run with a WSGI server such as Gunicorn).",
          "The app servers keep **no state** between requests: sessions and caches live in Redis and memcached. Any server can handle any request, so scaling is adding identical machines behind the balancer.",
          "Because the tier is stateless, a sick server is just removed; nobody has to migrate anything off it.",
          "Most of the effort therefore goes into the stateful parts: the database, caches and photo storage.",
        ],
      },
      {
        h: "Photos: process on the phone, store in S3, serve from a CDN",
        items: [
          "Filters are applied **on the device**, which uses the phone's CPU instead of server time, and the app uploads the finished image.",
          "The upload starts as soon as the user picks the photo, while they're still typing the caption, so posting feels instant.",
          "Images are stored in **Amazon S3**, which never needs capacity planning, and served through a **CDN** so popular photos come from edge caches near the viewer.",
          "Photos are immutable, so each one gets a unique key and can be cached forever. The database stores only metadata (owner, caption, location, the S3 key).",
        ],
      },
      {
        h: "PostgreSQL first, scaled the cheap way",
        items: [
          "All core data (users, photos, likes, comments, follows) lived in **PostgreSQL**.",
          "First moves were the inexpensive ones: bigger machines with the working set in memory, **streaming read replicas** for read-heavy queries, and **pgbouncer** to pool thousands of app connections into a few hundred database ones.",
          "Data was split **by function** first: different tables on different database servers, so one hot table (likes) didn't slow down another (users).",
          "When the biggest tables outgrew one machine, the team had to shard them, and chose a design that would make every later step easy.",
        ],
      },
      {
        h: "Sharding with thousands of logical shards",
        items: [
          "Data was split into **several thousand logical shards**, each a PostgreSQL **schema** with its own copy of the tables. A user's data lives in the shard chosen from their user id.",
          "Logical shards are mapped onto a **few physical servers** by a small mapping table the app reads.",
          "Growing is then easy: copy some schemas to a new server with replication, switch the mapping, and drop them from the old one. No row is ever re-hashed.",
          "This is the same idea as Redis Cluster's hash slots or Vitess's keyspace ranges: **place keys into many small buckets once, then move buckets**. Choosing hash % number-of-servers would have forced a full reshuffle at every growth step.",
        ],
      },
      {
        h: "IDs: time-ordered, generated inside each shard",
        items: [
          "Photos need ids that are unique across all shards, **sortable by time** (feeds show newest first) and fit in 64 bits for compact indexes.",
          "Options considered: database auto-increment (not unique across shards), UUIDs (128 bits, not time-sorted), or a central ticket server like Twitter's Snowflake service (one more system to run).",
          "Their answer: a stored function inside each PostgreSQL shard builds the id from **41 bits of milliseconds since a custom epoch, 13 bits of logical shard id and 10 bits of a per-shard sequence** (mod 1024).",
          "That gives about 41 years of ids, room for 8,192 logical shards, and 1,024 ids per shard per millisecond, with **no coordination service**. The id also tells you which shard the row lives on.",
        ],
      },
      {
        h: "Redis and memcached: feeds and lookups in memory",
        items: [
          "**memcached** held cached objects in front of PostgreSQL to absorb repeated reads.",
          "**Redis** held data structures that benefit from living in memory: each user's feed (a list of photo ids), activity feeds, sessions and counters.",
          "One example of tuning: mapping ~300 million photo ids to their owners as plain Redis keys would have needed about 21 GB. Grouping them into **hashes of 1,000 entries** (bucket = id / 1000) uses Redis's compact hash encoding and fit in under 5 GB.",
          "Redis instances were replicated, with snapshots taken from the replica so the primary never paused to save.",
        ],
      },
      {
        h: "Async work: a job queue for fan-out",
        items: [
          "When someone posts, their followers' feeds must be updated, notifications sent and the photo optionally shared to other networks. None of it should slow down the upload.",
          "The web request writes the photo and **enqueues a job**; workers (a Gearman queue in the early years) push the photo id into each follower's Redis feed list.",
          "This is **fan-out on write**: reading a feed is a cheap list read. Accounts with millions of followers need special care (fan out in batches, or merge their posts at read time).",
          "Jobs are retried on failure and are safe to repeat, because adding the same photo id to a feed twice can be detected and ignored.",
        ],
      },
      {
        h: "What to take into an interview",
        items: [
          "Start simple and stateless; push all state into a few well-understood stores.",
          "Put blobs in object storage behind a CDN; keep only metadata in the database.",
          "Shard with **many logical shards** from day one so growth moves buckets, not rows.",
          "Generate **time-sortable 64-bit ids** without a coordinator when you can embed time, shard and a sequence.",
          "Use queues to move fan-out and other slow work off the request path, and make that work idempotent.",
        ],
      },
    ],
    code: {
      lang: "sql",
      src: `-- Per-shard id generator (one copy in each logical shard's schema).
-- 41 bits: ms since a custom epoch | 13 bits: logical shard id | 10 bits: sequence
CREATE SEQUENCE shard_0042.photo_seq;

CREATE OR REPLACE FUNCTION shard_0042.next_id(OUT result bigint) AS $$
DECLARE
  our_epoch  bigint := 1293840000000;   -- 2011-01-01 in ms
  shard_id   int    := 42;              -- this schema's logical shard
  seq_id     bigint;
  now_ms     bigint;
BEGIN
  SELECT nextval('shard_0042.photo_seq') % 1024 INTO seq_id;
  SELECT FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000) INTO now_ms;
  result := (now_ms - our_epoch) << 23;   -- leave 23 bits for shard + sequence
  result := result | (shard_id << 10);
  result := result | seq_id;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE shard_0042.photos (
  id         bigint NOT NULL DEFAULT shard_0042.next_id() PRIMARY KEY,
  user_id    bigint NOT NULL,
  s3_key     text   NOT NULL,
  caption    text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Reading the shard back out of any id:  (id >> 10) & 8191`,
    },
    tradeoffs: [
      ["Few proven components", "Small teams, fast growth", "Some later rework when scale changes the shape"],
      ["Exotic distributed stores early", "Rarely, early on", "Operational load a tiny team can't carry"],
      ["Many logical shards on few servers", "Any data that will outgrow one machine", "Routing map + cross-shard queries are harder"],
      ["hash % servers", "Data that never grows", "Every growth step reshuffles everything"],
      ["Ids generated inside each shard", "Sortable ids without a new service", "Depends on clocks; shard count fixed by the bit layout"],
      ["Central id service (Snowflake-style)", "Many writers outside the database", "One more critical service to run"],
      ["Fan-out on write via a queue", "Most users have modest follower counts", "Celebrity posts create huge bursts"],
      ["Process images on the device", "Mobile-first products", "Depends on client versions; still validate uploads"],
    ],
    questions: [
      "Design the backend for a photo-sharing app with a three-person team. What do you build first and what do you deliberately leave out?",
      "Why keep the application tier stateless, and where does the state go instead?",
      "How would you store and serve billions of photos? What lives in the database?",
      "Your PostgreSQL primary is at 80% CPU. List the steps you'd take before sharding.",
      "Why shard into thousands of logical shards when you only have four servers?",
      "Design a 64-bit id that is unique across shards and sorts by time. What are the limits of your bit layout?",
      "What happens to your id scheme if a server's clock jumps backwards?",
      "How do followers' feeds get updated when someone posts? What changes for an account with 50 million followers?",
      "You need to keep 300 million small key-value pairs in Redis. How do you make them fit in memory?",
    ],
    staff: [
      "Frames architecture choices around team size and operational cost, not just throughput.",
      "Designs sharding for growth from the start (logical shards, a mapping table, bucket moves) instead of hash % N.",
      "Explains the id bit layout trade-offs (lifetime, shard count, per-ms throughput, clock safety) and when a central service is worth it.",
      "Separates blobs from metadata and immutable content from mutable, using CDNs and cache-forever keys.",
      "Moves fan-out to idempotent async workers and calls out the celebrity problem before being asked.",
    ],
  },
  {
    slug: "stripe-idempotency",
    title: "Stripe's Idempotency Keys: Safe Retries for Payments",
    level: "Advanced",
    minutes: 25,
    summary:
      "How a payments API makes \"retry until it works\" safe: clients send an idempotency key, the server records the request, splits the work into atomic phases with recovery points, treats calls to outside systems as the risky boundaries, and finishes abandoned requests in the background.",
    tags: ["case-study", "idempotency", "payments", "retries", "postgres", "exactly-once"],
    diagram: `client ─(POST /charges, Idempotency-Key: 7f3c…)─► API
API ─► idempotency_keys table: key, params hash, lock, recovery point, saved response
   phase 1 (one DB transaction): create charge row, recovery point = "started"
   ── foreign call: card network (with its own idempotency key) ──
   phase 2 (one DB transaction): store result, stage receipt-email job, recovery point = "finished", save response
retry with the same key ─► saved response (or resume from the recovery point)
completer: finishes requests whose client went away   ·   reaper: deletes keys older than 24 h`,
    sections: [
      {
        h: "The problem: failures you can't see the end of",
        items: [
          "A client sends \"charge $50\" and gets a timeout. Did the request never arrive, fail on the server, or succeed with the reply lost on the way back? The client **cannot tell**.",
          "Not retrying might leave a customer unpaid; retrying blindly might charge them twice. For money, both are unacceptable.",
          "The fix has to be on the server: make the operation **idempotent**, so doing it twice has the same effect as doing it once, and then retrying is always safe.",
          "Reads, `PUT` (replace) and `DELETE` are naturally idempotent. Creating things (`POST /charges`) is not, which is exactly where money moves.",
        ],
      },
      {
        h: "The contract: an Idempotency-Key header",
        items: [
          "The client sends a unique key (Stripe recommends a random V4 UUID) in an `Idempotency-Key` header with any `POST`.",
          "The first request with a key is executed and its result (status code and body, **including errors**) is saved against the key.",
          "Any later request with the same key gets the **saved result** back without re-executing. If its parameters differ from the original, it's rejected as a misuse of the key.",
          "If a request with the same key is **still running**, the second one gets a 409 Conflict instead of executing in parallel. Keys are scoped to the account and pruned after about 24 hours.",
        ],
      },
      {
        h: "The client's side of the deal",
        items: [
          "Generate the key **once per logical operation**, before the first attempt, and store it with the order (\"order 981 → key 7f3c…\"), so a crash and restart reuses it.",
          "Retry only failures that might be transient: connection errors, timeouts, 409s and 5xx. Never retry 4xx validation errors with the same body; they'll fail again.",
          "Back off **exponentially with jitter** (e.g. 0.5 s, 1 s, 2 s, 4 s, each randomised) so thousands of clients recovering from one outage don't stampede the API together.",
          "A new key means a new operation. Generating a fresh key on each retry silently turns retries into duplicate charges.",
        ],
      },
      {
        h: "Storing keys in the same database as the data",
        items: [
          "An `idempotency_keys` table holds: account id + key (unique together), request method, path and parameter hash, `locked_at`, `recovery_point`, and the saved response code and body.",
          "Inserting the key row with a **unique constraint** is the race-proof way to claim it: of two concurrent requests, exactly one insert succeeds.",
          "Keeping keys in the **same transactional database** as charges means the key's progress and the business data commit or roll back together. A separate cache (Redis) would need its own consistency story.",
          "Each request takes a lock on its key row (`locked_at = now()`); the lock has a timeout so a crashed server doesn't hold a key forever.",
        ],
      },
      {
        h: "Atomic phases and recovery points",
        items: [
          "A real request does several things: create a charge record, call the card network, record the result, schedule a receipt email. You can't wrap all of it in one database transaction, because one step talks to the outside world.",
          "So split it into **atomic phases**: each phase is one local transaction, and at the end of each phase the key's `recovery_point` is updated in that same transaction (`started` → `charge_created` → `finished`).",
          "If the server dies mid-phase, that phase rolls back entirely and the recovery point still names the last completed phase.",
          "A retry with the same key reads the recovery point and **resumes from there**, rather than starting over or giving up.",
        ],
      },
      {
        h: "Foreign state mutations: the dangerous boundary",
        items: [
          "A call to another system (the card network, a bank, an email provider) can't be rolled back by your database. It's the moment a duplicate can escape.",
          "Put these calls **between** atomic phases, never inside a transaction that might roll back after the money moved.",
          "Make the outside call idempotent too: pass your own key downstream (for example derived from the charge id), so a retry of the call doesn't charge again.",
          "If the outside system offers no idempotency, record intent first (\"about to charge, attempt 1\"), and after a crash **look up** whether it happened before trying again.",
        ],
      },
      {
        h: "Finishing what clients abandon",
        items: [
          "Some clients never retry: an app is closed, a server is redeployed. Their request may be stuck at `charge_created` with the money taken but no receipt sent.",
          "A background **completer** finds keys locked longer than the timeout and not finished, and drives them forward from their recovery point exactly as a client retry would.",
          "A **reaper** deletes keys older than the retention window (around 24 hours), keeping the table small.",
          "With both, every request eventually reaches a final state whether or not the client comes back.",
        ],
      },
      {
        h: "Background jobs without duplicates or losses",
        items: [
          "\"Send a receipt\" must happen only if the charge committed, and must not be lost if the server dies right after committing.",
          "Enqueueing to a job queue inside the request has both bugs: enqueue then roll back sends a receipt for nothing; commit then crash before enqueue loses it.",
          "Instead **stage the job in a table in the same transaction** (a transactional outbox). A separate process reads committed staged jobs, pushes them to the queue and deletes them.",
          "Workers should still treat jobs as at-least-once and deduplicate by job id, since the push itself can be repeated.",
        ],
      },
      {
        h: "Edge cases and what gets saved",
        items: [
          "Results are saved only once the endpoint has actually started. A request rejected by validation, or by a concurrent request holding the same key, saves nothing, so a corrected retry with the same key can proceed.",
          "Unexpected server errors are the tricky case: saving a 500 means a retry never gets another chance; not saving it means work may be redone. Recovery points make redoing safe.",
          "Hashing the parameters catches client bugs where one key is reused for a different charge.",
          "Idempotency keys protect one API call. Business-level duplicates (the user clicked \"buy\" twice and the app made two keys) need a natural key such as the order id.",
        ],
      },
      {
        h: "Where else this pattern applies",
        items: [
          "Any API that creates something costly or visible: orders, bookings, transfers, sent messages, provisioned servers.",
          "Message consumers: store processed message ids in the same transaction as the effect to get **effectively-once** processing from at-least-once delivery.",
          "Webhooks you receive arrive more than once and out of order; dedupe by event id and check state before applying.",
          "In interviews, whenever a design has retries, say what makes them safe: a key, a unique constraint, recorded progress, and idempotent downstream calls.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Server: an idempotent POST /charges built from atomic phases.
async function createCharge(acct: string, key: string, params: ChargeParams) {
  let k = await db.tx(async (t) => {
    const row = await t.oneOrNone(
      "INSERT INTO idempotency_keys (acct, key, params_hash, locked_at, recovery_point) " +
      "VALUES ($1,$2,$3, now(), 'started') ON CONFLICT (acct, key) DO NOTHING RETURNING *",
      [acct, key, hash(params)]);
    if (row) return row;                                         // we own a fresh key
    const old = await t.one("SELECT * FROM idempotency_keys WHERE acct=$1 AND key=$2 FOR UPDATE", [acct, key]);
    if (old.params_hash !== hash(params)) throw new HttpError(422, "key reused with different params");
    if (old.recovery_point === "finished") return old;          // replay saved response
    if (old.locked_at && Date.now() - old.locked_at < LOCK_TIMEOUT) throw new HttpError(409, "in progress");
    return t.one("UPDATE idempotency_keys SET locked_at=now() WHERE id=$1 RETURNING *", [old.id]);
  });

  while (k.recovery_point !== "finished") {
    switch (k.recovery_point) {
      case "started":                                             // phase 1: local only
        k = await db.tx(async (t) => {
          await t.none("INSERT INTO charges (id, acct, amount, status) VALUES ($1,$2,$3,'pending')",
            [k.id, acct, params.amount]);
          return setRecoveryPoint(t, k, "charge_created");
        });
        break;
      case "charge_created": {                                    // foreign call between phases
        const res = await cardNetwork.charge({ amount: params.amount, idempotencyKey: "ch_" + k.id });
        k = await db.tx(async (t) => {                            // phase 2
          await t.none("UPDATE charges SET status=$2, network_ref=$3 WHERE id=$1", [k.id, res.status, res.ref]);
          await t.none("INSERT INTO staged_jobs (kind, payload) VALUES ('receipt', $1)", [{ charge: k.id }]);
          return finish(t, k, 201, { id: k.id, status: res.status });   // saves response, unlocks
        });
        break;
      }
    }
  }
  return { status: k.response_code, body: k.response_body };
}

// Client: one key per logical operation, retried with jittered exponential backoff.
const key = order.idempotencyKey ?? (await orders.saveKey(order.id, crypto.randomUUID()));
for (let attempt = 0; ; attempt++) {
  const r = await fetch("/v1/charges", { method: "POST", headers: { "Idempotency-Key": key }, body });
  if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 409)) return r;
  if (attempt === 5) throw new Error("gave up; safe to retry later with the same key");
  await sleep(Math.random() * 500 * 2 ** attempt);
}`,
    },
    tradeoffs: [
      ["No idempotency, client retries", "Never for money", "Duplicate charges on every ambiguous failure"],
      ["No retries at all", "Fire-and-forget telemetry", "Lost operations on transient failures"],
      ["Idempotency key + saved response", "Create/mutate APIs with side effects", "Key table, locking, retention"],
      ["Keys in the same DB as the data", "Strong guarantees", "Extra writes on the hot path"],
      ["Keys in a separate cache", "Very high throughput, softer guarantees", "Cache loss or lag can let duplicates through"],
      ["One big transaction", "Purely local work", "Impossible once an outside call is involved"],
      ["Atomic phases + recovery points", "Requests that call other systems", "More code; every phase must be resumable"],
      ["Enqueue jobs directly", "Non-critical side work", "Lost or phantom jobs around crashes"],
      ["Transactionally staged jobs (outbox)", "Side effects tied to a commit", "A relay process to run"],
    ],
    questions: [
      "A client's charge request times out. Walk through what the client and server should do.",
      "Design the storage for idempotency keys. What columns, what constraints, how long do you keep them?",
      "Two requests with the same key arrive at the same moment on different servers. What happens?",
      "The same key arrives with a different amount. How should the API respond and why?",
      "Your handler calls a card network in the middle. How do you avoid charging twice if the server crashes right after that call?",
      "The client never retries after a crash. How does the request still finish?",
      "Why is enqueueing a job inside the request handler unsafe, and what do you do instead?",
      "Should a 500 caused by a bug be saved against the key? Argue both sides.",
      "How do clients avoid overwhelming the API when they all retry after an outage?",
      "How do you get effectively-once processing from a queue that delivers at least once?",
    ],
    staff: [
      "Starts from the ambiguous-failure problem and makes idempotency a server-side guarantee, not a client hope.",
      "Claims keys with a unique constraint in the same transactional store, with param hashing, locks with timeouts and a retention window.",
      "Splits handlers into atomic phases with recovery points and treats foreign calls as boundaries that need their own idempotency.",
      "Adds a completer and reaper so abandoned requests finish and keys don't grow forever.",
      "Uses transactionally staged jobs for side effects and distinguishes API-level keys from business-level dedupe.",
    ],
  },
  {
    slug: "discord-messages",
    title: "How Discord Stores Trillions of Messages",
    level: "Advanced",
    minutes: 30,
    summary:
      "Discord's message store from MongoDB to Cassandra to ScyllaDB: modelling messages per channel in time buckets, the pain of tombstones and hot partitions, a Rust data-services layer that coalesces requests for hot channels, and a fast, verified migration of trillions of rows.",
    tags: ["case-study", "cassandra", "scylladb", "data-modeling", "hot-partitions", "migration"],
    diagram: `clients ─► API servers ─► data services (Rust), routed by channel_id (consistent hashing)
   └─ request coalescing: many concurrent reads of one channel ─► one database query
data services ─► ScyllaDB cluster (previously Cassandra)
   messages table: PRIMARY KEY ((channel_id, bucket), message_id)   bucket = 10-day time window
   newest messages first; partitions stay bounded; replicas RF=3, quorum reads/writes
migration: Rust migrator, checkpoints per token range, ~3.2M messages/s, then sampled double-reads to verify`,
    sections: [
      {
        h: "The workload",
        items: [
          "Messages belong to a **channel** (a server's text channel or a DM). Almost every read is \"the latest 50 messages in channel X\", or jumping to a point in its history.",
          "Writes are constant and huge; reads are spiky and concentrated: a big server announcing something sends thousands of clients to the same channel at once.",
          "Message ids are **Snowflakes**: 64-bit, time-ordered, generated without coordination. Sorting by id is sorting by time.",
          "Requirements written down early: linear scaling by adding nodes, automatic failover, low maintenance, predictable latency, and storage that keeps everything forever.",
        ],
      },
      {
        h: "First: MongoDB, until the indexes outgrew memory",
        items: [
          "In 2015 everything lived in a single MongoDB replica set with an index on (channel_id, created_at).",
          "Around 100 million messages the data and indexes no longer fit in RAM and latency became unpredictable.",
          "Sharding MongoDB was possible but felt complex and unproven for their write pattern. They wanted a database built for write-heavy, partitioned data with predictable access.",
          "Lesson: choose the store by **access pattern**: \"latest N items per key, append-heavy, never updated much\" is a wide-column workload.",
        ],
      },
      {
        h: "Cassandra data model: channel + time bucket",
        items: [
          "Table keyed by `PRIMARY KEY ((channel_id, bucket), message_id)` with message_id sorted **descending**, so the newest messages are first on disk.",
          "Using channel_id alone as the partition key would let busy channels grow without limit. Partitions should stay bounded (Cassandra struggles above ~100 MB per partition).",
          "So a **bucket** (a static 10-day window derived from the message id's timestamp) is added to the partition key. Each partition holds one channel's messages for ten days.",
          "Reading recent history queries the current bucket, then walks back bucket by bucket until it has enough messages. Quiet channels may check several empty buckets; busy ones find 50 messages immediately.",
        ],
      },
      {
        h: "Eventual consistency and tombstones bite",
        items: [
          "Cassandra writes are upserts with last-write-wins per column. A user **editing** a message while another **deletes** it could leave a row with only some columns: a \"half\" message. The fix was to detect rows missing required fields and delete them.",
          "Deletes write **tombstones** that are only purged after `gc_grace_seconds` (10 days by default) and compaction.",
          "A public channel where nearly all messages had been deleted made each read **scan millions of tombstones** before finding live rows, causing long GC pauses and timeouts.",
          "They lowered gc_grace to two days (safe only because repairs ran nightly) and changed queries to skip empty buckets. Tombstone-heavy patterns (queues, \"delete everything\") are poison for LSM stores.",
        ],
      },
      {
        h: "By 2022: 177 nodes and constant firefighting",
        items: [
          "The cluster had grown to 177 Cassandra nodes holding trillions of messages, and latency was erratic.",
          "**Hot partitions**: a big server's channel gets far more reads than the rest. The replicas for that partition slow down, queries pile up and latency spreads to every channel on those nodes.",
          "**Compaction** fell behind on busy nodes, making reads touch more SSTables; operators had to take nodes out of rotation to let compaction catch up.",
          "**JVM garbage collection** pauses caused latency spikes, and tuning GC was an ongoing chore. The team spent too much time keeping the database alive.",
        ],
      },
      {
        h: "ScyllaDB: same model, no garbage collector",
        items: [
          "**ScyllaDB** is compatible with Cassandra's protocol and data model, written in C++ with a **shard-per-core** design: each CPU core owns part of the data and runs without locks.",
          "No JVM means no GC pauses, and its compaction and scheduling isolate background work from foreground queries.",
          "Discord had already moved other, smaller databases to ScyllaDB and built confidence with it first, a sensible de-risking step.",
          "One gap, slow reverse-order reads, mattered because messages are read newest first; the Scylla team improved it before the move.",
        ],
      },
      {
        h: "Data services: coalesce hot reads before the database",
        items: [
          "Switching databases doesn't fix hot partitions: 10,000 users opening the same channel still means 10,000 identical queries.",
          "They added **data services** in Rust between the API and the database: one small service per data domain, exposing gRPC endpoints like \"get messages for channel X\".",
          "**Request coalescing**: if a query for the same channel and range is already in flight, later callers wait for that result instead of issuing their own. A thousand concurrent reads become one database query.",
          "Requests are **routed by channel_id with consistent hashing**, so every request for a channel reaches the same data-service instance, which is what makes coalescing effective.",
        ],
      },
      {
        h: "Migrating trillions of messages",
        items: [
          "Plan: write new messages to both clusters, cut reads over for recent data by time, and copy historical data in the background.",
          "The first copier (built on Spark) estimated about three months. They rewrote it in Rust, reading token ranges and writing to Scylla, with progress checkpointed in SQLite so a crash resumes where it stopped.",
          "It moved about **3.2 million messages per second**, finishing in roughly nine days.",
          "Before switching, they **verified** by sending a sample of reads to both databases and comparing results. A last snag (huge tombstone ranges that hadn't compacted) needed a manual compaction before the final stretch.",
        ],
      },
      {
        h: "Results",
        items: [
          "177 Cassandra nodes became **72 ScyllaDB nodes**, each with more disk.",
          "p99 read latency for historical messages went from roughly 40–125 ms to about 15 ms; p99 inserts from 5–70 ms to a steady ~5 ms.",
          "Shortly after, global spikes during the 2022 World Cup final were absorbed without incident, with data services coalescing the bursts.",
          "On-call load dropped: no more GC tuning or taking nodes out to compact.",
        ],
      },
      {
        h: "What to take into an interview",
        items: [
          "Model the table around the dominant query and **bound partition size** with time buckets.",
          "Know your store's pathologies: tombstones and compaction in LSM stores, GC in JVM stores, hot partitions everywhere.",
          "Put a **coalescing layer** with key-affinity routing in front of hot keys; it helps whatever database is underneath.",
          "Migrate with dual writes, a resumable bulk copy and **verification by comparing reads**, not by trusting the copier.",
          "Choose technology to reduce operational toil, and prove it on smaller workloads first.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// CQL schema: one partition = one channel's messages for one 10-day window.
// CREATE TABLE messages (
//   channel_id bigint, bucket int, message_id bigint, author_id bigint, content text,
//   PRIMARY KEY ((channel_id, bucket), message_id)
// ) WITH CLUSTERING ORDER BY (message_id DESC);

const DISCORD_EPOCH = 1420070400000n;
const BUCKET_MS = 10n * 24n * 3600n * 1000n;
const bucketOf = (snowflake: bigint) => Number(((snowflake >> 22n) + DISCORD_EPOCH) / BUCKET_MS);

// Read the newest \`limit\` messages, walking back through buckets.
async function recent(channelId: bigint, before: bigint, limit = 50) {
  const out: Message[] = [];
  for (let b = bucketOf(before); out.length < limit && b >= bucketOf(channelId); b--) {
    out.push(...(await db.execute(
      "SELECT * FROM messages WHERE channel_id=? AND bucket=? AND message_id<? LIMIT ?",
      [channelId, b, before, limit - out.length])));
  }
  return out;
}

// Data service: coalesce identical in-flight reads. Callers are routed here by channel_id.
const inflight = new Map<string, Promise<Message[]>>();
function getMessages(channelId: bigint, before: bigint, limit: number) {
  const k = \`\${channelId}:\${before}:\${limit}\`;
  let p = inflight.get(k);
  if (!p) {
    p = recent(channelId, before, limit).finally(() => inflight.delete(k));
    inflight.set(k, p);                          // 1,000 concurrent callers → 1 query
  }
  return p;
}`,
    },
    tradeoffs: [
      ["Document DB with secondary index", "Early, data fits in memory", "Unpredictable once indexes spill to disk"],
      ["Wide-column store keyed by channel + bucket", "Append-heavy, per-key range reads", "No joins; must design per query"],
      ["Partition by channel only", "Small, bounded channels", "Unbounded partitions for busy channels"],
      ["Time-bucketed partitions", "Busy and quiet keys alike", "Quiet keys need several bucket lookups"],
      ["Cassandra (JVM)", "Mature ecosystem", "GC pauses, compaction and tuning toil"],
      ["ScyllaDB (C++, shard-per-core)", "Latency-sensitive Cassandra workloads", "Smaller ecosystem; migration effort"],
      ["Coalescing data-service layer", "Hot keys with bursty identical reads", "One more service; needs key-affinity routing"],
      ["Resumable custom migrator + read comparison", "Huge, live migrations", "Engineering time, but days instead of months"],
    ],
    questions: [
      "Design the storage for chat messages: billions per day, read as \"latest 50 in a channel\". What's your primary key?",
      "Why add a time bucket to the partition key? How do you choose its size?",
      "A channel where almost every message was deleted makes reads time out. Why, and what do you change?",
      "Two users edit and delete the same message concurrently in an eventually consistent store. What can go wrong?",
      "One server's announcement channel gets 10,000 simultaneous readers. How do you protect the database?",
      "Why does request coalescing need routing by key to work well?",
      "How would you migrate trillions of rows to a new database with no downtime, and how do you know the copy is right?",
      "When is switching databases the right fix, and when is it hiding a data-model problem?",
    ],
    staff: [
      "Derives the schema from the dominant query and bounds partition growth with buckets.",
      "Anticipates LSM pathologies: tombstones, compaction debt, gc_grace vs repair schedules.",
      "Separates hot-key protection (coalescing, affinity routing) from the choice of database.",
      "Plans migrations with dual writes, checkpointed bulk copy and read comparison before cutover.",
      "Weighs operational toil and team time as first-class costs when choosing technology.",
    ],
  },
  {
    slug: "dynamo-paper",
    title: "The Amazon Dynamo Paper (2007)",
    level: "Advanced",
    minutes: 30,
    summary:
      "The paper that shaped Cassandra, Riak and a generation of key-value stores: an always-writable shopping cart built from consistent hashing with virtual nodes, sloppy quorums with hinted handoff, vector clocks with client-side merging, Merkle-tree anti-entropy and gossip membership.",
    tags: ["case-study", "dynamo", "consistent-hashing", "quorum", "vector-clocks", "eventual-consistency"],
    diagram: `put(cart:42) ─► any node ─► coordinator (first healthy node in key's preference list)
ring: consistent hashing, each server owns many virtual nodes (tokens)
coordinator writes to N=3 replicas, succeeds after W=2 acks; reads ask N, return after R=2
replica down ─► write goes to the next healthy node with a hint ─► handed back when it returns
versions: vector clocks; concurrent versions returned together ─► client merges (cart = union)
background: Merkle trees compare replicas per key range ─► sync differences
membership: gossip every second; seeds avoid split views`,
    sections: [
      {
        h: "Why Amazon built Dynamo",
        items: [
          "Many Amazon services only needed **get and put by primary key**: shopping carts, session state, best-seller lists. A relational database's features cost latency and availability they didn't need.",
          "The shopping cart had one overriding requirement: **always writable**. A customer must be able to add an item even while servers, disks or a whole data centre are failing, because a rejected add is lost revenue.",
          "Latency targets were set at the **99.9th percentile** (for example 300 ms for 99.9% of requests), not the average, so the slowest customers still got a good experience.",
          "So the design chooses **availability over consistency** on writes, and pushes conflict resolution to read time.",
        ],
      },
      {
        h: "Interface and assumptions",
        items: [
          "`get(key)` returns one object, or several conflicting versions, plus an opaque **context** (version information). `put(key, context, object)` writes a new version based on that context.",
          "Objects are small (typically under 1 MB). No multi-key transactions, no queries.",
          "It ran inside Amazon's trusted network: no authentication between nodes, which kept the protocol simple.",
          "Each service ran its own Dynamo instance and could tune it (replication, quorum sizes) to its own needs.",
        ],
      },
      {
        h: "Partitioning: consistent hashing with virtual nodes",
        items: [
          "Keys are hashed (MD5) onto a ring. Each node owns the arc of the ring before its position, so adding or removing a node only moves the keys next to it.",
          "Plain consistent hashing gives uneven arcs and ignores that some servers are bigger. So each physical node takes **many virtual nodes** (tokens) scattered around the ring.",
          "When a node leaves, its load spreads across many others instead of all landing on its neighbour; when a bigger node joins, it takes more tokens.",
          "Later versions of Dynamo split the ring into fixed, equal partitions assigned to nodes, which made bootstrapping, archiving and membership state much simpler.",
        ],
      },
      {
        h: "Replication: the preference list",
        items: [
          "Each key is stored on **N** nodes (commonly 3): the node owning its position, then the next distinct physical nodes clockwise (skipping virtual nodes of a server already chosen).",
          "That list of nodes, extended with a few spares, is the key's **preference list**. Every node can compute it, so any node can route a request.",
          "The **coordinator** for a key is normally the first node in its list. Clients either go through a load balancer to any node (which forwards) or use a partition-aware client library that goes straight to the coordinator, saving a hop.",
          "Preference lists span data centres, so a whole site can fail and keys remain available.",
        ],
      },
      {
        h: "Sloppy quorums and hinted handoff",
        items: [
          "A write succeeds after **W** replicas acknowledge; a read returns after **R** replicas answer. With **R + W > N** (e.g. N=3, R=2, W=2), read and write sets overlap when everything is healthy.",
          "Dynamo uses a **sloppy quorum**: the first N **healthy** nodes in the preference list, not strictly the N owners. If an owner is down, the next node in the list takes the write.",
          "That stand-in keeps the write with a **hint** naming the intended owner, and hands it back when the owner recovers (**hinted handoff**).",
          "Result: writes keep succeeding through failures, at the price that R + W > N no longer guarantees reading the latest write during an outage.",
        ],
      },
      {
        h: "Versioning: vector clocks and client merging",
        items: [
          "Because writes are accepted on different nodes during failures, two versions of the same cart can diverge. Dynamo keeps both rather than losing one.",
          "Each version carries a **vector clock**: a list of (node, counter) pairs. If one clock is greater than or equal to the other in every entry, it supersedes it; otherwise the versions are **concurrent** (siblings).",
          "A read returns all concurrent siblings; the **application merges** them and writes back the merge with the combined context. For a cart, the merge is the union of items.",
          "Union merges keep every add but can **resurrect deleted items** (a removal on one branch is undone by the other). Clocks are truncated when they grow too long, which can rarely cause false conflicts.",
        ],
      },
      {
        h: "Anti-entropy with Merkle trees",
        items: [
          "Hinted handoff covers short outages; longer ones leave replicas genuinely different.",
          "Each node keeps a **Merkle tree** per key range it holds: leaves are hashes of individual keys, parents are hashes of their children.",
          "Two replicas compare root hashes; if equal they are in sync. If not, they descend only into subtrees whose hashes differ, finding the out-of-sync keys while exchanging very little data.",
          "The catch: when ranges change (a node joins), trees must be recomputed. Cassandra's repair and Riak's active anti-entropy follow the same idea.",
        ],
      },
      {
        h: "Membership and failure detection",
        items: [
          "Adding or removing a node is an **explicit administrator action**; a node being unreachable is treated as temporary, not as leaving.",
          "Membership changes and token ownership spread by **gossip**: every second each node exchanges its view with a random peer, so the whole ring converges quickly without a central master.",
          "**Seed** nodes known to everyone prevent the ring from splitting into groups that never hear of each other.",
          "Failure detection is **local**: if A's requests to B time out, A routes around B and periodically retries it. No global agreement is needed for that.",
        ],
      },
      {
        h: "Tuning, results and lessons",
        items: [
          "Services picked (N, R, W) for their needs: (3, 2, 2) was the common default; R=1, W=N gave a fast read-mostly store; W=1 maximised write availability.",
          "Writes are buffered in memory with one replica writing durably, trading some durability for much better tail latency.",
          "Background tasks (handoff, anti-entropy) are throttled by an admission controller watching foreground latency.",
          "In production, over 99.9% of reads saw a single version; divergence was rare and mostly caused by concurrent writers, not failures.",
        ],
      },
      {
        h: "Legacy, and how DynamoDB differs",
        items: [
          "Cassandra took Dynamo's ring, gossip, hinted handoff, tunable consistency and repair, with Bigtable's data model, but replaced vector clocks with **last-write-wins timestamps**.",
          "Riak and Project Voldemort followed the paper closely, including vector clocks and sibling resolution.",
          "**DynamoDB** (2012) shares the name but not the design: each partition has a **leader replica** elected by Paxos, writes go through the leader, strongly consistent reads are available, and there are no client-visible siblings.",
          "In interviews, Dynamo is the reference for **AP key-value design**: be ready to explain each technique and which failure it handles.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `type Clock = Record<string, number>;           // node id → counter
type Version<T> = { value: T; clock: Clock };

// a ≥ b in every entry → a supersedes b. Otherwise they are concurrent siblings.
function descends(a: Clock, b: Clock) {
  return Object.entries(b).every(([n, c]) => (a[n] ?? 0) >= c);
}

function reconcile<T>(versions: Version<T>[]): Version<T>[] {
  return versions.filter((v, i) =>
    !versions.some((w, j) => j !== i && descends(w.clock, v.clock) && !descends(v.clock, w.clock)));
}

// Coordinator write with a sloppy quorum and hinted handoff.
async function put(key: string, ctx: Clock, value: Cart) {
  const clock = { ...ctx, [self.id]: (ctx[self.id] ?? 0) + 1 };
  const owners = ring.preferenceList(key, N);               // N intended replicas
  const healthy = ring.preferenceList(key, N + SPARES).filter(isUp).slice(0, N);
  const acks = await firstN(W, healthy.map((node) => {
    const hintFor = owners.includes(node) ? undefined : owners.find((o) => !isUp(o));
    return node.store(key, { value, clock }, hintFor);      // stand-in keeps a hint
  }));
  if (acks.length < W) throw new Error("write failed: fewer than W replicas");
  return clock;
}

// Application-level merge of concurrent cart versions: union of items.
const mergeCarts = (vs: Version<Cart>[]) => ({
  items: [...new Set(vs.flatMap((v) => v.value.items))],    // deletes can reappear
  clock: vs.reduce((acc, v) => {
    for (const [n, c] of Object.entries(v.clock)) acc[n] = Math.max(acc[n] ?? 0, c);
    return acc;
  }, {} as Clock),
});`,
    },
    tradeoffs: [
      ["Always-writable (AP)", "Carts, sessions, likes", "Readers may see stale or conflicting data"],
      ["Strongly consistent (CP)", "Balances, inventory counts, uniqueness", "Writes fail or wait during partitions"],
      ["Strict quorum", "Predictable consistency", "Unavailable when owners are down"],
      ["Sloppy quorum + hinted handoff", "Availability first", "R + W > N no longer guarantees fresh reads"],
      ["Vector clocks + client merge", "Concurrent edits must not be lost", "Siblings to merge; deletes can resurrect"],
      ["Last-write-wins timestamps", "Simple values, rare conflicts", "Silent lost updates; clock skew matters"],
      ["Virtual nodes", "Mixed hardware, smooth rebalancing", "More metadata; repair spans many ranges"],
      ["Merkle-tree anti-entropy", "Long outages, silent divergence", "Tree rebuilds on range changes"],
    ],
    questions: [
      "Design a key-value store for shopping carts that must accept writes during a data-centre outage.",
      "Explain consistent hashing and why Dynamo uses virtual nodes.",
      "N=3, R=2, W=2. Why does that usually give consistent reads, and when doesn't it in Dynamo?",
      "What is a sloppy quorum, and what does hinted handoff add?",
      "Two clients update the same cart on different nodes during a partition. What does the next reader get?",
      "Why can a deleted item reappear in a Dynamo cart? How would you prevent it?",
      "How do two replicas find which of their million keys differ without sending all of them?",
      "How do nodes learn about membership changes without a master?",
      "How is DynamoDB different from the Dynamo paper?",
      "When would you choose last-write-wins over vector clocks?",
    ],
    staff: [
      "Ties every technique to the failure it handles: vnodes for balance, sloppy quorum for availability, hints for short outages, Merkle trees for long ones.",
      "Explains precisely when R + W > N holds and when sloppy quorums break the overlap.",
      "Discusses conflict resolution options (vector clocks, LWW, CRDTs) and their user-visible effects, like resurrected deletes.",
      "Sets latency goals at high percentiles and throttles background work to protect them.",
      "Distinguishes the paper from DynamoDB and Cassandra and picks AP vs CP per data type, not per company.",
    ],
  },
  {
    slug: "gitlab-2017-outage",
    title: "GitLab's 2017 Database Outage: When Backups Don't Restore",
    level: "Core",
    minutes: 20,
    summary:
      "How a replication lag fix at night turned into deleting the production database, why five separate backup mechanisms all failed, how a snapshot taken by chance saved most of the data, and the practices (tested restores, monitored backups, PITR, safer tooling) that would have prevented it.",
    tags: ["case-study", "postmortem", "backups", "postgres", "replication", "incident-response"],
    diagram: `db1 (primary Postgres) ─streaming replication─► db2 (replica)        normal state
spam load ─► replication lag ─► WAL needed by db2 already removed ─► db2 must be re-seeded
re-seed attempts fail ─► engineer wipes the data directory … on db1 by mistake (~300 GB gone)
backups checked: pg_dump (silently empty) · disk snapshots (not enabled) · S3 (nothing uploaded)
saving copy: LVM snapshot taken 6 h earlier for staging ─► slow copy (~18 h) ─► restore
lost: about 6 hours of database writes (issues, merge requests, comments, users)`,
    sections: [
      {
        h: "The setup on 31 January 2017",
        items: [
          "GitLab.com ran on a single **primary PostgreSQL** server (db1) with one **streaming replica** (db2) for failover. Git repositories themselves lived on separate file servers.",
          "On paper there were several safety nets: daily `pg_dump` backups uploaded to S3, LVM snapshots (used to refresh staging every 24 hours), cloud disk snapshots, and the replica.",
          "Nobody had recently **restored** from any of them, and nobody owned checking that they worked.",
          "This is common: backups are set up once, and their success is assumed rather than measured.",
        ],
      },
      {
        h: "The trigger: load, lag, and a broken replica",
        items: [
          "That evening, spammers flooded the site with snippets, and a background job hard-deleting a reported account added heavy database load.",
          "The replica fell behind. The primary had already recycled the **WAL segments** the replica still needed, so replication couldn't resume on its own: db2 had to be wiped and re-seeded from db1.",
          "Re-seeding with `pg_basebackup` kept failing or hanging. Engineers changed settings (WAL senders, connection limits) and restarted, late at night, while the site struggled.",
          "A primary running with no healthy replica is already an incident: one more failure means data loss.",
        ],
      },
      {
        h: "The mistake: wiping the wrong server",
        items: [
          "Thinking the replica's data directory was getting in the way, an engineer ran `rm -rf` on it, in a terminal connected to **db1, the primary**.",
          "They noticed within a second or two and stopped it, but roughly **300 GB** of production data was already gone; about 4.5 GB remained.",
          "Contributing factors: two hosts with similar names and identical-looking prompts, a tired engineer after hours of firefighting, no second person checking destructive commands, and no tooling that refused to delete a primary's data.",
          "The postmortem was **blameless**: the system made this mistake easy, so the fixes are in the system.",
        ],
      },
      {
        h: "Five safety nets, all broken",
        items: [
          "**pg_dump**: the backup job used PostgreSQL 9.2 binaries against a 9.6 server. It failed, producing files of a few bytes, every day.",
          "**Failure alerts**: cron emailed the errors, but the emails were rejected by the mail system's DMARC checks, so nobody saw them.",
          "**Cloud disk snapshots** were enabled for other servers but **not for the database servers**.",
          "**S3 backups** were empty because there was nothing successful to upload. And the **replica**, the last copy, was exactly what had been wiped earlier that night.",
        ],
      },
      {
        h: "The copy that saved them",
        items: [
          "About six hours before the deletion, an engineer had taken an **LVM snapshot** of the database manually, to refresh the staging environment.",
          "That accidental copy became the recovery source. Everything written after it was at risk.",
          "Webhooks had been removed from the staging copy, so those had to be restored separately from another older backup.",
          "Recovery succeeded through luck, not design. A plan that depends on someone happening to have made a copy is not a plan.",
        ],
      },
      {
        h: "A slow restore, done in public",
        items: [
          "Copying the snapshot from staging to production ran over slow, network-attached cloud disks at roughly 60 Mbit/s, so the restore took about **18 hours**.",
          "The team shared progress in a public Google Doc and live-streamed the recovery, and published a detailed postmortem afterwards. That openness earned a lot of goodwill.",
          "Restore speed is part of a backup's value: the **recovery time objective (RTO)** depends on bandwidth, disk speed and practice, not just on having the data.",
          "During the restore the site was down, so time-to-restore was customer-facing downtime.",
        ],
      },
      {
        h: "The impact",
        items: [
          "About **six hours** of database changes were lost: roughly 5,000 projects, 5,000 comments and 700 new user accounts, plus issues, merge requests and snippets created in that window.",
          "Git repositories and wikis were safe on the file servers, but projects created during the window lost their database records.",
          "GitLab.com was unavailable for most of a day.",
          "The **recovery point objective (RPO)** they actually had, six hours by accident, was far from what they would have chosen.",
        ],
      },
      {
        h: "Root causes, seen as a system",
        items: [
          "**Backups were never restored**, so their failure went unnoticed for months.",
          "**Backup failures weren't monitored** through a channel that reached people; alerts depended on email that was silently dropped.",
          "**No point-in-time recovery**: with only daily dumps, even a working backup would have lost up to a day.",
          "**Too little redundancy and too much manual work**: one replica, manual re-seeding at night, destructive commands typed by hand on hosts that looked alike, and no clear owner for data durability.",
        ],
      },
      {
        h: "What they changed",
        items: [
          "**Continuous WAL archiving** for point-in-time recovery, so a restore can roll forward to seconds before the incident.",
          "**Automated restore tests**: regularly restore the latest backup to a fresh server and check it, alerting when it fails.",
          "**Backup monitoring** that pages when a backup is missing, too small, or too old.",
          "Clearer prompts and hostnames for production, more replicas, runbooks for re-seeding, and a named **owner** for database durability.",
        ],
      },
      {
        h: "What to take into an interview",
        items: [
          "State **RPO and RTO** targets and show how the design meets them: continuous archiving for RPO, tested fast restores for RTO.",
          "**A backup you haven't restored is a hope, not a backup.** Automate restores and verify the data.",
          "Monitor the **absence** of success (no backup in 25 hours), not only the presence of errors.",
          "Replicas are not backups: they faithfully copy deletions and corruption. Keep independent, versioned copies, ideally in another account or region.",
          "Guard destructive operations with tooling, confirmation and a second person, and run incidents with a clear lead and blameless reviews.",
        ],
      },
    ],
    code: {
      lang: "bash",
      src: `#!/usr/bin/env bash
# Nightly: restore the latest backup to a scratch server and prove it works.
set -euo pipefail

LATEST=$(aws s3 ls s3://db-backups/base/ | sort | tail -1 | awk '{print $4}')
AGE_H=$(( ( $(date +%s) - $(date -d "$(echo "$LATEST" | cut -d_ -f2)" +%s) ) / 3600 ))
if [ "$AGE_H" -gt 25 ]; then page "Newest base backup is $AGE_H hours old"; exit 1; fi

# Base backup + WAL archive → point-in-time recovery to 5 minutes ago.
restore-base-backup "s3://db-backups/base/$LATEST" /var/lib/postgresql/data
cat >> /var/lib/postgresql/data/postgresql.conf <<'EOF'
restore_command = 'wal-fetch %f %p'
recovery_target_time = 'now - 5 minutes'
EOF
touch /var/lib/postgresql/data/recovery.signal
pg_ctl -D /var/lib/postgresql/data -w start

# Sanity checks: row counts close to production, recent data present.
ROWS=$(psql -tAc "SELECT count(*) FROM projects")
NEWEST=$(psql -tAc "SELECT extract(epoch FROM now() - max(created_at))::int FROM issues")
if [ "$ROWS" -lt "$EXPECTED_MIN_PROJECTS" ] || [ "$NEWEST" -gt 1800 ]; then
  page "Restore test failed: projects=$ROWS, newest issue $NEWEST s old"; exit 1
fi
echo "restore OK in $SECONDS s"   # this number is your measured RTO`,
    },
    tradeoffs: [
      ["Daily logical dumps only", "Small, non-critical databases", "Up to a day of data loss; slow restores"],
      ["Base backups + continuous WAL archiving (PITR)", "Production databases", "Storage and tooling to run"],
      ["Replicas as the safety net", "Hardware failure", "Replicate deletes and corruption instantly"],
      ["Independent, versioned off-site copies", "Mistakes, ransomware, account loss", "Cost; restore drills needed"],
      ["Backups assumed to work", "Never", "Discovered broken during the disaster"],
      ["Automated restore tests + monitoring", "Anything you can't lose", "Scratch capacity and engineering time"],
      ["Manual fixes by one engineer at night", "Rarely", "Easy, catastrophic mistakes"],
      ["Runbooks, guardrails, two-person rule", "Destructive production operations", "Slower, more deliberate changes"],
    ],
    questions: [
      "Your only replica fell behind and can't catch up. What do you do, and what risk are you in until it's fixed?",
      "Design a backup strategy for a 1 TB PostgreSQL database with an RPO of 5 minutes and an RTO of 1 hour.",
      "Why isn't a replica a backup?",
      "How would you know your backups are working, every day, without a human looking?",
      "A restore takes 18 hours. What determines restore time, and how do you shorten it?",
      "What guardrails would stop an engineer from wiping the primary by mistake?",
      "Run the first hour of this incident as the incident commander.",
      "What does a blameless postmortem look like, and why does it produce better fixes?",
    ],
    staff: [
      "Defines RPO/RTO per dataset and designs backups to meet them (PITR, restore bandwidth, practice).",
      "Treats untested backups as nonexistent and builds automated restore verification with alerting on absence of success.",
      "Separates high availability (replicas) from recoverability (independent, versioned copies).",
      "Designs guardrails for human error into tooling and process instead of blaming individuals.",
      "Brings incident-command structure, transparent communication and follow-through on action items.",
    ],
  },
];
