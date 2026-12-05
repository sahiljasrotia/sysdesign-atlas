import { Topic } from "@/lib/types";

export const hld: Topic[] = [
  {
    slug: "url-shortener",
    title: "URL Shortener (ID generation across regions)",
    level: "Core",
    minutes: 35,
    summary: "Short codes that never collide: counter ranges leased to every server, regional super-ranges, a keyed shuffle + base62, put-if-absent as a safety net, then a cache-first redirect path, analytics and abuse controls.",
    tags: ["id-generation", "multi-region", "base62", "cache", "read-heavy"],
    askedAt: ["Google", "Amazon", "Microsoft", "Meta"],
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
    title: "Social News Feed (fan-out, celebrities, ranking)",
    level: "Advanced",
    minutes: 35,
    summary: "How a post reaches millions of feeds: fan-out on write step by step, fan-out on read and its tail latency, the hybrid rule for celebrities and inactive users, what the feed cache stores, cursor pagination, the ranking funnel, and what breaks when workers crash, cache shards die or one key gets hot.",
    tags: ["fan-out", "ranking", "timeline", "redis", "pagination"],
    askedAt: ["Meta", "X / Twitter", "LinkedIn", "Amazon"],
    diagram: `Author ─► Post service ─► Posts DB (post_id is time-sortable) + author timeline user_posts:{author}
                     └─► Kafka "post.created" ─► Fan-out workers ─► Graph: followers of author (pages of 1,000)
                                                         └─► ZADD feed:{follower} <time> <post_id>, trim to 800
                                                             (skip celebrities > 100K followers, skip inactive users)
Reader ─► Feed service ─► ZREVRANGE feed:{me} (pushed ids) + pull user_posts:{celeb} for celebs I follow
                       ─► merge → Ranker (light → heavy → rules) → hydrate posts/users (multi-get) → page + cursor`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: post (text, photos, links), follow and unfollow, open the home feed and scroll it, see new posts from people you follow within seconds.",
          "Non-functional: first page in **< 200 ms p99**, feed always available (a slightly stale feed is fine, an error page is not), new posts visible to followers in **seconds**, never show deleted or blocked content.",
          "Numbers: 500M daily users × ~10 feed opens ≈ 5B reads/day ≈ **60K reads/s**, peak ~150K/s. 100M posts/day ≈ **1,200 posts/s**.",
          "The multiplier that drives the design: an average user has ~200 followers, so pushing every post to every follower is 100M × 200 = **20B feed inserts/day ≈ 230K writes/s**. A single celebrity with 50M followers turns one post into 50M writes.",
          "Reads outnumber posts 50:1, so it pays to do work at write time, but only up to the point where one write explodes.",
        ],
      },
      {
        h: "Data model and API",
        items: [
          "**posts**: post_id (Snowflake-style: time + machine + sequence, so ids sort by time), author_id, body, media keys, visibility, created_at, deleted flag. Sharded by post_id; cached in a post cache.",
          "**follows**: two tables, `followers(user → follower_id)` and `following(user → followee_id)`, each sharded by the first column, so \"who follows X\" and \"who does X follow\" are both single-shard scans.",
          "**user_posts:{author}**: a short sorted set of the author's latest post ids (the author timeline). Pull reads use it.",
          "**feed:{user}**: a Redis sorted set of post ids scored by time (or a rank score), capped at ~800 entries. Ids only, never post bodies.",
          "API: `POST /posts` → 201 with post_id. `GET /feed?limit=20&cursor=…` → `{ items: [post, author, counts], next_cursor }`. The cursor is opaque to the client.",
        ],
      },
      {
        h: "Fan-out on write (push), step by step",
        items: [
          "1. Post service writes the post row and appends the id to `user_posts:{author}`, then publishes `post.created {post_id, author_id, ts}` to Kafka (via an outbox so the event isn't lost if the service crashes after the commit).",
          "2. A fan-out worker consumes the event and pages through the author's followers 1,000 at a time.",
          "3. For each page it groups followers by Redis shard and sends one pipeline per shard: `ZADD feed:{f} ts post_id` then `ZREMRANGEBYRANK feed:{f} 0 -801` to keep only the newest 800.",
          "4. It commits the Kafka offset only after every page is written. A crash replays the event; because ZADD of the same member is a no-op, replays are harmless.",
          "Reading is then trivial: `ZREVRANGE feed:{me} 0 19` (one round trip), then hydrate. That's why push gives the fastest reads.",
          "Cost: writes = followers per post, done whether or not those followers ever open the app.",
        ],
      },
      {
        h: "Fan-out on read (pull) and its tail latency",
        items: [
          "At read time: load `following(me)` (say 300 accounts), fetch the latest ids from each `user_posts:{a}` in parallel, k-way merge by time, take the top 20.",
          "Writes are cheap (one append per post) and feeds are always fresh, but every read does ~300 lookups: 60K reads/s × 300 = **18M lookups/s** against the timeline store.",
          "Scatter-gather latency is the **slowest** of the 300 calls. If each call is slow 0.5% of the time, a 300-way read hits at least one slow call 1 − 0.995³⁰⁰ ≈ **78%** of the time, so the median read is as slow as the 99.5th percentile of one call.",
          "Mitigations exist (hedged requests, per-call timeouts that drop stragglers), but they only soften the cost. Pull alone is too slow for a large social graph.",
        ],
      },
      {
        h: "Hybrid: celebrities and inactive users",
        items: [
          "Rule: **push for normal authors, pull for celebrities**. An author above a threshold (e.g. 100K followers, or by measured fan-out cost) is marked celebrity; their posts go only to `user_posts:{celeb}`.",
          "Read = `ZREVRANGE feed:{me}` + pull from the few celebrities I follow (usually under 20) + merge. The scatter is ~20 calls, not 300.",
          "Why it matters: with pure push, one 50M-follower post puts 50M writes in front of everyone else's posts in the fan-out queue. Normal posts wait minutes; the hybrid removes that spike entirely.",
          "**Inactive users**: skip fan-out to anyone not active in ~30 days (often half the follower list). When they come back, build their feed once by pull, store it, and resume pushing.",
          "Edge cases: a user crossing the threshold (switch modes going forward; old pushed entries just age out), and celebrities who follow each other (still a small pull set).",
        ],
      },
      {
        h: "The feed cache: what it stores and why",
        items: [
          "Store **ids and scores only**: ~16 bytes per entry × 800 entries ≈ 13 KB per user. For 300M active users that's ~4 TB of RAM across a Redis cluster: large but normal. Store full posts and it's 50× more.",
          "Ids only also means edits are free and deletes are cheap: you don't rewrite 50M feeds when a post is edited or deleted. Hydration reads the post and drops anything deleted, blocked or no longer visible to this viewer.",
          "Hydration is a batched multi-get: 20 posts + 20 authors + counters from their caches in one or two round trips.",
          "Keep feeds only for active users (TTL of a few weeks). A missing feed is rebuilt by pull, so the cache is a **performance layer**, not the source of truth. Posts DB + follow graph are.",
          "Unfollow: filter at read time (is the author still in my following set?) and let old entries age out. New follow: backfill the followee's last few posts into my feed.",
        ],
      },
      {
        h: "Pagination with cursors",
        items: [
          "Offset pagination (`page 2 = items 20–39`) breaks on a live feed: if 3 new posts arrive between page 1 and page 2, everything shifts down by 3 and the user sees the last 3 posts of page 1 again.",
          "Use a **cursor**: the (score, post_id) of the last item returned. Page 2 is `ZREVRANGEBYSCORE feed:{me} (score -inf LIMIT 20`, so new posts at the top can't shift it; post_id breaks score ties.",
          "New posts that arrived meanwhile are shown with a \"N new posts\" pill at the top, fetched with the opposite cursor (everything newer than my first item).",
          "Ranked feeds aren't sorted by time, so the cursor can't be a timestamp. Store the ranked list for the session (`session:{id} → 200 ranked ids`, TTL ~30 min) and page through that snapshot; re-rank only on pull-to-refresh.",
        ],
      },
      {
        h: "Ranking: the funnel",
        items: [
          "**Candidates** (~500–1,500): pushed ids, pulled celebrity posts, groups, plus recommended posts from accounts you don't follow.",
          "**Light ranker** (cheap model or heuristics) prunes to ~200. **Heavy ranker** scores each candidate: predicted probability of like, comment, share, long dwell, hide or report. Final score = weighted sum chosen by product goals.",
          "**Rules pass**: no more than 2 posts in a row from one author, freshness boosts, integrity demotions, ad slots every N items.",
          "Features come from a feature store (author affinity, post age, engagement so far), precomputed so scoring 200 items takes tens of milliseconds.",
          "Set a **deadline**: if the ranker hasn't answered in ~100 ms, serve the candidates in chronological order. A plain feed beats a spinner.",
        ],
      },
      {
        h: "Failures and their fixes",
        items: [
          "**Fan-out worker crashes mid-follower-list**: the event is replayed; ZADD is idempotent, so followers who already got the post aren't given it twice. A list (`LPUSH`) would duplicate it.",
          "**Fan-out lag**: alert on Kafka consumer lag; partition the topic by author so one author's posts stay ordered; give huge jobs their own lane so they can't block small ones.",
          "**Redis shard lost**: those users' feeds are empty. Detect the miss and rebuild by pull (slower first read, then cached) instead of showing an empty feed. Don't rebuild every user at once from the DB.",
          "**Hot key**: a celebrity posts and millions of readers fetch `user_posts:{celeb}` at the same moment, all on one shard. Replicate hot keys, cache them in each feed server's memory for a second or two, and coalesce identical concurrent requests into one.",
          "**Ranker slow or down**: the deadline fallback above.",
        ],
      },
      {
        h: "Scaling and multi-region",
        items: [
          "Fan-out workers scale horizontally with Kafka partitions; 230K writes/s average is ~25 Redis shards' worth of pipelined writes, with headroom for 3× peaks.",
          "Multi-region: each region keeps its own feed caches. Replicate posts and `post.created` events to every region and run fan-out locally, so a reader's feed is assembled where they are.",
          "Count likes and views asynchronously (Kafka → counters) and read them at hydration; never block the feed on counters.",
          "Separate feed infrastructure (storage, fan-out, serving) from the ranking platform so ML teams can ship models without touching the write path.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Fan-out worker: push a post id into followers' feeds (idempotent, resumable)
const CELEB_FOLLOWERS = 100_000;
const FEED_LEN = 800;

async function onPostCreated(ev: { postId: string; authorId: string; ts: number }) {
  const author = await users.get(ev.authorId);
  if (author.followerCount > CELEB_FOLLOWERS) return; // celebrities are pulled at read time

  let cursor: string | null = null;
  do {
    const page = await graph.followers(ev.authorId, { after: cursor, limit: 1000 });
    const active = page.ids.filter((id) => activity.lastSeenDays(id) <= 30); // skip inactive users
    for (const [shard, ids] of groupByShard(active)) {
      const p = redis.shard(shard).pipeline();
      for (const f of ids) {
        p.zadd(\`feed:\${f}\`, ev.ts, ev.postId);          // same member twice = no-op
        p.zremrangebyrank(\`feed:\${f}\`, 0, -(FEED_LEN + 1)); // keep the newest 800
      }
      await p.exec();
    }
    cursor = page.next;
  } while (cursor);
  // Kafka offset is committed by the consumer only after this returns
}

// Read path: pushed ids + pulled celebrity posts, ranked with a deadline, paged by cursor
async function getFeed(me: string, cursor?: { score: number; id: string }) {
  let ids = await redis.zrevrangebyscore(\`feed:\${me}\`, cursor ? \`(\${cursor.score}\` : "+inf", "-inf", 0, 200);
  if (ids.length === 0 && !cursor) ids = await rebuildByPull(me); // cold or lost cache

  const celebs = await graph.followingCelebrities(me);           // usually < 20
  const pulled = await Promise.all(celebs.map((c) => timelines.latest(c, 20, cursor)));
  const candidates = mergeByTime(ids, ...pulled);

  const ranked = await withDeadline(ranker.rank(me, candidates), 100).catch(() => candidates);
  const posts = (await postCache.multiGet(ranked.slice(0, 20))).filter((p) => p && canSee(me, p));
  const last = posts[posts.length - 1];
  return { items: posts, next_cursor: last && encode({ score: last.ts, id: last.id }) };
}`,
    },
    tradeoffs: [
      ["Push (fan-out on write)", "Most authors; read-heavy feeds", "Write amplification = followers; wasted on inactive users; one celebrity post blocks the queue"],
      ["Pull (fan-out on read)", "Celebrities; tiny products; always-fresh feeds", "~N lookups per read; tail latency = slowest of N"],
      ["Hybrid (push + pull celebrities)", "Large social networks", "Two code paths, a threshold to tune, merge at read time"],
      ["Skip inactive followers", "Follower lists with many dormant accounts", "First read after returning is a pull rebuild"],
      ["Ids-only feed cache", "Always", "Hydration round trip on every read"],
      ["Cursor pagination", "Any live, growing list", "Opaque cursors; ranked feeds need a per-session snapshot"],
      ["Ranker with a deadline + chronological fallback", "Any ML-ranked feed", "Occasionally less relevant pages"],
      ["Local cache + request coalescing for hot keys", "Celebrity timelines, viral posts", "A second or two of staleness"],
    ],
    questions: [
      "A celebrity with 100M followers posts. Walk through what happens with pure push, and how the hybrid changes it.",
      "Why does a pull-based feed have bad p99 latency even when every individual lookup is fast?",
      "How do you choose the celebrity threshold, and what happens when an author crosses it?",
      "What exactly is stored in the feed cache, and how do you handle a post being deleted after it was fanned out to 5M feeds?",
      "A fan-out worker crashes halfway through a follower list. What happens when the event is replayed?",
      "Why do offset-based pages show duplicates on a feed, and how does a cursor fix it? What changes for a ranked feed?",
      "A Redis shard holding 10M users' feeds is lost. What do those users see, and how do you recover?",
      "How do you stop a viral celebrity post from melting the shard that holds their timeline?",
      "Describe the ranking funnel and what you do when the ranker is slow.",
      "How do you add ads and recommended posts from accounts the user doesn't follow?",
    ],
    staff: [
      "Derives the write amplification (posts × followers) and the scatter cost (reads × followees) from the numbers, and uses them to justify the hybrid and the threshold.",
      "Treats the feed cache as a rebuildable performance layer of ids, with deletes, privacy and blocks enforced at hydration time.",
      "Explains tail latency of scatter-gather quantitatively and limits fan-in on the read path.",
      "Designs for idempotent, resumable fan-out, separate lanes for huge jobs, hot-key protection and pull fallback when caches are lost.",
      "Separates retrieval, ranking and serving so each can evolve and degrade independently (ranker deadline, chronological fallback).",
    ],
  },
  {
    slug: "chat-system",
    title: "Real-time Chat / Messaging (WhatsApp, Slack)",
    level: "Advanced",
    minutes: 35,
    summary: "How a message actually travels: WebSocket gateways and a connection registry, per-conversation sequence numbers, acks + retries + dedupe, offline push and sync from lastSeq, multi-device, group fan-out, gateway crashes and reconnect storms, presence.",
    tags: ["websocket", "real-time", "ordering", "delivery", "fan-out"],
    askedAt: ["Meta", "Amazon", "Microsoft", "Slack"],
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
    askedAt: ["Uber", "Lyft", "Grab", "Amazon"],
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
    title: "Video Streaming Platform (YouTube / Netflix)",
    level: "Advanced",
    minutes: 35,
    summary: "From a creator's upload to smooth playback for millions: resumable uploads, transcoding as a DAG of chunk tasks, bitrate ladders, segments and manifests, adaptive bitrate in the player, CDN edges, shields and request collapsing for premieres, the long tail and pre-positioning, view tracking, DRM and the cost of it all.",
    tags: ["cdn", "media", "abr", "transcoding", "pipeline"],
    askedAt: ["Netflix", "Google", "Amazon", "Meta"],
    diagram: `Upload: creator ─► presigned, resumable multipart upload ─► raw bucket ─► orchestrator
   ─► split at keyframes into 30 s chunks ─► DAG: chunk × rendition encode tasks on a worker fleet (retry per task)
   ─► package HLS/DASH: 2–6 s segments per rendition + manifests ─► renditions bucket (the origin) ─► metadata: "published"
Playback: player ─► manifest ─► for each segment: ABR picks a rendition (throughput + buffer) ─► CDN edge
   edge miss ─► regional shield (request collapsing) ─► origin;  popular titles pre-positioned on edges overnight
Player events (start, stalls, position, quality) ─► Kafka ─► views, watch history, QoE dashboards`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: creators upload videos; viewers browse, search and play them on any device and network; resume where they left off; view counts and recommendations.",
          "Non-functional: playback starts in **< 2 s**, rarely freezes (rebuffering is the metric viewers feel most), adapts to bad networks; uploads survive flaky connections; a new upload is watchable within minutes.",
          "Numbers (YouTube-like): 500 hours of video uploaded per minute; each hour of source becomes ~6 renditions; **egress dominates**: 100M concurrent viewers × ~3 Mbps ≈ hundreds of Tbps, which only a CDN can serve.",
          "Two very different pipelines: **write** (upload → transcode → publish, heavy CPU, minutes of latency are fine) and **read** (segment delivery, latency- and bandwidth-critical, served almost entirely from caches).",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /videos` → `{videoId, uploadUrls}` (presigned, one per part); `POST /videos/{id}/complete` starts processing; `GET /videos/{id}` → metadata + status (`uploading → processing → published`).",
          "`GET /videos/{id}/manifest.m3u8` (HLS) or `.mpd` (DASH): lists renditions and their segment URLs; segments are plain HTTP objects, so any CDN can cache them.",
          "Metadata DB: video (owner, title, duration, status), renditions (resolution, bitrate, codec, path), thumbnails, captions. Watch state per user: `(userId, videoId) → position, updatedAt`.",
          "Storage layout: `raw/{videoId}/source`, `renditions/{videoId}/{1080p}/{seg_00042.m4s}`. Objects are immutable, which makes caching trivial.",
        ],
      },
      {
        h: "Upload: resumable, straight to storage",
        items: [
          "Large files (tens of GB) over home or mobile networks: use **multipart / resumable upload** directly to object storage with presigned URLs, so the API servers never carry video bytes.",
          "The client uploads parts in parallel and retries failed parts; on resume it asks which parts are done. A checksum per part catches corruption.",
          "Completion triggers processing through an event (object-created → queue), not a synchronous call.",
          "Keep the original file: re-encoding later with better codecs (AV1) or new resolutions is common.",
        ],
      },
      {
        h: "Transcoding as a DAG of small tasks",
        items: [
          "Encoding a 60-minute 4K file into six renditions on one machine takes many hours, and a crash at 90% starts over.",
          "Split the source at **keyframes** into ~30-second chunks. Each (chunk, rendition) pair is an independent task: 120 chunks × 6 renditions = 720 tasks on a fleet of workers; the job is a **DAG**: split → encode tasks → join/package → publish.",
          "Tasks are small and idempotent (output path is deterministic), so a dead worker costs one task's progress, retried elsewhere. Priority queues let low renditions finish first so the video goes live at 720p while 4K is still encoding.",
          "Other DAG branches run in parallel: thumbnails, audio tracks, captions (speech-to-text), content-safety checks, fingerprinting for copyright.",
        ],
      },
      {
        h: "Renditions, segments and manifests",
        items: [
          "A **bitrate ladder**: e.g. 240p 0.4 Mbps, 360p 0.8, 480p 1.4, 720p 2.8, 1080p 5, 4K 15. **Per-title encoding** tunes the ladder to the content (a cartoon needs far fewer bits than a football match).",
          "Each rendition is cut into **segments** of 2–6 s, aligned across renditions so the player can switch at any segment boundary. CMAF lets HLS and DASH share the same segment files.",
          "Short segments start faster and adapt faster but mean more requests and slightly worse compression; long segments (10 s) delay startup and quality changes.",
          "The **manifest** lists renditions and segments; for VOD it's static and cacheable, for live it's updated every segment.",
        ],
      },
      {
        h: "Adaptive bitrate in the player",
        items: [
          "The player, not the server, decides quality: before each segment it picks a rendition from its **throughput estimate** (smoothed from recent downloads) and its **buffer level** (seconds of video already downloaded).",
          "Start low for a fast first frame, climb as the estimate grows; drop a level when the buffer gets low, before it runs dry. Keep a margin (e.g. use 75% of the estimate) because throughput is noisy.",
          "Pure throughput rules overshoot when bandwidth falls suddenly; buffer-based rules (BBA, BOLA) and hybrids are more stable. A fixed quality freezes on any bad network.",
          "Measure **quality of experience**: time to first frame, rebuffering ratio, average bitrate and switches, and feed it back to tune the ladder and the ABR rules.",
        ],
      },
      {
        h: "CDN: edges, shields and request collapsing",
        items: [
          "Segments are served by CDN **edges** close to viewers; a hit ratio of 95%+ is normal for popular titles. Misses go to a **regional shield** (a second cache tier) and only then to the origin (object storage).",
          "A **premiere** is the dangerous case: hundreds of thousands of players request the same new segments in the same second, and every edge has a cold cache. Without help, each edge forwards every concurrent miss to the origin: a thundering herd.",
          "**Request collapsing** (coalescing): an edge sends one request per object upstream and makes the other requesters wait for that copy. Shields collapse again across edges, so the origin sees a handful of requests per segment.",
          "Also **pre-warm** caches before a scheduled premiere and set long TTLs: segments never change.",
        ],
      },
      {
        h: "The long tail and pre-positioning",
        items: [
          "Popularity is very skewed: the top few thousand titles get most views, but millions of old videos still get some. An edge can't hold everything, so long-tail requests miss.",
          "Tiered caching helps: edges hold the head, regional shields hold a much larger slice, the origin holds everything.",
          "Netflix's **Open Connect** puts cache appliances inside ISPs and fills them overnight with what each region is predicted to watch tomorrow, so most bytes never cross the internet backbone.",
          "Egress from the origin and across providers is the big cost line; every point of hit ratio is money.",
        ],
      },
      {
        h: "Views, watch history and quality signals",
        items: [
          "Players send events (start, heartbeat every ~30 s with position and quality, stall, end) to a collector → Kafka.",
          "**Resume position**: last heartbeat per (user, video) in a key-value store; written at most every few seconds per viewer.",
          "**View counts**: count qualified views (e.g. > 30 s watched), deduped per viewer, aggregated in a stream and reconciled in batch (see the Top-K and ad-click lessons).",
          "QoE data per CDN, ISP, device and rendition drives routing decisions (which CDN to send a viewer to) and ladder tuning.",
        ],
      },
      {
        h: "Cost, DRM and live streaming",
        items: [
          "Storage = source + all renditions; encode rarely-watched videos with fewer renditions (or on demand) and popular ones with expensive codecs (AV1/HEVC) that save egress for years.",
          "**DRM** (Widevine, FairPlay, PlayReady): segments are encrypted; the player fetches a license (key) from a license server after an entitlement check. Keys rotate; the CDN only ever sees encrypted bytes.",
          "**Live**: the encoder produces segments in real time and the manifest updates every segment; latency ≈ segment length × segments buffered (10–30 s). Low-latency HLS/DASH use partial segments (~0.5 s chunks) to get to 2–5 s; WebRTC goes below a second for interactive use.",
          "Live premieres combine all the hard parts: synchronized demand, cold caches and no time to pre-warm.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Player-side adaptive bitrate: pick a rendition before each segment (throughput + buffer hybrid)
const LADDER = [0.4, 0.8, 1.4, 2.8, 5.0]; // Mbps: 240p … 1080p

let estimate = 3;      // Mbps, smoothed throughput
let current = 2;       // start at 480p for a fast first frame

function onSegmentDownloaded(bytes: number, seconds: number) {
  const mbps = (bytes * 8) / 1e6 / seconds;
  estimate = 0.6 * estimate + 0.4 * mbps;          // EWMA: react, but not to every blip
}

function chooseRendition(bufferSec: number, segSec: number): number {
  const safety = bufferSec > 20 ? 1.0 : 0.75;       // big buffer: we can afford to be bold
  let pick = 0;
  LADDER.forEach((rate, i) => { if (rate <= estimate * safety) pick = i; });
  if (bufferSec < segSec * 1.5) pick = Math.min(pick, Math.max(0, current - 1)); // about to run dry: step down
  return (current = pick);
}

// Fetch loop: stay ~30 s ahead, never more
async function fill(player: Player) {
  while (player.buffer < 30) {
    const r = chooseRendition(player.buffer, SEGMENT_SEC);
    const t0 = performance.now();
    const seg = await fetch(manifest.renditions[r].segment(player.nextIndex)); // served by the CDN edge
    const body = await seg.arrayBuffer();
    onSegmentDownloaded(body.byteLength, (performance.now() - t0) / 1000);
    player.append(body);
  }
}`,
    },
    tradeoffs: [
      ["Single-machine transcode", "Tiny videos", "Hours per long video; failure restarts everything"],
      ["Chunked DAG transcode", "Anything long or high volume", "Orchestration, keyframe-aligned splitting"],
      ["Short segments (2–4 s)", "Fast start and adaptation", "More requests, slightly larger files"],
      ["Long segments (10 s)", "Fewer requests", "Slow startup and slow adaptation"],
      ["Throughput-based ABR", "Simple", "Overshoots on sudden drops"],
      ["Buffer-aware / hybrid ABR", "Mobile and variable networks", "Tuning; may climb more slowly"],
      ["Request collapsing + shields", "Premieres, cold caches", "Extra tier and a little latency on misses"],
      ["Pre-positioning in ISPs", "Huge catalogues, predictable demand", "Hardware in partners' networks, prediction"],
      ["Per-title encoding / modern codecs", "Popular titles", "More encode compute up front"],
    ],
    questions: [
      "Design YouTube: upload to playback.",
      "How do you upload a 50 GB file over a flaky connection?",
      "Transcoding a 2-hour 4K movie takes 20 hours. How do you make it minutes?",
      "What is a bitrate ladder, and how long should segments be?",
      "How does the player decide which quality to fetch, and why not just use the highest?",
      "A popular show releases a new episode and 5M people press play at once. What breaks?",
      "How do you raise the CDN hit ratio for a catalogue of 100M videos?",
      "How would you track view counts and resume positions?",
      "How does DRM work end to end?",
      "How would you get live-stream latency under 5 seconds?",
    ],
    staff: [
      "Separates the write pipeline (upload, DAG transcode, publish) from the read path (manifests, segments, CDN).",
      "Makes transcoding a DAG of small idempotent tasks with priorities, so failures are cheap and videos go live early.",
      "Explains ABR as a player decision using throughput and buffer, with QoE metrics to tune it.",
      "Protects the origin with tiered caching, request collapsing and pre-warming, and treats egress as the main cost.",
      "Covers the long tail (pre-positioning), DRM, and the extra constraints of live streaming.",
    ],
  },
  {
    slug: "notification-system",
    title: "Notification System (push, email, SMS at scale)",
    level: "Advanced",
    minutes: 35,
    summary: "How a notification gets from an internal service to a phone exactly once and on time: the pipeline step by step, priority lanes so OTPs never wait behind campaigns, provider rate limits and retries with backoff, failover with circuit breakers, idempotency, preferences and quiet hours, collapsing noisy events, campaign fan-out with a kill switch, and delivery tracking.",
    tags: ["async", "queue", "fan-out", "rate-limit", "idempotency"],
    askedAt: ["Amazon", "Meta", "Uber", "Microsoft"],
    diagram: `Services ─► Notification API (validate, Idempotency-Key, persist) ─► Kafka "notify.requested"
          ─► Router: prefs + opt-outs, quiet hours (user's timezone), frequency caps, collapse window, render template
          ─► lanes: [transactional: OTP, receipts]  [social]  [bulk: campaigns]   (separate queues + worker pools)
          ─► channel workers ─► token bucket per provider ─► APNs / FCM · email (SES) · SMS A ─(circuit breaker)─► SMS B
          ◄── receipts / bounces / invalid tokens ─► status store + suppression lists + analytics
Campaigns: segment ─► expansion jobs (10K users per chunk, by timezone) ─► bulk lane; kill switch checked before every send`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: send push, email, SMS and in-app messages on behalf of internal services; three kinds of traffic: **transactional** (OTP codes, password resets, receipts), **social** (likes, comments, mentions) and **marketing** campaigns.",
          "Non-functional: OTP delivered in **< 5 s p99** even during a campaign; never send the same notification twice; respect opt-outs, quiet hours and legal rules (unsubscribe, consent); survive a provider outage.",
          "Numbers: 1B notifications/day ≈ **12K/s** average; one campaign can add 100M messages in an hour (~28K/s on top). OTPs are a small share by volume but the most urgent.",
          "External limits drive the design: every provider caps throughput (SMS is bought per sender number, push and email have account limits), and every provider sometimes times out, throttles or goes down.",
        ],
      },
      {
        h: "API and data model",
        items: [
          "`POST /notifications { idempotency_key, user_id | segment_id, template_id, params, category, priority }` → 202 with notification_id. The API never calls a provider itself.",
          "**notifications**: id, user, category, template + version, status per channel (`queued → sending → sent → delivered | failed | suppressed`), attempt count, provider message id.",
          "**preferences**: per user and category, which channels are allowed; quiet hours and timezone; locale; marketing consent. **devices**: user → push tokens (platform, app version, last seen).",
          "**templates**: versioned per locale and channel (push title/body, email HTML, 160-char SMS), rendered by the router so workers just send bytes.",
        ],
      },
      {
        h: "The pipeline, step by step",
        items: [
          "1. **API**: validate, look up the idempotency key (seen → return the original id), persist the request, publish to Kafka. Return 202 immediately.",
          "2. **Router** (per user): load preferences; drop channels the user opted out of; if it's quiet hours in the user's timezone and the message isn't urgent, hold it until morning; apply frequency caps; collapse with pending similar events; render the template for each remaining channel.",
          "3. **Lanes**: put each (notification, channel) on the queue for its priority and channel, e.g. `sms.transactional`, `push.social`, `push.bulk`.",
          "4. **Channel worker**: mark the row `sending` with a conditional update (only one worker wins), take a token from the provider's rate limiter, call the provider with our notification id as its idempotency key where supported, then mark `sent` with the provider's message id.",
          "5. **Feedback**: provider receipts, bounces and \"invalid token\" responses update the status, remove dead tokens, add hard-bounced addresses to suppression lists and feed analytics.",
        ],
      },
      {
        h: "Priority lanes: OTPs never wait",
        items: [
          "With one shared queue, a 2M-message SMS promo enqueued at 10:00 puts every OTP requested at 10:01 behind it. At 1,000 SMS/s that's half an hour; users can't log in.",
          "Give each priority its own queue **and** its own worker pool per channel, so a backlog in one lane can't block another.",
          "Lanes alone aren't enough when lanes share a provider's rate limit: reserve part of each provider's budget for transactional traffic (e.g. 30% of SMS throughput), and let bulk use only what's left.",
          "Monitor the **age of the oldest message** per lane, not just queue length: 50K queued social pushes is fine; one OTP waiting 10 s is an incident.",
        ],
      },
      {
        h: "Rate limits, retries and backoff",
        items: [
          "Each provider gets a **token bucket** on our side sized to its limit. Workers wait for a token instead of sending and hoping; this keeps 429s rare.",
          "Classify errors: **transient** (timeout, 5xx, 429) → retry; **permanent** (invalid number, unregistered token, hard bounce) → never retry; fix the data instead.",
          "Retry with **exponential backoff and jitter** (1 s, 2 s, 4 s … ± random) and a cap on attempts; then dead-letter queue + alert. Immediate retries against a throttling provider triple the load and turn a slowdown into an outage.",
          "Respect `Retry-After` when the provider sends it.",
        ],
      },
      {
        h: "Provider failover and circuit breakers",
        items: [
          "Keep a second provider for critical channels (SMS especially). A **circuit breaker** per provider counts consecutive failures; after a threshold it **opens** and traffic goes to the secondary at once instead of each message timing out first.",
          "After a cool-down the breaker goes **half-open**: a few probe messages go to the primary; success closes the breaker, failure re-opens it.",
          "Failover is per channel and per region; the secondary needs enough capacity (and pre-registered sender ids) to carry the full transactional load.",
          "Don't resend to the secondary a message whose primary call timed out with an unknown result unless the content is safe to receive twice (an OTP resend is acceptable; a \"you've been charged\" email twice is not).",
        ],
      },
      {
        h: "Exactly-once (as close as you can get)",
        items: [
          "Duplicates come from three places: the **caller retries** the API after a timeout, Kafka **redelivers** after a consumer crash, and a worker crashes **after** the provider accepted but **before** marking sent.",
          "Caller retries → Idempotency-Key on the API (key → notification id, kept 24 h).",
          "Redelivery → workers move `queued → sending` with a conditional update; the second consumer finds the row already taken and skips.",
          "Crash after send → pass the notification id as the provider's idempotency key where supported (many email APIs, some SMS APIs). Where it isn't, accept a small at-least-once window and keep it short.",
        ],
      },
      {
        h: "Preferences, quiet hours and noise control",
        items: [
          "Check opt-outs and consent at send time in the router, not when the campaign was created: a user who unsubscribed at 09:59 must not get the 10:00 blast.",
          "Quiet hours use the **user's** timezone: hold non-urgent messages until morning; transactional ones (OTP, security alerts) bypass.",
          "**Collapse** bursts: 300 likes on a viral post become one push now (\"Ben liked your post\") and one summary after a short window (\"Ben and 299 others…\"). Key the window by (user, post, event type).",
          "**Frequency caps** per category (e.g. max 3 marketing pushes a day) and an in-app inbox as the durable record, so a skipped push isn't lost information.",
        ],
      },
      {
        h: "Campaigns: fan-out, pacing and the kill switch",
        items: [
          "A campaign targets a segment (\"users in DE who bought in the last 90 days\"). An expansion job pages through the segment in chunks of ~10K users and enqueues each chunk on the bulk lane, scheduled for 10:00 in each user's timezone.",
          "Pace the bulk lane to the provider budget left after reserved transactional capacity; 100M pushes over an hour is ~28K/s, which is a deliberate rate, not \"as fast as possible\".",
          "**Kill switch**: workers check the campaign's status before each send (cached for a second). A wrong link discovered after 2M sends stops within seconds instead of after all 100M.",
          "Dedupe across a user's devices for push, and suppress email to addresses that hard-bounced or complained.",
        ],
      },
      {
        h: "Delivery tracking and operations",
        items: [
          "Every state change is an event on Kafka: requested, suppressed (and why), sent, delivered, opened, clicked, bounced, failed. Analytics and support tools read from there.",
          "**Token hygiene**: APNs/FCM report unregistered tokens; delete them immediately. Otherwise every campaign wastes calls on uninstalled apps, and providers may throttle senders with high invalid rates.",
          "Dashboards per lane and provider: oldest message age, send rate vs limit, error rate by class, breaker state, OTP end-to-end latency. Page on OTP latency and breaker opens.",
          "Workers are stateless; scale them per lane. Partition Kafka by user so one user's notifications stay in order.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Channel worker: claim, rate-limit, send with idempotency, classify errors, back off
const MAX_TRIES = 5;

async function handle(msg: { id: string; channel: "sms" | "push" | "email"; campaignId?: string; tries: number }) {
  if (msg.campaignId && (await campaigns.statusCached(msg.campaignId)) === "cancelled") {
    return db.update("deliveries", { id: msg.id }, { status: "suppressed", reason: "campaign_cancelled" });
  }
  // claim: only one worker moves queued -> sending (protects against redelivery)
  const claimed = await db.exec(
    "UPDATE deliveries SET status='sending', tries=tries+1 WHERE id=? AND status IN ('queued','retry')", [msg.id]);
  if (claimed.rows === 0) return;

  const provider = breakers.pick(msg.channel);          // primary unless its circuit is open
  await limiter.take(provider.name);                    // token bucket sized to the provider's limit
  try {
    const res = await provider.send(render(msg), { idempotencyKey: msg.id });
    breakers.success(provider.name);
    await db.update("deliveries", { id: msg.id }, { status: "sent", providerId: res.id });
  } catch (e: any) {
    breakers.failure(provider.name);
    if (isPermanent(e)) {                               // invalid token / number, hard bounce
      if (e.code === "Unregistered") await devices.deleteToken(e.token);
      return db.update("deliveries", { id: msg.id }, { status: "failed", reason: e.code });
    }
    if (msg.tries + 1 >= MAX_TRIES) return deadLetter(msg, e);
    const base = Math.min(60_000, 1000 * 2 ** msg.tries);
    const delay = e.retryAfterMs ?? base / 2 + Math.random() * base / 2; // backoff + jitter
    await db.update("deliveries", { id: msg.id }, { status: "retry" });
    await queues.publishDelayed(lane(msg), msg, delay);
  }
}`,
    },
    tradeoffs: [
      ["Separate lanes + worker pools per priority", "Any mix of OTPs and bulk traffic", "More queues and pools to run and size"],
      ["Reserved provider capacity for transactional", "Lanes share a provider limit", "Bulk sends slower even when transactional is idle"],
      ["Client-side token bucket", "Every provider with a rate limit", "Must know (and update) each provider's limit"],
      ["Exponential backoff + jitter", "Transient errors, throttling", "Slower recovery of individual messages"],
      ["Secondary provider + circuit breaker", "SMS and other critical channels", "Second contract, sender registration, cost; possible duplicates on unknown results"],
      ["Idempotency key + conditional claim", "Every send path", "Key storage, an extra write per send"],
      ["Collapse windows / digests", "Social events, bursts", "First notification immediate, the rest delayed by the window"],
      ["Quiet hours by user timezone", "Non-urgent messages", "Held queue; campaign takes longer to complete"],
    ],
    questions: [
      "A marketing campaign of 2M SMS starts and OTP logins start failing. Why, and how do you redesign?",
      "Walk through what happens from `POST /notifications` to the phone buzzing.",
      "The SMS provider starts returning 503s. What do your workers do, and how does failover work?",
      "Why are immediate retries dangerous when a provider is throttling you?",
      "Where can duplicate notifications come from, and how do you prevent each kind?",
      "A user unsubscribed one minute before a campaign started. How do you make sure they don't get it?",
      "A post goes viral and gets 10K likes in a minute. What does the author's phone see?",
      "A campaign went out with a broken link. How quickly can you stop it, and how?",
      "How do you handle device tokens of users who uninstalled the app?",
      "What do you monitor, and what pages someone at 3 a.m.?",
    ],
    staff: [
      "Isolates traffic by priority end to end (queues, worker pools and reserved provider capacity) and monitors oldest-message age per lane.",
      "Classifies errors as transient or permanent, retries with backoff, jitter and caps, and uses circuit breakers for provider failover.",
      "Names every source of duplicates (caller retry, redelivery, crash after send) and the specific defence for each.",
      "Enforces preferences, consent, quiet hours and frequency caps at send time, and collapses bursts.",
      "Runs campaigns as paced, timezone-aware, cancellable jobs and keeps token and address hygiene to protect sender reputation.",
    ],
  },
  {
    slug: "payment-system",
    title: "Payment System & Ledger (Stripe-style)",
    level: "Staff+",
    minutes: 40,
    summary: "How money moves without being lost or taken twice: idempotency keys from client to PSP, a guarded payment state machine, what to do when the PSP times out, webhooks that arrive late, twice or out of order, a double-entry ledger written atomically, crash recovery and nightly reconciliation.",
    tags: ["payments", "ledger", "idempotency", "state-machine", "reconciliation"],
    askedAt: ["Stripe", "PayPal", "Amazon", "Uber"],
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
    level: "Advanced",
    minutes: 35,
    summary: "How suggestions appear within one keystroke: a trie that stores the top K completions at every node, the offline pipeline that builds it from query logs, sharding by measured traffic, debouncing and caching that cut requests by two thirds, a streaming path for breaking trends with decay, ranking, and the filters and rollbacks that keep bad suggestions out.",
    tags: ["trie", "search", "low-latency", "streaming", "caching"],
    askedAt: ["Google", "Amazon", "Meta", "LinkedIn"],
    diagram: `Browser: debounce 150 ms, cancel stale requests, cache short prefixes ─► CDN (prefixes of 1–2 chars, TTL minutes)
   ─► Suggest service (in memory) ─► trie shard for this prefix: walk prefix → read precomputed top-K
                                  └► merge trending top-K (Redis, updated every minute) ─► filter blocklist ─► re-rank ─► top 5
Offline (daily): query logs ─► Spark: normalise, count distinct users, decay by age, drop PII/blocked ─► top-K per prefix ─► trie snapshot v42
                 ─► canary 5% of servers ─► health checks ─► whole fleet (or automatic rollback)
Streaming: query events ─► Kafka ─► Flink: per-query counts in 1-min windows, spike vs baseline, exponential decay ─► trending store`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: as the user types, show up to 5–10 completions for the current prefix, ranked by how likely they are to be what the user wants; include fresh trends within minutes.",
          "Non-functional: suggestions must arrive before the next keystroke, so **< 100 ms end to end** and **< 10 ms** on the server; very high availability (an empty box is acceptable, an error is not); no offensive, spammy or private suggestions.",
          "Numbers: 5B searches/day, ~10 keystrokes each. Sending a request on every keystroke would be 50B/day ≈ **580K requests/s**; with debouncing and caching, about a third of that reaches the servers.",
          "The data is small: after filtering, ~100M distinct queries worth suggesting. The whole index fits in memory on each server; the challenge is latency and request volume, not storage.",
        ],
      },
      {
        h: "API and normalisation",
        items: [
          "`GET /suggest?q=new%20yo&locale=en-US&limit=5` → `[{ text: \"new york weather\", score: 0.91 }, …]`. Responses are tiny and cacheable by (prefix, locale).",
          "Normalise before lookup **and** when building: lowercase, Unicode normalisation (NFKC), trim and collapse whitespace, strip punctuation that doesn't matter. \"New  York\" and \"new york\" must hit the same node.",
          "Locale and language select a separate index: prefix \"ma\" means different things in en-US and fr-FR.",
        ],
      },
      {
        h: "The trie with top-K at every node",
        items: [
          "A trie has one node per prefix; walking \"n\" → \"e\" → \"w\" reaches the node for \"new\" in 3 steps, regardless of how many queries exist.",
          "The naive lookup then walks the **whole subtree** under that node to find all completions and sorts them. For a one-letter prefix that's millions of nodes: hundreds of milliseconds.",
          "Fix: **precompute** the best K completions at every node during the build. Each node stores a list like `[(\"news\", 900), (\"netflix\", 850), …]`, computed bottom-up by merging the children's lists and keeping the top K.",
          "Lookup becomes: walk the prefix (O(length)), return the stored list. Microseconds, independent of corpus size.",
          "Memory: compress chains of single-child nodes (radix tree), store query ids rather than strings in the lists, and only keep lists for prefixes that actually get traffic. Alternative layout: a flat key-value table `prefix → top-K` for all prefixes up to ~20 characters.",
        ],
      },
      {
        h: "Building the index offline",
        items: [
          "Daily Spark job over the query logs: normalise, drop queries with PII (emails, phone numbers) and blocked terms, and count **distinct users** per query (not raw hits, so one bot can't vote a thousand times).",
          "Score with recency: e.g. sum over the last 30 days of daily counts × 0.5^(age / 7 days), so last week matters more than last year.",
          "Emit (prefix, query, score) for every prefix of every query, group by prefix, keep the top K with a heap; serialise per shard as a versioned snapshot (v42).",
          "Ship with a **canary**: load v42 on 5% of servers, compare empty-result rate, click-through and latency with v41, then roll to the fleet; roll back automatically if checks fail. Servers keep the previous snapshot in memory for instant rollback.",
        ],
      },
      {
        h: "Serving and sharding",
        items: [
          "Suggest servers hold the index in memory. If one full copy fits (tens of GB), simply **replicate** it on every server and load-balance; no sharding needed.",
          "If it doesn't fit, shard by prefix. Ranges by first letter (a–f, g–m, n–r, s–z) are badly skewed: \"s\", \"w\", \"y\" carry far more traffic. Split ranges by **measured traffic** instead, and give hot shards more replicas.",
          "A request is routed by its first characters to a replica of the right shard; lookup + merge + filter fits in a few milliseconds.",
        ],
      },
      {
        h: "Fewer requests: debounce, cancel, cache",
        items: [
          "**Debounce** in the client: send a request only after ~150 ms without a keystroke. Fast typists pause between words, so a 15-character query sends ~4 requests instead of 15.",
          "**Cancel** in-flight requests when a new keystroke arrives, and ignore responses for prefixes the user has already moved past.",
          "**Cache short prefixes**: 1–2 character prefixes are a small, very hot set. Serve them with `Cache-Control: max-age=300` from the browser cache and the CDN; they barely change minute to minute.",
          "Trade-off: debouncing saves server load but shows suggestions a little later; the debounce delay plus server latency must stay under the typical pause between words.",
        ],
      },
      {
        h: "Freshness: trending queries",
        items: [
          "The daily build can't know that a solar eclipse started 10 minutes ago. Add a **streaming path**: query events → Kafka → Flink counting distinct users per query in 1-minute windows.",
          "Detect spikes against each query's baseline and keep a small **trending top-K per prefix** in Redis, refreshed every minute.",
          "At serving time merge: candidates = trie top-K ∪ trending for this prefix; score = base score + weight × trend score.",
          "Trend scores must **decay** (e.g. halve every 10 minutes). Without decay, yesterday's spike sits at the top of \"s\" long after anyone stops searching for it.",
        ],
      },
      {
        h: "Ranking and personalisation",
        items: [
          "Base ranking: popularity × freshness, per locale and region (\"fo\" → \"football scores\" in the UK, \"fox news\" in the US).",
          "Re-rank the top ~20 candidates with cheap signals: the user's own recent queries, location, device, time of day. Must fit in a couple of milliseconds.",
          "Personal history can live on the client (recent searches shown first) so the server stays cacheable.",
          "Measure with click-through on suggestions and **keystrokes saved**: how much of the query users didn't have to type.",
        ],
      },
      {
        h: "Safety: what must never be suggested",
        items: [
          "Suggestions are the product speaking, so the bar is higher than for search results: no hate, sexual or violent completions, no names paired with crimes, no private data, no spam.",
          "Filter in the offline build **and** apply a blocklist at serving time, so a newly reported phrase disappears in minutes without waiting for a rebuild.",
          "Manipulation: bots search the same phrase thousands of times to push it into suggestions. Counting distinct (logged-in or fingerprinted) users and requiring a minimum number of them defeats most of it.",
          "Legal removals and per-country rules are part of the blocklist service, versioned and audited.",
        ],
      },
      {
        h: "Failures and operations",
        items: [
          "**Bad build** (bug drops a whole subtree): caught by the canary's empty-result rate and rolled back in seconds; without a canary every user sees an empty box for those prefixes.",
          "**Hot prefix** during an event: extra replicas for that shard, CDN caching of the hot short prefixes, request coalescing.",
          "**Overload**: shed load by returning cached or empty suggestions; never let the suggest service slow down the search page itself.",
          "Watch: server p99, request rate vs capacity per shard, empty-result rate, suggestion click-through, trending lag.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Trie with precomputed top-K at every node; trending merged and filtered at serving time
const K = 5;
interface Node { kids: Map<string, Node>; top: [string, number][] }
const node = (): Node => ({ kids: new Map(), top: [] });

function build(scores: Map<string, number>): Node {
  const root = node();
  const ends = new Map<Node, [string, number]>();
  for (const [q, score] of scores) {
    let n = root;
    for (const ch of q) n = n.kids.get(ch) ?? (n.kids.set(ch, node()), n.kids.get(ch)!);
    ends.set(n, [q, score]);
  }
  const fill = (n: Node): [string, number][] => {        // bottom-up: merge children, keep best K
    const all = [...n.kids.values()].flatMap(fill);
    const own = ends.get(n);
    if (own) all.push(own);
    n.top = all.sort((a, b) => b[1] - a[1]).slice(0, K);
    return n.top;
  };
  fill(root);
  return root;
}

function suggest(root: Node, raw: string, trending: Map<string, number>, blocked: Set<string>) {
  const prefix = raw.normalize("NFKC").toLowerCase().replace(/\\s+/g, " ").trimStart();
  let n: Node | undefined = root;
  for (const ch of prefix) { n = n.kids.get(ch); if (!n) break; }   // O(prefix length)
  const cands = new Map(n?.top ?? []);
  for (const [q, t] of trending) if (q.startsWith(prefix)) cands.set(q, (cands.get(q) ?? 0) + t);
  return [...cands].filter(([q]) => !blocked.has(q)).sort((a, b) => b[1] - a[1]).slice(0, K).map(([q]) => q);
}

// Trend score per query, updated every minute: decays unless the spike continues
function updateTrend(trend: Map<string, number>, spikes: Map<string, number>) {
  for (const [q, t] of trend) trend.set(q, t * 0.6);
  for (const [q, extraUsers] of spikes) trend.set(q, (trend.get(q) ?? 0) + 0.4 * extraUsers);
}`,
    },
    tradeoffs: [
      ["Precomputed top-K per node", "Always for typeahead", "Bigger index; rebuild needed to change ranking"],
      ["DFS over the subtree at query time", "Tiny corpora only", "Latency grows with subtree size: short prefixes are slowest"],
      ["Replicate the whole index", "Index fits in memory (common)", "Every server loads every build"],
      ["Shard by measured traffic", "Index too big for one server", "Rebalancing as traffic shifts"],
      ["Client debounce (~150 ms)", "Any typeahead", "Suggestions appear slightly later"],
      ["CDN/browser cache for short prefixes", "1–2 character prefixes", "Minutes of staleness for the hottest prefixes"],
      ["Streaming trending path with decay", "News, events, sports", "Second pipeline to run; spam must be filtered here too"],
      ["Distinct-user counts + serving blocklist", "Any public suggestions", "User identity signal needed; blocklist operations"],
    ],
    questions: [
      "Why store the top K completions at every trie node instead of finding them at query time?",
      "Estimate the request rate if the client sent a request on every keystroke, and how you'd cut it.",
      "How is the index built from query logs, and how do you ship a new version safely?",
      "A solar eclipse starts and everyone types \"so…\". How do suggestions reflect it within minutes?",
      "The eclipse ended yesterday but still tops \"s\". What went wrong?",
      "How would you shard the index, and why is sharding by first letter a bad idea?",
      "Bots search \"free crypto giveaway\" 50,000 times. How do you keep it out of suggestions?",
      "A new build drops every suggestion starting with \"c\". How do you limit the damage?",
      "How do you personalise suggestions without making responses uncacheable?",
      "How do you measure whether suggestions are good?",
    ],
    staff: [
      "Separates the offline build (logs → scored top-K per prefix → versioned snapshot) from the in-memory serving path and the streaming trending path.",
      "Quantifies request volume and shows how debounce, cancellation and short-prefix caching cut it before adding servers.",
      "Shards (or replicates) based on measured traffic and plans for hot prefixes during events.",
      "Treats suggestion safety as a first-class requirement: distinct-user counting, offline filters and a serving-time blocklist.",
      "Ships index builds with canaries, health metrics and instant rollback to the previous snapshot.",
    ],
  },
  {
    slug: "web-crawler",
    title: "Distributed Web Crawler",
    level: "Advanced",
    minutes: 35,
    summary: "How to fetch a billion pages a week without hurting anyone: the crawl loop step by step, a URL frontier with priority queues in front and one polite queue per host behind, robots.txt, async DNS and fetching, URL normalisation and a seen-set (exact or Bloom), SimHash for near-duplicate content, crawler traps, partitioning by host, and recrawling by change rate.",
    tags: ["crawler", "bloom-filter", "queue", "politeness", "simhash"],
    askedAt: ["Google", "Meta", "Amazon", "OpenAI"],
    diagram: `Seeds ─► URL frontier: front queues by priority ─► back queues, one per host, + heap of "next allowed time"
        ─► fetchers (async I/O, thousands of connections) ─► DNS cache ─► robots.txt cache (per host, 24 h)
        ─► page store (S3: raw HTML, compressed) + metadata (URL, fetch time, status, checksum, SimHash)
        ─► content dedupe: exact checksum + SimHash (near-duplicates) ─► parser: extract links
        ─► normalise URLs ─► trap filters (depth, per-host budget, patterns) ─► seen-URL set (sharded / Bloom) ─► frontier
Partition by hash(host) across crawler nodes; links for other hosts are batched to their owner node
Recrawl scheduler: revisit interval per page from its observed change rate and importance`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: start from seed URLs, discover pages by following links, download and store their content for indexing, and revisit pages to keep copies fresh.",
          "Non-functional: **polite** (never overload a site, obey robots.txt), **robust** (malformed HTML, slow servers, traps, spam), **scalable** to billions of pages, and **efficient** (don't fetch the same page or the same content twice).",
          "Numbers: 1B pages/week ≈ **1,650 pages/s**. At ~100 KB per page that's ~165 MB/s (≈1.3 Gbit/s) of downloads and ~100 TB of raw HTML per crawl before compression.",
          "The URL space is far larger than the page count: 10B+ known URLs to remember, most never worth fetching.",
        ],
      },
      {
        h: "The crawl loop, step by step",
        items: [
          "1. **Pick** a URL from the frontier that's allowed to be fetched now (its host's politeness delay has passed).",
          "2. **Resolve** the host via the DNS cache; **check** robots.txt for that host (cached) and skip disallowed paths.",
          "3. **Fetch** with a timeout and size limit; follow a bounded number of redirects; on recrawl send `If-Modified-Since` / `If-None-Match` so unchanged pages cost a 304.",
          "4. **Store** the raw page and metadata; compute a checksum and a SimHash; drop exact and near-duplicates.",
          "5. **Parse** links, **normalise** them, filter traps, check the **seen-URL set**, and add new URLs to the frontier with a priority.",
          "Every stage is a separate pool connected by queues, so slow DNS or a slow parser doesn't idle the fetchers.",
        ],
      },
      {
        h: "The URL frontier: priority in front, politeness behind",
        items: [
          "**Front queues** (e.g. 10) hold URLs by priority: page importance (link-based score), host quality, freshness need. A selector pulls from them with a bias towards high priority.",
          "**Back queues**: one per host, each holding only that host's URLs. A router moves URLs from front queues into the right back queue, creating one when a host appears.",
          "A **min-heap** keyed by each host's *next allowed fetch time* decides which back queue a fetcher thread serves next. After a fetch, that host's next time = now + delay.",
          "This is the Mercator design: priority decides *what* gets crawled, back queues decide *when*, and no host is ever hit by two threads at once.",
          "The frontier is far larger than memory: keep queue heads in memory and spill the rest to disk (or a log like Kafka), checkpointed so a restart resumes.",
        ],
      },
      {
        h: "Politeness and robots.txt",
        items: [
          "Fetch `robots.txt` before the first page of a host and cache it (~24 h). Obey `Disallow` rules and `Crawl-delay`; identify the crawler in the User-Agent with a contact URL.",
          "Default to **one connection per host** and a delay between requests, e.g. several times the last response time, so a slow (small) server automatically gets fewer requests.",
          "Back off on 429/503 and on rising latency; a small site that's hammered will block you, and your crawler loses that site entirely.",
          "Limit per **IP** as well as per host: thousands of small sites on one shared hosting server are one machine.",
        ],
      },
      {
        h: "DNS and fetching at scale",
        items: [
          "DNS is a hidden bottleneck: standard resolvers are synchronous and can take 10–200 ms (seconds on a miss). At 1,650 pages/s, waiting on DNS idles most fetch threads.",
          "Run a local caching resolver and an **async** DNS client; prefetch DNS for hosts that are about to come up in the frontier.",
          "Fetch with async I/O (epoll): one machine can keep thousands of connections open. Enforce timeouts, maximum body size and content-type filters.",
          "Compress and batch writes to object storage; keep metadata (URL, status, time, checksum, SimHash, outlinks) in a wide-column store for the indexer.",
        ],
      },
      {
        h: "URL normalisation and the seen-set",
        items: [
          "One page has many spellings: `HTTP://Example.com:80/a/./b?utm_source=x#top` and `http://example.com/a/b`. Normalise: lowercase scheme and host, drop default ports and fragments, resolve `.`/`..`, sort query parameters, strip tracking and session parameters.",
          "Without it, session ids alone create unlimited \"new\" URLs for the same page, and the crawler fetches the same content again and again.",
          "**Seen-set**: 10B URLs × an 8-byte hash = 80 GB (more with overhead), sharded by host on the frontier nodes.",
          "A **Bloom filter** cuts that to ~12 GB at a 1% false-positive rate (10 bits per URL). A false positive means a never-seen URL is skipped: an acceptable small loss, never a duplicate fetch.",
        ],
      },
      {
        h: "Content dedupe: exact and near-duplicates",
        items: [
          "About a quarter to a third of the web is duplicated: mirrors, syndicated articles, printer views, the same product under many URLs.",
          "**Exact**: a checksum (e.g. SHA-256) of the normalised content; seen before → don't store or parse again.",
          "**Near-duplicate**: SimHash produces a 64-bit fingerprint where similar documents differ in few bits. Two pages within Hamming distance ≤ 3 are treated as duplicates. Finding neighbours quickly uses several tables keyed by different slices of the fingerprint.",
          "Hosts that are mostly duplicates (mirrors) get their priority lowered so they stop consuming crawl budget.",
        ],
      },
      {
        h: "Crawler traps and budgets",
        items: [
          "**Traps** generate unlimited URLs: calendars with \"next month\" forever, faceted search with every filter combination, ever-deeper relative links, session ids in paths.",
          "Defences: maximum URL length and path depth, a **crawl budget per host** proportional to its importance, detection of repeating path segments, and sampling of URL patterns that differ only in a parameter.",
          "Without a budget a single trap site can fill the frontier with millions of worthless URLs and quietly eat a share of every fetcher.",
          "Spam and low-quality sites get a lower priority from link-based scores, so they're reached last.",
        ],
      },
      {
        h: "Distributing the crawl",
        items: [
          "Partition **by host** (consistent hashing of the hostname) across crawler nodes. Each node owns its hosts' back queues, robots cache and politeness, so no coordination is needed per fetch.",
          "Links to hosts owned by other nodes are batched and sent to the owner every few seconds; the owner checks its seen-set and enqueues.",
          "Node failure: its host ranges move to other nodes, which reload the frontier for those hosts from the checkpointed queue log.",
          "Geography: place crawler nodes near the sites they crawl (by region) to cut latency and cross-ocean bandwidth.",
        ],
      },
      {
        h: "Recrawling and freshness",
        items: [
          "Pages change at very different rates: a news front page every few minutes, an archived article never. Revisiting everything on one schedule wastes fetches and still leaves fast-changing pages stale.",
          "Estimate each page's change rate from history (changes seen / visits) and schedule its next visit accordingly: shorten the interval when it changed, lengthen it when it didn't, weighted by importance.",
          "Use cheap signals: sitemaps with `lastmod`, RSS/Atom feeds, conditional GETs (304 Not Modified costs almost nothing).",
          "Split the fetch budget between **discovery** (new URLs) and **refresh** (known URLs), and measure freshness as the share of important pages whose stored copy matches the live page.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Mercator-style frontier: priority front queues, one back queue per host, heap by next allowed time
class Frontier {
  private front: string[][] = Array.from({ length: 10 }, () => []);   // 0 = highest priority
  private back = new Map<string, string[]>();                          // host -> its URLs
  private ready = new MinHeap<{ host: string; at: number }>((a, b) => a.at - b.at);

  add(url: string, priority: number) { this.front[priority].push(url); }

  private refill() {                                                   // move URLs to their host's back queue
    for (const q of this.front) while (q.length) {
      const url = q.shift()!, host = new URL(url).hostname;
      if (!this.back.has(host)) { this.back.set(host, []); this.ready.push({ host, at: Date.now() }); }
      this.back.get(host)!.push(url);
      if (this.back.size > 3 * FETCHER_THREADS) return;
    }
  }

  async next(): Promise<{ url: string; done: (ms: number, status: number) => void }> {
    this.refill();
    const { host, at } = this.ready.pop()!;                            // host whose turn comes first
    if (at > Date.now()) await sleep(at - Date.now());
    const url = this.back.get(host)!.shift()!;
    return {
      url,
      done: (ms, status) => {                                         // politeness: slower or failing hosts wait longer
        const delay = Math.max(robots.crawlDelayMs(host), 10 * ms) * (status === 429 || status >= 500 ? 4 : 1);
        if (this.back.get(host)!.length) this.ready.push({ host, at: Date.now() + delay });
        else this.back.delete(host);
      },
    };
  }
}

function normalise(raw: string, base: string): string | null {
  const u = new URL(raw, base);
  if (!/^https?:$/.test(u.protocol)) return null;
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  for (const p of [...u.searchParams.keys()]) if (/^(utm_|sessionid|sid|ref$)/i.test(p)) u.searchParams.delete(p);
  u.searchParams.sort();
  return u.toString();
}`,
    },
    tradeoffs: [
      ["Per-host back queues + delay heap", "Any crawler that touches other people's sites", "More queues and bookkeeping; a slow host limits its own throughput"],
      ["Priority front queues", "Limited budget, uneven page value", "Needs an importance score; low-priority pages may wait a long time"],
      ["Exact seen-set (hashes)", "Correctness matters more than memory", "~80 GB+ for 10B URLs, sharded"],
      ["Bloom filter seen-set", "Memory-bound crawls", "~1% of new URLs silently skipped"],
      ["SimHash near-dup detection", "The open web", "Extra CPU per page; threshold tuning"],
      ["Per-host crawl budget + depth limit", "Any site you don't trust", "May miss deep pages on legitimate large sites"],
      ["Partition by host", "Distributed crawl", "Cross-node link forwarding; huge hosts may need sub-partitioning"],
      ["Adaptive recrawl by change rate", "Freshness with a fixed budget", "Needs per-page history; new pages start with a guess"],
    ],
    questions: [
      "How many pages per second do you need to crawl 1B pages a week, and what bandwidth does that take?",
      "Walk through the crawl loop for one URL.",
      "How does the frontier guarantee you never hit one site with many requests at once while still crawling important pages first?",
      "Why is DNS a bottleneck for crawlers, and how do you fix it?",
      "How do you store the set of 10B URLs you've already seen? What does a Bloom filter trade away?",
      "Two different URLs return the same article. How do you detect it? What about almost the same article?",
      "What's a crawler trap? Give three examples and your defences.",
      "How do you split the crawl across 100 machines, and what happens when one dies?",
      "How do you decide how often to revisit a page?",
      "A small site owner complains your crawler took their site down. What went wrong and what do you change?",
    ],
    staff: [
      "Derives throughput, bandwidth and storage from the target, and sizes the seen-set (exact vs Bloom) explicitly.",
      "Designs the frontier with separate priority and politeness layers, and per-host plus per-IP limits that adapt to server responses.",
      "Normalises URLs and dedupes both URLs and content (checksum + SimHash) to stop wasting budget.",
      "Defends against traps with depth limits, per-host budgets and pattern detection, and lowers priority for spam and mirrors.",
      "Partitions by host for coordination-free politeness, checkpoints the frontier, and schedules recrawls by observed change rate.",
    ],
  },
  {
    slug: "job-scheduler",
    title: "Distributed Job Scheduler",
    level: "Advanced",
    minutes: 35,
    summary: "Run millions of one-off and cron jobs on time, exactly when they're due and (effectively) once: time-bucketed storage instead of table scans, a two-tier dispatcher, shard ownership with leases and fencing tokens, worker claims with leases and heartbeats, idempotent handlers, retries with backoff and a DLQ, recurring jobs and misfires, the top-of-the-hour herd, and fairness between tenants.",
    tags: ["scheduler", "leases", "fencing", "queue", "idempotency"],
    askedAt: ["Amazon", "Google", "Uber", "Airbnb"],
    diagram: `Job API ─► Jobs DB (definitions) + Executions table, partitioned by due-time bucket (minute) and shard
Dispatchers: each owns shards via an etcd lease (with a fencing token)
   every second: load executions due in the next minutes into an in-memory timing wheel
   at due time: mark QUEUED (conditional, token-checked) ─► work queue (per priority / tenant)
Workers: claim (QUEUED → RUNNING, lease_until = now + 30 s) ─► heartbeat extends the lease ─► run idempotent handler
   ─► mark DONE (conditional on owner) | failure ─► retry at now + backoff·jitter | after N attempts ─► DLQ
Sweeper: RUNNING with expired lease ─► back to QUEUED (attempt + 1)
Recurring jobs: next execution created from the cron expression; misfire policy after outages`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: create **one-off** jobs (\"run at 09:00 tomorrow\") and **recurring** jobs (cron: \"every day at 02:00 Europe/London\"), with a payload, timeout and retry policy; cancel, pause and update them; see each run's status and history.",
          "Non-functional: **on time** (start within ~1–2 s of the due time), **never lost** (a job that was accepted always runs), **no duplicate side effects**, multi-tenant and highly available.",
          "Numbers: 10M stored jobs, 100M executions/day ≈ **1,150/s** on average. Cron alignment makes it spiky: \"0 * * * *\" and midnight jobs can push **20–50×** that in the first seconds of an hour.",
          "Durations range from milliseconds (send an email) to hours (nightly report), so the design can't assume a job finishes before something else goes wrong.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /jobs {schedule: cron | runAt, timezone, payload, timeoutSec, maxAttempts, retryPolicy, idempotencyKey, tenant}` → `jobId`; `PATCH /jobs/{id}` (pause / update), `DELETE /jobs/{id}`, `GET /jobs/{id}/runs`.",
          "Split the **definition** (`jobs`: schedule, payload, policy) from each **execution** (`executions`: jobId, dueAt, status, attempt, ownerWorker, leaseUntil, fenceToken, startedAt, result).",
          "Execution id = **`jobId + scheduled time`** (e.g. `job42@2026-12-05T02:00Z`). It's deterministic, so creating the same execution twice is a no-op and handlers can use it as their idempotency key.",
          "Status machine: `PENDING → QUEUED → RUNNING → DONE`, plus `RETRY_WAIT`, `FAILED → DLQ` and `CANCELLED`. Every transition is a **conditional update** on the expected current status.",
          "Executions are partitioned by **due-time bucket** (minute) and shard: `PK = (shard, bucket)`, sorted by dueAt. History moves to cheaper storage after a retention window.",
        ],
      },
      {
        h: "Finding due jobs without scanning",
        items: [
          "Naive: `SELECT … WHERE next_run_at <= now()` every second. On a 10M-row table it becomes an index range scan that grows with the table and fights with writes; with millions of jobs a pass takes seconds and jobs start late.",
          "**Time buckets**: the dispatcher reads exactly one small partition per shard per second, `(shard, bucket = current minute)`, filtered by dueAt ≤ now. Cost depends on how many jobs are due now, not on how many are stored.",
          "Alternative stores: a Redis sorted set per shard (`ZADD due score=dueAt`, then atomically pop `ZRANGEBYSCORE -inf now`), or Cassandra/DynamoDB partitions per bucket. Keep the durable copy in the database either way.",
          "Far-future jobs (next year) only live in the database; nothing touches them until their bucket comes up.",
        ],
      },
      {
        h: "Two tiers: durable store and an in-memory timing wheel",
        items: [
          "Tier 1 (durable): the executions table, the source of truth.",
          "Tier 2 (fast): every few seconds each dispatcher **preloads** executions due in the next N minutes from its shards into a **hierarchical timing wheel** (slots per second, per minute). At each tick it fires the slot: no database query at due time.",
          "Firing = conditional update `PENDING → QUEUED` plus a message on the work queue. If the dispatcher crashes, nothing is lost: the rows are still PENDING and the next owner reloads them.",
          "Jobs created for the near future (inside the preload window) are added to both the table and the owning dispatcher's wheel, so they aren't missed until the next reload.",
        ],
      },
      {
        h: "Who dispatches which shard: leases and fencing tokens",
        items: [
          "Split executions into e.g. **256 shards** by hash(jobId). Each dispatcher takes ownership of some shards through a **lease** in etcd/ZooKeeper (renewed every second, expires after ~3–10 s).",
          "When a dispatcher dies, its leases expire and another node takes the shards over, reloading their due executions. Late, but not lost.",
          "The danger is a **zombie**: a dispatcher pauses (long GC, VM freeze, network partition), its lease expires, a new owner takes over, then the old one wakes up still believing it's the owner and fires its preloaded wheel again.",
          "Fix with a **fencing token**: every lease grant gets a higher number. Each write carries it (`UPDATE … SET status='QUEUED' WHERE id=? AND shard_token <= :token`), and the store rejects writes with a lower token. The zombie's writes fail and it steps down.",
        ],
      },
      {
        h: "Claiming and running a job: leases and heartbeats",
        items: [
          "Workers pull from the queue and **claim** with a conditional update: `QUEUED → RUNNING, owner = me, leaseUntil = now + 30 s` where status is still QUEUED. Only one claim wins, so duplicate queue messages are harmless.",
          "While running, the worker **heartbeats**: it extends `leaseUntil` every ~10 s. Long jobs keep their lease as long as the worker is alive.",
          "A **sweeper** looks for RUNNING executions with an expired lease (the worker crashed or hung) and puts them back to QUEUED with attempt + 1. Without leases, a crashed worker's job would stay RUNNING forever: silently lost.",
          "A lease shorter than the job with no heartbeat is a classic bug: the sweeper re-queues a job that is still running, a second worker starts it, and both finish.",
          "Completion is conditional too: `RUNNING → DONE where owner = me`. A worker that lost its lease can't overwrite the newer attempt's state.",
        ],
      },
      {
        h: "At-least-once, so handlers must be idempotent",
        items: [
          "Every recovery path (lease expiry, redelivered message, dispatcher failover) can run a job twice. Exactly-once *execution* isn't possible across crashes; exactly-once *effect* is.",
          "Pass the execution id to the handler as its **idempotency key**. The downstream API (payments, email) or the handler's own table records processed keys and ignores repeats.",
          "Make side effects transactional where possible: write the result and \"processed key\" in the same transaction, or use the outbox pattern for messages.",
          "Long jobs should checkpoint progress (\"rows 0–2M done\") so a retry resumes rather than restarts.",
        ],
      },
      {
        h: "Retries, backoff, timeouts and the DLQ",
        items: [
          "Classify failures: **retriable** (timeout, 503, lock conflict) vs **permanent** (bad payload, 4xx). Only retry the first kind.",
          "Retry with **exponential backoff and jitter**: `delay = min(cap, base·2^attempt) × random(0.5, 1.5)`, stored as `RETRY_WAIT` with a new dueAt so the normal dispatch path picks it up.",
          "Retrying immediately turns a downstream outage into a **retry storm**: failing jobs take every worker slot, healthy jobs queue behind them, and the recovering downstream is hit with full force.",
          "After `maxAttempts`, move the execution to a **dead-letter queue** with its error, alert the owner, and offer a replay button once the cause is fixed.",
          "Enforce a **hard timeout** per job (kill the worker process or container), and stop scheduling a job whose last N runs all failed (circuit breaker per job or per downstream).",
        ],
      },
      {
        h: "Recurring jobs, misfires and time zones",
        items: [
          "For each cron job, keep `nextRunAt` and create the next execution when the current one is created (\"fixed rate\") or when it finishes (\"fixed delay\"). Creating it ahead keeps the schedule independent of run time.",
          "**Overlap policy**: if the 02:00 run is still going at 03:00, then allow, skip, or queue the new run. Most reports want \"skip\"; most syncs want \"queue\".",
          "**Misfire policy** after an outage: a job due every 5 minutes missed 12 runs. **Run all** (12 back-to-back runs, often a burst nobody wants), **run once** (one catch-up run: usual default), or **skip** to the next scheduled time.",
          "Store schedules with a **time zone** and compute next runs in it: on DST days 02:30 local happens twice or not at all, so define what happens (run once, at the first occurrence).",
        ],
      },
      {
        h: "The top-of-the-hour herd and fairness",
        items: [
          "People write `0 * * * *` and `0 0 * * *`, so a large share of all jobs is due in the same second. Capacity sized for the average leaves those jobs waiting minutes.",
          "**Spread** jobs that don't need an exact time: let users mark a window (\"sometime in the first 10 minutes\") or hash the job id into an offset (Jenkins' `H` syntax). Preload the wheel early and pre-scale workers before known peaks.",
          "**Fairness**: one tenant enqueuing 1M jobs mustn't starve the others. Use per-tenant queues with **weighted round-robin** and per-tenant concurrency limits instead of one FIFO.",
          "Separate **priority classes** (latency-critical vs batch) onto separate queues and worker pools so a nightly batch never delays a 30-second reminder.",
        ],
      },
      {
        h: "Operating it",
        items: [
          "Key metric: **schedule lag** (actual start − dueAt) p50/p99 per tenant and priority. Also queue depth, lease expiries per minute, retry rate, DLQ size, and dispatcher failovers.",
          "Controls: pause/resume a job or tenant, a kill switch per job type, manual trigger, replay from DLQ, backfill a time range.",
          "Multi-region: give each job a home region (its shard owners live there); fail shards over to another region with the same lease + fencing rules.",
          "Multi-step processes (charge → ship → email, with compensation on failure) belong in a **durable workflow engine** (Temporal, Step Functions), which persists every step. The scheduler just starts the workflow.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Claim, heartbeat and complete with conditional updates (SQL-ish pseudocode)
async function claim(execId: string, me: string): Promise<boolean> {
  const n = await db.exec(
    \`UPDATE executions SET status='RUNNING', owner=?, lease_until=now() + interval '30 seconds',
            attempt = attempt + 1, started_at = now()
      WHERE id=? AND status='QUEUED'\`, [me, execId]);
  return n === 1;                       // false: someone else already claimed it
}

async function run(execId: string, me: string, handler: (key: string) => Promise<void>) {
  if (!(await claim(execId, me))) return;          // duplicate message, ignore
  const hb = setInterval(() => db.exec(            // heartbeat keeps the lease alive
    \`UPDATE executions SET lease_until = now() + interval '30 seconds'
      WHERE id=? AND owner=? AND status='RUNNING'\`, [execId, me]), 10_000);
  try {
    await handler(execId);                          // execId doubles as the idempotency key
    await db.exec(\`UPDATE executions SET status='DONE' WHERE id=? AND owner=?\`, [execId, me]);
  } catch (e) {
    const { attempt, maxAttempts } = await db.get(execId);
    if (!isRetriable(e) || attempt >= maxAttempts) await moveToDlq(execId, e);
    else {
      const delay = Math.min(600, 2 ** attempt) * (0.5 + Math.random()); // backoff + jitter
      await db.exec(\`UPDATE executions SET status='RETRY_WAIT', due_at = now() + ? * interval '1 second'
                     WHERE id=? AND owner=?\`, [delay, execId, me]);
    }
  } finally { clearInterval(hb); }
}

// Sweeper: give crashed workers' jobs back to the queue
setInterval(() => db.exec(
  \`UPDATE executions SET status='QUEUED', owner=NULL
    WHERE status='RUNNING' AND lease_until < now()\`), 5_000);`,
    },
    tradeoffs: [
      ["Time-bucketed partitions", "Millions of stored jobs", "Bucket size tuning; jobs moved between buckets on reschedule"],
      ["Table scan for due jobs", "Thousands of jobs", "Cost grows with table size; late jobs at scale"],
      ["In-memory timing wheel (preload)", "Second-level accuracy", "Must handle jobs created inside the preload window"],
      ["Shard leases + fencing tokens", "Several dispatchers", "Needs a coordination service and token checks on every write"],
      ["Worker lease + heartbeat", "Jobs of any length", "Heartbeat traffic; lease length vs recovery time"],
      ["At-least-once + idempotent handlers", "Any side effect", "Every handler needs a dedupe key"],
      ["Backoff + jitter + DLQ", "Unreliable downstreams", "Slower recovery for genuinely transient errors"],
      ["Per-tenant fair queues", "Multi-tenant platforms", "More queues; a busy tenant drains slower"],
      ["Workflow engine (Temporal)", "Multi-step processes with compensation", "Another system to run; deterministic workflow code"],
    ],
    questions: [
      "Estimate executions per second on average and at the top of the hour for 100M runs/day.",
      "Why does `WHERE next_run_at <= now()` stop working at scale, and what replaces it?",
      "Walk through what happens between a job's due time and its handler starting.",
      "How do you make sure two dispatchers never fire the same shard? What if one pauses for 20 seconds?",
      "A worker crashes mid-job. How is the job recovered, and how long does it take?",
      "A 40-minute job keeps being started twice. What's the bug?",
      "Why can't you guarantee exactly-once execution, and how do you get exactly-once effects?",
      "The payment API is down for 15 minutes. What do your retries do to it, and to other tenants?",
      "The scheduler was down for an hour. What happens to a job that runs every 5 minutes?",
      "One customer schedules 2M jobs for midnight. How do you keep everyone else on time?",
    ],
    staff: [
      "Separates job definitions from executions with deterministic execution ids, and models every transition as a conditional update.",
      "Finds due work via time buckets and a preloaded timing wheel, so cost tracks due jobs, not stored jobs.",
      "Uses shard leases with fencing tokens for dispatchers and leases with heartbeats for workers, and explains the zombie and the too-short-lease failures.",
      "States the delivery guarantee (at-least-once) and pushes exactly-once effects into idempotent handlers.",
      "Plans for retry storms, misfires, DST, top-of-hour herds and noisy tenants, and measures schedule lag per tenant.",
    ],
  },
  {
    slug: "collaborative-editor",
    title: "Collaborative Document Editor (Google Docs)",
    level: "Staff+",
    minutes: 35,
    summary: "Many people typing in the same document at once and every screen ending up identical: why saving whole documents loses edits, how operational transformation fixes concurrent positions, how CRDTs avoid transformation with unique ids, one session server per document, op logs and snapshots, offline editing, presence, and serving thousands of viewers.",
    tags: ["ot", "crdt", "real-time", "websocket", "consistency"],
    askedAt: ["Google", "Microsoft", "Atlassian", "Figma"],
    diagram: `Editors ◄─WebSocket─► gateway (route by docId) ─► doc session server (one owner per doc, holds an etcd lease)
   client: apply locally at once ─► send {ops, baseRev} (one batch in flight) ─► transform incoming ops vs own pending ops
   server: transform op against ops since baseRev ─► append to op log (durable) ─► ack sender, broadcast to others
Op log (docId, rev) ─► snapshot every N ops ─► open doc = snapshot + tail; history = named versions
Presence (cursors, selections): in memory on the session server, sent with ops, never persisted
Viewers (read-only, thousands) ◄─ pub/sub topic per doc ◄─ session server publishes each op once`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: create and open documents; many people edit at the same time and see each other's changes and cursors within ~100–300 ms; work offline and merge on reconnect; version history; comments and sharing permissions.",
          "Non-functional: **every copy converges** to the same text; no acknowledged keystroke is ever lost; typing feels instant (edits apply locally before the network); a document opens in well under a second.",
          "Scale: ~100M documents, a few million open at once; most have 1–3 editors, a few have hundreds of editors or thousands of viewers. Each typist produces ~5–10 ops/s.",
          "The hard part isn't volume (a typed character is tiny), it's **concurrency**: two people editing the same paragraph from different network distances.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "Open: `GET /docs/{id}` → `{snapshot, rev}` plus the ops since the snapshot; then a **WebSocket** to the document's session server.",
          "Edit messages: client → server `{ops: [insert(pos, text) | delete(pos, len) | format(...)], baseRev}`; server → clients `{ops, rev, author}`. The sender treats its own op coming back as the acknowledgement.",
          "Storage: an **op log** keyed `(docId, rev)` (append-only, the source of truth), **snapshots** `(docId, rev) → document` every N ops, and named versions for history.",
          "Presence `{userId, cursor, selection}` travels on the same socket but is ephemeral: not in the op log, not in any database.",
        ],
      },
      {
        h: "Why saving whole documents (or locking) fails",
        items: [
          "Autosaving the full text and keeping the last write: Ana saves a copy that doesn't contain Ben's last sentence, and Ben's sentence is gone. **Last write wins** loses concurrent edits by design.",
          "Replacing a client's screen with the newest saved copy throws away whatever that person typed since their last save.",
          "Locking (one editor at a time, or per paragraph) is safe but not collaborative: people wait, and a lock held by a closed laptop has to expire.",
          "So send **operations** (small, describe intent: \"insert 'x' after position 12\") and merge them. The next question is what \"position 12\" means when the text under it is changing.",
        ],
      },
      {
        h: "Operational transformation, step by step",
        items: [
          "Text \"abc\". Ana inserts \"X\" at 1 (→ \"aXbc\"); at the same moment Ben deletes position 2, the \"c\" (→ \"ab\"). Applied naively, Ana's screen deletes position 2 of \"aXbc\", which is \"b\", not \"c\". The copies diverge forever.",
          "**Transform** each op against the concurrent one: Ben's delete(2) is transformed past Ana's insert(1) → delete(3). Ana's insert(1) is unaffected by a delete after it. Both screens end with \"aXb\".",
          "With a central server: every op carries `baseRev`. The server transforms an incoming op against all ops since `baseRev`, assigns the next rev, logs and broadcasts it. A client keeps its **unacknowledged ops** and transforms each incoming remote op against them (and them against it).",
          "Keep **one batch in flight** per client: while waiting for the ack, new keystrokes collect in a buffer and go out together. This is the Jupiter / Google Wave model; with a single ordering server, only simple transform rules are needed (ties broken by user id).",
        ],
      },
      {
        h: "CRDTs: no transformation, unique ids instead",
        items: [
          "A sequence CRDT (RGA, YATA in Yjs, Automerge) gives **every character a unique id** (author, counter). An insert says \"put 'x' after character id A7\", not \"at position 12\", so it means the same thing on every replica.",
          "Concurrent inserts after the same character are ordered by a deterministic rule (higher timestamp first, then author id). Deletes mark a **tombstone** instead of removing the character, so later ops can still reference it.",
          "Ops can be applied in any order (once their dependencies have arrived) and still converge: no central transformation, which suits offline-first and peer-to-peer apps.",
          "The cost is **metadata**: ids for every character and tombstones for every deletion can be 10–50× the visible text. Compact once all replicas have seen the ops, and use run-length encoding of consecutive ids (Yjs does).",
        ],
      },
      {
        h: "One session server per document",
        items: [
          "All editors of a document connect (via the gateway) to the same **session server**, which holds the live document in memory, orders ops, transforms them and broadcasts. One owner per doc means one sequence of revisions.",
          "Route by docId with consistent hashing; the owner holds a **lease** in etcd/ZooKeeper with a fencing token so a paused old owner can't keep accepting edits after a new one took over.",
          "One server holds thousands of small documents. A failed server's documents move to others: the new owner loads snapshot + op log and clients reconnect and resend their unacknowledged ops.",
          "CRDT systems can relay through any server, but most still use a per-document server for permissions, persistence and fan-out.",
        ],
      },
      {
        h: "Op log, snapshots and version history",
        items: [
          "**Append the op to the durable log before acknowledging it.** If the server acks from memory and writes later, a crash loses edits users saw as saved, and their screens jump back on reload.",
          "Opening a document replays from the latest **snapshot** plus the tail of the log. Without snapshots, a three-year-old doc with a million ops takes seconds to open.",
          "Snapshot every N ops (or minutes) in the background; old ops can be archived and grouped into **named versions** (\"Ana's edits, 14:00–14:20\") for history and restore.",
          "The log is also the audit trail and lets you rebuild derived data (search index, word counts) at any time.",
        ],
      },
      {
        h: "Offline editing and reconnect",
        items: [
          "Offline, the client keeps applying edits locally and queues them with the last `rev` it saw. Store the queue in IndexedDB so a closed laptop doesn't lose it.",
          "On reconnect it first receives the ops it missed and transforms its queue against them (exactly as for any remote op), then sends the queue as one batch. If it sends first, the server does the same transformation from the old base revision. With a CRDT, the two sides simply exchange missing ops.",
          "Both converge, but convergence isn't the same as intent: two people rewriting the same sentence offline get a merged sentence. Long offline sessions are where users notice.",
          "Bound it: after a long time offline, show the merged result as a suggestion or a separate version rather than silently merging thousands of ops.",
        ],
      },
      {
        h: "Presence: cursors and selections",
        items: [
          "Cursors change on every keystroke, matter only while the person is connected, and are useless tomorrow. Persisting them means millions of database writes per second for nothing.",
          "Send presence over the same WebSocket, **throttled** (e.g. every 50–100 ms), kept in memory on the session server, and dropped when the user disconnects.",
          "A cursor is a position too: when a remote edit arrives, other people's cursors must be **transformed** like ops (or anchored to character ids with a CRDT), or carets drift away from where people really are.",
          "Show who's here (avatars) from the same in-memory presence; expire entries after a missed heartbeat.",
        ],
      },
      {
        h: "Scale, viewers and permissions",
        items: [
          "Millions of open documents spread over many session servers; each doc is tiny, so the per-doc owner model scales by number of docs.",
          "A hot document (all-hands notes, 5,000 viewers): if the session server sends each op to every viewer itself, its send queue grows and editors wait for their own acks. Keep the owner for ordering; publish each op once to a **pub/sub fan-out tier** that serves read-only viewers, batched every ~100 ms.",
          "Cap the number of concurrent editors per doc (e.g. 100) and make the rest viewers or commenters.",
          "Check permissions when a client joins and on op batches (access can be revoked mid-session); rate-limit ops per user to stop a runaway script.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// OT for single-character ops with a central server (Jupiter model).
type Op = { t: "ins"; p: number; c: string; site: number } | { t: "del"; p: number; site: number } | { t: "nop" };

// Transform a so it can be applied after b (a and b were made on the same text)
function T(a: Op, b: Op): Op {
  if (a.t === "nop" || b.t === "nop") return a;
  if (a.t === "ins" && b.t === "ins") return a.p < b.p || (a.p === b.p && a.site < b.site) ? a : { ...a, p: a.p + 1 };
  if (a.t === "ins") return a.p <= b.p ? a : { ...a, p: a.p - 1 };          // b is a delete
  if (b.t === "ins") return a.p < b.p ? a : { ...a, p: a.p + 1 };            // a is a delete
  return a.p < b.p ? a : a.p > b.p ? { ...a, p: a.p - 1 } : { t: "nop" };   // both delete
}

// Server: one per document
const log: Op[][] = [];                       // index = rev; durable op log
async function onOps(ops: Op[], baseRev: number, from: Client) {
  for (const seen of log.slice(baseRev)) ops = ops.map((o) => seen.reduce(T, o));   // catch up
  await opLog.append(docId, log.length, ops); // durable BEFORE the ack
  log.push(ops); doc = ops.reduce(apply, doc);
  broadcast({ ops, rev: log.length, author: from.id });               // sender treats it as its ack
}

// Client: apply locally at once; one batch in flight; transform remote ops against pending ones
function onRemote(remote: Op[]) {
  for (let r of remote) {
    pending = pending.map((p) => { const p2 = T(p, r); r = T(r, p); return p2; });
    text = apply(text, r);
  }
}`,
    },
    tradeoffs: [
      ["Whole-document saves (LWW)", "Single-author notes", "Concurrent edits are lost"],
      ["Locking", "Forms, structured records", "Not real-time collaboration; stale locks"],
      ["OT with a central server", "Online editors (Google Docs)", "Needs one ordering server per doc; transform rules per op type"],
      ["CRDT", "Offline-first, peer-to-peer (Figma-like, Yjs, Automerge)", "Metadata and tombstones; compaction"],
      ["One session server per doc", "Ordering, low latency", "Failover via lease; hot docs need fan-out"],
      ["Ack after durable append", "No lost edits", "A few ms more latency per batch"],
      ["Snapshots + log tail", "Fast open, history", "Background snapshot work and storage"],
      ["Ephemeral presence", "Cursors, selections", "Lost on disconnect (fine)"],
      ["Pub/sub viewer fan-out", "Thousands of viewers", "Another tier; viewers slightly behind"],
    ],
    questions: [
      "Design Google Docs: what do clients send, who orders edits, and how does every screen end up identical?",
      "Why not autosave the whole document and keep the newest copy?",
      "Walk through OT for \"abc\" with a concurrent insert(1,'X') and delete(2).",
      "How does a CRDT avoid transformation, and what does it cost?",
      "OT or CRDT for your product? What drives the choice?",
      "Why one session server per document, and what happens when it dies?",
      "A user edits offline on a plane for 6 hours. What happens on reconnect?",
      "Where do cursors live, and why must they be transformed?",
      "Opening a three-year-old document takes 4 seconds. Why, and how do you fix it?",
      "5,000 people open the all-hands doc. What breaks first?",
    ],
    staff: [
      "Explains convergence precisely: positions need transformation (OT) or position-free ids (CRDT); naive ops diverge.",
      "Chooses OT vs CRDT from product needs (offline, P2P, server authority, metadata cost) rather than fashion.",
      "Keeps one ordering owner per document with leases and fencing, and recovers from snapshot + durable op log.",
      "Separates durable state (op log, snapshots, versions) from ephemeral state (presence) and treats them differently.",
      "Handles hot documents with a fan-out tier, editor caps and permission checks mid-session.",
    ],
  },
  {
    slug: "ticket-booking",
    title: "Ticket Booking (Ticketmaster): seat holds under extreme contention",
    level: "Advanced",
    minutes: 35,
    summary: "How a seat goes from free to held to sold without ever being sold twice: conditional updates, hold expiry, confirming only while the hold is still yours, a virtual waiting room for on-sale spikes, all-or-nothing group holds, per-user limits and the races between payment and expiry.",
    tags: ["concurrency", "inventory", "flash-sale", "locking", "waiting-room"],
    askedAt: ["Amazon", "Meta", "Microsoft", "Uber"],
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
    askedAt: ["Netflix", "Amazon", "Disney+ Hotstar", "Google"],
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
    minutes: 35,
    summary: "Store files once and keep every device in sync: an upload step by step, fixed vs content-defined chunking, resumable uploads straight to blob storage, dedup and delta sync, a metadata database sharded by namespace with a per-namespace journal, long-poll change notifications and cursors, conflicts without lost edits, shared folders, and garbage collection that never deletes a block a commit still needs.",
    tags: ["blob-storage", "sync", "chunking", "dedup", "metadata"],
    askedAt: ["Dropbox", "Google", "Microsoft", "Amazon"],
    diagram: `Device client: watch folder ─► split changed file into blocks (content-defined, ~4 MB) ─► SHA-256 per block
   ─► Metadata API: "which of these hashes do you lack?" ─► presigned PUT of missing blocks straight to the block store (S3)
   ─► commit(path, parentRev, blocklist) ─► Metadata DB (sharded by namespace): file row + journal entry (ns, seq)
Notification service: devices hold long-polls per namespace ─► "something changed" ─► device lists changes since its cursor
   ─► downloads only blocks it doesn't have (CDN / presigned GET) ─► rebuilds the file locally
Conflict: commit with a stale parentRev is rejected ─► client keeps its version as a "conflicted copy"
Block store: content-addressed, erasure-coded; GC deletes unreferenced blocks only after a grace period`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: upload and download files of any size, keep every device of a user in sync automatically, work offline, share folders and links, keep version history.",
          "Non-functional: **never lose or corrupt a file**, sync changes to other devices within seconds, efficient on slow and flaky networks, cheap to store at exabyte scale.",
          "Numbers: 500M users, 100M daily active, ~2 changed files each per day ≈ **2,300 commits/s**. At an average 1 MB per change, ~200 TB/day of new data before dedup.",
          "Metadata is the scaling problem: hundreds of billions of file rows and a change journal every device reads. The bytes go to blob storage; the hard design work is in metadata and sync.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "Blocks: `PUT /blocks/{sha256}` (presigned, straight to the store), `POST /blocks/missing {hashes}` → the ones the server lacks, `GET /blocks/{sha256}` (CDN, signed).",
          "Files: `POST /commit {namespace, path, parentRev, blocklist, size, mtime}` → new `rev`, or `409 conflict`. `GET /files/{ns}/{path}?rev=` returns the blocklist.",
          "Sync: `GET /changes?ns=&cursor=` → entries after the cursor and a new cursor; `GET /notify?cursors=` long-polls until any namespace changes.",
          "Tables: `files (ns, path) → rev, blocklist[], size, deleted`; `journal (ns, seq) → path, rev, op`; `blocks (hash) → size, location, refcount`; `namespaces` (a user's root, each shared folder) and `mounts` (where a namespace appears in a user's tree).",
          "A file is just an **ordered list of block hashes**. Two files with the same content share all their blocks; an old version is an old blocklist.",
        ],
      },
      {
        h: "An upload, step by step",
        items: [
          "1. The client notices a change (file watcher), waits for writes to settle, and splits the file into blocks, hashing each with SHA-256.",
          "2. It asks the metadata API which hashes are missing. For an edited file, usually only one or two blocks are new.",
          "3. It uploads the missing blocks **directly to the block store** with presigned URLs, several in parallel. App servers never carry file bytes.",
          "4. It **commits** the new blocklist with the revision it started from (`parentRev`). The server checks every block exists, writes the file row and a journal entry in one transaction, and returns the new rev.",
          "5. The notification service tells the user's other devices; they fetch the change and download the blocks they don't have.",
          "A commit is atomic: other devices see either the old version or the new one, never a half-uploaded file.",
        ],
      },
      {
        h: "Chunking: fixed size vs content-defined",
        items: [
          "**Fixed-size** blocks (every 4 MB) are simple, but inserting one byte near the start shifts every boundary: every block hash changes and the whole file is uploaded again.",
          "**Content-defined chunking (CDC)** cuts where a rolling hash over a small window (e.g. 48 bytes) matches a pattern (`hash % 4M == 0`), with min/max sizes. Boundaries follow the content, so an insertion only changes the block it lands in.",
          "Average block ~4 MB keeps the blocklist short (a 10 GB file ≈ 2,500 hashes) while making edits cheap; very small files are stored as a single block.",
          "Hash on the client so the server can dedup before receiving bytes, and verify the hash on the server so a buggy or malicious client can't store wrong content under a hash.",
        ],
      },
      {
        h: "Resumable uploads",
        items: [
          "A 5 GB file over Wi-Fi on a train will be interrupted. A single `PUT` of the whole file restarts from zero after every drop and may never finish.",
          "Blocks make uploads resumable for free: each block is its own request, the server remembers which hashes it has, and after a reconnect the client asks `missing` again and continues.",
          "Upload 4–8 blocks in parallel to fill the link; retry each failed block with backoff; cap memory by streaming from disk.",
          "Uploaded-but-uncommitted blocks are invisible until the commit, so an abandoned upload leaves only garbage for GC, never a broken file.",
        ],
      },
      {
        h: "Dedup and delta sync",
        items: [
          "Blocks are **content-addressed**: the same 4 MB stored twice has the same hash and is kept once. A small edit to a 1 GB file uploads one block, not 1 GB (**delta sync**).",
          "Downloads benefit too: a device keeps a local block cache, so a changed file is rebuilt from blocks it already has plus the new ones.",
          "**Cross-user dedup** saves the most (shared attachments, installers) but leaks information: \"does anyone have this file?\" can be probed by uploading a hash. Limit dedup to a user or organisation, or require proof that the client actually has the bytes.",
          "Track a **refcount** (or reference lists) per block so storage can be reclaimed when no file version uses it any more.",
        ],
      },
      {
        h: "Metadata at scale: namespaces and journals",
        items: [
          "Shard metadata by **namespace id** (a user's root, or one shared folder). Everything a sync or a folder operation touches lives in one shard, so commits, moves and renames are single-shard transactions.",
          "Each namespace has a **journal**: an append-only list of changes with an increasing `seq`. A device's sync position is simply \"namespace 77, seq 18,201\".",
          "A shared folder is its own namespace, **mounted** into each member's tree. An edit writes one journal entry in that namespace, however many members it has.",
          "The alternative, copying every change into each member's personal journal, turns one edit in a 50,000-person company folder into 50,000 writes.",
          "Huge namespaces (a company drive with 100M files) may need sub-sharding by path prefix; keep the journal per namespace so ordering stays simple.",
        ],
      },
      {
        h: "Sync: notifications and cursors",
        items: [
          "Polling every 30 s from 30M online devices is 1M requests/s, almost all answering \"nothing changed\", and changes still arrive 15 s late on average.",
          "**Long-poll**: each device holds one open request listing its namespaces and cursors. The notification service (millions of idle connections) answers the moment a namespace's seq moves.",
          "On a notification the device calls `/changes?cursor=` to get what changed, applies it in seq order, and stores the new cursor. Notifications carry no data, so a lost one just means the next poll catches up.",
          "**Echo suppression**: a device ignores journal entries it wrote itself. Rate-limit notifications for namespaces that change constantly.",
        ],
      },
      {
        h: "Conflicts without lost edits",
        items: [
          "Every commit says which revision it was based on. If the file's current rev differs, someone else changed it first: the server answers `409 conflict` instead of overwriting.",
          "The client then keeps its version as **\"plan (Maya's laptop conflicted copy).docx\"**, downloads the server version, and lets the person merge. Nothing is silently lost.",
          "**Last writer wins** (no parentRev check) is simpler and loses data: an offline laptop coming back online overwrites the phone's newer edit without anyone noticing.",
          "Define the other cases: edit vs delete (keep the edit, restore the file), rename vs edit (follow the rename), two creates of the same path (rename one). Real-time co-editing needs OT/CRDTs: a different product.",
        ],
      },
      {
        h: "Storage, durability and garbage collection",
        items: [
          "Durability: **erasure coding** (e.g. 6 data + 3 parity fragments across zones) gives better durability than 3 copies at ~1.5× storage instead of 3×. Verify block hashes on read and scrub in the background.",
          "Cost: tier blocks nobody has read for months to colder storage; keep versions and trash for a retention window (e.g. 30 days), then drop their references.",
          "**Garbage collection** deletes blocks with no references. Uploaded-but-not-yet-committed blocks also have no references, so a naive GC deletes them mid-upload and the commit fails.",
          "Fix: only collect blocks unreferenced for longer than a **grace period** (e.g. 24 h), and have the commit check that every block exists (re-upload if not).",
          "Downloads: signed, short-lived URLs served through a CDN with range requests; permissions are checked on metadata, never by obscurity of a hash.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Client: content-defined chunking + upload only missing blocks + conditional commit
function chunks(buf: Uint8Array, avg = 4 << 20, min = 1 << 20, max = 8 << 20): Uint8Array[] {
  const out: Uint8Array[] = [];
  let start = 0, h = 0;
  for (let i = 0; i < buf.length; i++) {
    h = ((h << 1) + GEAR[buf[i]]) >>> 0;              // rolling "gear" hash over recent bytes
    const len = i - start + 1;
    if ((len >= min && (h & (avg - 1)) === 0) || len >= max) {   // boundary depends on content
      out.push(buf.subarray(start, i + 1)); start = i + 1; h = 0;
    }
  }
  if (start < buf.length) out.push(buf.subarray(start));
  return out;
}

async function sync(path: string, buf: Uint8Array, parentRev: number) {
  const blocks = chunks(buf).map((b) => ({ b, hash: sha256hex(b) }));
  const missing = new Set(await api.post("/blocks/missing", { hashes: blocks.map((x) => x.hash) }));
  await parallel(blocks.filter((x) => missing.has(x.hash)), 6, async ({ b, hash }) => {
    const url = await api.post("/blocks/upload-url", { hash });      // presigned, expires in minutes
    await retry(() => fetch(url, { method: "PUT", body: b }));        // resumable: per-block retries
  });
  const res = await api.post("/commit", { path, parentRev, blocklist: blocks.map((x) => x.hash) });
  if (res.status === 409) {                                           // someone else changed it first
    await api.post("/commit", { path: conflictedCopyName(path), parentRev: 0, blocklist: blocks.map((x) => x.hash) });
    await download(path);                                             // fetch their version too
  }
}`,
    },
    tradeoffs: [
      ["Content-defined chunking", "Files edited in place (documents, databases, archives)", "More CPU on the client; variable block sizes"],
      ["Fixed-size chunking", "Append-only or rarely edited files", "One insertion re-uploads everything after it"],
      ["Presigned direct-to-store uploads", "Any real scale", "URL issuance, expiry and abuse limits"],
      ["Cross-user dedup", "Maximum storage savings", "Information leak via hash probing"],
      ["Namespace-sharded metadata + journal", "Shared folders, consistent sync order", "Very large namespaces need sub-sharding"],
      ["Long-poll notifications", "Seconds-level sync for millions of devices", "Millions of idle connections to hold"],
      ["parentRev conflict check", "Any multi-device editing", "Users see conflicted copies to merge by hand"],
      ["Erasure coding", "Exabyte storage", "Slower rebuilds and small reads"],
      ["GC with a grace period", "Uploads that commit later", "Garbage lives a little longer"],
    ],
    questions: [
      "Estimate commits per second and daily new data for 100M daily users.",
      "Walk through uploading a 1 GB file, from the file watcher to the other devices.",
      "Why do file bytes not go through your API servers?",
      "You insert one line at the top of a 400 MB CSV. How much is uploaded with fixed-size vs content-defined chunks?",
      "How do you upload a 50 GB file over a connection that drops every few minutes?",
      "How does dedup work, and why might cross-user dedup be a privacy problem?",
      "How do you shard metadata, and why does a shared folder with 50,000 members matter?",
      "How does a phone learn about a change within a second without polling?",
      "A laptop edits offline while the phone edits the same file. What happens when the laptop reconnects?",
      "Garbage collection deleted blocks a user was still uploading. How do you prevent it?",
    ],
    staff: [
      "Separates bytes (content-addressed blocks in blob storage) from metadata (files as blocklists) and keeps app servers out of the data path.",
      "Explains content-defined chunking and how it makes delta sync, dedup and resumable uploads work together.",
      "Shards metadata by namespace with a per-namespace journal, so shared folders cost one write and sync is \"read after my cursor\".",
      "Designs sync as long-poll notification + cursor fetch, with conditional commits that turn races into conflicted copies, never lost edits.",
      "Covers durability (erasure coding, scrubbing), cost (tiering, retention) and a GC that can't race in-flight uploads.",
    ],
  },
  {
    slug: "top-k",
    title: "Top-K / Trending (YouTube Top Videos)",
    level: "Advanced",
    minutes: 35,
    summary: "The 100 most-viewed videos of the last hour, updated every minute, at a million views a second: why a counter per video in a database fails, pre-aggregating in a stream, partitioning by video so per-partition top-K merges exactly, salting hot keys with a two-stage merge, sliding windows from minute buckets, Count-Min sketches when exact counts don't fit, precomputed leaderboards, and keeping bots out.",
    tags: ["streaming", "count-min", "heavy-hitters", "kafka", "windowing"],
    askedAt: ["Amazon", "Meta", "Google", "X / Twitter"],
    diagram: `View events (1M/s) ─► Kafka topic "views", partitioned by videoId (hot videos salted: videoId#0..7)
   ─► stream counters (one per partition): in-memory counts per (video, minute), dedupe per viewer
        ─► every minute: window count = sum of the last 60 minute buckets (add newest, subtract expired)
        ─► local top-K per partition (exact map or Count-Min sketch + candidate heap)
   ─► merger: [salted? first sum partial counts per video] ─► merge partition top-Ks ─► global top-K
   ─► leaderboard store (per window / region / category), versioned ─► Top-K API ─► CDN (60 s)
Minute counts ─► OLAP / data lake ─► batch job recomputes long windows exactly and corrects the stream`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: return the top K (e.g. 100) most-viewed videos for the last **1 hour, 24 hours and 7 days**, refreshed every minute; optionally per region and category.",
          "Non-functional: ingest **1M views/s** at peak (~86B/day) over ~1B videos; leaderboard reads are hot (100K/s) and must be fast; results may be a minute behind; small inaccuracy is acceptable for trending, but not for anything billed.",
          "Per hour that's 3.6B events touching maybe 50–100M distinct videos. Exact per-video counters for that window are tens of GB; for all windows, regions and categories, much more.",
          "Two separate problems: **counting** at a million events per second, and **selecting** the top K from tens of millions of counts every minute.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`GET /top?window=1h&k=100&region=GB&category=music` → `[{videoId, title, views, rank, change}]`, plus `asOf` time.",
          "Event: `{videoId, viewerId/sessionId, ts, region, watchedSeconds}`. Count only qualifying views (e.g. watched > 30 s) and dedupe per viewer.",
          "Minute buckets: `(videoId, minute) → count`, written in batches to an OLAP store / data lake for long windows and audits.",
          "Leaderboards: one precomputed list per (window, region, category), stored as a sorted set or a JSON blob with a version; reads never compute anything.",
        ],
      },
      {
        h: "Why a counter per video fails",
        items: [
          "`UPDATE videos SET views = views + 1` per view is **1M writes/s** to one table, and a viral video turns its single row into a lock hotspot.",
          "Even with counters in Redis, \"top 100 over the last hour\" needs per-minute history (to expire old views) and a sort over tens of millions of keys.",
          "And `ORDER BY views DESC LIMIT 100` over 1B rows on every page load is a full scan each time.",
          "The fix is a stream: count in memory, close to the data, emit small aggregates, and precompute the answer once per minute.",
        ],
      },
      {
        h: "Counting in a stream with pre-aggregation",
        items: [
          "Views go to Kafka **partitioned by videoId**; one stream task per partition owns all the counts for its videos.",
          "Each task keeps an in-memory map `(videoId, minute) → count` and flushes once a minute: 60M views become ~1M small rows (one per active video per minute): a 60× drop, more with combining at the edge.",
          "Exactly-once (or effectively-once) via Kafka offsets committed with checkpoints of the counts; a crash replays from the last checkpoint.",
          "Producers or edge servers can **pre-aggregate** too (count locally for 5 s, send `videoId +37`), cutting Kafka traffic for popular videos.",
        ],
      },
      {
        h: "Top-K per partition, and when merging is exact",
        items: [
          "Each partition computes its **local top K** (a min-heap of size K while scanning its counts: O(n log K)). A merger takes the P local lists and keeps the best K.",
          "This is **exact only because each video lives in exactly one partition**: its full count is in one local list. A video can't be 101st everywhere and 1st overall.",
          "If events are spread randomly (or round-robin) across partitions, each partition holds a fraction of every video's count. Merging local top-Ks then undercounts videos that missed some local lists, and the global ranking is wrong.",
          "With random partitioning you need a **second stage** that re-groups partial counts by videoId before selecting the top K, which is exactly what partitioning by video does for free.",
        ],
      },
      {
        h: "Hot videos: salting with a two-stage merge",
        items: [
          "A live event or viral video can be 20–30% of all views. Partitioned by videoId, that's one partition doing several times its share: its consumer lags and the leaderboard goes stale.",
          "**Salt** hot keys: send `videoId#0..7` to 8 partitions, so the load spreads. Detect hot keys from the previous minute's counts (or a static list).",
          "Salting splits the count, so add a **second stage**: partial counts are re-keyed by plain videoId and summed (small: one row per salted key per minute) before the top-K merge.",
          "Pre-aggregating at the producers helps hot keys the most: 300K views/s for one video become a few thousand `+n` messages.",
        ],
      },
      {
        h: "Sliding windows from minute buckets",
        items: [
          "\"Last hour\" is a **sliding** window. Keep 60 minute buckets per video and a running total: each minute add the newest bucket and subtract the one falling out.",
          "A **tumbling** window (\"this hour so far\") is simpler but resets on the hour: at 14:02 the leaderboard is based on two minutes of data and the video that exploded at 13:55 is gone.",
          "Longer windows use coarser buckets: 24 h from hourly buckets, 7 days from daily or hourly ones, all-time as a separate counter. Memory stays bounded.",
          "Selection must handle counts going down (expiring minutes), which a simple heap doesn't. Recompute the local top K from the running totals each minute, or keep a sorted structure (skip list / sorted set) that supports decrements.",
        ],
      },
      {
        h: "Approximate counting: Count-Min sketch",
        items: [
          "Exact counts need memory per distinct video in the window: 50–100M keys ≈ tens of GB per window, more per region and category.",
          "A **Count-Min sketch** is a d × w table of counters (e.g. 4 × 2,048). Each view increments one counter per row (chosen by d hash functions); the estimate is the **minimum** of the d counters.",
          "It never undercounts; it overcounts by at most ε·N (ε ≈ e/w) with probability 1−δ (δ ≈ e^−d). Memory is fixed whatever the number of videos, and sketches add up, so minute sketches sum into window sketches.",
          "The sketch can't list items, so pair it with a **candidate heap**: keep the K (or 4K) items with the highest estimates seen so far. Too small a width (e.g. 64) and small videos collide with big ones and get into the top.",
          "Fine for trending; for anything paid or audited, use exact counts (or a batch recount).",
        ],
      },
      {
        h: "Serving, freshness and correction",
        items: [
          "Once a minute the merger writes the new leaderboard (versioned, swapped atomically) to a cache / KV store. `GET /top` is a single key read, cached at the CDN for 30–60 s.",
          "Computing top-K on each request (scan counts, sort, merge) costs seconds of CPU per read; at 100K reads/s it's impossible. Precompute every combination that's actually requested.",
          "**Lambda**: the stream gives fast, slightly approximate numbers; a batch job over the raw minute data recomputes long windows exactly and overwrites. **Kappa**: one streaming job, replayed from Kafka's retention when logic changes.",
          "Expose `asOf` so clients know how fresh the list is, and monitor consumer lag per partition: a lagging partition silently biases the leaderboard.",
        ],
      },
      {
        h: "Trending vs most-viewed, and abuse",
        items: [
          "**Trending** isn't raw count: it's velocity relative to the video's own baseline (\"views this hour vs its usual hour\"), often with decay and per-region normalisation. Same pipeline, different score.",
          "**Bots and view farms** inflate counts. Dedupe per viewer/session per window (count a viewer once or cap them), require a minimum watch time, and filter known bad IPs/devices before counting.",
          "Heavier fraud checks run with a delay; publish provisional ranks and let the batch correction remove fraudulent views.",
          "Product rules on top: hide removed or restricted videos at serve time, and diversify (not ten videos from one channel).",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// One stream task (owns one Kafka partition, keyed by videoId): minute buckets, sliding window, local top-K
const W = 60;                                         // window in minutes
const buckets = new Map<number, Map<string, number>>(); // minute -> videoId -> count
const total = new Map<string, number>();              // running window total per video
const seen = new Set<string>();                       // viewerId|videoId for dedupe (TTL = window)

function onView(e: { videoId: string; viewerId: string; ts: number }) {
  const key = e.viewerId + "|" + e.videoId;
  if (seen.has(key)) return;                          // one counted view per viewer per window
  seen.add(key);
  const m = Math.floor(e.ts / 60_000);
  const b = buckets.get(m) ?? new Map(); buckets.set(m, b);
  b.set(e.videoId, (b.get(e.videoId) ?? 0) + 1);
  total.set(e.videoId, (total.get(e.videoId) ?? 0) + 1);
}

function everyMinute(nowMin: number, k: number) {
  const expired = buckets.get(nowMin - W);            // slide: subtract the minute falling out
  if (expired) {
    for (const [v, c] of expired) { const n = total.get(v)! - c; n > 0 ? total.set(v, n) : total.delete(v); }
    buckets.delete(nowMin - W);
  }
  const heap = new MinHeap<[number, string]>();       // local top-K in O(n log k)
  for (const [v, c] of total) {
    if (heap.size < k) heap.push([c, v]);
    else if (c > heap.peek()[0]) { heap.pop(); heap.push([c, v]); }
  }
  emit("local-topk", heap.toArray());                 // exact to merge: each video lives in one partition
}

// Merger: global top-K = best K of the union of local lists
function merge(locals: [number, string][][], k: number) {
  return locals.flat().sort((a, b) => b[0] - a[0]).slice(0, k);
}`,
    },
    tradeoffs: [
      ["Partition by videoId", "Default for exact top-K", "Hot videos overload one partition"],
      ["Salting + two-stage merge", "Viral / live content", "Extra aggregation stage; hot-key detection"],
      ["Stream pre-aggregation", "Any high event rate", "State to checkpoint; results lag by the flush interval"],
      ["Sliding window from minute buckets", "\"Last hour\" leaderboards", "Memory for 60 buckets; handle decrements"],
      ["Tumbling window", "\"Today so far\" style metrics", "Resets at the boundary; jumpy rankings"],
      ["Exact counts", "Audited numbers, moderate cardinality", "Memory grows with distinct items"],
      ["Count-Min sketch + heap", "Huge cardinality, approximate OK", "Overcounts; needs width tuning; no exact numbers"],
      ["Precomputed leaderboards", "Hot reads", "Fixed set of (window, region, category) combinations"],
      ["Lambda (stream + batch)", "Fast and eventually exact", "Two code paths to keep consistent"],
    ],
    questions: [
      "Top 100 videos of the last hour, updated every minute, at 1M views/s: sketch the pipeline.",
      "Why not keep a view counter per video in the database?",
      "Why is merging per-partition top-K lists exact when you partition by videoId, and wrong with random partitioning?",
      "A live stream gets 30% of all views. What breaks and how do you fix it without breaking correctness?",
      "How do you compute a sliding 1-hour window, and why does a heap alone not work?",
      "Sliding vs tumbling windows: what does a user see at 14:02 with each?",
      "How does a Count-Min sketch work, what error does it make, and how do you get top-K out of it?",
      "How are leaderboard reads served at 100K/s?",
      "How do you stop a bot farm from putting a video in the top 10?",
      "How is \"trending\" different from \"most viewed\"?",
    ],
    staff: [
      "Separates counting from selection, and moves both into a stream with pre-aggregation and minute buckets.",
      "Explains why partitioning by key makes per-partition top-K merge exact, and how salting needs a re-keying stage to stay exact.",
      "Builds sliding windows from buckets with add/subtract, and chooses exact vs Count-Min with stated memory and error.",
      "Precomputes and versions leaderboards, monitors partition lag, and corrects with a batch (lambda) or replay (kappa).",
      "Treats trending scores, dedupe per viewer, bot filtering and product rules as part of the design.",
    ],
  },
  {
    slug: "ad-click-aggregator",
    title: "Ad Click Aggregator",
    level: "Advanced",
    minutes: 35,
    summary: "Count ad clicks per ad per minute for dashboards and billing at 10K+ clicks/s: logging the click before the redirect, event-time windows with watermarks and late updates, dedupe by clickId, exactly-once with checkpoints and idempotent sinks, hot ads, fraud filtering and the batch reconciliation that produces the invoice.",
    tags: ["streaming", "flink", "exactly-once", "watermarks", "olap"],
    askedAt: ["Meta", "Google", "Amazon", "Pinterest"],
    diagram: `User clicks ad ─► click/redirect service: validate signed impression, log {clickId, adId, ts} to Kafka, then 302 to advertiser
Kafka "clicks" (partitioned by adId, hot ads salted, retained 7 days) ─► raw click lake (S3, by hour)
   ─► stream aggregator (Flink): dedupe by clickId ─► fraud filter ─► 1-minute event-time windows per ad
        watermark = newest event time − 30 s closes a minute; clicks up to 5 min late update its row
        state (counts, seen clickIds) + Kafka offsets checkpointed every 30 s
   ─► OLAP store: UPSERT (adId, minute) = count  (replays rewrite the same value) ─► query API / dashboards
Nightly: lake ─► reconciliation (exact dedupe + full fraud model) ─► rewrite rows ─► billing`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: record every ad click and redirect the user to the advertiser; advertisers query clicks per ad / campaign over time ranges (minute granularity for recent data, hourly/daily for older); finance bills from the same numbers.",
          "Non-functional: ~10K clicks/s average, **50K/s peak** (big events); redirect p99 < 50 ms; dashboards fresh within ~1–2 minutes; billing numbers **exact**: no loss, no double counting, fraud removed.",
          "~1B clicks/day × ~200 bytes ≈ 200 GB/day raw. Aggregated rows (ad × minute) are far smaller: 10M active ads × 1,440 minutes is the upper bound, most ads have few clicks.",
          "Two consumers with different needs: dashboards want fast and approximately right; billing wants exactly right and can wait hours. The design serves both from one log.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`GET /click?impression=<signed token>` → logs the click, returns `302 Location: advertiser URL`. The token carries adId, campaign, placement and impression time, signed so it can't be forged or replayed endlessly.",
          "Click event: `{clickId, impressionId, adId, campaignId, userId/deviceId, ip, userAgent, eventTime, receivedTime}`. **clickId** is generated once at the edge (or derived from the impression) and survives every retry.",
          "Aggregate row: `(adId, minute) → clicks, uniqueUsers, spend` in an OLAP store (Pinot, Druid, ClickHouse), plus hourly/daily rollups.",
          "`GET /ads/{id}/metrics?from&to&granularity=minute` reads the rows; anything that bills reads only reconciled rows.",
        ],
      },
      {
        h: "The click path: log, then redirect",
        items: [
          "The ad link points at **our** click service, not the advertiser. It validates the impression token, writes the event to Kafka, and only then redirects. If we didn't record it, the click didn't happen for billing.",
          "Client-side beacons (JavaScript firing after the click) lose clicks: the tab navigates away first, ad blockers drop them, mobile networks fail. That's silent under-billing that no downstream job can fix.",
          "Keep the redirect fast: produce to Kafka asynchronously with a small local buffer and `acks=all`; if Kafka is briefly unavailable, spill to local disk rather than dropping or blocking the user.",
          "Retries are normal (browser double-clicks, the service retrying its produce), so the same clickId may arrive more than once. That's handled downstream by dedupe, not by hoping it won't happen.",
        ],
      },
      {
        h: "Why not count in the database",
        items: [
          "`UPDATE ad_stats SET clicks = clicks + 1 WHERE ad = ? AND minute = ?` per click is 50K row updates/s, and a popular ad turns one row into a lock hotspot.",
          "Retries make increments double count (an increment isn't idempotent), and there's no clean way to replay after a bug: the raw events are gone.",
          "Instead keep the raw log (Kafka + lake) as the source of truth and **derive** counts from it. Counts can always be recomputed; lost raw events can't.",
          "The OLAP store receives one row per (ad, minute) from the stream, not one write per click.",
        ],
      },
      {
        h: "Stream aggregation by event time",
        items: [
          "A stream processor (Flink, Kafka Streams) reads Kafka **keyed by adId** and counts clicks in **1-minute tumbling windows**, keeping the counts in local state.",
          "Assign each click to the minute it **happened** (event time), not the minute it was processed. With processing time, a 1-minute outage puts two minutes of clicks into one window: totals survive, but per-minute numbers (pacing, budgets, charts) are wrong.",
          "When a window closes, emit `(adId, minute, count)` once; that's a 1,000×+ reduction from the raw click rate.",
          "Larger windows (hour, day) are rollups computed from the minute rows, in the OLAP store or by a second stream stage.",
        ],
      },
      {
        h: "Watermarks and late clicks",
        items: [
          "Clicks arrive out of order and late: mobile networks add seconds, an offline phone may send its click minutes later. The processor needs a rule for \"this minute is complete\".",
          "A **watermark** is that rule: \"I've probably seen everything up to time T\", typically `newest event time − bound` (e.g. 30 s). A minute's window fires when the watermark passes its end.",
          "A small bound (5 s) means fresh dashboards but many clicks arrive after their minute closed; a large bound (2 min) catches nearly all of them but every number is 2 minutes late.",
          "**Allowed lateness** keeps the window state a while longer (e.g. 5 min): late clicks update the count and the row is re-emitted. Later still, send them to a side output; the batch reconciliation includes them for billing.",
        ],
      },
      {
        h: "Dedupe by clickId",
        items: [
          "Duplicates come from browser retries, the click service retrying a produce, and at-least-once producers. Without dedupe, every duplicate is billed.",
          "Keep the clickIds seen recently in **keyed state with a TTL** (e.g. 15 min to 1 h, longer than any retry window); drop a click whose id is already there.",
          "The state must be checkpointed with the counts, or a restart would forget which clicks were already counted.",
          "Dedupe needs all copies of a click to reach the same task. Keying by adId (or salting by clickId) guarantees that; salting randomly would not.",
        ],
      },
      {
        h: "Exactly-once: checkpoints and idempotent sinks",
        items: [
          "Processors crash and restart. Flink periodically **checkpoints** its state (window counts, seen clickIds) together with the Kafka offsets it had read. On failure it restores the checkpoint and replays Kafka from those offsets.",
          "So state is exactly-once, but outputs written between the checkpoint and the crash are written **again** after replay. An append-only sink (insert a row, or increment) counts them twice.",
          "Make the sink **idempotent**: upsert `(adId, minute) = count`, an absolute value, so writing it twice leaves the same row. Or use a **transactional** sink (two-phase commit tied to checkpoints) so outputs become visible only when the checkpoint completes, at the cost of extra latency.",
          "End-to-end exactly-once = replayable source + checkpointed state + idempotent or transactional sink. Any one missing and you have at-least-once.",
        ],
      },
      {
        h: "Hot ads and scaling the pipeline",
        items: [
          "Kafka partitions and stream tasks scale horizontally; size partitions for the peak (50K/s → e.g. 64 partitions with room to grow).",
          "A Super Bowl ad can take half of all clicks. Keyed by adId, that's one task doing several times its share: its backlog grows, its watermark stalls, and because a minute closes on the **slowest** input, every ad's numbers are late.",
          "**Salt** hot keys: route a hot ad's clicks by `adId + (clickId mod N)`, count partial windows in parallel, and sum partials per (ad, minute) in a second stage. Salting by clickId keeps duplicates together for dedupe.",
          "Monitor consumer lag and watermark delay per task; alert on them, not just on errors. A stalled watermark is the first sign of a hot key.",
        ],
      },
      {
        h: "Fraud, reconciliation and billing",
        items: [
          "Click fraud (bots, click farms, competitors draining a budget) is filtered in two places: a fast **in-stream filter** (rate limits per IP/device, clicks without a valid impression, known bad ranges) and a slower, more accurate **batch fraud model**.",
          "**Reconciliation**: a nightly (or hourly) batch job recounts every closed minute from the raw lake with exact dedupe, all late clicks and the full fraud model, then rewrites the rows. Billing reads only reconciled numbers; dashboards show stream numbers labelled as provisional.",
          "Compare stream vs batch per ad and alert on drift. A growing difference is a bug, a new fraud pattern, or data loss upstream.",
          "Keep the raw log long enough to replay (Kafka days, the lake years) so a logic fix can be backfilled, and audit trails can explain every invoice line.",
        ],
      },
    ],
    code: {
      lang: "java",
      src: `// Flink job: clicks -> dedupe -> fraud filter -> 1-minute event-time windows per ad -> idempotent upsert
DataStream<Click> clicks = env
    .fromSource(kafkaSource("clicks"),
        WatermarkStrategy.<Click>forBoundedOutOfOrderness(Duration.ofSeconds(30))   // watermark = newest - 30 s
            .withTimestampAssigner((c, ts) -> c.eventTime),
        "clicks");

OutputTag<Click> tooLate = new OutputTag<>("too-late") {};

SingleOutputStreamOperator<AdMinute> counts = clicks
    .keyBy(c -> c.clickId)
    .filter(new DedupeByClickId(Duration.ofMinutes(30)))   // keyed ValueState<Boolean> with TTL, checkpointed
    .filter(c -> !FraudRules.obvious(c))                   // rate per IP/device, valid impression signature
    .keyBy(c -> c.adId)
    .window(TumblingEventTimeWindows.of(Time.minutes(1)))
    .allowedLateness(Time.minutes(5))                      // late clicks re-fire the window with a new count
    .sideOutputLateData(tooLate)                           // later still: left for the batch recount
    .aggregate(new CountClicks(), new ToAdMinute());       // (adId, windowStart, count)

// Idempotent sink: absolute values keyed by (ad, minute), so replays after a crash rewrite the same row
counts.addSink(JdbcSink.sink(
    "INSERT INTO ad_minute (ad_id, minute, clicks) VALUES (?, ?, ?) " +
    "ON CONFLICT (ad_id, minute) DO UPDATE SET clicks = EXCLUDED.clicks",
    (ps, r) -> { ps.setLong(1, r.adId); ps.setTimestamp(2, r.minute); ps.setLong(3, r.count); },
    JdbcExecutionOptions.builder().withBatchSize(500).build(), connection()));

env.enableCheckpointing(30_000, CheckpointingMode.EXACTLY_ONCE);   // state + Kafka offsets together`,
    },
    tradeoffs: [
      ["Log server-side, then redirect", "Anything billed", "A hop on the click path; must be fast and highly available"],
      ["Browser beacon", "Non-critical analytics", "Loses clicks silently"],
      ["Event-time windows", "Billing, pacing, per-minute charts", "Needs watermarks and late-data handling"],
      ["Processing-time windows", "Rough operational metrics", "Outages and lag shift clicks between windows"],
      ["Small watermark bound", "Fresh dashboards", "More late clicks need updates or are dropped"],
      ["Large watermark bound", "Fewer corrections", "Every number arrives later"],
      ["Idempotent upsert sink", "Exactly-once results with low latency", "Sink must support keyed overwrite"],
      ["Transactional (2PC) sink", "Sinks that only append", "Output visible only after each checkpoint"],
      ["Salting hot ads", "Skewed traffic", "Second aggregation stage; dedupe must still co-locate copies"],
      ["Batch reconciliation", "Invoices and audits", "Second pipeline; numbers final only after it runs"],
    ],
    questions: [
      "Design a system that counts ad clicks per minute for dashboards and billing at 50K clicks/s.",
      "Why log the click on a redirect server instead of a JavaScript beacon?",
      "Why not increment a counter in the database for each click?",
      "Event time vs processing time: what goes wrong with processing time after a 1-minute outage?",
      "What is a watermark, and how do you choose its bound? What happens to clicks that arrive after it?",
      "How do you prevent a retried click from being billed twice?",
      "The stream processor crashes and replays from its last checkpoint. How do you avoid double counting in the output?",
      "One ad gets half of all clicks during a live event. What breaks and how do you fix it?",
      "How do you handle click fraud, and why isn't the real-time number used for invoices?",
      "Stream and batch numbers disagree by 3% for one advertiser. How do you investigate?",
    ],
    staff: [
      "Keeps the raw click log as the source of truth and treats every count as derived and recomputable.",
      "Chooses event time with explicit watermark and allowed-lateness values, and explains the freshness vs completeness trade-off.",
      "Explains end-to-end exactly-once as replayable source + checkpointed state + idempotent or transactional sink, and what breaks without each.",
      "Spots hot-key skew stalling the global watermark, and salts with a merge stage that keeps dedupe correct.",
      "Separates provisional stream numbers from reconciled billing numbers, with drift monitoring and backfills.",
    ],
  },
  {
    slug: "live-comments",
    title: "Live Comments (Facebook Live / Twitch Chat)",
    level: "Advanced",
    minutes: 30,
    summary: "Comments on a live video reaching millions of viewers within a second: why polling melts the database, server-sent events, storing then publishing once per video, routing viewers so each comment touches few servers, sampling and batching for giant streams, reconnects without gaps or storms, and spam.",
    tags: ["real-time", "fan-out", "sse", "pub-sub", "websocket"],
    askedAt: ["Meta", "Google", "Amazon", "Twitch"],
    diagram: `Commenter ─POST─► comment service (auth, per-account rate limit) ─► comments DB (videoId#minute#shard)
                                         └─► recent buffer per video (last ~1,000, Redis) ─► publish to channel "video:{id}"
big streams: sampler/ranker subscribes to the raw channel, publishes ~10/s in 4 batches/s to "video:{id}:sampled"
Viewers ◄─SSE─ realtime servers (viewers routed by hash(videoId); each server subscribes only to its videos' channels)
Join: subscribe first, then GET last 50 comments, merge by id · Reconnect: jittered backoff + Last-Event-ID → replay from recent buffer
Moderation: async classifiers + reports → delete event on the same channel`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: viewers of a live video post comments and see everyone's comments appear in near real time; late joiners see recent comments; deleted or moderated comments disappear; comments can be replayed alongside the recording later.",
          "Non-functional: comment → screen in **under ~1 s** at p99; the write path never loses an accepted comment; the system keeps working when one stream suddenly has millions of viewers.",
          "Scale: one final with **1M concurrent viewers** and ~300 comments/s, spiking to **5,000/s** on a goal; alongside it, ~10,000 small streams with tens of viewers each. Writes are modest; the problem is **fan-out**: 5,000 comments/s × 1M viewers would be 5 billion deliveries per second.",
          "It's one-way and lossy-tolerant: a viewer doesn't need every comment on a giant stream, but must not see a frozen feed or a feed full of spam.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "Post: `POST /videos/{id}/comments {text, clientId}` → `{commentId, ts}`; `clientId` makes retries idempotent.",
          "Read history: `GET /videos/{id}/comments?before={cursor}&limit=50` for late joiners and scroll-back.",
          "Stream: `GET /videos/{id}/comments/stream` as **server-sent events**; each event carries `id: {commentId}` so a reconnecting client can send `Last-Event-ID`.",
          "Comment row: `(videoId, bucket, shard) → (ts, commentId, userId, text, status)`; commentIds are time-ordered (e.g. Snowflake) so sorting and resuming are cheap. Deletions are events too (`{type: delete, commentId}`).",
        ],
      },
      {
        h: "Why polling doesn't scale (and SSE vs WebSockets)",
        items: [
          "Polling every 3 s from 1.2M viewers is 400K requests/s, almost all answering \"nothing new\" or the same handful of comments. The database (or a cache in front of it) does the fan-out by brute force, and latency is half the poll interval at best.",
          "Long polling cuts empty responses but still costs a request per delivery and a reconnect after each one.",
          "**Server-sent events**: one long-lived HTTP response per viewer, server → client only, with automatic reconnect and `Last-Event-ID` built in. It passes through proxies and HTTP/2 multiplexes it. Ideal when viewers mostly read.",
          "**WebSockets** are bidirectional; worth it when the same connection also carries chat input, reactions at high rate, or presence. Posting a comment over plain HTTP is fine either way; it's rare compared with reading.",
        ],
      },
      {
        h: "The write path: store, then publish",
        items: [
          "Comment service: authenticate, check the per-account rate limit, run cheap synchronous checks (blocked words, banned user), write to the comments DB, then publish to the video's channel. Publishing after the write means a viewer never sees a comment that isn't stored.",
          "Partition key matters. `videoId` alone sends every comment on the final to one partition: 5,000 writes/s on one replica set times out. **`videoId#minute`** bounds partition size; adding a **shard suffix (0–15)** spreads the write rate; reads for a minute query 16 partitions in parallel.",
          "Also append to a small **recent buffer** per video (Redis list or stream, last ~1,000 comments): it serves late joiners and reconnect replays without touching the database.",
          "Wide-column stores (Cassandra, ScyllaDB, DynamoDB) fit: append-heavy, time-ordered, key-range reads, TTL for old streams if the product allows.",
        ],
      },
      {
        h: "Pub/sub: one channel per video",
        items: [
          "Each comment is published once to `video:{id}`. Realtime servers subscribe to the channels of the videos their connected viewers are watching, and push each message to those viewers.",
          "Cost of a comment = number of **servers** subscribed to its channel (pub/sub deliveries), plus number of **viewers** on those servers (pushes). The first is the pub/sub load; the second is spread across the realtime tier.",
          "Choices: Redis pub/sub (fast, fire-and-forget, fine because the DB and recent buffer are the record), Kafka topics partitioned by video (replayable but heavier per subscriber), or a purpose-built fan-out service with in-memory routing tables.",
          "Subscriptions change constantly as viewers come and go; servers subscribe when their first viewer of a video connects and unsubscribe when the last one leaves.",
        ],
      },
      {
        h: "Routing viewers to realtime servers",
        items: [
          "If the load balancer sends viewers to random servers, a stream with 20 viewers across 20 servers has someone on most servers, so **every server subscribes to almost every channel** and every comment is copied to most servers. Pub/sub deliveries grow with servers × streams.",
          "Route by **hash(videoId)** (consistent hashing at the edge or a routing service): all viewers of a small stream land on one server, so its comments are delivered once.",
          "A big stream doesn't fit on one server (~100K connections each), so it spans **as many servers as it needs** (assign a range of the ring, or a server group). Its comments are delivered once per server in that group, not once per server in the fleet.",
          "Rebalancing: when a stream grows, add servers to its group; new connections go there and existing ones stay. Connections are sticky; don't move them unless a server is draining.",
        ],
      },
      {
        h: "Giant streams: sample, rank and batch",
        items: [
          "No one can read 5,000 comments a second, and pushing them all to 1M viewers is 5 billion messages/s. Decide what a viewer *can* see: about **10 comments/s**.",
          "A **sampler** per big stream subscribes to the raw channel and republishes a selection to a sampled channel: comments from verified users, highly liked ones, a random slice of the rest. Each realtime server adds the few comments from that viewer's **friends** or the viewer's own (always shown).",
          "**Batch**: send one SSE event every 250 ms carrying several comments; 4 frames/s per viewer instead of 10+, and far fewer syscalls and TLS records.",
          "Small streams skip all of this; every comment is shown. The switch can be automatic above a comment rate threshold.",
        ],
      },
      {
        h: "Joining late and reconnecting without gaps or storms",
        items: [
          "Late join: **subscribe first, then fetch** the last 50 comments, and merge by commentId. Fetching first leaves a gap between the read and the subscription.",
          "When a realtime server dies, its ~100K viewers reconnect. If they all do it in the same second, accept capacity (TLS handshakes) is exceeded, half-done handshakes time out and retry, and recovery takes far longer: a **reconnect storm**. Clients must use **exponential backoff with jitter**.",
          "Resume: the client sends `Last-Event-ID`; the new server replays newer comments from the recent buffer before going live. The viewer sees no gap.",
          "Graceful deploys: drain servers by telling clients to reconnect over a window of minutes, not all at once.",
        ],
      },
      {
        h: "Spam, moderation and abuse",
        items: [
          "Spam waves are the real threat to a live feed: a few hundred bot accounts can outnumber genuine comments. **Per-account rate limits** (and slow mode for new or unverified accounts) at the comment service cut most of it before storage.",
          "Rank by trust in the sampler (account age, verification, history, friends), so what slips through is rarely shown.",
          "Heavier ML moderation runs **asynchronously** on the stream of comments; a removal is published as a delete event on the same channel and clients drop the comment.",
          "Creators and moderators get controls (slow mode, followers-only, blocked terms) that change the comment service's checks per stream.",
        ],
      },
      {
        h: "Multi-region, reactions, replay and cost",
        items: [
          "Viewers are worldwide: publish each comment to a regional pub/sub in every region **once** (cross-region replication of the channel), not from every realtime server across the ocean.",
          "Reactions (hearts, emojis) are far more frequent than comments; aggregate them per second per stream and send counts, not individual events.",
          "Replay with the recording: store each comment with its offset into the video and serve the comments for a time window as the viewer watches (the same bucketed rows, read by offset).",
          "Cost is dominated by connections and egress: SSE over HTTP/2, small JSON or binary frames, compression, batching, and idle connections that cost little memory (event-loop servers).",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Realtime server: SSE fan-out for the videos its viewers watch.
const viewers = new Map<string, Set<Conn>>();            // videoId -> connections on this server

app.get("/videos/:id/comments/stream", async (req, res) => {
  const vid = req.params.id;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const conn = { res, vid, user: req.user };
  if (!viewers.has(vid)) { viewers.set(vid, new Set()); await pubsub.subscribe(channelFor(vid), (m) => fanOut(vid, m)); }
  viewers.get(vid)!.add(conn);                              // subscribe BEFORE replaying, so there's no gap
  const last = req.headers["last-event-id"];
  const missed = last ? await recent.since(vid, last) : await recent.tail(vid, 50);   // Redis: last ~1,000 per video
  send(conn, missed);
  req.on("close", () => leave(conn));
});

// big streams subscribe to the sampled channel (~10/s, batched every 250 ms)
const channelFor = (vid: string) => (bigStreams.has(vid) ? \`video:\${vid}:sampled\` : \`video:\${vid}\`);

function fanOut(vid: string, batch: Comment[]) {
  for (const c of viewers.get(vid) ?? []) send(c, batch);
}
function send(c: Conn, batch: Comment[]) {
  if (!batch.length) return;
  c.res.write(\`id: \${batch.at(-1)!.id}\\ndata: \${JSON.stringify(batch)}\\n\\n\`);   // one SSE event per batch
}

// Client: reconnect with jittered exponential backoff; EventSource sends Last-Event-ID itself
let attempt = 0;
function connect() {
  const es = new EventSource(\`/videos/\${vid}/comments/stream\`);
  es.onopen = () => (attempt = 0);
  es.onerror = () => { es.close(); setTimeout(connect, Math.random() * Math.min(30_000, 1000 * 2 ** attempt++)); };
}`,
    },
    tradeoffs: [
      ["Polling", "Tiny audiences, simple stacks", "Requests grow with viewers, not comments; latency ≥ half the interval"],
      ["Server-sent events", "Read-mostly feeds", "Server → client only; one connection per viewer"],
      ["WebSockets", "Chat, presence, high-rate input", "Custom reconnect/resume; more proxy friction"],
      ["Store, then publish", "No phantom comments", "Write latency before fan-out"],
      ["Partition by videoId", "Small streams", "One hot partition for a giant stream"],
      ["videoId#minute#shard", "Giant streams", "Reads fan out to 16 partitions"],
      ["Random server assignment", "Simple load balancing", "Every server subscribes to every channel"],
      ["Route by hash(videoId)", "Few deliveries per comment", "Big streams need server groups; uneven load"],
      ["Sample + batch", "Millions of viewers", "Viewers don't see every comment"],
      ["Recent buffer + Last-Event-ID", "Gap-free reconnects", "Another store to keep warm"],
    ],
    questions: [
      "Design live comments for a stream with 5M viewers and 20K comments/s. What breaks first?",
      "Why not have clients poll for new comments every few seconds?",
      "SSE or WebSockets? What would make you switch?",
      "How do you store comments so one giant stream doesn't create a hot partition?",
      "How does a comment get from the writer to 1M screens? Count the deliveries.",
      "Why does it matter which realtime server a viewer connects to?",
      "Nobody can read 5,000 comments a second. What do you show, and where is that decided?",
      "A realtime server with 100K connections crashes. What happens next, and how do you make it invisible?",
      "A viewer joins mid-stream. How do they get recent comments without a gap or duplicates?",
      "600 bot accounts start posting spam. How do you keep the feed usable?",
    ],
    staff: [
      "Frames the problem as fan-out, not storage, and counts deliveries: servers per comment and viewers per server.",
      "Chooses SSE for read-mostly feeds and explains reconnect, Last-Event-ID and proxies; uses WebSockets only when needed.",
      "Designs the partition key for write rate (shard suffix) and size (time bucket) separately.",
      "Routes viewers by video so pub/sub cost tracks streams, and gives giant streams server groups plus sampling and batching.",
      "Plans for failure at connection scale: jittered reconnects, resume, graceful drains; and treats spam as a first-class load.",
    ],
  },
  {
    slug: "yelp-nearby",
    title: "Nearby Places (Yelp)",
    level: "Core",
    minutes: 30,
    summary: "\"Pizza near me, open now, good reviews\": why search doesn't belong on the primary database, geo indexes, choosing a radius that works downtown and in the suburbs, ranking that doesn't trust one 5-star review, opening hours across time zones, keeping the index fresh with CDC, correct rating aggregates, and caching by location cell.",
    tags: ["geospatial", "search", "read-heavy", "cdc", "ranking"],
    askedAt: ["Yelp", "Uber", "Google", "DoorDash"],
    diagram: `User ─► search API ─► cache (geohash cell, query, filters) ─miss─► search index (geo_point + text + hours)
          adaptive radius: 0.5 → 1 → 2 → 4 km until ≥ N results · ranker: relevance + Bayesian rating − distance
Owner ─► business service ─► primary DB (businesses)    Reviewer ─► review service ─► primary DB (reviews + sum/count, one txn)
Primary DB ─CDC (Debezium)─► Kafka ─► indexer ─► search index (seconds behind) · nightly rebuild as a backstop
Photos ─► object storage + CDN · details page ─► cache ─► primary/read replica`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: search businesses near a location by text (\"pizza\", \"vegan brunch\") and filters (open now, price, rating); view a business with photos and reviews; post a review (one per user per business); owners edit hours and details.",
          "Non-functional: search p99 under ~200 ms; results must be relevant (near, open, good) rather than merely close; edits such as \"permanently closed\" should show within seconds to minutes.",
          "Scale: ~200M businesses worldwide, a few billion reviews; ~20K searches/s on average with lunch and dinner peaks of 5×. Writes are tiny in comparison: a few hundred reviews and edits per second. It is **heavily read-dominated**, and businesses barely move.",
          "The interesting problems are search quality and freshness, not raw storage.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`GET /search?lat&lng&q=pizza&open_now=true&min_rating=4&cursor` → ranked businesses with distance, rating, review count, open status.",
          "`GET /businesses/{id}`, `GET /businesses/{id}/reviews?cursor`, `POST /businesses/{id}/reviews {stars, text}`, `PATCH /businesses/{id}` (owner).",
          "Primary store: `business(id, name, categories, lat, lng, geohash, tz, hours[], price, status, rating_sum, review_count)`, `review(business_id, user_id, stars, text, created_at)` with **unique (business_id, user_id)**.",
          "Search document: the fields you filter, match or rank on, denormalized: name, categories, `location: geo_point`, hours as UTC intervals for the week, rating, review_count, price, status.",
        ],
      },
      {
        h: "Why the primary database can't serve search",
        items: [
          "A search is a bounding box on lat/lng, a text match on name and categories, an hours check and a sort by a computed score. On a relational primary that's a scan of every row in the box plus string matching, hundreds of milliseconds each.",
          "At 20K searches/s (a few thousand after caching) the primary's CPU is pinned, and the **writes that matter** (reviews, owner edits) slow down with it.",
          "Use a **search engine** (Elasticsearch/OpenSearch, Solr, Vespa) with a geo field, an inverted index for text, and filters evaluated inside the index. Replicate it for read throughput; shard it by region.",
          "PostGIS on a read replica is a reasonable start for a small catalogue; the move to a search engine comes with text relevance and scale.",
        ],
      },
      {
        h: "Geo indexing in one page",
        items: [
          "**Geohash** interleaves lat/lng bits into a string; shared prefixes mean nearby cells. A radius query looks up the cell and its 8 neighbours (proximity crosses cell edges).",
          "**Quadtrees** split space only where points are dense, so each leaf holds a bounded number of businesses: good for static points with very uneven density.",
          "**S2 / H3** cover the sphere with hierarchical cells; a circle becomes a small set of cell ids to look up, at mixed resolutions.",
          "Search engines hide this behind `geo_point` with BKD trees and `geo_distance` filters; you still need the concepts to choose cache keys and shard boundaries. (See the Geo search deep dive for a playground.)",
        ],
      },
      {
        h: "Choosing the radius",
        items: [
          "A fixed radius fails at both ends: 1 km downtown holds hundreds of candidates to score; 1 km in the suburbs may hold none, and the user sees \"no results\" while there's sushi 3 km away.",
          "**Adaptive radius**: start small (500 m) and double until at least N candidates match (say 10–20), capped at a sensible maximum for the category.",
          "Or ask the index for the **k nearest** matching documents directly, then rank within them.",
          "Show the distance on each result so users understand why a place 4 km away is listed.",
        ],
      },
      {
        h: "Ranking: near, open, good",
        items: [
          "Score combines text relevance, distance (a decay, not a hard cut-off), rating, review count, open status, price match and personalization.",
          "The plain average misleads: one 5-star review beats 1,240 reviews averaging 4.7. Use a **Bayesian average**: `(C × m + sum) / (C + count)` with m = the overall mean and C = how many reviews you need before trusting a place (e.g. 20). New places start near the mean and move as evidence arrives.",
          "Two-phase ranking: the index returns the top ~200 by a cheap score; a ranker re-scores those with richer features (click-through, recency, user preferences).",
          "Paginate with a cursor tied to a fixed result snapshot, so page 2 doesn't repeat or skip places as scores change.",
        ],
      },
      {
        h: "Opening hours and time zones",
        items: [
          "\"Open now\" is easy to get wrong. Hours are entered in the business's **local time**; the server runs in UTC. Comparing local hours to the server clock shifts every result by the UTC offset.",
          "Hours that cross midnight (17:00–02:00) break the check `open ≤ now < close`; split them into two intervals or test `now ≥ open OR now < close`.",
          "Also handle daylight-saving changes, holiday hours and temporary closures.",
          "A practical approach: at index time, convert each business's weekly hours into **UTC minute-of-week intervals** (recomputed when DST changes) and filter with a range query on the current UTC minute of the week.",
        ],
      },
      {
        h: "Keeping the index fresh: CDC",
        items: [
          "Rebuilding the index nightly means a place that closed this morning stays in results all day, and users walk to a locked door.",
          "**Change data capture**: read the primary's change log (Debezium on the binlog/WAL) into Kafka; an indexer consumes it and upserts documents. Lag is seconds, and nothing is lost because the log is ordered and replayable.",
          "Avoid dual writes from the application (DB and index separately): one can fail and they drift. CDC or a transactional outbox gives one source of truth.",
          "Keep a periodic full rebuild into a new index (switch an alias) to fix any drift and to apply mapping changes.",
        ],
      },
      {
        h: "Reviews and rating aggregates",
        items: [
          "One review per user per business: a **unique constraint**; edits update the row.",
          "Keep `rating_sum` and `review_count` on the business for cheap reads. Update them **atomically in the same transaction** as the review insert: `UPDATE business SET rating_sum = rating_sum + ?, review_count = review_count + 1`. Read-modify-write in application code loses updates under concurrency, exactly when a place goes viral.",
          "At very high write rates for one row, shard the counter or aggregate asynchronously from the review stream, then periodically reconcile against the reviews table.",
          "Fraud: rate-limit reviewers, detect bursts and rings, and hold suspicious reviews out of the rating (Yelp's \"not recommended\" reviews).",
        ],
      },
      {
        h: "Caching, sharding and scale",
        items: [
          "Popular searches repeat: \"coffee\" near the same few blocks at 8 am. Cache by **(geohash cell, normalized query, filters)**, not exact coordinates; two people on the same block then share an entry, and the cache absorbs most of a lunch rush. Re-sort the cached candidates by exact distance per user.",
          "Short TTLs (30–60 s) keep open-now and closures acceptable; invalidate on CDC events for the cell if needed.",
          "Shard the index by **region** (a city's businesses together) so a query touches one shard; replicate each shard for read throughput and fail over within a region.",
          "Business pages and photos are served from caches and a CDN; reviews paginate from a read replica or a review store keyed by business.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Search: adaptive radius over a geo + text index, then Bayesian re-ranking.
const M = 3.7, C = 20;                                        // city mean rating, prior strength
const bayes = (sum: number, count: number) => (C * M + sum) / (C + count);

async function search(q: Query): Promise<Result[]> {
  const key = \`\${geohash(q.lat, q.lng, 6)}|\${normalize(q.text)}|\${q.filters}\`;   // ~1 km cell
  const cached = await cache.get(key);
  const cands = cached ?? (await candidates(q));
  if (!cached) await cache.set(key, cands, { ttl: 60 });
  return cands
    .map((b) => ({ b, d: haversineKm(q, b) }))                // exact distance per user
    .map(({ b, d }) => ({ b, d, score: b.textScore + bayes(b.ratingSum, b.reviewCount) - 0.25 * d }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 20);
}

async function candidates(q: Query) {
  const minuteOfWeekUtc = utcMinuteOfWeek(new Date());
  for (const km of [0.5, 1, 2, 4, 8, 16]) {
    const hits = await index.search({
      query: { bool: {
        must: [{ match: { text: q.text } }],
        filter: [
          { geo_distance: { distance: \`\${km}km\`, location: { lat: q.lat, lon: q.lng } } },
          { term: { status: "open" } },
          ...(q.openNow ? [{ term: { openIntervalsUtc: minuteOfWeekUtc } }] : []),  // integer_range field, precomputed per tz
        ],
      } },
      size: 200,
    });
    if (hits.length >= 20 || km === 16) return hits;
  }
}

// Review: one per user per place; aggregates updated in the same transaction, never read-modify-write.
await db.tx(async (t) => {
  await t.query("INSERT INTO review (business_id, user_id, stars, text) VALUES ($1, $2, $3, $4)", [bid, uid, stars, text]);
  await t.query("UPDATE business SET rating_sum = rating_sum + $2, review_count = review_count + 1 WHERE id = $1", [bid, stars]);
});`,
    },
    tradeoffs: [
      ["Search on the primary (SQL)", "Tiny catalogues", "Scans and string matching; competes with writes"],
      ["PostGIS on a replica", "Moderate scale, simple text", "Limited relevance ranking"],
      ["Search engine (geo + text)", "Relevance at scale", "Another system to sync and operate"],
      ["Fixed radius", "Uniform density", "Empty suburbs, overloaded downtowns"],
      ["Adaptive radius / k-nearest", "Real cities", "Several index calls in sparse areas"],
      ["Plain average rating", "Never for ranking", "Small samples dominate"],
      ["Bayesian average", "Ranking by quality", "Needs a tuned prior"],
      ["Nightly rebuild", "Backstop, mapping changes", "Hours of staleness"],
      ["CDC into the index", "Seconds of freshness", "Pipeline to run (Kafka, indexer)"],
      ["Cache by geohash cell", "Peaks, popular areas", "Results computed for the cell, re-sorted per user"],
    ],
    questions: [
      "Design \"restaurants near me\" for 200M businesses and 20K searches/s.",
      "Why not run nearby search as SQL on the main database?",
      "How do geohashes find nearby places, and what goes wrong at cell edges?",
      "A fixed 1 km radius returns nothing in the suburbs. What do you do?",
      "A new place with one 5-star review ranks above a 4.7 with 1,240 reviews. How do you fix ranking?",
      "How do you implement \"open now\" correctly across time zones and overnight hours?",
      "A business closes; how long until it disappears from search, and how do you make that seconds?",
      "How do you keep the average rating correct when a place gets 200 reviews a second?",
      "How do you cache search results when every user has different coordinates?",
      "How would you shard the search index, and what happens to a query near a shard boundary?",
    ],
    staff: [
      "Separates the write path (primary DB, reviews) from the read path (search index) and connects them with CDC rather than dual writes.",
      "Treats result quality as the product: adaptive radius, Bayesian ratings, distance decay, open-now correctness.",
      "Gets time right: local hours, time zones, DST, intervals crossing midnight, precomputed UTC intervals.",
      "Keeps aggregates correct under concurrency (atomic updates or reconciled async counters) and guards against review fraud.",
      "Caches by quantized location and shards by region, re-sorting per user, and knows the boundary cases.",
    ],
  },
  {
    slug: "chatgpt",
    title: "LLM Chat App (ChatGPT-style)",
    level: "Staff+",
    minutes: 35,
    summary: "A chat product on top of large language models: streaming tokens, conversations as message trees, GPU serving with continuous batching and KV caches, building a context that fits, routing to cached prefixes, paid vs free tiers under load, token-based rate limits, resumable streams, and cost per message.",
    tags: ["llm", "streaming", "ai", "gpu", "rate-limiting"],
    askedAt: ["OpenAI", "Google", "Meta", "Microsoft"],
    diagram: `User ◄─SSE─► chat service ─► conversations DB (message tree per conversation)
   chat service ─► context builder (system prompt + summary of old turns + recent turns + memory/files, within budget)
   ─► LLM gateway (auth, tier queues, tokens-per-minute limits, route by conversationId → replica with cached prefix)
   ─► inference fleet (continuous batching, paged KV cache, prefix cache) ─tokens─► gateway ─► chat service
chat service ─► stream buffer (messageId → tokens; client resumes with offset) ─► user
safety classifiers on input and on streamed output · async jobs for long tasks (files, research, titles, summaries)`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: send a message and get a streamed answer; keep conversations with history, titles, edit/regenerate (branches); upload files; share; paid and free tiers with different models and limits.",
          "Non-functional: **first token in under ~1 s**, then a steady stream; no lost answers; fair service for paying users under load; cost per message small enough for a free tier to exist.",
          "Scale: tens of millions of daily users; peaks of ~200 requests/s per 100 GPUs in this lesson's model (real fleets are far larger). An answer is ~400 output tokens generated at ~30 tokens/s per conversation, so each one occupies a GPU slot for ~13 s.",
          "The unit of capacity is **tokens per second per GPU**, not requests per second. Output tokens (decode) are the expensive part; input tokens (prefill) are processed in parallel and are cheaper per token, but long prompts still cost compute and GPU memory.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /conversations/{id}/messages {content, parentId, model}` → `{messageId}`, then `GET /messages/{messageId}/stream` (SSE). Splitting create and stream makes the stream resumable.",
          "A conversation is a **tree** of messages: editing a prompt or regenerating creates a sibling branch; the UI shows one path. `message(conversationId, messageId, parentId, role, content, model, tokens, createdAt)`, partitioned by conversationId.",
          "Conversation metadata (title, last activity, summary of older turns, memory) is kept separately for the sidebar and the context builder.",
          "Usage records per message (input, cached and output tokens) feed quotas and billing.",
        ],
      },
      {
        h: "Streaming responses",
        items: [
          "Generating 400 tokens at 30 tokens/s takes ~13 s. Returning the whole answer at the end means 13 s of spinner; **streaming** shows the first words after ~0.5 s and lets people read while the rest is generated. Same total time, very different experience.",
          "**Server-sent events** fit: one HTTP response, server → client, events like `{type: delta, text}` and a final `{type: done, usage}`; works through proxies and HTTP/2. WebSockets are an option if the same channel also carries voice or tool interactions.",
          "Send small batches of tokens (every ~50 ms) rather than one network write per token; flush promptly so proxies don't buffer.",
          "The key latency metrics are **time to first token** and **inter-token latency**, both at p95, per model and tier.",
        ],
      },
      {
        h: "Serving on GPUs: batching and the KV cache",
        items: [
          "A GPU generates one token for many sequences in the same step, so throughput depends on how many sequences run together (the batch).",
          "**Static batching** starts a batch together and ends it when its longest answer ends: slots that finished early sit idle, and new requests wait for the next batch. **Continuous batching** (vLLM, TensorRT-LLM, TGI) refills a slot at the next step as soon as a sequence finishes, roughly doubling throughput and cutting first-token waits.",
          "The **KV cache** stores attention keys and values for every token already processed. It grows with context length and lives in GPU memory, so long prompts mean fewer sequences per GPU. Paged attention allocates it in blocks to avoid fragmentation.",
          "Capacity planning: tokens/s per GPU at the target latency × GPUs = fleet capacity; compare with peak demand in token-equivalents (output + discounted input). Autoscale on queue depth and GPU utilization, keeping warm headroom because model replicas start slowly.",
        ],
      },
      {
        h: "Building the context",
        items: [
          "The model is stateless: every request must include what it should know. Resending the whole conversation grows cost every turn and eventually overflows the context window.",
          "The **context builder** assembles, within a token budget: system prompt → user memory/preferences → summary of older turns → the last few turns verbatim → retrieved snippets from uploaded files → the new message.",
          "Summaries are refreshed asynchronously every N turns (a cheap model call), stored on the conversation.",
          "Put stable content first (system prompt, memory, summary) so it forms a **cacheable prefix**; put the changing parts last.",
        ],
      },
      {
        h: "Routing and prompt caching",
        items: [
          "If a replica already has a conversation's prefix in its KV/prefix cache, prefill for those tokens is skipped: lower first-token latency and less GPU work.",
          "Random load balancing scatters a conversation across replicas, so the cache is almost never there. **Route by conversationId** (consistent hashing over replicas of the model), falling back to the least-loaded replica when the preferred one is saturated.",
          "Provider APIs expose this as prompt caching with discounted cached input tokens; a gateway in front of several providers or regions should keep a conversation sticky too.",
          "Model routing: small fast models for titles and summaries, the large model for answers; failover to another region or provider when one is unhealthy.",
        ],
      },
      {
        h: "Tiers, priority and shedding load",
        items: [
          "Demand spikes (a launch, a viral moment) outrun GPU capacity, and GPUs can't be added in seconds. With one FIFO queue, everyone waits, including paying customers.",
          "Give each tier its own queue and serve them by priority or weighted share; **paid traffic is never stuck behind free**.",
          "Free tier: per-user quotas (messages per few hours), downgrade to a smaller model when busy, and an honest \"at capacity\" message when the queue is too long, rather than letting requests time out after a minute.",
          "Keep the queue bounded: a request that will wait 60 s is better rejected immediately.",
        ],
      },
      {
        h: "Rate limits and abuse",
        items: [
          "Requests per minute isn't enough: one request with a 30K-token prompt costs as much as dozens of short ones. Limit **tokens per minute** (input + output) as well as requests, per API key, per user and per organization.",
          "Token buckets in Redis, checked at the gateway before a request reaches the GPU queue; reserve the estimated tokens up front and reconcile with the actual count afterwards.",
          "Return 429 with `Retry-After` so well-behaved clients back off; detect scripted abuse of the consumer app (many accounts, automation) separately.",
          "Cap maximum output tokens per request and per tier.",
        ],
      },
      {
        h: "Resumable generation and reliability",
        items: [
          "Mobile connections drop and people refresh. If generation is tied to the HTTP connection, the half-written answer is lost, the GPU work is wasted and the user regenerates, adding load.",
          "Decouple them: the worker writes tokens to a **stream buffer** keyed by messageId (e.g. a Redis stream); the client reads with an offset and on reconnect resumes from where it was. The completed message is saved to the conversation store.",
          "If the user really cancels (Stop), propagate cancellation to the inference server to free the slot.",
          "Make message creation idempotent (client-generated id) so retries don't produce duplicate turns.",
        ],
      },
      {
        h: "Safety, tools, files and cost",
        items: [
          "Safety classifiers check input before generation and the **streamed output** in chunks (they can stop the stream); policy decisions are logged.",
          "Tools (web search, code execution, image generation) run as separate services the model calls; long tasks (deep research, large file analysis) run as async jobs with progress events and notifications.",
          "Files: upload to object storage, extract text, chunk and embed for retrieval into the context.",
          "Cost per message = GPU-seconds × GPU price. The biggest levers are continuous batching, prefix caching, shorter contexts, smaller models for easy tasks, and quantization; track cost per tier and per feature.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Chat service: create the message, generate in the background, stream from a resumable buffer.
app.post("/conversations/:cid/messages", async (req, res) => {
  const msgId = req.body.clientMessageId;                        // idempotent retries
  await conversations.addMessage(req.params.cid, { id: msgId, parentId: req.body.parentId, role: "user", content: req.body.content });
  const answerId = await conversations.reserveAnswer(req.params.cid, msgId);
  await limiter.reserve(req.user, estimateTokens(req.body.content) + MAX_OUTPUT);   // tokens/min per user + key
  generate(req.params.cid, answerId, req.user.tier).catch(log);   // NOT tied to this HTTP request
  res.json({ answerId });
});

async function generate(cid: string, answerId: string, tier: Tier) {
  const prompt = await contextBuilder.build(cid, { budget: 8_000 });   // system + memory + summary + recent turns
  const replica = gateway.pick(model(tier), { stickyKey: cid });       // reuse the cached prefix
  let text = "";
  for await (const delta of replica.generate(prompt, { maxTokens: MAX_OUTPUT, priority: tier })) {
    text += delta;
    await redis.xadd(\`stream:\${answerId}\`, "*", "d", delta);        // resumable stream buffer
  }
  await redis.xadd(\`stream:\${answerId}\`, "*", "done", "1");
  await conversations.saveAnswer(cid, answerId, text);
  await limiter.reconcile(cid, replica.lastUsage);                     // actual tokens used
}

// SSE: read from the buffer from the client's offset; reconnects continue where they left off
app.get("/messages/:id/stream", async (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  let from = (req.headers["last-event-id"] as string) ?? "0";
  for (;;) {
    const batch = await redis.xread("BLOCK", 15_000, "STREAMS", \`stream:\${req.params.id}\`, from);
    for (const [id, f] of entries(batch)) {
      res.write(\`id: \${id}\\ndata: \${JSON.stringify(f)}\\n\\n\`);
      from = id;
      if (f.done) return res.end();
    }
  }
});`,
    },
    tradeoffs: [
      ["Return the full answer", "Short, machine-consumed outputs", "Seconds of blank screen"],
      ["Stream over SSE", "Chat UIs", "Long-lived connections; must flush and resume"],
      ["Static batching", "Offline jobs with equal lengths", "Idle slots, long first-token waits"],
      ["Continuous batching", "Interactive serving", "Scheduler complexity; KV memory management"],
      ["Resend whole history", "Very short chats", "Cost grows every turn; window overflow"],
      ["Summary + recent turns", "Long conversations", "Summaries lose detail; extra model calls"],
      ["Random routing", "Stateless backends", "No prefix-cache reuse"],
      ["Route by conversation", "Prefix caching", "Hot spots; needs overflow fallback"],
      ["One FIFO queue", "Single tier", "Paid users wait behind free spikes"],
      ["Tier queues + quotas + shedding", "Mixed free/paid", "Free users see \"at capacity\""],
    ],
    questions: [
      "Design ChatGPT: what happens between pressing Enter and the first word appearing?",
      "Why stream tokens, and how do you do it over HTTP?",
      "What limits how many conversations one GPU can serve at once?",
      "Explain static vs continuous batching and why it matters for latency.",
      "A conversation is 200 turns long. What do you send to the model?",
      "How does routing affect prompt caching and cost?",
      "A viral launch triples free traffic. How do you protect paying users?",
      "One customer's script sends huge prompts in a loop. How do you rate-limit it?",
      "The user's phone switches from Wi-Fi to cellular mid-answer. What should happen?",
      "Estimate the GPU cost of a message and name the three biggest levers to reduce it.",
    ],
    staff: [
      "Plans capacity in tokens/s per GPU and cost per message, and knows decode vs prefill costs.",
      "Explains continuous batching, KV-cache memory limits and why long contexts reduce concurrency.",
      "Designs the context builder and prompt layout for caching, and routes for cache locality with overflow fallback.",
      "Protects paid users with tier queues, token-based limits, bounded queues and graceful degradation.",
      "Decouples generation from connections (resumable streams, idempotent message creation, cancellation).",
    ],
  },
  {
    slug: "metrics-monitoring",
    title: "Metrics & Monitoring System",
    level: "Advanced",
    minutes: 30,
    summary: "A Prometheus/Datadog-style platform: labelled time series, pull vs push collection, a buffered ingestion pipeline, compressed time-series storage, cardinality limits, downsampling and retention tiers, fast dashboard queries, alerting that pages once with the cause, and monitoring the monitoring.",
    tags: ["time-series", "observability", "alerting", "kafka", "compression"],
    askedAt: ["Datadog", "Google", "Amazon", "Meta"],
    diagram: `Services & exporters ◄─scrape every 15 s─ collectors ─► distributor (series limits, relabel rules)
   ─► Kafka (partitioned by series hash) ─► ingesters (head block in memory + WAL)
   ─► 2-hour blocks in object storage ◄─► compactor (merge, downsample to 5m / 1h, apply retention)
dashboards ─► query frontend (split by day, cache) ─► queriers ─► ingesters (recent) + object storage (history)
rule evaluator ─► queriers;  alerts ─► Alertmanager (group, inhibit, route) ─► on-call
Alertmanager ─heartbeat─► watchdog in another region ─► on-call when the heartbeat stops`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: collect numeric metrics (counters, gauges, histograms) from every service and host; store them; query them for dashboards; evaluate alert rules and notify the right on-call person.",
          "Non-functional: ingest **millions of samples per second** without losing data; recent data queryable within ~30 s; dashboards load in a second or two; alerts fire within a minute or two of a real problem; the system must be **more available than what it monitors**.",
          "This lesson's numbers: **10M active series**, each scraped every 15 s → ~667K samples/s; ingest capacity 1.2M samples/s; 15 months of retention.",
          "Raw storage would be 16 bytes per sample (8-byte timestamp + 8-byte float): 667K × 86,400 × 16 B ≈ **920 GB/day**. Compression and downsampling are not optional.",
        ],
      },
      {
        h: "Data model & API",
        items: [
          "A **series** is a metric name plus a set of labels: `http_requests_total{service=\"checkout\", status=\"500\", region=\"eu-1\"}`. Each unique label combination is a separate series with its own stream of `(timestamp, value)` samples.",
          "Series ids are a hash of the sorted labels. An **inverted index** maps each `label=value` to the series that have it, so `{service=\"checkout\", status=~\"5..\"}` is an intersection of posting lists.",
          "Counters only go up (and reset on restart); queries take `rate()` over a window. Histograms are a set of bucket counters from which percentiles are estimated: you can't average p99s across hosts, but you can sum buckets.",
          "APIs: a write endpoint (remote write, batches of samples), a query API (instant and range queries in a PromQL-like language), and rule and alert management.",
        ],
      },
      {
        h: "Collection: pull vs push",
        items: [
          "**Pull** (Prometheus): collectors scrape each target's `/metrics` endpoint on a schedule found through service discovery. A failed scrape is itself a signal (`up == 0`), targets can't flood you, and you can curl an endpoint to debug it.",
          "**Push** (StatsD, OpenTelemetry, Datadog agents): clients send to a collector. Needed for short-lived jobs (a batch job that exits before a scrape), clients behind NAT, and serverless functions.",
          "Most platforms do both: a local agent per host or cluster scrapes nearby targets and **remote-writes** batches to the central pipeline, buffering locally if the pipeline is unreachable.",
          "Scrape interval is a cost dial: 15 s vs 60 s is 4× the samples. Use 10–15 s for service health and 60 s for slow-moving infrastructure metrics.",
        ],
      },
      {
        h: "Ingestion pipeline",
        items: [
          "Collectors → **distributor** (validate, apply relabel rules and per-tenant limits) → **Kafka**, partitioned by series hash → **ingesters** that own those partitions.",
          "The log absorbs bursts: an agent reconnecting after a 30-minute partition replays its backlog at many times its normal rate. Written straight to the ingesters, that burst is rejected and samples are dropped; through Kafka it becomes **lag** that drains in minutes.",
          "Kafka also decouples deploys and failures: ingesters can restart and resume from their committed offset; a new consumer (an anomaly detector, a billing pipeline) can read the same stream.",
          "Without Kafka, the usual design replicates each write to 3 ingesters (quorum of 2) chosen by a hash ring, so losing one ingester loses no data.",
        ],
      },
      {
        h: "Storage: head block, WAL and compression",
        items: [
          "Ingesters keep the most recent ~2 hours of each series in memory (the **head block**), append each sample to a **write-ahead log** for crash recovery, and every 2 hours cut an immutable block (chunks + index) to object storage.",
          "**Gorilla compression** (from Facebook's in-memory TSDB): timestamps are stored as **delta-of-deltas**; with a regular 15 s scrape the delta-of-delta is 0, encoded in **one bit**. Values are XORed with the previous value; slowly changing values share most bits, so only the few meaningful bits are stored.",
          "Result: ~1.37 bytes per sample instead of 16, a ~12× saving: ~80 GB/day instead of ~920 GB for 10M series.",
          "Head memory is the binding constraint: ~4 KB per active series (chunks, labels, index entries) means 10M series ≈ 40 GB across the ingesters. Memory grows with **active series**, not with samples.",
        ],
      },
      {
        h: "Cardinality: the number-one risk",
        items: [
          "Every distinct label value multiplies the number of series. `http_requests_total` with 50 endpoints × 5 status codes × 300 pods = 75K series. Add `user_id` with 10M users and it's billions.",
          "A single bad deploy can add tens of millions of series in minutes; ingester memory blows past its limit, ingesters are OOM-killed, replay their WAL, and die again. **Every team** loses data, not just the one that caused it.",
          "Defences: per-tenant and per-metric **active series limits** enforced at the distributor (new series beyond the limit are rejected with an error the team sees); **relabel rules** that drop or rewrite offending labels; cardinality dashboards per team; CI linting of metric definitions.",
          "Rule of thumb: labels are for bounded dimensions (service, region, status class). Unbounded values (user ids, request ids, URLs with ids) belong in logs and traces, not metrics.",
        ],
      },
      {
        h: "Downsampling and retention tiers",
        items: [
          "Nobody needs 15-second resolution for a graph of last quarter. The **compactor** merges 2-hour blocks into larger ones and writes **rollups**: 5-minute and 1-hour aggregates (min, max, sum, count per series, so averages and rates still work).",
          "Typical tiers: raw for 15 days → 5-minute for 90 days → 1-hour for 15 months. A 30-day graph read from 1-hour rollups touches 720 points per series instead of 172,800.",
          "Retention is applied by deleting whole blocks past their age: cheap, since blocks are immutable.",
          "Object storage (S3/GCS) makes long retention affordable; ingesters and queriers stay stateless or cache-only for history.",
        ],
      },
      {
        h: "Querying: fan-out, recording rules and caching",
        items: [
          "A **query frontend** splits a long range into day-sized pieces, runs them in parallel on **queriers**, and caches each piece by its step-aligned range, so the next refresh only computes the newest piece.",
          "Queriers read recent data from ingesters and history from object storage (through a store gateway that caches block indexes), choosing rollups automatically for long ranges.",
          "**Recording rules** precompute expensive expressions every minute, e.g. `service:request_latency_p99:5m` from thousands of histogram series, and store them as new, low-cardinality series. Dashboards and alerts read those.",
          "During an incident hundreds of engineers open the same dashboard at once. Raw 30-day queries over hundreds of series scan ~100M samples each and time out exactly when needed; rollups, recording rules and the cache turn that into ~0.4M samples and a sub-second load. Add per-query sample limits to stop one bad query from starving the rest.",
        ],
      },
      {
        h: "Alerting: rules, durations, grouping and routing",
        items: [
          "A rule evaluator runs alert expressions on a schedule (every 15–60 s): `error_rate{service=\"checkout\"} > 0.02 for 1m`. The **`for` duration** requires the condition to hold for consecutive evaluations, filtering one-sample blips; **hysteresis** (fire above 90, resolve below 88) stops alerts flapping around a threshold.",
          "Prefer alerting on **symptoms users feel** (error rate, latency, SLO burn rate) over causes (CPU, disk). A multi-window burn-rate alert pages when the error budget is being consumed fast enough to matter.",
          "**Alertmanager** deduplicates alerts from redundant evaluators, **groups** them (by cluster and alert name, so 500 HostDown alerts become one notification), applies **inhibition** (suppress HostDown while NetworkPartition fires for the same cluster), silences during maintenance, and **routes** by team and severity: pages for urgent, tickets for the rest.",
          "Every page should be actionable and link to a runbook and dashboard. Track pages per on-call shift; noisy alerts get fixed or deleted.",
        ],
      },
      {
        h: "Monitoring the monitoring",
        items: [
          "If monitoring runs in the same region or cluster as production, an outage takes both down: dashboards go blank, no rule evaluates, nobody is paged. **Missing data looks like no problems.**",
          "**Dead man's switch**: an always-firing `Watchdog` alert is sent continuously to an external service in another region or provider; if it stops arriving, that service pages on-call.",
          "**Blackbox probes** from outside (other regions, a third-party checker) hit public endpoints and alert independently of internal metrics.",
          "Alert on absent data (`absent(up{job=\"checkout\"})`), on scrape failures, and on the pipeline itself: ingestion lag, dropped samples, rule evaluation failures, notification failures. Keep a small, separate meta-monitoring stack for this.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Distributor: enforce limits before anything reaches storage, then hand off to Kafka.
async function write(tenant: string, batch: Sample[]) {
  const accepted: Sample[] = [];
  for (const s of relabel(batch, rules[tenant])) {            // e.g. drop the user_id label
    const id = seriesId(s.labels);                             // hash of sorted labels
    if (!(await activeSeries.has(tenant, id))) {
      if ((await activeSeries.count(tenant)) >= limits[tenant].maxSeries) {
        rejected.inc({ tenant, reason: "series_limit" });      // the tenant sees this, others are safe
        continue;
      }
      await activeSeries.add(tenant, id);
    }
    accepted.push({ ...s, id });
  }
  await kafka.send(accepted.map((s) => ({ key: s.id, value: encode(s) })));   // partition by series
}

// Rule evaluator: 'for' duration + hysteresis so one blip or a value hovering at the line doesn't page.
function evaluate(rule: Rule, value: number, now: number) {
  const st = state.get(rule.name) ?? { pendingSince: null as number | null, firing: false };
  if (!st.firing) {
    if (value > rule.fireAbove) {
      st.pendingSince ??= now;
      if (now - st.pendingSince >= rule.forMs) { st.firing = true; alertmanager.post(rule.labels, value); }
    } else st.pendingSince = null;
  } else if (value < rule.resolveBelow) {                         // e.g. fire above 90, resolve below 88
    st.firing = false; st.pendingSince = null; alertmanager.resolve(rule.labels);
  }
  state.set(rule.name, st);
}

// Alertmanager route (config): group, inhibit, route by team and severity.
// route: { group_by: [cluster, alertname], group_wait: 30s, routes: [{ match: { severity: page }, receiver: pagerduty }] }
// inhibit_rules: [{ source_match: { alertname: NetworkPartition }, target_match_re: { alertname: HostDown|ScrapeFailed }, equal: [cluster] }]`,
    },
    tradeoffs: [
      ["Pull (scrape)", "Long-running services, service discovery", "Short-lived jobs and NAT'd clients need a push gateway"],
      ["Push (agents / OTLP)", "Batch jobs, serverless, edge", "Clients can flood you; no free up/down signal"],
      ["Write straight to ingesters", "Small, single-region setups", "Bursts and replays are dropped"],
      ["Kafka between collectors and storage", "Large, multi-region ingest", "Another system to run; seconds of lag"],
      ["Raw 16-byte samples", "Nothing at scale", "~12× more storage and I/O"],
      ["Gorilla-style compression", "Regular scrapes, slowly changing values", "CPU to encode/decode; irregular data compresses worse"],
      ["Keep raw data forever", "Short retention", "Slow long-range queries, high storage cost"],
      ["Rollups (5m, 1h) + retention tiers", "Long-range dashboards", "Lose detail; spikes shorter than the rollup are averaged out (keep max)"],
      ["Alert on every cause (CPU, disk, host down)", "Small fleets", "Alert storms and fatigue"],
      ["Alert on symptoms / SLO burn, grouped and inhibited", "Production on-call", "Needs good SLOs and dashboards to find the cause"],
    ],
    questions: [
      "Design a metrics platform for 10M active series. Walk through what happens to one sample.",
      "Pull or push? When would you use each?",
      "How does a time-series database compress samples so well?",
      "A team adds a user_id label to a counter. What happens, and how do you prevent it?",
      "Why put Kafka between the collectors and the storage nodes?",
      "Dashboards time out during every incident. What do you change?",
      "What are recording rules and why do they matter?",
      "Five hundred hosts become unreachable and on-call gets a thousand pages. How do you fix the alerting?",
      "An alert on CPU > 90% keeps firing and resolving. How do you fix it, and what should you alert on instead?",
      "The region running your monitoring goes down. How would you find out?",
    ],
    staff: [
      "Sizes ingest, memory and storage from active series, scrape interval and bytes per sample, and knows memory scales with active series.",
      "Treats cardinality as the main operational risk: per-tenant limits, relabel rules, ownership dashboards and linting.",
      "Designs storage tiers (head + WAL, immutable blocks in object storage, compaction, rollups, retention) and query paths (splitting, caching, recording rules, query limits).",
      "Builds alerting around user-facing symptoms and SLO burn, with durations, hysteresis, grouping, inhibition and routing, and measures page quality.",
      "Makes monitoring independent of what it monitors: separate failure domain, dead man's switch, blackbox probes, absent-data alerts.",
    ],
  },
  {
    slug: "zero-downtime-db-migration",
    title: "Zero-Downtime Database Migration (e.g. MySQL → MongoDB)",
    level: "Staff+",
    minutes: 26,
    summary:
      "Move a live system from one database to another, including a different kind of database such as MySQL → MongoDB, with no failed requests and no lost data: data-model translation, snapshot + backfill, CDC sync, verification and shadow reads, gradual read cutover, a drained write cutover and a reversible rollback window.",
    tags: ["migration", "cdc", "zero-downtime", "mysql", "mongodb", "cutover"],
    askedAt: ["Stripe", "Shopify", "Uber", "Amazon"],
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
    minutes: 28,
    summary:
      "Rename a column, change a type or split a table on a large, busy database without locking it or breaking running code: why ALTER TABLE is dangerous, rolling deploys, expand/contract, throttled backfills, verification and flagged read switches, safe contraction, metadata locks and lock timeouts, and online table rewrites with gh-ost.",
    tags: ["migration", "schema", "zero-downtime", "ddl", "gh-ost"],
    askedAt: ["GitHub", "Shopify", "Stripe", "Meta"],
    diagram: `migration CI (lint DDL, lock_timeout) ─► primary DB (users: name + full_name during the change)
app pods v1 / v2 / v3 ◄─ feature flag (which column to read) ─► primary DB
backfill worker ─5K-row batches─► primary ─replication─► replicas ─lag─► throttle backfill / gh-ost
verifier ─chunk checksums (name vs full_name)─► primary
table rewrite: primary ─binlog─► gh-ost ─copy + apply─► shadow table ─atomic RENAME─► users`,
    sections: [
      {
        h: "Why schema changes are dangerous",
        items: [
          "Some DDL **rewrites the whole table** (changing a column type, some defaults, adding a primary key). On a 500 GB table that's minutes to hours, and depending on the engine and algorithm, writes (or everything) are blocked meanwhile.",
          "Even instant DDL needs a brief **exclusive metadata lock**. If a long query holds a shared lock, the ALTER waits, and **every query behind the ALTER waits too**: a one-millisecond change becomes an outage.",
          "Breaking changes (rename, drop, change meaning) break the **code that's still running**. During a deploy that's always some of it.",
          "Replicas replay DDL and big updates too; a change that's fine on the primary can leave replicas minutes behind.",
        ],
      },
      {
        h: "Old and new code run together",
        items: [
          "A rolling deploy replaces pods a few at a time, so for minutes **v1 and v2 serve traffic side by side**. Canaries, multiple regions and rollbacks stretch that to hours or days.",
          "So every schema change must be compatible with **both the code before and the code after** it. Renaming a column in place breaks every pod that hasn't been updated yet; deploying code first breaks every pod that has.",
          "The same applies to other consumers of the table: analytics jobs, CDC pipelines, other services reading the same database (one more reason each service should own its data).",
          "Rule: schema changes and code changes go out as **separate deploys**, ordered so each one works with what's already running.",
        ],
      },
      {
        h: "Expand / contract (parallel change)",
        items: [
          "Example: rename `name` → `full_name`. Never rename in place.",
          "**Expand**: add `full_name` (nullable, no default, so no rewrite). Nothing reads it yet.",
          "**Dual write**: deploy v2, which writes both columns and reads `name` (with a flag to read `full_name`).",
          "**Backfill** existing rows, **verify**, then **switch reads** with the flag.",
          "**Contract**: deploy v3 that uses only `full_name`, wait a bake period, then drop `name`. Each step is a separate, reversible deploy.",
        ],
      },
      {
        h: "Backfilling without hurting production",
        items: [
          "Never `UPDATE users SET full_name = name` in one statement: it locks rows for its whole duration, bloats undo/WAL, and replicas must replay it serially.",
          "Walk the primary key in **small batches** (1K–10K rows), each its own short transaction: `UPDATE ... WHERE id > ? AND id <= ? AND full_name IS NULL`.",
          "**Throttle on replica lag**: pause when lag exceeds ~1 s; also back off on primary CPU and lock waits. Replicas apply changes more slowly than the primary writes them, so primary health alone isn't a safe signal.",
          "Make it **resumable and idempotent** (checkpoint the last id; re-running is harmless). 50M rows at 120K rows/s is ~7 minutes; 2 billion rows is hours to days, which is fine.",
        ],
      },
      {
        h: "Verify, then switch reads",
        items: [
          "Dual writes must be live on **every** pod before the backfill starts. Otherwise edits made by old code to rows that were already copied never reach the new column, and nobody notices until reads switch.",
          "Verify with **chunked checksums** (`COUNT`, `SUM(CRC32(...))` per id range) comparing old and new columns, and re-copy mismatched chunks.",
          "Switch reads with a **feature flag**, ideally a percentage first, comparing results (shadow reads) before going to 100%.",
          "Rollback at this stage is just flipping the flag back: both columns are still being written.",
        ],
      },
      {
        h: "Contract: removing the old",
        items: [
          "Deploy v3, which uses only the new column, everywhere first. Only then drop the old column: if v2 pods still write `name` when it disappears, every write from them fails.",
          "Wait a **bake period** (days) before dropping: rolling back to v2 must remain possible, and v2 needs `name`.",
          "Check that nothing else uses the column: query logs, ORM models, reports, CDC consumers, views.",
          "Some ORMs select every column or cache the schema at startup; mark the column ignored in the ORM a deploy before dropping it.",
        ],
      },
      {
        h: "Locks: why a fast ALTER can still cause an outage",
        items: [
          "MySQL and Postgres both take a table-level lock for DDL, even for metadata-only changes. Lock requests queue in order: a waiting exclusive request blocks all **later** shared requests, i.e. normal queries.",
          "So: long transaction or report holds the table → ALTER waits → every new query waits behind the ALTER → connection pools fill → the site is down until the long query ends.",
          "Fix: run DDL with a **short lock timeout** (`SET lock_timeout = '2s'` in Postgres, `lock_wait_timeout` in MySQL) and retry with backoff. The worst case becomes a 2-second hiccup.",
          "Also kill or avoid long-running transactions on OLTP tables, and run analytics on replicas or a warehouse.",
        ],
      },
      {
        h: "Rewriting big tables online",
        items: [
          "**gh-ost** (MySQL): creates a shadow table `_users_gho` with the new schema, copies rows in chunks, and tails the **binlog** to apply changes made during the copy. When caught up, it swaps tables with an atomic `RENAME`, which needs only a brief lock.",
          "It throttles on replica lag and custom checks, can be paused, and lets you choose when to cut over. Because it reads the binlog rather than using triggers, it adds little load to the primary.",
          "**pt-online-schema-change** does the same with triggers on the original table, which adds write overhead and lock contention.",
          "Costs: extra disk for a full copy, hours of copying for huge tables, and care with foreign keys (which point at the old table).",
        ],
      },
      {
        h: "Engine specifics",
        items: [
          "**Postgres**: adding a nullable column, or one with a constant default (since v11), is metadata-only. Build indexes with `CREATE INDEX CONCURRENTLY`. Add `NOT NULL` via a `CHECK (col IS NOT NULL) NOT VALID` constraint, then `VALIDATE CONSTRAINT` separately (no long exclusive lock). Changing a column type usually rewrites the table.",
          "**MySQL InnoDB**: `ALGORITHM=INSTANT` (add column, rename) and `INPLACE` cover many changes, but some still copy the table and block writes; replicas apply DDL serially, causing lag.",
          "**Managed systems**: Vitess/PlanetScale deploy requests run online schema changes with a revert window; Spanner and CockroachDB run schema changes as background jobs; Aurora has fast DDL for some operations.",
          "Always state the algorithm and lock explicitly (`ALGORITHM=INSTANT, LOCK=NONE`) so the statement fails instead of silently taking a stronger lock.",
        ],
      },
      {
        h: "Process and guardrails",
        items: [
          "Migrations run as **separate, reviewed steps** from code deploys, through a migration runner that records which have run in each environment.",
          "**Lint** DDL in CI: block non-concurrent index creation, type changes on large tables, column drops still referenced in code, renames, and missing lock timeouts.",
          "Test on a production-sized copy to measure duration and lock behaviour; schedule big rewrites for low traffic.",
          "Provide a paved road: a checklist and tooling for expand/contract (dual-write helpers, a throttled backfill framework, checksum verification) so teams don't improvise.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// v2 code: write both columns, read behind a flag.
async function saveUser(u: User) {
  await db.query("UPDATE users SET name = ?, full_name = ? WHERE id = ?", [u.fullName, u.fullName, u.id]);
}
async function loadUser(id: number) {
  const row = await db.query("SELECT id, name, full_name FROM users WHERE id = ?", [id]);
  return { id, fullName: flags.on("read_full_name") ? row.full_name : row.name };
}

// Backfill: small batches, resumable, throttled on replica lag. Starts only after v2 runs on every pod.
async function backfill() {
  let lastId = await checkpoint.get("users_full_name") ?? 0;
  for (;;) {
    while ((await replicas.maxLagSeconds()) > 1) await sleep(500);   // replicas, not the primary, set the pace
    const res = await db.query(
      "UPDATE users SET full_name = name WHERE id > ? AND id <= ? AND full_name IS NULL",
      [lastId, lastId + 5_000]);
    lastId += 5_000;
    await checkpoint.set("users_full_name", lastId);                // safe to stop and resume
    if (lastId > (await db.maxId("users"))) break;
  }
}

// Verify before switching reads: chunk checksums must match.
async function verify() {
  for (const [lo, hi] of ranges("users", 100_000)) {
    const r = await db.query("SELECT SUM(CRC32(name)) a, SUM(CRC32(full_name)) b FROM users WHERE id BETWEEN ? AND ?", [lo, hi]);
    if (r.a !== r.b) await recopy(lo, hi);
  }
}

// DDL always runs with a short lock timeout and retries, so it can't queue traffic behind it.
async function runDDL(sql: string) {
  for (let attempt = 1; ; attempt++) {
    try { return await db.query("SET SESSION lock_wait_timeout = 2; " + sql); }
    catch (e) { if (!isLockTimeout(e) || attempt === 20) throw e; await sleep(attempt * 5_000); }
  }
}`,
    },
    tradeoffs: [
      ["Rename / change in place", "Tiny tables with all code updated at once", "Breaks whichever code version isn't deployed yet"],
      ["Expand / contract", "Renames, type changes, splitting columns or tables", "Several deploys, days of calendar time, temporary duplicate data"],
      ["One big UPDATE backfill", "Small tables", "Long locks, replica lag, huge undo/WAL"],
      ["Batched, lag-throttled backfill", "Anything large", "Slower; needs checkpointing"],
      ["Backfill before dual-write", "Nothing", "Rows edited mid-copy go stale silently"],
      ["Dual-write, then backfill, then verify", "Every column move", "Extra deploy and a verification job"],
      ["DDL with no lock timeout", "Quiet maintenance windows", "A waiting ALTER queues all traffic"],
      ["Short lock timeout + retry", "Production DDL", "May take several attempts to get the lock"],
      ["In-place table rewrite", "Small tables or a maintenance window", "Writes blocked for the whole copy; replicas lag after"],
      ["Online copy (gh-ost / pt-osc)", "Large MySQL tables needing a rewrite", "Double disk, long copy, cutover and foreign-key care"],
    ],
    questions: [
      "Rename a column on a 2-billion-row table used by 30 services without downtime.",
      "Why can't you rename a column and deploy the matching code at the same time?",
      "Walk through expand/contract step by step. Where can you roll back?",
      "How do you backfill hundreds of millions of rows without hurting production?",
      "Why must dual writes be live before the backfill starts?",
      "Why can an instant ALTER TABLE still take the site down? How do you prevent it?",
      "How does gh-ost apply changes made during the copy, and how does it cut over?",
      "Add a NOT NULL column with a default to a huge Postgres table safely.",
      "When is it safe to drop the old column?",
      "What guardrails would you build so 200 teams can change schemas safely?",
    ],
    staff: [
      "Designs every change to be compatible with both the running code and the previous version, and sequences schema and code deploys accordingly.",
      "Knows the lock behaviour of the engine: which changes are instant, in-place or copying, and how metadata-lock queues cause outages.",
      "Runs backfills that are batched, resumable, idempotent and throttled on replica lag, and verifies with checksums before switching reads.",
      "Uses online schema change tools for rewrites and understands their costs (disk, copy time, cutover, foreign keys).",
      "Builds a paved road: migration linting, lock timeouts, backfill and verification tooling, and an expand/contract checklist teams follow.",
    ],
  },
  {
    slug: "live-resharding",
    title: "Re-sharding a Live Database (4 → 8 shards)",
    level: "Staff+",
    minutes: 30,
    summary:
      "Grow a sharded database while traffic keeps flowing: logical vs physical shards (and why hash % N fails), versioned routing, planning moves by size and load, throttled range copies, change-stream catch-up, verification, per-range cutover with fencing, cleanup and rollback, and hot tenants.",
    tags: ["sharding", "migration", "zero-downtime", "consistent-hashing", "vitess"],
    askedAt: ["Uber", "Stripe", "Pinterest", "Amazon"],
    diagram: `clients ─► router (caches routing table vN) ─► owner shard for the key's logical shard
routing table (etcd/ZooKeeper): logical shard → physical shard, versioned ◄─ resharding controller bumps the version
range move: source shard ─snapshot─► range copier ─► new shard
            source binlog ─changes for that range─► range copier (catch-up) ─► new shard
verifier: checksums of the range on source and target
cutover: pause writes to that range (~200 ms) → apply last changes → routing vN+1 → old owner fences the range → clean up later`,
    sections: [
      {
        h: "When and why to reshard",
        items: [
          "A shard is too **big** (disk near full, backups and restores take hours), too **hot** (CPU or write capacity), or the whole cluster needs more write throughput than its shards can give.",
          "This lesson's numbers: 4 MySQL shards with 2 TB disks at 85% (6.8 TB total), 32K writes/s against a capacity of 12K writes/s per shard. Splitting to 8 shards brings disk to ~43% and load to ~33%.",
          "Re-sharding is a live migration of **part** of the data: the snapshot → catch-up → verify → cutover pattern, repeated per key range.",
          "Start before you're desperate: at 85% disk you have little headroom for copies, and a shard at 100% load can't spare capacity to be copied from.",
        ],
      },
      {
        h: "Logical vs physical shards",
        items: [
          "With `shard = hash(key) % N`, changing N changes the home of most keys: 4 → 5 moves **80%** of them. Every shard sends data, the old shards also receive data, and the new function applies to all keys at once, so there's no way to move gradually.",
          "Doubling (4 → 8) is the one friendly case: each shard splits in two. Any other step is a reshuffle.",
          "Instead, hash keys into **many logical shards** (Vitess keyspace ranges, Citus shards, Redis Cluster's 16,384 slots; this lesson uses 32) and map logical shards to physical servers. Growing means moving whole logical shards; adding a fifth server moves only the ~20% of data it should get.",
          "Pick the logical count up front and generously (hundreds to thousands): it's the maximum number of physical shards you can ever have without rehashing.",
        ],
      },
      {
        h: "Routing: tables, versions and caches",
        items: [
          "The **routing table** (logical shard → physical shard) lives in a strongly consistent store (etcd, ZooKeeper, a config DB) and carries a **version** that increases with every change.",
          "Routers (or smart clients, or a proxy like VTGate) cache the table and watch for changes. Caches are never perfectly fresh: some router will route with an old version for a while after every change.",
          "So the routing protocol must be safe with stale caches: every request carries the version it was routed with, and shards check it (next sections).",
          "Keep routing off the data path's critical dependencies: if etcd is down, routers keep using their cached table; only moves pause.",
        ],
      },
      {
        h: "Planning the moves",
        items: [
          "A controller decides which logical shards move where, then runs moves with limited parallelism: here at most one copy per source shard and four in total.",
          "Balance by **load and size**, not just count. A logical shard holding one big tenant can carry more traffic than ten others; spreading by count can leave the hot one where it was.",
          "Move the largest benefit first (from the fullest or hottest shard), and leave headroom on targets for the data that's still coming.",
          "Every move is independent and resumable: the controller records each range's phase (copying, catching up, verifying, cut over, cleaned up), so a crash or a pause loses nothing.",
        ],
      },
      {
        h: "Copying a range",
        items: [
          "Take a consistent **snapshot** of the range (a transaction at a known binlog position, or a backup restored to that position) and bulk-load it into the target, in key order, with indexes built afterwards if that's faster.",
          "Copy traffic competes with production. Unthrottled, a copy can push the source past capacity and production writes time out. **Throttle on source load** (CPU, latency, replica lag) and back off when the source is busy.",
          "Better still, copy from a **replica** of the source so the primary only serves production.",
          "Copy time is the bulk of a move: 0.2 TB at ~270 MB/s is ~15 minutes; the whole 3.4 TB split here takes under two hours with four copies in parallel.",
        ],
      },
      {
        h: "Catching up from the change stream",
        items: [
          "Writes to the range continue while it's being copied. Cutting over straight after the snapshot loses all of them: here ~900K writes per range.",
          "So the copier also tails the source's **binlog/WAL from the snapshot position**, filtered to the range's keys, and applies the changes to the target until it's only seconds behind.",
          "Applying changes must be idempotent (upserts by primary key, with the source position recorded) so a restarted copier can replay safely.",
          "Busy ranges build bigger backlogs: a range taking 10K writes/s needs several minutes of catch-up before it's close enough to cut over.",
        ],
      },
      {
        h: "Verifying",
        items: [
          "Before cutover, compare the range on source and target: row counts and **checksums per key sub-range**, computed at the same binlog position (or repeated until stable).",
          "Mismatched sub-ranges are re-copied; a range that won't converge doesn't cut over.",
          "Shadow reads (read both, compare, return the source's answer) catch differences that checksums of raw rows can miss, such as collation or type conversion issues.",
          "Verification is the last cheap moment to stop: after cutover, the target takes writes and rolling back means moving data again.",
        ],
      },
      {
        h: "Cutover, one range at a time",
        items: [
          "For the moving range only: pause writes (hold them in the router for a few hundred milliseconds), wait for the target to apply the last changes, **bump the routing version** to point the range at the target, and release the held writes.",
          "Other ranges never notice. A **stop-the-world** cutover of every range together needs a global write freeze while everything drains and every router reloads: minutes of downtime for no benefit.",
          "**Fencing**: after cutover the old owner rejects writes for that range stamped with an older version (a `MOVED` error with the new version). The router refreshes and retries on the new owner. Without fencing, a stale router keeps writing to the old owner, which accepts the writes, and the two copies diverge.",
          "Clients see at most a slightly slower request during the pause or a retry.",
        ],
      },
      {
        h: "Cleanup and rollback",
        items: [
          "Keep the old copy for a while after cutover. Optionally keep **reverse replication** (target → source) running so a rollback is just another routing change.",
          "Then delete the range from the source in throttled batches (or drop it if it's a separate table or file), which is when disk actually frees up.",
          "Rollback before cutover is trivial (drop the target copy). After cutover, it requires reverse replication or a reverse move.",
          "Automate abort conditions: source load or replica lag too high, catch-up not converging, verification failing.",
        ],
      },
      {
        h: "Hot tenants, cross-shard queries and tooling",
        items: [
          "Splitting by count doesn't fix a range dominated by one tenant. Options: move that logical shard alone to a **dedicated, larger** shard; split the tenant's data with a composite key (tenant + user); or cache and queue its traffic.",
          "More shards make cross-shard queries and transactions more common; keep data that's queried together on the same shard via the shard key, and use scatter-gather only for rare queries.",
          "Global unique constraints and secondary indexes need their own design (a lookup table or a separately sharded index) and their own migration.",
          "Tooling: Vitess (MoveTables, Reshard workflows), Citus shard rebalancer, MongoDB and CockroachDB range splitting and balancing, DynamoDB's automatic partition splits. Building it yourself is a big project; treat resharding as a routine, automated operation rather than a heroic one-off.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Controller: move one logical shard from one physical shard to another.
async function moveRange(l: number, from: Shard, to: Shard) {
  const pos = await from.replica.snapshotRange(l, to);            // consistent copy at a binlog position
  await state.set(l, { phase: "catchup", pos });
  const tail = from.binlog.tail(pos, (row) => logicalShard(row.key) === l);
  for await (const batch of tail) {
    await to.applyIdempotent(batch);                                // upsert by PK, record position
    if (batch.lagSeconds < 2) break;
  }
  await state.set(l, { phase: "verify" });
  if (!(await checksumsMatch(from, to, l))) throw new Abort("range " + l + " differs");

  // Cutover: only this range pauses.
  await routers.holdWrites(l, { maxMs: 500 });
  await to.waitApplied(await from.binlog.position());
  const v = await routing.compareAndSet(l, from.id, to.id);         // version++ in etcd
  await from.fence(l, v);                                           // reject writes stamped < v
  await routers.releaseWrites(l);
  await state.set(l, { phase: "done", cleanupAfter: Date.now() + 2 * HOUR });
}

// Shard side: refuse stale routing.
function onWrite(req: Write) {
  const l = logicalShard(req.key);
  if (fencedAt.has(l) && req.routingVersion < fencedAt.get(l)!) {
    throw new Moved(l, routing.current());                          // router refreshes and retries
  }
  return storage.apply(req);
}`,
    },
    tradeoffs: [
      ["hash(key) % N", "Fixed shard count forever", "Changing N reshuffles most keys at once"],
      ["Many logical shards → few physical", "Growing systems (most)", "Routing metadata; logical count chosen up front"],
      ["Copy as fast as possible", "Idle clusters", "Production timeouts on the source"],
      ["Throttled copy (from a replica)", "Live traffic", "Moves take longer"],
      ["Snapshot only", "Read-only data", "Writes during the copy are lost"],
      ["Snapshot + change-stream catch-up + verify", "Live writes", "More tooling; busy ranges catch up slowly"],
      ["Stop-the-world cutover", "Tiny clusters with a maintenance window", "Global write freeze"],
      ["Per-range cutover with fencing", "Production", "Version checks on every write path"],
      ["Balance by count", "Uniform traffic", "Hot ranges stay hot"],
      ["Balance by load, isolate big tenants", "Skewed traffic", "Uneven data sizes; special-case shards"],
    ],
    questions: [
      "Your 4-shard MySQL cluster is at 85% disk. Move to 8 shards with zero downtime.",
      "Why is hash % N a bad way to place keys if you'll ever add shards?",
      "Why do teams create hundreds or thousands of logical shards on day one?",
      "How do you copy a range without hurting production traffic?",
      "What happens to writes made while a range is being copied?",
      "How do you verify a range before cutting over?",
      "Walk through a per-range cutover. How long are writes paused, and for whom?",
      "How do you stop a stale router from writing to the old shard after a range moved?",
      "One tenant is 40% of traffic on a single shard. What are your options?",
      "How would you roll back a move after cutover?",
    ],
    staff: [
      "Designs placement with logical shards and a versioned routing table from the start, and explains why hash % N fails.",
      "Runs moves as resumable workflows: throttled snapshot (from a replica), idempotent change-stream catch-up, checksum verification, per-range cutover.",
      "Makes stale routing safe with versions and fencing, and keeps rollback possible with reverse replication and delayed cleanup.",
      "Balances by load as well as size, and has a plan for hot tenants, cross-shard queries and global constraints.",
      "Treats resharding as routine automation (Vitess-style) with progress tracking and automatic abort conditions.",
    ],
  },
  {
    slug: "monolith-to-microservices",
    title: "Monolith to Microservices (Strangler Fig)",
    level: "Staff+",
    minutes: 30,
    summary:
      "Carve services out of a live monolith without a big-bang rewrite: deciding whether and where to split, a router in front, parallel runs that find hidden behaviour, ramping and rollback, splitting the shared database, CDC instead of dual writes, sagas instead of shared transactions, and avoiding a distributed monolith.",
    tags: ["migration", "microservices", "strangler-fig", "zero-downtime", "saga", "cdc"],
    askedAt: ["Amazon", "Uber", "Netflix", "Shopify"],
    diagram: `clients ─► edge router (route by path, %, tenant; mirror for parallel run)
   ├─► monolith ─► monolith DB ─binlog─► CDC ─► orders-svc DB (backfill + sync; reversed after the switch)
   └─► orders-svc (ramped 1% → 10% → 50% → 100%) ─► its own DB
parallel-run comparer: mirrored requests to orders-svc, responses diffed against the monolith's
orders-svc ─► anti-corruption layer ─► monolith (legacy calls, translated model)
orders-svc ─outbox─► event bus ◄─ inventory / pricing / users events (local read models instead of sync calls)`,
    sections: [
      {
        h: "Why (and whether) to split",
        items: [
          "Good reasons: teams blocking each other on one deploy pipeline; parts with very different scaling or reliability needs; a component whose failures take everything down; a part that needs a different technology.",
          "Bad reasons: fashion, or hoping services will fix a messy codebase. Each service adds a deploy pipeline, on-call, network calls, partial failures and data consistency work.",
          "Often the right first step is a **modular monolith**: enforce module boundaries (no reaching into other modules' tables or internals) inside one deployable. Extraction then becomes much easier.",
          "Extraction is a long, incremental migration, not a project with a big launch. Plan for months, with value delivered after each step.",
        ],
      },
      {
        h: "Finding the seams and choosing the order",
        items: [
          "Split by **business capability** (orders, catalog, payments, notifications), not by technical layer. A good service owns a capability end to end, including its data.",
          "Map the coupling: which tables each module reads and writes, which modules call which, and which transactions span modules. Tools that analyse SQL logs and call graphs help.",
          "Start with something **valuable but loosely coupled** (notifications, search, a new feature), to build the platform and the playbook. Leave the most entangled core for later.",
          "Each extracted capability needs a clear owning team; a service owned by nobody is worse than a module.",
        ],
      },
      {
        h: "Strangler fig: a router in front",
        items: [
          "Put a **routing layer** (API gateway, reverse proxy, or a facade inside the monolith) in front. Initially it sends everything to the monolith.",
          "Build the new service for one capability. The router can send its endpoints to the service by **percentage, tenant or user**, keeping the monolith path as a fallback.",
          "Inside the monolith, calls to the extracted capability go through an interface that can switch between the local module and the remote service (branch by abstraction).",
          "Repeat per capability. The monolith shrinks until it can be retired, or remains as a smaller core.",
        ],
      },
      {
        h: "Proving behaviour: parallel runs",
        items: [
          "Old code is full of behaviour nobody wrote down: loyalty points credited in the same transaction, tax rounded a particular way, edge cases for gift cards. A rewrite misses some of it.",
          "**Parallel run (dark launch)**: mirror real requests to the new service, keep returning the monolith's answer, and **diff the responses** (and side effects). Differences are bugs found with zero customer impact.",
          "For writes, run the new path against a shadow store, or compare intended side effects (\"would have credited 120 points\") rather than performing them twice.",
          "Ignore known, intentional differences explicitly (timestamps, new fields) so real mismatches stand out. Only ramp when the mismatch rate is zero for long enough.",
        ],
      },
      {
        h: "Ramping and rolling back",
        items: [
          "Shift live traffic in steps (1% → 10% → 50% → 100%) with a flag in the router, watching per-route error rates, latency and business metrics (orders per minute, conversion).",
          "Rollback is flipping the flag back: seconds, no deploy. Automate it on SLO breach.",
          "A **big-bang** switch exposes every hidden gap to 100% of customers at once, and each bug is found by complaints, one after another.",
          "Rollback after the data has moved only works if the old system's data is still current: keep **reverse sync** (service → monolith) running for a while after the switch.",
        ],
      },
      {
        h: "Splitting the data",
        items: [
          "A service that reads and writes the monolith's tables is not independent: any monolith schema change can break it, both sides contend for locks, and nobody knows who owns the data.",
          "The service must **own its data**. Moving its tables out is a zero-downtime database migration in miniature: create the service's schema, backfill, keep in sync, verify, then switch the source of truth.",
          "Other parts of the monolith that need order data then use the service's **API**, or a **read model** fed by its events, instead of joining its tables.",
          "Cross-module **joins** become API calls or local copies; reports move to a warehouse fed by CDC from every service.",
        ],
      },
      {
        h: "Keeping data in sync during the transition",
        items: [
          "For a while, both the monolith and the service handle orders, so both databases must agree.",
          "**Dual writes** from application code (write to my DB, then to yours) fail partially: a timeout or deploy between the two writes leaves the copies different, silently. The parallel run then reports data drift as if it were code bugs, and nobody can trust it.",
          "Use **CDC** (read the monolith's binlog and apply changes to the service's DB) or an **outbox** in the writer's transaction. After the switch, reverse the direction until the old path is retired.",
          "An **anti-corruption layer** translates between the monolith's model and the service's cleaner one, so legacy concepts (status codes, overloaded columns) don't leak into the new design.",
        ],
      },
      {
        h: "Replacing transactions with sagas",
        items: [
          "In the monolith, \"create order + reserve stock\" was one database transaction. Across two services it can't be.",
          "Calling inventory synchronously after writing the order fails badly on timeouts: retry and you may reserve twice; give up and the order has no stock.",
          "**Saga with an outbox**: write the order and an `OrderPlaced` event in one local transaction; inventory consumes it idempotently (keyed by order id) and replies; on failure, a **compensating** step cancels the order and notifies the customer.",
          "Design states the user can see (`pending`, `confirmed`, `cancelled`) instead of pretending it's still atomic. Keep a reconciliation job that finds and fixes stuck sagas.",
        ],
      },
      {
        h: "Avoiding the distributed monolith",
        items: [
          "If creating an order calls users, pricing, shipping, inventory and payments synchronously, latency is the sum of five calls, availability the product of five, and one slow dependency exhausts the caller's threads: a **cascading failure**.",
          "Keep the data you need locally: subscribe to other services' events and maintain **read models** (prices, user tiers, shipping zones), accepting seconds of staleness.",
          "Keep synchronous calls few, with **timeouts, retries with backoff, circuit breakers and bulkheads**, and prefer async commands for anything that can wait.",
          "Services that must always deploy together, or share a database, or call each other in long chains are a distributed monolith: all the costs of both, none of the benefits.",
        ],
      },
      {
        h: "Platform, observability and finishing",
        items: [
          "Before the second service, invest in the platform: service templates, CI/CD per service, central logging, metrics, **distributed tracing**, service discovery, secrets and an API gateway.",
          "Contracts: version APIs and event schemas, with consumer-driven contract tests so a provider can't break consumers unknowingly.",
          "Track the migration like a product: capabilities extracted, traffic share, monolith lines/tables removed, incidents caused.",
          "Finish: delete the dead monolith code and tables once reverse sync is no longer needed. Half-migrated systems, where both paths live forever, are the most expensive state.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Edge router: ramp by percentage with a parallel run for the remainder.
async function routeOrders(req: Request) {
  const toService = hash(req.userId) % 10_000 < flags.get("orders_svc_share") * 10_000;
  if (toService) return ordersSvc.handle(req);                        // instant rollback = set share to 0
  const legacy = await monolith.handle(req);
  if (flags.on("orders_parallel_run")) {
    ordersSvc.handle(req, { dryRun: true })                            // mirror; never returned to the user
      .then((candidate) => diff(legacy, candidate, IGNORED_FIELDS))
      .then((d) => d && mismatches.record(req.route, d))
      .catch(() => mismatches.record(req.route, "error"));
  }
  return legacy;
}

// orders-svc: saga via outbox instead of a cross-module transaction.
async function placeOrder(cmd: PlaceOrder) {
  await db.tx(async (t) => {
    await t.insert("orders", { id: cmd.orderId, status: "PENDING", ...cmd });
    await t.insert("outbox", { topic: "OrderPlaced", key: cmd.orderId, payload: cmd });   // same transaction
  });
  return { orderId: cmd.orderId, status: "PENDING" };
}
bus.on("StockReserved", (e) => db.update("orders", e.orderId, { status: "CONFIRMED" }));
bus.on("StockUnavailable", (e) => {                                   // compensation
  db.update("orders", e.orderId, { status: "CANCELLED" });
  bus.publish("OrderCancelled", { orderId: e.orderId, reason: "out_of_stock" });
});

// Prices come from a local read model fed by pricing events, not a synchronous call per order.
bus.on("PriceChanged", (e) => prices.upsert(e.sku, e.price, e.version));`,
    },
    tradeoffs: [
      ["Big-bang rewrite + switch", "Small systems only", "Hidden behaviour hits every customer; no easy way back"],
      ["Strangler fig (router ramp)", "Live products", "Two systems to run for months"],
      ["Ship without a parallel run", "Simple, well-specified capabilities", "Customers find the differences"],
      ["Parallel run (mirror + diff)", "Business-critical logic", "Extra load; side effects need care"],
      ["Service uses the monolith's tables", "A few weeks, as a stepping stone", "Schema changes break it; no clear ownership"],
      ["Service owns its DB (backfill + CDC)", "Real independence", "Migration work; consumers move to APIs/events"],
      ["Application dual writes", "Nothing important", "Silent divergence on partial failure"],
      ["CDC / outbox sync", "Transitions and integration", "Pipeline to operate; seconds of lag"],
      ["Synchronous call chains", "One or two essential calls", "Latency adds up, availability multiplies down, cascades"],
      ["Events + local read models + sagas", "Most cross-service needs", "Eventual consistency; more states to design"],
    ],
    questions: [
      "Extract the orders module from a 10-year-old monolith with one shared database. Where do you start?",
      "How do you decide whether to split a monolith at all?",
      "How do you find behaviour the old code implements that nobody documented?",
      "Walk through routing traffic from the monolith to a new service. How do you roll back?",
      "How do you split a table that two modules both write to?",
      "Why are dual writes dangerous during a migration, and what do you use instead?",
      "Creating an order and reserving stock used to be one transaction. How does it work across two services?",
      "The new service calls five others synchronously and one gets slow. What happens, and how do you redesign it?",
      "After the switch, you need to roll back. What must already be in place?",
      "What platform capabilities do you need before extracting the second service?",
    ],
    staff: [
      "Questions whether to split, prefers a modular monolith first, and chooses extraction order by value and coupling.",
      "Uses a router ramp with parallel runs and automated rollback, and plans reverse sync so rollback works after the data moves.",
      "Treats data ownership as the core of the migration: backfill + CDC, APIs and read models instead of shared tables, anti-corruption layers.",
      "Replaces cross-module transactions with sagas, outboxes and idempotent consumers, with user-visible states and reconciliation.",
      "Avoids a distributed monolith (sync chains, shared DBs, lockstep deploys) and invests in tracing, contracts and a platform first.",
    ],
  },
];
