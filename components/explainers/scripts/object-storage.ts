import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Object storage like S3, from zero: metadata separate from data, presigned direct uploads, erasure coding
 * instead of 3 copies, consistent listing, and keeping durability through disk failures.
 */

const intro = introScene(
  "Object Storage",
  "how an S3-style store works",
  "Metadata · data nodes · erasure coding · durability",
  "🪣 📦 🧩 🛡️",
  [
    [0.4, "Object storage, explained from zero in about three minutes."],
    [5, "Trillions of files, any size, and you almost never lose one."],
  ],
);

const split: Scene = {
  id: "split",
  title: "Metadata vs data",
  dur: 28,
  actors: [
    box("c", 60, 200, 220, 100, "Client", { tone: "ghost", keys: enter(0.3) }),
    box("m", 460, 80, 340, 110, "Metadata service", { size: 26, sub: "bucket/key → where the bytes are", tone: "info", keys: enter(4) }),
    box("d", 460, 300, 340, 110, "Data nodes", { size: 26, sub: "dumb, huge disks", tone: "ok", keys: enter(10) }),
    arrow("a1", 280, 230, 460, 140, { keys: drawIn(5) }),
    arrow("a2", 280, 270, 460, 350, { keys: drawIn(11) }),
    para("p", 860, 100, 360, "Small, strongly consistent, **indexed by key**.", 22, { keys: enter(6) }),
    para("q", 860, 320, 360, "Petabytes of **immutable chunks**.", 22, { tone: "ok", keys: enter(12) }),
    para("r", 60, 470, 1160, "Keep the two apart: they scale in completely different ways.", 23, { tone: "ghost", keys: enter(19) }),
  ],
  say: [
    [0.3, "The core idea is to split an object store into two very different parts."],
    [4, "A metadata service maps each bucket and key to where its bytes live. It's small, indexed, and strongly consistent."],
    [10, "The bytes themselves sit on data nodes: big disks holding immutable chunks."],
    [19, "Keeping them apart matters, because metadata needs fast lookups and data needs cheap capacity."],
  ],
};

const upload: Scene = {
  id: "upload",
  title: "Uploads",
  dur: 28,
  actors: [
    chip("bad", 60, 70, 620, "proxying 5 GB through the API servers", "bad", { size: 21, keys: [...enter(0.3), at(7, { strike: true })] }),
    chip("ps", 60, 160, 620, "presigned URL: upload straight to storage", "ok", { size: 21, keys: enter(7) }),
    chip("mp", 60, 250, 620, "multipart: 100 MB parts, in parallel, resumable", "info", { size: 21, keys: enter(13) }),
    chip("cm", 60, 340, 620, "commit metadata only after every part is safe", "ok", { size: 21, keys: enter(20) }),
    para("n", 740, 90, 480, "A failed part is retried on its own; the rest stay uploaded.", 22, { tone: "ghost", keys: enter(15) }),
  ],
  say: [
    [0.3, "Don't stream big uploads through your own API servers. They become the bottleneck."],
    [7, "Instead, hand the client a presigned URL, a short-lived signed permission to write one key directly to storage."],
    [13, "Large files go up in parts, in parallel. If one part fails, only that part is retried."],
    [20, "The object appears only when all parts are durable and the metadata entry is committed."],
  ],
};

