"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Ticket booking under contention: seat map snapshot, hold (naive read-then-write vs conditional
   update), hold expiry, payment + confirm (plain vs conditional on holdId), virtual waiting room in
   front of a capacity-limited booking API, groups (one-by-one vs all-or-nothing), per-user limits. */

const ROWS = 6, COLS = 12, N = ROWS * COLS;
type SeatSt = "free" | "held" | "sold";
type USt = "queued" | "picking" | "paying" | "done" | "soldout" | "refunded" | "abandoned" | "gaveup";
interface Seat { st: SeatSt; hold: number; by: number; exp: number; soldTo: number[] }
interface User { id: number; st: USt; t0: number; want: number; seats: number[]; hold: number; payAt: number; tries: number; bot?: boolean; abandons?: boolean; slow?: boolean; heldAt?: number }
interface St {
  tick: number; log: LogLine[]; seed: number;
  seats: Seat[]; users: User[]; queue: number[];
  mode: "naive" | "cas"; confirm: "plain" | "cas"; group: "one" | "atomic";
  ttlOn: boolean; ttl: number; room: boolean; admit: number; cap: number; arrive: number; payTicks: number;
  abandonP: number; slowP: number; groupP: number; limit: boolean;
  load: number; capNow: number; nextHold: number; nextUser: number;
  stats: { sold: number; oversold: number; overwritten: number; conflicts: number; refunds: number; errors: number; expired: number; holdWait: number; holdN: number; blocked: number };
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const seatName = (i: number) => `${String.fromCharCode(65 + Math.floor(i / COLS))}${(i % COLS) + 1}`;
const fmt1 = (n: number) => (Math.round(n * 10) / 10).toString();

function init(seed = 11): St {
  return {
    tick: 0, log: [], seed,
    seats: Array.from({ length: N }, () => ({ st: "free" as SeatSt, hold: 0, by: 0, exp: 0, soldTo: [] })),
    users: [], queue: [],
    mode: "cas", confirm: "cas", group: "atomic",
    ttlOn: true, ttl: 8, room: true, admit: 4, cap: 14, arrive: 1, payTicks: 3,
    abandonP: 0.25, slowP: 0, groupP: 0, limit: true,
    load: 0, capNow: 14, nextHold: 1, nextUser: 1,
    stats: { sold: 0, oversold: 0, overwritten: 0, conflicts: 0, refunds: 0, errors: 0, expired: 0, holdWait: 0, holdN: 0, blocked: 0 },
    script: [],
  };
}

function arrive(s: St, n: number, opts: Partial<User> = {}) {
  for (let i = 0; i < n; i++) {
    const u: User = { id: s.nextUser++, st: "picking", t0: s.tick, want: rnd(s) < s.groupP ? 4 : 1, seats: [], hold: 0, payAt: 0, tries: 0, abandons: rnd(s) < s.abandonP, slow: rnd(s) < s.slowP, ...opts };
    s.users.push(u);
    if (s.room) { u.st = "queued"; s.queue.push(u.id); }
  }
}
const user = (s: St, id: number) => s.users.find((u) => u.id === id)!;
const isFree = (s: St, seat: Seat) => seat.st === "free" || (seat.st === "held" && s.ttlOn && seat.exp <= s.tick);

/* pick from a (stale) snapshot: everyone prefers the front rows */
function pick(s: St, u: User, snap: SeatSt[]): number[] {
  const free = snap.map((st, i) => (st === "free" ? i : -1)).filter((i) => i >= 0);
  if (free.length < u.want) return [];
  if (u.want === 1 || s.group === "one") {
    const out: number[] = [];
    const pool = free.slice(0, 10);
    while (out.length < Math.min(u.want, pool.length)) { const c = pool[Math.floor(rnd(s) * pool.length)]; if (!out.includes(c)) out.push(c); }
    return out;
  }
  for (const i of free) { // first block of `want` free seats in one row
    const r = Math.floor(i / COLS), c = i % COLS;
    if (c + u.want <= COLS && Array.from({ length: u.want }, (_, k) => snap[r * COLS + c + k] === "free").every(Boolean)) return Array.from({ length: u.want }, (_, k) => r * COLS + c + k);
  }
  return free.slice(0, u.want);
}

function tryHold(s: St, u: User, snap: SeatSt[]) {
  u.tries++;
  if (s.limit) {
    const have = s.seats.filter((x) => (x.st === "held" || x.st === "sold") && x.by === u.id).length;
    if (have + u.want - u.seats.length > 4) {
      s.stats.blocked++;
      emit(s, `Fan ${u.id}${u.bot ? " (bot)" : ""} asked for ${u.want} seats: over the 4-per-fan limit, rejected inside the hold transaction.`, "ok");
      u.st = "gaveup"; return;
    }
  }
  const need = u.want - u.seats.length;
  const want = pick(s, { ...u, want: need }, snap);
  if (!want.length) { u.st = "soldout"; if (!u.bot) emit(s, `Fan ${u.id} sees no free seats on the map: "sold out".`, "warn"); return; }
  const hid = u.hold || s.nextHold++;
  if (s.mode === "naive") {
    want.forEach((i) => {
      const seat = s.seats[i];
      if (seat.st === "held" && seat.by !== u.id && seat.exp > s.tick) { s.stats.overwritten++; emit(s, `Fan ${u.id} read ${seatName(i)} as free (map snapshot) and wrote HELD over fan ${seat.by}'s hold. Neither knows.`, "bad"); }
      Object.assign(seat, { st: "held", hold: hid, by: u.id, exp: s.tick + s.ttl });
    });
    u.seats.push(...want);
  } else {
    const ok = want.filter((i) => isFree(s, s.seats[i]));
    const atomic = u.want > 1 && s.group === "atomic";
    if (ok.length < want.length && (atomic || ok.length === 0)) {
      s.stats.conflicts++;
      emit(s, `Fan ${u.id}: UPDATE … WHERE status='free' matched ${ok.length}/${want.length} seat(s) → rolled back, "just taken, pick again".`, "warn");
      if (u.tries >= 4) { u.st = "gaveup"; emit(s, `Fan ${u.id} gave up after ${u.tries} attempts.`, "warn"); }
      return;
    }
    ok.forEach((i) => Object.assign(s.seats[i], { st: "held", hold: hid, by: u.id, exp: s.tick + s.ttl }));
    u.seats.push(...ok);
    if (u.seats.length < u.want) {
      emit(s, `Fan ${u.id} holds ${u.seats.map(seatName).join(", ")} but still needs ${u.want - u.seats.length} more (holding one by one).`, "warn");
      if (u.tries >= 3) { u.st = "gaveup"; emit(s, `Fan ${u.id} couldn't complete a group of ${u.want} and left. Their partial holds stay until expiry.`, "bad"); }
      u.hold = hid; return;
    }
  }
  u.hold = hid; u.st = "paying"; u.heldAt = s.tick;
  u.payAt = s.tick + (u.slow ? s.ttl + 4 : s.payTicks);
  s.stats.holdWait += s.tick - u.t0; s.stats.holdN++;
  if (u.bot) emit(s, `Bot ${u.id} now holds ${u.seats.length} seats and has no intention of paying.`, "bad");
  else emit(s, `Fan ${u.id} holds ${u.seats.map(seatName).join(", ")} (hold #${hid}, expires t${s.tick + s.ttl}).${u.slow ? " Their bank's 3-D Secure is slow." : ""}`);
  if (u.abandons || u.bot) u.payAt = Infinity;
}

function confirm(s: St, u: User) {
  if (s.confirm === "cas") {
    const mine = u.seats.filter((i) => s.seats[i].hold === u.hold && s.seats[i].st === "held" && s.seats[i].exp > s.tick);
    if (mine.length === u.seats.length) {
      mine.forEach((i) => { const x = s.seats[i]; x.st = "sold"; x.soldTo.push(u.id); });
      u.st = "done"; s.stats.sold += mine.length;
      emit(s, `Fan ${u.id} paid → CONFIRM WHERE hold_id=#${u.hold} AND not expired: ${mine.length} row(s) → tickets issued for ${u.seats.map(seatName).join(", ")}.`, "ok");
    } else {
      mine.forEach((i) => Object.assign(s.seats[i], { st: "free", hold: 0, by: 0 }));
      u.st = "refunded"; s.stats.refunds++;
      emit(s, `Fan ${u.id} paid too late: CONFIRM matched ${mine.length}/${u.seats.length} rows (hold expired, seat resold). Payment voided/refunded, no double sale.`, "warn");
    }
    return;
  }
  u.seats.forEach((i) => {
    const x = s.seats[i];
    if (x.soldTo.length || (x.st === "held" && x.by !== u.id)) { s.stats.oversold++; emit(s, `Fan ${u.id} paid and the plain UPDATE marked ${seatName(i)} SOLD, but it ${x.soldTo.length ? `was already sold to fan ${x.soldTo[0]}` : `is now held by fan ${x.by}`}. Same seat, two tickets.`, "bad"); }
    x.st = "sold"; x.by = u.id; x.soldTo.push(u.id);
  });
  u.st = "done"; s.stats.sold += u.seats.length;
  emit(s, `Fan ${u.id} paid → seats ${u.seats.map(seatName).join(", ")} marked sold (plain update).`, "ok");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (s.arrive) arrive(s, s.arrive);

  // waiting room admits a fixed number per tick
  if (s.room) {
    for (let k = 0; k < s.admit && s.queue.length; k++) { const u = user(s, s.queue.shift()!); if (u.st === "queued") u.st = "picking"; }
  } else s.users.filter((u) => u.st === "queued").forEach((u) => { u.st = "picking"; });

  // sweeper: expired holds back to free
  if (s.ttlOn) s.seats.forEach((x, i) => { if (x.st === "held" && x.exp <= s.tick) { s.stats.expired++; emit(s, `Hold on ${seatName(i)} (fan ${x.by}) expired → seat free again.`); Object.assign(x, { st: "free", hold: 0, by: 0 }); } });

  // seat map snapshot: what the cache showed at the start of this tick
  const snap = s.seats.map((x) => (isFree(s, x) ? "free" : x.st)) as SeatSt[];

  // requests to the booking API, limited by capacity
  const actors = s.users.filter((u) => u.st === "picking" || (u.st === "paying" && u.payAt <= s.tick));
  s.load = actors.length;
  s.capNow = actors.length > s.cap * 1.5 ? Math.round(s.cap * 0.6) : s.cap; // overloaded servers do less useful work
  let served = 0, errs = 0;
  for (const u of actors) {
    if (served >= s.capNow) { errs++; continue; }
    served++;
    if (u.st === "picking") tryHold(s, u, snap); else confirm(s, u);
  }
  if (errs) {
    s.stats.errors += errs;
    emit(s, `${actors.length} requests hit the booking API (capacity ${s.capNow}${s.capNow < s.cap ? `, down from ${s.cap}: overloaded` : ""}). ${errs} got errors and will refresh and retry.`, "bad");
  }
  // sold out: tell everyone still in the waiting room at once
  if (s.queue.length && s.seats.every((x) => x.st === "sold")) {
    const n = s.queue.filter((id) => user(s, id).st === "queued").length;
    s.queue.forEach((id) => { const u = user(s, id); if (u.st === "queued") u.st = "soldout"; });
    s.queue = [];
    if (n) emit(s, `Sold out. The ${n} fans still in the waiting room are told immediately instead of being let in.`, "warn");
  }
  // users who hold but never pay simply walk away
  s.users.filter((u) => u.st === "paying" && u.payAt === Infinity && s.tick - (u.heldAt ?? 0) === 1 && !u.bot).forEach((u) => { u.st = "abandoned"; });
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Hold → pay → confirm",
    watch: "Fans are admitted from the waiting room, read the seat map, hold a seat with a conditional update, pay, and confirm only while the hold is still theirs. A quarter abandon their cart; their holds expire after 8 ticks and the seats return.",
    lesson: "The seat row is the single source of truth; hold and confirm are each one atomic conditional update.",
    setup: (s) => { s.arrive = 1; },
  },
  {
    id: "race", tag: "gotcha", title: "Read-then-write race",
    watch: "Five fans a tick all want the same front-row seats. Each reads the map, sees a seat free and writes HELD without a condition, overwriting holds made a moment earlier. Both fans pay; the plain confirm sells the seat twice (red seats). At t12 holds and confirms switch to conditional updates and double sales stop.",
    lesson: "Check-then-write must be one atomic statement: UPDATE … WHERE status='free'. Exactly one writer wins.",
    setup: (s) => {
      s.mode = "naive"; s.confirm = "plain"; s.room = false; s.arrive = 5; s.abandonP = 0; s.cap = 40;
      at(s, 12, (x) => { x.mode = "cas"; x.confirm = "cas"; emit(x, "Holds and confirms are now conditional updates.", "ok"); });
    },
  },
  {
    id: "abandon", tag: "failure", title: "Abandoned carts, no expiry",
    watch: "Holds never expire and 60% of fans abandon their cart. Seats pile up as held (amber) and the map soon shows 'sold out' while many seats were never paid for. At t22 hold expiry is switched on and the stuck seats come back.",
    lesson: "Every hold needs an expiry (and a sweeper or TTL key), or abandoned carts quietly kill the sale.",
    setup: (s) => {
      s.ttlOn = false; s.abandonP = 0.6; s.arrive = 3; s.admit = 4;
      at(s, 22, (x) => { x.ttlOn = true; x.seats.forEach((q) => { if (q.st === "held") q.exp = Math.min(q.exp, x.tick); }); emit(x, "Hold expiry ON: stale holds are released.", "ok"); });
    },
  },
  {
    id: "late", tag: "failure", title: "Payment finishes after the hold expired",
    watch: "Half the fans have a slow bank: payment completes 4 ticks after their hold expired, by which time the seat was freed and held by someone else. With a plain confirm (until t24) both are sold the seat. From t24 the confirm checks hold_id and expiry: late payers get a refund instead.",
    lesson: "Confirm with UPDATE … WHERE hold_id = ? AND not expired. If 0 rows, void the payment. Authorise → confirm → capture avoids charging at all.",
    setup: (s) => {
      s.confirm = "plain"; s.slowP = 0.5; s.abandonP = 0; s.arrive = 3; s.admit = 4; s.ttl = 6;
      at(s, 24, (x) => { x.confirm = "cas"; emit(x, "Confirm is now conditional on hold_id and expiry.", "ok"); });
    },
  },
  {
    id: "spike", tag: "scale", title: "On-sale spike, no waiting room",
    watch: "150 fans arrive at t1 and hit the booking API directly. It can handle 14 requests a tick; overloaded, it manages only 8. Everyone else gets an error and retries every tick, so the load stays high and the time to get a seat balloons.",
    lesson: "You can't scale the database to the crowd. Shape the crowd instead.",
    setup: (s) => { s.room = false; s.arrive = 0; at(s, 1, (x) => { arrive(x, 150); emit(x, "On-sale: 150 fans arrive at once.", "warn"); }); },
  },
  {
    id: "room", tag: "scale", title: "Same spike, with a waiting room",
    watch: "The same 150 fans get queue positions. The room admits 4 a tick: each fan needs at least two requests (hold, then confirm) plus the occasional 'just taken' retry, so that stays under the API's 14. The API stays under its limit (errors are rare or zero) and fans are served in arrival order. If seats run out while fans are still queued, they're told at once instead of being let in.",
    lesson: "A virtual waiting room at the edge admits users at the rate the booking system can sustain.",
    setup: (s) => {
      s.room = true; s.arrive = 0; s.admit = 4;
      at(s, 1, (x) => { arrive(x, 150); emit(x, "On-sale: 150 fans arrive and get queue positions.", "warn"); });
    },
  },
  {
    id: "group", tag: "gotcha", title: "Groups of 4: one by one vs all-or-nothing",
    watch: "Every fan wants 4 seats together. Holding one seat at a time, fans grab 2–3 seats, lose the rest to others, give up and leave scattered held seats behind until they expire. At t16 a second on-sale starts with all-or-nothing holds: each fan gets a whole block in one row or nothing.",
    lesson: "Hold multi-seat requests in one transaction and check the updated row count; never leave partial holds.",
    setup: (s) => {
      s.group = "one"; s.groupP = 1; s.arrive = 2; s.abandonP = 0; s.admit = 3;
      at(s, 16, (x) => {
        x.seats.forEach((q) => Object.assign(q, { st: "free", hold: 0, by: 0, exp: 0, soldTo: [] }));
        x.users.forEach((u) => { if (u.st !== "done") u.st = "gaveup"; }); x.queue = [];
        x.group = "atomic"; emit(x, "Second on-sale, same crowd: group holds are now all-or-nothing.", "ok");
      });
    },
  },
  {
    id: "bots", tag: "gotcha", title: "Bot hoarding seats",
    watch: "Per-fan limits are OFF. At t2 a bot asks for 30 seats and holds them, then never pays. Real fans find the good seats gone. At t12 the 4-per-fan limit (checked inside the hold transaction) is on, and the next bot is rejected.",
    lesson: "Enforce per-user / per-card limits inside the hold transaction, keep hold TTLs short, and filter bots at the waiting room.",
    setup: (s) => {
      s.limit = false; s.arrive = 1; s.ttl = 14;
      at(s, 2, (x) => { arrive(x, 1, { want: 30, bot: true, abandons: true }); emit(x, "A bot joins asking for 30 seats.", "warn"); });
      at(s, 12, (x) => { x.limit = true; emit(x, "4-per-fan limit ON.", "ok"); });
      at(s, 13, (x) => { arrive(x, 1, { want: 30, bot: true, abandons: true }); emit(x, "Another bot asks for 30 seats.", "warn"); });
    },
  },
];

