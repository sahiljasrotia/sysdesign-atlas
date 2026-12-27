import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, code, drawIn, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Connecting to messy enterprise systems: source of truth, expiring tokens, incremental sync with an overlap,
 * ghosts and reconciliation, permissions before the model, shared rate limits, and freshness alerts.
 */

const intro = introScene(
  "Messy Enterprise Systems",
  "get the data, keep it correct",
  "Access · sync · deletes · permissions · alerts",
  "🏢 🔌 🔄 🔐",
  [
    [0.4, "Connecting to messy enterprise systems, explained in about three and a half minutes."],
    [5, "Getting data out of a customer's systems is easy once. Keeping it correct every day is the real job."],
  ],
);

const truth: Scene = {
  id: "truth",
  title: "Which system is right?",
  dur: 28,
  actors: [
    box("a", 60, 90, 330, 90, "CRM", { size: 27, sub: "“12 Hill Road”", tone: "info", keys: enter(0.5) }),
    box("b", 60, 210, 330, 90, "Billing", { size: 27, sub: "“12 Hill Rd., Flat 2”", tone: "info", keys: enter(1.5) }),
    box("c", 60, 330, 330, 90, "Old database", { size: 27, sub: "“9 Lake Street”", tone: "ghost", keys: enter(2.5) }),
    box("y", 610, 200, 280, 110, "Your copy", { size: 28, tone: "ok", keys: enter(6) }),
    arrow("a1", 390, 135, 610, 225, { keys: drawIn(6.5) }),
    arrow("a2", 390, 255, 610, 255, { keys: drawIn(6.8) }),
    arrow("a3", 390, 375, 610, 285, { keys: drawIn(7.1) }),
    para("n", 930, 195, 290, "Who decides when they disagree?\n**Get a name.**", 24, { tone: "warn", keys: enter(9) }),
    para("o", 60, 480, 1160, "Simplest access that works: **official API → read replica → nightly file → reading the screen**", 24, { keys: enter(17) }),
  ],
  say: [
    [0.3, "In a large company, the same person can exist in several systems, with several addresses."],
    [6, "Before you copy anything, ask which system wins when two of them disagree, and get a named person to answer."],
    [12.5, "Ask for a read-only account. It's quicker to approve, and you can't break anything."],
    [17, "Then choose the simplest access that works. A nightly file is a perfectly good answer for data that changes once a day."],
  ],
};

const token: Scene = {
  id: "token",
  title: "The login that expires",
  dur: 28,
  actors: [
    box("k", 60, 100, 420, 90, "Access token", { size: 27, sub: "often valid for about an hour", tone: "ok", keys: enter(0.5) }),
    arrow("a", 480, 145, 600, 145, { keys: drawIn(5) }),
    box("e", 600, 100, 260, 90, "401", { size: 32, sub: "expired", tone: "bad", keys: enter(5.4) }),
    chip("s", 60, 260, 620, "the sync stops. No error on any screen.", "bad", { size: 24, keys: enter(9) }),
    chip("o", 60, 345, 620, "the assistant still answers, from old data", "warn", { size: 24, keys: enter(13) }),
    chip("f", 60, 450, 620, "refresh early, and handle a failed refresh", "ok", { size: 24, keys: enter(18.5) }),
    para("n", 740, 265, 480, "It looks **healthy** from outside. That's what makes it dangerous.", 25, { keys: enter(14.5) }),
  ],
  say: [
    [0.3, "Your connector logs in with an access token, and the token expires, often within about an hour."],
    [5, "If you don't renew it in time, every call fails."],
    [9, "The dangerous part is the silence. The sync stops, but nothing on the screen changes."],
    [13, "The assistant keeps answering, only from older and older data."],
    [18.5, "So renew the token early, and plan for the renewal itself failing."],
  ],
};

