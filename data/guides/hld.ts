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
      "A news feed (Facebook, Instagram, X, LinkedIn) shows each user a ranked list of recent posts from the accounts they follow. Posting is rare and reading is constant, about 50 reads for every post, but one post may belong in millions of feeds and every feed has to open in under 200 ms.",
      "The core decision is **when to assemble feeds**. **Fan-out on write (push)** copies each new post id into every follower's feed as soon as it's posted, so reads are a single lookup. **Fan-out on read (pull)** gathers posts from everyone you follow when you open the app, so writes are cheap but each read makes hundreds of calls and is only as fast as the slowest one.",
      "Real systems are **hybrid**: push for normal authors, pull for celebrities whose follower counts would make push explode, skip inactive followers, and keep the feed cache as a rebuildable list of ids. Ranking, cursor pagination and graceful fallbacks sit on top.",
    ],
    analogy:
      "Think of a newspaper delivery service. For most writers, the paper is printed and dropped in every subscriber's mailbox overnight (push), so reading it in the morning is instant. But one columnist has 50 million readers; printing and delivering their column to every house would jam the trucks for everyone else, so that column is kept at the newsstand and you pick it up on your way (pull). Houses that have been empty for months don't get deliveries at all; if the owner returns, they're handed a bundle of recent papers once.",
    how: [
      "**Post**: save the post (time-sortable id), append the id to the author's timeline, emit `post.created` through an outbox.",
      "**Fan out**: a worker pages through followers 1,000 at a time, skips inactive ones and celebrities' posts entirely, and runs `ZADD feed:{f} ts id` + trim to 800 in one pipeline per Redis shard.",
      "**Read**: take the newest ids from `feed:{me}`, pull the latest ids from the few celebrities I follow, merge.",
      "**Rank**: light model prunes, heavy model scores, rules enforce diversity and ad slots; fall back to time order after a 100 ms deadline.",
      "**Hydrate**: multi-get posts and authors, drop anything deleted or hidden from this viewer.",
      "**Page**: return a cursor (score + id of the last item), never an offset; ranked feeds page through a per-session snapshot.",
    ],
    example: {
      title: "one normal post, one celebrity post",
      lines: [
        "Ana (310 followers, 180 active) posts a photo. Post 7340012 is saved and `post.created` hits Kafka; within a second a worker writes it into 180 feeds with ZADD. The 130 dormant followers get nothing.",
        "Meanwhile a pop star with 40M followers posts. Because they're over the 100K threshold, the post is only appended to `user_posts:{star}`; no fan-out job is created, so Ana's post isn't stuck behind 40M writes.",
        "Ben opens the app. The feed service reads 200 ids from `feed:ben`, sees Ben follows 6 celebrities and pulls their latest ids (6 parallel calls), merges them, and the ranker puts the star's post first and Ana's third.",
        "Hydration fetches 20 posts and their authors in one multi-get. One post was deleted an hour ago; it's still in Ben's id list but hydration drops it.",
        "Ben scrolls. The client sends the cursor for item 20; the next page comes from the same ranked session snapshot, so no item repeats even though 4 new posts arrived meanwhile. A \"4 new posts\" pill appears at the top.",
      ],
    },
    terms: [
      ["Fan-out on write (push)", "Copy a new post's id into every follower's feed when it's posted."],
      ["Fan-out on read (pull)", "Assemble the feed at read time from the timelines of everyone the user follows."],
      ["Hybrid feed", "Push for normal authors, pull for celebrities, merged at read time."],
      ["Celebrity threshold", "Follower count (or fan-out cost) above which an author's posts aren't pushed."],
      ["Author timeline", "A short list of an author's latest post ids, used by pull reads."],
      ["Write amplification", "How many writes one logical write causes; for push it equals the follower count."],
      ["Scatter-gather", "Sending a request to many backends in parallel and waiting for all of them; latency is set by the slowest."],
      ["Hydration", "Turning a list of ids into full posts, authors and counts with batched lookups."],
      ["Cursor pagination", "Paging by \"items after this one\" instead of by position, so inserts don't shift pages."],
      ["Request coalescing", "Merging identical concurrent requests for one hot key into a single backend call."],
    ],
    mistakes: [
      "Pure push with no celebrity rule, so one big account stalls fan-out for everyone.",
      "Pure pull for a large graph, ignoring that the slowest of hundreds of calls sets read latency.",
      "Storing full post bodies in every feed, which multiplies memory and makes edits and deletes expensive.",
      "Fanning out to followers who haven't opened the app in months.",
      "Using LPUSH lists, so a replayed fan-out job duplicates posts.",
      "Offset pagination on a live feed, so users see the same posts twice.",
      "Treating the feed cache as the source of truth, with no way to rebuild a lost shard.",
      "Blocking the feed on the ranker with no deadline or fallback.",
    ],
    inPractice: [
      "Twitter's home timeline famously fanned tweets out into per-user Redis lists and kept very high-follower accounts on a separate read-time path.",
      "Facebook's feed is assembled mostly at read time from a heavily cached graph and per-user indexes, then ranked by a multi-stage model.",
      "Instagram and LinkedIn describe hybrid feeds with candidate generation, multi-stage ranking and per-session pagination.",
    ],
    takeaways: [
      "Push makes reads cheap; pull makes writes cheap; hybrid gets both by pulling only for celebrities.",
      "Skip inactive followers and rebuild their feed on return.",
      "Cache ids, not posts; enforce deletes and privacy at hydration.",
      "Fan-out must be idempotent (ZADD) and resumable.",
      "Cursor pagination, ranker deadlines and hot-key protection keep the feed usable under load.",
    ],
  },

  "hld/chat-system": {
    intro: [
      "A chat system looks simple: Alice types, Bob sees it. Interviewers dig into what happens in between, because almost every hop can fail. Phones drop off networks, acks get lost, gateways crash with hundreds of thousands of sockets on them, and devices come back days later expecting every message in the right order.",
      "The design that holds up splits delivery into a **durable path** and a **best-effort path**. The durable path is short: the chat service gives the message the next **sequence number** for its conversation, stores it, and only then acks the sender (✓). The best-effort path does everything else: look up where each recipient device is connected in a **session registry**, push it through that device's **gateway**, send a push notification if the device isn't connected, and send receipts back.",
      "Because every message has a per-conversation sequence number, any device can tell exactly what it's missing and **sync** it from the store. That one mechanism heals lost pushes, crashed gateways, deploys and phones that were offline for a week.",
    ],
    analogy:
      "Think of a post office with numbered registered letters. When you hand in a letter, the clerk stamps it with the next number for that mailbox and files a copy before giving you a receipt (✓). Couriers then try to deliver it to wherever the recipient is staying today (the registry). If a courier's van breaks down, nothing is lost: the recipient sees letter 41 followed by 43, asks the post office for 42, and gets the filed copy.",
    how: [
      "**Connect**: each device opens a WebSocket to a gateway, which writes `deviceId → gatewayId` into the session registry with a short TTL refreshed by heartbeats.",
      "**Send**: the phone creates a `clientMsgId`, keeps the message in a local outbox and sends it to its gateway, which forwards it to the chat service.",
      "**Store, then ack**: the chat service checks the clientMsgId (dedupe), does `seq = INCR conv:{id}:seq`, writes the message under `(convId, seq)`, and acks the sender with the seq. Only now does the sender see ✓.",
      "**Fan out**: for each member device, look up its gateway in the registry and send the message there, batched per gateway. Devices with no entry get a push notification.",
      "**Receive**: the device dedupes by `(convId, seq)`, notices any gap (it has 40, got 42) and fetches the missing ones, then acks so the sender sees ✓✓.",
      "**Reconnect**: a device that comes back sends its lastSeq per conversation (or one user-level cursor) and gets everything newer from the store.",
    ],
    example: {
      title: "a lost ack and a crashed gateway",
      lines: [
        "Alice sends \"lunch at 1?\" with clientMsgId `a-phone#17`. The chat service gives it seq 42 in the Alice–Bob conversation, stores it, and sends the ack, but the ack is lost in a mobile network blip.",
        "Alice's phone waits 4 seconds, then resends `a-phone#17`. The service finds that clientMsgId already maps to seq 42 and simply acks again. Alice sees ✓ and there is still one copy.",
        "The registry says Bob's phone is on gateway G2, so seq 42 is sent there. G2 crashes a moment before delivering it.",
        "Bob's phone notices its socket is gone, waits a random 0–5 s (jitter), connects to G3 and sends `sync {alice-bob: 41}`. The store returns seq 42.",
        "Bob's phone shows the message and acks it; Alice's phone and laptop flip to ✓✓.",
        "Nothing in the failure needed special handling: retry + dedupe covered the lost ack, and sync from lastSeq covered the crash.",
      ],
    },
    terms: [
      ["WebSocket gateway", "A server that only holds persistent client connections (TLS, heartbeats, framing) and forwards messages to the chat service."],
      ["Session registry", "A fast map from deviceId to the gateway holding its connection, with a TTL so entries for dead connections expire."],
      ["Sequence number (seq)", "A per-conversation counter assigned by the server; defines the order everyone sees and lets devices detect gaps."],
      ["clientMsgId", "A unique id the sending device puts on each message so the server can recognise retries."],
      ["At-least-once delivery", "Retry until acknowledged; duplicates are possible, so the receiver must dedupe."],
      ["Outbox", "A durable local queue of messages the device has sent but not yet seen acked."],
      ["Sync / lastSeq", "On connect or gap, the device asks for every message after the last seq it has."],
      ["Fan-out", "Delivering one stored message to every member device of a conversation."],
      ["Reconnect storm", "Many clients reconnecting at the same instant after an outage, overloading the remaining servers."],
      ["Presence", "Online / last-seen status, kept as soft state with a TTL."],
    ],
    mistakes: [
      "Acking the sender before the message is durably stored, so ✓ doesn't actually mean safe.",
      "Ordering messages by device timestamps; clock skew puts replies above questions.",
      "Retrying without a clientMsgId, so every lost ack becomes a duplicate message.",
      "Treating the live push as the delivery mechanism, with no sync from lastSeq, so crashes and deploys silently lose messages.",
      "Long registry TTLs, so a device that went into a tunnel gets neither the live message nor a push notification.",
      "Letting every client reconnect immediately after a gateway dies, overloading the rest of the fleet.",
      "Broadcasting every presence change to every contact.",
      "Pushing media through the WebSocket instead of uploading it to object storage and sending a reference.",
    ],
    inPractice: [
      "WhatsApp ran Erlang gateways holding millions of connections per server and stores messages only until every recipient device has them.",
      "Slack keeps a WebSocket per client and has each client fetch channel history from the server after reconnecting, which is the same lastSeq idea.",
      "Discord stores messages in ScyllaDB partitioned by channel and time bucket, with message ids (Snowflakes) providing order within a channel.",
    ],
    takeaways: [
      "The message is safe when it's stored with a sequence number; everything after that is an optimisation.",
      "Per-conversation seq gives one order for everyone and makes gaps visible.",
      "Retries + clientMsgId dedupe = each message stored once.",
      "Sync after lastSeq heals every lost push; push notifications only wake devices up.",
      "Gateways die: short registry TTLs, jittered reconnects and cheap syncs keep that a non-event.",
    ],
  },

  "hld/ride-hailing": {
    intro: [
      "A ride-hailing system has two very different workloads. The first is a firehose: millions of drivers each send their GPS position every few seconds, over a million writes per second worldwide. The second is small but delicate: a few thousand ride requests per second, each of which must end with exactly one driver and one rider agreeing on a trip.",
      "The design keeps those apart. Driver positions go into an **in-memory geo index** (map cells → drivers), sharded by city. It's allowed to be a few seconds stale and to lose data, because the next round of pings rebuilds it. Driver **status** (available, offered, en route, on trip) lives in a small, strongly consistent store, and every change to it is an atomic **compare-and-set**. That's what guarantees no driver is ever given to two riders.",
      "Dispatch ties them together: search the rider's cell and the rings around it, rank candidates by road ETA, reserve the best one with compare-and-set and an expiring offer, and move on to the next if the driver declines or doesn't answer.",
    ],
    analogy:
      "Picture a taxi dispatcher with a big wall map. Drivers radio in their location every few seconds and an assistant moves their pins (the index). The pins can be a little out of date and nobody minds. But before the dispatcher gives a job to a driver, they flip that driver's card on a separate board from \"free\" to \"offered\", and only one dispatcher can flip a card. If the driver doesn't answer in 15 seconds, the card flips back.",
    how: [
      "**Ping**: the driver app sends `{lat, lng, ts}` every ~4 s to a location service, which drops out-of-order pings and computes the map cell (H3 hexagon or geohash).",
      "**Index**: the location service moves the driver between cell sets in the in-memory index and stores the latest position with a timestamp. Entries expire if pings stop.",
      "**Search**: for a ride request, read the rider's cell and its neighbouring ring(s), keep available drivers, and rank the top few by road ETA from a routing engine.",
      "**Reserve**: `UPDATE drivers SET status='offered', ride_id=? WHERE id=? AND status='available'`, with an expiry. Zero rows updated means someone else won; try the next candidate.",
      "**Offer**: push the offer to the driver's app. Accept → driver `en_route`, ride `accepted`. Decline or timeout → driver back to `available`, ride to the next candidate.",
      "**Track**: during the trip, the driver's pings are also published on a per-ride channel that the rider's app subscribes to.",
    ],
    example: {
      title: "two riders want the same driver",
      lines: [
        "Riders A and B request rides 40 m apart at 18:02:07. Two dispatch instances each search cell `892830828` plus its ring and both rank driver D (2 min away) first.",
        "Dispatcher 1 runs `… SET status='offered' WHERE id='D' AND status='available'` → 1 row updated. It pushes the offer to D.",
        "Dispatcher 2 runs the same statement 3 ms later → 0 rows updated (D is now `offered`). It moves to its second candidate, driver E (3 min away), and wins that one.",
        "D accepts A's ride; E accepts B's. Neither rider saw anything unusual.",
        "If D had never answered, the offer's 15 s expiry would have reset D to `available` and A's ride would have gone to the next candidate.",
        "Without the conditional update both dispatchers would have written `offered`, D would have received two offers, and one rider would have waited for a car that wasn't coming.",
      ],
    },
    terms: [
      ["Geo index", "In-memory map from map cells to the drivers currently inside them, plus each driver's latest position."],
      ["H3", "Uber's hexagonal grid system; every cell has six equidistant neighbours, which makes ring searches clean."],
      ["Geohash", "A rectangular grid encoded as a string; nearby points usually share a prefix."],
      ["k-ring", "The cells within k steps of a cell; ring search expands k until enough candidates are found."],
      ["Compare-and-set (CAS)", "An update that only applies if the current value is what you expect, so concurrent writers can't both win."],
      ["Offer expiry", "A timeout on a driver reservation so silent drivers or crashed dispatchers don't hold supply forever."],
      ["Ghost driver", "A driver who looks available in the index but whose app has died."],
      ["Batch matching", "Collecting requests for a short window and assigning drivers to minimise total pickup time."],
      ["Surge multiplier", "Price factor per cell computed from demand vs supply, used mostly to move drivers toward demand."],
      ["ETA ranking", "Ordering candidates by estimated road travel time rather than straight-line distance."],
    ],
    mistakes: [
      "Writing every GPS ping to the primary database.",
      "Searching only the rider's own cell, missing a driver just across the border.",
      "Ranking by straight-line distance instead of road ETA.",
      "Relying on the index to decide whether a driver is free, so two dispatchers can assign the same driver.",
      "Reservations with no expiry: a dispatcher crash or a silent driver removes that driver from the pool for good.",
      "No TTL on index entries, so riders are offered drivers whose app died minutes ago.",
      "Treating the location index as precious data that needs backups and replication across regions.",
      "Recomputing surge every few seconds with no smoothing, so prices jump around.",
    ],
    inPractice: [
      "Uber created H3 for exactly this: bucketing supply, demand and surge into hexagonal cells.",
      "Uber and Lyft have both described moving from greedy dispatch to batched matching in dense markets to cut average pickup times.",
      "Airports usually run a separate first-in, first-out driver queue inside a geofence instead of nearest-driver matching.",
    ],
    takeaways: [
      "Locations: in memory, sharded by city, lossy and rebuildable from the next pings.",
      "Search the rider's cell plus rings, then rank by road ETA.",
      "Only a compare-and-set on the driver record can stop double assignment.",
      "Every reservation expires; every index entry expires.",
      "Batch matching and surge improve the whole market, not just one ride.",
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
      "A notification system lets every internal service say \"tell this user X\" without knowing anything about Apple's push service, email bounces or SMS carriers. It accepts requests, decides which channels the user wants, renders the message and hands it to external providers, then tracks what happened.",
      "Throughput isn't the hard part. The hard parts are **mixing traffic** (a one-time login code must not wait behind a 2-million-message promotion), **external providers** that throttle, time out and go down, **duplicates** from retries at every hop, and **respecting the user**: opt-outs, quiet hours, and not buzzing their phone 300 times when a post goes viral.",
      "The design is a pipeline of queues: an API that accepts and dedupes, a router that applies preferences, separate lanes per priority, and channel workers that rate-limit, retry with backoff and fail over between providers.",
    ],
    analogy:
      "Think of a post office sorting room. Registered urgent letters go through their own counter and their own van, so they never sit behind a truckload of catalogues. Each delivery company only accepts so many parcels an hour, so the sorters pace themselves rather than piling parcels at the door. If one courier is shut, urgent letters go with the backup courier. And the sorting room keeps a do-not-deliver list and holds non-urgent mail for people who asked not to be disturbed at night.",
    how: [
      "**Accept**: the API checks the idempotency key, saves the request and publishes it; it never calls providers.",
      "**Route**: per user, apply opt-outs, consent, quiet hours, frequency caps and collapse windows; render the template per channel.",
      "**Enqueue by lane**: transactional, social and bulk each get their own queue and worker pool per channel.",
      "**Send**: claim the delivery row (conditional update), take a token from the provider's rate limiter, send with an idempotency key.",
      "**Handle errors**: transient → retry with exponential backoff + jitter; permanent → don't retry, clean the data; repeated failures → circuit breaker opens and traffic fails over.",
      "**Track**: receipts, bounces and invalid tokens update status, suppression lists and analytics.",
    ],
    example: {
      title: "an OTP during a campaign and an SMS outage",
      lines: [
        "10:00: marketing starts a 2M-message SMS promo. The expansion job puts chunks on `sms.bulk`, paced to 70% of the SMS budget; 30% is reserved for transactional.",
        "10:03: Priya logs in. The auth service calls the API with key `otp-77812`; the router skips quiet hours (OTP is urgent) and puts it on `sms.transactional`, which is empty. A worker sends it within 200 ms.",
        "10:03:01: the auth service's HTTP call timed out and it retries with the same key; the API returns the same notification id. Priya gets one code.",
        "10:20: SMS provider A starts returning 503s. After 5 consecutive failures its breaker opens; transactional SMS goes to provider B. Bulk SMS is paused rather than failed over, to keep B's capacity for OTPs.",
        "10:35: the breaker goes half-open, 3 probe messages succeed on A, and traffic returns to A. The promo resumes from where it stopped.",
      ],
    },
    terms: [
      ["Transactional notification", "A message triggered by the user's own action (OTP, receipt, password reset); urgent and expected."],
      ["Priority lane", "A separate queue and worker pool for one class of traffic, so others can't block it."],
      ["Token bucket", "A rate limiter that hands out N tokens per second; senders wait for a token before each call."],
      ["Exponential backoff with jitter", "Waiting 1, 2, 4, 8… seconds (randomised) between retries so retries don't arrive in waves."],
      ["Circuit breaker", "A switch that stops calling a failing dependency after repeated errors and probes it later."],
      ["Idempotency key", "A request id that lets the receiver recognise and ignore a repeat of the same request."],
      ["Dead-letter queue", "Where messages go after the maximum number of attempts, for inspection and alerting."],
      ["Quiet hours", "A per-user window (in their timezone) when non-urgent notifications are held."],
      ["Collapse window", "Merging similar events for one user over a short time into one notification."],
      ["Suppression list", "Addresses and numbers that must not be contacted (hard bounces, complaints, unsubscribes)."],
    ],
    mistakes: [
      "One shared queue for OTPs and campaigns.",
      "Calling providers synchronously from the API request.",
      "Retrying immediately and without a cap when a provider throttles.",
      "Retrying permanent errors such as invalid tokens or hard bounces.",
      "No idempotency key, so caller retries send the same code twice.",
      "Checking opt-outs when the campaign is created instead of when each message is sent.",
      "Sending one push per like during a viral burst.",
      "No way to stop a campaign that's already been enqueued.",
      "Monitoring queue length instead of the age of the oldest urgent message.",
    ],
    inPractice: [
      "Uber, LinkedIn and Airbnb have all described notification platforms with per-priority queues, preference services and per-channel workers.",
      "Twilio, SES and SendGrid expose per-account rate limits and status callbacks that feed delivery tracking.",
      "APNs and FCM return explicit unregistered-token errors so senders can prune dead devices.",
    ],
    takeaways: [
      "Separate lanes, worker pools and reserved provider capacity keep OTPs fast during campaigns.",
      "Rate-limit on your side; retry transient errors with backoff and jitter; never retry permanent ones.",
      "Circuit breakers turn a provider outage into a quick failover instead of a pile of timeouts.",
      "Idempotency keys and conditional claims stop duplicates from retries and redelivery.",
      "Preferences, quiet hours, collapsing and a kill switch are what make notifications welcome rather than spam.",
    ],
  },

  "hld/payment-system": {
    intro: [
      "A payment system moves very little data and very much responsibility. The traffic is modest (tens to thousands of payments per second), but every request crosses networks you don't control, and any of those calls can time out after the money has already moved. The interview question is really: **how do you make sure a customer is charged exactly once, and that every cent is accounted for, when any step can fail or repeat?**",
      "The answer has four parts. **Idempotency keys** at every hop, so retries return the original result instead of repeating the action. A **payment state machine** with guarded transitions, so the synchronous response, webhooks and recovery jobs can all report the same outcome without applying it twice. A **double-entry ledger** where every movement is a balanced set of entries written in one transaction. And **reconciliation** against the payment provider's records, because something will always slip through.",
      "The most important rule is about the unknown: when a call to the provider times out, you don't know whether the customer was charged. You mark the payment unknown and find out, using the same key. You never retry with a new key and you never call it failed.",
    ],
    analogy:
      "Think of sending a registered parcel with a tracking number you wrote yourself. If the courier's receipt never reaches you, you don't send a second parcel with a new number; you call the courier and ask about your tracking number. And your accounts book records every parcel twice, once as money out of one column and once into another, so the columns always add up.",
    how: [
      "**Client**: generates one Idempotency-Key per purchase and sends it with every retry of that purchase.",
      "**Payment service**: inserts the key (or replays the stored response), saves the payment as `processing` with a PSP key derived from it, *then* calls the PSP.",
      "**PSP call**: success → capture; definite decline → failed; timeout → `unknown` and resolve with the same key (retry, status query, webhook or recovery job).",
      "**Capture**: one transaction does `UPDATE payments SET status='captured' WHERE status IN ('processing','unknown')`, inserts balanced ledger entries and an outbox event. 0 rows updated means someone else already applied it.",
      "**Webhooks**: verify, dedupe by event id, apply through the same guarded transitions; reject events that arrive too early so the PSP retries them.",
      "**Reconcile**: every day, match PSP settlement reports and bank statements against the ledger and work every mismatch.",
    ],
    example: {
      title: "a timeout that didn't double-charge",
      lines: [
        "Order 7731, $120.00. The app sends `POST /payments` with `Idempotency-Key: ik_7731`. The service stores the key, creates payment 991 as `processing` with PSP key `ik_7731:a1`, and calls the PSP.",
        "The PSP charges the card, but its response is lost. After 8 s the service marks payment 991 `unknown`; the app shows \"processing\".",
        "The user taps Pay again. The request carries the same `ik_7731`, so the service returns 409 \"in progress\" and creates nothing.",
        "The status query sends `ik_7731:a1` to the PSP, which answers \"charge ch_55 succeeded\". The capture transaction moves 991 to `captured` and posts: debit psp_receivable $120.00, credit merchant_payable $116.52, credit revenue:fees $3.48.",
        "The PSP's webhook for ch_55 arrives a minute later; the guarded update matches 0 rows, so nothing is posted twice.",
        "That night, reconciliation finds ch_55 in the settlement file and exactly one capture for it in the ledger.",
      ],
    },
    terms: [
      ["Idempotency key", "A unique id for an operation; repeating the request with the same key returns the original result."],
      ["PSP", "Payment service provider (Stripe, Adyen, Braintree) that connects you to card networks and banks."],
      ["Authorise / capture / settle", "Hold funds on the card; collect them; money actually arrives days later."],
      ["Unknown outcome", "A call that timed out after possibly succeeding; must be resolved, not guessed."],
      ["Guarded transition", "A state change that only applies from an expected previous state (compare-and-set)."],
      ["Double-entry ledger", "Every money movement recorded as balanced debits and credits across accounts."],
      ["Trial balance", "Sum of all debits minus credits; must always be zero."],
      ["Webhook", "An HTTP callback from the PSP reporting an event; delivered at least once and possibly out of order."],
      ["Outbox", "A table written in the same transaction as the state change, later published to a message bus."],
      ["Reconciliation", "Matching your records against the PSP's and bank's records to find discrepancies."],
    ],
    mistakes: [
      "No client idempotency key, so double-clicks and retries create new charges.",
      "Retrying a timed-out PSP call with a new key.",
      "Marking a timed-out payment as failed, so the customer pays again.",
      "Calling the PSP before saving the payment and its key, so a crash leaves no trace of what was attempted.",
      "Applying webhooks blindly: duplicates post twice and late events overwrite newer states.",
      "Updating a balance column instead of keeping balanced, immutable ledger entries.",
      "Writing ledger entries in separate transactions.",
      "Storing money as floating-point numbers.",
      "Skipping reconciliation because \"the code is correct\".",
    ],
    inPractice: [
      "Stripe's API popularised the Idempotency-Key header and keeps keys for 24 hours.",
      "Uber, Airbnb and Square have all written about moving to double-entry ledgers to make balances auditable.",
      "Card networks settle in daily batches, which is why reconciliation against settlement files is a daily job.",
    ],
    takeaways: [
      "Exactly-once = at-least-once + idempotency everywhere + reconciliation.",
      "A timeout is unknown: resolve it with the same key.",
      "Save intent and key before calling out; guarded transitions let every reporter race safely.",
      "Every money movement is a balanced set of entries written atomically.",
      "Reconcile daily and treat a non-zero trial balance as an incident.",
    ],
  },

  "hld/typeahead": {
    intro: [
      "Typeahead (search autocomplete) shows a short list of likely queries as the user types. It feels trivial, but it runs on every keystroke of billions of searches, so it has one of the tightest latency budgets on the web: the suggestions must arrive before the user types the next letter, roughly 100 ms end to end.",
      "The core idea is to do the expensive work **ahead of time**. A daily job turns query logs into a trie where every node already stores its best K completions, so a lookup is just walking the prefix and reading a list. Clients cut traffic with debouncing and caching, a streaming path adds breaking trends within minutes, and filters keep embarrassing or manipulated suggestions out.",
    ],
    analogy:
      "Think of a library card catalogue where, on the front of every drawer, a librarian has already pinned a note with the five most-borrowed titles inside. When you open the drawer for \"NE\", you read the note instead of flipping through every card. Every night the librarian updates the notes from the borrowing records, and when something suddenly becomes popular during the day, they stick a temporary \"trending\" sticker on the relevant drawers, which fades if nobody keeps asking.",
    how: [
      "**Build (daily)**: normalise logged queries, count distinct users, weight recent days more, drop blocked and private queries, compute the top K for every prefix, ship as a versioned snapshot through a canary.",
      "**Type**: the browser waits ~150 ms after a keystroke before asking, cancels stale requests, and caches 1–2 character prefixes (as does the CDN).",
      "**Look up**: the suggest service walks the prefix in its in-memory trie and reads the stored top-K list.",
      "**Merge**: add trending queries for that prefix from the streaming store; scores decay over minutes.",
      "**Filter and rank**: apply the serving-time blocklist, re-rank with cheap personal and regional signals, return 5.",
    ],
    example: {
      title: "typing \"solar eclipse\" on the day of the eclipse",
      lines: [
        "Last night's build has \"solar panels\" and \"soccer scores\" under \"so\", but nothing about an eclipse.",
        "At 13:02 searches for \"solar eclipse\" jump from ~0 to 40K distinct users a minute. Flink flags the spike; by 13:03 the trending store lists it under \"s\", \"so\", \"sol\"…",
        "Maya types \"s\" (served from the CDN, cached 5 minutes ago, no eclipse yet), then \"so\" ⟶ pause. The debounced request for \"so\" reaches a suggest server, which merges trie results with trending: \"solar eclipse\" is first.",
        "She clicks it after typing 2 of 13 characters: 85% of keystrokes saved.",
        "The next day traffic falls back to normal; the trend score halves every 10 minutes and the suggestion drops out of \"s\" by the afternoon.",
      ],
    },
    terms: [
      ["Trie", "A tree with one node per prefix; the path from the root spells the prefix."],
      ["Top-K per node", "The K best completions precomputed and stored at each trie node."],
      ["Radix tree", "A trie where chains of single-child nodes are merged to save memory."],
      ["Debounce", "Waiting for a short pause in typing before sending a request."],
      ["Trending path", "A streaming pipeline that boosts queries spiking right now."],
      ["Decay", "Reducing a score over time so old popularity fades."],
      ["Distinct-user count", "Counting how many different users searched a query, not how many times it was searched."],
      ["Blocklist", "Phrases that must never be suggested, applied at build and serving time."],
      ["Canary", "Rolling a new version to a small slice of servers first and checking its health."],
      ["Keystrokes saved", "Share of the query the user didn't have to type because they picked a suggestion."],
    ],
    mistakes: [
      "Searching the subtree on every request instead of precomputing top-K.",
      "Sending a request on every keystroke with no debounce or cancellation.",
      "Sharding by first letter and ignoring that some letters carry far more traffic.",
      "Relying on the daily build only, so breaking news never shows up.",
      "Trend scores that never decay.",
      "Counting raw searches, which lets bots push phrases into suggestions.",
      "Filtering only in the offline build, so removing a phrase takes a day.",
      "Shipping a new index to every server at once with no canary or rollback.",
    ],
    inPractice: [
      "Google, Bing and Amazon all combine precomputed completions with a real-time trending signal and strict suggestion policies.",
      "LinkedIn's typeahead (Cleo) and Twitter's search suggestions describe in-memory indexes with offline builds and fast refresh paths.",
      "Most search boxes debounce in the client and serve the shortest prefixes from a CDN or edge cache.",
    ],
    takeaways: [
      "Precompute top-K per prefix; lookup is O(prefix length).",
      "Cut requests in the client before scaling servers.",
      "Daily build for the bulk, streaming path with decay for trends.",
      "Count distinct users and filter at serving time to keep suggestions safe.",
      "Version every index build and ship it through a canary with instant rollback.",
    ],
  },

  "hld/web-crawler": {
    intro: [
      "A web crawler starts from a few seed URLs, downloads each page, extracts its links and repeats, building a copy of the web for a search index, an archive or a dataset. The loop is simple; doing it for billions of pages is not.",
      "The difficulties are mostly about **restraint and waste**. You must never overload anyone's website, and you must obey robots.txt. You must not fetch the same page twice under different spellings, store the same content from a hundred mirrors, or wander forever in an infinite calendar. And you must keep the copies fresh with a fixed budget.",
      "The design centres on the **URL frontier**: priority queues decide what to crawl next, per-host queues decide when each site may be contacted again. Around it sit DNS and robots caches, URL normalisation with a seen-set, content dedupe, trap defences and a recrawl scheduler, partitioned across machines by host.",
    ],
    analogy:
      "Think of a team of researchers visiting libraries. A head librarian keeps a list of books to look at, sorted by importance. But each library has its own visiting rules: some let one researcher in every few minutes, some post a sign saying which rooms are closed. So the head librarian keeps a separate waiting line per library and a clock of when each one may next be visited. Researchers note which books they've already read (even when the title is spelled differently), skip photocopies of books they already have, and stop following the \"see also\" cards when a library's catalogue turns out to be an endless loop.",
    how: [
      "**Frontier**: front queues by priority feed back queues, one per host; a heap of next-allowed times picks the host whose turn it is.",
      "**Fetch**: cached async DNS, cached robots.txt (skip disallowed paths), timeouts and size limits, conditional GETs on recrawl.",
      "**Store and dedupe**: save raw HTML and metadata; drop exact duplicates by checksum and near-duplicates by SimHash.",
      "**Parse**: extract links, normalise them (lowercase host, drop fragments, strip tracking and session params, sort the query).",
      "**Filter**: depth, URL length, per-host budget and pattern rules against traps; check the seen-set (exact or Bloom).",
      "**Enqueue and recrawl**: new URLs go to the frontier with a priority; known pages come back when their change rate says they're due.",
    ],
    example: {
      title: "one fetch and its links",
      lines: [
        "The heap says `docs.example` may be contacted again at 10:00:02.140; a fetcher takes the head of its back queue: `https://docs.example/guide/setup`.",
        "DNS comes from the cache (0 ms); robots.txt (cached 3 h ago) allows `/guide/`. The page arrives in 180 ms, so the next allowed time for this host becomes 10:00:03.940 (10 × 180 ms).",
        "Its checksum is new, but SimHash finds a stored page from `docs-mirror.net` 2 bits away: marked as a near-duplicate of that page, and the mirror's priority drops.",
        "The parser finds 42 links. After normalisation, `…/install?utm_source=nav#linux` becomes `https://docs.example/install`, which the seen-set already has; 31 links are already known, 4 exceed the calendar depth limit, 7 are new and go to the front queues.",
        "The page itself is scheduled for a revisit in 6 days: it hasn't changed in its last 4 visits.",
      ],
    },
    terms: [
      ["URL frontier", "The data structure holding URLs to crawl, deciding order (priority) and timing (politeness)."],
      ["Back queue", "A per-host queue so each host is contacted by one fetcher at a time, with a delay."],
      ["robots.txt", "A file where sites list paths crawlers must not fetch and how fast they may crawl."],
      ["Crawl-delay", "The minimum time between requests a site asks crawlers to keep."],
      ["URL normalisation", "Rewriting URLs to one canonical spelling so duplicates can be recognised."],
      ["Seen-set", "The set of URLs already discovered, checked before adding a link to the frontier."],
      ["Bloom filter", "A compact probabilistic set: no false negatives, a tunable rate of false positives."],
      ["SimHash", "A fingerprint where similar documents get fingerprints that differ in few bits."],
      ["Crawler trap", "A site structure that generates unlimited URLs, such as an endless calendar."],
      ["Crawl budget", "The maximum number of pages (or share of fetches) a host may consume."],
    ],
    mistakes: [
      "A single global FIFO queue, so whichever host has the most links gets hammered.",
      "Ignoring robots.txt or Crawl-delay.",
      "Synchronous DNS lookups on every fetch.",
      "Treating `?utm_source=` or session-id variants as new pages.",
      "Keeping an exact seen-set in memory on one machine without sizing it.",
      "Storing mirrors and syndicated copies as separate documents.",
      "No depth limit or per-host budget, so one calendar eats the crawl.",
      "Revisiting every page on the same schedule regardless of how often it changes.",
    ],
    inPractice: [
      "The Mercator crawler (1999) introduced the front/back queue frontier that most crawlers still follow.",
      "Google described SimHash-based near-duplicate detection for web crawling (Manku et al., 2007).",
      "Common Crawl publishes billions of pages per crawl and documents its politeness and robots.txt handling.",
    ],
    takeaways: [
      "Priority decides what to crawl; per-host queues and delays decide when.",
      "Cache DNS and robots.txt; use async I/O.",
      "Normalise URLs and keep a sized seen-set (exact or Bloom).",
      "Drop exact and near-duplicate content; demote mirrors.",
      "Budgets and depth limits defeat traps; recrawl by change rate.",
    ],
  },

  "hld/job-scheduler": {
    intro: [
      "A job scheduler runs code at a given time: once (\"send this reminder at 09:00 tomorrow\") or repeatedly (\"build the sales report every night at 02:00\"). On one machine, cron does it. Across millions of jobs, many tenants and machines that crash, it becomes a distributed systems problem.",
      "The hard parts are **timing** (finding due jobs among millions without scanning, and coping with everyone choosing midnight), **ownership** (exactly one dispatcher per job even when a node pauses), and **delivery** (a crashed worker's job must be retried, but a slow one must not be run twice).",
      "The standard answer: executions stored in time buckets, dispatchers that own shards through leases with fencing tokens and fire a preloaded timing wheel, workers that claim with leases and heartbeats, and handlers that are idempotent because delivery is at-least-once.",
    ],
    analogy:
      "Picture a hotel's wake-up call desk. Requests are filed in folders by the hour, not in one giant pile, so the clerk only opens the folder for the next hour. Each clerk is responsible for some floors, and takes a numbered badge when starting a shift; if a clerk who dozed off wakes up with an old badge, the switchboard ignores them. When a clerk calls a room, they mark the card \"in progress, until 9:05\"; if they haven't confirmed by then, someone else calls. Guests are told the desk may occasionally call twice, so they just ignore a second call for the same wake-up.",
    how: [
      "**Store**: definitions plus one execution row per scheduled run, keyed `jobId@time`, partitioned by due minute.",
      "**Load**: each dispatcher owns shards by lease; it preloads the next minutes' executions into an in-memory timing wheel.",
      "**Fire**: at due time, a token-checked conditional update marks the execution QUEUED and publishes it.",
      "**Claim**: a worker sets RUNNING with a lease, heartbeats while working, and calls the handler with the execution id as idempotency key.",
      "**Recover**: a sweeper re-queues expired leases; failures retry with backoff and jitter, then go to a DLQ.",
      "**Repeat**: recurring jobs create their next execution from the cron expression, with misfire and overlap policies.",
    ],
    example: {
      title: "a nightly report at 02:00",
      lines: [
        "At 01:57 the dispatcher owning shard 17 (lease token 41) preloads `report-9@02:00` into its timing wheel.",
        "At 02:00:00 it runs `UPDATE … SET status='QUEUED' WHERE id='report-9@02:00' AND status='PENDING' AND token<=41` and publishes the id to the batch queue.",
        "Worker w-12 claims it at 02:00:01 (lease until 02:00:31) and heartbeats every 10 s for the 25-minute run.",
        "At 02:09 w-12's VM is lost. Heartbeats stop; at 02:09:40 the sweeper sees the expired lease and re-queues it (attempt 2).",
        "w-30 claims it, resumes from the checkpoint \"region EU done\", and finishes at 02:21. The email step uses key `report-9@02:00`, so the email that w-12 had already sent isn't sent again.",
      ],
    },
    terms: [
      ["Execution", "One scheduled run of a job, identified by job id + scheduled time."],
      ["Time bucket", "A partition holding executions due in one time slice (e.g. a minute)."],
      ["Timing wheel", "An in-memory ring of time slots that fires the jobs in the current slot."],
      ["Lease", "Ownership that expires unless renewed; used for shards and for running jobs."],
      ["Fencing token", "A number that increases with each lease grant; stale owners' writes are rejected."],
      ["Heartbeat", "A periodic renewal that keeps a running job's lease alive."],
      ["At-least-once", "Every job runs, but some may run more than once after failures."],
      ["Idempotency key", "An id that lets the receiver ignore a repeated request."],
      ["Misfire", "A scheduled run that was missed while the scheduler was down."],
      ["Schedule lag", "How late a job started compared with its due time."],
    ],
    mistakes: [
      "Polling `WHERE next_run_at <= now()` over the whole table every second.",
      "Leader election without fencing, so a paused node fires jobs after failover.",
      "Marking a job RUNNING with no lease, so a crashed worker loses it forever.",
      "A lease shorter than the job without heartbeats, so long jobs run twice.",
      "Assuming exactly-once execution and writing non-idempotent handlers.",
      "Retrying immediately and without limit when a downstream is down.",
      "Running every missed cron execution after an outage.",
      "One FIFO queue for all tenants and priorities.",
    ],
    inPractice: [
      "Quartz (Java) stores triggers in a database and uses row locks for clustered scheduling, with misfire instructions per trigger.",
      "Kafka and Netty use hierarchical timing wheels for millions of timers.",
      "Temporal and AWS Step Functions run durable multi-step workflows on top of a scheduler-like core.",
    ],
    takeaways: [
      "Bucket executions by due time and preload them; cost should follow due jobs, not stored jobs.",
      "Leases with fencing tokens for dispatchers; leases with heartbeats for workers.",
      "Delivery is at-least-once: make every handler idempotent with the execution id.",
      "Backoff with jitter, a retry cap and a DLQ; choose misfire and overlap policies.",
      "Spread the top-of-hour herd and keep tenants fair; watch schedule lag.",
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
      "Ticket booking is the classic high-contention problem: a small, fixed inventory (60,000 seats) and a huge crowd (10 million people) arriving in the same minute, many aiming for the same few seats. The data is tiny; the difficulty is that thousands of requests try to change the same rows at the same moment, and a mistake means two people turn up for one seat.",
      "The answer is to put the guarantee in exactly one place: the **seat row** in the database. Taking a seat is a single **conditional update** (`… SET status='held' WHERE status='free'`), so only one request can win. Holds **expire**, so abandoned carts give seats back. Confirming after payment is a second conditional update that only succeeds if the hold is **still yours**.",
      "In front of that sits a **virtual waiting room** that admits people at the rate the database can handle. Instead of scaling the database to the crowd, you shape the crowd to the database.",
    ],
    analogy:
      "Think of a cloakroom with numbered hooks. To claim a hook you have to hang your coat on it yourself; if a coat is already there, you can't hang yours. Reading the board that lists free hooks doesn't reserve anything. Claims are temporary: a tag on the coat says \"until 10:10\", and an attendant clears expired coats so hooks don't stay blocked by people who wandered off.",
    how: [
      "**Queue**: fans arriving at the on-sale get a position in the waiting room; it admits a fixed number per second with a short-lived token.",
      "**Browse**: the seat map comes from a cache or availability bitmap and may be a second old. It's a hint, not a promise.",
      "**Hold**: `UPDATE seats SET status='held', hold_id=?, expires=now()+10m WHERE id IN (…) AND status='free'` in one transaction. If fewer rows changed than seats asked for, roll back and say \"just taken\".",
      "**Pay**: create an order unique per holdId and authorise the card with the holdId as idempotency key.",
      "**Confirm**: `UPDATE seats SET status='sold' WHERE hold_id=? AND expires > now()`. All rows → capture the payment and issue tickets. Fewer → void the payment.",
      "**Release**: a sweeper (or Redis key TTL) turns expired holds back into free seats and updates the map.",
    ],
    example: {
      title: "the late payer",
      lines: [
        "At 10:00:00 Priya holds seat C14 (hold #812, expires 10:10:00) and starts paying. Her bank's 3-D Secure page hangs.",
        "At 10:10:00 the hold expires; at 10:10:03 the sweeper sets C14 back to free.",
        "At 10:10:05 Marco holds C14 (hold #940) and pays in 20 seconds; his confirm updates 1 row and he gets the ticket.",
        "At 10:10:40 Priya's payment finally succeeds. Her confirm runs `… WHERE hold_id = 812 AND expires > now()` and updates 0 rows.",
        "Because she was only authorised, not charged, the system voids the authorisation and shows \"your hold expired\". C14 has exactly one owner.",
        "With a plain `UPDATE seats SET status='sold' WHERE id='C14'`, both Priya and Marco would have a ticket for C14.",
      ],
    },
    terms: [
      ["Hold", "A temporary reservation of a seat for one user, with an expiry."],
      ["Conditional update", "An UPDATE whose WHERE clause includes the expected current state, so it only succeeds for one writer."],
      ["Optimistic locking", "Including a version number in the WHERE clause and retrying if someone else changed the row first."],
      ["Hold TTL / sweeper", "The expiry on a hold and the job that frees expired holds."],
      ["Virtual waiting room", "An edge-level queue that admits users to the booking system at a controlled rate."],
      ["Admission token", "A short-lived signed token proving a user was let in by the waiting room."],
      ["All-or-nothing hold", "Holding several seats in one transaction so the user gets all of them or none."],
      ["Authorise / capture", "Reserving money on a card first and only collecting it once the order is confirmed."],
      ["Inventory buckets", "Splitting one hot counter into several rows to spread write contention."],
      ["Oversell", "Selling more tickets than seats, usually from a read-then-write race."],
    ],
    mistakes: [
      "Checking availability with a SELECT and then writing in a separate statement.",
      "Deciding availability from the cached seat map.",
      "Holds without an expiry, so abandoned carts make the event look sold out.",
      "Confirming with a plain update after payment, without checking the hold is still yours and unexpired.",
      "Charging the card before the seats are confirmed, then needing refunds for every lost race.",
      "Letting the whole crowd hit the booking API at once and relying on autoscaling.",
      "Holding a group's seats one by one and leaving partial holds when the last seat is gone.",
      "Enforcing ticket limits outside the hold transaction, where two parallel requests can both pass.",
    ],
    inPractice: [
      "Ticketmaster's Smart Queue and Verified Fan put a waiting room and presale registration in front of big on-sales.",
      "Queue-it and Cloudflare Waiting Room sell the waiting room as an edge service for exactly this pattern.",
      "Airline and cinema systems use the same hold → pay → confirm flow with expiring holds on seats.",
    ],
    takeaways: [
      "One source of truth per seat, changed only by conditional updates.",
      "Holds expire; confirms check the hold is still yours.",
      "Authorise, confirm, then capture, so losing a race never costs the customer money.",
      "A waiting room shapes 10M arrivals into a rate the database can sustain.",
      "Groups hold all-or-nothing; limits are checked inside the transaction.",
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
      "A file sync service keeps the same folder on all your devices: save a document on your laptop and it appears on your phone a second later. Underneath it's two systems: a huge, cheap store of file **bytes**, and a carefully designed database of file **metadata** that every device reads to stay in sync.",
      "The bytes side is about efficiency: split files into blocks named by their hash, upload only blocks the server doesn't have, go straight to blob storage, and resume after network drops. The metadata side is about correctness: atomic commits, an ordered change journal per folder, conflict detection, and never deleting data a file still needs.",
      "Most interview answers stop at \"chunk the file and store it in S3\". The interesting part is how sync, conflicts, shared folders and garbage collection behave when millions of devices do it at once.",
    ],
    analogy:
      "Think of a library that stores books as numbered pages in a vast warehouse, where identical pages are only kept once. A book is just an index card listing its pages in order. To update a book you send only the pages that changed, then swap the index card, but only if nobody swapped it since you looked; otherwise you file yours as a second edition. Each reading room keeps a bookmark in the library's change ledger and a runner tells it when there's something new.",
    how: [
      "**Chunk**: split the file at content-defined boundaries (~4 MB) and hash each block.",
      "**Dedup**: ask which hashes the server lacks; upload only those, straight to the block store, block by block.",
      "**Commit**: send the blocklist with the parent revision; the server checks blocks exist and writes the file row + journal entry.",
      "**Notify**: devices long-polling that namespace get a nudge; they read the journal after their cursor.",
      "**Download**: fetch only missing blocks via signed CDN URLs and rebuild the file.",
      "**Clean up**: GC deletes blocks nobody references, after a grace period.",
    ],
    example: {
      title: "editing a 400 MB spreadsheet",
      lines: [
        "Maya adds a column header at the top of `sales.csv` (400 MB). Content-defined chunking finds 101 blocks; only the first one has a new hash.",
        "`POST /blocks/missing` with 101 hashes → 1 missing. The laptop PUTs 4 MB to a presigned URL in about a second.",
        "`commit(path=/sales.csv, parentRev=41, blocklist=[…])`: rev is still 41, all blocks exist → rev 42, journal entry (ns 77, seq 18,202).",
        "Her phone's long-poll returns; it calls `/changes?cursor=18201`, sees `/sales.csv rev 42`, and downloads the one new block from the CDN.",
        "Meanwhile her tablet, offline since rev 40, later commits with parentRev 40 → 409. It saves \"sales (Maya's tablet conflicted copy).csv\" and downloads rev 42.",
      ],
    },
    terms: [
      ["Block", "A piece of a file (~4 MB) identified by the hash of its content."],
      ["Blocklist", "The ordered list of block hashes that makes up one version of a file."],
      ["Content-defined chunking", "Choosing block boundaries from the data, so edits don't shift every block."],
      ["Delta sync", "Uploading only the blocks that changed."],
      ["Presigned URL", "A short-lived URL that lets a client upload or download one object directly."],
      ["Namespace", "A unit of metadata (a user's root or one shared folder) with its own journal."],
      ["Journal / cursor", "The ordered list of changes in a namespace, and a device's position in it."],
      ["Long-poll", "A request held open until there's news, then answered."],
      ["Conflicted copy", "A second file holding one side of a conflicting edit."],
      ["Grace period", "How long an unreferenced block is kept before GC may delete it."],
    ],
    mistakes: [
      "Streaming file bytes through the API servers.",
      "Fixed-size chunking for files that are edited in the middle.",
      "One big PUT per file, so a dropped connection restarts the upload.",
      "Polling for changes on a timer from every device.",
      "Last-writer-wins commits that silently drop another device's edit.",
      "Copying every shared-folder change into each member's journal.",
      "Garbage collecting unreferenced blocks immediately.",
      "Cross-user dedup without thinking about hash probing.",
    ],
    inPractice: [
      "Dropbox described its block-based sync, namespaces and journals, and later its custom storage system (Magic Pocket) with erasure coding.",
      "rsync and restic popularised rolling-hash chunking; restic and Borg use content-defined chunking for deduplicating backups.",
      "Google Drive and OneDrive also keep conflicting edits as separate copies rather than overwriting.",
    ],
    takeaways: [
      "Files are blocklists; blocks are content-addressed and stored once.",
      "Content-defined chunks + upload only missing blocks + resume per block.",
      "Clients talk to blob storage directly; servers handle metadata.",
      "Shard metadata by namespace; sync = long-poll + read journal after cursor.",
      "Commit with parentRev, keep conflicted copies, GC with a grace period.",
    ],
  },

  "hld/top-k": {
    intro: [
      "\"Top K\" problems ask for the most frequent items in a huge, fast stream: the most-viewed videos of the last hour, the most-searched queries today, the busiest API keys this minute. The answer is a short list, but computing it means counting billions of events and choosing the winners among millions of candidates, continuously.",
      "The standard design moves counting into a **stream processor**: events are partitioned by item, each partition counts in memory per minute, builds a sliding window from minute buckets and keeps a local top K; a merger combines the local lists and publishes a precomputed leaderboard that reads can fetch in a millisecond.",
      "The interesting parts are the edge cases: why merging local top-Ks is exact only with the right partitioning, what a viral item does to one partition, how windows slide, when an approximate sketch is good enough, and how bots game the counts.",
    ],
    analogy:
      "Imagine counting votes for a national singing contest. Votes are sorted into regional counting halls by contestant, so each contestant's votes all go to one hall. Every minute each hall reports its top 10 and a head office combines the lists. That's exact, because no contestant's votes are split between halls. If votes were split randomly between halls, a contestant who came 11th in every hall could be 1st nationally and nobody would notice. When one contestant gets a flood of votes, their hall is overwhelmed; you open extra halls for that one name and add the partial tallies before ranking.",
    how: [
      "**Ingest**: views go to Kafka, keyed by videoId (hot videos salted across partitions).",
      "**Count**: each partition counts per (video, minute) in memory, deduping viewers.",
      "**Window**: running totals per video = add the newest minute, subtract the expired one.",
      "**Select**: each partition keeps a local top K; salted partial counts are summed per video first.",
      "**Merge & publish**: the merger keeps the best K and writes a versioned leaderboard once a minute.",
      "**Correct**: minute counts go to storage; a batch job recomputes long windows exactly.",
    ],
    example: {
      title: "one minute of the pipeline",
      lines: [
        "14:07: 60M views arrive. Partition 3 owns 7M of them across 900K videos; it adds them to bucket 14:07 and subtracts bucket 13:07 from its running totals.",
        "A min-heap of size 100 scans the 900K totals and produces partition 3's local top 100. The other 31 partitions do the same.",
        "A live concert stream (videoId 5512) is 25% of traffic, so it's salted as 5512#0..7. Stage two sums its 8 partial counts: 15.1M in the last hour.",
        "The merger takes 32 lists × 100 entries, keeps the best 100, and writes leaderboard v8812 for (1h, global). The CDN serves it until 14:08.",
        "Tonight the batch job recounts the day from minute data, removes 2M bot views it found, and overwrites the 24 h leaderboard.",
      ],
    },
    terms: [
      ["Top K", "The K items with the highest counts."],
      ["Heavy hitters", "Items whose frequency is above a threshold share of the stream."],
      ["Pre-aggregation", "Counting locally and sending totals instead of individual events."],
      ["Min-heap of size K", "Keeps the K largest seen so far; the smallest is evicted first."],
      ["Sliding window", "A window that moves continuously (always the last 60 minutes)."],
      ["Tumbling window", "Fixed back-to-back windows (14:00–15:00, then 15:00–16:00)."],
      ["Count-Min sketch", "A small table of counters that estimates counts, never too low."],
      ["Salting", "Splitting one hot key into several keys to spread its load."],
      ["Lambda architecture", "A fast stream path plus a slower exact batch path that corrects it."],
      ["Consumer lag", "How far a stream consumer is behind the newest events."],
    ],
    mistakes: [
      "Incrementing a database counter per event.",
      "Sorting all items on every read instead of precomputing.",
      "Merging local top-K lists from randomly partitioned data.",
      "Ignoring the hot partition that a viral item creates.",
      "Using a tumbling window when the product means \"last hour\".",
      "A Count-Min sketch too narrow for the number of items.",
      "Counting every view, including bots and repeat refreshes.",
      "Calling raw view count \"trending\".",
    ],
    inPractice: [
      "Twitter's trends and YouTube's trending lists are velocity-based scores over streaming counts, with abuse filtering.",
      "Apache Flink, Kafka Streams and Spark Structured Streaming provide windowed aggregations with checkpointed state.",
      "Redis sorted sets are a common store for precomputed leaderboards; Count-Min sketches ship in Redis (RedisBloom) and many stream libraries.",
    ],
    takeaways: [
      "Count in a stream with pre-aggregation; never per-event database writes.",
      "Partition by item so local top-Ks merge exactly; salt hot items with a re-key stage.",
      "Build sliding windows from minute buckets (add new, subtract expired).",
      "Count-Min + heap when exact counts don't fit; size the width for your cardinality.",
      "Precompute leaderboards, dedupe viewers, and correct with batch.",
    ],
  },

  "hld/ad-click-aggregator": {
    intro: [
      "An ad click aggregator records every click on an ad and turns the stream into numbers: clicks per ad per minute for advertisers' dashboards, and the exact totals finance uses to send invoices. The numbers are **money**, so a lost click is lost revenue and a double-counted click is an overcharge.",
      "The standard design logs each click on a redirect server before sending the user on, keeps the raw clicks in Kafka and a data lake, and counts them in a **stream processor** using **event-time windows** with **watermarks**, deduplication by click id, checkpoints and an idempotent sink. A batch **reconciliation** job recounts from the raw data for billing.",
      "Most of the design is about time and failure: clicks that arrive late or out of order, retries that send the same click twice, crashes that replay data, a single ad that takes half the traffic, and bots that click on purpose.",
    ],
    analogy:
      "Think of a busy toll road billing a delivery company per truck. Cameras at each booth photograph trucks and send the photos to a central office. Some photos arrive late (a camera's network was down), some are sent twice (the camera retried). The office files each photo under the minute it was taken, not when it arrived; waits a little before closing each minute's tally; ignores a photo it has already counted; and if a clerk faints and another restarts from the last saved page, they overwrite that page's totals instead of adding them again. At month end, auditors recount everything from the photo archive before the invoice goes out.",
    how: [
      "**Capture**: the ad link hits the click service, which logs `{clickId, adId, eventTime}` to Kafka, then redirects.",
      "**Clean**: the stream processor drops clicks whose clickId it has already seen and filters obvious bots.",
      "**Window**: each click is counted in the minute it happened; a watermark decides when a minute is complete.",
      "**Late data**: clicks up to a few minutes late update their minute; later ones wait for the batch job.",
      "**Write**: rows `(adId, minute) = count` are upserted, so a replay after a crash rewrites the same values.",
      "**Reconcile**: nightly, a batch job recounts from the raw lake with the full fraud model; billing uses those numbers.",
    ],
    example: {
      title: "one click, start to invoice",
      lines: [
        "12:00:58: a user taps an ad on a train. The click service logs clickId c-81f2 for ad 4471 and redirects. The phone loses signal before the redirect completes and retries; c-81f2 is logged again.",
        "12:01:05: the first copy reaches the stream task; it's counted in the 12:00 minute. The second copy arrives at 12:01:09 and is dropped: c-81f2 is already in the dedupe state.",
        "12:01:30: the watermark passes 12:01:00, the 12:00 window fires, and the row (4471, 12:00) = 1,912 is upserted.",
        "12:02:10: the task crashes, restores its 12:01:40 checkpoint and replays. It writes (4471, 12:00) = 1,912 again; the upsert changes nothing.",
        "12:03:40: an offline phone's click from 12:00:41 arrives. Allowed lateness is 5 minutes, so the row becomes 1,913.",
        "02:00 next day: reconciliation recounts 12:00 from the lake, removes 37 bot clicks, writes 1,876. The invoice uses 1,876.",
      ],
    },
    terms: [
      ["Click service (redirect)", "The server the ad links to; it records the click and redirects the user."],
      ["Event time", "When the click happened, set by the click service."],
      ["Processing time", "When the stream processor handles the click."],
      ["Tumbling window", "Fixed, back-to-back time buckets (12:00–12:01, 12:01–12:02…)."],
      ["Watermark", "The processor's estimate that all events up to time T have arrived."],
      ["Allowed lateness", "How long after the watermark a window still accepts late events."],
      ["Checkpoint", "A consistent snapshot of the processor's state and input offsets."],
      ["Idempotent sink", "A write that can repeat without changing the result (upsert of an absolute value)."],
      ["Exactly-once", "Each click affects the final numbers once, even through retries and crashes."],
      ["Reconciliation", "A batch recount from raw data that corrects the streaming results."],
    ],
    mistakes: [
      "Logging clicks with a browser beacon, so some are never recorded.",
      "Incrementing a database counter per click.",
      "Windowing by processing time, so outages and lag move clicks between minutes.",
      "No dedupe by clickId, so retries are billed twice.",
      "An append or increment sink, so a crash replay double-counts.",
      "A watermark so tight that many clicks are dropped as late, or so loose that dashboards lag.",
      "Ignoring a hot ad that stalls the watermark for everyone.",
      "Billing straight from the stream without reconciliation.",
    ],
    inPractice: [
      "Google, Meta and other ad platforms record clicks through redirect or click servers and bill from reconciled batch numbers.",
      "Apache Flink offers event-time windows, watermarks, allowed lateness, side outputs and exactly-once checkpoints; Kafka Streams and Spark Structured Streaming offer similar features.",
      "Apache Druid and Apache Pinot were built for real-time ad analytics (at Metamarkets and LinkedIn); ClickHouse is also widely used.",
    ],
    takeaways: [
      "Record the click server-side before the redirect; keep the raw log as the source of truth.",
      "Count by event time; set the watermark and allowed lateness deliberately.",
      "Dedupe by clickId in checkpointed state.",
      "Exactly-once = replayable input + checkpointed state + idempotent or transactional sink.",
      "Salt hot ads; watch watermark lag.",
      "Dashboards use the stream; invoices use the reconciled batch.",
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
