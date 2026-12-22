import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * File storage and sync, explained from zero: blocks straight to blob storage, metadata in a
 * database, content-defined chunking so an edit re-sends one block, dedup by hash, a per-namespace
 * journal with cursors and long-poll, conflicted copies, and safe garbage collection.
 */

const intro = introScene(
  "File Storage & Sync",
  "store once, sync everywhere",
  "Blocks · chunking · dedup · journals · conflicts",
  "📁 💻 📱 🔄",
  [
    [0.4, "Designing file sync like Dropbox or Google Drive, explained from zero in about three minutes."],
    [5, "Save a file on your laptop, and it appears on your phone a moment later."],
  ],
);

const split: Scene = {
  id: "split",
  title: "Bytes and metadata, apart",
  dur: 32,
  actors: [
    emo("l", 60, 120, "💻", 56, { keys: enter(0.3) }),
    box("blob", 860, 50, 360, 110, "Blob storage", { size: 28, sub: "blocks, by hash", tone: "ok", keys: enter(3) }),
    arrow("a1", 140, 130, 854, 105, { text: "file in 4 MB blocks, direct", keys: drawIn(3.3) }),
    box("meta", 860, 220, 360, 110, "Metadata DB", { size: 28, sub: "name → list of hashes", tone: "info", keys: enter(9) }),
    arrow("a2", 140, 170, 854, 275, { text: "commit: report.pdf = [h1, h2, h3]", keys: drawIn(9.3) }),
    para("p", 60, 390, 1160, "Big bytes never pass through your API servers. The commit is tiny.", 25, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "Split the problem in two."],
    [3, "The file's bytes go in blocks of a few megabytes, straight to blob storage, each named by the hash of its content."],
    [9, "Then a small commit tells the metadata database: report dot pdf is now this list of block hashes."],
    [16, "The heavy bytes never pass through your API servers, and the commit is tiny."],
  ],
};

const chunking: Scene = {
  id: "chunking",
  title: "Chunking that survives an insert",
  dur: 40,
  actors: [
    para("f", 60, 60, 1160, "**Fixed-size** blocks: insert one line at the top…", 25, { keys: enter(0.3) }),
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      chip(`f${k}`, 60 + k * 230, 120, 200, `block ${k + 1}`, "ok", { size: 20, keys: [...enter(1 + k * 0.15), at(5, { tone: "bad" as Tone, text: `block ${k + 1} changed` })] }),
    ),
    para("fx", 60, 190, 1160, "…every boundary shifts. All 5 blocks are re-sent.", 24, { tone: "bad", keys: enter(5) }),
    para("c", 60, 290, 1160, "**Content-defined** blocks cut where the content says (a rolling hash):", 25, { keys: enter(13) }),
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      chip(`c${k}`, 60 + k * 230, 350, 200, k === 0 ? "block 1 changed" : `block ${k + 1}`, k === 0 ? "warn" : "ok", { size: 20, keys: enter(18 + k * 0.15) }),
    ),
    para("cx", 60, 420, 1160, "Only the first block changes. The rest already exist, so they're never re-sent.", 24, { tone: "ok", keys: enter(22) }),
  ],
  say: [
    [0.3, "How you cut blocks matters. With fixed-size blocks, insert one line at the top of a file…"],
    [5, "…and every boundary shifts. Every block looks new, and the whole file is uploaded again."],
    [13, "Content-defined chunking instead cuts where a rolling hash of the content hits a pattern."],
    [18, "Insert a line, and only the block around it changes."],
    [22, "Every other block has the same hash as before, so it's never sent again. That's delta sync almost for free."],
  ],
};

const dedup: Scene = {
  id: "dedup",
  title: "Dedup by hash",
  dur: 24,
  actors: [
    chip("q", 60, 80, 620, "Upload h7? Server: already have it", "ok", { size: 22, keys: enter(0.3) }),
    para("p1", 60, 180, 1160, "The same block, from any file or any user, is stored **once**.", 25, { keys: enter(5) }),
    para("p2", 60, 270, 1160, "A 2 GB video someone forwarded to 50 colleagues? One copy of its blocks.", 25, { tone: "ghost", keys: enter(11) }),
  ],
  say: [
    [0.3, "Before uploading a block, the client asks: do you already have this hash? Often the answer is yes."],
    [5, "The same block, from any file, is stored only once."],
    [11, "So a video copied into fifty shared folders still takes the space of one."],
  ],
};

