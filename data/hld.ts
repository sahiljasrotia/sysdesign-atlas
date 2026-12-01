import { Topic } from "@/lib/types";

export const hld: Topic[] = [
  {
    slug: "url-shortener",
    title: "URL Shortener",
    level: "Core",
    minutes: 15,
    summary: "Classic warm-up: ID generation, read-heavy caching, redirects, analytics pipeline and abuse prevention.",
    tags: ["id-generation", "cache", "read-heavy"],
    diagram: `Client ──► CDN/Edge ──► API (stateless) ──► Redis (code→url)
                              │                  │ miss
                              │                  ▼
                              │            KV store (DynamoDB/Cassandra)
                              └──► Kafka (click events) ──► Flink ──► ClickHouse`,
    sections: [
      { h: "Requirements & numbers", items: ["100M new URLs/month (~40 writes/s), 100:1 read ratio (~4K reads/s, peaks 20K).", "5 years × 1.2B × 500 B ≈ **3 TB**. 7-char base62 = 3.5 trillion codes."] },
      {
        h: "Key design decisions",
        items: [
          "**ID generation**: counter ranges handed out by a coordinator (each node gets a block of 10K IDs) → base62. Or Snowflake ID. Avoid hash+collision checks at scale.",
          "Non-guessable codes: encrypt/shuffle counter (e.g. Feistel) so codes aren't sequential.",
          "**301 vs 302**: 301 is cached by browsers (less load, lost analytics); 302 for tracking.",
          "Cache hot codes in Redis + CDN edge redirect; KV store keyed by code.",
          "Click analytics async via Kafka; never on the redirect critical path.",
          "Abuse: malware URL scanning, rate limits per user, custom alias reservation.",
        ],
      },
    ],
    questions: ["How do you support custom aliases and expiry?", "How do you avoid ID collisions across regions?"],
    staff: ["Discusses multi-region read path with edge KV and a single-writer ID allocator per region."],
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
    title: "Real-time Chat / Messaging",
    level: "Advanced",
    minutes: 20,
    summary: "WebSocket gateways, message ordering, delivery receipts, offline sync, group chat fan-out and presence.",
    tags: ["websocket", "real-time", "ordering"],
    diagram: `Client ◄─WS─► Gateway (conn registry: userId→gatewayId in Redis)
                 │
                 ▼
           Chat Service ──► Message store (Cassandra: partition=conversationId, cluster=msgSeq)
                 │
                 ├──► Router ──► recipient's Gateway ──► push to device
                 └──► Push notif service (APNs/FCM) if offline`,
    sections: [
      {
        h: "Key design decisions",
        items: [
          "Persistent connections on **stateless-ish gateways**; a session registry maps user→gateway.",
          "Per-conversation **monotonic sequence number** for ordering; client dedupes by clientMsgId.",
          "Delivery states: sent → delivered → read, acked back through the same path.",
          "Offline: device sync by `lastSeenSeq` per conversation; push notification to wake.",
          "Group chat: fan-out on write for small groups; for large channels, fan-out on read.",
          "Presence: heartbeats with TTL in Redis; publish changes only to interested friends (lazy).",
          "E2E encryption (Signal protocol) means server only routes ciphertext; multi-device complicates key management.",
        ],
      },
    ],
    questions: ["How do you handle 50M concurrent connections?", "How do you sync messages across multiple devices?"],
  },
  {
    slug: "ride-hailing",
    title: "Ride Hailing / Proximity Service",
    level: "Advanced",
    minutes: 20,
    summary: "Geospatial indexing (geohash, H3, quadtree), high-frequency location updates, matching and surge pricing.",
    tags: ["geospatial", "matching", "real-time"],
    sections: [
      {
        h: "Location pipeline",
        items: [
          "Drivers send location every ~4 s → 1M drivers = **250K writes/s**. Keep in memory (Redis GEO / custom in-memory grid), not in the primary DB.",
          "Index by **H3 hexagons** or geohash cells; query neighboring cells for nearby drivers.",
          "Shard the geo index by city/region; cities are natural cells.",
        ],
      },
      {
        h: "Matching & trips",
        items: [
          "Matching service scores candidates by ETA (routing engine), not straight-line distance.",
          "Offer to one driver at a time with timeout, or batch matching every few seconds for global optimality.",
          "Trip state machine stored durably (requested → accepted → arrived → in_progress → completed); idempotent transitions.",
          "Surge pricing: supply/demand per cell computed with stream processing.",
        ],
      },
    ],
    questions: ["Geohash vs quadtree vs H3?", "How do you prevent two riders being matched to the same driver?"],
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
    title: "Payment System & Ledger",
    level: "Staff+",
    minutes: 22,
    summary: "Payment orchestration, PSP integration, double-entry ledger, idempotency, reconciliation and exactly-once money movement.",
    tags: ["payments", "ledger", "consistency", "idempotency"],
    diagram: `Checkout ─► Payment Service (idempotency key) ─► Payment state machine (DB)
                   │                                   │
                   ▼                                   ▼
             PSP adapter (Stripe/Adyen) ◄── webhooks ── Ledger (double-entry, append-only)
                                                       │
                                     Daily reconciliation vs PSP settlement files`,
    sections: [
      {
        h: "Correctness first",
        items: [
          "**Idempotency keys** at every boundary: client → payment service → PSP.",
          "Payment as a **state machine** (created → authorized → captured → settled / failed / refunded) with persisted transitions.",
          "**Double-entry ledger**: every movement is balanced debit + credit entries; immutable; balances derived.",
          "Unknown outcomes (timeout from PSP): mark `PENDING`, query status / await webhook; never blindly retry a charge without the same idempotency key.",
          "**Reconciliation** jobs compare internal ledger with PSP and bank settlement files; discrepancies go to ops queue.",
          "Strong consistency (serializable or single-writer per account); shard ledger by account id.",
        ],
      },
      {
        h: "Compliance & ops",
        items: ["PCI DSS scope reduction via tokenization (never store PAN).", "Audit logs, four-eyes approvals for manual adjustments, fraud scoring before authorization."],
      },
    ],
    questions: ["The PSP call times out — did the charge happen?", "How do you design wallet balance updates under high concurrency?"],
    staff: ["Talks about reconciliation as a first-class product, financial reporting, and a migration plan between PSPs."],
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
    title: "Ticket Booking (High Contention)",
    level: "Advanced",
    minutes: 15,
    summary: "Seat holds, preventing double-booking, virtual waiting rooms and flash-sale traffic.",
    tags: ["concurrency", "inventory", "flash-sale"],
    sections: [
      {
        h: "Design",
        items: [
          "Seat **hold with TTL** (e.g. 10 min) via conditional update: `UPDATE seats SET status='HELD', hold_until=... WHERE id=? AND status='AVAILABLE'`.",
          "Optimistic concurrency (version column) or Redis atomic ops for hot events, with DB as source of truth.",
          "**Virtual waiting room** — token-gated admission at a controlled rate during on-sale.",
          "Payment completes → confirm booking; expired holds released by sweeper or TTL keys.",
          "Pre-scale and pre-warm caches for known on-sale times.",
        ],
      },
    ],
    questions: ["10M users hit 'buy' for 50K seats at once — what happens?"],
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
