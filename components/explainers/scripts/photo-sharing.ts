import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A photo-sharing app from zero: direct uploads, an async processing pipeline, publishing only when every
 * size exists, idempotent posts, stripping EXIF location, sharded like counters, and deleting from the CDN.
 */

const intro = introScene(
  "Photo Sharing",
  "upload, process, publish",
  "Direct upload · async pipeline · counters · deletes",
  "📸 🖼️ ❤️ 🗑️",
  [
    [0.4, "A photo-sharing app, explained from zero in about three minutes."],
    [5, "Millions of uploads a day, each one shown in five sizes, to people all over the world."],
  ],
);

const pipeline: Scene = {
  id: "pipeline",
  title: "The upload pipeline",
  dur: 30,
  actors: [
    box("u", 40, 200, 180, 100, "📱 App", { size: 26, tone: "ghost", keys: enter(0.3) }),
    box("s", 300, 200, 220, 100, "Object store", { size: 24, sub: "original", tone: "info", keys: enter(3) }),
    box("q", 600, 200, 200, 100, "Queue", { size: 26, tone: "warn", keys: enter(8) }),
    box("w", 880, 200, 300, 100, "Resize workers", { size: 24, sub: "5 sizes · WebP/AVIF", tone: "ok", keys: enter(12) }),
    arrow("a1", 220, 250, 300, 250, { keys: drawIn(3.5) }),
    arrow("a2", 520, 250, 600, 250, { keys: drawIn(8.5) }),
    arrow("a3", 800, 250, 880, 250, { keys: drawIn(12.5) }),
    chip("bad", 40, 380, 700, "resizing inside the request: times out on spikes", "bad", { size: 21, keys: enter(18) }),
    chip("ok", 40, 460, 700, "a queue absorbs the spike; workers autoscale", "ok", { size: 21, keys: enter(23) }),
  ],
  say: [
    [0.3, "The app uploads the original photo straight to the object store, using a presigned URL."],
    [8, "Then it drops a job on a queue."],
    [12, "Workers pick jobs up and make every size and format the app needs."],
    [18, "Doing that work inside the upload request falls over on the first big spike, like New Year's Eve."],
    [23, "With a queue in between, the spike just waits a little, and the workers scale out."],
  ],
};

const publish: Scene = {
  id: "publish",
  title: "Publish when ready",
  dur: 28,
  actors: [
    chip("e", 60, 70, 640, "post visible before thumbnails exist → broken images", "bad", { size: 21, keys: enter(0.3) }),
    chip("st", 60, 160, 640, "status: processing → ready, then fan out", "ok", { size: 21, keys: enter(6) }),
    chip("d", 60, 280, 640, "app retries the upload: two identical posts", "bad", { size: 21, keys: enter(12) }),
    chip("ik", 60, 370, 640, "idempotency key per post: the retry is a no-op", "ok", { size: 21, keys: enter(18) }),
    para("n", 760, 90, 460, "The author sees a placeholder; followers see nothing until it's ready.", 22, { tone: "ghost", keys: enter(8) }),
  ],
  say: [
    [0.3, "If the post becomes visible before its thumbnails exist, followers see broken images."],
    [6, "So a post has a status. It moves from processing to ready, and only then is it fanned out to feeds."],
    [12, "Mobile apps retry on bad networks, and a naive server creates the same post twice."],
    [18, "Give each post an idempotency key from the app. The retry finds the existing post and does nothing."],
  ],
};

const privacy: Scene = {
  id: "privacy",
  title: "Privacy and safety",
  dur: 24,
  actors: [
    chip("x", 60, 70, 640, "EXIF metadata holds the exact GPS location", "bad", { size: 21, keys: enter(0.3) }),
    chip("s", 60, 160, 640, "strip it when generating every served size", "ok", { size: 21, keys: enter(6) }),
    chip("m", 60, 280, 640, "moderation runs before the post is public", "ok", { size: 21, keys: enter(12) }),
    para("n", 760, 90, 460, "Never serve the original file itself.", 23, { tone: "warn", keys: enter(8) }),
  ],
  say: [
    [0.3, "Photos carry hidden EXIF metadata, often including the exact place they were taken."],
    [6, "Strip it in the pipeline, and never serve the original file to anyone else."],
    [12, "Automated moderation also runs in the pipeline, before a post goes public, not after people report it."],
  ],
};

const likes: Scene = {
  id: "likes",
  title: "Hot counters",
  dur: 26,
  actors: [
    chip("h", 60, 70, 640, "celebrity post: 50,000 likes per second on one row", "bad", { size: 21, keys: enter(0.3) }),
    ...Array.from({ length: 8 }, (_, k) => box(`c${k}`, 60 + k * 100, 180, 86, 70, "+n", { size: 20, tone: "info", keys: enter(6 + k * 0.2) })),
    chip("s", 60, 290, 640, "shard the counter; sum shards on read", "ok", { size: 21, keys: enter(8) }),
    chip("a", 60, 380, 640, "show 1.2M: nobody needs the exact number", "ok", { size: 21, keys: enter(15) }),
  ],
  say: [
    [0.3, "A celebrity post can get fifty thousand likes a second. One counter row can't take that many updates."],
    [6, "Split the counter into many shards. Each like adds to a random shard, and reads add the shards up."],
    [15, "And round the number on screen. One point two million is exactly what people need."],
  ],
};

const cost: Scene = {
  id: "cost",
  title: "Storage and deletes",
  dur: 26,
  actors: [
    chip("t", 60, 70, 640, "old photos are rarely viewed", "info", { size: 21, keys: enter(0.3) }),
    chip("c", 60, 160, 640, "move originals to cold storage after 30 days", "ok", { size: 21, keys: enter(5) }),
    chip("d", 60, 280, 640, "deleted post still served by the CDN", "bad", { size: 21, keys: enter(11) }),
    chip("p", 60, 370, 640, "delete all sizes + purge CDN + tombstone feeds", "ok", { size: 21, keys: [...enter(17), at(17, { glow: true })] }),
  ],
  say: [
    [0.3, "Most photos are viewed in their first few days, then hardly ever."],
    [5, "Move originals to colder, cheaper storage after a month. That's most of the bill."],
    [11, "Deletes are harder than they look. A deleted post can keep being served from CDN caches."],
    [17, "A real delete removes every size, purges the CDN, and removes the post from feeds."],
  ],
};

const recap = recapScene(
  [
    "**Direct upload**, then a queue and workers",
    "Publish only when **every size is ready**",
    "**Idempotency keys** stop duplicate posts",
    "Strip **EXIF**; moderate before public",
    "**Sharded counters**; cold storage; real deletes",
  ],
  [
    "Upload directly, then process with a queue and workers.",
    "Publish only when every size is ready.",
    "Use idempotency keys so retries don't duplicate posts.",
    "Strip location data, and moderate before going public.",
    "Shard hot counters, move old photos to cold storage, and delete for real.",
  ],
  "Now open the photo-sharing playground in this lesson, and try resizing inside the request on New Year's Eve.",
);

const spec: ExplainerSpec = {
  slug: "photo-sharing",
  title: "Photo Sharing",
  subtitle: "upload, process, publish",
  scenes: [intro, pipeline, publish, privacy, likes, cost, recap],
};

export default spec;
