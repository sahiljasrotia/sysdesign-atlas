import { Guide } from "@/lib/types";

export const hldGuides: Record<string, Guide> = {
  "hld/url-shortener": {
    intro: [
      "A URL shortener turns a long link into a short one, such as `sho.rt/k3Fz9qA`, and redirects anyone who opens it to the original address. Storage is tiny (a few TB) and the redirect is a single key lookup, so the interesting part is the question every interviewer pushes on: **where does the short code come from, and how do you make sure two servers, in two different regions, never hand out the same one?**",
      "The clean answer splits the problem in two. First get a **unique integer** without per-request coordination: a central allocator leases **blocks of IDs** to each server, and with several regions it first gives each region its own **super-range**. Then turn the integer into a short code with a **keyed shuffle** (so codes aren't guessable) and **base62** (so they're short). Both steps are 1-to-1, so uniqueness of the integer carries straight through to the code.",
      "Around that sits a read path built for 100:1 traffic (CDN → Redis → key-value store), asynchronous click analytics, and abuse controls.",
    ],
    analogy:
      "Think of a raffle with booths in three cities. Head office prints ticket rolls with numbers that never overlap and posts a big carton of rolls to each city. Each booth takes one roll at a time from its city's carton and tears off tickets without phoning anyone. If a booth burns down, its half-used roll is simply lost; nobody reprints those numbers. The city asks head office for a new carton long before the old one runs out, so a phone outage doesn't stop the raffle.",
    how: [
      "**Global coordinator**: one strongly consistent counter (a DB row or an etcd key). Each lease is a single atomic step that saves the new high-water mark and returns the old one: `UPDATE id_ranges SET next_id = next_id + size RETURNING next_id - size`.",
      "**Regional allocator** (one per region): holds a super-range such as EU = [100M, 200M) and cuts it into 10,000-ID blocks for local servers. At ~70% used it fetches a spare super-range in the background.",
      "**API server**: leases a block at startup, keeps `next` and `end` in memory, and creates each link with `id = next++` (no network call). At 80% used it fetches the next block in the background.",
      "**Encode**: run the ID through a keyed permutation (Feistel / format-preserving encryption over [0, 62⁷)), then base62 and pad to 7 characters.",
      "**Store** `code → longUrl, owner, createdAt, expiresAt` with **put-if-absent**, so even a bug or a clashing custom alias causes a retry, never an overwrite. The table is replicated to every region.",
      "**Redirect**: `GET /{code}` → CDN → Redis → KV store, answered with a 302 (or a 301 with a short max-age). Click events go to Kafka after the response.",
    ],
    example: {
      title: "one link, traced through the ID system",
      lines: [
        "The coordinator has handed out up to ID 300,000,000. EU's allocator asks for a super-range and gets [300M, 400M); the coordinator's counter is now 400M (saved before replying).",
        "API server **eu-api-7** starts and leases block [300,040,000, 300,050,000) from the EU allocator. Its in-memory `next` = 300,040,000.",
        "A user creates a link. eu-api-7 takes ID 300,041,337 from memory (no network call). The Feistel shuffle maps it to 1,301,010,170,887; base62 gives `mU6S5Ej`.",
        "`PUT links {code: mU6S5Ej} if not exists` succeeds in EU and replicates to US and AP within ~1 s.",
        "At 300,048,000 (80% used) eu-api-7 quietly leases the next block. If it crashes at 300,049,500, the last 500 IDs are never used: a harmless gap.",
        "Sizing: 7 chars = 3.5 trillion codes. At 1.2B links/year even a 10% waste rate from gaps lasts over 2,500 years.",
      ],
    },
    terms: [
      ["Base62", "Writing a number with 62 URL-safe characters (0-9, a-z, A-Z); 7 chars cover 3.5 trillion values."],
      ["ID block / range lease", "A batch of IDs (e.g. 10,000) a server reserves once and then hands out from memory."],
      ["Super-range", "A large batch (e.g. 100M IDs) owned by one region, cut into blocks by that region's allocator."],
      ["High-water mark", "The next unused ID saved by the allocator; it must be saved before a range is handed out."],
      ["Keyed permutation (Feistel)", "A reversible, 1-to-1 scramble of numbers in a fixed range, so sequential IDs give random-looking codes without collisions."],
      ["Put-if-absent", "A conditional write that fails if the key already exists (DynamoDB `attribute_not_exists`, SQL `ON CONFLICT DO NOTHING`)."],
      ["Snowflake ID", "64-bit ID made of timestamp, region/worker id and a sequence; no allocator, but depends on clocks."],
      ["Birthday problem", "Random or hashed values start colliding after about √N values, far earlier than the space is full."],
      ["301 vs 302", "Permanent redirect (browsers cache it) vs temporary redirect (every click reaches you)."],
      ["Custom alias", "A user-chosen code; it shares the namespace with generated codes, so it needs a uniqueness check."],
    ],
    mistakes: [
      "Hashing the long URL and truncating it: at billions of links you get millions of collisions and a check-and-retry on every insert.",
      "One central allocator called on every create, or placed in one region: every region's writes then depend on a cross-ocean call.",
      "Each server keeping its own counter from 1 without disjoint ranges: every server generates the same codes.",
      "Allocator that hands out a range before saving the new high-water mark, or is restored from a backup without jumping ahead: ranges get issued twice.",
      "Trying to recover or reuse IDs from a crashed server or an expired link instead of accepting gaps.",
      "Using a plain PUT so a clash silently replaces someone else's link; always write with put-if-absent.",
      "Sequential, unshuffled codes: anyone can enumerate every link, and range-partitioned stores get a write hot spot.",
      "301 redirects while promising accurate click analytics.",
    ],
    inPractice: [
      "Flickr's \"ticket servers\" handed out IDs from two MySQL servers using odd and even numbers: the same disjoint-range idea in its simplest form.",
      "Twitter's Snowflake (and Discord's and Instagram's variants) pack time, worker and sequence into 64 bits for IDs generated without a central service.",
      "Bitly and TinyURL serve billions of redirects a month, mostly from cache; t.co wraps every link on X to scan for malware and count clicks.",
    ],
    takeaways: [
      "Uniqueness lives in an integer; shuffle + base62 is just a 1-to-1 encoding of it.",
      "Global coordinator → regional super-range → server block: no network call per link and no cross-region call on the write path.",
      "Gaps are free, duplicates are not: never reuse IDs, and save the high-water mark before granting.",
      "Put-if-absent on every insert is the safety net for aliases, bugs and bad restores.",
      "Optimize the redirect path with CDN + cache, and keep analytics asynchronous.",
    ],
  },

  "hld/news-feed": {
    intro: [
      "A news feed (Facebook, Instagram, X/Twitter, LinkedIn) shows each user a ranked list of recent posts from the people and pages they follow. The hard part is that one post may need to appear in millions of feeds, and every user expects their feed to load in under a few hundred milliseconds.",
      "The central decision is **when** to do the work of assembling feeds: when a post is written (**fan-out on write**, or push) or when a feed is read (**fan-out on read**, or pull). Real systems use a **hybrid** of both.",
    ],
    analogy:
      "Fan-out on write is like a newspaper delivered to every subscriber's door in the morning: reading is instant but printing and delivering is a lot of work. Fan-out on read is like going to the newsstand and picking up each paper you follow yourself: no delivery cost, but slower when you read.",
    how: [
      "A user publishes a post; it's stored in the posts database and an event is emitted.",
      "**Fan-out workers** look up the author's followers and append the post ID to each follower's precomputed feed list in Redis (push).",
      "For **celebrities** with millions of followers, skip the push. Their posts are pulled and merged in at read time.",
      "On read, fetch the precomputed feed IDs, merge celebrity posts, then **rank** candidates with a model (recency, affinity, engagement).",
      "Hydrate post IDs into full posts (author, media, counts) from caches and return a page with a cursor.",
    ],
    example: {
      title: "why hybrid",
      lines: [
        "Average user: 300 followers → one post = 300 cache writes. Cheap.",
        "Celebrity: 50M followers → one post = 50M writes, which takes minutes and wastes work for inactive followers.",
        "Hybrid: push for authors under ~10K followers; pull for the few hundred celebrities each user follows at most, merged in at read time.",
      ],
    },
    terms: [
      ["Fan-out on write (push)", "Copying a new post into every follower's feed when it's published."],
      ["Fan-out on read (pull)", "Assembling the feed by querying followed accounts at read time."],
      ["Hydration", "Turning a list of IDs into full objects with all display data."],
      ["Ranking", "Ordering candidate posts by predicted relevance rather than pure time."],
      ["Celebrity problem", "Accounts with huge follower counts that make push fan-out too expensive."],
    ],
    mistakes: [
      "Pure push for everyone: celebrity posts create massive write storms.",
      "Pure pull for everyone: each feed read queries hundreds of accounts, so it's slow.",
      "Storing full posts in each feed instead of IDs, which makes edits and deletes painful.",
    ],
    inPractice: [
      "Twitter/X historically pushed tweets into Redis timelines and pulled celebrity tweets at read time.",
      "Facebook and Instagram combine candidate retrieval with heavy ML ranking over thousands of candidates per request.",
    ],
    takeaways: [
      "Push for normal users, pull for celebrities.",
      "Store IDs in feeds and hydrate at read time.",
      "Retrieval and ranking are separate stages.",
    ],
  },

  "hld/chat-system": {
    intro: [
      "A chat system (WhatsApp, Messenger, Slack) delivers messages between users in real time, keeps their order within a conversation, works when users are offline, and syncs across several devices. At scale this means hundreds of millions of open connections.",
      "The design centres on **persistent connections** (WebSockets) held by gateway servers, a **routing layer** that knows which gateway each user is connected to, and **durable storage** so offline users and new devices can catch up.",
    ],
    analogy:
      "It's like a post office with a switchboard. Each person has an open line to their local branch (the gateway). When you send a letter, the post office writes it in a ledger (storage) and then finds which branch your friend is connected to and passes it along. If your friend is away, it waits in the ledger until they return.",
    how: [
      "Each client opens a WebSocket to a **chat gateway**; a presence/session store records `user → gateway`.",
      "Sending: the client sends a message with a client-generated ID; the chat service assigns a **per-conversation sequence number** and writes it to storage.",
      "The service looks up the recipients' gateways and pushes the message; offline users get a **push notification**.",
      "Recipients acknowledge receipt; the server tracks delivered/read receipts.",
      "On reconnect, a device asks for everything after its last seen sequence number, so no message is missed.",
    ],
    example: {
      title: "sizing the connection tier",
      lines: [
        "500M concurrently connected users; one gateway server can hold ~500K idle WebSockets.",
        "That's ~**1,000 gateway servers**, plus headroom for failover and deploys.",
        "Messages: 100B/day ≈ 1.2M/s average. Stored in a wide-column DB partitioned by conversation ID and sorted by sequence number.",
      ],
    },
    terms: [
      ["WebSocket", "A persistent two-way connection between client and server."],
      ["Presence", "Whether a user is online, and which server holds their connection."],
      ["Sequence number", "A per-conversation counter that defines message order."],
      ["Idempotent send", "Using a client message ID so retries don't create duplicate messages."],
      ["End-to-end encryption", "Only the devices in a chat can decrypt messages; servers only relay ciphertext."],
    ],
    mistakes: [
      "Ordering messages by server timestamp across machines: clocks drift.",
      "Not handling reconnect storms: when a gateway dies, its 500K users reconnect at once, so add jitter.",
      "Fanning out large group messages synchronously in the send path.",
    ],
    inPractice: [
      "WhatsApp famously served huge numbers of connections per server using Erlang.",
      "Discord stores trillions of messages in ScyllaDB partitioned by channel and time bucket.",
    ],
    takeaways: [
      "Gateways hold connections; a session map routes messages to them.",
      "Per-conversation sequence numbers give order and gap detection.",
      "Store first, then deliver; offline users catch up by sequence.",
    ],
  },

  "hld/ride-hailing": {
    intro: [
      "A ride-hailing system (Uber, Lyft, Ola) matches riders with nearby drivers in seconds. Millions of drivers send their GPS location every few seconds, so the system must answer \"which available drivers are within 2 km of this point?\" very quickly while that data changes constantly.",
      "The core pieces are a **location service** with a geospatial index, a **matching/dispatch service** that offers rides to drivers without double-booking them, and a **trip service** that tracks the ride's lifecycle and pricing.",
    ],
    analogy:
      "Think of a taxi dispatcher with a big city map covered in a grid. Each driver radios in their square every few seconds. When a call comes in, the dispatcher looks at the caller's square and its neighbours, picks the closest free driver, and marks that driver as busy so nobody else sends them too.",
    how: [
      "Drivers send location updates every ~4 seconds to the location service, which updates an in-memory **geospatial index** (geohash or H3 cells) of available drivers.",
      "A rider requests a ride; dispatch finds candidate drivers in the rider's cell and neighbouring cells, ranked by ETA rather than straight-line distance.",
      "Dispatch offers the ride to one driver at a time with a short timeout, using a **lock or conditional update** so a driver can't accept two rides.",
      "Once accepted, the trip service tracks states (requested → accepted → arrived → in progress → completed) and pricing, including **surge** based on supply/demand per area.",
      "Location updates during the trip stream to the rider's app over WebSocket.",
    ],
    example: {
      title: "location update volume",
      lines: [
        "5M active drivers, one update every 4 s → **1.25M writes/s**.",
        "That's too much for a normal database, so the latest location lives in memory (Redis/custom service) sharded by city or cell.",
        "Only trip-relevant points are persisted for receipts and safety records.",
      ],
    },
    terms: [
      ["Geohash / H3", "Ways of dividing the map into cells so nearby points share a cell ID."],
      ["ETA", "Estimated time of arrival based on road network and traffic, not straight-line distance."],
      ["Dispatch", "The process of choosing and offering a ride to a driver."],
      ["Surge pricing", "Raising prices in an area when demand exceeds supply."],
      ["Driver lock", "A short reservation so one driver isn't matched to two riders."],
    ],
    mistakes: [
      "Storing every GPS ping in a relational database: the write rate is far too high.",
      "Matching by straight-line distance across a river or highway.",
      "Not handling the race when two dispatchers pick the same driver simultaneously.",
    ],
    inPractice: [
      "Uber created the H3 hexagonal grid and uses it for matching, pricing and analytics.",
      "Lyft and Grab shard their location services by region, since rides are local.",
    ],
    takeaways: [
      "Latest locations live in memory in a geospatial index.",
      "Match by ETA, and lock drivers to prevent double booking.",
      "Shard by geography: rides are inherently local.",
    ],
  },

  "hld/video-streaming": {
    intro: [
      "A video platform (YouTube, Netflix) has two very different halves. The **upload pipeline** takes one big video file and transcodes it into many resolutions and formats. The **playback path** delivers small chunks of that video to millions of viewers through CDNs, adapting quality to each viewer's network.",
      "Almost all traffic is served from **CDN edge caches** close to viewers; the origin only sees cache misses. That's why video is usually the biggest category of internet traffic and why chunking and caching matter so much.",
    ],
    analogy:
      "It's like a book publisher. The author sends one manuscript (upload); the publisher prints it in hardcover, paperback, large print and audiobook (transcoding) and ships copies to bookstores in every city (CDN). Readers pick up the format that suits them from the nearest store.",
    how: [
      "The client uploads directly to object storage using a pre-signed, resumable multipart upload.",
      "An upload event starts a transcoding workflow that splits the video into segments and encodes each into a **bitrate ladder** (240p → 4K) in parallel.",
      "Segments (2–6 seconds each) and manifest files (HLS/DASH) are written to storage and served via CDN.",
      "The player downloads the manifest, then segment by segment, using **adaptive bitrate (ABR)** to switch quality based on measured bandwidth and buffer.",
      "Metadata, thumbnails, view counts and recommendations are separate services.",
    ],
    example: {
      title: "why chunked transcoding",
      lines: [
        "A 1-hour 4K upload encoded serially into 6 renditions might take ~6 hours.",
        "Split into 600 six-second chunks and encode in parallel on 600 workers → done in **minutes**.",
        "Storage per video: 6 renditions ≈ 1.5× the original size for all of them combined, because lower resolutions are much smaller.",
      ],
    },
    terms: [
      ["Transcoding", "Converting video into different codecs, resolutions and bitrates."],
      ["Bitrate ladder", "The set of quality levels a video is encoded in."],
      ["HLS / DASH", "Streaming protocols that serve video as small segments listed in a manifest."],
      ["ABR", "Adaptive bitrate: the player switches quality according to network conditions."],
      ["CDN", "Content delivery network of edge servers that cache content near users."],
    ],
    mistakes: [
      "Uploading video through your application servers instead of directly to object storage.",
      "Encoding every video into every format immediately, including ones nobody will watch; encode popular ones more aggressively.",
      "Forgetting the CDN cache hit ratio is the main cost and latency lever.",
    ],
    inPractice: [
      "Netflix places its own Open Connect cache appliances inside ISPs to serve most traffic locally.",
      "YouTube uses per-title encoding and its own codecs (VP9, AV1) to cut bandwidth.",
    ],
    takeaways: [
      "Upload and playback are separate systems.",
      "Chunk + parallel transcode into a bitrate ladder.",
      "The CDN serves nearly all bytes; ABR keeps playback smooth.",
    ],
  },

  "hld/notification-system": {
    intro: [
      "A notification system sends messages to users over push (APNs/FCM), SMS, email and in-app channels. Many internal services want to notify users, so the system acts as a shared platform that handles preferences, templates, rate limits, retries and delivery tracking.",
      "The difficult parts are reliability (don't lose important notifications), not spamming users (dedupe, rate limits, quiet hours) and coping with slow, rate-limited third-party providers.",
    ],
    analogy:
      "It's like a company's mailroom. Any department can drop off a letter; the mailroom checks the recipient's preferences (email or post?), uses the right template, avoids sending the same letter twice, and retries if the courier fails.",
    how: [
      "Producer services call `POST /notify {userId, type, data, idempotencyKey}` or publish an event.",
      "The notification service validates it, checks the user's **preferences** and quiet hours, renders a template and dedupes by idempotency key.",
      "Messages are placed on **per-channel queues** (push, SMS, email) with priorities, so a flood of marketing emails doesn't delay password-reset SMS.",
      "Channel workers call the providers with retries, backoff and per-provider rate limits; permanent failures go to a DLQ.",
      "Delivery and open events are recorded for analytics and to clean up invalid device tokens.",
    ],
    example: {
      title: "a flash-sale blast",
      lines: [
        "Marketing sends a push to 50M users; FCM/APNs accept a limited rate per sender.",
        "Workers drain the push queue at, say, 100K/s → the blast takes ~8 minutes.",
        "Meanwhile OTP and security messages go through a **separate high-priority queue** and still arrive in seconds.",
      ],
    },
    terms: [
      ["APNs / FCM", "Apple and Google push notification services."],
      ["Idempotency key", "An ID used to drop duplicate notification requests."],
      ["Priority queue", "Separate lanes so urgent messages bypass bulk traffic."],
      ["Device token", "The address a push service uses to reach one app install."],
      ["Quiet hours", "User-configured times when non-urgent notifications are held."],
    ],
    mistakes: [
      "One shared queue for transactional and marketing traffic.",
      "Retrying non-idempotent sends and delivering the same SMS three times.",
      "Ignoring stale device tokens, which waste quota and hurt deliverability.",
    ],
    inPractice: [
      "Uber, Airbnb and LinkedIn run central notification platforms with preference centres and throttling.",
      "Many companies use Twilio, SendGrid or Amazon SNS/SES as channel providers behind their own platform.",
    ],
    takeaways: [
      "Centralize preferences, templates, dedupe and rate limits.",
      "Separate queues per channel and priority.",
      "Retry with backoff, but always idempotently.",
    ],
  },

  "hld/payment-system": {
    intro: [
      "A payment system moves money correctly. Unlike most systems, being slightly wrong is unacceptable: charging a customer twice or losing a payment is a serious incident. Correctness, auditability and idempotency matter more than raw speed.",
      "A typical design has a **payment service** that orchestrates the flow, a **payment service provider (PSP)** such as Stripe or Adyen that talks to card networks, and an internal **double-entry ledger** that records every movement of money, plus daily **reconciliation** against bank and PSP reports.",
    ],
    analogy:
      "It's like a careful accountant. Every transaction is written twice in the books (money leaves one account and enters another), every receipt has a unique number so it's never filed twice, and at the end of each day the books are compared with the bank statement line by line.",
    how: [
      "The client creates a payment with an **idempotency key**; retries with the same key return the original result.",
      "The payment service records the payment as `PENDING`, then calls the PSP (also with an idempotency key).",
      "The PSP responds synchronously or later via a **webhook**; the service moves the payment through a strict **state machine** (pending → authorized → captured / failed / refunded).",
      "Each state change writes balanced **ledger entries** (debits = credits) in the same database transaction, with an outbox event for downstream services.",
      "Nightly **reconciliation** compares the ledger with PSP settlement files and flags mismatches.",
    ],
    example: {
      title: "the timeout problem",
      lines: [
        "You call the PSP to charge $100 and the request times out. Did it succeed?",
        "Wrong: retry with a new request → the customer may be charged **$200**.",
        "Right: retry with the **same idempotency key**, or query the PSP for that key. The PSP returns the original outcome, so the charge happens exactly once.",
      ],
    },
    terms: [
      ["PSP", "Payment service provider that connects you to card networks and banks."],
      ["Double-entry ledger", "Every transaction is recorded as equal debits and credits across accounts."],
      ["Authorize vs capture", "Reserving funds on a card, then actually collecting them."],
      ["Webhook", "An HTTP callback the PSP sends when a payment's status changes."],
      ["Reconciliation", "Matching internal records with external statements to find discrepancies."],
    ],
    mistakes: [
      "Using floating-point numbers for money; use integer minor units (cents) or decimals.",
      "Treating a timeout as a failure and retrying without an idempotency key.",
      "Updating balances in place without an immutable ledger, so there's no audit trail.",
    ],
    inPractice: [
      "Stripe's idempotency keys and Uber/Airbnb's internal ledgers are well-known designs.",
      "Most fintechs run strongly consistent relational databases for ledgers, often with append-only tables.",
    ],
    takeaways: [
      "Idempotency keys everywhere, end to end.",
      "A double-entry, append-only ledger is the source of truth.",
      "Reconcile daily; never assume external systems agree with you.",
    ],
  },

  "hld/typeahead": {
    intro: [
      "Typeahead (autocomplete) suggests completions as a user types into a search box, like Google or Amazon. It has to respond in well under 100 ms for every keystroke, so suggestions are **precomputed** rather than calculated on the fly.",
      "The usual approach is a **trie** (prefix tree) where each node stores the top-k most popular completions for that prefix. A separate offline pipeline aggregates search logs to update popularity counts.",
    ],
    analogy:
      "It's like a librarian who has already prepared a little card for every possible beginning of a book title, listing the ten most borrowed books that start that way. When you say \"Har\", they just hand you the \"Har\" card instead of searching the whole catalogue.",
    how: [
      "Log every completed search query with a timestamp.",
      "An offline job (hourly/daily) aggregates query counts, applies time decay and filters offensive or rare queries.",
      "Build a trie where each node stores its **top-k completions**; serialize it and load it into memory on serving nodes.",
      "On each keystroke (debounced ~100 ms), the client calls `GET /suggest?q=har`; the server walks to that node and returns its list.",
      "Cache popular prefixes at the CDN/browser, and shard large tries by prefix range.",
    ],
    example: {
      title: "why store top-k per node",
      lines: [
        "Without it, typing \"a\" means scanning every query starting with \"a\": millions of entries.",
        "With top-10 stored at each node, a lookup is O(prefix length): a handful of pointer hops, then return 10 strings.",
        "Memory: 10M distinct queries × ~30 nodes each, deduplicated by shared prefixes, still fits in tens of GB, which can be sharded.",
      ],
    },
    terms: [
      ["Trie", "A tree where each path from the root spells a prefix."],
      ["Top-k", "The k highest-scoring items, here the most popular completions."],
      ["Debounce", "Waiting until the user pauses typing before sending a request."],
      ["Time decay", "Weighting recent searches more than old ones so trends surface."],
      ["Personalization", "Blending in the user's own history or location with global suggestions."],
    ],
    mistakes: [
      "Querying the database with `LIKE 'har%'` on every keystroke.",
      "Updating the trie synchronously on every search, which causes heavy contention.",
      "No filtering, so offensive or private queries appear as suggestions.",
    ],
    inPractice: [
      "Google, Amazon and LinkedIn precompute suggestions offline and personalize on top.",
      "Elasticsearch offers completion suggesters built on similar finite-state structures.",
    ],
    takeaways: [
      "Precompute top-k per prefix; serve from memory.",
      "Update popularity offline with decay and filters.",
      "Debounce on the client and cache hot prefixes.",
    ],
  },

  "hld/web-crawler": {
    intro: [
      "A web crawler downloads billions of web pages to build a search index or dataset. It starts from seed URLs, fetches pages, extracts links and adds new URLs to a queue called the **URL frontier**, repeating indefinitely.",
      "The challenges are scale (billions of pages), **politeness** (not overloading any single website), avoiding duplicate content and traps, and deciding what to re-crawl and how often.",
    ],
    analogy:
      "Imagine exploring a giant city by following every street sign. You keep a to-visit list, cross off addresses already visited, avoid knocking on the same door every second, and skip buildings that are just copies of ones you've already seen.",
    how: [
      "Seed URLs go into the **frontier**, which has priority queues (important pages first) and per-host queues for politeness.",
      "Fetcher workers take URLs, respect **robots.txt** and per-host rate limits, resolve DNS (cached) and download pages.",
      "Parsers extract text and links; links are normalized and checked against a **seen-URL set** (often a Bloom filter).",
      "Content is fingerprinted (e.g. SimHash) to detect near-duplicates before storing it.",
      "New URLs are added back to the frontier with priorities and re-crawl schedules based on how often each page changes.",
    ],
    example: {
      title: "sizing",
      lines: [
        "Goal: 1B pages per week → ~1,650 pages/s. Average page 100 KB → ~165 MB/s of downloads.",
        "Storage: 1B × 100 KB = **100 TB per crawl**, compressed perhaps to 25 TB.",
        "Seen-URL Bloom filter for 10B URLs at 1% false positives ≈ **12 GB** of memory.",
      ],
    },
    terms: [
      ["URL frontier", "The prioritized queue of URLs waiting to be crawled."],
      ["Politeness", "Limiting request rate per website so the crawler doesn't overload it."],
      ["robots.txt", "A file where sites declare which paths crawlers may access."],
      ["Bloom filter", "A compact probabilistic set that answers \"definitely not seen\" or \"probably seen\"."],
      ["Crawler trap", "Pages that generate infinite URLs, such as endless calendars."],
    ],
    mistakes: [
      "One global FIFO queue, which can hammer a single site with thousands of requests.",
      "Not normalizing URLs, so the same page is crawled under many URL variants.",
      "No depth or URL-pattern limits, so traps consume the crawl budget.",
    ],
    inPractice: [
      "Googlebot and Bingbot crawl with adaptive per-host rates and change-frequency scheduling.",
      "Common Crawl publishes petabytes of crawled web data used for research and AI training.",
    ],
    takeaways: [
      "The frontier balances priority and per-host politeness.",
      "Dedupe URLs (Bloom filter) and content (fingerprints).",
      "Re-crawl based on how often pages change.",
    ],
  },

  "hld/job-scheduler": {
    intro: [
      "A distributed job scheduler runs tasks at specific times or on a schedule (like cron), across many machines, reliably. Examples include sending a reminder email at 9 AM, running nightly reports or retrying a failed payment in an hour.",
      "The key requirements are that jobs run **on time**, **at least once** (ideally effectively once), survive machine failures and scale to millions of scheduled jobs.",
    ],
    analogy:
      "It's like an alarm-clock service for a whole company. Anyone can set an alarm, the service keeps a sorted list of upcoming alarms, and a team of assistants watches the list and does each task when its time comes. If one assistant falls asleep, another picks up the task.",
    how: [
      "Clients create a job with a schedule (one-off time or cron expression), payload and retry policy; it's stored durably.",
      "Jobs are indexed by **next run time**, partitioned into time buckets (e.g. per minute) and shards.",
      "Scheduler nodes each own some shards; every second they query jobs due now and push them to a **work queue**.",
      "Workers execute jobs, with **leases** and heartbeats so a crashed worker's job is retried by someone else.",
      "After a run, the next run time is computed (for recurring jobs), and results and attempts are recorded.",
    ],
    example: {
      title: "10M reminders at 9:00",
      lines: [
        "A naive scan of the whole table at 9:00 is slow and creates a spike.",
        "Bucketing by minute means the 9:00 bucket has its own index range; 100 shards each enqueue 100K jobs.",
        "Workers scale out to drain the queue within a target window, e.g. all sent by 9:02.",
      ],
    },
    terms: [
      ["Cron expression", "A compact way to describe recurring schedules, like `0 9 * * MON`."],
      ["Lease", "Temporary ownership of a job by a worker that expires if not renewed."],
      ["At-least-once", "Each job runs one or more times; handlers must be idempotent."],
      ["Time bucket", "Grouping jobs by due time to make polling efficient."],
      ["Backfill / catch-up", "Running jobs that were missed during an outage."],
    ],
    mistakes: [
      "One scheduler node, which is a single point of failure.",
      "No idempotency, so a retried job sends a duplicate email or payment.",
      "Thundering herd at round times (midnight, top of the hour) without spreading or queueing.",
    ],
    inPractice: [
      "Airflow schedules data pipelines; Temporal and Quartz handle application jobs.",
      "AWS EventBridge Scheduler and Google Cloud Scheduler offer managed versions.",
    ],
    takeaways: [
      "Index jobs by next run time, partitioned into buckets and shards.",
      "Separate scheduling (finding due jobs) from execution (workers).",
      "Leases + idempotent handlers make retries safe.",
    ],
  },

  "hld/collaborative-editor": {
    intro: [
      "A collaborative editor (Google Docs, Notion, Figma) lets several people edit the same document at the same time and see each other's changes instantly. The difficulty is **conflicts**: two people typing at the same position simultaneously must end up with the same document on every screen.",
      "Two families of algorithms solve this: **Operational Transformation (OT)**, which adjusts concurrent operations through a central server, and **CRDTs** (conflict-free replicated data types), which are designed so edits can be merged in any order.",
    ],
    analogy:
      "Two people edit the same printed page with pens. If Alice inserts a word at position 10 while Bob deletes a word at position 5, Alice's insertion should now land at position 6, not 10. OT is the rule book that adjusts edits for what others just did; CRDTs give every character a permanent name so position shifts don't matter.",
    how: [
      "Each client applies edits locally immediately (optimistic) and sends operations to the server over WebSocket.",
      "With OT, the server orders operations per document and **transforms** concurrent ones against each other before broadcasting.",
      "With CRDTs, each character gets a unique ID and position; any replica can merge operations in any order and converge.",
      "The server persists an operation log plus periodic **snapshots** for fast loading.",
      "Presence (cursors, selections) is broadcast separately and is not persisted.",
    ],
    example: {
      title: "a concurrent edit",
      lines: [
        "Document: `cat`. Alice inserts \"s\" at index 3 → `cats`. Bob simultaneously inserts \"!\" at index 3.",
        "Without transformation, the result depends on arrival order: `cats!` on one screen and `cat!s` on another.",
        "With OT (tie broken by user ID) or a CRDT, every client converges to the same text, e.g. `cats!`.",
      ],
    },
    terms: [
      ["Operational Transformation", "Adjusting concurrent operations so they can be applied in different orders consistently."],
      ["CRDT", "A data type whose replicas always converge regardless of the order updates arrive."],
      ["Convergence", "All replicas end up with the same state once they've seen the same operations."],
      ["Snapshot", "A saved full state so clients don't replay the whole history."],
      ["Presence", "Live cursors and selections of other collaborators."],
    ],
    mistakes: [
      "Locking the whole document (or paragraph) while someone types.",
      "Last-write-wins on the entire document, losing other people's edits.",
      "Replaying years of operations on every document open instead of using snapshots.",
    ],
    inPractice: [
      "Google Docs uses OT with a central server; Figma uses a server-authoritative approach inspired by CRDTs.",
      "Yjs and Automerge are popular open-source CRDT libraries.",
    ],
    takeaways: [
      "Apply locally, sync operations, converge everywhere.",
      "OT needs a central ordering server; CRDTs merge in any order.",
      "Operation log + snapshots for durability and fast loads.",
    ],
  },

  "hld/ticket-booking": {
    intro: [
      "A ticket booking system (Ticketmaster, BookMyShow) sells a fixed number of seats, often to huge crowds at the exact moment sales open. Its core promise is that **no seat is ever sold twice**, while staying responsive under extreme spikes.",
      "The design separates **browsing** (high-volume, cacheable reads) from **reserving** (contended writes), uses temporary **seat holds** during checkout, and often puts a **virtual waiting room** in front for big on-sales.",
    ],
    analogy:
      "It's like a theatre box office on opening day. People queue outside (waiting room), are let in a few at a time, and when someone points at a seat, the clerk puts a \"reserved\" card on it for 10 minutes while they pay. If they don't pay in time, the card comes off and the seat goes back on sale.",
    how: [
      "Event and seat-map data are served from cache/CDN; seat availability is refreshed frequently but can be slightly stale.",
      "A user selects seats; the booking service tries to **hold** them atomically, e.g. `UPDATE seats SET status='HELD', hold_until=now()+10m WHERE id IN (...) AND status='AVAILABLE'`.",
      "If all rows updated, the hold succeeds; otherwise it's rejected and the user picks again.",
      "The user pays; on success, seats become `BOOKED` and a ticket is issued. Expired holds are released by a background job or TTL.",
      "For huge launches, a **waiting room** admits users at a controlled rate so the booking tier is never overwhelmed.",
    ],
    example: {
      title: "a stadium on-sale",
      lines: [
        "60,000 seats, 2M fans arrive at 10:00.",
        "The waiting room admits 2,000 users per minute, so the booking system sees steady load instead of a 2M-request spike.",
        "Seat holds use conditional updates, so two users clicking the same seat at the same millisecond can't both win.",
      ],
    },
    terms: [
      ["Seat hold", "A temporary reservation with an expiry while the user pays."],
      ["Optimistic concurrency", "Updating only if the row is still in the expected state, otherwise retrying."],
      ["Virtual waiting room", "A queue page that admits users gradually to protect the backend."],
      ["Overselling", "Selling more tickets than seats, the core failure to avoid."],
      ["Bot protection", "Measures such as CAPTCHAs and purchase limits to stop scalpers."],
    ],
    mistakes: [
      "Read-then-write checks without a condition or lock, which oversell under concurrency.",
      "Holding database locks during the entire payment step.",
      "No hold expiry, so abandoned carts lock seats forever.",
    ],
    inPractice: [
      "Ticketmaster uses a queue-based waiting room for major tours.",
      "Airlines and cinemas use similar hold-then-confirm flows with timeouts.",
    ],
    takeaways: [
      "Atomic conditional updates guarantee no double booking.",
      "Short holds with expiry during payment.",
      "Waiting rooms convert spikes into steady load.",
    ],
  },

  "hld/live-sports-streaming": {
    intro: [
      "Live sports streaming (a cricket World Cup final, the Super Bowl) is video streaming with no second chances: tens of millions of people join within minutes, all want low delay, and the whole audience watches the same moment. A decisive wicket or goal can multiply concurrent viewers in seconds.",
      "The pipeline ingests camera feeds, encodes them live into a **bitrate ladder**, packages them into short segments and pushes them through **multiple CDNs**. It also has to handle multiple audio tracks (commentary in several languages), ads, and graceful degradation when demand outruns capacity.",
    ],
    analogy:
      "It's like broadcasting one live concert to every cinema in a country at once. There's one stage, a production truck that makes versions for big and small screens, and thousands of cinemas each receiving the feed. If too many people show up, you don't stop the show. You turn down the picture quality slightly so everyone still sees it.",
    how: [
      "Venue feeds are sent over redundant links to cloud **ingest**; a **live encoder** produces the ladder (e.g. 240p → 4K) and separate audio tracks per language.",
      "A **packager** cuts 2–6 second segments (or smaller CMAF chunks for low latency) and updates HLS/DASH manifests.",
      "Segments go to an origin shield and **multiple CDNs**; traffic is steered between CDNs based on real-time health and capacity.",
      "Players use ABR and can pick a commentary language; the server can **cap the ladder** (e.g. remove 4K) during extreme peaks to protect capacity.",
      "Capacity is **pre-warmed** before the match from forecasts, and non-essential features (comments, recommendations) degrade first.",
    ],
    example: {
      title: "the final over",
      lines: [
        "25M concurrent viewers at an average of 3 Mbps = **75 Tbps** of egress.",
        "If 4K viewers (20 Mbps) are capped to 1080p (6 Mbps) during the final over, that frees large amounts of bandwidth without anyone losing the stream.",
        "Segments are identical for everyone, so CDN hit ratios approach 99%; the origin sees only a tiny fraction.",
      ],
    },
    terms: [
      ["Live encoder", "Converts the incoming feed into multiple qualities in real time."],
      ["Glass-to-glass latency", "Delay from the camera lens to the viewer's screen."],
      ["Multi-CDN", "Using several CDN providers and steering traffic between them."],
      ["Origin shield", "A caching layer that protects the origin from CDN misses."],
      ["Ladder capping", "Temporarily removing the highest qualities to reduce total bandwidth."],
    ],
    mistakes: [
      "Relying on autoscaling to react to a spike that happens in seconds; pre-provision instead.",
      "One CDN as a single point of failure for a once-a-year event.",
      "Treating every feature as critical, so chat or recommendations take down video playback.",
    ],
    inPractice: [
      "Disney+ Hotstar has served tens of millions of concurrent cricket viewers with pre-warming and graceful degradation.",
      "Amazon Prime Video and YouTube stream live sports with multi-CDN steering and low-latency HLS.",
    ],
    takeaways: [
      "Pre-warm capacity; spikes are faster than autoscaling.",
      "Multi-CDN and redundant ingest remove single points of failure.",
      "Degrade quality and extras before ever dropping the stream.",
    ],
  },

  "hld/dropbox": {
    intro: [
      "A file sync service (Dropbox, Google Drive, OneDrive) keeps files in sync across a user's devices and lets them share files with others. Files can be gigabytes, networks are unreliable, and users edit files offline.",
      "The key ideas are splitting files into **chunks** identified by content hash, uploading only chunks that changed, storing file **metadata** separately from file **content**, and notifying other devices when something changes.",
    ],
    analogy:
      "It's like storing a big book as numbered chapters. If you fix a typo in chapter 7, you only send a new chapter 7, not the whole book. And if two books share the same chapter, the library keeps just one copy of it.",
    how: [
      "The desktop client watches the folder; when a file changes, it splits it into ~4 MB **chunks** and hashes each.",
      "It asks the server which chunk hashes are missing, then uploads only those directly to object storage (pre-signed URLs, resumable).",
      "It commits a new **file version** in the metadata database: file path, version number and ordered list of chunk hashes.",
      "A notification service (long poll/WebSocket) tells the user's other devices that the folder changed; they fetch the new metadata and download missing chunks.",
      "Conflicts (two offline edits to the same version) produce a \"conflicted copy\" rather than silently overwriting.",
    ],
    example: {
      title: "editing a 1 GB video project file",
      lines: [
        "1 GB file = 256 chunks of 4 MB. The user changes a small section.",
        "Only **2 chunks** have new hashes, so only 8 MB is uploaded instead of 1 GB.",
        "If 1,000 users store the same installer, content-addressed dedupe stores it once.",
      ],
    },
    terms: [
      ["Chunking", "Splitting files into blocks so only changed parts are transferred."],
      ["Content hash", "A hash of a chunk's bytes, used as its ID and for deduplication."],
      ["Metadata service", "Stores file trees, versions and chunk lists, separate from file bytes."],
      ["Delta sync", "Transferring only the differences between versions."],
      ["Conflicted copy", "A second file created when two edits can't be merged automatically."],
    ],
    mistakes: [
      "Uploading whole files on every change.",
      "Streaming file bytes through application servers instead of directly to object storage.",
      "Last-writer-wins on conflicts, silently losing a user's work.",
    ],
    inPractice: [
      "Dropbox moved storage from S3 to its own Magic Pocket system to cut costs at exabyte scale.",
      "Google Drive and OneDrive use similar chunk-level sync with metadata databases.",
    ],
    takeaways: [
      "Chunk + hash → upload only what changed, and dedupe.",
      "Metadata and content are separate systems.",
      "Notify devices of changes; surface conflicts instead of hiding them.",
    ],
  },

  "hld/top-k": {
    intro: [
      "A top-K system answers questions like \"the 100 most-viewed videos in the last hour\" or \"trending hashtags today\" over a huge, continuous stream of events. Counting everything exactly in one place doesn't scale, so the design combines **stream processing**, **partitioned counting** and sometimes **approximate** data structures.",
      "A common pattern has a fast, approximate path for real-time results and a slower, exact batch path for accurate reports.",
    ],
    analogy:
      "It's like counting votes in a national election. Each polling station counts its own votes and sends its local top candidates to a regional office, which combines them and sends the regional leaders to the national office. Nobody has to see every single ballot in one room.",
    how: [
      "Events (views, plays, searches) flow into Kafka, partitioned by item ID so each item's events go to one partition.",
      "Stream processors (Flink) count per item in **time windows** (e.g. 1-minute tumbling windows) and keep a local top-K heap per partition.",
      "An aggregation step merges the partition top-Ks into a global top-K per window and writes it to a fast store (Redis).",
      "Longer ranges (last hour, last day) combine minute-level results.",
      "For huge cardinality, use **Count-Min Sketch** plus a heap to estimate counts in fixed memory; a nightly batch job recomputes exact results.",
    ],
    example: {
      title: "trending videos",
      lines: [
        "1M view events/s across 100M distinct videos.",
        "100 partitions, each counting ~10K events/s and keeping its own top-100.",
        "The merger combines 100 × 100 = 10,000 candidates into the global top-100 every minute: trivially cheap.",
      ],
    },
    terms: [
      ["Top-K", "The K items with the highest counts or scores."],
      ["Tumbling window", "Fixed, non-overlapping time intervals such as each minute."],
      ["Sliding window", "A window that moves continuously, such as the last 60 minutes."],
      ["Count-Min Sketch", "Probabilistic structure that estimates counts in fixed memory, never undercounting."],
      ["Heavy hitter", "An item that appears very frequently in a stream."],
    ],
    mistakes: [
      "A single counter table updated on every event, which becomes a write hotspot.",
      "Merging partition results incorrectly when items aren't partitioned by key.",
      "Promising exact real-time counts when approximate is enough.",
    ],
    inPractice: [
      "Twitter/X trends, YouTube trending and Spotify charts are built on stream processing pipelines.",
      "Redis has a built-in Top-K and Count-Min Sketch module (RedisBloom).",
    ],
    takeaways: [
      "Partition by item, count locally, merge top-Ks.",
      "Windowed counts make time ranges cheap.",
      "Approximate in real time, exact in batch.",
    ],
  },

  "hld/ad-click-aggregator": {
    intro: [
      "An ad click aggregator counts clicks and impressions per ad, campaign and time window so advertisers can see results and be billed correctly. Volumes are huge (millions of events per second) and the numbers are **money**, so duplicates, losses and fraud must be handled carefully.",
      "The design is a streaming pipeline with **exactly-once** aggregation semantics, late-event handling via **watermarks**, and a batch reconciliation path that corrects real-time numbers.",
    ],
    analogy:
      "It's like a toll booth system counting cars to bill a highway operator. Cameras at every booth send records; the central office counts per hour, ignores duplicate photos of the same car, accepts records that arrive a little late and does a full recount at month end before sending the invoice.",
    how: [
      "Click events go through a redirect service that logs `{clickId, adId, userId, ts}` and redirects the user to the advertiser.",
      "Events are written to Kafka, partitioned by ad ID.",
      "Flink aggregates per ad per minute with **event-time windows**, deduplicating by click ID, and uses **watermarks** to decide when a window is complete.",
      "Results are written to an OLAP store (ClickHouse, Druid, Pinot) for dashboards; checkpointing + transactional sinks give exactly-once results.",
      "A nightly batch job recomputes from raw logs, filters fraud, and is used for billing.",
    ],
    example: {
      title: "late events",
      lines: [
        "A phone clicks an ad at 10:00:58 while offline; the event arrives at 10:03:10.",
        "With a 5-minute allowed lateness, the 10:00 window is updated and the dashboard corrects itself.",
        "Events later than that are logged to a side output and picked up by the nightly batch for billing accuracy.",
      ],
    },
    terms: [
      ["Event time vs processing time", "When the event happened vs when the system processed it."],
      ["Watermark", "A signal that the stream has probably seen all events up to a certain time."],
      ["Exactly-once", "Each event affects the final result exactly once, despite retries."],
      ["OLAP store", "A database optimized for fast aggregations over large datasets."],
      ["Click fraud", "Fake clicks from bots or competitors that must be filtered out."],
    ],
    mistakes: [
      "Aggregating by processing time, so delays and restarts shift clicks into the wrong windows.",
      "No dedupe, so retries inflate counts and overbill advertisers.",
      "Billing from the real-time path without batch reconciliation.",
    ],
    inPractice: [
      "Google Ads and Meta run lambda/kappa-style pipelines with streaming plus batch correction.",
      "Apache Pinot and Druid were built at LinkedIn and Metamarkets for real-time ad analytics.",
    ],
    takeaways: [
      "Event-time windows + watermarks handle late data.",
      "Dedupe by click ID and use exactly-once sinks.",
      "Real-time for dashboards, batch for billing.",
    ],
  },

  "hld/live-comments": {
    intro: [
      "Live comments show viewers' comments on a live video or post in real time, like Facebook Live or YouTube Live chat. The challenge is **fan-out**: one comment on a popular stream must reach millions of viewers within a second or two.",
      "The design uses persistent connections (WebSocket or SSE) on many edge servers, a **pub/sub layer** that routes comments only to servers that have viewers of that video, and smart sampling when comment volume becomes unreadable anyway.",
    ],
    analogy:
      "It's like announcements in a giant stadium with many sections. A message goes to a central desk, which forwards it only to the section speakers where fans of that game are sitting. Each section speaker then plays it for everyone nearby.",
    how: [
      "Viewers open an SSE/WebSocket connection to an edge **real-time server** and subscribe to `video:123`.",
      "Each real-time server tells the pub/sub layer which video IDs it has subscribers for.",
      "A new comment is validated, moderated, stored and published to the `video:123` channel.",
      "The pub/sub layer forwards it only to servers with subscribers; each server pushes it to its local connections.",
      "For very hot streams, servers **sample or batch** comments (e.g. send 20 per second) since no human can read 5,000 per second.",
    ],
    example: {
      title: "a viral live stream",
      lines: [
        "2M viewers spread across 400 real-time servers (5,000 connections each).",
        "One comment → 400 pub/sub messages → 2M pushes, each server handling only its local 5,000.",
        "At 3,000 comments/s, each viewer gets a sampled 20/s, preferring friends' comments and highly ranked ones.",
      ],
    },
    terms: [
      ["SSE", "Server-Sent Events: a one-way stream from server to client over HTTP."],
      ["Pub/sub", "Publishers send to channels; subscribers receive from channels they joined."],
      ["Fan-out", "Delivering one message to many recipients."],
      ["Sampling", "Delivering a representative subset when volume is too high to show all."],
      ["Backpressure", "Slowing or dropping messages when consumers can't keep up."],
    ],
    mistakes: [
      "Broadcasting every comment to every real-time server, regardless of what their viewers watch.",
      "Clients polling the database every second.",
      "Not handling slow clients, so their buffers grow until the server runs out of memory.",
    ],
    inPractice: [
      "Facebook Live and LinkedIn Live use subscription-aware routing to edge servers.",
      "Twitch chat handles hugely popular streams with sharded chat servers and rate limits.",
    ],
    takeaways: [
      "Subscription-aware pub/sub avoids broadcasting everything everywhere.",
      "Edge servers fan out to local connections.",
      "Sample and rate-limit when volume exceeds what humans can read.",
    ],
  },

  "hld/yelp-nearby": {
    intro: [
      "A proximity service like Yelp or Google Maps \"restaurants near me\" finds businesses within a radius of a location, filtered by category, rating or opening hours, and ranks them. Unlike ride-hailing, the businesses rarely move, so the data is **read-heavy and mostly static**.",
      "The core technique is a **geospatial index**: geohash, quadtree, H3 or the geo features of databases like PostGIS and Elasticsearch, so you can find nearby points without scanning everything.",
    ],
    analogy:
      "It's like a city map divided into labelled squares. To find coffee shops near you, you look at your square and the eight squares around it, instead of checking every coffee shop in the country.",
    how: [
      "Business data (location, category, hours, rating) lives in a primary database; changes are rare.",
      "Each business is indexed by **geohash** (or quadtree cell) at a suitable precision.",
      "A query computes the user's cell and neighbours, fetches candidate businesses, then filters by exact distance and attributes.",
      "Results are ranked by distance, rating, relevance and personalization, then paginated.",
      "Because data changes slowly, indexes are replicated widely and heavily cached; reviews and photos are separate services.",
    ],
    example: {
      title: "geohash precision",
      lines: [
        "Geohash length 6 ≈ cells of 1.2 km × 0.6 km; length 5 ≈ 4.9 km × 4.9 km.",
        "A 1 km search uses length-6 cells: the user's cell + 8 neighbours covers the radius.",
        "In a dense city that might return 2,000 candidates; filtering and ranking them takes a few milliseconds.",
      ],
    },
    terms: [
      ["Geohash", "Encodes latitude/longitude into a string; shared prefixes mean nearby locations."],
      ["Quadtree", "Recursively splits the map into four until each cell has few points."],
      ["Radius search", "Finding all points within a distance of a location."],
      ["Haversine distance", "Distance between two points on a sphere."],
      ["Edge of cell problem", "Nearby points can be in a neighbouring cell, so neighbours must be searched."],
    ],
    mistakes: [
      "Scanning all businesses and computing distance for each.",
      "Searching only the user's own cell and missing places just across the boundary.",
      "Using the same cell size in dense cities and empty countryside (quadtrees adapt better).",
    ],
    inPractice: [
      "Yelp uses Elasticsearch geo queries; many apps use PostGIS or Redis GEO commands.",
      "Google Maps uses S2 cells (a sphere-based hierarchy) for its spatial indexes.",
    ],
    takeaways: [
      "Spatial index + neighbouring cells = fast nearby search.",
      "Read-heavy and static, so replicate and cache aggressively.",
      "Filter candidates by exact distance, then rank.",
    ],
  },

  "hld/chatgpt": {
    intro: [
      "Designing a ChatGPT-style assistant combines a classic chat product (conversations, history, accounts) with a very unusual backend: **GPU-based model inference** that is slow, expensive and limited in capacity. A response streams token by token over several seconds, and a single GPU server can only handle so many simultaneous requests.",
      "The key design concerns are **streaming** responses, managing scarce GPU capacity (queueing, batching, rate limits by plan), managing conversation **context** and safety checks before and after generation.",
    ],
    analogy:
      "It's like a busy restaurant with a few very talented chefs (GPUs). Waiters (API servers) take orders quickly, but cooking takes time. The kitchen cooks many dishes at once (batching), serves each course as it's ready (streaming), and VIP members (paid plans) get priority when the kitchen is full.",
    how: [
      "The client sends a message; the API stores it, loads recent conversation history and builds the **prompt** (system prompt + history + retrieved context).",
      "Safety filters check the input; per-user and per-plan **rate limits** (requests and tokens) are applied.",
      "The request goes to an **inference router** that picks a model replica with capacity; inference servers use **continuous batching** and a **KV cache**.",
      "Tokens stream back to the client over **SSE** as they're generated.",
      "The final response is stored, moderated and used to update conversation summaries for long chats.",
    ],
    example: {
      title: "capacity math",
      lines: [
        "1M concurrent active chats; an average answer is 500 tokens generated at 50 tokens/s → 10 s per answer.",
        "If one GPU replica serves ~100 concurrent streams with batching, you need ~**10,000 replicas** at peak.",
        "That's why caching, smaller models for simple queries and plan-based prioritization matter so much.",
      ],
    },
    terms: [
      ["Token", "A chunk of text (roughly ¾ of a word) the model reads and produces."],
      ["Streaming", "Sending tokens to the client as they're generated."],
      ["Context window", "The maximum number of tokens the model can consider at once."],
      ["Continuous batching", "Adding and removing requests from a running GPU batch dynamically."],
      ["KV cache", "Stored attention data for previous tokens so generation doesn't recompute them."],
    ],
    mistakes: [
      "Waiting for the full answer before showing anything: users perceive multi-second latency.",
      "Sending the entire conversation history forever, which blows the context window and cost.",
      "Rate limiting only by requests, while one request can consume 100K tokens.",
    ],
    inPractice: [
      "OpenAI, Anthropic and Google stream over SSE and enforce token-based rate limits per tier.",
      "vLLM and TensorRT-LLM provide continuous batching and paged KV caches for serving.",
    ],
    takeaways: [
      "Stream tokens over SSE; time-to-first-token is the key latency metric.",
      "GPU capacity is the bottleneck: batch, route and prioritize.",
      "Manage context: summarize long chats and retrieve only what's relevant.",
    ],
  },

  "hld/metrics-monitoring": {
    intro: [
      "A metrics and monitoring system (Datadog, Prometheus, Grafana) collects numeric measurements such as CPU, request rates and latencies from thousands of servers, stores them as **time series**, draws dashboards and fires alerts. It must ingest millions of data points per second and answer queries over days or months quickly.",
      "The special challenges are **time-series storage** (compression, downsampling, retention) and **cardinality**: every unique combination of labels is a separate series, which can explode.",
    ],
    analogy:
      "It's like a hospital's vital-signs monitors for every patient. Each monitor records heart rate every few seconds; the nurses' station shows dashboards and sounds an alarm when a value crosses a threshold. Old readings are summarized into hourly averages so the archive doesn't fill up.",
    how: [
      "Agents on hosts collect metrics and either **push** them to collectors or are **scraped** (pulled) by the monitoring system.",
      "Data points `(series ID, timestamp, value)` go through Kafka to a **time-series database** that compresses them (delta-of-delta timestamps, XOR-compressed values).",
      "Recent data is kept at full resolution; older data is **downsampled** (1-minute, then 1-hour averages) and moved to cheaper storage.",
      "A query engine evaluates expressions like \"p99 latency by service over 5 minutes\" for dashboards.",
      "An alerting engine evaluates rules continuously and routes notifications, with deduplication and silencing.",
    ],
    example: {
      title: "ingestion and compression",
      lines: [
        "10,000 hosts × 1,000 series each × 1 point every 10 s = **1M points/s**.",
        "Raw: 16 bytes per point ≈ 1.4 TB/day. With Gorilla-style compression (~1.4 bytes/point) ≈ **120 GB/day**.",
        "Downsampling after 7 days to 1-minute resolution cuts long-term storage by another 6×.",
      ],
    },
    terms: [
      ["Time series", "A sequence of values for one metric and label set over time."],
      ["Cardinality", "The number of unique time series, driven by label combinations."],
      ["Downsampling", "Reducing resolution of old data by aggregating it."],
      ["Push vs pull", "Agents send metrics to the server vs the server scrapes endpoints."],
      ["Alert rule", "A condition evaluated over metrics that triggers notifications."],
    ],
    mistakes: [
      "Labels with unbounded values (user ID, request ID), which creates millions of series.",
      "Keeping full-resolution data forever.",
      "Running the monitoring system in the same failure domain it is supposed to watch.",
    ],
    inPractice: [
      "Facebook's Gorilla paper introduced the time-series compression used widely today.",
      "Prometheus (pull-based), M3 at Uber and Monarch at Google run at very large scale.",
    ],
    takeaways: [
      "Time-series databases rely on heavy compression and downsampling.",
      "Control label cardinality or costs explode.",
      "Keep monitoring independent from what it monitors.",
    ],
  },

  "hld/zero-downtime-db-migration": {
    intro: [
      "Sooner or later every long-lived system has to move its data: to a new database version, a bigger cluster, a managed cloud service, or a completely different database such as **MySQL → MongoDB**. Doing it with **zero downtime** means users keep reading and writing the whole time, nothing is lost, and nobody sees wrong data.",
      "Moving to a **different kind** of database is the hardest version. Tables and joins don't map one-to-one onto documents, so you redesign the data model from how the app reads data (an order and its lines become one document), translate every row change into a document update, rewrite queries, and convert types such as DECIMAL and DATETIME carefully.",
      "The safe approach is never a single big switch. You **copy** the existing data, **keep the copy in sync** with every new change, **prove** the copy matches, then move **reads** and finally **writes** over gradually, keeping a way back at every step. Each step is controlled by flags, so going back takes seconds.",
    ],
    analogy:
      "It's like moving a busy shop to a new building without closing for a day. You copy the stock to the new building at night, and a runner carries every new delivery and sale across as it happens. You send a few customers to the new shop to check everything is on the right shelves, then more. Finally you close the old till for a minute, make sure the runner has caught up, and open the new till. You keep the old shop's keys for a while in case the new roof leaks.",
    how: [
      "**Prepare:** put all database access behind one data-access layer with flags (write target, read % to new, shadow reads, pause writes).",
      "**Snapshot + backfill:** take a consistent snapshot, note its log position, and copy it to the new DB in throttled chunks.",
      "**Sync with CDC:** stream every change after that log position (from the WAL/binlog) through Kafka into the new DB as idempotent upserts.",
      "**Verify:** compare row counts and chunk checksums, and turn on **shadow reads** that compare old and new answers without affecting users.",
      "**Move reads** 1% → 10% → 50% → 100%, watching errors, latency and mismatches.",
      "**Move writes:** pause writes for a moment, wait for CDC lag to hit zero, flip the write target, release the paused writes. Abort automatically if it takes too long.",
      "**Rollback window:** run reverse CDC (new → old) for days or weeks so rolling back loses nothing, then decommission the old database.",
    ],
    example: {
      title: "moving 5 TB of orders from MySQL to MongoDB at 20K writes/s",
      lines: [
        "Model: `orders` + `order_items` → one order document with an embedded `items` array; `customers` → its own collection. An `INSERT INTO order_items` from the binlog becomes a `$push` (or array replace) on order 1001's document.",
        "Backfill at 200 MB/s ≈ **7 hours**. During that time ~**500M** changes queue up in Kafka, keyed by order id.",
        "CDC applies 60K changes/s while 20K/s keep arriving, so it gains 40K/s: the backlog clears in ~**3.5 hours**, after which lag stays around 200 ms.",
        "Cutover: writes are held for **~2 seconds** while the last few thousand changes drain. No request fails, no write is lost.",
        "If the new DB misbehaves next week, reverse CDC has kept the old DB current, so rollback is the same 2-second flip in reverse.",
      ],
    },
    terms: [
      ["Backfill", "Copying the existing data into the new database, usually in throttled chunks."],
      ["Change data capture (CDC)", "Streaming every committed change from a database's log to other systems."],
      ["Log position (LSN / GTID)", "A pointer into the database's change log, used to start CDC exactly where the snapshot ended."],
      ["Shadow read", "Reading from the new database in the background and comparing, while users get the old database's answer."],
      ["Cutover", "The moment the source of truth for writes moves from the old database to the new one."],
      ["Reverse replication", "Syncing new → old after cutover so a rollback doesn't lose data."],
      ["Expand / migrate / contract", "Add the new thing, move traffic to it, then remove the old thing."],
      ["Embedding vs referencing", "In a document database, storing related data inside the parent document vs in its own collection linked by id."],
      ["Aggregate", "A group of data that is read and changed together, such as an order with its lines; usually becomes one document."],
    ],
    mistakes: [
      "Copying every MySQL table into its own MongoDB collection and then rebuilding joins with `$lookup` everywhere.",
      "Storing money as doubles or copying DATETIME values without converting time zones.",
      "Using app-level dual writes with no reconciliation: partial failures and races make the databases drift silently.",
      "Flipping writes while CDC still has changes in flight, so old changes overwrite newer writes.",
      "Forgetting deletes, ID sequences, triggers, cron jobs and caches that also touch the old database.",
      "Running the backfill flat out and slowing production down.",
      "No reverse sync, so 'rollback' would actually lose data.",
    ],
    inPractice: [
      "Stripe described a four-phase online migration: dual write, move reads, move writes, remove the old path.",
      "GitHub (gh-ost) and Shopify (Ghostferry) built tools for copying MySQL data online with binlog catch-up and a short cutover.",
      "Discord moved trillions of messages from Cassandra to ScyllaDB using a fast data migrator plus dual writes.",
      "AWS DMS and Google Datastream provide managed snapshot + CDC for cross-database moves.",
    ],
    takeaways: [
      "Copy, sync, verify, move reads, move writes, keep reverse sync: every step reversible.",
      "Prefer log-based CDC over app dual writes; drain the lag before flipping writes.",
      "Shadow reads and checksums catch bugs before users do.",
    ],
  },

  "hld/online-schema-change": {
    intro: [
      "Changing the structure of a big, busy table (renaming a column, changing a type, adding a constraint) can lock the table for minutes or hours. Meanwhile, during every deploy, old and new versions of your code run side by side and both must work with the schema.",
      "The answer is to never make a breaking change in one step. **Expand / contract** splits it into small, backward-compatible steps, and online DDL tools copy big tables in the background so the final switch takes milliseconds.",
    ],
    analogy:
      "Renaming a street isn't done overnight. The city first puts up both the old and new name signs, updates maps and addresses gradually, and only removes the old sign once nobody relies on it.",
    how: [
      "**Expand:** add the new column or table in a way that doesn't lock (nullable, no table rewrite).",
      "Deploy code that **writes to both** old and new columns but still reads the old one.",
      "**Backfill** existing rows in small batches, throttled by replica lag.",
      "Deploy code that **reads the new column** (behind a flag) and verify.",
      "Stop writing the old column, wait a safe period, then **contract**: drop it.",
      "For changes that require a table rewrite, use an online tool (gh-ost, pt-osc) that copies to a shadow table, catches up from the binlog and swaps tables with an atomic rename.",
    ],
    example: {
      title: "renaming name → full_name on 2 billion rows",
      lines: [
        "`ALTER TABLE users RENAME COLUMN name TO full_name` breaks every running instance that still uses `name`.",
        "Expand/contract: add `full_name`, dual-write, backfill at 5K rows/batch ≈ 400K batches over ~2 days, switch reads, then drop `name` a week later.",
        "Zero locks held for more than a few milliseconds, and every step can be undone.",
      ],
    },
    terms: [
      ["DDL", "Data definition language: statements that change schema, like ALTER TABLE."],
      ["Expand / contract", "Making a breaking change through backward-compatible intermediate steps."],
      ["Shadow table", "A copy of a table with the new schema, filled in the background and swapped in."],
      ["Lock timeout", "A limit on how long DDL waits for a lock before giving up."],
      ["Backward compatibility", "New schema still works with old code (and vice versa) during a rollout."],
    ],
    mistakes: [
      "Running a table-rewriting ALTER on a big table during business hours.",
      "DDL without a lock timeout, which queues every query behind it.",
      "Dropping a column while some service or job still reads it.",
    ],
    inPractice: [
      "GitHub built gh-ost to change huge MySQL tables online; Percona's pt-online-schema-change is a common alternative.",
      "Postgres supports `CREATE INDEX CONCURRENTLY` and `NOT VALID` constraints for online changes.",
    ],
    takeaways: [
      "Never make a breaking schema change in one step.",
      "Expand, backfill in batches, switch, then contract.",
      "Use online DDL tools and lock timeouts for big tables.",
    ],
  },

  "hld/live-resharding": {
    intro: [
      "Sharded databases eventually need **re-sharding**: a shard runs out of disk, one tenant makes a shard too hot, or traffic outgrows the current number of shards. Re-sharding moves part of the data to new shards while the system keeps serving reads and writes.",
      "It's the zero-downtime migration pattern applied to one key range at a time: copy the range, catch up with ongoing changes, verify, then switch ownership in the routing table with a tiny pause for that range only.",
    ],
    analogy:
      "It's like splitting a busy school class into two rooms mid-term. You set up the new room, copy the notes, keep both rooms updated while you prepare, and then change the timetable so half the students go to the new room. Everyone keeps learning; only the timetable changes.",
    how: [
      "Use **many logical shards** mapped onto fewer physical servers, recorded in a versioned **routing table**.",
      "To move a range, **snapshot** it from the source shard and copy it to the target.",
      "**Catch up** by streaming the source's changes for that range until lag is near zero.",
      "**Verify** with checksums for the range.",
      "**Cut over**: briefly block writes for that range, apply the last changes, update the routing table, unblock.",
      "After a safety period, delete the moved data from the source shard in throttled batches.",
    ],
    example: {
      title: "4 → 16 shards",
      lines: [
        "Data is stored as 4,096 logical shards on 4 servers (1,024 each).",
        "Going to 16 servers moves 768 logical shards off each existing server, one at a time, each with its own copy → catch-up → cutover.",
        "Each cutover blocks writes to **one logical shard (~0.02% of keys)** for about a second; everything else is unaffected.",
      ],
    },
    terms: [
      ["Logical shard", "A fixed partition of the keyspace that can be moved between physical servers."],
      ["Routing table", "Mapping from key ranges to the shards that own them, with a version number."],
      ["Double ownership", "Two shards accepting writes for the same range, causing divergence."],
      ["Fencing", "Rejecting requests that use an outdated routing version or ownership."],
      ["Consistent hashing", "Key placement where adding nodes moves only a small fraction of keys."],
    ],
    mistakes: [
      "Using `hash % N` so changing N moves almost every key.",
      "Stale routers writing to the old shard after cutover.",
      "Copying ranges at full speed and slowing production.",
    ],
    inPractice: [
      "Vitess (YouTube, Slack, GitHub) automates MySQL resharding with copy, catch-up and cutover per shard.",
      "Instagram and Notion use thousands of logical shards on fewer Postgres hosts to make moves easy.",
    ],
    takeaways: [
      "Re-sharding = migration per key range.",
      "Logical shards + a versioned routing table make it routine.",
      "Fence old owners so a range never has two writers.",
    ],
  },

  "hld/monolith-to-microservices": {
    intro: [
      "Breaking a large monolith into services is rarely done with a rewrite. The **strangler fig** pattern replaces it gradually: a router sits in front of the monolith, and one capability at a time is rebuilt as a service and given its traffic, until the monolith is small or gone.",
      "The hardest part is usually **data**: the monolith's modules share one database, so each new service must take ownership of its tables through a mini zero-downtime migration, while both sides keep working.",
    ],
    analogy:
      "A strangler fig tree grows around an old tree, branch by branch, until it can stand on its own and the old tree is no longer needed. At no point is the forest without a tree.",
    how: [
      "Put a **routing layer** in front of the monolith.",
      "Pick a well-bounded capability and build it as a service with its **own database**.",
      "Copy its data out with backfill + CDC and keep it in sync while both sides need it.",
      "**Parallel run**: mirror requests to the new service and compare its responses with the monolith's.",
      "Shift traffic gradually with the router; roll back by routing back.",
      "Remove the old code and tables from the monolith, then repeat for the next capability.",
    ],
    example: {
      title: "extracting notifications",
      lines: [
        "Week 1: router in front of the monolith; `/notifications/*` still goes to the monolith.",
        "Weeks 2–4: new service with its own DB; CDC copies the `notifications` and `preferences` tables.",
        "Weeks 5–6: parallel run shows 0.3% mismatches (timezone handling), fixed; traffic moves 5% → 100%.",
        "Week 8: monolith code and tables for notifications removed.",
      ],
    },
    terms: [
      ["Strangler fig", "Incrementally replacing a system by routing features to new components."],
      ["Anti-corruption layer", "A translation layer that keeps the legacy model from leaking into new services."],
      ["Parallel run", "Running old and new code on the same requests and comparing results."],
      ["Distributed monolith", "Services so tightly coupled they must change and deploy together."],
      ["Data ownership", "Exactly one service is allowed to write a given piece of data."],
    ],
    mistakes: [
      "A big-bang rewrite that takes years and misses hidden behaviour.",
      "New services that still read and write the monolith's tables directly.",
      "Synchronous call chains between services for every request.",
    ],
    inPractice: [
      "Amazon, Netflix and Uber moved from monoliths to services incrementally.",
      "Shopify chose a modular monolith instead, enforcing boundaries inside one codebase.",
    ],
    takeaways: [
      "Strangle incrementally behind a router; never big-bang.",
      "Each service owns its data; move it with backfill + CDC.",
      "Parallel runs prove behaviour before traffic moves.",
    ],
  },
};
