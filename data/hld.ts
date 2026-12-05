import { Topic } from "@/lib/types";

export const hld: Topic[] = [
  {
    slug: "url-shortener",
    title: "URL Shortener (ID generation across regions)",
    level: "Core",
    minutes: 35,
    summary: "Short codes that never collide: counter ranges leased to every server, regional super-ranges, a keyed shuffle + base62, put-if-absent as a safety net, then a cache-first redirect path, analytics and abuse controls.",
    tags: ["id-generation", "multi-region", "base62", "cache", "read-heavy"],
    diagram: `Client ──► CDN / edge ──► Shortener API (each region) ──► Redis (code → url)
                                   │  holds an ID block in memory     │ miss
                                   │                                  ▼
                       Regional ID allocator ◄── super-ranges ── Global coordinator (etcd / one DB row)
                                   │
                                   └─► Global KV (code → url, put-if-absent, replicated to every region)
                                   └─► Kafka (clicks) ─► Flink ─► ClickHouse`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: create a short link for a long URL (optionally a **custom alias** and an **expiry**), redirect `GET /{code}` to the long URL, show click stats to the owner.",
          "Non-functional: redirects in **< 20 ms** at the edge, 99.99% available for redirects, codes **never collide**, codes not guessable, served from several regions (US, EU, AP).",
          "Writes: 100M links/month ≈ **40 creates/s** (peaks ~400/s). Reads at 100:1 ≈ **4,000 redirects/s**, peaks ~40,000/s on viral links.",
          "Storage: 1.2B links/year × 5 years × ~500 B ≈ **3 TB**. Small, so the hard part isn't storage; it's unique codes across many servers and regions, plus a fast read path.",
          "Code length: base62 gives 62⁶ ≈ 57 billion and 62⁷ ≈ **3.5 trillion** codes. 6 billion links would fit in 6 chars, but 7 leaves room for gaps, wasted ranges and decades of growth.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /links {longUrl, alias?, expiresAt?}` → `201 {code, shortUrl}`; `GET /{code}` → `302 Location: longUrl`; `GET /links/{code}/stats` for the owner; `DELETE /links/{code}`.",
          "Table `links`: **code (partition key)**, longUrl, ownerId, createdAt, expiresAt, status (active / disabled). Every redirect is a single-key lookup, so a key-value store (DynamoDB, Cassandra) or a sharded SQL table fits.",
          "Secondary table `links_by_owner (ownerId, createdAt) → code` for \"my links\" pages; written asynchronously.",
          "Optional `url_hash → code` index if the product wants the same long URL to return the same short link (per user, not global, or one user's stats leak into another's).",
        ],
      },
      {
        h: "From a number to a short code",
        items: [
          "Generate a unique **64-bit integer** first, then turn it into text. Uniqueness lives in the number; the code is just a reversible encoding of it.",
          "**Base62** (`0-9a-zA-Z`) writes the number in 62 symbols: ID 125 → `21`, ID 3,521,614,606,207 → `ZZZZZZZ`. Pad on the left to a fixed 7 characters.",
          "Plain counters give sequential codes (`000001a`, `000001b`, …) that anyone can enumerate. Run the ID through a **keyed permutation** first: a small Feistel network or format-preserving encryption (FF1/FF3) over [0, 62⁷). A permutation is 1-to-1, so different IDs can never produce the same code.",
          "Don't use a hash for this step: a hash is many-to-one and brings collisions back. Simple tricks like `id × prime mod 62⁷` are 1-to-1 too, but two known codes reveal the pattern; a keyed cipher doesn't.",
          "Because the permutation is reversible, the service can **decode** a code back to its ID, which tells you which range (and region) created it. That's useful for routing and debugging.",
        ],
      },
      {
        h: "ID generation options compared",
        items: [
          "**Hash + truncate** (MD5/SHA of the URL, keep 43 bits): no coordination and dedupe for free, but truncated hashes collide. At 6B links in a 3.5T space you'd expect ~**5 million** clashes, so every insert needs a check-and-retry.",
          "**Random code + check**: simple and unguessable; retries grow as the space fills (at 10% full, 1 in 10 draws is wasted). Still needs a uniqueness check on every insert.",
          "**Counter ranges** (the default answer): a central counter hands out blocks of IDs; servers use them from memory. Collision-free by construction, shortest codes, one allocator call per ~10,000 links.",
          "**Snowflake**: timestamp + region + worker + sequence in 64 bits. No allocator on the write path, time-ordered, but the result is ~11 base62 chars (too long for a shortener unless you shrink the bits) and it depends on clocks.",
          "**Pre-generated keys (KGS)**: a job fills a table with random unused codes; servers grab batches and mark them used. Works well, but it's really counter ranges with an extra table to manage.",
        ],
      },
      {
        h: "Counter ranges: how each server gets and uses IDs",
        items: [
          "The **allocator** is a single row (`id_ranges.next_id`) in a strongly consistent store, or a key in etcd/ZooKeeper. Leasing a block is one atomic statement: `UPDATE id_ranges SET next_id = next_id + 10000 RETURNING next_id - 10000`. The new high-water mark is saved **before** the block is returned.",
          "On startup each API server leases a block, e.g. [1,280,000, 1,290,000), and keeps `next` and `end` in memory. Creating a link is `id = next++` (an `AtomicLong` in Java): no network call, no lock shared with other servers.",
          "When **80% of the block is used**, a background task leases the next block, so the request path never waits on the allocator. If the allocator is slow or down, the server keeps running on what it has.",
          "Block size: 40 creates/s across 20 servers = 2/s each, so a 10,000 block lasts ~80 minutes and the allocator sees one call every ~4 minutes in total. Make a block last far longer than an allocator outage you want to survive.",
          "A server that crashes loses the rest of its block. **Never recover or return it**: those IDs become a gap. 1,000 crashes × 10,000 IDs = 10M codes, 0.0003% of the space. Gaps are free; duplicates are not.",
        ],
      },
      {
        h: "Multi-region: how IDs reach regional servers",
        items: [
          "Don't put one allocator on the cross-ocean write path. Use two levels: a **global coordinator** hands each region a **super-range** (e.g. 100M IDs); each region runs its own **regional allocator** that cuts it into 10K blocks for its local servers.",
          "Example: US owns [0, 100M), EU [100M, 200M), AP [200M, 300M). The next super-range goes to whichever region asks next. A table `range_owners(start, end, region)` records who owns what.",
          "The regional allocator asks for a new super-range in the background at ~70% used. At 15 creates/s a region burns 100M IDs in ~77 days, so it can be cut off from the coordinator for **weeks** and still create links.",
          "No coordination at all: **static partitioning**. Give each region a fixed slice by reserving bits (`id = counter × 8 + regionId`) or a first-character prefix per region. Simple, but the number of regions is fixed up front and a busy region can't borrow a quiet one's space.",
          "Reads work everywhere because the `links` table is **globally replicated** (DynamoDB global tables, Cassandra multi-DC). A link created in EU reaches US in ~1 s. If a US reader asks for it sooner, decode the code → ID → owning region from `range_owners`, and read from that region on a miss instead of returning 404.",
        ],
      },
      {
        h: "Avoiding collisions: the full checklist",
        items: [
          "**Disjoint ranges**: no two servers or regions ever hold the same ID. That depends on the allocator saving its high-water mark before granting; after a **restore from backup**, jump it forward by a safety margin (one extra super-range) because the backup is older than what was handed out.",
          "**Bijective encoding**: the shuffle is a permutation and base62 is exact, so distinct IDs give distinct codes. Never change the shuffle key on live data, or old and new codes can meet; version it instead (for example a leading version character).",
          "**Put-if-absent on every insert** (`attribute_not_exists(code)` in DynamoDB, `INSERT … ON CONFLICT DO NOTHING`, Cassandra LWT): costs almost nothing and turns any bug into a retry instead of silently overwriting someone's link. Alert if a generated code ever conflicts; it should be zero.",
          "**Custom aliases share the namespace**: a user may grab a code the counter will produce later. Put-if-absent makes the generator skip to the next ID. Or keep aliases in a different shape (8+ chars or must contain `-`) so they can never equal a generated code.",
          "**Aliases across regions**: two users in different regions claiming `sale` at once can both succeed locally on an async-replicated table (last writer wins). Send alias claims to one **home region** (or a strongly consistent store) so only one wins.",
          "**Never reuse** expired or deleted codes: old tweets, QR codes and browser caches (301s) still point at them. Mark them deleted instead.",
          "If you use Snowflake: **lease worker IDs** (ephemeral nodes in ZooKeeper/etcd) instead of hard-coding them, and refuse to issue IDs while the clock is behind the last timestamp used.",
        ],
      },
      {
        h: "Redirect path: make reads cheap",
        items: [
          "Order of lookups: CDN/edge → regional Redis (code → url) → KV store. Codes are immutable, so cache entries rarely need invalidation (only on delete / disable).",
          "**302 vs 301**: 301 is cached by browsers forever, so you stop seeing clicks and can't disable a bad link for repeat visitors. Most shorteners return **302** (or 301 with a short `Cache-Control: max-age`) and let the CDN cache it for a few minutes.",
          "**Negative caching**: remember unknown codes for a short time so scanners can't hammer the database. Keep it short (seconds) because a brand-new link may not have replicated yet.",
          "Hot links (a celebrity shares one) are served almost entirely from the CDN; a Redis hot key is spread with a local in-process cache on the API servers.",
          "Expiry: check `expiresAt` on read and return 410 Gone; a TTL on the KV item cleans up later.",
        ],
      },
      {
        h: "Analytics & abuse",
        items: [
          "Each redirect emits a click event (code, time, country, referrer, device) to Kafka **after** responding. Flink aggregates per code per minute; ClickHouse serves the owner's dashboard.",
          "New links go through a malware/phishing check (Safe Browsing-style lists) before or right after creation; flagged codes are set to `disabled` and purged from the CDN.",
          "Rate-limit creates per user/API key/IP; require sign-in for custom aliases; reserve brand words and offensive aliases.",
          "Generated codes can spell rude words by chance. Skip IDs whose code matches a blocklist; it only creates a gap.",
        ],
      },
      {
        h: "Edge cases worth mentioning",
        items: [
          "Allocator down for hours: servers run on their current + prefetched block; regions on their super-range. Size both for the outage you want to survive.",
          "Clock-free: counter ranges don't depend on time, so NTP jumps can't create duplicates (unlike Snowflake).",
          "Sequential keys and hot partitions: without the shuffle, new codes land next to each other and a range-partitioned store (HBase, Bigtable) sends every write to one node. Shuffled codes spread evenly.",
          "Running out: 7 chars → 8 chars is a non-event because codes are opaque strings; keep the column wide enough.",
          "Same long URL twice: return the existing code only within one user's links, otherwise you merge two people's analytics.",
          "Deleting a link: mark it disabled, purge the CDN/Redis, keep the row so the code is never handed out again.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// 1) Global coordinator: lease a super-range to a region. The new high-water mark is
//    saved in the same atomic statement that returns the range, so a crash can't re-issue it.
//    UPDATE id_ranges SET next_id = next_id + $size WHERE name = 'links' RETURNING next_id - $size AS start
async function leaseSuperRange(region: string, size = 100_000_000) {
  const { start } = await db.one(LEASE_SQL, { size });
  await db.insert("range_owners", { start, end: start + size, region }); // decode code → region
  return { start, end: start + size };
}

// 2) API server: IDs come from an in-memory block; the next block is fetched at 80% used.
class IdBlock {
  private next = 0; private end = 0; private spare?: Range; private fetching = false;
  constructor(private regional: RegionalAllocator, private size = 10_000) {}
  async init() { ({ start: this.next, end: this.end } = await this.regional.lease(this.size)); }
  take(): number {
    if (this.next >= this.end) {
      if (!this.spare) throw new ServiceUnavailable("no IDs left; allocator unreachable");
      ({ start: this.next, end: this.end } = this.spare); this.spare = undefined;
    }
    if (!this.spare && !this.fetching && this.end - this.next < this.size * 0.2) void this.prefetch();
    return this.next++;                    // one event loop here; AtomicLong in Java/Go
  }
  private async prefetch() {
    this.fetching = true;
    try { this.spare = await this.regional.lease(this.size); } finally { this.fetching = false; }
  }
}

// 3) ID → code: keyed permutation of [0, 62^7), then base62. 1-to-1, so no collisions.
const N = 62 ** 7;                                // 3,521,614,606,208
function toCode(id: number): string {
  let x = id;
  do { x = feistel(x, SHUFFLE_KEY_V1); } while (x >= N); // cycle-walk back into range
  return base62(x).padStart(7, "0");
}

// 4) Insert with a safety net: never overwrite an existing code (alias, bug, bad restore).
async function createLink(longUrl: string, ownerId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = toCode(ids.take());
    if (isBlocked(code)) continue;                // skip rude words: just a gap
    try {
      await ddb.put({ TableName: "links", Item: { code, longUrl, ownerId, createdAt: Date.now() },
                      ConditionExpression: "attribute_not_exists(code)" });
      return code;
    } catch (e) {
      if (!isConditionalCheckFailed(e)) throw e;
      metrics.increment("generated_code_conflict"); // should stay 0: alert on it
    }
  }
  throw new Error("could not allocate a code");
}`,
    },
    tradeoffs: [
      ["Counter ranges + shuffle + base62", "Default for a shortener: shortest codes, billions of links, many regions", "Needs an allocator; crashed servers leave gaps"],
      ["Regional super-ranges", "Several active regions; must survive inter-region partitions", "Two-level allocation; range ownership table to maintain"],
      ["Static region bits / prefix", "Fixed, small set of regions; want zero coordination", "Max regions fixed up front; uneven use of the space"],
      ["Snowflake IDs", "Internal IDs that should be time-ordered, no central service", "~11 chars as base62; needs clock guard and leased worker ids"],
      ["Hash + truncate", "Same URL must always map to the same code", "Collisions grow with size; check + retry on every insert"],
      ["Random code + check", "Small systems; unguessable codes with no allocator", "Retries rise as the space fills; extra write condition"],
      ["302 (or 301 with short max-age)", "Need accurate clicks and the ability to disable links", "More redirect traffic reaches your edge"],
    ],
    questions: [
      "Walk through exactly how an API server in Frankfurt gets the ID for the next short link, and what happens if it crashes right after.",
      "Your ID allocator lives in us-east-1 and that region goes down. Can EU and AP still create links? For how long?",
      "How do you guarantee two regions never generate the same code, without any cross-region call per request?",
      "Why not hash the long URL and take the first 7 characters? Estimate the collisions at 6 billion links.",
      "How do you make codes non-guessable without risking collisions?",
      "A user wants the custom alias `sale` while another user in a different region asks for the same one at the same moment. Who wins and how?",
      "The allocator database is restored from a 2-hour-old backup. What breaks, and what do you do?",
      "A link is created in EU and clicked in the US 300 ms later. How do you avoid a 404?",
      "How do you support custom aliases and expiry?",
      "301 or 302? What does each choice cost you?",
    ],
    staff: [
      "Separates uniqueness (the integer ID) from presentation (permutation + base62) and argues why each step is 1-to-1.",
      "Designs two-level allocation (global coordinator → regional allocator → server block) and sizes blocks and super-ranges from write rate × outage to survive.",
      "Keeps put-if-absent as a safety net with an alert, so a bug becomes a retry and a page instead of a silently hijacked link.",
      "Handles the operational edges: backup restore jumps the counter, shuffle keys are versioned, worker ids are leased, alias claims go to a single home region.",
      "Uses range ownership to route reads of freshly created links to the creating region, avoiding replication-lag 404s.",
    ],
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
    title: "Real-time Chat / Messaging (WhatsApp, Slack)",
    level: "Advanced",
    minutes: 35,
    summary: "How a message actually travels: WebSocket gateways and a connection registry, per-conversation sequence numbers, acks + retries + dedupe, offline push and sync from lastSeq, multi-device, group fan-out, gateway crashes and reconnect storms, presence.",
    tags: ["websocket", "real-time", "ordering", "delivery", "fan-out"],
    diagram: `Alice's phone ◄─WS─► Gateway 1 ─┐                      ┌─► Gateway 2 ◄─WS─► Bob's phone
                                 ▼                      │
                          Chat service ── seq++ ──► Messages (partition = conversationId, sort = seq)
                                 │
                                 ├──► Session registry (deviceId → gateway, TTL from heartbeats)
                                 ├──► route to each recipient device's gateway
                                 └──► Push (APNs / FCM) for devices with no live connection`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: 1:1 and group chats (up to ~1,000 members; huge channels are a separate design), sent / delivered / read receipts, offline delivery, history on every device a user logs into, online presence and typing indicators.",
          "Non-functional: a message reaches an online recipient in **< 200 ms** p99, is **never lost** once the sender sees ✓, appears **once** (no duplicates) and **in the same order** for everyone in the conversation.",
          "Scale: 500M daily users, ~**50M concurrent connections** at peak, 40B messages/day ≈ **460K messages/s** average and ~1.5M/s at peak. Each message is ~100 B of text plus metadata ≈ 4 TB/day.",
          "A gateway box holds ~**100K–500K idle WebSockets** (memory per connection is ~10–30 KB with TLS), so 50M connections need a few hundred gateway machines.",
          "The hard parts aren't storage. They are: finding which machine a recipient is connected to, keeping order, not losing or duplicating messages when anything in the path fails, and surviving a gateway with 300K connections dying.",
        ],
      },
      {
        h: "Connections, API & data model",
        items: [
          "Clients keep one **WebSocket** (or MQTT on mobile) to a **gateway**. The gateway only handles connections: TLS, auth, heartbeats, framing. Business logic lives in a separate **chat service**, so gateways can be restarted without losing messages.",
          "Client → server frames: `send {clientMsgId, convId, body}`, `ack {convId, seq}` (delivered), `read {convId, seq}`, `sync {convId: lastSeq, …}`, `typing {convId}`. Server → client: `ack {clientMsgId, seq}`, `msg {convId, seq, from, body}`, `receipt {convId, seq, userId, state}`.",
          "Table `messages`: partition key **convId**, sort key **seq**, plus clientMsgId, senderId, body, createdAt. A wide-column store (Cassandra/ScyllaDB, HBase) fits: every read is \"messages of one conversation after seq X\".",
          "Table `conversation_members (convId → userId, lastReadSeq)` and `user_inbox (userId → convId, lastSeq, unread)` for the chat list. Table `devices (userId → deviceId, pushToken, lastSyncedSeq per conv)`.",
          "**Session registry** in Redis: `deviceId → {gatewayId, connId}` with a TTL of ~2 heartbeats. It's a cache of where a device is right now, never the source of truth for messages.",
        ],
      },
      {
        h: "How a message reaches the other person",
        items: [
          "1. Alice's phone creates a **clientMsgId** (a UUID), shows the message with a clock icon, and sends it over its WebSocket to Gateway 1.",
          "2. Gateway 1 forwards it to the chat service (any instance; usually chosen by hashing convId so one instance orders a conversation).",
          "3. The chat service assigns the next **sequence number** for the conversation, writes the message to the `messages` table, and only then replies `ack {clientMsgId, seq: 42}`. Alice now sees ✓ (sent). Writing before acking is what makes ✓ a promise.",
          "4. It looks up the members of the conversation and, for each of their devices, asks the **session registry** where that device is connected: `Bob-phone → Gateway 2`.",
          "5. It sends the message to Gateway 2 (direct RPC, or via a per-gateway queue/topic), which pushes it down Bob's socket. Devices with no registry entry get a **push notification** instead.",
          "6. Bob's phone stores it, replies `ack {convId, seq: 42}`, and the server forwards a delivered receipt to Alice's devices: ✓✓. When Bob opens the chat, `read {seq: 42}` turns it blue.",
          "Every hop after step 3 is an optimisation. If any of them fails, Bob still gets the message the next time his device syncs, because it's already stored with a sequence number.",
        ],
      },
      {
        h: "Ordering: per-conversation sequence numbers",
        items: [
          "Don't order by timestamps from phones: clocks are off by seconds or minutes, so a reply can appear above the question it answers. Server wall-clock time across many machines has the same problem in a smaller form.",
          "Instead give each conversation its own counter. The chat service does `seq = INCR conv:{id}:seq` (Redis), or a conditional write on a `conversations.last_seq` row, and stores the message under that seq. Every device shows messages sorted by seq, so everyone sees the same order.",
          "Order is only needed **within** a conversation, so the counters are independent and shard by convId with no global bottleneck. A busy group might see 100 messages/s; a single counter handles far more.",
          "If the counter lives in Redis, persist it with the message (the message row is the source of truth) and on Redis failover restart from `max(seq)` in the table + a safety margin. Gaps are fine; reusing a seq is not.",
          "Clients use seq to spot gaps: if a device has 40 and receives 42, it knows 41 is missing and fetches it. That turns every missed push into a self-healing fetch.",
        ],
      },
      {
        h: "Delivery guarantees: acks, retries, dedupe",
        items: [
          "Networks drop things, so the client **retries** any message not acked within a few seconds. Retries make delivery **at-least-once**: if the ack (not the message) was lost, the server receives the same message twice.",
          "The fix is **idempotency**: the server keeps `clientMsgId → seq` (a unique index, or a Redis key with a TTL of a day). A repeat send returns the original seq instead of storing a second copy. At-least-once + dedupe = each message stored exactly once.",
          "Downstream is the same: the server may push message 42 to Bob twice (e.g. once live, once in a sync). Bob's device dedupes by `(convId, seq)` before showing it.",
          "The sender keeps unacked messages in a local **outbox** (SQLite on the phone) so they survive the app being killed and are resent on the next connection, in order.",
          "Delivered and read receipts are just more messages in the other direction. For groups, store per-member `lastReadSeq` and show \"read by 3 of 5\"; don't create a receipt row per message per member.",
        ],
      },
      {
        h: "Offline, push notifications & multi-device sync",
        items: [
          "If a device has no registry entry, the chat service sends a **push notification** (APNs/FCM) with a preview or just a \"you have new messages\" ping. Push is best-effort: it can be delayed, collapsed or dropped, so it must never be the only copy.",
          "When a device connects, it sends `sync {convId: lastSeq}` for its conversations (or one global `lastSyncToken`), and the server returns everything after those seqs, page by page. This is the real delivery mechanism; live pushes just make it instant.",
          "To avoid scanning every conversation on reconnect, keep a per-user **inbox/changes log**: each new message appends `(userSeq++, convId, seq)` for every member. A device then syncs with a single cursor: \"give me changes after userSeq 9,812\".",
          "**Multi-device**: the registry holds one entry per device, so a message is routed to Bob's phone and laptop separately, and to Alice's *other* devices too (that's how your sent message shows up on your laptop). Each device acks and syncs on its own.",
          "With end-to-end encryption, the sender encrypts once per recipient device (or uses a group sender key), so adding a device means distributing keys, and the server stores only ciphertext.",
        ],
      },
      {
        h: "Group chats: fan-out",
        items: [
          "A group message is stored **once** (partition = group convId). Fan-out happens on delivery: look up members → their devices → registry → gateways. 1 message in a 200-member group with 1.5 devices each = ~300 deliveries.",
          "Batch by gateway: group the target connections by gatewayId and send one RPC per gateway with a list of connections, instead of one per device. With 300 gateways that caps a fan-out at ~300 calls.",
          "Write amplification is on the per-user inbox log (one append per member) and unread counters. For big groups, skip per-member inbox writes and let devices pull the group's own log on open (fan-out on read), like a Slack channel.",
          "Above a few thousand members (broadcast channels), stop per-device pushes entirely: devices subscribe to a channel topic on their gateway and the gateway fans out locally, or clients poll.",
          "Membership changes are messages too (`member_added` at seq 77), so a device can tell which messages a new member is allowed to see and which keys to use.",
        ],
      },
      {
        h: "Gateways at scale: crashes, stale entries, reconnect storms",
        items: [
          "**Routing**: the registry is the only shared state. Gateways write `device → gateway` on connect, refresh the TTL on every heartbeat (~30 s), and delete it on clean disconnect.",
          "**Gateway crash**: its devices lose their sockets, but registry entries live until the TTL expires. Messages routed there in the meantime go nowhere. That's acceptable because nothing was acked by the recipient: the devices reconnect elsewhere, sync from lastSeq, and the gap closes. Shorter TTLs (or a gateway-liveness check before routing) make the push fallback kick in sooner.",
          "**Reconnect storm**: a gateway with 300K connections dies and all 300K reconnect within a second, overloading the other gateways with TLS handshakes and every device's sync request at once. Fix with **jittered exponential backoff** on clients, connection admission limits on gateways, and a sync endpoint that's cheap when nothing changed.",
          "**Deploys**: drain gateways gradually (stop accepting, then ask clients to reconnect over a few minutes) rather than killing them, or a rolling deploy becomes a rolling reconnect storm.",
          "Put a regional load balancer (L4, long-lived TCP) in front; it's fine for it to be connection-unaware, since routing to a specific socket goes through the registry, not the LB.",
        ],
      },
      {
        h: "Presence & typing indicators",
        items: [
          "Presence is **soft state**: `presence:{userId} = online` with a TTL refreshed by heartbeats. If a phone dies, the key simply expires; no one has to say \"offline\".",
          "Don't broadcast every change to every contact: a user with 500 contacts going online would cause 500 pushes, and flapping mobile networks make it worse. Push presence only to users who currently have that chat open, and let the chat list fetch it lazily.",
          "Debounce: show \"online\" after a stable connection and \"last seen\" after a grace period (~30–60 s), so tunnels and elevator rides don't flicker.",
          "Typing indicators are fire-and-forget: sent only to devices currently viewing that conversation, never stored, never retried, and expire on the client after a few seconds.",
        ],
      },
      {
        h: "Storage, retention & edge cases",
        items: [
          "Partition `messages` by convId and **bucket by time** for very active conversations (`(convId, month)`), so one partition doesn't grow forever. Read recent buckets first.",
          "Hot partitions: a celebrity group or a bot chat with huge traffic. Keep counters and recent messages in memory on the owning chat-service instance, and rate-limit senders.",
          "Edits and deletes are new events (`edit {seq: 42}`, `delete {seq: 42}`) at a new seq, so devices that already have 42 learn about the change through normal sync.",
          "Media: upload to object storage first (resumable, by URL), then send a small message containing the media id and thumbnail. Never push large blobs through the WebSocket path.",
          "Messages sent while offline: the outbox keeps them with clientMsgIds; on reconnect they're sent in order and dedupe makes replays safe. The server, not the phone, decides their final position (seq).",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Chat service: store first, ack, then fan out. Dedupe makes client retries safe.
async function onSend(dev: Device, m: { clientMsgId: string; convId: string; body: string }) {
  // 1) Idempotency: a retried send returns the original seq instead of storing a copy.
  const prior = await redis.get(\`cmid:\${m.clientMsgId}\`);
  if (prior) return dev.send({ type: "ack", clientMsgId: m.clientMsgId, seq: Number(prior) });

  // 2) Order: one counter per conversation. Same order on every device.
  const seq = await redis.incr(\`conv:\${m.convId}:seq\`);
  await db.insert("messages", { convId: m.convId, seq, clientMsgId: m.clientMsgId, from: dev.userId, body: m.body },
    { ifNotExists: true });                                  // (convId, seq) is the primary key
  await redis.set(\`cmid:\${m.clientMsgId}\`, seq, { EX: 86_400 });

  // 3) Only now is the message safe: tell the sender (✓).
  dev.send({ type: "ack", clientMsgId: m.clientMsgId, seq });

  // 4) Best-effort fan-out, batched per gateway. Failures here are healed by sync.
  const devices = await membersDevices(m.convId);           // includes sender's other devices
  const byGateway = new Map<string, string[]>();
  for (const d of devices) {
    if (d.id === dev.id) continue;
    const where = await redis.get(\`sess:\${d.id}\`);          // "gw-17:conn-88123" or null
    if (!where) { pushQueue.add({ device: d.id, convId: m.convId, seq }); continue; }
    const [gw, conn] = where.split(":");
    byGateway.set(gw, [...(byGateway.get(gw) ?? []), conn]);
  }
  for (const [gw, conns] of byGateway) gateways.deliver(gw, conns, { convId: m.convId, seq, from: dev.userId, body: m.body });
}

// Device side: show in seq order, dedupe, and fill gaps by asking for them.
function onMessage(local: LocalStore, msg: Msg) {
  const last = local.lastSeq(msg.convId);
  if (msg.seq <= last) return;                                // duplicate (already have it)
  if (msg.seq > last + 1) socket.send({ type: "sync", convId: msg.convId, after: last }); // gap: fetch
  local.insert(msg);
  socket.send({ type: "ack", convId: msg.convId, seq: msg.seq }); // → sender sees ✓✓
}`,
    },
    tradeoffs: [
      ["Per-conversation server sequence", "Default: everyone must see the same order", "A counter per conversation; hot groups need care"],
      ["Client or server timestamps", "Never for ordering; fine for display", "Clock skew reorders messages"],
      ["At-least-once + dedupe by clientMsgId", "Any chat where retries happen (all of them)", "Dedupe key storage (TTL ~1 day)"],
      ["Push live + sync from lastSeq", "Mobile clients that drop connections constantly", "Two paths to keep consistent; sync must be cheap"],
      ["Fan-out on write (per-member inbox)", "1:1 and small groups: instant unread counts", "Writes grow with group size"],
      ["Fan-out on read (group log)", "Large groups and channels", "Clients pull on open; unread counts are computed"],
      ["Registry TTL short vs long", "Short: faster push fallback after a crash", "More heartbeat writes to Redis"],
    ],
    questions: [
      "Trace a message from Alice's phone to Bob's phone. Which step makes it safe, and which steps can fail without losing it?",
      "How do you guarantee every member of a group sees messages in the same order?",
      "The sender never received the ack and retries. How do you avoid a duplicate message?",
      "Bob was offline for 3 days with 40 conversations. What happens when he opens the app?",
      "A gateway holding 300K connections crashes. Walk through what happens in the next 60 seconds and how you avoid overloading the rest.",
      "How does a message sent from my phone appear on my own laptop?",
      "How do you deliver to a 1,000-member group efficiently? What changes at 100,000?",
      "How would you implement read receipts in a group without writing a row per member per message?",
      "How do you show presence for a user with 5,000 contacts without a storm of updates?",
      "How does end-to-end encryption change your design?",
    ],
    staff: [
      "Separates the durable path (store with seq, then ack) from the best-effort path (live push, receipts) and shows that sync from lastSeq heals every failure on the best-effort side.",
      "Uses per-conversation sequence numbers for order and gap detection, and clientMsgId dedupe so retries are safe end to end.",
      "Sizes the gateway fleet from connection memory, plans for gateway death (registry TTL, jittered reconnects, cheap no-op sync) and for deploys (draining).",
      "Switches fan-out strategy by group size and batches deliveries per gateway.",
      "Treats presence and typing as soft, lossy state with TTLs and targeted delivery rather than broadcasting.",
    ],
  },
  {
    slug: "ride-hailing",
    title: "Ride Hailing (Uber, Lyft): location, matching, dispatch",
    level: "Advanced",
    minutes: 35,
    summary: "How driver locations flow into an in-memory geo index, how a nearby search walks H3/geohash cells, how dispatch offers a ride and makes sure no driver is assigned twice, plus offer timeouts, ghost drivers, index failures, batch matching, surge and live trip tracking.",
    tags: ["geospatial", "matching", "real-time", "locking", "state-machine"],
    diagram: `Driver app ─ GPS every 4 s ─► Location service ─► Geo index (in memory, cells → drivers, sharded by city)
                                        └─► Kafka (locations) ─► Surge (supply / demand per cell) · Trip tracking
Rider app ─► Dispatch ─► nearby search (cell + rings) ─► rank by ETA ─► offer to driver
                │                                                     │ CAS driver: available → offered (TTL 10 s)
                └─► Trip service (state machine, durable) ◄── accept ──┘`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: riders see nearby cars and an ETA, request a ride, get matched to a driver, watch the car approach, take the trip and pay. Drivers go online/offline, receive offers, accept or decline.",
          "Non-functional: match in **a few seconds**, never assign one driver to two riders (or one rider to two drivers), keep working when a server or a whole zone fails, and keep positions fresh enough that \"3 min away\" is true.",
          "Scale: 5M drivers online at peak worldwide, each sending GPS every **4 s** → **~1.25M location updates/s**. Ride requests are tiny by comparison: ~20M trips/day ≈ 250/s average, a few thousand/s at peak.",
          "So the system is shaped by the write firehose of locations (keep it in memory, never in the main database) and by correctness of a small number of very contended operations (who gets which driver).",
        ],
      },
      {
        h: "API & data model",
        items: [
          "Driver: `POST /drivers/me/location {lat, lng, heading, speed, ts}` (or over a persistent socket), `POST /drivers/me/status {online|offline}`, `POST /offers/{id}/accept|decline`.",
          "Rider: `GET /nearby?lat&lng` (cars on the map), `POST /rides {pickup, dropoff, product}` → `{rideId}`, then a socket or polling for state and driver position.",
          "**Driver state** (strongly consistent, small): `driverId → {status: offline|available|offered|en_route|on_trip, offerId, version}`. This is where locks live.",
          "**Location** (in memory, lossy): `driverId → {lat, lng, cellId, ts}` plus `cellId → set of driverIds`. If it's lost, the next pings rebuild it within 4 s.",
          "**Trip** (durable): `rideId, riderId, driverId, state, pickup, dropoff, fare, timestamps`, with every transition written as an event.",
        ],
      },
      {
        h: "Location ingestion: from GPS ping to index",
        items: [
          "The driver app sends a ping every ~4 s (more often when moving fast or on a trip, less when parked). Pings go over a long-lived connection to a stateless **location service** in the driver's region.",
          "The location service drops pings that are older than the last one it saw (out of order), snaps the point to the road network if needed, computes the **cell id**, and updates the in-memory index: remove the driver from the old cell's set if the cell changed, add to the new one, store the latest position.",
          "It also appends the ping to **Kafka** for everyone else: surge, trip tracking for the rider, ETA models, fraud checks and history. These consumers never slow the write path.",
          "Each entry carries a timestamp. Drivers that stop pinging (app killed, phone died) are evicted after a **TTL** (e.g. 30 s), so they don't show up as available \"ghost\" cars.",
          "Throughput: 1.25M updates/s is too much for any disk-based database but easy for memory. Sharded by city, the biggest city (~100K drivers) sees ~25K updates/s, which a few in-memory nodes handle with room to spare.",
        ],
      },
      {
        h: "Geo index: how a nearby search works",
        items: [
          "Split the map into **cells**. Geohash uses rectangles named by a string prefix (`9q8yy`); Uber's **H3** uses hexagons, which have equal distance to all six neighbours and make \"rings\" around a point clean. A quadtree splits busy areas more finely.",
          "Pick a cell size so a cell holds tens of drivers in a dense city (H3 resolution 8–9 ≈ 0.5–0.7 km across). The index is just `cellId → set of driverIds` plus each driver's latest position.",
          "Nearby search: compute the rider's cell, read it and its first **ring** of neighbours (7 hexagons), filter to available drivers, and rank. If there are too few candidates, expand to ring 2, then 3, up to a maximum radius.",
          "Why the ring: a driver 50 m away can be in the next cell. Searching only the rider's own cell misses close drivers at cell borders.",
          "Rank by **ETA on the road network**, not straight-line distance: a driver 300 m away on the other side of a river or a highway can be 10 minutes out. Pre-filter by distance, then call the routing engine for the top ~10.",
          "Shard by geography (city or region). A city's drivers and riders are served by the same shard, so a search never fans out across the world. Very large cities can split into sub-shards with overlap at the borders.",
        ],
      },
      {
        h: "Dispatch: from request to accepted ride",
        items: [
          "1. Rider requests → dispatch service creates a ride in state `requested` (idempotent by a client request id, so a double-tap doesn't create two rides).",
          "2. Nearby search returns available drivers ranked by ETA.",
          "3. Dispatch tries to **reserve** the best driver: an atomic state change `available → offered(rideId)` with an expiry. If it fails (someone else got them first), try the next candidate.",
          "4. The offer is pushed to the driver's app, which shows it for ~10–15 s.",
          "5. Accept → the driver's state becomes `en_route`, the ride becomes `accepted`, and the rider sees the car. Decline or no answer before the expiry → the driver goes back to `available` and dispatch moves to the next candidate.",
          "6. If no one accepts within a time budget (say 60 s), tell the rider no cars are available and release everything.",
          "Offering to one driver at a time is simple and fair to drivers. Some systems offer to 2–3 at once and take the first accept, at the cost of annoying the drivers who lose the race.",
        ],
      },
      {
        h: "Never assigning a driver twice",
        items: [
          "The race: two riders on the same street request within the same second; two dispatch instances both read the index, both see driver D as the best available, and both send D an offer. D accepts one, the other rider waits for a car that never comes, or worse, both rides are attached to D.",
          "The index can't prevent this: it's a fast, slightly stale read model. The guarantee has to come from the **driver state record**, using an atomic compare-and-set: `UPDATE drivers SET status='offered', ride_id=?, version=version+1 WHERE id=? AND status='available' AND version=?` (or Redis `SET driver:{id}:lock rideId NX PX 15000`).",
          "Exactly one of the two dispatchers wins. The loser sees 0 rows updated and moves to its next candidate in milliseconds. The rider never notices.",
          "The reservation has an **expiry**: if the dispatcher crashes after reserving, or the driver never answers, the lock times out and the driver returns to the pool. Without it, a driver can be stuck in `offered` forever and silently disappear from supply.",
          "The same pattern stops one rider being matched twice (the ride record is CAS'd from `requested` to `accepted` once) and a driver accepting two offers (the accept is a CAS on the driver's current offerId).",
          "Shard driver state by city so the CAS is a single-partition operation; no distributed transaction is needed.",
        ],
      },
      {
        h: "Greedy vs batch matching",
        items: [
          "**Greedy**: handle each request the moment it arrives and give it the closest available driver. Simple and fast, but locally optimal choices add up: the first rider grabs a driver who was the only good option for the second rider.",
          "**Batch**: collect requests for a short window (1–2 s), then solve an assignment problem (minimise total pickup ETA across all riders and drivers in the area, e.g. with the Hungarian algorithm or a min-cost flow). Lower average waits and better driver utilisation in busy areas.",
          "Batch costs latency equal to the window and needs the whole area's requests in one place, which fits the city-sharded design.",
          "Systems also look ahead: a driver who will drop off a passenger 1 minute from the rider may be a better match than an idle one 6 minutes away.",
        ],
      },
      {
        h: "Surge pricing & ETAs",
        items: [
          "A stream job (Flink) reads ride requests and driver locations from Kafka and computes, per cell per minute, **demand** (requests, app opens) and **supply** (available drivers).",
          "The surge multiplier grows with demand / supply, smoothed over neighbouring cells and over time so prices don't flicker every few seconds, and capped. It's written to a cache that pricing reads when a rider asks for a quote.",
          "Surge is also a supply signal: drivers see a heat map and move toward busy areas, which is what actually shortens waits.",
          "The price quote is locked for a few minutes (signed quote id) so the rider pays what they saw even if surge changes before they tap Request.",
        ],
      },
      {
        h: "Live tracking during the trip",
        items: [
          "Once a ride is accepted, the driver's pings are also published on a per-ride channel. The rider's app subscribes (WebSocket or server-sent events) and animates the car between pings.",
          "Pings are smoothed (snap to road, interpolate) on the client, so a 4 s interval still looks continuous.",
          "Trip events (`arrived`, `started`, `completed`) are written to the trip service first, then pushed. If the push is lost, the rider app re-reads the ride state when it reconnects.",
          "The trip's route and timestamps feed fare calculation, receipts and disputes, so they're stored durably (sampled pings to object storage), unlike the in-memory index.",
        ],
      },
      {
        h: "Failures & edge cases",
        items: [
          "**Index node dies**: its cells are empty until drivers ping again. With a 4 s interval the shard is rebuilt in seconds; requests in that area briefly see fewer cars. A replica (or two nodes per shard) hides even that.",
          "**Ghost drivers**: a driver whose app died still looks available until their entry expires. Keep the TTL short, and treat an unanswered offer as a signal to mark them offline.",
          "**Driver loses signal mid-trip**: the trip state doesn't depend on pings, so the trip continues; the app buffers pings and uploads them later for the fare.",
          "**Cell borders, airports, stadiums**: airports often use a FIFO queue of drivers in a geofence instead of nearest-driver; stadium exits use pickup zones and batch matching.",
          "**Region failover**: driver state and active trips must survive. Replicate them to a standby region; the in-memory location index doesn't need to be, since drivers rebuild it by pinging the new region.",
          "**GPS noise**: reject impossible jumps (speed > 200 km/h), and use heading to avoid matching a driver who's going the wrong way on a highway.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Dispatch: search rings around the rider, rank by ETA, then reserve with compare-and-set.
async function dispatch(ride: Ride): Promise<Offer | null> {
  const origin = h3.latLngToCell(ride.pickup.lat, ride.pickup.lng, 9);
  let candidates: DriverLoc[] = [];
  for (let k = 1; k <= 4 && candidates.length < 10; k++) {        // ring 1 = 7 cells, ring 2 = 19, ...
    const cells = h3.gridDisk(origin, k);
    candidates = (await geoIndex.driversIn(cells))                  // in-memory, may be a few seconds stale
      .filter((d) => d.status === "available" && Date.now() - d.ts < 30_000);
  }
  const ranked = await routing.etaMany(candidates.slice(0, 20), ride.pickup); // road ETA, not distance

  for (const d of ranked) {
    if (ride.triedDrivers.has(d.id)) continue;
    // The index might be wrong; the driver record decides. Only one dispatcher can win this.
    const won = await db.exec(
      \`UPDATE drivers SET status = 'offered', ride_id = $1, offer_expires = now() + interval '15 seconds'
        WHERE id = $2 AND status = 'available'\`, [ride.id, d.id]);
    if (won.rowCount === 0) continue;                               // lost the race: next candidate
    ride.triedDrivers.add(d.id);
    await push.toDriver(d.id, { type: "offer", rideId: ride.id, pickup: ride.pickup, expiresIn: 15 });
    return { rideId: ride.id, driverId: d.id };
  }
  return null;                                                      // widen the search or tell the rider
}

// A sweeper (or Redis key expiry) frees drivers whose offer was never answered.
// UPDATE drivers SET status = 'available', ride_id = NULL WHERE status = 'offered' AND offer_expires < now();`,
    },
    tradeoffs: [
      ["H3 hexagons", "Uniform neighbour distances, clean rings, analytics per cell", "Library dependency; cells don't nest perfectly"],
      ["Geohash rectangles", "Simple string prefixes; easy in Redis GEO or any KV store", "Neighbours at different distances; edge effects at prefix boundaries"],
      ["Quadtree", "Very uneven density (dense downtown, empty suburbs)", "Rebalancing as drivers move; harder to shard"],
      ["Compare-and-set on driver state", "Default: exactly one dispatcher can reserve a driver", "One extra write per offer"],
      ["Greedy matching", "Low traffic; simplest, lowest latency", "Worse total wait times when busy"],
      ["Batch matching (1–2 s window)", "Dense areas at peak", "Adds the window to latency; needs per-area coordination"],
      ["Short location TTL", "Avoid ghost drivers", "Drivers with brief signal loss drop out of the pool"],
    ],
    questions: [
      "Walk through what happens between a driver's GPS ping and that driver showing up in a rider's nearby search.",
      "How does the nearby search work at a cell border? Why search neighbouring cells?",
      "Two riders request at the same moment and both best candidates are the same driver. How do you make sure only one gets them?",
      "A dispatcher reserves a driver and then crashes. What happens to that driver?",
      "The in-memory geo index for San Francisco loses a node. What do riders see, and how does it recover?",
      "How do you avoid matching riders to drivers whose app has died?",
      "Greedy vs batch matching: when is each better? Give an example where greedy is worse.",
      "How would you compute surge pricing, and how do you stop it flickering?",
      "How does the rider see the car move during pickup?",
      "How do you store 1.25M location updates per second, and which of them do you keep?",
    ],
    staff: [
      "Separates the lossy, in-memory location index (rebuildable from pings within seconds) from the strongly consistent driver and trip state where locks and transitions live.",
      "Prevents double assignment with a compare-and-set on the driver record plus an expiring reservation, and explains why the index alone can't.",
      "Sizes ingestion (1.25M writes/s), shards by geography, and explains ring expansion and ETA ranking.",
      "Discusses batch matching and look-ahead (drivers about to finish) as utilisation wins at peak.",
      "Covers failure modes: ghost drivers, index node loss, dispatcher crashes, region failover with trip state replicated but locations not.",
    ],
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
    title: "Payment System & Ledger (Stripe-style)",
    level: "Staff+",
    minutes: 40,
    summary: "How money moves without being lost or taken twice: idempotency keys from client to PSP, a guarded payment state machine, what to do when the PSP times out, webhooks that arrive late, twice or out of order, a double-entry ledger written atomically, crash recovery and nightly reconciliation.",
    tags: ["payments", "ledger", "idempotency", "state-machine", "reconciliation"],
    diagram: `Checkout ─(Idempotency-Key)─► Payment service ─► idempotency table (key → request hash, result)
                                    │  payments: created → processing → captured | failed | unknown → refunded
                                    ├─► PSP (Stripe / Adyen), SAME key on every retry ─► card network ─► issuing bank
                                    │◄── webhooks (signed, may repeat or arrive out of order)
                                    ├─► Ledger: balanced debit/credit entries in ONE transaction (append-only)
                                    └─► Outbox ─► Kafka (payment events)
Recovery job: re-query stuck payments · Nightly reconciliation: ledger vs PSP vs bank settlement files`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: charge a customer (card, wallet, bank transfer), refund fully or partly, pay merchants out, show balances and history, handle disputes.",
          "Non-functional: **never charge twice, never lose a payment**, every cent traceable, auditable history (nothing edited in place), and correct even when every network call can time out.",
          "Scale is modest compared with feeds or chat: 1B payments/year ≈ **30/s** average, a few thousand per second at peak (Black Friday). Correctness, not throughput, drives the design.",
          "Latency budget: the customer waits on authorisation (~1–3 s, mostly the card network). Everything else (capture, ledger, payouts, emails) can happen asynchronously.",
        ],
      },
      {
        h: "How money actually moves",
        items: [
          "Parties: **customer** → their **issuing bank** → **card network** (Visa/Mastercard) → **acquirer** → **PSP** (Stripe, Adyen, Braintree) → **merchant**. You talk to the PSP; the PSP talks to everyone else.",
          "**Authorise**: the issuer checks funds and puts a hold on the customer's card. No money has moved yet. Auths expire (usually after ~7 days).",
          "**Capture**: you tell the PSP to collect the authorised amount (immediately for digital goods, at shipping for physical ones). Partial captures are possible.",
          "**Settle**: a day or two later, the money actually arrives in the PSP's account, minus fees, and the PSP sends a **settlement report** listing every transaction.",
          "**Payout**: you pay merchants (marketplace) or yourself from the settled balance. Refunds and chargebacks move money back the other way, sometimes weeks later.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /payments {amount, currency, paymentMethod, orderId}` with header `Idempotency-Key: <uuid from the client>` → `{paymentId, status}`. `POST /payments/{id}/capture`, `POST /payments/{id}/refunds`.",
          "Money is an **integer in minor units** (`amount: 1999, currency: \"USD\"`), never a float.",
          "`idempotency_keys (key PRIMARY KEY, request_hash, status: in_progress|done, response, created_at)`.",
          "`payments (id, order_id, amount, currency, status, psp_key, psp_charge_id, version)` and `payment_attempts (payment_id, attempt, psp_key, outcome, raw_response)` for every call made to the PSP.",
          "`ledger_entries (txn_id, account, direction: debit|credit, amount, currency, payment_id, created_at)`, append-only. Account balances are sums of entries (cached in a balance table updated in the same transaction).",
        ],
      },
      {
        h: "Idempotency, end to end",
        items: [
          "The customer double-clicks Pay, or the app retries after a timeout. Without protection, each request creates a new payment and the customer is charged twice.",
          "The client generates an **Idempotency-Key** per purchase attempt and sends it with every retry. The server does `INSERT INTO idempotency_keys (key, request_hash, status) VALUES (?, ?, 'in_progress')`. If the insert fails because the key exists: same request hash and `done` → return the stored response; `in_progress` → return 409 \"still processing\"; different hash → 422, it's a client bug.",
          "When the payment finishes, store the response with the key in the same transaction as the payment's final state. Keys are kept for at least the client's retry window (Stripe keeps them 24 h).",
          "Pass a key **downstream** too: the PSP call uses a key derived from the payment (e.g. `paymentId:attempt-1`). If you retry the PSP call, reuse the same key, and the PSP returns the original charge instead of creating a second one.",
          "Every consumer of payment events (ledger, emails, fulfilment) is idempotent as well, keyed by event id or by `(paymentId, transition)`.",
        ],
      },
      {
        h: "The payment state machine",
        items: [
          "States: `created → processing → authorized → captured → (partially_)refunded`, plus `failed`, `canceled` and `unknown`. Only listed transitions are allowed; anything else is rejected and logged.",
          "Each transition is a **compare-and-set**: `UPDATE payments SET status='captured', version=version+1 WHERE id=? AND status='processing'`. If two actors (the synchronous response handler and a webhook) both try to apply the same result, exactly one succeeds, and only that one writes ledger entries.",
          "**Write intent before calling out**: set `processing` and record the attempt (with its PSP key) *before* calling the PSP. If the process dies mid-call, a recovery job finds payments stuck in `processing` and asks the PSP what happened using that key.",
          "Transitions and their side effects (ledger entries, an outbox event) commit in **one database transaction**. The outbox is then published to Kafka by a relay, so \"state changed\" and \"event published\" can never disagree.",
        ],
      },
      {
        h: "When the PSP times out",
        items: [
          "The hardest case: you sent a charge and got no answer. The charge may have failed, may have succeeded, or may still be running. You **don't know**.",
          "Wrong: retry with a **new** key (may charge twice). Also wrong: mark it `failed` (the customer may have been charged and gets no goods; they'll retry and be charged again).",
          "Right: mark the payment `unknown`, then resolve it: (1) retry with the **same** key, which returns the original result if the charge happened; (2) or query the PSP's status endpoint by key; (3) or wait for the webhook. The UI says \"processing\" meanwhile.",
          "Use timeouts and retries with exponential backoff on the PSP client, and a circuit breaker so a degraded PSP doesn't tie up all your threads.",
          "If you route between several PSPs for redundancy, never retry an `unknown` payment on a different PSP until the first one has given a definite answer, or you can charge on both.",
        ],
      },
      {
        h: "Double-entry ledger",
        items: [
          "Every movement of money is a **transaction of balanced entries**: total debits = total credits. Example, $100.00 card payment with a $2.90 fee in a marketplace: debit `psp_receivable` 10000; credit `merchant_payable:m42` 9710; credit `revenue:fees` 290.",
          "Refund of $100: the reverse entries (debit `merchant_payable:m42` 9710, debit `revenue:fees` 290, credit `psp_receivable` 10000), or whatever your fee policy says. Nothing is ever updated or deleted; mistakes are fixed with **correcting entries**.",
          "All entries of one transaction are written in **one database transaction**. If they're written one by one and the process dies in between, the books are out of balance and nobody can say where the money is.",
          "Invariant checks run continuously: the sum of all entries is zero per currency, and each account's cached balance equals the sum of its entries. A non-zero trial balance pages someone immediately.",
          "Balances are derived from entries, so you can always answer \"why is this merchant's balance $X?\" by listing entries, which auditors and support teams need.",
        ],
      },
      {
        h: "Webhooks and asynchronous events",
        items: [
          "PSPs report many outcomes asynchronously: captures, 3-D Secure results, refunds, disputes, payouts. They call your **webhook** endpoint, and retry it (for days) until you return 2xx.",
          "So webhooks arrive **more than once**, **late**, and **out of order** (a refund event can arrive before the capture event). Verify the signature, store the event id, and ignore ids you've already processed.",
          "Apply each event through the **state machine**: \"captured\" for a payment that's already captured is a no-op; \"refunded\" for a payment that isn't captured yet is rejected with a retryable status (409/503), so the PSP redelivers it after the capture event arrives.",
          "Do the minimum in the handler: verify, persist the raw event, ack quickly, then process from a queue. Slow handlers cause timeouts and even more retries.",
        ],
      },
      {
        h: "Reconciliation",
        items: [
          "No matter how careful the code is, bugs, manual fixes and PSP-side changes happen. Every day, compare three sources: **your ledger**, the **PSP's settlement report**, and the **bank statement** where money lands.",
          "Match by PSP charge id (and amount, currency, date). Mismatch categories: charged at the PSP but missing in the ledger; in the ledger but not at the PSP; amount or currency differences; duplicate charges for one order; fees that differ from your fee model.",
          "Each mismatch becomes a case: auto-fix the known patterns (e.g. post the missing capture after confirming with the PSP), queue the rest for a finance operations team.",
          "Reconciliation is also how you catch payments stuck in `unknown` that never resolved and payouts that bounced.",
        ],
      },
      {
        h: "Scale, consistency & edge cases",
        items: [
          "Use a strongly consistent relational database for payments and ledger (Postgres, MySQL, Spanner). Shard by merchant or account if needed; keep each payment's transition and its ledger entries on one shard.",
          "**Hot accounts**: a platform-wide account (like `psp_receivable`) gets an entry for every payment. Split it into N sub-accounts chosen at random and sum them for reporting, or post to it in batches.",
          "**Currencies**: store amount + currency on every entry, never mix currencies in one sum, and record FX conversions as their own balanced transactions.",
          "**Partial refunds and captures**: track remaining capturable / refundable amounts on the payment and check them inside the transition's transaction.",
          "**Chargebacks** arrive weeks later via webhook: new states (`disputed`, `lost`, `won`) and their own ledger entries.",
          "**Exactly-once** isn't a property of the network; it's at-least-once delivery + idempotent processing everywhere + reconciliation to catch what slipped through.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// POST /payments — idempotent from client to PSP, guarded state transitions, atomic ledger.
async function createPayment(req: Req) {
  const key = req.header("Idempotency-Key");
  const hash = sha256(JSON.stringify(req.body));
  const prior = await db.insertOrGet("idempotency_keys", { key, request_hash: hash, status: "in_progress" });
  if (prior) {
    if (prior.request_hash !== hash) return res(422, "key reused with a different request");
    return prior.status === "done" ? res(200, prior.response) : res(409, "still processing");
  }

  const p = await db.insert("payments", { ...req.body, status: "processing", psp_key: \`\${key}:1\` }); // intent first
  let r: PspResult;
  try {
    r = await psp.charge({ amount: p.amount, currency: p.currency, idempotencyKey: p.psp_key }, { timeoutMs: 8000 });
  } catch (e) {
    if (isTimeout(e)) {                                 // we don't know: never mark failed, never use a new key
      await transition(p.id, "processing", "unknown");
      recoveryQueue.add({ paymentId: p.id }, { delay: 5_000 }); // re-ask the PSP with the SAME key
      return finish(key, 202, { paymentId: p.id, status: "processing" });
    }
    throw e;
  }
  if (r.status === "succeeded") await capture(p, r.chargeId);
  else await transition(p.id, "processing", "failed");
  return finish(key, 200, { paymentId: p.id, status: r.status });
}

// Used by the sync path, the webhook handler and the recovery job. Only one of them can win.
async function capture(p: Payment, chargeId: string) {
  await db.tx(async (tx) => {
    const won = await tx.exec(
      "UPDATE payments SET status='captured', psp_charge_id=$2, version=version+1 WHERE id=$1 AND status IN ('processing','unknown')",
      [p.id, chargeId]);
    if (won.rowCount === 0) return;                    // already applied by someone else: no second posting
    const fee = Math.round(p.amount * 0.029);
    await tx.insertMany("ledger_entries", [            // balanced, all-or-nothing
      { txn: p.id, account: "psp_receivable", direction: "debit", amount: p.amount },
      { txn: p.id, account: \`merchant_payable:\${p.merchant}\`, direction: "credit", amount: p.amount - fee },
      { txn: p.id, account: "revenue:fees", direction: "credit", amount: fee },
    ]);
    await tx.insert("outbox", { type: "payment.captured", paymentId: p.id });
  });
}`,
    },
    tradeoffs: [
      ["Client idempotency key + stored response", "Every payment API (double-clicks and retries are normal)", "Key table storage; must handle in-progress and mismatched retries"],
      ["Same PSP key on retry", "Any retry of a call that may have succeeded", "Must persist the key before calling out"],
      ["Mark unknown + resolve", "PSP timeouts", "Customer sees \"processing\" for a while; needs a recovery job"],
      ["Guarded state machine (CAS transitions)", "Sync responses and webhooks racing", "Every transition is a conditional write"],
      ["Double-entry ledger", "Anything that holds or moves money for others", "More rows; needs balance caching and invariant checks"],
      ["Authorise then capture later", "Physical goods, marketplaces, hotels", "Auth expiry; capture can fail"],
      ["Daily reconciliation", "Always", "Ops team and tooling for mismatches"],
      ["Multiple PSPs", "Redundancy, cost, local payment methods", "Routing logic; never retry an unknown on a different PSP"],
    ],
    questions: [
      "The customer double-clicks Pay. Walk through how you make sure they're charged once.",
      "Your call to the PSP times out after 8 seconds. What state is the payment in, and what do you do next?",
      "Why is retrying with a new idempotency key dangerous? Why is marking the payment failed dangerous?",
      "Design the ledger entries for a $100 payment with a 2.9% fee, and for its refund.",
      "A webhook says 'refunded' before you've recorded the capture. How do you handle it?",
      "The service crashes right after the PSP returns success, before your database commit. How does the system recover?",
      "How do you keep ledger writes and the 'payment captured' event published to Kafka consistent?",
      "What does reconciliation compare, and what kinds of mismatches do you expect?",
      "One account receives an entry for every payment and becomes a hot row. What do you do?",
      "How would you add a second PSP for redundancy without risking double charges?",
    ],
    staff: [
      "Treats exactly-once as at-least-once + idempotency at every hop (client → service → PSP → consumers) + reconciliation, and can say where each key comes from.",
      "Handles the unknown outcome correctly: intent recorded before calling out, same key on retry, status query / webhook / recovery job, never a new key or a premature failure.",
      "Uses guarded CAS transitions so sync responses, duplicate and out-of-order webhooks and recovery jobs can all race safely.",
      "Designs a double-entry ledger with atomic, balanced transactions, derived balances, invariant checks and correcting entries instead of edits.",
      "Plans operations: reconciliation categories, hot-account splitting, multi-PSP routing rules, chargebacks and audit trails.",
    ],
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
    title: "Ticket Booking (Ticketmaster): seat holds under extreme contention",
    level: "Advanced",
    minutes: 35,
    summary: "How a seat goes from free to held to sold without ever being sold twice: conditional updates, hold expiry, confirming only while the hold is still yours, a virtual waiting room for on-sale spikes, all-or-nothing group holds, per-user limits and the races between payment and expiry.",
    tags: ["concurrency", "inventory", "flash-sale", "locking", "waiting-room"],
    diagram: `Fans ─► Virtual waiting room (queue, admits N/s) ─► Booking API
                                                         ├─► Seat map (cached, may be ~1 s stale)
                                                         ├─► HOLD: UPDATE seats SET held_by=?, hold_id=?, expires=now()+10m WHERE id IN (…) AND status='free'
                                                         ├─► Payment (idempotency key = holdId)
                                                         └─► CONFIRM: UPDATE … SET status='sold' WHERE hold_id=? AND expires > now()
Hold sweeper / TTL ─► releases expired holds back to 'free'`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: browse events, see a seat map (or general-admission tiers), pick seats, hold them for a few minutes while paying, receive tickets. Cancel / release, and resale later.",
          "Non-functional: **never sell a seat twice**, never charge someone without giving them a ticket, stay up during an on-sale, and be reasonably fair (first come, first served).",
          "Shape of traffic: almost always quiet, then a big on-sale where **10M people** arrive in the same minute for **60K seats**. That's 160 buyers per seat, and the first 60 seconds see more traffic than the rest of the year combined.",
          "The writes that matter are tiny (60K seats), but they are **extremely contended**: thousands of people aim for the same few rows of good seats in the same second.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`GET /events/{id}/seatmap` (cached), `POST /holds {eventId, seatIds[]}` → `{holdId, expiresAt}`, `POST /orders {holdId, paymentMethod}` (with an idempotency key), `DELETE /holds/{id}`.",
          "Table `seats (event_id, seat_id, status: free|held|sold, hold_id, held_by, hold_expires, order_id, version)`, partitioned by event_id. This row is the **single source of truth** for each seat.",
          "Table `holds (hold_id, user_id, event_id, seat_ids, expires_at, state: active|confirmed|expired|released)` and `orders (order_id, hold_id UNIQUE, payment_id, state)`.",
          "General admission (no seat numbers) is a **counter** per tier instead of rows: `tiers (event_id, tier, remaining)`.",
          "Everything for one event lives in one partition/shard so a hold is a single-shard transaction.",
        ],
      },
      {
        h: "Reading the seat map",
        items: [
          "The seat map is read thousands of times per write, so it's served from a cache or a compact availability bitmap (1 bit per seat: 60K seats = 7.5 KB) refreshed every second or pushed via a stream.",
          "That makes the map **slightly stale**: a seat shown as free may have been held a moment ago. That's fine, as long as the map is only a hint. The hold step is what checks for real.",
          "Show holds and sales quickly (grey seats) to cut down on failed attempts, but never use the cached map to decide who gets a seat.",
        ],
      },
      {
        h: "Holding a seat: the race and the fix",
        items: [
          "The naive way: read the seat, see `free`, then write `held by me`. Two users who read at the same moment both see `free`, both write, and the second write silently replaces the first. Both pay. One seat, two tickets.",
          "The fix is to make the check and the write **one atomic step**: `UPDATE seats SET status='held', hold_id=$h, held_by=$u, hold_expires=now()+'10 min' WHERE event_id=$e AND seat_id=$s AND status='free'`. The database applies these one at a time per row; exactly one gets `1 row updated`, the rest get `0` and are told \"just taken, pick another\".",
          "Equivalent tools: optimistic locking with a version column (`… AND version = $v`), Redis `SET seat:{e}:{s} $holdId NX PX 600000`, or a DynamoDB conditional write. Pessimistic `SELECT … FOR UPDATE` works too but holds locks across round trips and queues users behind each other.",
          "For several seats, do it in one transaction: `UPDATE … WHERE seat_id IN (…) AND status='free'` and check that the updated count equals the number requested; otherwise roll back. Users get all their seats together or none.",
          "If you put Redis in front for speed, the database row is still the truth: write the hold to both (or write the DB and treat Redis as a cache), so a Redis failover can't hand out seats again.",
        ],
      },
      {
        h: "Hold expiry and release",
        items: [
          "Most holds are never paid for (people compare prices, get distracted, lose a payment race). Every hold carries an **expiry** (5–10 min). Without one, abandoned carts lock seats forever and the event shows sold out while seats sit unsold.",
          "Release: a sweeper runs every few seconds: `UPDATE seats SET status='free', hold_id=NULL WHERE status='held' AND hold_expires < now()`, and publishes the change so the seat map updates. With Redis holds, key expiry does this automatically.",
          "Treat expired as free even before the sweeper runs: the hold `WHERE` clause can be `status='free' OR (status='held' AND hold_expires < now())`.",
          "Show the user a countdown, and let them extend once if payment is in progress (\"3-D Secure is taking a while\").",
        ],
      },
      {
        h: "Payment and confirmation without double-selling",
        items: [
          "1. User submits payment for `holdId`. The order service creates an order with `hold_id UNIQUE` (a double-click creates nothing new) and calls the payment provider with idempotency key = holdId.",
          "2. Payment succeeds → **confirm** with a conditional update: `UPDATE seats SET status='sold', order_id=$o WHERE hold_id=$h AND status='held' AND hold_expires > now()`. All seats updated → issue tickets.",
          "3. The dangerous race: payment took 11 minutes, the hold expired at 10, the sweeper freed the seat and someone else held it. A plain `SET status='sold'` would sell it to both. The conditional confirm updates **0 rows**, so you know the seat is no longer yours: refund (or void the authorisation) and apologise.",
          "Better: **authorise** the card first, confirm the seats, then **capture**. If the confirm fails, void the authorisation and the customer never sees a charge.",
          "If the confirm step crashes after payment, a reconciliation job finds paid orders without tickets and finishes or refunds them. The order record and idempotency keys make that retry safe.",
        ],
      },
      {
        h: "Flash sales: the virtual waiting room",
        items: [
          "If 10M browsers hit the booking API at 10:00:00, nothing survives: the database is fine at a few thousand holds per second, not at millions of requests. Errors make users refresh, which multiplies the load (a retry storm).",
          "A **virtual waiting room** sits in front (at the CDN/edge): everyone who arrives gets a queue position in a signed token; the edge serves a static \"you're in line\" page that polls cheaply.",
          "The room **admits users at a fixed rate** the booking system can handle (say 2,000/minute for a 60K-seat venue), giving each a short-lived admission token that the booking API checks.",
          "People arriving before the start get a random position among the early arrivals (a lottery) so being one millisecond faster with a script doesn't matter; after the start it's first in, first out.",
          "When the event sells out, the room tells everyone still waiting immediately instead of letting them in to find nothing.",
        ],
      },
      {
        h: "Hot rows and scaling the write path",
        items: [
          "All contention for one event lands on one partition. That's fine: holds are cheap single-row updates (a few thousand per second on one primary), and the waiting room keeps the arrival rate inside that.",
          "**General admission**: one `remaining` counter is a single hot row. Use `UPDATE tiers SET remaining = remaining - $n WHERE remaining >= $n`, and if that row becomes the bottleneck, split the inventory into **buckets** (e.g. 20 rows of 2,500 tickets each) and pick a random bucket per request.",
          "Keep the seat map and event pages fully cached; only holds, confirms and releases reach the database.",
          "Pre-scale for known on-sale times, and load-test with the real seat map, since \"everyone wants row A\" is a different load than uniform random seats.",
        ],
      },
      {
        h: "Fairness, limits and bots",
        items: [
          "Limit tickets per user, per payment card and per address (e.g. 4), checked inside the hold transaction (count active holds + sold for that user).",
          "Bots try to grab and hold hundreds of seats to resell. Per-user limits, account age, verified phone numbers and bot detection at the waiting room are the defences; short hold TTLs limit the damage.",
          "Presale codes and verified-fan registration move part of the demand before the on-sale and let you admit fans in waves.",
        ],
      },
      {
        h: "Edge cases",
        items: [
          "**Double click / retry on Pay**: order is unique per holdId, and payment uses holdId as the idempotency key, so a retry returns the same order.",
          "**Group of 4 with only scattered seats**: hold all-or-nothing, and suggest the best available block instead of letting users hold seats one by one and leave fragments.",
          "**Hold service crashes after the DB update**: the hold exists but the user never got the id. It expires on its own; the user picks again.",
          "**Cache shows free, hold fails**: return \"just taken\" with a fresh map and alternatives, not an error page.",
          "**Refunds and resale** put seats back through the same conditional updates (`sold → free` or `sold → resale_listed`), so they can't collide with active holds.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Hold: check and write in ONE statement. All requested seats or none.
async function hold(userId: string, eventId: string, seatIds: string[]) {
  const holdId = crypto.randomUUID();
  return db.tx(async (tx) => {
    const mine = await tx.oneValue(
      "SELECT count(*) FROM seats WHERE event_id=$1 AND held_by=$2 AND status IN ('held','sold')", [eventId, userId]);
    if (mine + seatIds.length > 4) throw new LimitError("max 4 tickets per fan");

    const { rowCount } = await tx.exec(
      \`UPDATE seats SET status='held', hold_id=$1, held_by=$2, hold_expires=now() + interval '10 minutes'
        WHERE event_id=$3 AND seat_id = ANY($4)
          AND (status='free' OR (status='held' AND hold_expires < now()))\`,   // expired = free
      [holdId, userId, eventId, seatIds]);
    if (rowCount !== seatIds.length) throw new TakenError(); // roll back: someone got one of them first
    return { holdId, expiresAt: Date.now() + 600_000 };
  });
}

// Confirm after payment: only if the hold is still ours and not expired.
async function confirm(holdId: string, orderId: string, seatCount: number, payment: Payment) {
  const { rowCount } = await db.exec(
    \`UPDATE seats SET status='sold', order_id=$2
      WHERE hold_id=$1 AND status='held' AND hold_expires > now()\`, [holdId, orderId]);
  if (rowCount === seatCount) { await payments.capture(payment.id, { idempotencyKey: holdId }); return "ticketed"; }
  await payments.void(payment.id, { idempotencyKey: holdId });   // too late: someone else has the seat now
  await db.exec("UPDATE seats SET status='free', hold_id=NULL WHERE hold_id=$1 AND status='held'", [holdId]);
  return "expired";
}`,
    },
    tradeoffs: [
      ["Conditional UPDATE on the seat row", "Default: simple, correct, one round trip", "All writes for an event hit one partition"],
      ["Redis SET NX holds", "Very hot events; sub-millisecond holds", "Second store to keep consistent with the DB"],
      ["SELECT … FOR UPDATE", "Multi-step logic inside one transaction", "Locks held across round trips; queues users"],
      ["Hold TTL 5–10 min", "Seated events with payment steps", "Seats look sold out until abandoned holds expire"],
      ["Authorize → confirm → capture", "Avoid charging users who lose the expiry race", "Extra payment API calls; auth expiry to manage"],
      ["Virtual waiting room", "Any on-sale with demand >> capacity", "Users wait; extra edge infrastructure"],
      ["Bucketed counters for general admission", "One tier with very high write rate", "Slightly uneven sell-out across buckets"],
    ],
    questions: [
      "10M users hit Buy for 60K seats at 10:00. Walk through what each layer does in the first minute.",
      "Two users click the same seat in the same millisecond. Show exactly how you guarantee only one gets it.",
      "Why isn't a cached seat map enough to decide availability?",
      "A user's payment completes 30 seconds after their hold expired and someone else now holds the seat. What happens?",
      "How do you release seats from abandoned carts, and how quickly do they reappear?",
      "How do you handle a group of 4 who want seats together?",
      "General admission with 50K identical tickets: how do you avoid a single hot counter?",
      "How do you stop bots from holding thousands of seats?",
      "The user double-clicks Pay. What prevents two charges and two orders?",
      "How would you make the waiting room fair to people who arrived before the sale started?",
    ],
    staff: [
      "Puts the guarantee in one place: an atomic conditional update on the seat row for hold, and again for confirm, with the cache treated as a hint.",
      "Handles the expiry/payment race explicitly (authorise → conditional confirm → capture or void) and reconciles paid orders without tickets.",
      "Shapes load with a waiting room sized to the database's hold rate, instead of trying to scale the database to the crowd.",
      "Splits hot general-admission counters into buckets and keeps each event's writes on one shard.",
      "Covers fairness and abuse: per-user limits inside the transaction, lottery for early arrivals, short TTLs against hoarding.",
    ],
  },
  {
    slug: "live-sports-streaming",
    title: "Live Sports Streaming at Peak (Cricket Final)",
    level: "Staff+",
    minutes: 28,
    summary:
      "Stream a live match to tens of millions of concurrent viewers whose numbers jump 2–3× within a minute at the toss, a wicket or the last over. Ingest redundancy, ABR packaging, multi-CDN, origin shielding, join-path protection and graceful degradation.",
    tags: ["live-video", "cdn", "spikes", "multi-cdn", "hls"],
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "**25M+ concurrent viewers** at peak (record events have exceeded 50M), most on mobile, many on weak networks.",
          "Average ~2 Mbps per viewer → **50 Tbps of egress** at 25M. No single CDN or data centre can serve that, so plan multi-CDN plus ISP-embedded caches.",
          "**Spikes are the defining constraint**: toss, first ball, a wicket, a six off the last over or a rain-delay restart can add millions of viewers in under a minute.",
          "Glass-to-glass latency target ~5–20 s (lower for betting/second-screen sync); availability is everything for ~4 hours, then traffic collapses.",
        ],
      },
      {
        h: "Video pipeline: ingest → transcode → package",
        items: [
          "Stadium feed → **two independent contribution paths** (fibre + satellite/bonded cellular) to **primary and backup ingest/encoders** in different regions.",
          "Transcode to an **ABR ladder** (240p … 1080p, maybe 4K) with aligned GOPs so players can switch renditions at segment boundaries.",
          "Package into **HLS/DASH (CMAF) segments**: 4–6 s for stability, or 1–2 s parts (LL-HLS) for low latency at the cost of more requests.",
          "Packager publishes segments + manifests to an **origin**; a DVR window enables rewind and highlights.",
          "Encoder failover must be **seamless**: both pipelines produce identical, timestamp-aligned segments so the origin can switch without players noticing.",
        ],
      },
      {
        h: "Quality ladder: 240p → 4K (adaptive bitrate)",
        items: [
          "A typical sports ladder (50/60 fps, H.264): **240p ~0.4 Mbps · 360p ~0.8 · 480p ~1.4 · 720p ~2.8 · 1080p ~5 · 1440p (2K) ~9 · 2160p (4K) ~16 Mbps**. HEVC/AV1 cut the top rungs by ~40%.",
          "Every rung is encoded from the same source with **aligned keyframes (GOPs)** and identical segment boundaries, so the player can switch rung at any segment without a glitch.",
          "The **player** picks the rung (ABR): it measures throughput and buffer level and requests the highest rung it can sustain, using only ~70–80% of measured bandwidth as a safety margin.",
          "The **audience mix** drives cost: most mobile viewers sit at 480p–720p, while a minority of premium TV viewers on fibre take 4K. One 4K viewer costs about as much as six 720p viewers.",
          "Ladders differ by **device and region**: phones rarely need above 1080p; TV apps get 2K/4K/HDR; emerging-market defaults start lower. Per-title / per-scene encoding tunes bitrates to the content.",
          "**Fast start**: begin on a low/mid rung so the first frame appears in under 2 s, then ramp up as the buffer fills.",
        ],
      },
      {
        h: "Quality ladder edge cases",
        items: [
          "**4K for everyone at peak** multiplies egress: gate Full HD / 2K / 4K by subscription tier and device, and serve top rungs with HEVC/AV1.",
          "**Efficient codecs need fallbacks**: devices without HEVC/AV1 decoders still need H.264 copies, so you pay more objects per segment and 2–4× the encode compute at the top rungs.",
          "**No low rung = can't watch**: dropping 240p/360p strands viewers on weak 3G-class links in constant rebuffering; also keep an audio-only rendition.",
          "**Network congestion** at peak hours is absorbed per viewer by ABR stepping down, but the weakest tail still stalls. Plan for it rather than adding CDN capacity.",
          "**ABR oscillation**: throughput-only switching on fluctuating mobile links flip-flops between rungs and drains buffers. Use buffer-based / hybrid ABR with hysteresis (switch up slowly, down fast).",
          "**DRM security levels**: content rules often require hardware DRM (Widevine L1, FairPlay) for HD+, so software-DRM devices are capped at ~480p regardless of bandwidth.",
          "**Device limits**: phones may thermally throttle or lack 4K/HDR decode; cap by device capability reported at session start.",
          "**Capacity pressure**: the operational lever is trimming the top rungs from the manifest (4K → 2K → 1080p → 720p) before anyone stalls.",
        ],
      },
      {
        h: "Multi-language commentary (alternate audio)",
        items: [
          "Each language (Hindi, English, Tamil, Telugu, Bengali, Kannada…) comes from its own **commentary booth**, often remote, and is encoded as a separate **audio rendition** (AAC/Opus, ~64–128 kbps).",
          "Package audio **demuxed** from video: HLS `EXT-X-MEDIA TYPE=AUDIO` groups / DASH audio AdaptationSets. One shared video ladder + N small audio tracks = **6 + N** objects per segment instead of **6 × N** if muxed.",
          "Demuxing keeps edge caches efficient: every viewer shares the same video segments regardless of language, and switching language only swaps the audio track (no rebuffer, no new video fetch).",
          "**Sync**: commentary booths watch the feed with delay; align audio to the video timeline by timestamps at ingest, and monitor drift per language.",
          "**Failover per track**: if a language feed drops, the packager substitutes stadium (natural) sound or a default language so players never go silent; manifests advertise only healthy tracks.",
          "Popularity is skewed (Hindi + English ≫ regional languages): small audio tracks have lower edge hit ratios, so prefetch / pin them at the shield. Pick the default track by geo and device language; subtitles/captions follow the same pattern as alternate renditions.",
        ],
      },
      {
        h: "Delivery: shields, multi-CDN and the edge",
        items: [
          "Live is **highly cacheable**: everyone fetches the same few segments. The risk is the moment a new segment appears and every edge misses at once.",
          "**Origin shield** tier + **request collapsing**: one fetch per segment per shield, not one per edge PoP. Without it, each new segment is a thundering herd on the origin.",
          "**Multi-CDN steering** (DNS / client-side / server-side) by real-time capacity and QoE data; spill to a second and third CDN when one saturates.",
          "Embedded caches inside large ISPs relieve peering links, which are often the real bottleneck at peak.",
          "Manifests are the hottest objects (polled every few seconds). Keep them tiny, cache them with short TTLs, and coalesce origin fetches.",
        ],
      },
      {
        h: "Protecting the join path (the real spike killer)",
        items: [
          "Video bytes scale through CDNs, but **every join hits your APIs**: login, entitlement/subscription check, DRM license, ads decisioning, config.",
          "**Pre-scale** these services hours before the match from forecasts (team, stage, history); reactive autoscaling is minutes too slow for a 3× surge in 60 s.",
          "Make joins cheap: **signed tokens / entitlements cached at the edge**, license caching or longer license durations, static config from the CDN.",
          "Clients retry with **exponential backoff + jitter** and a **server-pushed retry-after**; otherwise failed joins come back multiplied (retry storm).",
          "**Admission control / waiting room** for non-critical paths, and **feature shedding** (turn off chat, reactions, recommendations, personalized ads) under load.",
        ],
      },
      {
        h: "Graceful degradation & edge cases",
        items: [
          "**Bitrate capping**: when total egress nears CDN capacity, cap the ladder (e.g. 720p max) server-side via manifest rewriting. Lower quality beats rebuffering for everyone.",
          "**Rain delay / innings break**: viewers leave, then reconnect simultaneously. Stagger reconnects with jitter; keep a 'resuming soon' slate on the CDN.",
          "**Regional outage** (ISP or CDN PoP): steer traffic to other PoPs/CDNs and ensure headroom per region, not just globally.",
          "**Encoder or venue feed failure**: backup pipeline, then a pre-encoded slate/highlights loop rather than a dead player.",
          "**Ad breaks** (server-side ad insertion) synchronize millions of ad-segment fetches. Pre-position ad creatives on the CDN.",
          "Clock/segment drift between pipelines causes playback stalls on failover; align by timestamps, not sequence numbers.",
        ],
      },
      {
        h: "Observability & operations",
        items: [
          "Watch **QoE** live: join time, rebuffering ratio, average bitrate, playback failures by CDN / ISP / region / device.",
          "A **war room** with game-day runbooks: pre-approved levers (bitrate caps, feature kills, CDN weights) that can be pulled in seconds.",
          "**Load-test** with synthetic viewers against production CDNs weeks ahead, and rehearse failovers.",
        ],
      },
    ],
    tradeoffs: [
      ["Short segments / LL-HLS", "Low latency, betting/second-screen sync", "2–3× more requests, more sensitive to jitter, smaller buffer"],
      ["Long segments (6 s)", "Stability on weak networks, cheaper delivery", "20–30 s latency behind broadcast"],
      ["Single CDN", "Simple contracts and ops", "Capacity ceiling and a single point of failure on match day"],
      ["Multi-CDN + ISP caches", "Capacity and resilience at 50+ Tbps", "Steering logic, consistent token auth and logging across vendors"],
      ["Reactive autoscaling only", "Steady, predictable load", "Far too slow for a 3× surge in a minute"],
      ["H.264-only ladder", "Maximum device compatibility, cheapest encoding", "Highest egress at 1080p+; 4K is very expensive to deliver"],
      ["HEVC / AV1 for top rungs", "~40% less egress for 2K/4K on capable devices", "Extra H.264 copies for older devices, 2–4× encode compute"],
    ],
    questions: [
      "Viewers go from 10M to 28M in 90 seconds after a wicket. Walk through what happens in each layer.",
      "The primary encoder dies during the final over. How do viewers experience it, and what makes failover seamless?",
      "Your CDN is at 95% capacity with 10 overs left. What levers do you pull, in what order?",
      "How do you stop the DRM/entitlement service from becoming the bottleneck at match start?",
      "Why might lowering latency (2 s segments) make the system less reliable?",
      "Support 8 commentary languages. Do you mux audio into the video segments or not, and why?",
      "The Tamil commentary feed drops mid-over. What do Tamil viewers hear?",
      "Design the quality ladder for a cricket final from 240p to 4K. Who gets which rungs, and how do you keep 4K from sinking the CDN?",
      "A user on a fast phone complains they're stuck at 480p. List the possible reasons.",
    ],
    staff: [
      "Capacity-plans per region and per ISP from forecasts, pre-books CDN capacity and treats the join path as the critical bottleneck.",
      "Defines a degradation ladder in advance (shed features → cap bitrate → waiting room) with owners and SLO triggers.",
      "Plans game days and post-match analysis: QoE per CDN feeds the next match's steering weights and contracts.",
    ],
  },
  {
    slug: "dropbox",
    title: "File Storage & Sync (Dropbox / Google Drive)",
    level: "Advanced",
    minutes: 18,
    summary: "Upload, sync and share large files across devices: chunking, presigned uploads, dedup, change notifications and conflict handling.",
    tags: ["blob-storage", "sync", "chunking"],
    sections: [
      { h: "Core design", items: [
        "Files are split into **chunks** (~4 MB) identified by content hash; the metadata DB stores file → ordered chunk list + version.",
        "Clients upload chunks **directly to object storage via presigned URLs**; only missing chunks are sent (**dedup** + delta sync).",
        "**Sync**: each device keeps a cursor; a change feed (long poll / SSE / push) tells it which files changed, then it fetches new chunk lists.",
        "**Conflicts**: two offline edits to the same version → keep both ('conflicted copy') or merge for supported types.",
        "Sharing via ACLs on folders; links with signed, expiring tokens; downloads through a CDN.",
      ] },
    ],
    questions: ["How do you upload a 50 GB file over a flaky connection?", "Two devices edit the same file offline. What happens?"],
    staff: ["Discusses storage cost (dedup ratio, tiering to cold storage) and the metadata DB as the true scaling bottleneck."],
  },
  {
    slug: "top-k",
    title: "Top-K / Trending (YouTube Top Videos)",
    level: "Advanced",
    minutes: 15,
    summary: "Most-viewed items over sliding windows at massive event rates: exact batch counts vs streaming approximations, and serving precomputed leaderboards.",
    tags: ["streaming", "count-min", "heavy-hitters"],
    sections: [
      { h: "Design", items: [
        "View events → Kafka (partitioned by item) → stream processor keeps **counts per item per minute** (local pre-aggregation to cut traffic).",
        "Per partition, maintain a **min-heap of top K**; a merger combines partition heaps. Approximate with **Count-Min + heap** when cardinality is huge.",
        "Windows (1 h / 24 h / 7 d) built from minute buckets; results written to a cache / sorted set for O(1) reads.",
        "Lambda/Kappa: fast approximate stream results, corrected by an exact batch job (Spark) for long windows.",
      ] },
    ],
    questions: ["Top 100 videos in the last hour, updated every minute, at 1M views/s.", "Why can't you merge per-partition top-K exactly?"],
  },
  {
    slug: "ad-click-aggregator",
    title: "Ad Click Aggregator",
    level: "Advanced",
    minutes: 16,
    summary: "Count clicks per ad per minute for billing and dashboards: event-time windows, dedup, exactly-once counting, late events and reconciliation.",
    tags: ["streaming", "flink", "exactly-once"],
    sections: [
      { h: "Design", items: [
        "Click → redirect service logs the event (with a signed impression id) to Kafka before redirecting the user.",
        "Flink keyed by adId: **tumbling 1-minute event-time windows**, watermark for mobile delays, allowed lateness + side output for stragglers.",
        "**Dedup** by click id (fraud and retries); checkpoints + transactional sink for exactly-once counts into an OLAP store (Druid/Pinot/ClickHouse).",
        "Advertiser queries hit pre-aggregated rollups; a nightly batch over raw events **reconciles** billing numbers.",
      ] },
    ],
    questions: ["How do you avoid double-billing when the stream processor restarts?", "Handle clicks that arrive 2 hours late from offline phones."],
  },
  {
    slug: "live-comments",
    title: "Live Comments (Facebook Live / Twitch Chat)",
    level: "Advanced",
    minutes: 14,
    summary: "Broadcast comments on a live video to millions of concurrent viewers with sub-second latency: SSE/WebSocket fan-out, partitioned pub/sub and sampling.",
    tags: ["real-time", "fan-out", "sse"],
    sections: [
      { h: "Design", items: [
        "Viewers hold an **SSE/WebSocket** connection to a realtime server; servers subscribe to channels for the videos their viewers watch.",
        "Comment write → comments DB (Cassandra, partition = videoId + time bucket) → **pub/sub channel per video** → every subscribed server pushes to its viewers.",
        "Route viewers of the same video to the same subset of servers (consistent hashing) so each server subscribes to fewer channels.",
        "For mega-streams, **sample/rate-limit** displayed comments; nobody can read 50K comments/s.",
        "Late joiners fetch the last N comments via a paginated HTTP API, then switch to the stream.",
      ] },
    ],
    questions: ["A stream has 5M viewers and 20K comments/s. What breaks first?"],
  },
  {
    slug: "yelp-nearby",
    title: "Nearby Places (Yelp)",
    level: "Core",
    minutes: 14,
    summary: "Search businesses by location, text and filters with ratings: geo indexing, search engine choice, and review aggregation.",
    tags: ["geospatial", "search", "read-heavy"],
    sections: [
      { h: "Design", items: [
        "Businesses rarely move, so read-heavy: a **search index with geo support** (Elasticsearch geo_point / PostGIS) serves 'pizza near me, open now, 4+ stars'.",
        "Geohash / quadtree concepts underpin it (see the Geo playground); cache popular area + query combinations.",
        "Reviews in a relational DB; **average rating maintained incrementally** (sum + count updated transactionally) instead of recomputing.",
        "One review per user per business enforced by a unique constraint.",
      ] },
    ],
    questions: ["How do you keep the average rating correct with concurrent reviews?"],
  },
  {
    slug: "chatgpt",
    title: "LLM Chat App (ChatGPT-style)",
    level: "Staff+",
    minutes: 18,
    summary: "A consumer chat product on top of LLMs: streaming responses, conversation storage, context management, GPU capacity, rate limits and safety.",
    tags: ["llm", "streaming", "ai"],
    sections: [
      { h: "Design", items: [
        "Client ↔ chat service over **SSE** for token streaming; messages stored per conversation (partition = conversationId).",
        "**Context builder**: recent turns + summary of older turns + retrieved memory/files, within the model's window (prompt caching for the stable prefix).",
        "**LLM gateway**: per-user/tier quotas (TPM), model routing, provider failover, safety classifiers on input and output.",
        "**Inference fleet**: continuous batching, KV-cache-aware routing, priority queues (paid vs free), autoscaling on queue depth.",
        "Async jobs for long tasks (file analysis, deep research) with notifications; regenerate/edit creates branches in the conversation tree.",
      ] },
    ],
    questions: ["How do you stream tokens to 1M concurrent users?", "Free users are starving paid users of GPUs. What do you do?"],
    staff: ["Reasons about cost per conversation and capacity planning (tokens/s per GPU) as first-class design inputs."],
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
  {
    slug: "zero-downtime-db-migration",
    title: "Zero-Downtime Database Migration (e.g. MySQL → MongoDB)",
    level: "Staff+",
    minutes: 26,
    summary:
      "Move a live system from one database to another, including a different kind of database such as MySQL → MongoDB, with no failed requests and no lost data: data-model translation, snapshot + backfill, CDC sync, verification and shadow reads, gradual read cutover, a drained write cutover and a reversible rollback window.",
    tags: ["migration", "cdc", "zero-downtime", "mysql", "mongodb", "cutover"],
    sections: [
      {
        h: "Requirements & what 'zero downtime' means",
        items: [
          "Running example: an orders system moving from **MySQL** to **MongoDB**. The same plan works for MySQL → DynamoDB, Oracle → Postgres or Postgres → Postgres; a different engine adds **data-model translation, query rewrites and type mapping** on top.",
          "Clarify **why** you're moving (scale, flexible schema, cost, licence) because it decides the new data model, and **what moves**: all tables or one bounded area (e.g. orders first).",
          "Get the numbers: data size (e.g. **5 TB**), write rate (e.g. **20K writes/s**), read rate, and how many services touch the database directly.",
          "Agree on the definition: **no failed requests, no lost or duplicated writes, no wrong reads**. A pause of a few seconds where writes wait (not fail) is usually acceptable. Confirm it.",
          "Non-negotiables: every step must be **observable and reversible**, the migration must not slow production down, and there must be a rollback path even after cutover.",
        ],
      },
      {
        h: "Step 0: Prepare: one data-access layer + flags",
        items: [
          "Route every query through a single **data-access layer**. For a different engine that means a repository interface (`OrderRepository.get/save/list`) with **two implementations**, `MySqlOrderRepository` and `MongoOrderRepository`, so switching is a flag, not a rewrite. Direct SQL from five services makes a controlled cutover impossible.",
          "Put **feature flags** in that layer: write target (old/new), read percentage to new, shadow-read on/off, and a kill switch. Flags change in seconds without a deploy.",
          "Provision the new database, create the schema (or the new data model), and set up dashboards: replication lag, error rate, p99 latency on both sides.",
          "**Freeze schema changes (DDL)** on the old database for the duration, or make the pipeline understand both versions.",
        ],
      },
      {
        h: "Step 1: Snapshot, backfill and change data capture",
        items: [
          "Take a **consistent snapshot** and record its **log position** (Postgres LSN / MySQL binlog GTID). Everything before that point comes from the snapshot, everything after from the change stream.",
          "**Backfill** the snapshot into the new DB in chunks (by primary-key range), **throttled** so production latency doesn't move. Use insert-if-absent so the copy never overwrites newer data. Run it from a replica if you can.",
          "Start **CDC** (Debezium / DMS / Datastream) from the recorded position: it reads the old DB's WAL/binlog and publishes every insert, update and **delete** to Kafka, keyed by primary key so each row's changes stay in order.",
          "A **transformer** turns row events into new-database writes as **idempotent upserts** (replaying a change twice is harmless). For MySQL → MongoDB, an `order_items` row event becomes an update to the **parent order document**.",
          "Key the change stream by the **aggregate id** (order id) for every table that feeds a document, not by each table's own primary key; otherwise an order's row and its item rows can apply out of order.",
          "**Catch-up math**: changes queue while the backfill runs; CDC must apply faster than the write rate or it never catches up. 5 TB at 200 MB/s ≈ 7 h of backfill; at 20K writes/s that's ~500M queued changes to replay.",
          "**Why not app dual-writes?** Writing old then new from the app has no shared transaction: a crash or timeout between the two leaves them different, concurrent writes can land in different orders, and deletes racing the backfill can bring rows back. CDC follows the database's own commit order.",
        ],
      },
      {
        h: "Step 2: Verify: counts, checksums and shadow reads",
        items: [
          "**Row counts** per table and **checksums per primary-key chunk** (e.g. hash of 10K rows) on both sides; re-check only chunks that differ.",
          "**Shadow reads**: the data-access layer serves every read from the old DB, and in the background also reads the new DB and compares. Mismatches are logged with the row key; users are never affected.",
          "Exclude rows that are **in flight** (changed within the current CDC lag) from comparisons, or you'll chase false alarms.",
          "Don't move on until mismatches are **zero for a sustained period** (hours to days, including a peak traffic window).",
          "For a different data model, also verify **business invariants** (order total = sum of line items, every user has a profile) rather than only row equality.",
        ],
      },
      {
        h: "Step 3: Move reads gradually",
        items: [
          "Shift reads to the new DB by flag: **1% → 10% → 50% → 100%**, by user/tenant hash so the same user is consistently routed.",
          "Watch error rate, p99 latency and shadow mismatches at each step; one flag flip moves reads back.",
          "**Read-your-writes**: writes still go to the old DB, and CDC lag is maybe 100–500 ms, so a user may not see their own change on the new DB. Pin a user's reads to the old DB for a few seconds after they write, or keep lag tiny.",
          "Warm the new DB's caches/buffer pool before big steps; a cold database at 100% reads looks like a failed migration.",
        ],
      },
      {
        h: "Step 4: Move writes: the cutover",
        items: [
          "The only moment with real risk: two databases must never both accept writes for the same row.",
          "**Pause & drain**: hold incoming writes in the app (queue or short wait, not errors), wait until CDC lag = **0**, flip the write flag, release the held writes to the new DB. Typically **1–5 seconds**.",
          "Give the pause a **timeout** (e.g. 10 s) with automatic abort: if lag doesn't reach zero, release writes back to the old DB and retry later. A failed cutover should be boring.",
          "Before flipping: move **ID sequences / auto-increment counters** past the old maximum (plus a gap), or new inserts collide with copied rows.",
          "Flipping **without** draining means in-flight old changes land after newer writes on the new DB: silent **lost updates**.",
          "Alternative with no pause at all: cut over **per shard or per tenant**, so only a sliver of traffic is ever mid-switch.",
        ],
      },
      {
        h: "Step 5: Rollback window and decommission",
        items: [
          "Immediately start **reverse CDC (new → old)** so the old DB stays current. Rollback is then the same drained flip in the other direction.",
          "Without reverse sync, rolling back loses every write made since cutover, which means you effectively have no rollback.",
          "Across engines, reverse sync needs a **reverse transformer** (documents → rows). If that's too costly, the app can write to both during the rollback window, with a reconciliation job comparing them.",
          "Keep the window open for **days to weeks** (through a month-end, a sale, a release cycle). Then stop reverse sync, remove the old code paths and flags, take a final backup and decommission.",
          "This is the classic **expand → migrate → contract** shape: add the new thing, move traffic, remove the old thing.",
        ],
      },
      {
        h: "Different engine (MySQL → MongoDB): translate the data model",
        items: [
          "Design the MongoDB model from **access patterns**, not by copying tables one-to-one: data read together is stored together. `orders` + `order_items` → one order document with an embedded `items` array; `customers` stays its own collection, referenced by `customerId`.",
          "**Embed** a child when it belongs to one parent, is read with it and stays bounded (order lines, addresses). **Reference** it when it's shared, large or unbounded (customers, product catalogue, comments on a viral post). A MongoDB document can be at most **16 MB**.",
          "Building documents from row events: apply partial updates (`$push` / `$pull` / `$set` on the parent), or re-read the whole order from MySQL and replace the document. Rebuilding is simpler and self-healing but costs a MySQL read per change.",
          "**Orphans**: an `order_items` event can arrive before its `orders` row (backfill order, retries). Upsert a placeholder parent, or buffer the child until the parent exists.",
          "Same engine instead (MySQL 5.7 → 8, on-prem → RDS)? Native replication does most of the work: replicate, verify, promote the replica. No translation needed.",
        ],
      },
      {
        h: "Different engine: queries, transactions, types and IDs",
        items: [
          "**Queries**: every JOIN becomes either one embedded read (`findOne`) or a `$lookup`; GROUP BY reports move to the aggregation pipeline or to an analytics store. Build indexes from the queries you really run (the slow-query log and APM traces are a good inventory).",
          "**Transactions**: a MySQL transaction across `orders` and `order_items` becomes a single-document update once items are embedded, atomic for free. MongoDB has multi-document transactions, but they're slower; use them sparingly.",
          "**Types**: DECIMAL → Decimal128 or integer cents (never double); DATETIME has no time zone, so convert from the server's zone to UTC; ENUM → validated string; TINYINT(1) → boolean; decide how NULL vs a missing field is handled.",
          "**IDs**: MongoDB has no AUTO_INCREMENT. Keep numeric ids as `_id` (with your own generator for new rows), or switch to ObjectId and keep `legacyId` with a unique index so old URLs and CDC events still match.",
          "**Constraints**: foreign keys, UNIQUE and CHECK aren't enforced the same way. Use unique indexes and JSON-schema validation, and move the rest into application code.",
          "**Verification** compares meaning, not bytes: per-order totals, item counts and orders per day on both sides.",
        ],
      },
      {
        h: "Edge cases that sink migrations",
        items: [
          "**Deletes**: a copy without CDC keeps deleted rows forever; a dual-write delete that races the backfill resurrects them.",
          "**Replication slot / binlog retention**: if CDC stalls, Postgres keeps WAL until the disk fills; MySQL may purge binlogs before you read them. Alert on slot lag and retention.",
          "**Large transactions & hot rows**: one transaction updating 1M rows arrives as 1M events; partition by primary key so per-row order holds.",
          "**Triggers, stored procedures, cron jobs and ad-hoc scripts** writing to the old DB bypass your data-access layer; CDC catches them, dual writes don't.",
          "**Caches and search indexes** fed from the old DB must be repointed; otherwise they serve stale data after cutover.",
          "**Foreign keys and indexes**: disable/defer on the new DB during the backfill and rebuild after, often 3–10× faster.",
          "**Long-running backfill vs production**: throttle by observed p99 latency of the source, not a fixed rate.",
        ],
      },
    ],
    tradeoffs: [
      ["Log-based CDC (Debezium/DMS)", "Default: captures every write path in commit order, no app changes", "Connector ops, WAL/binlog retention risk, eventual consistency (lag)"],
      ["App dual-write", "No CDC available, or new model needs app logic to build", "Drift on partial failures and races; needs a reconciliation job"],
      ["Native replication + promote", "Same engine (version upgrade, new cluster)", "Limited transformation; still need a drained switchover"],
      ["Pause & drain cutover", "Most migrations: simple, provably no lost writes", "A few seconds of held writes; needs a timeout and abort"],
      ["Per-tenant / per-shard cutover", "Strict no-pause requirement or huge blast radius", "Router must know who has moved; longer migration overall"],
      ["Embed children in the parent document", "Data read together and bounded in size (order lines)", "Child-table events become parent updates; 16 MB document limit"],
      ["Reference (one collection per table)", "Shared or unbounded data; quickest 1:1 migration", "Reads need $lookup or extra queries"],
      ["Big-bang with maintenance window", "Small internal systems where an hour offline is fine", "Downtime, and a risky one-shot switch with weak rollback"],
    ],
    questions: [
      "Migrate a 5 TB Postgres orders database to a new cluster with zero downtime. Walk through every phase.",
      "Why is app-level dual writing dangerous? When would you still use it?",
      "Your CDC lag is 2 minutes and won't go down. What do you check, and can you cut over?",
      "How do you prove the two databases contain the same data while writes are still happening?",
      "After cutover, latency on the new DB doubles. How do you roll back without losing writes made since cutover?",
      "Migrate an orders system from MySQL to MongoDB. Which tables do you embed and which do you reference, and why?",
      "Order lines are embedded in the order document. Design the transformer that turns MySQL binlog events from `orders` and `order_items` into MongoDB updates.",
      "A report runs a 4-table JOIN with GROUP BY in MySQL. How does it work after moving to MongoDB?",
      "Migrate from MySQL to DynamoDB. What changes compared with a same-engine migration?",
      "What happens to auto-increment IDs, sequences and foreign keys during the move?",
    ],
    staff: [
      "Treats it as a program, not a script: phases with entry/exit criteria, owners, dashboards and a rehearsed rollback for each step.",
      "Designs the data-access layer and flags first, and pushes for CDC over dual writes, with reconciliation as a permanent safety net.",
      "Quantifies catch-up time (backfill duration × write rate vs CDC throughput) and the cutover pause, and gets the business to sign off on them.",
      "For a cross-engine move, re-derives the data model from access patterns and keys the change stream by aggregate id so documents stay consistent.",
      "Plans the long tail: other services, scripts, caches, analytics jobs and backups that still point at the old database.",
    ],
    code: {
      lang: "ts",
      src: `// 1) One interface, two implementations. A flag decides which one serves traffic.
interface OrderRepository { get(id: number): Promise<Order>; save(o: Order): Promise<void> }
class MySqlOrderRepository implements OrderRepository { /* SELECT ... JOIN order_items ... */ }
class MongoOrderRepository implements OrderRepository {
  get(id: number) { return db.orders.findOne({ _id: id }); }   // items are embedded
  /* save(): one updateOne on the order document */
}

// 2) Transformer: MySQL binlog events (Debezium) → MongoDB document updates.
//    Kafka key = order id for BOTH tables, so one order's changes stay in order.
async function apply(ev: DebeziumEvent) {
  const row = ev.after ?? ev.before;
  if (ev.source.table === "orders") {
    if (ev.op === "d") return db.orders.deleteOne({ _id: row.id });
    return db.orders.updateOne({ _id: row.id }, { $set: {
      customerId: row.customer_id, status: row.status,
      total: Decimal128.fromString(row.total),            // never a double
      createdAt: istToUtc(row.created_at),                // DATETIME has no zone
    } }, { upsert: true });
  }
  if (ev.source.table === "order_items") {
    const item = { legacyItemId: row.id, sku: row.sku, qty: row.qty, price: Decimal128.fromString(row.price) };
    // Replace this item inside the parent's array in ONE atomic, idempotent update.
    return db.orders.updateOne({ _id: row.order_id }, [{ $set: { items: { $concatArrays: [
      { $filter: { input: { $ifNull: ["$items", []] }, cond: { $ne: ["$$this.legacyItemId", row.id] } } },
      ev.op === "d" ? [] : [item],
    ] } } }], { upsert: true });                           // upsert handles orphans
  }
}

// 3) Cutover: pause writes, drain CDC lag to 0, flip, resume. Abort on timeout.
async function cutover() {
  flags.writesPaused = true;
  try {
    await waitUntil(() => cdc.lag() === 0, { timeoutMs: 10_000 });
    flags.orderRepo = "mongo";            // reads were already moved gradually
    await reverseSync.start();            // documents → rows, keeps MySQL ready for rollback
  } finally {
    flags.writesPaused = false;           // on timeout, writes resume on MySQL
  }
}`,
    },
  },
  {
    slug: "online-schema-change",
    title: "Zero-Downtime Schema Changes (Expand / Contract)",
    level: "Advanced",
    minutes: 16,
    summary:
      "Rename a column, change a type or split a table on a large, busy database without locking it or breaking running code: expand/contract, batched backfills, online DDL tools (gh-ost, pt-osc) and backward-compatible deploys.",
    tags: ["migration", "schema", "zero-downtime", "ddl"],
    sections: [
      {
        h: "Why a simple ALTER TABLE can take you down",
        items: [
          "Many DDL operations **lock or rewrite the whole table**. On a 500 GB table that's minutes to hours with writes blocked.",
          "Even 'fast' DDL needs a brief exclusive lock; if a long-running query holds the table, the ALTER waits, and **every query behind it queues**, which can cause an outage.",
          "During any rolling deploy, **old and new versions of the code run at the same time**, so the schema must work for both.",
          "Set a **lock timeout** (e.g. `lock_timeout = '2s'`) on DDL so it fails fast and retries instead of blocking traffic.",
        ],
      },
      {
        h: "Expand / contract (parallel change)",
        items: [
          "Example: rename `name` → `full_name`. Never rename in place.",
          "**Expand**: add `full_name` (nullable, no default rewrite). Deploy code that **writes both** columns and still reads `name`.",
          "**Backfill**: copy `name` → `full_name` in small batches (e.g. 5K rows, sleep between batches), throttled by replica lag.",
          "**Switch reads**: deploy code that reads `full_name` (behind a flag), verify, then stop writing `name`.",
          "**Contract**: after a safe period, drop `name`. Each step is a separate, reversible deploy.",
        ],
      },
      {
        h: "Online DDL tools for big tables",
        items: [
          "**gh-ost** (GitHub, MySQL): creates a shadow table with the new schema, copies rows in chunks, tails the **binlog** to apply ongoing changes, then does a quick atomic **table rename** at cutover. Throttles on replica lag and can be paused.",
          "**pt-online-schema-change** (Percona): same idea but uses triggers to capture changes, which adds write load.",
          "Postgres: many changes are online already (add nullable column, `CREATE INDEX CONCURRENTLY`); add `NOT NULL` as a `CHECK ... NOT VALID` constraint, then `VALIDATE` it separately to avoid a long lock.",
          "Managed: PlanetScale/Vitess deploy requests, Aurora fast DDL, Spanner schema updates run in the background.",
        ],
      },
      {
        h: "Process and guardrails",
        items: [
          "Migrations run as **separate, reviewed steps** from code deploys, with lint rules that block dangerous DDL (drop column in use, non-concurrent index, type changes).",
          "Always ship code that tolerates both schemas **before** the schema changes, and contract only after all old code is gone.",
          "Track migrations per environment; test against a production-sized copy to measure duration.",
        ],
      },
    ],
    tradeoffs: [
      ["Expand / contract", "Renames, type changes, splitting columns or tables", "Several deploys and temporary duplicate data"],
      ["Online DDL tool (gh-ost)", "Large MySQL tables needing a rewrite", "Extra disk for the shadow table, long copy time, cutover rename"],
      ["Native online DDL", "Supported operations (add nullable column, concurrent index)", "Engine-specific rules; some changes still rewrite the table"],
      ["Direct ALTER in a maintenance window", "Small tables or tolerable downtime", "Locks and downtime; risky on big tables"],
    ],
    questions: [
      "Rename a column on a 2 billion row table used by 30 services without downtime.",
      "Why can a 'fast' ALTER TABLE still cause an outage?",
      "Add a NOT NULL column with a default to a huge Postgres table safely.",
      "How does gh-ost apply changes that happen during the copy, and how does it cut over?",
    ],
    staff: [
      "Builds a paved road: migration linting, lock timeouts, automatic throttling on replica lag, and a standard expand/contract checklist teams follow.",
    ],
  },
  {
    slug: "live-resharding",
    title: "Re-sharding a Live Database (4 → 16 shards)",
    level: "Staff+",
    minutes: 18,
    summary:
      "Split hot or full shards while traffic keeps flowing: logical vs physical shards, routing tables, copying a key range with CDC catch-up, per-range cutover and avoiding double ownership.",
    tags: ["sharding", "migration", "zero-downtime", "consistent-hashing"],
    sections: [
      {
        h: "When and why",
        items: [
          "A shard is too **big** (disk, backup time), too **hot** (one celebrity tenant) or you're growing and need more write throughput.",
          "Re-sharding is a migration of **part** of the data: the same snapshot → catch-up → verify → cutover pattern, but per key range and many times over.",
          "Plan ahead: **many logical shards** (e.g. 4,096) mapped onto few physical servers. Growth then means moving whole logical shards, not rehashing every key.",
        ],
      },
      {
        h: "Routing",
        items: [
          "A **routing table** maps key ranges (or logical shards) → physical shard; it lives in a strongly consistent store (etcd/ZooKeeper) and is cached by routers or clients with a version number.",
          "With `hash % N`, changing N moves almost every key. With **consistent hashing** or range-based logical shards, adding capacity moves only the affected ranges (~1/N of data).",
          "Requests carry the routing-table version; a shard that no longer owns a key rejects the request ('moved'), and the client refreshes its table and retries.",
        ],
      },
      {
        h: "Moving one range without downtime",
        items: [
          "**Copy**: snapshot the range from the source shard and bulk-load it into the target.",
          "**Catch up**: stream the source's changes for that range (binlog/WAL filtered by key range) until lag is near zero.",
          "**Verify**: checksums for the range on both sides.",
          "**Cutover**: briefly block writes for that range only, apply the last changes, update the routing table, unblock. Other ranges are untouched.",
          "**Clean up**: after a safety period, delete the moved rows from the source shard (with throttled batches).",
        ],
      },
      {
        h: "Pitfalls",
        items: [
          "**Double ownership**: if two shards both accept writes for a range (stale routers), data diverges. Use routing versions/fencing so the old owner rejects writes after cutover.",
          "**Cross-shard queries and transactions** get worse as shards multiply; keep related data together via the shard key.",
          "Copy traffic competes with production; throttle on source latency and replica lag.",
          "Global secondary indexes and unique constraints across shards need their own migration plan.",
        ],
      },
    ],
    tradeoffs: [
      ["Pre-split logical shards", "You expect growth (most systems)", "More routing metadata; must pick the count up front"],
      ["Split shards on demand", "Uneven or unpredictable hotspots", "More complex tooling for splitting ranges live"],
      ["Managed auto-sharding (DynamoDB, Spanner, CockroachDB)", "You'd rather not operate it", "Less control; hot keys still hurt"],
      ["Vitess / Citus", "Sharding MySQL / Postgres at scale", "Operational complexity, query limitations"],
    ],
    questions: [
      "Your 4-shard MySQL cluster is at 85% disk. Move to 16 shards with zero downtime.",
      "How do you stop a stale router from writing to the old shard after a range moved?",
      "Why do teams create thousands of logical shards on day one?",
      "One tenant is 40% of traffic on a single shard. What are your options?",
    ],
    staff: [
      "Builds resharding as a routine, automated operation (Vitess-style) rather than a heroic one-off, with per-range progress, verification and automatic abort.",
    ],
  },
  {
    slug: "monolith-to-microservices",
    title: "Monolith to Microservices (Strangler Fig)",
    level: "Staff+",
    minutes: 17,
    summary:
      "Carve services out of a live monolith without a big-bang rewrite: route-by-route strangling at the edge, splitting the shared database, keeping data in sync during the transition, and comparing old and new behaviour in production.",
    tags: ["migration", "microservices", "strangler-fig", "zero-downtime"],
    sections: [
      {
        h: "Strangler fig: replace piece by piece",
        items: [
          "Put a **routing layer** (API gateway / reverse proxy) in front of the monolith. At first it sends 100% of traffic to the monolith.",
          "Pick a **well-bounded capability** (e.g. notifications, catalog) with clear ownership and few dependencies; build it as a new service.",
          "Route its endpoints to the new service gradually (by percentage or tenant), keeping the monolith path as fallback.",
          "Repeat capability by capability. The monolith shrinks until it can be retired, or remains as a smaller core.",
        ],
      },
      {
        h: "Splitting the shared database (the hard part)",
        items: [
          "The new service must **own its data**. Moving its tables out is a zero-downtime database migration in miniature: backfill + CDC into the service's DB, verify, then switch the owner.",
          "While both sides need the data, sync it: CDC from the monolith's tables, or the new service publishes events the monolith consumes.",
          "Replace cross-module **joins** with API calls or locally cached copies (read models) of the other service's data.",
          "An **anti-corruption layer** translates between the monolith's model and the new service's cleaner model, so legacy concepts don't leak in.",
        ],
      },
      {
        h: "Proving the new service is right",
        items: [
          "**Parallel run / dark launch**: send requests to both, return the monolith's response, compare results and log differences.",
          "Shift real traffic gradually with flags; roll back by routing back to the monolith.",
          "Watch for behaviour hidden in the monolith: side effects in the same transaction (audit rows, emails) that the new service must reproduce.",
        ],
      },
      {
        h: "Pitfalls",
        items: [
          "**Distributed monolith**: services that call each other synchronously for every request and must deploy together. Split by business capability and prefer async events.",
          "Loss of transactions across modules: replace with sagas/outbox where consistency matters.",
          "Splitting too early or too fine: each service adds on-call, deploys and network hops. Extract where it pays (team autonomy, scaling, failure isolation).",
        ],
      },
    ],
    tradeoffs: [
      ["Strangler fig (incremental)", "Live product that can't stop", "Long transition with two systems to run"],
      ["Big-bang rewrite", "Small systems only", "High risk; usually late and missing hidden behaviour"],
      ["Modular monolith first", "Unclear boundaries, small team", "Doesn't give independent scaling/deploys yet"],
    ],
    questions: [
      "Extract the payments module from a 10-year-old monolith with one shared database. Where do you start?",
      "How do you split a table that two modules both write to?",
      "How do you know the new service behaves exactly like the old code path?",
    ],
    staff: [
      "Chooses extraction order by business value and coupling, and treats data ownership and observability as prerequisites, not afterthoughts.",
    ],
  },
];
