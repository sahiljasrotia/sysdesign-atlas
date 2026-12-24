import { Topic } from "@/lib/types";

/** HLD case studies added in the second wave (object storage, photo sharing, catalog + flash sale, search, image CDN). */
export const hldMore: Topic[] = [
  {
    slug: "object-storage",
    title: "Object Storage (Amazon S3)",
    level: "Advanced",
    minutes: 35,
    summary: "Build a bucket-and-key store that never loses a byte: the PUT and GET paths step by step, erasure coding across zones vs replicas, acknowledging only durable writes, a range-partitioned metadata index that splits hot prefixes, strong read-after-write, multipart uploads, repair ordered by risk, checksums and scrubbing against bit rot, and hedged reads for tail latency.",
    tags: ["blob-storage", "erasure-coding", "durability", "metadata", "consistency"],
    askedAt: ["Amazon", "Google", "Microsoft", "Cloudflare", "Databricks"],
    diagram: `Client ─► Front end (auth, signature check, rate limits)
   PUT: split into chunks ─► erasure code each chunk 6+3 ─► write 9 fragments to 9 nodes in 3 zones ─► all durable?
        ─► commit (bucket, key) → version, size, checksum, fragment map in the metadata index ─► 200 OK
   GET: index lookup (current version) ─► read any 6 of 9 fragments (ask 8, use the first 6) ─► verify checksums ─► stream
Metadata index: key-range partitions (so LIST by prefix is a range scan), replicated with consensus, auto-split when hot
Background: repair (rebuild lost fragments, riskiest objects first) · scrubber (re-verify checksums) · lifecycle + GC`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: create buckets; `PUT`, `GET` (with byte ranges), `HEAD`, `DELETE` objects by key; `LIST` keys by prefix; objects from 0 bytes to 5 TB; versioning and lifecycle rules.",
          "Non-functional: **durability first** (designed for 99.999999999%: lose at most one object in 100 billion per year), 99.99% availability, strong read-after-write consistency, and a cost per GB low enough to keep everything forever.",
          "Numbers for one big region: 100 trillion objects, a few exabytes, ~10M GET/s and ~1M PUT/s at peak, median object ~100 KB but most bytes in huge objects (backups, video, data lakes).",
          "Two very different systems hide behind one API: a **data plane** that stores immutable fragments on millions of disks, and a **metadata index** that maps every key to where its bytes live. Both must scale independently.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`PUT /bucket/key` (body, `Content-MD5`, metadata headers) → `200` + `ETag`. `GET /bucket/key` with `Range: bytes=0-1048575`. `DELETE` adds a delete marker when versioning is on.",
          "`GET /bucket?list-type=2&prefix=logs/2026/&delimiter=/&continuation-token=…` returns up to 1,000 keys in sorted order plus \"common prefixes\", which is how folders appear to exist.",
          "Multipart: `POST ?uploads` → uploadId; `PUT ?partNumber=7&uploadId=…` (5 MB–5 GB each, up to 10,000 parts, any order, in parallel); `POST ?uploadId=…` with the part list completes it.",
          "Index row: `(bucket, key, version) → size, checksum, created, storage class, placement` where placement lists chunk ids and the nodes holding each fragment.",
          "Objects are **immutable**: an overwrite writes a new version and moves the \"current\" pointer. Nothing is ever modified in place, which keeps caching, replication and repair simple.",
        ],
      },
      {
        h: "A PUT, step by step",
        items: [
          "1. The front end checks the request signature and bucket policy, then streams the body; it never buffers a 5 GB object in memory.",
          "2. The body is cut into chunks (e.g. 8 MB). Each chunk is **erasure coded** into 9 fragments: 6 data + 3 parity. Any 6 of the 9 rebuild the chunk.",
          "3. A placement service picks 9 healthy nodes, 3 per availability zone, with free space and not on the same rack or power feed. Fragments are written in parallel, each with its own checksum.",
          "4. Only when **all fragments are durable on disk** does the front end commit the index row: `(bucket, key) → new version, size, checksum, placement`.",
          "5. Then it returns `200 OK` with the ETag. Until the commit, readers see the old version (or a 404); after it, every reader sees the new one. There is no half-written object.",
          "If a node is slow or down, the writer picks another; a PUT that can't reach enough healthy nodes fails fast with 503 rather than storing fewer fragments than promised.",
        ],
      },
      {
        h: "Durability: replicas vs erasure coding",
        items: [
          "**3 replicas**, one per zone, survive losing any two copies, cost 3× raw storage, and read from one node. Simple, and still right for small hot objects.",
          "**Erasure coding 6+3** across 3 zones costs 1.5× and survives losing any 3 fragments, including a whole zone. Reads touch 6 nodes, and repairing one lost fragment means reading 6 others.",
          "With 6+3 over exactly 3 zones, a zone outage leaves 6 fragments: readable, but **no spare**. Big systems use wider codes or more zones (e.g. 12+4 over 4+ failure domains) so a zone loss still leaves margin.",
          "Durability is a race between **failure** and **repair**: with ~1–2% of disks failing each year, an object is only lost if more fragments die before repair rebuilds them. Faster repair = more nines.",
          "**Correlated failures** are the real enemy: the same batch of drives, a rack's power, a bad firmware push. Placement must spread fragments across every shared failure domain, not just across disks.",
        ],
      },
      {
        h: "Acknowledge only durable writes",
        items: [
          "The tempting shortcut is to answer `200` once one node has the bytes and spread the copies in the background: PUT latency drops a little.",
          "Any disk that dies in that window takes acknowledged data with it. The customer deleted their local copy because you said it was stored.",
          "Rule: the `200` means \"this object will survive the failures we advertise\". Write every fragment (or at least enough to survive a zone loss) before you commit and reply.",
          "Latency comes back with parallel fragment writes, writing to the fastest healthy nodes, and a write-ahead commit on fast media, not with weaker guarantees.",
        ],
      },
      {
        h: "The metadata index at scale",
        items: [
          "100 trillion keys don't fit one machine, so the index is **partitioned**. LIST by prefix must return keys in order, so it's **range-partitioned** by `(bucket, key)`, not hashed.",
          "Each partition is replicated with a consensus protocol (Paxos/Raft): every commit is durable on a majority before it's acknowledged, and a replica failure doesn't lose index entries.",
          "Range partitioning makes **sequential keys a hot spot**: a log shipper writing `logs/2026-12-24T10:00:01…` sends every PUT to the last partition. Each prefix range handles a few thousand requests per second.",
          "Fix it in the system: **auto-split** a partition that stays hot, and move the halves to different servers. Clients can also help by putting a hash or high-cardinality field early in the key.",
          "Metadata is tiny per object but enormous in total, and every request touches it: it's the part that limits request rate, so it gets the fast storage and the heavy caching.",
        ],
      },
      {
        h: "Strong read-after-write consistency",
        items: [
          "A PUT followed by a GET or LIST must return the new object, from anywhere in the region. Data lakes and build systems depend on it.",
          "The trap is a **metadata cache** on the front ends with a TTL: after an overwrite it keeps serving the old version until it expires, so readers see stale data.",
          "Instead, every GET resolves the **current version** from the consistent index (a cheap point read, or a cache that the index invalidates synchronously), then fetches that exact version's bytes.",
          "Because versions are immutable, data caches keyed by `(key, version)` can never be stale. Only the small \"which version is current\" lookup must be consistent.",
          "Concurrent PUTs to the same key are ordered by the index commit: the last commit wins and both writers get `200`. Applications that need compare-and-swap use conditional writes (`If-Match` / `If-None-Match`).",
        ],
      },
      {
        h: "Large objects and multipart uploads",
        items: [
          "A single 5 TB PUT can't be retried cheaply. Multipart upload splits it into parts that upload in parallel, retry independently, and can resume after a crash.",
          "Each part is stored like a small object. `CompleteMultipartUpload` writes one index row whose manifest lists the parts in order, so the object appears atomically.",
          "Parts from uploads that are never completed or aborted stay stored and billed, invisible to `LIST`. Every bucket should have a lifecycle rule that aborts incomplete uploads after a few days.",
          "Reads of big objects use **byte-range GETs** in parallel; each range maps to the chunks that cover it, so a client can fetch a 100 GB file at full network speed.",
        ],
      },
      {
        h: "Reads, tail latency and hot objects",
        items: [
          "A GET looks up the version and placement, then reads 6 fragments of each chunk in parallel and decodes. Chunks stream to the client as they complete.",
          "One slow disk (still up, just failing) sits in many objects' read sets. Waiting for all 6 means the slowest of 6 sets your latency, so p99 explodes.",
          "**Hedged reads**: ask 8 nodes and use the first 6 that answer; cancel the rest. A small amount of extra read traffic removes the slow node from the critical path. Also eject nodes whose latency stays high.",
          "Very popular objects (a software release, a viral image) get a caching layer in front of the fragments, and public content should sit behind a CDN rather than hit the storage nodes at all.",
        ],
      },
      {
        h: "Repair, bit rot and lifecycle",
        items: [
          "When a disk dies, the repair service lists every fragment it held and rebuilds each from surviving fragments onto new nodes, within a bandwidth budget so customer traffic isn't starved.",
          "**Order matters**: repair objects with the fewest surviving fragments first. Rebuilding in key order lets an object that lost 3 of 9 wait behind thousands that lost 1, and the next failure kills it.",
          "**Bit rot**: disks and controllers occasionally return wrong bytes without an error. Every fragment carries a checksum verified on read, and a scrubber re-reads everything in the background to find bad fragments before customers do.",
          "**Lifecycle** moves cold objects to cheaper classes (infrequent access, archive on dense disks or tape) and expires old versions. Deletion first removes the index entry; GC frees fragments later, after a grace period.",
          "Operations: deploy one zone at a time, alarm on repair backlog and objects with zero spare fragments, and practise restoring from the index's own backups. The index is the only thing that knows where the bytes are.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// PUT: erasure code each chunk, write all fragments to 3 zones, commit only when durable
async function putObject(bucket: string, key: string, body: AsyncIterable<Uint8Array>) {
  const chunks: ChunkRef[] = [];
  const whole = sha256.create();
  for await (const chunk of rechunk(body, 8 << 20)) {               // 8 MB chunks, streamed
    whole.update(chunk);
    const frags = reedSolomon.encode(chunk, { data: 6, parity: 3 });  // any 6 of 9 rebuild it
    const nodes = placement.pick(9, { perZone: 3, avoidSameRack: true });
    await Promise.all(frags.map((f, i) =>
      retryOnOtherNode(nodes, i, (n) => n.write(f, crc32c(f)))));    // each fragment checksummed
    chunks.push({ id: uuid(), nodes: nodes.map((n) => n.id) });
  }
  // every fragment is on disk: now (and only now) make the version visible
  const version = await index.commit(bucket, key, { chunks, size: total(chunks), sha256: whole.hex() });
  return { status: 200, etag: whole.hex(), version };
}

// GET: resolve the current version from the consistent index, then hedge fragment reads
async function getChunk(c: ChunkRef): Promise<Uint8Array> {
  const asks = c.nodes.slice(0, 8).map((id) => readFragment(id, c.id));   // ask 8, need 6
  const got = await firstN(asks, 6, (f) => crc32c(f.bytes) === f.crc);      // skip rotten fragments
  return reedSolomon.decode(got, { data: 6, parity: 3 });
}`,
    },
    tradeoffs: [
      ["3 replicas", "Small or very hot objects, simple systems", "3× storage; repair copies whole objects"],
      ["Erasure coding (6+3, 12+4)", "Most bytes at scale", "Reads and repairs touch many nodes; CPU to encode"],
      ["Ack after all fragments", "Any durability promise", "Slightly higher PUT latency"],
      ["Range-partitioned index", "Ordered LIST by prefix", "Sequential keys create hot partitions"],
      ["Auto-split hot partitions", "Unpredictable key patterns", "Rebalancing work and brief extra latency"],
      ["Consistent version lookup per GET", "Strong read-after-write", "An index read on every request"],
      ["Multipart upload", "Objects over ~100 MB", "Orphaned parts unless aborted"],
      ["Hedged reads", "Erasure-coded reads with tail-latency goals", "A few percent extra read traffic"],
      ["Risk-ordered repair", "Correlated failures", "A smarter scheduler and repair metadata"],
    ],
    questions: [
      "Estimate the metadata index size for 100 trillion objects. What dominates?",
      "Walk through a PUT of a 2 GB file, from the first byte to 200 OK.",
      "Why might you choose 3 replicas for some objects and erasure coding for others?",
      "Your PUT returns 200 after one copy to cut latency. What can go wrong?",
      "Why is the index range-partitioned, and what happens when a customer writes timestamped keys?",
      "How do you guarantee a GET right after an overwrite returns the new data?",
      "How does multipart upload work, and what does it cost if clients never complete it?",
      "One disk is slow but not dead. Why does p99 GET latency jump, and how do you fix it?",
      "Four disks from the same batch fail within an hour. How do you avoid losing data?",
      "How would you detect that a disk has been silently returning corrupted bytes?",
    ],
    staff: [
      "Separates the data plane (immutable, checksummed fragments) from the metadata index, and explains why each scales differently.",
      "Quantifies durability as failure rate vs repair time, and designs placement around correlated failure domains, not just disks.",
      "Explains why the index is range-partitioned, the hot-prefix problem it causes, and how auto-splitting removes it.",
      "Delivers strong read-after-write by resolving versions from the consistent index and caching only immutable (key, version) data.",
      "Covers the operational loop: risk-ordered repair, scrubbing, hedged reads, lifecycle and GC with grace periods, and zone-at-a-time deploys.",
    ],
  },
  {
    slug: "photo-sharing",
    title: "Photo Sharing (Instagram)",
    level: "Advanced",
    minutes: 35,
    summary: "Upload, process and serve billions of photos: direct-to-storage uploads, a post lifecycle with a processing queue, resized variants with EXIF stripped, safety checks before publishing, idempotent post creation from flaky phones, feeds and sharded like counters for celebrity posts, CDN delivery, storage tiering, and deletes that really remove every copy.",
    tags: ["media", "blob-storage", "queues", "cdn", "counters"],
    askedAt: ["Meta", "Snap", "Pinterest", "Google", "TikTok"],
    diagram: `Phone ─► POST /uploads → presigned URL ─► PUT original straight to object storage (resumable)
   ─► POST /posts {uploadId, caption, Idempotency-Key} ─► post row (state=processing) + job on the media queue
Media workers: decode ─► strip EXIF, fix orientation ─► 4 variants (150/320/640/1080 px, WebP/AVIF) ─► safety classifier
   ─► post.state=ready ─► "post published" event ─► feed fan-out (see News Feed) + notifications
Viewers ─► feed API (post ids + variant URLs) ─► CDN (edge → shield → object storage)
Likes ─► sharded counters (32 rows for hot posts) ─► cached totals · Deletes ─► remove rows, variants, CDN purge`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: upload photos (and carousels) with captions, see a feed from people you follow, like and comment, view profiles, delete posts, private accounts.",
          "Non-functional: uploads must never be lost once the app says \"posted\"; feeds load in under 300 ms; images appear sharp but load fast on slow phones; private photos are never visible to strangers.",
          "Numbers: 500M daily users, 100M new photos/day ≈ **1,200 uploads/s** (3–5× at peaks like New Year's Eve). Reads dwarf writes: ~50B image views/day ≈ **600K image requests/s**, almost all served by the CDN.",
          "Storage: a 3 MB original plus ~1.2 MB of variants per photo ≈ 420 TB/day, ~150 PB/year before replication. The bytes are the cost problem; the feed and counters are the latency problem.",
        ],
      },
      {
        h: "API & data model",
        items: [
          "`POST /uploads` → `{uploadId, url}` (presigned, resumable). The phone PUTs the original straight to object storage; app servers never touch image bytes.",
          "`POST /posts {uploadIds[], caption, location?}` with an `Idempotency-Key` header → `{postId, state: processing}`. `GET /feed?cursor=`, `POST /posts/{id}/likes`, `DELETE /posts/{id}`.",
          "Tables: `posts (post_id, author_id, created_at, caption, state, media[])` sharded by author; `media (media_id, variants{size → key}, width, height, blurhash)`; `likes (post_id, user_id)`; `follows` (see News Feed).",
          "IDs are time-ordered (Snowflake-style, see URL Shortener) so posts sort by id and shard keys spread evenly.",
          "Variant URLs contain the media id and a content hash: `/m/9f3a…/640.webp`. They never change, so the CDN can cache them forever.",
        ],
      },
      {
        h: "An upload, step by step",
        items: [
          "1. The app asks for an upload URL, then sends the original directly to object storage in chunks, resuming after network drops.",
          "2. It calls `POST /posts` with the upload id and an idempotency key. The API writes the post row with `state = processing`, puts a job on the media queue, and answers in ~100 ms.",
          "3. The uploader's own app shows the post right away from the local file; nobody else sees it yet.",
          "4. A media worker decodes the original, strips EXIF metadata, applies the orientation, and writes 4 resized variants in modern formats, plus a tiny blurhash placeholder.",
          "5. A safety classifier scores the image. If it passes, the worker flips the post to `ready` and emits a `post.published` event: feed fan-out, notifications and search indexing all start from that event.",
          "If a worker crashes mid-job, the queue redelivers it. Every step writes to deterministic keys (`/m/{mediaId}/640.webp`), so redoing a job is safe.",
        ],
      },
      {
        h: "Processing off the request path",
        items: [
          "Resizing a 12-megapixel photo into 4 variants takes about a second of CPU. Doing it inside `POST /posts` makes uploads slow and ties API capacity to image work.",
          "At a New Year's Eve spike (3–5× normal), inline processing saturates the API: requests queue, time out, and the phone retries, adding even more load.",
          "With a **queue**, the API only enqueues. A spike becomes a backlog; the worker pool autoscales on queue depth and drains it. Users wait a few extra seconds for others to see their post, not for an error.",
          "Separate queues by priority: new uploads first, re-processing of old photos (a new format, a new size) last, so a backfill never delays fresh posts.",
        ],
      },
      {
        h: "Post lifecycle and publishing",
        items: [
          "A post has states: `uploading → processing → ready` (or `rejected`, `deleted`). Feeds, profile pages and search only show `ready` posts.",
          "Publishing at creation time looks faster but shows followers grey boxes whenever processing lags, which is exactly during the busiest moments.",
          "Images load progressively: the feed response includes a blurhash and the dimensions, so the layout doesn't jump; the app picks the variant that matches the screen width.",
          "Carousels are published when every item is ready, so a post never appears with a missing slide.",
        ],
      },
      {
        h: "Privacy and safety in the pipeline",
        items: [
          "Phone photos carry **EXIF**: GPS coordinates, device model, timestamps. Serving originals leaks where people live. Workers re-encode variants without metadata, and originals are never served publicly.",
          "Run a fast **safety classifier** before publishing (nudity, violence, known abuse material via perceptual-hash matching). Anything uncertain goes to a human review queue; batch re-checks catch new policy changes later.",
          "**Private accounts**: the feed API checks the follow relationship; image URLs for private posts are signed and short-lived so a copied link stops working.",
          "Perceptual hashes also help with spam (the same image posted by 10,000 bot accounts) and with dedup in storage.",
        ],
      },
      {
        h: "Idempotency on flaky networks",
        items: [
          "Phones lose responses all the time: the request reached the server, the answer didn't reach the phone. The app retries, and without protection the follower sees the same photo twice.",
          "The app generates an **Idempotency-Key** (e.g. the upload id) per post. The server stores `key → postId` for 24 h; a retry with the same key returns the original post instead of creating another.",
          "The same rule applies to likes (`PUT /posts/{id}/likes/{me}` is naturally idempotent) and comments (client-generated comment ids).",
        ],
      },
      {
        h: "Feeds, likes and hot posts",
        items: [
          "The feed itself is the News Feed problem: fan-out on write for most authors, fan-out on read for celebrities, a ranked feed cache per user. Here the photo system feeds it `post.published` events.",
          "**Like counters**: a celebrity post can get 50K likes per second. One `like_count` row takes a lock per increment and caps out at a few hundred to a few thousand updates per second.",
          "Shard the counter: `post_likes(post_id, shard)` with 32–256 shards; each like increments a random shard; reads sum the shards and cache the total for a second or two. Exact per-user state (\"did I like this?\") lives in the `likes` table.",
          "Popular posts also need their **comments** paged by time, and their images are served from CDN edges near the viewers, so nothing hot ever reaches a single database row or storage node.",
        ],
      },
      {
        h: "Delivery: CDN and formats",
        items: [
          "Variants are immutable and content-addressed, so the CDN caches them with a one-year TTL. An **origin shield** (one mid-tier cache) collapses misses from hundreds of edges into one request to storage.",
          "Serve **WebP or AVIF** to clients that accept them (25–50% smaller than JPEG) and pick sizes by screen: a phone feed never downloads the 1080 px version.",
          "Prefetch the next few feed images while the user scrolls; that matters more for perceived speed than shaving server milliseconds.",
          "Image serving and on-the-fly transformation are their own topic (see Image CDN & Avatars).",
        ],
      },
      {
        h: "Storage cost, tiering and deletion",
        items: [
          "Most views happen in the first days. Keep variants in standard storage (they're what the CDN fetches), and move **originals** to an infrequent-access or archive class after ~30 days; they're only needed for re-processing.",
          "Generate rare variants (an unusual size for a new device) on demand and cache them, instead of storing every size for every photo.",
          "**Deleting** must remove every copy: the post row, media rows, all variants and the original, search entries, and the CDN copies. Purge the CDN by surrogate key (one tag per media id) instead of waiting for a 24 h TTL.",
          "Legal deletion (GDPR) has deadlines: track deletions as jobs with retries and an audit trail, and remember backups age out on their own schedule.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// POST /posts: idempotent create, then hand the heavy work to the media queue
app.post("/posts", async (req) => {
  const key = req.header("Idempotency-Key");                 // the app sends its upload id
  const existing = await idem.get(key);
  if (existing) return { status: 200, body: existing };       // a retry: return the same post
  const postId = snowflake();
  await db.tx(async (t) => {
    await t.insert("posts", { postId, author: req.user, caption: req.body.caption, state: "processing", media: req.body.uploadIds });
    await t.insert("outbox", { topic: "media.process", key: postId, body: { postId, uploadIds: req.body.uploadIds } });
  });
  const body = { postId, state: "processing" };
  await idem.set(key, body, { ttlHours: 24 });
  return { status: 201, body };
});

// media worker: safe to retry (deterministic output keys), publishes only when everything is ready
consumer("media.process", async ({ postId, uploadIds }) => {
  for (const id of uploadIds) {
    const img = await decode(await storage.get(\`uploads/\${id}\`));
    const clean = stripExif(applyOrientation(img));
    for (const w of [150, 320, 640, 1080]) await storage.put(\`m/\${id}/\${w}.webp\`, encodeWebp(resize(clean, w)));
    if ((await safety.score(clean)) > 0.8) return db.update("posts", postId, { state: "rejected" });
  }
  await db.update("posts", postId, { state: "ready" });
  await events.publish("post.published", { postId });       // feed fan-out, notifications, search
});`,
    },
    tradeoffs: [
      ["Direct-to-storage uploads", "Any media at scale", "Presigned URL handling, upload state to track"],
      ["Queue + worker pool", "Processing seconds of CPU per photo", "Seconds of delay before others see the post"],
      ["Publish only when ready", "Feeds that never show broken images", "The author sees a local preview, followers wait"],
      ["Safety check before publish", "Public platforms", "~1 s extra latency; false positives need appeal"],
      ["Idempotency keys on create", "Mobile clients", "A key store with a TTL"],
      ["Sharded like counters", "Hot posts", "Reads sum shards; totals are cached and slightly stale"],
      ["Immutable, content-hashed URLs", "CDN caching forever", "Deletes need an explicit purge"],
      ["Tier originals to cold storage", "Large photo libraries", "Slower, pricier re-processing of old photos"],
    ],
    questions: [
      "Estimate uploads per second, image requests per second and storage per year.",
      "Walk through what happens between tapping \"Share\" and a follower seeing the photo.",
      "Why not resize images inside the upload request?",
      "A follower sees a grey box instead of a photo. What went wrong and how do you prevent it?",
      "The app retried POST /posts and the photo appears twice. Fix it.",
      "What metadata is inside a phone photo, and what must you do before serving it?",
      "A celebrity post gets 50,000 likes per second. Design the like counter.",
      "How do you keep image delivery fast and cheap for 600K requests per second?",
      "Your storage bill doubled this year. Where would you cut?",
      "A user deletes a photo posted by mistake. List every place it must disappear from.",
    ],
    staff: [
      "Keeps bytes out of the API (presigned uploads, CDN downloads) and puts processing behind a queue that autoscales on depth.",
      "Models the post lifecycle explicitly and publishes on an event only when variants and safety checks are done.",
      "Treats privacy and safety as pipeline stages: EXIF stripping, classifiers, perceptual hashes, signed URLs for private content.",
      "Handles hot spots everywhere: sharded counters, CDN with an origin shield, celebrity fan-out on read.",
      "Covers the money and the law: tiering originals, on-demand variants, deletes that purge every copy with an audit trail.",
    ],
  },
  {
    slug: "flash-sale",
    title: "Product Catalog & Flash Sale",
    level: "Advanced",
    minutes: 35,
    summary: "An e-commerce catalog that serves millions of product pages from caches, and a flash sale that sells 5,000 units to 500,000 people in a minute without overselling, melting down, or handing the stock to bots: waiting rooms, atomic reservations in memory, holds with expiry, per-customer limits, price invalidation and cache stampedes.",
    tags: ["e-commerce", "inventory", "caching", "concurrency", "queues"],
    askedAt: ["Amazon", "Walmart", "Shopify", "Flipkart", "Alibaba"],
    diagram: `Shopper ─► CDN (product pages, images; purge on price/stock events) ─► catalog service ─► product DB + search index
Sale traffic ─► waiting room (verified token, place in line) ─► admits N/s ─► checkout service
Checkout ─► Redis: limit check + DECR stock (one Lua script) ─► hold {orderId, expires in 10 min}
   ─► payment ─► paid: order written to DB (async via queue) │ unpaid: hold expires → stock back
Pricing service = source of truth for price · Inventory service = source of truth for stock (Redis is the fast path, DB the record)`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Catalog: browse and search 100M products, product pages with price, stock status, images and reviews. Sellers update prices and stock all day.",
          "Flash sale: a limited quantity (say 5,000 phones) at a big discount, starting at an exact time, one per customer. Must never sell more than exists, must stay up, must be fair.",
          "Normal traffic: ~20K page views/s. Sale traffic: 500K people waiting, **100K+ requests/s** in the first seconds, then almost nothing once it's sold out. Checkout is built for a few thousand/s.",
          "The gap between those numbers is the whole problem: you can't scale checkout 50× for one minute, so you **shape the demand** instead.",
        ],
      },
      {
        h: "Catalog data model",
        items: [
          "A product (`product_id`, title, brand, attributes, images) has many **SKUs** (variants like colour and size), each with its own price and inventory. Most systems model offers too: the same SKU sold by several sellers.",
          "Attributes differ wildly by category (a phone has storage, a shirt has size). Keep core fields in columns and category attributes in a document/JSON column, with a schema per category.",
          "The product page is assembled from several services (catalog, pricing, inventory, reviews, recommendations). Each part has its own freshness: description can be cached for hours, stock status for seconds, price must be right at checkout.",
          "Search and category browsing run on a search index fed by change events from the catalog (see Search Service).",
        ],
      },
      {
        h: "Serving product pages",
        items: [
          "Product pages are read millions of times per update, so cache them at the CDN and in the application. Personalised parts (\"you bought this before\") are loaded separately so the main page stays cacheable.",
          "**Event-driven invalidation**: a price or stock change emits an event; a purger invalidates that product's pages by surrogate key. A TTL is only the safety net.",
          "**Stampedes**: if a hot page's cache entry expires or is purged everywhere at the same moment (e.g. noon, when the sale starts), every edge fetches it at once. Pre-warm hot pages before the sale, coalesce concurrent misses into one origin request, and serve stale while refreshing.",
          "Stock on the page is a hint (\"in stock\", \"only 3 left\"); the real check happens at checkout.",
        ],
      },
      {
        h: "Flash sale: shape the demand",
        items: [
          "A **waiting room** sits in front of the sale. Everyone who arrives gets a place in line (a signed token with their position); the room admits people at a fixed rate that checkout can handle, for example 400/s.",
          "Without it, 6,000 requests per second hit a service built for 2,000. Overloaded services do *less* useful work (timeouts, retries, lock contention), and every failed shopper hits refresh, so load grows exactly when you can least handle it.",
          "The waiting room can be static: a CDN-served page that polls a tiny endpoint for \"your turn\". It scales like the CDN, not like your database.",
          "Once stock is gone, tell everyone still in line immediately; don't make them wait for nothing.",
        ],
      },
      {
        h: "Reserving stock correctly",
        items: [
          "**Read, then write is wrong**: `SELECT stock` → check > 0 → `UPDATE stock = stock − 1`. Two requests read 1, both write 0, two orders for one phone. At 1,000 requests/s this oversells by thousands.",
          "Make check-and-decrement **one atomic operation**: `UPDATE inventory SET stock = stock − 1 WHERE sku = ? AND stock > 0` (check rows affected), or `DECR` in Redis with a floor, or a Lua script that also checks the per-customer limit.",
          "**The hot-row problem**: the atomic UPDATE is correct, but every request takes the same row lock; one row handles a few hundred updates per second and everything else queues and times out.",
          "Fixes: keep the sale counter **in Redis** (single-threaded, ~100K ops/s), or split stock into **buckets** (10 rows of 500, pick one at random, move to the next when empty). Orders are then written to the database asynchronously from a queue.",
        ],
      },
      {
        h: "Holds, payment and expiry",
        items: [
          "A successful reservation creates a **hold**: this unit is yours for 10 minutes while you pay. The hold has an id, the customer, and an expiry time.",
          "About a quarter of shoppers never pay (card declined, closed the tab). If holds don't expire, those units are stuck: the sale shows sold out while hundreds of phones will never be sold.",
          "Expire holds on the server (a sorted set of expiry times, or a delayed message per hold); return the unit to stock and let the next person in line have it.",
          "Payment must be idempotent and tied to the hold id, so a retried payment can't charge twice and a late payment after expiry is refunded rather than creating an oversell.",
        ],
      },
      {
        h: "Fairness and bots",
        items: [
          "Scalper bots send thousands of requests per second from thousands of accounts. Without defences they get a big share of the stock.",
          "Defences in layers: verified waiting-room tokens (one per person, issued after a challenge), **one unit per account** checked inside the atomic reservation, per-device and per-payment-card limits, and rate limits on the checkout API.",
          "Put the limit check in the same atomic step as the decrement; checking it in a separate request races just like the stock check does.",
          "Some sales use a **lottery** instead of first-come-first-served: register during a window, then draw winners. It removes the incentive to be fastest, which removes most bot traffic.",
        ],
      },
      {
        h: "Prices and correctness",
        items: [
          "The price shown on a cached page can be stale. The **pricing service** is the source of truth, and checkout always re-reads the price (and any coupon) from it.",
          "Schedule sale prices ahead of time with a start timestamp, and have pricing switch at that instant; publish the change as an event that purges cached pages.",
          "Record the price on the order at the moment of purchase; later price changes never alter an order.",
          "Pricing bugs are expensive: add guards (a discount over 80% needs a second approval) and alerts on unusual order volume per SKU.",
        ],
      },
      {
        h: "Inventory as a system of record",
        items: [
          "Redis is the fast path for the sale, the database is the record. At the start, load the counter from the database; as orders are paid, write them to the database from a queue; at the end, reconcile the two.",
          "If Redis fails mid-sale, stop the sale (fail closed) rather than fall back to the database at 100× its capacity. Selling nothing for a minute is better than overselling.",
          "Normal (non-sale) inventory across warehouses uses reservations too: an order reserves stock in a specific warehouse, and the reservation turns into a shipment or is released.",
          "Every change is an event (`reserved`, `released`, `sold`, `restocked`), so stock can be rebuilt and audited.",
        ],
      },
      {
        h: "Running the sale",
        items: [
          "Load-test the whole path at the expected peak (waiting room, checkout, Redis, payment provider), and agree on limits with the payment provider in advance.",
          "Pre-scale everything before the start time; autoscaling reacts in minutes, the sale lasts seconds.",
          "Feature flags to pause admissions, lower the admit rate, or end the sale early; one dashboard showing stock left, admits/s, error rate and payment success.",
          "Afterwards: reconcile Redis vs database vs payments, release any leftover holds, and send \"sold out\" messages to everyone still in line.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// One atomic step in Redis: per-customer limit + stock decrement + hold with expiry.
const RESERVE = \`
local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
if stock <= 0 then return 'SOLD_OUT' end
if redis.call('SETNX', KEYS[2], ARGV[1]) == 0 then return 'LIMIT' end   -- one per customer
redis.call('EXPIRE', KEYS[2], 86400)
redis.call('DECR', KEYS[1])
redis.call('ZADD', KEYS[3], ARGV[2], ARGV[1])                            -- hold expires at ARGV[2]
return 'OK'\`;

async function reserve(sku: string, customer: string) {
  const holdId = ulid();
  const r = await redis.eval(RESERVE, [\`stock:\${sku}\`, \`bought:\${sku}:\${customer}\`, \`holds:\${sku}\`], [holdId, Date.now() + 10 * 60_000]);
  if (r !== "OK") return { ok: false, reason: r };
  await queue.publish("order.reserved", { holdId, sku, customer, price: await pricing.get(sku) }); // DB write is async
  return { ok: true, holdId };
}

// every second: give back holds that were never paid
async function expireHolds(sku: string) {
  for (const holdId of await redis.zrangebyscore(\`holds:\${sku}\`, 0, Date.now())) {
    if (await redis.zrem(\`holds:\${sku}\`, holdId)) {        // only one sweeper wins each hold
      await redis.incr(\`stock:\${sku}\`);
      await queue.publish("order.expired", { holdId, sku });
    }
  }
}`,
    },
    tradeoffs: [
      ["Waiting room", "Any sale with demand ≫ capacity", "Users wait; extra component to build and test"],
      ["Redis counter for the sale", "Thousands of reservations/s", "Must reconcile with the DB; fail closed if Redis dies"],
      ["Atomic DB UPDATE … WHERE stock > 0", "Normal traffic, correct by construction", "One hot row caps throughput"],
      ["Bucketed stock rows", "DB-only stacks", "Some buckets empty early; uneven sell-through"],
      ["Holds with expiry", "Checkout with a payment step", "Stock looks sold out, then comes back"],
      ["Lottery instead of FCFS", "Hype launches (sneakers, consoles)", "Slower; less exciting; needs a registration window"],
      ["Event-driven cache purge", "Prices and stock on cached pages", "Purge pipeline must be reliable"],
      ["Async order writes", "Peak write rates", "An order exists in Redis before it's in the DB"],
    ],
    questions: [
      "How would you model products, SKUs and seller offers?",
      "Which parts of a product page can be cached, and for how long?",
      "5,000 units, 500,000 people at 12:00. Walk through the design.",
      "Show the race in \"read stock, then decrement\". How do you fix it?",
      "The atomic UPDATE is correct but slow under load. Why, and what do you do?",
      "A customer reserves a unit and closes the tab. What happens to it?",
      "How do you stop bots buying most of the stock?",
      "The sale price shows on some pages but not others. Why, and what's the fix?",
      "Redis crashes 20 seconds into the sale. What should happen?",
      "What do you do in the week before a big sale?",
    ],
    staff: [
      "Starts from the ratio of demand to capacity and shapes demand (waiting room, admit rate) instead of trying to scale checkout 50×.",
      "Makes reservation one atomic step including the per-customer limit, and names the hot-row problem and its fixes.",
      "Designs holds with server-side expiry and idempotent payment tied to the hold.",
      "Separates sources of truth (pricing, inventory) from caches, and handles stampedes at sale start.",
      "Plans operations: pre-scaling, fail-closed behaviour, kill switches, reconciliation and fairness (lotteries, limits).",
    ],
  },
  {
    slug: "search-service",
    title: "Search Service (Elasticsearch-style)",
    level: "Advanced",
    minutes: 35,
    summary: "Full-text search over 50M documents with sub-100 ms results: inverted indexes, analyzers, BM25 ranking, document-partitioned shards with scatter-gather, replicas and hedged requests for tail latency, a near-real-time indexing pipeline fed by change events, query caching, deep-paging limits, and reindexing behind an alias.",
    tags: ["search", "inverted-index", "sharding", "ranking", "indexing"],
    askedAt: ["Amazon", "Elastic", "Airbnb", "LinkedIn", "Uber"],
    diagram: `Writes: source DB ─► change events (CDC / outbox) ─► indexing queue ─► indexers (analyze, build doc) ─► shards
Each shard: inverted index (term → postings: doc ids, positions) + doc values for sort/facets; refresh every 1 s
Query: client ─► search API (parse, spell-correct, rewrite) ─► query cache ─► coordinator
   ─► scatter to N shards (one copy each, hedged) ─► each returns top-k by score ─► merge, fetch, highlight ─► results
Alias "products" → products_v7 · reindex = build v8 beside it, dual-write, verify, swap alias`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Functional: keyword search with typo tolerance, filters (category, price, brand), sorting, facets with counts, autocomplete, highlighted snippets.",
          "Non-functional: p99 under 100 ms, new or updated documents searchable within a few seconds, results stay available when nodes fail, relevance good enough that people find what they want.",
          "Numbers: 50M documents × ~2 KB = 100 GB of source, roughly 1.5–3× that as index. 5,000 queries/s at peak, 1,000 document updates/s normally, with bulk imports of 10K+/s.",
          "Search is a **derived** store: the source of truth is the product (or posts) database; the index can always be rebuilt from it.",
        ],
      },
      {
        h: "Inverted index basics",
        items: [
          "An inverted index maps each **term** to its **postings list**: the ids of documents containing it, with positions (for phrases) and frequencies (for scoring).",
          "A query like `red running shoes` looks up three postings lists and intersects or unions them; lists are sorted and compressed, so this is fast even for millions of entries.",
          "Indexes are built from immutable **segments**: new documents go to a small in-memory segment, which is written out at each **refresh** and becomes searchable. Background merges combine small segments into big ones; deletes are marked and dropped at merge time.",
          "Filters and sorting use **doc values** (column-oriented per-field storage), not the inverted index; facet counts aggregate over those columns.",
        ],
      },
      {
        h: "Analysis: what can match",
        items: [
          "Before indexing and before querying, text goes through an **analyzer**: tokenise, lower-case, strip accents, remove or keep stop words, **stem** (`running` → `run`), add **synonyms** (`sneakers` ↔ `trainers`).",
          "The same analyzer must run on both sides. If documents are stemmed but queries aren't, or the analyzer changes after indexing, matches silently disappear.",
          "Typo tolerance uses fuzzy matching (edit distance 1–2 on longer terms) or n-gram fields; autocomplete uses edge n-grams or a dedicated prefix structure (see Typeahead).",
          "Track the **zero-result rate**: it's the best single signal that analysis or synonyms are wrong.",
        ],
      },
      {
        h: "Ranking",
        items: [
          "Text relevance is usually **BM25**: a term counts more if it's frequent in this document and rare across the corpus, with diminishing returns and a penalty for very long fields.",
          "Combine it with business signals: popularity, conversion rate, freshness, seller quality, personalisation. Do it in stages: a cheap first pass picks the top ~1,000 per shard, a heavier model **re-ranks** the merged top few hundred.",
          "Field boosts (a match in the title counts more than in the description) are the simplest big win.",
          "Measure with offline judgements (NDCG on labelled queries) and online A/B tests (click-through, add-to-cart, zero-result rate).",
        ],
      },
      {
        h: "Sharding and scatter-gather",
        items: [
          "**Document-partitioned** shards: each shard holds a slice of the documents with its own complete index. A query goes to every shard, each returns its local top-k, and the coordinator merges. Indexing touches one shard; queries touch all.",
          "The alternative, **term-partitioned** (each shard owns some terms), makes multi-term queries cross shards and hot terms hot shards; almost nobody uses it for general search.",
          "Route documents by a hash of the doc id so shards stay even. Routing by category (to search fewer shards) creates one giant shard for the biggest category, and every query waits for it.",
          "Size shards so each answers in a few ms (often 10–50 GB). Too many tiny shards add per-shard overhead and coordinator work; too few big ones are slow to query and to move.",
        ],
      },
      {
        h: "Tail latency and replicas",
        items: [
          "A query is as slow as its slowest shard. With 8 shards, a 1% chance of a slow shard becomes about 8% of queries being slow; one shard in a GC pause makes every query slow.",
          "Every shard has **replicas** on different nodes (and zones). Replicas add read capacity and survive node loss.",
          "**Hedged requests**: if a shard copy hasn't answered by the p95 (say 20 ms), ask another copy and use whichever answers first. Adaptive replica selection sends queries to the copy with the shortest queue.",
          "Set a deadline and decide policy: return **partial results** (flagged) when a shard misses it, or fail. For shopping, partial is usually better than nothing.",
        ],
      },
      {
        h: "Indexing pipeline and freshness",
        items: [
          "Don't dual-write from the application to the database and the index; one of the writes will eventually fail. Use **change data capture** or an **outbox** to emit an event per change, and index from a queue.",
          "Indexers are idempotent: each event carries the document version, and an older version never overwrites a newer one.",
          "**Refresh interval** sets freshness: 1 s makes new documents searchable quickly but creates many small segments to merge; 30 s is cheaper but sellers can't find what they just listed. Bulk loads often turn refresh off, then back on.",
          "Keep bulk indexing off the query path: dedicated indexing nodes, or a throttled queue, so an import doesn't push up query latency.",
        ],
      },
      {
        h: "Query path details",
        items: [
          "The search API parses the query, applies spelling correction and query rewriting (synonyms, category detection), and adds filters for permissions or region.",
          "A **query cache** for popular queries (results for the top few thousand queries) and a filter cache for common filters take a big share of the load; invalidate or keep TTLs short where freshness matters.",
          "**Deep paging** with offsets is expensive: page 500 means every shard returns its top 10,000 and the coordinator sorts 80,000 to show 20. Use cursors (`search_after` the last sort value) and cap offset depth.",
          "Fetch only the fields you display, and compute highlights only for the final page.",
        ],
      },
      {
        h: "Changing the schema: reindex behind an alias",
        items: [
          "Most changes to analysis or field types can't be applied to an existing index; documents must be re-processed.",
          "Clients query an **alias** (`products`) that points at a concrete index (`products_v7`). To change it: create `products_v8`, backfill it from the source of truth (throttled), dual-write new changes to both, compare results on sample queries, then switch the alias in one atomic step.",
          "Keep v7 for a while so rollback is just another alias switch.",
          "Changing the analyzer in place would leave the index half one way and half the other, with inconsistent matches for the whole duration.",
        ],
      },
      {
        h: "Operations",
        items: [
          "Watch: query p50/p99 per shard, rejected requests, indexing lag (event time → searchable), refresh and merge times, JVM heap and GC pauses, zero-result and click-through rates.",
          "Hot nodes are often caused by uneven shards or by expensive queries (leading wildcards, huge aggregations); add query cost limits and timeouts.",
          "Snapshot indexes to object storage for fast recovery, but remember you can always rebuild from the source; plan how long a full rebuild takes.",
          "Multi-region: run a cluster per region, each indexing from the replicated event stream, rather than one cluster across regions.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Coordinator: scatter to every shard with hedging, gather top-k, merge.
async function search(q: Query, k = 20, deadlineMs = 150): Promise<Result> {
  const cached = await cache.get(q.key());
  if (cached) return cached;
  const perShard = await Promise.all(shards.map((s) => hedged(s, q, k, deadlineMs)));
  const hits = perShard.flatMap((r) => r?.hits ?? []).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, k);
  const partial = perShard.some((r) => r === null);           // a shard missed the deadline
  const docs = await fetchFields(hits, q.fields);              // only for the final page
  const res = { hits: docs, partial, next: hits.length ? { score: hits.at(-1)!.score, id: hits.at(-1)!.id } : null };
  if (!partial) await cache.set(q.key(), res, { ttl: 30 });
  return res;
}

// Ask one copy; if it hasn't answered by the hedge delay, ask another and take the first answer.
async function hedged(shard: Shard, q: Query, k: number, deadline: number) {
  const [a, b] = shard.copiesByQueueLength();
  const first = a.search(q, k);
  const second = sleep(shard.p95Ms()).then(() => b.search(q, k));
  return Promise.race([first, second, sleep(deadline).then(() => null)]);
}`,
    },
    tradeoffs: [
      ["Document-partitioned shards", "General-purpose search", "Every query fans out to every shard"],
      ["Route by doc-id hash", "Even shards", "Filtered queries still hit every shard"],
      ["Replicas + hedged requests", "Tight p99 targets", "More hardware; some duplicate work"],
      ["Partial results on deadline", "Shopping, feeds", "Some matches occasionally missing"],
      ["1 s refresh", "Listings users expect to see at once", "Lower indexing throughput, more merges"],
      ["CDC / outbox indexing", "Index must match the DB", "Pipeline to run; seconds of lag"],
      ["Query cache", "Head-heavy query traffic", "Staleness; invalidation on updates"],
      ["Cursor paging", "Deep result sets, crawlers", "No jumping to page N"],
      ["Reindex behind an alias", "Any mapping or analyzer change", "Double storage and indexing while both exist"],
    ],
    questions: [
      "Explain an inverted index and how a three-word query is answered.",
      "Why might \"running shoes\" return nothing when the catalog is full of them?",
      "Document- vs term-partitioned sharding: which and why?",
      "One shard has GC pauses and p99 tripled. Explain and fix.",
      "How do you keep the index in sync with the database?",
      "A seller lists an item and can't find it in search for 30 seconds. What's going on?",
      "A bulk import of 10M items made searches slow. How do you prevent it?",
      "Why is page 500 of results expensive, and what do you do about it?",
      "You need to add synonyms and change a field type. How do you roll it out?",
      "How would you combine text relevance with popularity and personalisation?",
    ],
    staff: [
      "Treats the index as derived data: CDC/outbox in, idempotent versioned writes, rebuildable from the source.",
      "Explains fan-out tail latency and fixes it with even shards, replicas, hedging and deadlines with an explicit partial-results policy.",
      "Starts relevance at analysis and measures it (zero-result rate, NDCG, A/B), with multi-stage ranking.",
      "Separates indexing from serving and controls freshness with the refresh interval.",
      "Plans schema evolution with versioned indexes and alias swaps, and limits costly queries (deep paging, wildcards).",
    ],
  },
  {
    slug: "image-cdn",
    title: "Image CDN & Avatar Service",
    level: "Core",
    minutes: 30,
    summary: "Serve millions of images per second in the right size and format: URL design, CDN edges and an origin shield, on-the-fly transformation with a durable variant store, format negotiation in the cache key, size buckets and signed URLs against cache-busting abuse, versioned avatar URLs, and safe decoding of untrusted images.",
    tags: ["cdn", "caching", "media", "images", "security"],
    askedAt: ["Meta", "Cloudflare", "Shopify", "Slack", "Discord"],
    diagram: `GET /img/{id}/{ver}/w_256.webp?sig=…  (app picks the size; Accept → avif | webp | jpeg)
Client ─► CDN edge (cache key: id/ver/width/format) ─► miss ─► origin shield (regional, coalesces misses)
   ─► transform service: variant store hit? → return │ miss → fetch original → decode (sandbox, pixel limits)
       → resize / crop / encode → write variant store → return
Originals: object storage (private) · Avatars: profile API returns the current versioned URL; default = initials`,
    sections: [
      {
        h: "Requirements & numbers",
        items: [
          "Serve user images (avatars, post photos, product images) in many sizes and formats, fast everywhere, cheaply.",
          "Upload a new image or avatar and have it show up for everyone right away.",
          "Numbers: 2M image requests/s at peak, 5B stored originals, avatars requested ~100× more often than they change. An avatar is usually 2–10 KB at display size; the original can be several MB.",
          "The cost is egress and transform CPU; the risk is cache-busting abuse and untrusted image files.",
        ],
      },
      {
        h: "URL design",
        items: [
          "Make every variant a distinct, cacheable URL: `/img/{id}/{version}/w_256.webp`. The id identifies the image, the version changes when the image changes, the rest describes the variant.",
          "Because the URL changes whenever the content does, responses can be cached for a year (`Cache-Control: public, max-age=31536000, immutable`).",
          "Restrict parameters: a few **width buckets** (64, 128, 256, 512, 1024, 2048), a few crop modes, a quality preset. The app chooses the bucket for the display size.",
          "**Sign** URLs (an HMAC over the path, generated by the app) so nobody can request parameters you didn't intend; private images also get an expiry in the signature.",
        ],
      },
      {
        h: "Cache layers",
        items: [
          "**Edges** (hundreds of locations) serve 90–98% of requests. Their caches are limited, so the long tail of rarely viewed images gets evicted.",
          "An **origin shield** is one designated cache per region in front of the origin. All edges in the region miss into it, so a newly popular image is fetched once, not 200 times.",
          "**Request coalescing**: while the shield is fetching a key, other requests for the same key wait for that result instead of starting their own.",
          "A **variant store** (a bucket of transformed outputs keyed by id/version/size/format) is the durable last layer: an evicted variant is a cheap read, not a re-encode.",
        ],
      },
      {
        h: "Transforming on the fly",
        items: [
          "Generating every size at upload wastes storage on sizes nobody requests and needs a backfill each time you add a size. On-the-fly transformation creates a variant at its first request and stores it.",
          "A hybrid is common: pre-generate the 2–3 sizes you know are hot (feed, thumbnail), produce the rest on demand.",
          "Transforms are CPU-heavy (decode, resize with a good filter, encode AVIF which is slow). Run them on an autoscaled pool with a queue and a concurrency limit per node.",
          "Strip metadata (EXIF), apply orientation, convert colour profiles to sRGB, and choose quality per format.",
        ],
      },
      {
        h: "Formats and negotiation",
        items: [
          "AVIF and WebP are 30–50% smaller than JPEG at similar quality; not every client decodes them.",
          "Negotiate from the `Accept` header, but **normalise** it at the edge into one of a few values (`avif`, `webp`, `jpeg`) and put only that in the cache key.",
          "Ignoring Accept in the key serves AVIF to clients that can't show it. Using the raw header splits the cache into hundreds of entries per image.",
          "Native apps can simply ask for the format they support in the URL; negotiation is mostly a browser concern.",
        ],
      },
      {
        h: "Avatars",
        items: [
          "Avatars are tiny, everywhere (every comment, message and list row), and change rarely. They're ideal for long caching, as long as a change shows up immediately.",
          "Don't serve them from a fixed URL with a TTL: a changed avatar stays old for up to a day, and differs between edges. Store the current version on the user record and have APIs return the **versioned URL**.",
          "Defaults: generate initials-on-colour avatars from the user id (deterministic, cacheable) instead of storing an image for every user.",
          "Moderation and privacy: avatars are public by default, so check them like any upload, and remove old versions when an account is deleted.",
        ],
      },
      {
        h: "Abuse and safety",
        items: [
          "**Cache busting**: requesting random widths or query strings makes every request a miss and a transform. Buckets, signatures and stripping unknown query parameters at the edge stop it.",
          "**Decompression bombs**: a small PNG can decode to gigabytes. Check pixel dimensions at upload, enforce a maximum pixel count before decoding, and run decoders in sandboxed workers with memory limits.",
          "Image libraries have had many security bugs; keep them patched, isolate them, and verify the real file type rather than trusting the extension.",
          "Hotlinking: other sites embedding your images can be limited by Referer rules or signed, expiring URLs.",
        ],
      },
      {
        h: "Bytes, cost and performance",
        items: [
          "Egress is usually the biggest cost. A phone showing a 1.4 MB original at 80 px wastes most of it; a sized WebP might be 30–40 KB.",
          "Use `srcset`/`sizes` on the web and explicit sizes in apps; lazy-load images below the fold; include width and height (or a blurhash) to avoid layout jumps.",
          "Use HTTP/2 or HTTP/3 to many images over one connection, and preconnect to the image host.",
          "Measure from real clients: image bytes per page, time to first image, hit ratio per layer.",
        ],
      },
      {
        h: "Invalidation and deletion",
        items: [
          "With versioned URLs you almost never purge: new content gets a new URL. Purge is for mistakes and deletions.",
          "Tag cached responses with a **surrogate key** per image id so one call purges every size and format of it.",
          "Deleting an image: remove the original and all variants from storage, purge by surrogate key, and make sure old signed URLs stop working.",
          "Changing a transform for everyone (new sharpening, new quality) is a version bump in the variant key, rolled out gradually so caches refill slowly instead of all at once.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Edge worker: validate, normalise, build the cache key, then hit the shield.
const WIDTHS = [64, 128, 256, 512, 1024, 2048];

export async function handle(req: Request) {
  const url = new URL(req.url);
  const m = url.pathname.match(/^\\/img\\/(\\w+)\\/v(\\d+)\\/w_(\\d+)$/);
  if (!m || !verify(url.pathname, url.searchParams.get("sig"))) return new Response("forbidden", { status: 403 });
  const [, id, ver, w] = m;
  const width = WIDTHS.find((x) => x >= Number(w)) ?? 2048;           // snap to a bucket
  const accept = req.headers.get("accept") ?? "";
  const fmt = accept.includes("image/avif") ? "avif" : accept.includes("image/webp") ? "webp" : "jpeg";
  const key = \`\${id}/v\${ver}/w_\${width}.\${fmt}\`;                    // nothing else goes in the key
  const res = await cache.match(key) ?? await fetchFromShield(key);     // shield coalesces concurrent misses
  return new Response(res.body, { headers: {
    "content-type": \`image/\${fmt}\`,
    "cache-control": "public, max-age=31536000, immutable",
    "surrogate-key": \`img-\${id}\`,                                     // purge every variant of this image at once
  } });
}`,
    },
    tradeoffs: [
      ["Versioned, immutable URLs", "Anything that changes (avatars)", "APIs must return the current URL"],
      ["On-the-fly transforms", "Many sizes, sizes added over time", "First request is slow; needs CPU headroom"],
      ["Pre-generate hot sizes", "Feed and thumbnail sizes", "Storage for sizes some images never need"],
      ["Origin shield", "Many edges, viral content", "An extra hop; one more cache to size"],
      ["Variant store", "Long-tail images evicted from edges", "Storage for every variant ever requested"],
      ["Normalised Accept in the key", "Serving AVIF/WebP to browsers", "Edge logic to maintain"],
      ["Size buckets + signed URLs", "Public transform endpoints", "Less flexibility for clients"],
    ],
    questions: [
      "Design the URL for an image variant and explain each part.",
      "Why use an origin shield if you already have a CDN?",
      "Pre-generate sizes or transform on demand? When each?",
      "How do you serve AVIF to browsers that support it without breaking others?",
      "A user changes their avatar and friends still see the old one. Why, and how should it work?",
      "Someone requests random widths and your transform service falls over. Fix it.",
      "What's a decompression bomb and how do you defend against it?",
      "Your image egress bill is too high. Where do you look first?",
      "How do you delete an image everywhere?",
    ],
    staff: [
      "Designs URLs as the cache key: versioned, immutable, parameter-restricted and signed.",
      "Layers caches (edge, shield with coalescing, variant store) and reasons about the hit ratio at each.",
      "Normalises content negotiation before it reaches the cache key.",
      "Treats image decoding as untrusted input: pixel limits, sandboxing, real type checks.",
      "Optimises bytes (responsive sizes, modern formats) as the main cost and latency lever.",
    ],
  },
];
