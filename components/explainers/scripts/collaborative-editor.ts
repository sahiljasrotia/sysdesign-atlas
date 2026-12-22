import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A collaborative editor, explained from zero: why saving whole documents loses edits, operations
 * instead of documents, operational transformation, CRDTs with unique ids, one session server per
 * document, an op log with snapshots, offline editing, and presence.
 */

const intro = introScene(
  "Collaborative Editor",
  "everyone types, every screen agrees",
  "Operations · OT · CRDTs · session servers · offline",
  "📝 👩‍💻 👨‍💻 🔄",
  [
    [0.4, "Designing a collaborative editor like Google Docs, explained from zero in about three minutes."],
    [5, "Many people typing in one document, and every screen ending up the same."],
  ],
);

const whole: Scene = {
  id: "whole",
  title: "Saving whole documents loses edits",
  dur: 28,
  actors: [
    emo("a", 60, 90, "👩‍💻", 50, { keys: enter(0.3) }),
    emo("b", 60, 220, "👨‍💻", 50, { keys: enter(0.3) }),
    chip("ea", 160, 100, 460, "adds a title, saves the doc", "info", { size: 21, keys: enter(2) }),
    chip("eb", 160, 230, 460, "fixes a typo, saves the doc", "info", { size: 21, keys: enter(4) }),
    box("d", 760, 130, 440, 120, "Saved document", { size: 26, sub: "only Ben's version", tone: "bad", keys: enter(7) }),
    arrow("x1", 626, 126, 754, 170, { keys: drawIn(7) }),
    arrow("x2", 626, 256, 754, 210, { keys: drawIn(7.3) }),
    para("p", 60, 360, 1160, "Last save wins, and Ana's title is gone. So send **operations**, not documents: \"insert 'Plan' at 0\".", 25, {
      keys: enter(13),
    }),
  ],
  say: [
    [0.3, "Ana and Ben edit the same document."],
    [2, "Ana adds a title and saves the whole document."],
    [4, "Ben fixes a typo and saves his whole copy a moment later."],
    [7, "The last save wins, and Ana's title silently disappears. Locking the document would stop that, but then only one person could type."],
    [13, "So instead of whole documents, clients send small operations, like insert Plan at position zero."],
  ],
};

const ot: Scene = {
  id: "ot",
  title: "Operational transformation",
  dur: 40,
  actors: [
    code("doc", 60, 60, 340, 60, '"cat"', { size: 26, keys: enter(0.3) }),
    chip("oa", 460, 60, 360, "Ana: insert 'h' at 0", "a", { size: 21, keys: enter(2) }),
    chip("ob", 860, 60, 360, "Ben: delete at 2 ('t')", "b", { size: 21, keys: enter(3) }),
    para("w", 60, 160, 1160, "Apply both as sent: \"hcat\" → delete at 2 removes the **'a'**. Wrong.", 25, { tone: "bad", keys: [...enter(8), ...exit(17.6)] }),
    para("r", 60, 160, 1160, "Transform: Ana's insert came first and is before it, so Ben's delete moves to **position 3**.", 25, {
      tone: "ok",
      keys: enter(18),
    }),
    code("res", 60, 260, 340, 60, '"hca"', { size: 26, keys: enter(25) }),
    para("p", 440, 266, 780, "Every screen ends on the same text.", 25, { tone: "ok", keys: enter(25) }),
    para("p2", 60, 370, 1160, "A central server orders the operations and transforms each one against what came before.", 24, {
      tone: "ghost",
      keys: enter(30),
    }),
  ],
  say: [
    [0.3, "But operations collide too. The text is cat."],
    [2, "Ana inserts h at position zero."],
    [3, "At the same moment, Ben deletes position two, the t."],
    [8, "If the server applies both as sent, Ana's insert shifts everything, and Ben's delete removes the a instead. Wrong."],
    [18, "So the server transforms Ben's operation. Ana's insert landed before position two, so his delete moves to position three."],
    [25, "Now every screen ends with the same text."],
    [30, "That's operational transformation: one server puts operations in order, and adjusts each one against the ones before it."],
  ],
};