const sync: Scene = {
  id: "sync",
  title: "Journals and cursors",
  dur: 36,
  actors: [
    box("j", 60, 60, 520, 120, "Journal for one namespace", { size: 26, sub: "… 1041 · 1042 · 1043", tone: "info", keys: enter(0.3) }),
    emo("ph", 700, 70, "📱", 50, { keys: enter(5) }),
    chip("cur", 800, 80, 420, "cursor = 1041", "warn", { size: 22, keys: [...enter(5), at(16, { text: "cursor = 1043", tone: "ok" as Tone })] }),
    arrow("lp", 694, 170, 586, 140, { keys: drawIn(9) }),
    chip("lpq", 700, 150, 520, "long-poll: anything after 1041?", "info", { size: 20, keys: enter(9) }),
    para("p1", 60, 250, 1160, "Each change is appended to a journal. A device remembers the last entry it applied.", 25, { keys: enter(3) }),
    para("p2", 60, 340, 1160, "A held-open request returns the moment something changes, with just the new entries.", 25, { tone: "ok", keys: enter(12) }),
    para("p3", 60, 430, 1160, "Offline for a week? Same request, more entries.", 24, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "How does the phone find out? Every change in a folder tree, called a namespace, is appended to its journal."],
    [5, "Each device keeps a cursor: the last journal entry it applied."],
    [9, "It holds a long-poll open: tell me anything after ten forty-one."],
    [12, "The moment something changes, the request returns with just the new entries."],
    [16, "The phone applies them, fetches any missing blocks, and moves its cursor."],
    [22, "Offline for a week? The same request simply returns more entries."],
  ],
};

const conflict: Scene = {
  id: "conflict",
  title: "Conflicts, and GC",
  dur: 34,
  actors: [
    chip("a", 60, 70, 560, "Laptop (offline) edits v5 → v6", "a", { size: 21, keys: enter(0.3) }),
    chip("b", 660, 70, 560, "Phone edits v5 → v6 first", "b", { size: 21, keys: enter(2) }),
    chip("r", 60, 150, 1160, "report.pdf   +   report (Ana's laptop's conflicted copy).pdf", "warn", { size: 21, keys: enter(7) }),
    para("p1", 60, 240, 1160, "Each commit says which version it was based on. A stale base keeps **both**; nobody's edit is lost.", 24, {
      keys: enter(11),
    }),
    para("p2", 60, 350, 1160, "Garbage collection deletes a block only after **no commit uses it** and a grace period has passed, so an upload in flight is safe.", 24, {
      tone: "ghost",
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "Now the laptop edits a file offline…"],
    [2, "…while the phone edits the same file and syncs first."],
    [7, "When the laptop comes back, its commit says: I'm based on version five. But the file is already at six."],
    [11, "So rather than overwrite, the server keeps both, as a conflicted copy. Nobody's edit is lost."],
    [20, "And deleting blocks is careful: only once no commit refers to them, and after a grace period, so a block from an upload still in flight is never removed."],
  ],
};

const recap = recapScene(
  [
    "**Blocks** to blob storage, a tiny metadata commit",
    "**Content-defined** chunking: an insert re-sends one block",
    "**Dedup** by hash, once across everyone",
    "Per-namespace **journal**, cursors, long-poll",
    "**Conflicted copies**; careful garbage collection",
  ],
  [
    "Blocks go to blob storage, and a tiny commit goes to metadata.",
    "Content-defined chunking means an insert re-sends one block.",
    "Blocks are deduplicated by hash, once across everyone.",
    "A journal per namespace, with cursors and long-polling.",
    "Conflicted copies instead of lost edits, and careful garbage collection.",
  ],
  "Now open the file sync playground in this lesson, and insert a line at the top with fixed-size blocks.",
);

const spec: ExplainerSpec = {
  slug: "dropbox",
  title: "File Storage & Sync",
  subtitle: "Store once, sync everywhere",
  scenes: [intro, split, chunking, dedup, sync, conflict, recap],
};

export default spec;