const overlap: Scene = {
  id: "overlap",
  title: "Changes that vanish",
  dur: 34,
  actors: [
    code("q", 60, 80, 640, 70, "WHERE updated_at > last_run", { size: 25, keys: enter(0.5) }),
    arrow("tl", 60, 300, 1220, 300, { tone: "ghost", keys: drawIn(5, 0.8) }),
    chip("cp", 620, 225, 200, "last run 10:00", "info", { size: 21, keys: enter(6) }),
    chip("r", 330, 330, 340, "changed 9:59, saved 10:01", "bad", { size: 21, keys: enter(9.5) }),
    para("m", 720, 335, 500, "Next run asks for “after 10:00”.\nThis record is **skipped for ever**.", 23, { tone: "bad", keys: enter(13.5) }),
    box("w", 330, 225, 280, 52, "re-read 5 minutes", { size: 21, tone: "ok", keys: [...enter(20), at(20, { glow: true })] }),
    chip("u", 60, 450, 620, "repeating is safe: upsert by source id", "ok", { size: 23, keys: enter(25) }),
    chip("c", 60, 530, 620, "save the checkpoint after the data", "ok", { size: 23, keys: enter(28.5) }),
  ],
  say: [
    [0.3, "After the first full load, you only fetch what changed since your last run. It looks simple, but it has a classic bug."],
    [6, "Say your last run was at ten o'clock."],
    [9.5, "A record was changed one minute before, but it's only saved one minute after."],
    [13.5, "The next run asks for changes after ten. That record is never picked up, and there's no error."],
    [20, "The fix is an overlap. Every run reads the last five minutes again."],
    [25, "Reading twice is safe if you write by the source ID, so nothing is duplicated."],
    [28.5, "And save the checkpoint only after the data is stored."],
  ],
};

const ghosts: Scene = {
  id: "ghosts",
  title: "Ghosts and reconciliation",
  dur: 30,
  actors: [
    para("h1", 60, 80, 300, "source", 22, { tone: "ghost", keys: enter(0.3) }),
    para("h2", 480, 80, 300, "your copy", 22, { tone: "ghost", keys: enter(0.3) }),
    ...["Policy A", "Policy B", "Policy C"].flatMap((t, k) => [
      box(`s${k}`, 60, 120 + k * 95, 300, 75, t, { size: 25, tone: "info", keys: k === 1 ? [...enter(0.6), at(4.5, { tone: "ghost", strike: true, text: "Policy B (deleted)" })] : enter(0.6) }),
      box(`y${k}`, 480, 120 + k * 95, 300, 75, t, { size: 25, tone: "ok", keys: k === 1 ? [...enter(1), at(7, { tone: "bad", text: "👻 Policy B" }), at(20, { tone: "ghost", strike: true, text: "removed" })] : enter(1) }),
    ]),
    para("n", 840, 125, 380, "A list of **changes** never mentions what was deleted.", 25, { keys: enter(7.5) }),
    chip("r", 60, 430, 720, "every night: compare all ids, fix the difference", "ok", { size: 24, keys: enter(15.5) }),
    chip("b", 60, 515, 720, "brake: more than 5% to delete? Ask a person", "warn", { size: 24, keys: enter(23) }),
  ],
  say: [
    [0.3, "Now somebody deletes a policy at the source."],
    [5, "Your sync asks what changed, and a deleted document isn't in that list. So it stays in your copy, as a ghost."],
    [11, "Your assistant will happily quote a policy that was withdrawn last year."],
    [15.5, "The answer is a nightly reconcile job. It compares the full list of IDs on both sides, and repairs the difference."],
    [23, "Give it a brake. If it wants to delete a lot, stop and ask a person. The source may have sent half a list."],
  ],
};

