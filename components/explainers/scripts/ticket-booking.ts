import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Ticket booking, explained from zero: 10M fans for 60K seats, the seat map as a stale hint, the
 * read-then-write race and the one-statement fix, hold expiry, paying without double-selling
 * (conditional confirm, authorise then capture), the virtual waiting room, and limits against bots.
 */

const intro = introScene(
  "Ticket Booking",
  "one seat, one buyer",
  "Seat holds · expiry · payment · waiting room · bots",
  "🎟️ 🏟️ ⏳ 🔒",
  [
    [0.4, "Designing a ticket booking system like Ticketmaster, explained from zero in about four minutes."],
    [5, "The one rule that can never break: a seat is sold to exactly one person."],
  ],
);

const crowd: Scene = {
  id: "crowd",
  title: "The on-sale spike",
  dur: 28,
  actors: [
    box("f", 80, 110, 460, 150, "10M fans", { size: 50, sub: "in the same minute", tone: "warn", keys: enter(0.3) }),
    box("s", 740, 110, 460, 150, "60K seats", { size: 50, sub: "160 fans per seat", tone: "info", keys: enter(4) }),
    arrow("a", 546, 185, 734, 185, { tone: "bad", keys: drawIn(4.5) }),
    para("p", 80, 330, 1120, "The writes are tiny. The problem is that thousands aim for **the same few seats** in the same second.", 27, {
      keys: enter(10),
    }),
  ],
  say: [
    [0.3, "Most of the time a ticketing site is quiet. Then a big show goes on sale, and ten million fans arrive in the same minute…"],
    [4, "…for sixty thousand seats. A hundred and sixty people per seat."],
    [10, "Sixty thousand writes is nothing. The hard part is that thousands of people aim for the same few good seats in the same second."],
  ],
};

const race: Scene = {
  id: "race",
  title: "The race",
  dur: 40,
  actors: [
    emo("u1", 60, 100, "🙋‍♀️", 50, { keys: enter(0.3) }),
    emo("u2", 60, 260, "🙋‍♂️", 50, { keys: enter(0.3) }),
    box("seat", 860, 160, 320, 110, "Seat A12", { size: 30, sub: "free", tone: "ok", keys: [
        ...enter(0.5),
        at(8, { sub: "held by 🙋‍♂️  (overwrote!)", tone: "bad" as Tone }),
        at(17, { sub: "free", tone: "ok" as Tone }),
        at(24, { sub: "held by 🙋‍♀️", tone: "ok" as Tone, badge: "1 row" }),
      ],
    }),
    chip("lose", 150, 262, 320, "0 rows → next seat", "ghost", { size: 21, keys: enter(24.5) }),
    arrow("r1", 150, 130, 854, 195, { text: "read: free", keys: [...drawIn(2), ...exit(16)] }),
    arrow("r2", 150, 290, 854, 235, { text: "read: free", keys: [...drawIn(2.3), ...exit(16)] }),
    para("both", 260, 380, 760, "Both write \"held by me\". Both pay. One seat, two tickets.", 25, { tone: "bad", keys: [...enter(6), ...exit(16)] }),
    code("fix", 60, 360, 1160, 110, "UPDATE seats SET status='held', hold=$h, expires=now()+'10 min'\n WHERE event=$e AND seat='A12' AND status='free'", { size: 22, keys: enter(17) }),
    para("res", 60, 500, 1160, "Check and write in **one** step. 1 row: it's yours. 0 rows: someone beat you.", 26, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "Here is the naive way. Two fans read seat A twelve at the same moment. Both see it free."],
    [6, "Both write held by me. The second write quietly replaces the first, and both go on to pay for one seat."],
    [17, "The fix is to make the check and the write a single statement: hold this seat only if it is still free."],
    [24, "The database runs it atomically. One row changed means the seat is yours. Zero rows means someone beat you, so show the next best seat."],
    [32, "The seat map people look at is a cached hint. Only this statement decides who gets the seat."],
  ],
};

const expiry: Scene = {
  id: "expiry",
  title: "Holds expire",
  dur: 30,
  actors: [
    chip("h", 80, 110, 420, "held · expires in 10:00", "warn", { size: 24, keys: [...enter(0.3), at(6, { text: "held · expired", tone: "ghost" as Tone })] }),
    arrow("a", 506, 136, 674, 136, { text: "sweeper", keys: drawIn(6) }),
    chip("f", 680, 110, 300, "free again", "ok", { size: 24, keys: enter(6.6) }),
    para("p1", 80, 230, 1120, "Most holds are never paid for. Without an expiry, abandoned carts lock seats forever.", 25, { keys: enter(10) }),
    para("p2", 80, 320, 1120, "Treat an expired hold as free even before the sweeper runs.", 25, { tone: "ok", keys: enter(17) }),
  ],
  say: [
    [0.3, "Every hold carries an expiry, maybe ten minutes."],
    [6, "A sweeper releases expired holds every few seconds, and the seat map turns them green again."],
    [10, "This matters because most holds are never paid for. Without an expiry, abandoned carts would lock seats forever."],
    [17, "And the hold statement can treat an expired hold as free, so nobody waits for the sweeper."],
  ],
};

