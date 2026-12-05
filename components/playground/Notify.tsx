"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Notification pipeline: shared queue vs priority lanes, providers with per-tick capacity, client-side
   throttling, immediate vs backoff retries, circuit breaker failover (SMS A → B), API idempotency,
   preferences + quiet hours, collapse windows, dead push tokens and a campaign kill switch. */

type Kind = "otp" | "receipt" | "social" | "mkt";
type Ch = "sms" | "push" | "email";
type Lane = "tx" | "social" | "bulk";
type PId = "smsA" | "smsB" | "push" | "email";
interface Msg { id: number; kind: Kind; ch: Ch; lane: Lane; t0: number; nextAt: number; tries: number; user: string; camp?: number; optOut?: boolean; night?: boolean; dead?: boolean; dupOf?: number; text?: string; heldUntil?: number; gone?: boolean }
interface Prov { name: string; ch: Ch; cap: number; down: boolean; streak: number; open: boolean; openedAt: number; acc: number; rej: number; sent: number }
interface Camp { id: number; name: string; total: number; sent: number; cancelled: boolean; afterCancel: number; t0: number; done?: boolean }
interface Otp { id: number; user: string; t0: number; t1?: number; via?: string; tries: number; st: string }
interface St {
  tick: number; log: LogLine[]; seed: number;
  lanes: boolean; throttle: boolean; retry: "immediate" | "backoff"; failover: boolean; dedupe: boolean; prefs: boolean; quiet: boolean; collapse: boolean; tokenClean: boolean; killCheck: boolean;
  otpRate: number; receiptRate: number; socialRate: number; callerRetryP: number; deadP: number;
  q: Msg[]; held: Msg[]; nextId: number;
  prov: Record<PId, Prov>;
  camps: Camp[]; otpLat: number[]; otps: Otp[];
  ana: { start: number; n: number; first: string } | null; anaFeed: string[];
  stats: { otpLate: number; dlq: number; otpFailed: number; dup: number; againstPrefs: number; deadCalls: number; afterCancel: number; deduped: number; anaPushes: number; skipped: number; heldN: number; rejects: number };
  lastRej: number; tl: { n: number; max: number };
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const NAMES = ["Priya", "Omar", "Lena", "Kofi", "Mei", "Ravi", "Sofia", "Jon"];
const LANE_RANK: Record<Lane, number> = { tx: 0, social: 1, bulk: 2 };
const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const fmtN = (n: number) => (n >= 1e4 ? `${Math.round(n / 1e3)}K` : `${n}`);

function init(seed = 5): St {
  const p = (name: string, ch: Ch, cap: number): Prov => ({ name, ch, cap, down: false, streak: 0, open: false, openedAt: 0, acc: 0, rej: 0, sent: 0 });
  return {
    tick: 0, log: [], seed,
    lanes: true, throttle: true, retry: "backoff", failover: true, dedupe: true, prefs: true, quiet: true, collapse: true, tokenClean: true, killCheck: true,
    otpRate: 3, receiptRate: 8, socialRate: 30, callerRetryP: 0, deadP: 0,
    q: [], held: [], nextId: 1,
    prov: { smsA: p("SMS A", "sms", 40), smsB: p("SMS B", "sms", 30), push: p("Push (APNs/FCM)", "push", 300), email: p("Email", "email", 200) },
    camps: [], otpLat: [], otps: [],
    ana: null, anaFeed: [],
    stats: { otpLate: 0, dlq: 0, otpFailed: 0, dup: 0, againstPrefs: 0, deadCalls: 0, afterCancel: 0, deduped: 0, anaPushes: 0, skipped: 0, heldN: 0, rejects: 0 },
    lastRej: 0, tl: { n: 0, max: 0 }, flags: {}, script: [],
  };
}

const laneOf = (k: Kind): Lane => (k === "otp" || k === "receipt" ? "tx" : k === "social" ? "social" : "bulk");

function create(s: St, kind: Kind, ch: Ch, extra: Partial<Msg> = {}): Msg | null {
  const m: Msg = { id: s.nextId++, kind, ch, lane: laneOf(kind), t0: s.tick, nextAt: s.tick, tries: 0, user: NAMES[Math.floor(rnd(s) * NAMES.length)], ...extra };
  if (ch === "push" && s.deadP && rnd(s) < s.deadP) m.dead = true;
  if (kind === "mkt") {
    if (m.optOut && s.prefs) { s.stats.skipped++; return null; }
    if (m.night && s.quiet) { m.heldUntil = s.tick + 8; s.held.push(m); s.stats.heldN++; return m; }
  }
  s.q.push(m);
  if (kind === "otp") s.otps.unshift({ id: m.id, user: m.user, t0: s.tick, tries: 0, st: "queued" });
  if (s.otps.length > 8) s.otps.length = 8;
  // the calling service times out and retries the same request
  if ((kind === "otp" || kind === "receipt") && s.callerRetryP && rnd(s) < s.callerRetryP) {
    if (s.dedupe) { s.stats.deduped++; once(s, "dedupe-ok", `Caller retried request for ${m.user}'s ${kind === "otp" ? "OTP" : "receipt"} with the same Idempotency-Key → API returned notification #${m.id} again, nothing new queued.`, "ok"); }
    else { const d: Msg = { ...m, id: s.nextId++, dupOf: m.id }; s.q.push(d); }
  }
  return m;
}

function campaign(s: St, name: string, push: number, sms: number, flags: { optOutP?: number; nightP?: number } = {}) {
  const c: Camp = { id: s.camps.length + 1, name, total: 0, sent: 0, cancelled: false, afterCancel: 0, t0: s.tick };
  const skipped0 = s.stats.skipped, held0 = s.stats.heldN;
  s.camps.push(c);
  const add = (ch: Ch, n: number) => { for (let i = 0; i < n; i++) { const m = create(s, "mkt", ch, { camp: c.id, optOut: rnd(s) < (flags.optOutP ?? 0.15), night: rnd(s) < (flags.nightP ?? 0) }); if (m) c.total++; } };
  add("push", push); add("sms", sms);
  const held = s.stats.heldN - held0;
  emit(s, `Campaign "${name}" for ${push ? `${push} push` : ""}${push && sms ? " + " : ""}${sms ? `${sms} SMS` : ""} recipients: ${c.total - held} queued on the ${s.lanes ? "bulk lane" : "shared queue"}${s.prefs ? `, ${s.stats.skipped - skipped0} opted out (skipped)` : ""}${held ? `, ${held} held for quiet hours` : ""}.`, "warn");
  return c;
}

function like(s: St, n: number) {
  for (let i = 0; i < n; i++) {
    const who = NAMES[Math.floor(rnd(s) * NAMES.length)];
    if (!s.collapse) { create(s, "social", "push", { user: "Ana", text: `${who} liked your post` }); continue; }
    if (!s.ana) { s.ana = { start: s.tick, n: 0, first: who }; create(s, "social", "push", { user: "Ana", text: `${who} liked your post` }); }
    else s.ana.n++;
  }
}

function fail(s: St, m: Msg, p: Prov, why: string) {
  m.tries++; s.stats.rejects++; p.rej++;
  if (m.tries >= 5) {
    m.gone = true; s.stats.dlq++;
    if (m.kind === "otp") { s.stats.otpFailed++; const o = s.otps.find((x) => x.id === m.id); if (o) o.st = "failed"; emit(s, `OTP for ${m.user} failed 5 times (${why}) → dead-letter queue. They can't log in.`, "bad"); }
    return;
  }
  const base = 2 ** (m.tries - 1);
  m.nextAt = s.tick + (s.retry === "immediate" ? 1 : Math.max(1, Math.round(base * (0.5 + rnd(s)))));
  const o = m.kind === "otp" ? s.otps.find((x) => x.id === m.id) : null;
  if (o) { o.tries = m.tries; o.st = `retry at t${m.nextAt}`; }
}

function deliver(s: St, m: Msg, p: Prov) {
  m.gone = true; p.sent++;
  if (m.kind === "otp") {
    const lat = s.tick - m.t0; s.otpLat.push(lat); if (s.otpLat.length > 30) s.otpLat.shift();
    if (lat > 2) { s.stats.otpLate++; s.tl.n++; s.tl.max = Math.max(s.tl.max, lat); }
    const o = s.otps.find((x) => x.id === m.id); if (o) { o.t1 = s.tick; o.via = p.name; o.st = "delivered"; }
  }
  if (m.dupOf) { s.stats.dup++; if (s.stats.dup <= 3 || s.stats.dup % 10 === 0) emit(s, `${m.user} received the same ${m.kind === "otp" ? "OTP" : "receipt"} twice (the caller's retry created notification #${m.id}).${s.stats.dup % 10 === 0 ? ` ${s.stats.dup} duplicates so far.` : ""}`, "bad"); }
  if (m.camp) { const c = s.camps[m.camp - 1]; c.sent++; if (c.cancelled) { c.afterCancel++; s.stats.afterCancel++; } }
  if (m.kind === "mkt" && (m.optOut || m.night)) s.stats.againstPrefs++;
  if (m.user === "Ana" && m.kind === "social") { s.stats.anaPushes++; s.anaFeed.unshift(`t${s.tick} ${m.text}`); if (s.anaFeed.length > 6) s.anaFeed.length = 6; }
}

function runProvider(s: St, pid: PId, due: Msg[]) {
  const p = s.prov[pid];
  const limit = s.throttle ? p.cap : p.cap * 3;
  const batch = due.slice(0, limit);
  // without a client-side limiter, calls race in parallel and the provider accepts whichever arrive first
  if (!s.throttle) for (let i = batch.length - 1; i > 0; i--) { const j = Math.floor(rnd(s) * (i + 1)); [batch[i], batch[j]] = [batch[j], batch[i]]; }
  for (const m of batch) {
    if (m.camp && s.killCheck && s.camps[m.camp - 1].cancelled) { m.gone = true; continue; }
    if (p.down) {
      fail(s, m, p, `${p.name} 503`); p.streak++;
      if (s.failover && !p.open && p.streak >= 3 && pid === "smsA") { p.open = true; p.openedAt = s.tick; emit(s, `${p.name}: 3 failures in a row → circuit OPEN. SMS now goes to SMS B.`, "warn"); }
      continue;
    }
    if (p.acc >= p.cap) { fail(s, m, p, "429 throttled"); continue; }
    p.acc++; p.streak = 0;
    if (m.dead) {
      if (m.tries > 0 && !s.tokenClean) s.stats.deadCalls++;
      if (s.tokenClean) { m.gone = true; once(s, "dead-clean", `APNs: "Unregistered" for ${m.user}'s token → permanent error: token deleted, no retry.`, "ok"); }
      else { fail(s, m, p, "Unregistered token"); once(s, "dead-retry", `APNs: "Unregistered" for ${m.user}'s token, treated as transient and retried. Every retry is a wasted call.`, "bad"); }
      continue;
    }
    deliver(s, m, p);
  }
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  for (let i = 0; i < s.otpRate; i++) create(s, "otp", "sms");
  for (let i = 0; i < s.receiptRate; i++) create(s, "receipt", "email");
  for (let i = 0; i < s.socialRate; i++) create(s, "social", "push");

  // quiet hours over (time is compressed here)
  const wake = s.held.filter((m) => (m.heldUntil ?? 0) <= s.tick);
  if (wake.length) { s.held = s.held.filter((m) => (m.heldUntil ?? 0) > s.tick); wake.forEach((m) => { m.nextAt = s.tick; m.night = false; s.q.push(m); }); emit(s, `Morning in those users' timezones: ${wake.length} held campaign messages released.`, "ok"); }
  // collapse window closes → one summary push
  if (s.ana && s.tick - s.ana.start >= 4) {
    if (s.ana.n) create(s, "social", "push", { user: "Ana", text: `${s.ana.first} and ${s.ana.n} others liked your post` });
    if (s.ana.n) emit(s, `Collapse window closed: ${s.ana.n} likes became one push to Ana.`, "ok");
    s.ana = null;
  }

  Object.values(s.prov).forEach((p) => { p.acc = 0; p.rej = 0; });
  const rej0 = s.stats.rejects;
  const A = s.prov.smsA;
  // half-open probe after a cool-down
  if (A.open && s.tick - A.openedAt >= 5) {
    if (!A.down) { A.open = false; A.streak = 0; emit(s, "SMS A half-open probe succeeded → circuit CLOSED, traffic back to A.", "ok"); }
    else { A.openedAt = s.tick; emit(s, "SMS A half-open probe failed → circuit stays open.", "warn"); }
  }
  const order = (a: Msg, b: Msg) => (s.lanes ? LANE_RANK[a.lane] - LANE_RANK[b.lane] : 0) || a.id - b.id;
  const due = (ch: Ch) => s.q.filter((m) => !m.gone && m.ch === ch && m.nextAt <= s.tick).sort(order);
  runProvider(s, A.open && s.failover ? "smsB" : "smsA", due("sms"));
  runProvider(s, "push", due("push"));
  runProvider(s, "email", due("email"));
  s.q = s.q.filter((m) => !m.gone);
  s.lastRej = s.stats.rejects - rej0;
  if (s.tl.n) emit(s, `${s.tl.n} OTP(s) delivered late this tick, the worst after ${s.tl.max} ticks (SLO: 2).`, "bad");
  s.tl = { n: 0, max: 0 };

  s.camps.forEach((c) => {
    if (c.done || s.q.some((m) => m.camp === c.id) || s.held.some((m) => m.camp === c.id)) return;
    c.done = true;
    emit(s, `Campaign "${c.name}" finished: ${c.sent} sent in ${s.tick - c.t0} ticks${c.cancelled ? " (cancelled)" : ""}.`, c.cancelled ? "warn" : "ok");
  });
  const cancelledLive = s.camps.find((c) => c.cancelled && !s.killCheck && s.q.some((m) => m.camp === c.id));
  if (cancelledLive && s.tick % 2 === 0) emit(s, `Campaign "${cancelledLive.name}" was cancelled, but workers don't check: ${cancelledLive.afterCancel} sent since.`, "bad");
  if (s.lastRej > 50) once(s, `storm-${s.retry}-${s.throttle}`, `Provider rejected ${s.lastRej} calls this tick (429). ${s.retry === "immediate" ? "Every reject is retried next tick, so the load never drops." : ""}`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Lanes, throttling and a campaign",
    watch: "Steady traffic: 3 OTPs (SMS), 8 receipts (email) and 30 social pushes a tick. At t3 a campaign queues 3,000 pushes and 600 promo SMS on the bulk lane. Providers are paced by token buckets; OTPs and social pushes go first in their lanes, so OTP latency stays at 0–1 tick while the campaign drains with the leftover capacity.",
    lesson: "Separate lanes per priority and pace each provider; bulk uses only what's left.",
    setup: (s) => { at(s, 3, (x) => campaign(x, "Weekend sale", 3000, 600)); },
  },
  {
    id: "hol", tag: "gotcha", title: "One shared queue: OTPs behind a promo",
    watch: "One FIFO queue per channel. At t3 a campaign queues 1,500 promo SMS; SMS A sends 40 a tick, so every OTP requested after t3 waits behind ~30 ticks of promos (OTP p95 and 'late' climb, table shows waiting OTPs). At t14 priority lanes are on: waiting OTPs jump ahead and new ones go out the same tick.",
    lesson: "A shared queue lets bulk traffic block urgent traffic. Give transactional messages their own lane.",
    setup: (s) => {
      s.lanes = false;
      at(s, 3, (x) => campaign(x, "Flash promo", 0, 1500));
      at(s, 14, (x) => { x.lanes = true; emit(x, "Priority lanes ON: transactional → social → bulk.", "ok"); });
    },
  },
  {
    id: "outage", tag: "failure", title: "SMS provider outage: failover",
    watch: "At t4 SMS A starts returning 503s. Failover is OFF: OTPs retry with backoff and keep failing; nobody can log in (OTP latency climbs, the OTP table shows retries). At t12 failover is on: after 3 consecutive failures the circuit opens and OTPs go to SMS B. At t20 A recovers; the half-open probe closes the circuit and traffic returns.",
    lesson: "A circuit breaker turns a provider outage into a quick switch to a secondary, instead of every message timing out.",
    setup: (s) => {
      s.failover = false;
      at(s, 4, (x) => { x.prov.smsA.down = true; emit(x, "SMS A is down (503).", "bad"); });
      at(s, 12, (x) => { x.failover = true; emit(x, "Failover with circuit breaker ON.", "ok"); });
      at(s, 20, (x) => { x.prov.smsA.down = false; emit(x, "SMS A has recovered.", "ok"); });
    },
  },
  {
    id: "storm", tag: "failure", title: "Retry storm against a throttling provider",
    watch: "No client-side throttle and immediate retries. At t3 a campaign of 4,000 pushes starts: workers fire 900 calls a tick at a provider that accepts 300, the other 600 get 429 and are retried immediately, so rejects stay high and messages that lose 5 times are dead-lettered (lost). At t12 a token bucket and backoff with jitter are on: rejects drop to ~0 and nothing more is lost.",
    lesson: "Rate-limit on your side and retry with exponential backoff + jitter; immediate retries turn throttling into data loss.",
    setup: (s) => {
      s.throttle = false; s.retry = "immediate";
      at(s, 3, (x) => campaign(x, "Big launch", 4000, 0));
      at(s, 12, (x) => { x.throttle = true; x.retry = "backoff"; emit(x, "Token bucket per provider + exponential backoff with jitter ON.", "ok"); });
    },
  },
  {
    id: "dupes", tag: "gotcha", title: "Caller retries without an idempotency key",
    watch: "25% of OTP and receipt requests time out on the caller's side and are retried. Without dedupe, each retry is a new notification, so users get the same code or receipt twice (duplicates). At t12 the API dedupes by Idempotency-Key: retries return the original id and the duplicates stop.",
    lesson: "Every send API needs an idempotency key; retries must return the original result.",
    setup: (s) => {
      s.dedupe = false; s.callerRetryP = 0.25;
      at(s, 12, (x) => { x.dedupe = true; emit(x, "API now dedupes by Idempotency-Key.", "ok"); });
    },
  },
  {
    id: "prefs", tag: "gotcha", title: "Opt-outs and quiet hours",
    watch: "Preference checks and quiet hours are OFF. The campaign at t3 reaches users who opted out (15%) and users for whom it's the middle of the night (30%): 'sent against preferences'. At t14 both checks are on; the t15 campaign skips opted-out users and holds night-time ones until their morning (time is compressed: 8 ticks), then sends them.",
    lesson: "Check opt-outs and quiet hours (in the user's timezone) at send time, not when the campaign was created.",
    setup: (s) => {
      s.prefs = false; s.quiet = false;
      at(s, 3, (x) => campaign(x, "Newsletter #1", 1000, 0, { nightP: 0.3 }));
      at(s, 14, (x) => { x.prefs = true; x.quiet = true; emit(x, "Preference checks + quiet hours ON.", "ok"); });
      at(s, 15, (x) => campaign(x, "Newsletter #2", 1000, 0, { nightP: 0.3 }));
    },
  },
  {
    id: "viral", tag: "scale", title: "A viral post: one push per like",
    watch: "Collapsing is OFF. From t4 to t6 Ana's post gets 120 likes a tick, and each like is a push: her phone buzzes 360 times (Ana's phone panel, 'pushes to Ana'). At t14 collapsing is on: the next burst (t15–t17) sends one push for the first like and one summary when the 4-tick window closes.",
    lesson: "Collapse bursts per (user, post, event type): notify once now, summarise the rest.",
    setup: (s) => {
      s.collapse = false;
      [4, 5, 6].forEach((t) => at(s, t, (x) => { like(x, 120); if (t === 4) emit(x, "Ana's post goes viral: 120 likes a tick.", "warn"); }));
      at(s, 14, (x) => { x.collapse = true; emit(x, "Collapse window (4 ticks) ON for likes.", "ok"); });
      [15, 16, 17].forEach((t) => at(s, t, (x) => { like(x, 120); if (t === 15) emit(x, "Another burst: 120 likes a tick.", "warn"); }));
    },
  },
  {
    id: "tokens", tag: "failure", title: "Dead device tokens",
    watch: "30% of push tokens belong to uninstalled apps. Token cleanup is OFF, so APNs' 'Unregistered' answer is treated as transient: each dead message is retried with backoff, again and again, wasting calls and push capacity ('retries to dead tokens'). At t12 cleanup is on: one call, token deleted, no more retries.",
    lesson: "Classify errors: permanent ones (unregistered token, bad number, hard bounce) are never retried; clean the data instead.",
    setup: (s) => {
      s.tokenClean = false; s.deadP = 0.3;
      at(s, 3, (x) => campaign(x, "App update", 1500, 0));
      at(s, 12, (x) => { x.tokenClean = true; emit(x, "Unregistered tokens are now deleted on first error.", "ok"); });
      at(s, 13, (x) => campaign(x, "App update (EU)", 1500, 0));
    },
  },
  {
    id: "kill", tag: "failure", title: "Campaign with a broken link: the kill switch",
    watch: "At t3 a 6,000-push campaign starts with a broken link. At t6 the marketer cancels it, but workers don't check campaign status: everything already queued still goes out ('sent after cancel'). At t12 workers check status before every send; the remaining messages are dropped at once.",
    lesson: "Make campaigns cancellable: check the campaign's status (cached for a second) before each send.",
    setup: (s) => {
      s.killCheck = false;
      at(s, 3, (x) => campaign(x, "Spring sale (bad link)", 6000, 0));
      at(s, 6, (x) => { x.camps[0].cancelled = true; emit(x, `Marketing cancels "Spring sale" after ${x.camps[0].sent} sends.`, "warn"); });
      at(s, 12, (x) => { x.killCheck = true; const left = x.q.filter((m) => m.camp === 1).length; emit(x, `Kill switch: workers now check campaign status before sending. ${left} queued messages dropped.`, "ok"); });
    },
  },
];

export function NotifyPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "3 OTPs (SMS), 8 receipts (email) and 30 social pushes arrive every tick.", "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { lanes: o.lanes, throttle: o.throttle, retry: o.retry, failover: o.failover, dedupe: o.dedupe, prefs: o.prefs, quiet: o.quiet, collapse: o.collapse, tokenClean: o.tokenClean, killCheck: o.killCheck, callerRetryP: o.callerRetryP, deadP: o.deadP });
    hello(n); ref.current = n; setActive(null); force();
  };

  const lat = [...s.otpLat].sort((a, b) => a - b);
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : null;
  const waitingOtp = s.q.filter((m) => m.kind === "otp");
  const oldestOtp = waitingOtp.length ? s.tick - Math.min(...waitingOtp.map((m) => m.t0)) : 0;
  const metrics: Metric[] = [
    { label: "OTP p95 latency (ticks)", value: p95 === null ? "—" : Math.max(p95, oldestOtp > 2 ? oldestOtp : 0), tone: (p95 ?? 0) > 2 || oldestOtp > 2 ? "bad" : "ok" },
    { label: "OTPs late (> 2 ticks)", value: s.stats.otpLate, tone: s.stats.otpLate ? "bad" : "ok" },
    { label: "dead-lettered (gave up)", value: s.stats.dlq, tone: s.stats.dlq ? "bad" : "ok" },
    { label: "duplicates delivered", value: s.stats.dup, tone: s.stats.dup ? "bad" : "ok" },
    { label: "sent against preferences", value: s.stats.againstPrefs, tone: s.stats.againstPrefs ? "bad" : "ok" },
    { label: "provider rejects (this tick)", value: s.lastRej, tone: s.lastRej ? "bad" : "ok" },
    { label: "retries to dead tokens", value: s.stats.deadCalls, tone: s.stats.deadCalls ? "bad" : "ok" },
    { label: "sent after cancel", value: s.stats.afterCancel, tone: s.stats.afterCancel ? "bad" : "ok" },
    { label: "pushes to Ana", value: s.stats.anaPushes, tone: s.stats.anaPushes > 10 ? "bad" : "accent" },
  ];

  const controls = (
    <>
      <G title="Queues & sending">
        <Toggle on={s.lanes} label="Priority lanes" onChange={(v) => act((x) => { x.lanes = v; })} />
        <Toggle on={s.throttle} label="Token bucket per provider" onChange={(v) => act((x) => { x.throttle = v; })} />
        <Seg value={s.retry} options={[["backoff", "backoff + jitter"], ["immediate", "retry immediately"]]} onChange={(v) => act((x) => { x.retry = v; })} />
        <Toggle on={s.failover} label="Circuit breaker + failover" onChange={(v) => act((x) => { x.failover = v; })} />
        <Toggle on={s.killCheck} label="Check campaign status per send" onChange={(v) => act((x) => { x.killCheck = v; })} />
        <Toggle on={s.tokenClean} label="Delete unregistered tokens" onChange={(v) => act((x) => { x.tokenClean = v; })} />
      </G>
      <G title="Users & events">
        <Toggle on={s.dedupe} label="API idempotency key" onChange={(v) => act((x) => { x.dedupe = v; })} />
        <Toggle on={s.prefs} label="Respect opt-outs" onChange={(v) => act((x) => { x.prefs = v; })} />
        <Toggle on={s.quiet} label="Quiet hours" onChange={(v) => act((x) => { x.quiet = v; })} />
        <Toggle on={s.collapse} label="Collapse likes" onChange={(v) => act((x) => { x.collapse = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => campaign(x, "Manual campaign", 2000, 300))}>Launch campaign</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.prov.smsA.down = !x.prov.smsA.down; emit(x, `SMS A ${x.prov.smsA.down ? "down" : "recovered"}.`, x.prov.smsA.down ? "bad" : "ok"); })}>{s.prov.smsA.down ? "Recover SMS A" : "Break SMS A"}</button>
        <button className="btn btn-sm" onClick={() => act((x) => { like(x, 120); emit(x, "120 likes on Ana's post.", "warn"); })}>120 likes for Ana</button>
      </G>
    </>
  );

  const depth = (pred: (m: Msg) => boolean) => s.q.filter(pred).length;
  const laneCards: [string, (m: Msg) => boolean][] = s.lanes
    ? [["Transactional lane", (m) => m.lane === "tx"], ["Social lane", (m) => m.lane === "social"], ["Bulk lane", (m) => m.lane === "bulk"]]
    : [["Shared queue (SMS)", (m) => m.ch === "sms"], ["Shared queue (push)", (m) => m.ch === "push"], ["Shared queue (email)", (m) => m.ch === "email"]];
  const pids: PId[] = ["smsA", "smsB", "push", "email"];

  return (
    <Shell name="notify" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-label">{s.lanes ? "Priority lanes" : "One FIFO queue per channel"}</div>
      <div className="sim-grid cols-3">
        {laneCards.map(([name, pred]) => {
          const n = depth(pred), otp = s.q.filter((m) => pred(m) && m.kind === "otp").length;
          return (
            <div key={name} className={`sim-card ${otp && oldestOtp > 2 ? "is-down" : ""}`}>
              <span className="sim-card-head"><b>{name}</b><span className="sim-tag">{n} queued</span></span>
              <span className={`sim-bar ${otp && oldestOtp > 2 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, n / 30)}%` }} /><em>{otp ? `${otp} OTP(s) waiting, oldest ${oldestOtp} tick(s)` : n ? "flowing" : "empty"}</em></span>
            </div>
          );
        })}
      </div>
      <div className="sim-label">Providers (capacity per tick)</div>
      <div className="sim-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
        {pids.map((id) => {
          const p = s.prov[id];
          const used = id === "smsB" && !(s.prov.smsA.open && s.failover) ? "standby" : null;
          return (
            <div key={id} className={`sim-card ${p.down ? "is-down" : p.open ? "is-warn" : used ? "is-off" : ""}`}>
              <span className="sim-card-head"><b>{p.name}</b><span className={`sim-tag ${p.down ? "is-bad" : p.open ? "is-accent" : "is-ok"}`}>{p.down ? "503" : p.open ? "circuit open" : used ?? "ok"}</span></span>
              <span className={`sim-bar ${p.rej ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (p.acc / p.cap) * 100)}%` }} /><em>{p.acc}/{p.cap} sent{p.rej ? ` · ${p.rej} rejected` : ""}</em></span>
            </div>
          );
        })}
      </div>
      <div className="sim-grid cols-2">
        <div className="sim-card">
          <span className="sim-card-head"><b>Latest OTPs</b><span className="sim-tag">SLO 2 ticks</span></span>
          <div className="sim-table-wrap">
            <table className="sim-table">
              <thead><tr><th>user</th><th>asked</th><th>state</th><th>via</th></tr></thead>
              <tbody>
                {s.otps.slice(0, 6).map((o) => (
                  <tr key={o.id} className={o.st === "failed" ? "is-bad" : o.t1 !== undefined ? (o.t1 - o.t0 > 2 ? "is-warn" : "is-ok") : s.tick - o.t0 > 2 ? "is-bad" : ""}>
                    <td>{o.user}</td><td>t{o.t0}</td><td>{o.t1 !== undefined ? `delivered in ${o.t1 - o.t0}` : o.st === "queued" ? `waiting ${s.tick - o.t0}` : o.st}</td><td>{o.via ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="sim-card">
          <span className="sim-card-head"><b>Ana&apos;s phone</b><span className={`sim-tag ${s.stats.anaPushes > 10 ? "is-bad" : ""}`}>{s.stats.anaPushes} pushes</span></span>
          <ul className="sim-list">
            {s.anaFeed.length ? s.anaFeed.map((t, i) => <li key={i}>🔔 {t}</li>) : <li className="muted">quiet</li>}
          </ul>
          {s.camps.length > 0 && (
            <>
              <span className="sim-label">Campaigns</span>
              {s.camps.slice(-2).map((c) => (
                <span key={c.id} className={`sim-bar ${c.cancelled && c.afterCancel ? "is-bad" : ""}`}><span style={{ width: `${c.total ? (c.sent / c.total) * 100 : 0}%` }} /><em>{c.name}: {fmtN(c.sent)}/{fmtN(c.total)}{c.cancelled ? " · cancelled" : ""}</em></span>
              ))}
              {s.held.length > 0 && <span className="small muted">{s.held.length} held for quiet hours</span>}
            </>
          )}
        </div>
      </div>
    </Shell>
  );
}