const crdt: Scene = {
  id: "crdt",
  title: "CRDTs: unique ids instead",
  dur: 30,
  actors: [
    ...(["c·a1", "a·a2", "t·a3"] as const).map((c, k): Actor =>
      chip(`c${k}`, 60 + k * 170, 80, 150, c, "info", { size: 22, keys: enter(0.5 + k * 0.2) }),
    ),
    chip("h", 580, 80, 280, "h·b1, before a1", "ok", { size: 22, keys: enter(6) }),
    para("p1", 60, 190, 1160, "Each character has its own id. \"Insert after a1\" or \"delete a3\" means the same thing on every copy.", 25, {
      keys: enter(10),
    }),
    para("p2", 60, 290, 1160, "No transforming, no central order needed, so copies can even merge **peer to peer** or after offline.", 25, {
      tone: "ok",
      keys: enter(17),
    }),
    para("p3", 60, 390, 1160, "The price: extra metadata for every character, and deleted ones linger as tombstones.", 24, {
      tone: "ghost",
      keys: enter(23),
    }),
  ],
  say: [
    [0.3, "The other approach is a CRDT. Every character gets a unique id, not a position."],
    [6, "So Ana's insert says: put h before a one."],
    [10, "Ids never shift. Insert after a one, or delete a three, mean the same thing on every copy."],
    [17, "No transformation and no central ordering, so copies can merge in any order, even after being offline."],
    [23, "The price is extra metadata for every character, and deleted characters linger as tombstones."],
  ],
};

const session: Scene = {
  id: "session",
  title: "One session server per document",
  dur: 34,
  actors: [
    emo("u", 50, 120, "👩‍💻👨‍💻🧑‍💻", 40, { w: 200, keys: enter(0.3) }),
    box("gw", 300, 90, 260, 110, "Gateway", { size: 28, sub: "route by doc id", tone: "info", keys: enter(2) }),
    box("ss", 660, 90, 280, 110, "Session server", { size: 26, sub: "owns doc 77", tone: "ok", keys: enter(5) }),
    box("log", 1010, 90, 210, 110, "Op log", { size: 28, sub: "+ snapshots", tone: "info", keys: enter(11) }),
    arrow("a1", 256, 145, 294, 145, { keys: drawIn(2.3) }),
    arrow("a2", 566, 145, 654, 145, { keys: drawIn(5.3) }),
    arrow("a3", 946, 145, 1004, 145, { keys: drawIn(11.3) }),
    para("p1", 50, 260, 1170, "Everyone on doc 77 reaches the **same** server, which orders their edits in memory.", 25, { keys: enter(7) }),
    para("p2", 50, 350, 1170, "Each op is appended to a durable log before it's acknowledged. A snapshot every few hundred ops makes loading fast.", 24, {
      keys: enter(15),
    }),
    para("p3", 50, 460, 1170, "Server dies? Another one takes over doc 77 and replays the log.", 24, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "Who does the ordering? Every editor of a document connects through a gateway…"],
    [5, "…that routes them by document id to one session server, the owner of that document."],
    [7, "Everyone on document seventy-seven reaches the same server, which orders their edits in memory."],
    [11, "Each operation is appended to a durable log before it's acknowledged."],
    [15, "And every few hundred operations, a snapshot is saved, so opening a three-year-old document doesn't replay its whole history."],
    [24, "If that server dies, another takes over document seventy-seven and replays the log from the last snapshot."],
  ],
};

const offline: Scene = {
  id: "offline",
  title: "Offline and presence",
  dur: 30,
  actors: [
    emo("t", 60, 80, "🚆", 50, { keys: enter(0.3) }),
    chip("q", 160, 90, 520, "40 edits queued, based on version 120", "warn", {
      size: 21,
      keys: [...enter(0.5), at(7, { text: "sent, transformed, merged", tone: "ok" as Tone })],
    }),
    para("p1", 60, 190, 1160, "Edits made offline are kept with the version they were based on, then merged on reconnect.", 25, { keys: enter(3) }),
    chip("cur", 60, 290, 520, "Ben's cursor · line 4", "b", { size: 21, keys: enter(13) }),
    para("p2", 60, 380, 1160, "Cursors are **presence**: sent often, kept in memory only, never in the database.", 25, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "On a train with no signal, edits keep working locally."],
    [3, "They're queued along with the version they were based on."],
    [7, "On reconnect, they're sent, transformed against everything that happened meanwhile, and merged."],
    [13, "Then there are cursors and selections, which change many times a second."],
    [16, "That's presence. It is broadcast and kept in memory only. Writing cursors to the database would melt it."],
  ],
};

const recap = recapScene(
  [
    "Send **operations**, never whole documents",
    "**OT**: a server orders and transforms ops",
    "**CRDTs**: unique ids, merge in any order",
    "One **session server** per doc; op log + snapshots",
    "Offline edits merge; **presence** stays in memory",
  ],
  [
    "Send operations, never whole documents.",
    "With OT, a server orders and transforms operations.",
    "With CRDTs, unique ids let copies merge in any order.",
    "One session server per document, with an op log and snapshots.",
    "Offline edits merge on reconnect, and presence stays in memory.",
  ],
  "Now open the collaboration playground in this lesson, and try operations without transformation.",
);

const spec: ExplainerSpec = {
  slug: "collaborative-editor",
  title: "Collaborative Editor",
  subtitle: "Everyone types, every screen agrees",
  scenes: [intro, whole, ot, crdt, session, offline, recap],
};

export default spec;