const pay: Scene = {
  id: "pay",
  title: "Paying safely",
  dur: 40,
  actors: [
    ...(["authorise card", "confirm seats", "capture money"] as const).map((s, k): Actor =>
      chip(`s${k}`, 80 + k * 380, 110, 330, `${k + 1} · ${s}`, (["info", "warn", "ok"] as Tone[])[k], { size: 22, keys: enter(0.5 + k * 4) }),
    ),
    ...[0, 1].map((k): Actor => arrow(`a${k}`, 416 + k * 380, 136, 454 + k * 380, 136, { keys: drawIn(4.3 + k * 4, 0.2) })),
    code("c", 80, 210, 1120, 80, "UPDATE seats SET status='sold' WHERE hold=$h AND status='held'\n AND expires > now()", { size: 21, keys: enter(13) }),
    para("late", 80, 330, 1120, "Payment took 11 minutes; the hold expired at 10 and someone else took the seat. The confirm changes **0 rows**.", 24, {
      tone: "warn",
      keys: enter(20),
    }),
    para("void", 80, 430, 1120, "So **void** the authorisation: the fan is never charged for a seat they don't get.", 25, { tone: "ok", keys: enter(28) }),
  ],
  say: [
    [0.3, "Paying is where a seat can still be sold twice. Do it in three steps. First, authorise the card, without taking the money."],
    [4.5, "Second, confirm the seats."],
    [8.5, "Third, capture the money."],
    [13, "The confirm is conditional too: mark the seat sold only if my hold is still active."],
    [20, "Why? Say payment took eleven minutes. The hold expired at ten, and someone else now holds the seat. The confirm changes nothing."],
    [28, "So the authorisation is voided, and the fan is never charged for a seat they didn't get."],
  ],
};

const room: Scene = {
  id: "room",
  title: "The waiting room",
  dur: 38,
  actors: [
    emo("crowd", 60, 170, "👥👥👥", 44, { w: 200, keys: enter(0.3) }),
    arrow("a1", 270, 210, 404, 210, { keys: drawIn(5, 0.3) }),
    box("wr", 410, 140, 330, 140, "Waiting room", { size: 28, sub: "at the CDN edge", tone: "info", keys: enter(5) }),
    arrow("a2", 746, 210, 884, 210, { text: "2,000 / min", keys: drawIn(10, 0.3) }),
    box("api", 890, 140, 320, 140, "Booking API", { size: 28, sub: "steady load", tone: "ok", keys: enter(10) }),
    para("p1", 60, 340, 1160, "Each fan gets a signed **queue position**; the edge serves a cheap \"you're in line\" page.", 24, { keys: enter(14) }),
    para("p2", 60, 420, 1160, "Fans who arrive early get a **random** spot, so a faster script doesn't win.", 24, { keys: enter(21) }),
    para("p3", 60, 500, 1160, "Sold out? Tell everyone still waiting **right away**.", 24, { tone: "ghost", keys: enter(28) }),
  ],
  say: [
    [0.3, "If ten million browsers hit the booking API at ten o'clock, nothing survives. And errors make people refresh, which makes it worse."],
    [5, "So put a virtual waiting room in front, at the CDN edge."],
    [10, "It lets fans through at a fixed rate the booking system can handle, say two thousand a minute."],
    [14, "Each fan gets a signed queue position, and the edge serves a cheap page that says: you're in line."],
    [21, "People who arrive before the start get a random position, so a script that is one millisecond faster gains nothing."],
    [28, "And when the show sells out, everyone still waiting is told at once."],
  ],
};

const bots: Scene = {
  id: "bots",
  title: "Limits and bots",
  dur: 26,
  actors: [
    emo("b", 60, 100, "🤖", 54, { keys: enter(0.3) }),
    para("b1", 160, 108, 1060, "Bots grab hundreds of seats to resell them.", 26, { tone: "bad", keys: enter(0.3) }),
    chip("l", 160, 200, 520, "max 4 seats per fan, card, address", "info", { size: 22, keys: enter(5) }),
    para("l1", 160, 280, 1060, "Checked **inside** the hold statement, so parallel requests can't sneak past.", 25, { keys: enter(8) }),
    para("l2", 160, 370, 1060, "Short hold expiry limits how long hoarded seats stay locked.", 25, { tone: "ghost", keys: enter(15) }),
  ],
  say: [
    [0.3, "Last, fairness. Bots try to grab and hold hundreds of seats to resell."],
    [5, "So limit tickets per fan, per card and per address."],
    [8, "Check the limit inside the same hold statement, so ten parallel requests can't all slip through."],
    [15, "And short hold expiries mean any seats they do hoard come back quickly."],
  ],
};

const recap = recapScene(
  [
    "The seat map is a **hint**; one conditional statement decides",
    "Every hold **expires**; expired counts as free",
    "**Authorise → confirm only if still held → capture**",
    "A **waiting room** admits fans at a fixed rate",
    "Per-fan **limits** checked inside the hold",
  ],
  [
    "The seat map is only a hint. One conditional statement decides who gets a seat.",
    "Every hold expires, and an expired hold counts as free.",
    "Authorise, confirm only if the hold is still yours, then capture.",
    "A waiting room lets fans in at a rate the system can handle.",
    "And per-fan limits are checked inside the hold itself.",
  ],
  "Now open the seat contention playground in this lesson, and run the read-then-write race yourself.",
);

const spec: ExplainerSpec = {
  slug: "ticket-booking",
  title: "Ticket Booking",
  subtitle: "One seat, one buyer",
  scenes: [intro, crowd, race, expiry, pay, room, bots, recap],
};

export default spec;