export function TicketPlayground() {
  const ref = useRef<St>(null as unknown as St);
  if (!ref.current) { const n = init(); emit(n, "72 seats on sale. Fans prefer the front rows.", "ok"); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); emit(n, "72 seats on sale. Fans prefer the front rows.", "ok"); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { mode: o.mode, confirm: o.confirm, group: o.group, ttlOn: o.ttlOn, ttl: o.ttl, room: o.room, admit: o.admit, cap: o.cap, arrive: o.arrive, payTicks: o.payTicks, abandonP: o.abandonP, slowP: o.slowP, groupP: o.groupP, limit: o.limit });
    emit(n, "Reset: 72 seats on sale.", "ok"); ref.current = n; setActive(null); force();
  };

  const held = s.seats.filter((x) => x.st === "held").length;
  const idle = (x: Seat) => { const u = s.users.find((q) => q.id === x.by); return x.st === "held" && (!u || u.st !== "paying" || u.payAt === Infinity); };
  const stuck = s.seats.filter(idle).length;
  const twice = s.seats.filter((x) => x.soldTo.length > 1).length;
  const inRoom = s.queue.filter((id) => user(s, id).st === "queued").length;
  const metrics: Metric[] = [
    { label: "tickets sold", value: s.stats.sold, tone: "ok" },
    { label: "seats sold twice", value: twice, tone: twice ? "bad" : "ok" },
    { label: "holds silently overwritten", value: s.stats.overwritten, tone: s.stats.overwritten ? "bad" : "ok" },
    { label: "held, nobody paying", value: stuck, tone: stuck > 6 ? "bad" : undefined },
    { label: "late payers refunded", value: s.stats.refunds, tone: s.stats.refunds ? "accent" : undefined },
    { label: "API errors (retries)", value: s.stats.errors, tone: s.stats.errors ? "bad" : "ok" },
    { label: "in waiting room", value: inRoom },
    { label: "avg ticks to get a hold", value: s.stats.holdN ? fmt1(s.stats.holdWait / s.stats.holdN) : "—", tone: "accent" },
  ];

  const controls = (
    <>
      <G title="Hold & confirm">
        <Seg value={s.mode} options={[["cas", "conditional UPDATE"], ["naive", "read, then write"]]} onChange={(v) => act((x) => { x.mode = v; })} />
        <Seg value={s.confirm} options={[["cas", "confirm WHERE hold_id"], ["plain", "plain confirm"]]} onChange={(v) => act((x) => { x.confirm = v; })} />
        <Seg value={s.group} options={[["atomic", "groups all-or-nothing"], ["one", "one seat at a time"]]} onChange={(v) => act((x) => { x.group = v; })} />
        <Toggle on={s.ttlOn} label={`Holds expire after ${s.ttl} ticks`} onChange={(v) => act((x) => { x.ttlOn = v; })} />
        <Toggle on={s.limit} label="Max 4 seats per fan" onChange={(v) => act((x) => { x.limit = v; })} />
      </G>
      <G title="Crowd">
        <Toggle on={s.room} label="Virtual waiting room" onChange={(v) => act((x) => { x.room = v; })} />
        <label className="pg-slider">admit / tick <input type="range" min={1} max={20} value={s.admit} onChange={(e) => act((x) => { x.admit = +e.target.value; })} /> <b>{s.admit}</b></label>
        <label className="pg-slider">arrivals / tick <input type="range" min={0} max={10} value={s.arrive} onChange={(e) => act((x) => { x.arrive = +e.target.value; })} /> <b>{s.arrive}</b></label>
        <label className="pg-slider">abandon cart <input type="range" min={0} max={1} step={0.05} value={s.abandonP} onChange={(e) => act((x) => { x.abandonP = +e.target.value; })} /> <b>{Math.round(s.abandonP * 100)}%</b></label>
        <button className="btn btn-sm" onClick={() => act((x) => { arrive(x, 100); emit(x, "100 fans arrive at once.", "warn"); })}>100 fans arrive now</button>
      </G>
    </>
  );

  const recent = s.users.filter((u) => u.st !== "queued").slice(-8).reverse();
  return (
    <Shell name="ticket" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-grid cols-2">
        <div className={`sim-card ${s.room ? "" : "is-off"}`}>
          <span className="sim-card-head"><b>Virtual waiting room</b><span className="sim-tag">{s.room ? `admits ${s.admit}/tick` : "off"}</span></span>
          <span className="sim-bar"><span style={{ width: `${Math.min(100, inRoom / 1.5)}%` }} /><em>{inRoom} fans waiting</em></span>
        </div>
        <div className={`sim-card ${s.load > s.cap ? "is-down" : ""}`}>
          <span className="sim-card-head"><b>Booking API</b><span className={`sim-tag ${s.load > s.cap ? "is-bad" : "is-ok"}`}>{s.load > s.cap ? "overloaded" : "ok"}</span></span>
          <span className={`sim-bar ${s.load > s.capNow ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.load / s.cap) * 100)}%` }} /><em>{s.load} requests this tick / {s.capNow} served</em></span>
        </div>
      </div>
      <div className="sim-label">Stage ↑ · seats (front row = A)</div>
      <div className="tk-seats" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
        {s.seats.map((x, i) => {
          const twice = x.soldTo.length > 1;
          const stale = idle(x);
          return <span key={i} className={`tk-seat is-${x.st} ${twice ? "is-twice" : ""} ${stale ? "is-stale" : ""}`} title={`${seatName(i)} · ${x.st}${x.by ? ` · fan ${x.by}` : ""}${x.st === "held" ? ` · expires t${x.exp}` : ""}${x.soldTo.length ? ` · sold to ${x.soldTo.join(" & ")}` : ""}`}>{twice ? "✕✕" : seatName(i)}</span>;
        })}
      </div>
      <div className="small muted ride-legend"><span><i className="tk-k is-free" /> free</span><span><i className="tk-k is-held" /> held (paying)</span><span><i className="tk-k is-stale" /> held, nobody paying</span><span><i className="tk-k is-sold" /> sold</span><span><i className="tk-k is-twice" /> sold twice</span><span>{held} held · {s.seats.filter((x) => x.st === "sold").length} sold</span></div>
      <div className="sim-label" style={{ marginTop: 8 }}>Latest fans</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>fan</th><th>wants</th><th>state</th><th>seats</th><th>hold</th></tr></thead>
          <tbody>
            {recent.map((u) => (
              <tr key={u.id} className={u.st === "refunded" || u.st === "gaveup" ? "is-warn" : u.st === "done" ? "is-ok" : ""}>
                <td>{u.id}{u.bot ? " (bot)" : ""}</td><td>{u.want}</td>
                <td>{u.st === "paying" ? (u.payAt === Infinity ? "holding, won't pay" : `paying (done t${u.payAt})`) : u.st}</td>
                <td>{u.seats.map(seatName).join(" ") || "—"}</td><td>{u.hold ? `#${u.hold}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
