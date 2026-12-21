import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Contention, explained from zero: the lost update, the atomic conditional update, optimistic vs
 * pessimistic locking, holds with a TTL for slow steps, and the extreme-hotspot tools (split the
 * row, single writer per key, waiting room), plus fencing for distributed locks.
 */

const intro = introScene(
  "Dealing with Contention",
  "many hands, one resource",
  "Lost updates · atomic writes · optimistic · pessimistic · hot rows",
  "🎟️ 🔒 ⚔️ 🧮",
  [
    [0.4, "Dealing with contention, explained from zero in about three minutes."],
    [4.5, "The last concert seat, the last item in stock, one bank balance: many requests, one thing to change."],
  ],
);

const lost: Scene = {
  id: "lost",
  title: "The lost update",
  dur: 34,
  actors: [
    emo("a", 60, 100, "🧑", 46, { keys: enter(0.3) }),
    emo("b", 60, 260, "👩", 46, { keys: enter(0.3) }),
    box("st", 820, 160, 380, 110, "stock: 1", { size: 30, tone: "ok", keys: [...enter(0.5), at(9, { text: "stock: 0", tone: "bad" as Tone, sub: "2 orders!" })] }),
    arrow("r1", 150, 125, 814, 195, { text: "read 1", keys: [...drawIn(2), ...exit(14)] }),
    arrow("r2", 150, 285, 814, 235, { text: "read 1", keys: [...drawIn(2.3), ...exit(14)] }),
    para("p", 60, 380, 1160, "Both see 1, both write 0. Two orders, one item: **oversold**.", 27, { tone: "bad", keys: enter(9) }),
    para("q", 60, 460, 1160, "The bug: checking in your code, then writing without a condition.", 24, { tone: "ghost", keys: enter(16) }),
  ],
  say: [
    [0.3, "Here is the classic bug. Two shoppers want the last item. Both read the stock at the same moment, and both see one."],
    [9, "Both write zero, and both orders go through. One item, sold twice."],
    [16, "The mistake is checking the condition in application code, then writing without any condition at all."],
  ],
};

const atomic: Scene = {
  id: "atomic",
  title: "Let the database decide",
  dur: 30,
  actors: [
    code("c", 60, 100, 1160, 70, "UPDATE stock SET qty = qty - 1 WHERE sku = $s AND qty > 0", { size: 24, keys: enter(0.3) }),
    chip("w", 60, 220, 420, "1 row changed → yours", "ok", { size: 24, keys: enter(6) }),
    chip("l", 520, 220, 420, "0 rows → sold out", "bad", { size: 24, keys: enter(8) }),
    para("p", 60, 330, 1160, "Check and write in **one** statement. With 1,000 units, exactly 1,000 orders succeed.", 26, { tone: "ok", keys: enter(13) }),
  ],
  say: [
    [0.3, "The simplest correct fix: put the condition inside the write. Take one off the stock, only if the stock is above zero."],
    [6, "The database runs it atomically. One row changed means you got it."],
    [8, "Zero rows means it is gone."],
    [13, "With a thousand units and a hundred thousand buyers, exactly a thousand orders succeed. No locks in your code at all."],
  ],
};

const locks: Scene = {
  id: "locks",
  title: "Optimistic or pessimistic",
  dur: 38,
  actors: [
    panel("o", 50, 80, 570, 360, "Optimistic", { tone: "info", keys: enter(0.3) }),
    code("oc", 80, 140, 510, 90, "UPDATE … SET …, version = 8\n WHERE id = $id AND version = 7", { size: 19, keys: enter(1) }),
    para("o1", 80, 260, 510, "Changed by someone else? 0 rows: **re-read and retry**.", 23, { keys: enter(4) }),
    para("o2", 80, 350, 510, "Best when conflicts are **rare**.", 23, { tone: "ok", keys: enter(9) }),
    panel("p", 660, 80, 570, 360, "Pessimistic", { tone: "warn", keys: enter(14) }),
    code("pc", 690, 140, 510, 90, "SELECT … FOR UPDATE\n-- others wait here", { size: 19, keys: enter(15) }),
    para("p1", 690, 260, 510, "Lock first, then change. No retries, but others queue.", 23, { keys: enter(18) }),
    para("p2", 690, 350, 510, "Best for **short**, busy sections. Never hold it across a payment call.", 23, { tone: "warn", keys: enter(23) }),
  ],
  say: [
    [0.3, "For changes that are more than one number, there are two styles. **Optimistic**: read a version number, and write only if the version hasn't changed."],
    [4, "If someone else changed the row first, zero rows match. Re-read, and try again."],
    [9, "That is ideal when conflicts are rare, because nobody waits."],
    [14, "**Pessimistic**: lock the row first, then change it. Anyone else waits their turn."],
    [18, "No retries, but requests queue up behind the lock."],
    [23, "Use it for short, busy sections, and never hold a lock while calling something slow, like a payment provider."],
  ],
};