const perms: Scene = {
  id: "perms",
  title: "Permissions come first",
  dur: 30,
  actors: [
    box("u", 60, 100, 200, 90, "User asks", { size: 25, tone: "info", keys: enter(0.5) }),
    box("f", 340, 100, 280, 90, "Permission filter", { size: 25, tone: "warn", keys: [...enter(4), at(4, { glow: true }), at(12, { glow: false })] }),
    box("s", 700, 100, 220, 90, "Search", { size: 25, tone: "info", keys: enter(5) }),
    box("m", 1000, 100, 220, 90, "Model", { size: 25, tone: "a", keys: enter(6) }),
    arrow("a1", 260, 145, 340, 145, { keys: drawIn(4, 0.4) }),
    arrow("a2", 620, 145, 700, 145, { keys: drawIn(5, 0.4) }),
    arrow("a3", 920, 145, 1000, 145, { keys: drawIn(6, 0.4) }),
    chip("x", 60, 260, 700, "“please don't reveal secrets” in the prompt", "bad", { size: 24, keys: enter(10) }),
    chip("h", 60, 350, 700, "folder becomes HR only: modified time is unchanged", "warn", { size: 23, keys: enter(15) }),
    chip("t", 60, 440, 700, "sensitive data: check with the source, live", "ok", { size: 24, keys: enter(20.5) }),
    para("n", 820, 265, 400, "Prove it with **two real accounts**, one with access and one without.", 25, { keys: enter(24.5) }),
  ],
  say: [
    [0.3, "Permissions are the mistake that ends projects. If someone can't open a document, they must never see it in an answer."],
    [6, "So filter before the text reaches the model."],
    [10, "Telling the model to keep secrets isn't access control."],
    [15, "And be careful: when a folder becomes private, the documents often don't look changed, so a normal sync misses it."],
    [20.5, "For sensitive data, check with the source at the moment of the question."],
    [24.5, "Then prove it to their security team, with two real accounts."],
  ],
};

const limits: Scene = {
  id: "limits",
  title: "Share the limit, watch the age",
  dur: 32,
  actors: [
    para("h", 60, 80, 700, "Their API limit is shared with their own apps", 24, { keys: enter(0.3) }),
    box("us", 60, 125, 560, 70, "you: at most half", { size: 24, tone: "info", keys: enter(2) }),
    box("crm", 625, 125, 595, 70, "their CRM needs the rest", { size: 24, tone: "ok", keys: enter(3) }),
    code("m", 60, 240, 700, 130, "2,000,000 records\n200 per page, 5 calls/s →  33 minutes\n1 per call,   5 calls/s →  4.6 days", { size: 23, keys: enter(8) }),
    chip("f", 60, 420, 700, "alert: last good sync was over 30 minutes ago", "ok", { size: 24, keys: [...enter(18), at(18, { glow: true })] }),
    para("n", 820, 245, 400, "Do this sum **before** you promise a date.", 25, { tone: "warn", keys: enter(13) }),
    para("o", 820, 425, 400, "Show “data as of 10:42” to users too.", 24, { keys: enter(25) }),
  ],
  say: [
    [0.3, "The customer's API limit is shared with their own apps. If you use all of it, you slow down their business."],
    [8, "Do the sum early. Two million records, two hundred per page, takes about half an hour."],
    [13, "But if you need one call per record, it's more than four days. That can change your whole design."],
    [18, "And finally, alert on the age of the data. It catches every cause: expired logins, crashes, and the ones you didn't think of."],
    [25, "Show the age to users as well. They forgive old data when they can see that it's old."],
  ],
};

const recap = recapScene(
  [
    "A **named owner** for each source of truth",
    "Checkpoint + **overlap** + upsert",
    "Nightly **reconcile** removes ghosts",
    "Filter by permission **before** the model",
    "**Freshness alert** from the first version",
  ],
  [
    "Get a named owner for each source of truth.",
    "Sync with a checkpoint, an overlap, and writes that are safe to repeat.",
    "Reconcile every night to remove ghosts.",
    "Filter by permission before the model sees anything.",
    "And have a freshness alert from the first version.",
  ],
  "Now open the connector playground in this lesson, and let the login expire. Watch how long it takes until someone notices.",
);

const spec: ExplainerSpec = {
  slug: "fde-enterprise-integration",
  title: "Connecting to Messy Enterprise Systems",
  subtitle: "get the data, keep it correct",
  scenes: [intro, truth, token, overlap, ghosts, perms, limits, recap],
};

export default spec;
