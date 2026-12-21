import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Large blobs, explained from zero: why bytes shouldn't flow through app servers, presigned URLs,
 * multipart/resumable uploads, keeping metadata and storage consistent (pending → uploaded via the
 * storage event), async processing, and serving through a CDN with signed URLs and range requests.
 */

const intro = introScene(
  "Large Blobs",
  "keep the bytes off your servers",
  "Presigned URLs · multipart uploads · metadata · CDN",
  "🎞️ 🖼️ 📁 ☁️",
  [
    [0.4, "Handling large files, explained from zero in about three minutes."],
    [4.5, "Videos, photos, documents: gigabytes that your app servers should never have to carry."],
  ],
);

const why: Scene = {
  id: "why",
  title: "Don't proxy the bytes",
  dur: 26,
  actors: [
    emo("u", 60, 180, "🙋", 50, { keys: enter(0.3) }),
    arrow("a1", 150, 210, 334, 210, { text: "2 GB", tone: "bad", keys: drawIn(1) }),
    box("app", 340, 150, 280, 120, "App server", { size: 28, sub: "busy for 10 minutes", tone: "bad", keys: enter(1.3) }),
    arrow("a2", 626, 210, 794, 210, { text: "2 GB again", tone: "bad", keys: drawIn(4) }),
    box("s3", 800, 150, 300, 120, "Object storage", { size: 26, tone: "a", keys: enter(4.3) }),
    para("p", 60, 330, 1160, "Every upload ties up a server, doubles the traffic, and dies with a deploy.", 25, { tone: "bad", keys: enter(9) }),
  ],
  say: [
    [0.3, "The naive way sends a two gigabyte video to your app server…"],
    [4, "…which then sends it again to object storage."],
    [9, "Every upload ties up a server for minutes, doubles the traffic, and fails if that server is restarted."],
  ],
};

const presigned: Scene = {
  id: "presigned",
  title: "Presigned URLs",
  dur: 36,
  actors: [
    emo("u", 60, 220, "🙋", 50, { keys: enter(0.3) }),
    box("api", 420, 80, 300, 100, "API", { size: 28, sub: "tiny request", tone: "info", keys: enter(0.5) }),
    arrow("a1", 150, 190, 414, 100, { text: "1 · may I upload?", keys: drawIn(1) }),
    arrow("a2", 414, 150, 150, 250, { tone: "ok", text: "2 · signed URL, 15 min", keys: drawIn(6) }),
    box("s3", 820, 260, 360, 110, "Object storage", { size: 28, sub: "S3, GCS", tone: "a", keys: enter(11) }),
    arrow("a3", 150, 300, 814, 310, { tone: "ok", text: "3 · upload directly", keys: drawIn(11) }),
    para("p", 60, 440, 1160, "The URL allows **one** upload, to **one** key, for **a few minutes**. Your servers never see the bytes.", 24, { keys: enter(18) }),
  ],
  say: [
    [0.3, "Instead, the client asks your API for permission to upload."],
    [6, "The API replies with a presigned URL: a link signed with your storage credentials, valid for a few minutes."],
    [11, "The client uploads straight to object storage with it."],
    [18, "The URL allows one upload, to one key, for a short time, and your servers never touch the bytes."],
  ],
};

const multipart: Scene = {
  id: "multipart",
  title: "Big files: upload in parts",
  dur: 30,
  actors: [
    ...[0, 1, 2, 3, 4, 5].map((k): Actor =>
      chip(`p${k}`, 60 + k * 190, 120, 170, `part ${k + 1}`, "ok", {
        size: 22,
        keys: [...enter(0.5 + k * 0.3), ...(k === 3 ? [at(6, { tone: "bad" as Tone, text: "part 4 ✗" }), at(11, { tone: "ok" as Tone, text: "part 4 ↻" })] : [])],
      }),
    ),
    para("a", 60, 230, 1160, "Split into 5–100 MB parts, sent **in parallel**.", 25, { keys: enter(2) }),
    para("b", 60, 310, 1160, "Wi-Fi drops? Retry **only the failed part**, not the whole file.", 25, { tone: "ok", keys: enter(6) }),
  ],
  say: [
    [0.3, "For big files, split the upload into parts of five to a hundred megabytes."],
    [2, "Parts upload in parallel, which is faster."],
    [6, "And if the network drops during part four, only part four is sent again. The other parts are already safe."],
  ],
};