const holds: Scene = {
  id: "holds",
  title: "Slow steps: hold, then confirm",
  dur: 30,
  actors: [
    chip("h", 60, 120, 340, "hold · 10 min", "warn", { size: 24, keys: enter(0.3) }),
    arrow("a1", 406, 146, 504, 146, { text: "pay", keys: drawIn(4, 0.3) }),
    chip("c", 510, 120, 340, "confirm if still held", "ok", { size: 22, keys: enter(4.3) }),
    arrow("a2", 856, 146, 954, 146, { tone: "ghost", keys: drawIn(9, 0.3) }),
    chip("r", 960, 120, 260, "or expires", "ghost", { size: 22, keys: enter(9.3) }),
    para("p", 60, 250, 1160, "The scarce item is locked only by a **short reservation**, never by the slow payment itself.", 26, { keys: enter(14) }),
  ],
  say: [
    [0.3, "When a step is slow, like paying, don't lock during it. Place a hold that expires, say ten minutes."],
    [4, "Pay, then confirm, but only if the hold is still yours."],
    [9, "If the buyer walks away, the hold simply expires."],
    [14, "The scarce item is protected by a short reservation, never by the slow payment itself."],
  ],
};

const HOT: [string, string, string][] = [
  ["🧩", "Split the row", "100 units as 10 rows of 10; pick one at random"],
  ["🚦", "One writer per key", "route every change for that item through one queue partition"],
  ["⏳", "Waiting room", "let people in at the rate the system can take"],
];
const hot: Scene = {
  id: "hot",
  title: "Extreme hotspots",
  dur: 34,
  actors: [
    para("i", 60, 90, 1160, "At 100K attempts a second on **one row**, even the atomic update queues up.", 25, { tone: "warn", keys: enter(0.3) }),
    ...HOT.flatMap(([e, name, d], k): Actor[] => [
      emo(`e${k}`, 60, 180 + k * 110, e, 44, { keys: enter(5 + k * 7) }),
      para(`n${k}`, 160, 180 + k * 110, 1060, `**${name}**: ${d}.`, 25, { keys: enter(5 + k * 7) }),
    ]),
  ],
  say: [
    [0.3, "At a hundred thousand attempts a second on one row, even the atomic update becomes a queue."],
    [5, "So split the row. A hundred units become ten rows of ten, and each buyer picks one at random."],
    [12, "Or send every change for one item through a single queue partition, so one worker applies them in order."],
    [19, "Or put a waiting room in front, letting people in at a rate the system can take."],
  ],
};

const recap = recapScene(
  [
    "Never check in code, then write blindly",
    "**Conditional update**: check and write in one statement",
    "**Optimistic** when conflicts are rare, **pessimistic** for short busy sections",
    "**Holds with expiry** around slow steps",
    "Split, serialise or queue **true hotspots**",
  ],
  [
    "Never check in code, then write blindly.",
    "Use a conditional update that checks and writes in one statement.",
    "Optimistic when conflicts are rare. Pessimistic for short, busy sections.",
    "Use holds that expire around slow steps.",
    "And split, serialise or queue the true hotspots.",
  ],
  "Now open the Postgres transaction lab in this lesson, and cause a lost update yourself.",
);

const spec: ExplainerSpec = {
  slug: "dealing-with-contention",
  title: "Dealing with Contention",
  subtitle: "Many hands, one resource",
  scenes: [intro, lost, atomic, locks, holds, hot, recap],
};

export default spec;
