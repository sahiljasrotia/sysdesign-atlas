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
];