const STATES: [string, Tone][] = [
  ["PENDING", "warn"],
  ["UPLOADED", "info"],
  ["PROCESSED", "ok"],
];
const meta: Scene = {
  id: "meta",
  title: "Keep the database honest",
  dur: 36,
  actors: [
    ...STATES.map(([s, tone], k): Actor => chip(`s${k}`, 60 + k * 400, 110, 340, s, tone, { size: 24, keys: enter(0.5 + k * 6) })),
    ...[0, 1].map((k): Actor => arrow(`a${k}`, 406 + k * 400, 136, 454 + k * 400, 136, { keys: drawIn(6 + k * 6, 0.2) })),
    para("p1", 60, 210, 1160, "Mark **uploaded** when storage's own event says the file arrived, not when the client claims it did.", 24, { keys: enter(7) }),
    para("p2", 60, 300, 1160, "Thumbnails, transcoding and virus scans run **after**, off that same event.", 24, { keys: enter(13) }),
    para("p3", 60, 390, 1160, "Old PENDING rows with no file get cleaned up by a sweeper.", 23, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "Your database still needs a row for every file. It starts as pending when the URL is handed out."],
    [7, "It becomes uploaded when object storage itself sends an event saying the file arrived. Don't just trust the client."],
    [13, "That same event kicks off the slow work: thumbnails, video transcoding, virus scans."],
    [22, "And a sweeper cleans up pending rows whose upload never happened."],
  ],
};

const serve: Scene = {
  id: "serve",
  title: "Serving downloads",
  dur: 30,
  actors: [
    box("cdn", 60, 110, 360, 120, "CDN", { size: 32, sub: "close to every viewer", tone: "ok", keys: enter(0.3) }),
    para("c1", 460, 120, 760, "**Signed URLs** for private files: valid for minutes, for one viewer.", 24, { keys: enter(3) }),
    code("r", 460, 220, 760, 56, "Range: bytes=5000000-  → jump to minute 12", { size: 21, keys: enter(9) }),
    para("h", 60, 330, 1160, "Name files by their **content hash**: identical uploads are stored once and cached forever.", 24, { keys: enter(16) }),
  ],
  say: [
    [0.3, "For downloads, serve files from a CDN, close to every viewer."],
    [3, "Private files get signed URLs that work for a few minutes, for one viewer."],
    [9, "Range requests let a video player jump to minute twelve without downloading the start."],
    [16, "And naming files by a hash of their content means identical uploads are stored once and can be cached forever."],
  ],
};

const recap = recapScene(
  [
    "**Presigned URLs**: clients upload straight to storage",
    "**Multipart** uploads, retry only failed parts",
    "Metadata states, confirmed by the **storage event**",
    "Serve through a **CDN**, signed URLs, range requests",
  ],
  [
    "Hand out presigned URLs, so clients upload straight to storage.",
    "Upload big files in parts, and retry only the parts that failed.",
    "Track each file's state, confirmed by storage's own event.",
    "And serve through a CDN, with signed URLs and range requests.",
  ],
  "Now try the practice questions at the end of this lesson, starting with resumable uploads.",
);

const spec: ExplainerSpec = {
  slug: "large-blobs",
  title: "Large Blobs",
  subtitle: "Keep the bytes off your servers",
  scenes: [intro, why, presigned, multipart, meta, serve, recap],
};

export default spec;