const ec: Scene = {
  id: "ec",
  title: "Erasure coding",
  dur: 30,
  actors: [
    chip("r3", 60, 70, 560, "3 full copies: 200% extra disk", "warn", { size: 22, keys: enter(0.3) }),
    ...Array.from({ length: 6 }, (_, k) => box(`d${k}`, 60 + k * 150, 170, 130, 90, `D${k + 1}`, { size: 24, tone: "info", keys: enter(6 + k * 0.3) })),
    box("p0", 60, 290, 130, 90, "P1", { size: 24, tone: "ok", keys: enter(9) }),
    box("p1", 210, 290, 130, 90, "P2", { size: 24, tone: "ok", keys: enter(9.3) }),
    box("p2", 360, 290, 130, 90, "P3", { size: 24, tone: "ok", keys: enter(9.6) }),
    chip("rs", 560, 310, 600, "6 data + 3 parity: any 6 of 9 rebuild it", "ok", { size: 21, keys: enter(13) }),
    chip("cost", 60, 430, 560, "only 50% extra disk", "ok", { size: 22, keys: enter(19) }),
    para("t", 660, 430, 560, "Trade: reads of a lost chunk need 6 others. Hot data often stays replicated.", 21, { tone: "ghost", keys: enter(23) }),
  ],
  say: [
    [0.3, "Three full copies of everything is simple, but it triples your disk bill."],
    [6, "Erasure coding splits each object into six data pieces"],
    [9, "and computes three parity pieces from them."],
    [13, "Spread the nine pieces across different racks. Any six of them rebuild the object."],
    [19, "That survives three failures for only fifty percent extra disk."],
    [23, "The cost is repair work: rebuilding a lost piece means reading six others. Very hot data often stays replicated."],
  ],
};

const listing: Scene = {
  id: "listing",
  title: "Consistency and listing",
  dur: 26,
  actors: [
    code("k", 60, 70, 700, 160, "PUT photos/2026/a.jpg → metadata row\nGET photos/2026/a.jpg → latest version\nLIST photos/2026/ → range scan by prefix", { size: 21, keys: enter(0.3) }),
    chip("s", 820, 90, 400, "read-after-write", "ok", { size: 22, keys: enter(6) }),
    chip("h", 60, 290, 700, "hot prefix: one metadata shard overloaded", "bad", { size: 21, keys: enter(12) }),
    chip("f", 60, 380, 700, "split shards by key range as they grow", "ok", { size: 21, keys: enter(18) }),
  ],
  say: [
    [0.3, "Because metadata is a sorted, consistent index, a write is visible to the very next read, and listing is a range scan by prefix."],
    [6, "That's read-after-write consistency, which S3 now guarantees."],
    [12, "The danger is a hot prefix: millions of writes landing on one metadata shard."],
    [18, "So metadata shards split by key range as they grow, like any sorted database."],
  ],
};

const durable: Scene = {
  id: "durable",
  title: "Staying durable",
  dur: 26,
  actors: [
    chip("f", 60, 70, 620, "disks die every day at this scale", "warn", { size: 21, keys: enter(0.3) }),
    chip("s", 60, 160, 620, "scrubbers re-read chunks and check checksums", "info", { size: 21, keys: enter(5) }),
    chip("r", 60, 250, 620, "repair queue rebuilds missing pieces fast", "ok", { size: 21, keys: enter(11) }),
    chip("v", 60, 340, 620, "versioning + delete markers stop accidents", "ok", { size: 21, keys: enter(17) }),
    para("n", 740, 90, 480, "Durability is about **repairing faster** than things break.", 23, { keys: enter(13) }),
  ],
  say: [
    [0.3, "At this scale, disks fail every single day."],
    [5, "Background scrubbers keep re-reading chunks and comparing checksums, so silent corruption is found early."],
    [11, "A repair queue rebuilds missing pieces quickly. Durability is really a race: repair faster than things break."],
    [17, "And versioning keeps old versions, so an accidental delete or overwrite can be undone."],
  ],
};

const recap = recapScene(
  [
    "Split **metadata** from **data**",
    "Presigned, multipart **direct uploads**",
    "**Erasure coding**: 6 + 3 survives 3 losses",
    "Sorted metadata: **consistent reads and listing**",
    "Scrub, **repair fast**, keep versions",
  ],
  [
    "Split metadata from data.",
    "Upload directly to storage with presigned, multipart uploads.",
    "Use erasure coding: six plus three pieces survive three losses.",
    "Keep metadata sorted and consistent, for reads and listing.",
    "And scrub, repair quickly, and keep versions.",
  ],
  "Now open the object storage playground in this lesson, and try putting every fragment in one zone.",
);

const spec: ExplainerSpec = {
  slug: "object-storage",
  title: "Object Storage",
  subtitle: "how an S3-style store works",
  scenes: [intro, split, upload, ec, listing, durable, recap],
};

export default spec;
