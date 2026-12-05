"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Payments: client idempotency keys, PSP keys, timeouts with four retry policies, a guarded state
   machine fed by sync responses + webhooks (duplicated / out of order) + a recovery job, a double-entry
   ledger written atomically or not, crashes, and nightly reconciliation. Deterministic (seeded). */

type PSt = "processing" | "unknown" | "captured" | "failed" | "refunded";
type Policy = "same" | "new" | "fail" | "unknown";
interface Intent { id: number; amount: number }
interface Pay { id: number; intent: number; amount: number; st: PSt; base: string; key: string; attempt: number; charges: string[]; t0: number; postings: number; idem: string | null }
interface Charge { id: string; key: string; pay: number; intent: number; amount: number; st: "succeeded" | "refunded" }
interface Entry { t: number; pay: number; acct: string; dr: number; cr: number; note: string }
type Job =
  | { at: number; kind: "req"; intent: number; idem: string | null }
  | { at: number; kind: "psp"; pay: number; key: string; lost: boolean }
  | { at: number; kind: "resp"; pay: number; charge: string | null; timeout: boolean }
  | { at: number; kind: "hook"; ev: string; charge: string; type: "succeeded" | "refunded" }
  | { at: number; kind: "refund"; pay: number }
  | { at: number; kind: "query"; pay: number };
interface St {
  tick: number; log: LogLine[]; seed: number;
  intents: Intent[]; pays: Pay[]; charges: Map<string, Charge>; byKey: Map<string, string>; idem: Map<string, { st: "in_progress" | "done"; pay: number }>;
  ledger: Entry[]; jobs: Job[]; seen: Set<string>;
  clientKey: boolean; policy: Policy; guard: boolean; atomic: boolean; recovery: boolean; hooks: boolean; dupP: number; reorder: boolean; timeoutP: number; refundP: number; rate: number; dbl: boolean;
  crashNext: number; splitNext: number; loseNext: number;
  stats: { replays: number; inflight409: number; dupPostings: number; ignored: number; recon: string[] | null; reconAt: number };
  script: { at: number; run: (s: St) => void }[];
  nextIntent: number; nextPay: number; nextCharge: number; nextEv: number;
}

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const pay = (s: St, id: number) => s.pays.find((p) => p.id === id)!;
const push = (s: St, j: Job) => s.jobs.push(j);

function init(seed = 5): St {
  return {
    tick: 0, log: [], seed,
    intents: [], pays: [], charges: new Map(), byKey: new Map(), idem: new Map(), ledger: [], jobs: [], seen: new Set(),
    clientKey: true, policy: "unknown", guard: true, atomic: true, recovery: true, hooks: true, dupP: 0, reorder: false, timeoutP: 0, refundP: 0, rate: 3, dbl: false,
    crashNext: 0, splitNext: 0, loseNext: 0,
    stats: { replays: 0, inflight409: 0, dupPostings: 0, ignored: 0, recon: null, reconAt: 0 },
    script: [], nextIntent: 1, nextPay: 1, nextCharge: 1, nextEv: 1,
  };
}

/* ── customer ── */
function buy(s: St, dbl = s.dbl) {
  const it: Intent = { id: s.nextIntent++, amount: 1000 + Math.floor(rnd(s) * 190) * 100 };
  s.intents.push(it);
  const idem = s.clientKey ? `ik_${it.id}` : null;
  push(s, { at: s.tick + 1, kind: "req", intent: it.id, idem });
  if (dbl) { push(s, { at: s.tick + 1, kind: "req", intent: it.id, idem }); emit(s, `Customer double-clicks Pay for order ${it.id} (${usd(it.amount)}): two requests${idem ? ` with the same key ${idem}` : " and no idempotency key"}.`, "warn"); }
}

/* ── payment service ── */
function onReq(s: St, j: Extract<Job, { kind: "req" }>) {
  const it = s.intents.find((x) => x.id === j.intent)!;
  if (j.idem) {
    const prior = s.idem.get(j.idem);
    if (prior) {
      if (prior.st === "done") { s.stats.replays++; emit(s, `Request with key ${j.idem} again → stored response replayed (payment ${prior.pay}, ${pay(s, prior.pay).st}). No new charge.`, "ok"); }
      else { s.stats.inflight409++; emit(s, `Request with key ${j.idem} again while the first is still running → 409 "in progress". No new charge.`, "ok"); }
      return;
    }
  }
  const p: Pay = { id: s.nextPay++, intent: it.id, amount: it.amount, st: "processing", base: j.idem ?? `pay${s.nextPay - 1}`, key: "", attempt: 1, charges: [], t0: s.tick, postings: 0, idem: j.idem };
  p.key = `${p.base}:a1`;
  s.pays.push(p);
  if (j.idem) s.idem.set(j.idem, { st: "in_progress", pay: p.id });
  emit(s, `Payment ${p.id} for order ${it.id}: intent saved as 'processing' with PSP key ${p.key}, then the PSP is called.`);
  callPsp(s, p);
}
function callPsp(s: St, p: Pay) {
  const lost = s.loseNext > 0 || rnd(s) < s.timeoutP;
  if (s.loseNext > 0) s.loseNext--;
  push(s, { at: s.tick + 1, kind: "psp", pay: p.id, key: p.key, lost });
}

/* ── PSP ── */
function onPsp(s: St, j: Extract<Job, { kind: "psp" }>) {
  const p = pay(s, j.pay);
  let cid = s.byKey.get(j.key);
  if (cid) emit(s, `PSP has already seen key ${j.key}: returns the original charge ${cid} instead of charging again.`, "ok");
  else {
    cid = `ch_${s.nextCharge++}`;
    s.charges.set(cid, { id: cid, key: j.key, pay: p.id, intent: p.intent, amount: p.amount, st: "succeeded" });
    s.byKey.set(j.key, cid);
    p.charges.push(cid);
    const others = Array.from(s.charges.values()).filter((c) => c.intent === p.intent && c.st === "succeeded");
    if (others.length > 1) emit(s, `PSP charged the customer AGAIN for order ${p.intent} (${others.map((c) => c.id).join(", ")}): a new key looks like a new payment.`, "bad");
    if (s.hooks) {
      const ev = `ev_${s.nextEv++}`;
      const d = s.reorder ? 6 : 2 + Math.floor(rnd(s) * 2);
      push(s, { at: s.tick + d, kind: "hook", ev, charge: cid, type: "succeeded" });
      if (rnd(s) < s.dupP) push(s, { at: s.tick + d + 2, kind: "hook", ev, charge: cid, type: "succeeded" });
    }
  }
  if (j.lost) { push(s, { at: s.tick + 2, kind: "resp", pay: p.id, charge: null, timeout: true }); return; }
  push(s, { at: s.tick + 1, kind: "resp", pay: p.id, charge: cid, timeout: false });
}

/* ── guarded transitions + ledger ── */
function capture(s: St, p: Pay, cid: string, via: string) {
  if (s.guard && p.st !== "processing" && p.st !== "unknown") {
    s.stats.ignored++;
    emit(s, `${via}: payment ${p.id} is already ${p.st} → CAS matched 0 rows, nothing posted.`);
    return;
  }
  if (!s.guard && (p.st === "captured" || p.st === "refunded")) emit(s, `${via}: payment ${p.id} is ${p.st} but the handler applies 'captured' blindly and posts entries again.`, "bad");
  p.st = "captured";
  post(s, p, [["psp_receivable", p.amount, 0], ["merchant_payable", 0, p.amount - fee(p)], ["revenue:fees", 0, fee(p)]], `capture ${cid}`);
  if (p.idem) s.idem.set(p.idem, { st: "done", pay: p.id });
  if (via === "sync") emit(s, `Payment ${p.id} captured (${usd(p.amount)}): 3 balanced ledger entries + outbox event in one transaction.`, "ok");
  else emit(s, `${via} resolved payment ${p.id} → captured.`, "ok");
  if (rnd(s) < s.refundP) push(s, { at: s.tick + 2, kind: "refund", pay: p.id });
}
const fee = (p: Pay) => Math.round(p.amount * 0.029);
function post(s: St, p: Pay, lines: [string, number, number][], note: string) {
  p.postings++;
  if (p.postings > 1 && note.startsWith("capture")) s.stats.dupPostings++;
  if (!s.atomic && s.splitNext > 0) {
    s.splitNext--;
    const [a, dr, cr] = lines[0];
    s.ledger.push({ t: s.tick, pay: p.id, acct: a, dr, cr, note });
    emit(s, `Ledger entries for payment ${p.id} written one at a time; the process died after the first. The books are now off by ${usd(dr || cr)}.`, "bad");
    return;
  }
  lines.forEach(([a, dr, cr]) => s.ledger.push({ t: s.tick, pay: p.id, acct: a, dr, cr, note }));
}
function refundApplied(s: St, p: Pay, via: string): boolean {
  if (s.guard && p.st !== "captured") {
    if (p.st === "refunded") { s.stats.ignored++; emit(s, `${via}: payment ${p.id} already refunded → ignored.`); return true; }
    emit(s, `${via}: 'refunded' arrived for payment ${p.id} while it's ${p.st}. Not a valid transition yet → reply 409 so the PSP redelivers later.`, "warn");
    return false;
  }
  p.st = "refunded";
  post(s, p, [["merchant_payable", p.amount - fee(p), 0], ["revenue:fees", fee(p), 0], ["psp_receivable", 0, p.amount]], "refund");
  emit(s, `${via}: payment ${p.id} refunded (reversing entries posted).`);
  return true;
}

function onResp(s: St, j: Extract<Job, { kind: "resp" }>) {
  const p = pay(s, j.pay);
  if (!j.timeout && j.charge) {
    if (s.crashNext > 0) { s.crashNext--; emit(s, `PSP returned success for payment ${p.id} (${j.charge}), but the service crashed before committing. The DB still says 'processing'.`, "bad"); return; }
    capture(s, p, j.charge, "sync");
    return;
  }
  // timeout: the charge may or may not have happened
  emit(s, `Payment ${p.id}: PSP call timed out. Did it charge? We don't know.`, "warn");
  if (s.policy === "same") { p.attempt++; emit(s, `Retrying payment ${p.id} with the SAME key ${p.key}.`); callPsp(s, p); }
  else if (s.policy === "new") { p.attempt++; p.key = `${p.base}:a${p.attempt}`; emit(s, `Retrying payment ${p.id} with a NEW key ${p.key}.`, "warn"); callPsp(s, p); }
  else if (s.policy === "fail") {
    p.st = "failed"; if (p.idem) s.idem.set(p.idem, { st: "done", pay: p.id });
    emit(s, `Payment ${p.id} marked FAILED. The customer sees "payment failed" and tries again.`, "bad");
    const it = s.intents.find((x) => x.id === p.intent)!;
    push(s, { at: s.tick + 2, kind: "req", intent: it.id, idem: s.clientKey ? `ik_${it.id}_retry${p.id}` : null });
  } else { p.st = "unknown"; emit(s, `Payment ${p.id} marked UNKNOWN; the customer sees "processing". Status query with the same key in 2 ticks.`); push(s, { at: s.tick + 2, kind: "query", pay: p.id }); }
}

function onQuery(s: St, p: Pay, via: string) {
  const cid = s.byKey.get(p.key);
  if (cid) { emit(s, `${via}: PSP says key ${p.key} → ${cid} succeeded.`); capture(s, p, cid, via); }
  else { emit(s, `${via}: PSP never saw key ${p.key}. Safe to send it again with the same key.`); callPsp(s, p); }
}

function onHook(s: St, j: Extract<Job, { kind: "hook" }>) {
  const c = s.charges.get(j.charge)!;
  const p = pay(s, c.pay);
  if (s.guard && s.seen.has(`${j.ev}:${j.type}`)) { s.stats.ignored++; emit(s, `Webhook ${j.ev} (${j.type}) delivered again → already processed, ignored.`); return; }
  if (j.type === "succeeded") { s.seen.add(`${j.ev}:${j.type}`); capture(s, p, c.id, `Webhook ${j.ev}`); return; }
  if (refundApplied(s, p, `Webhook ${j.ev}`)) s.seen.add(`${j.ev}:${j.type}`);
  else push(s, { at: s.tick + 3, kind: "hook", ev: j.ev, charge: j.charge, type: "refunded" });
}

function onRefund(s: St, p: Pay) {
  const cid = p.charges.find((x) => s.charges.get(x)?.st === "succeeded") ?? s.byKey.get(p.key);
  if (!cid || p.st !== "captured") return;
  s.charges.get(cid)!.st = "refunded";
  emit(s, `Merchant refunds payment ${p.id}. PSP refunds ${cid}.`);
  if (s.hooks) {
    const ev = `ev_${s.nextEv++}`;
    push(s, { at: s.tick + 1, kind: "hook", ev, charge: cid, type: "refunded" });
    if (rnd(s) < s.dupP) push(s, { at: s.tick + 3, kind: "hook", ev, charge: cid, type: "refunded" });
  } else refundApplied(s, p, "Refund response");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (s.rate && s.tick % s.rate === 0) buy(s);
  const due = s.jobs.filter((j) => j.at <= s.tick);
  s.jobs = s.jobs.filter((j) => j.at > s.tick);
  for (const j of due) {
    if (j.kind === "req") onReq(s, j);
    else if (j.kind === "psp") onPsp(s, j);
    else if (j.kind === "resp") onResp(s, j);
    else if (j.kind === "hook") onHook(s, j);
    else if (j.kind === "refund") onRefund(s, pay(s, j.pay));
    else if (j.kind === "query") { const p = pay(s, j.pay); if (p.st === "unknown" || p.st === "processing") onQuery(s, p, "Status query"); }
  }
  if (s.recovery && s.tick % 3 === 0) {
    s.pays.filter((p) => (p.st === "processing" || p.st === "unknown") && s.tick - p.t0 >= 4 && !s.jobs.some((j) => "pay" in j && j.pay === p.id))
      .forEach((p) => onQuery(s, p, "Recovery job"));
  }
}

function reconcile(s: St) {
  const out: string[] = [];
  // like a real nightly run, only look at payments old enough to have settled (skip the last few ticks)
  const settled = (c: Charge) => pay(s, c.pay).t0 <= s.tick - 5;
  const live = Array.from(s.charges.values()).filter((c) => c.st === "succeeded" && settled(c));
  const missing = live.filter((c) => pay(s, c.pay).st !== "captured");
  const byIntent = new Map<number, number>();
  live.forEach((c) => byIntent.set(c.intent, (byIntent.get(c.intent) ?? 0) + 1));
  const twice = Array.from(byIntent.values()).filter((n) => n > 1).length;
  const dupPost = s.pays.filter((p) => p.postings > (p.st === "refunded" ? 2 : 1)).length;
  const refundsMissed = Array.from(s.charges.values()).filter((c) => c.st === "refunded" && settled(c) && pay(s, c.pay).st !== "refunded").length;
  const bal = s.ledger.reduce((a, e) => a + e.dr - e.cr, 0);
  if (missing.length) out.push(`${missing.length} charge(s) taken at the PSP but our payment says ${Array.from(new Set(missing.map((c) => pay(s, c.pay).st))).join("/")}`);
  if (twice) out.push(`${twice} order(s) where the customer was charged more than once`);
  if (dupPost) out.push(`${dupPost} payment(s) posted to the ledger more than once`);
  if (refundsMissed) out.push(`${refundsMissed} refund(s) done at the PSP but not recorded`);
  if (bal !== 0) out.push(`ledger out of balance by ${usd(Math.abs(bal))}`);
  s.stats.recon = out; s.stats.reconAt = s.tick;
  if (out.length) out.forEach((o) => emit(s, `Reconciliation: ${o}.`, "bad"));
  else emit(s, `Reconciliation: ledger, payments and PSP records all match (${live.length} live charges).`, "ok");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "One payment, end to end",
    watch: "Each order saves its intent ('processing') with a PSP key, calls the PSP, then captures in one transaction: state change + 3 balanced ledger entries. A moment later the PSP's webhook arrives for the same charge and the guarded transition ignores it. Reconciliation runs at t20.",
    lesson: "Record intent before calling out; apply results through a guarded state machine; write balanced entries atomically.",
    setup: (s) => { at(s, 20, reconcile); },
  },
  {
    id: "dbl", tag: "gotcha", title: "Double-click with no idempotency key",
    watch: "Every customer double-clicks Pay and the client sends no Idempotency-Key, so each click becomes a separate payment and a separate charge. From t12 the client sends a key: the second request is answered from the idempotency table ('in progress' or the stored result).",
    lesson: "The client creates one key per purchase and reuses it on every retry; the server stores key → result.",
    setup: (s) => { s.clientKey = false; s.dbl = true; at(s, 12, (x) => { x.clientKey = true; emit(x, "Client now sends an Idempotency-Key.", "ok"); }); at(s, 22, reconcile); },
  },
  {
    id: "newkey", tag: "failure", title: "Timeout → retry with a new key",
    watch: "Half of the PSP responses are lost, though the charges went through. The service retries with a NEW key, which the PSP treats as a new payment: customers are charged twice. Reconciliation at t20 finds them.",
    lesson: "A retry of a call that may have succeeded must use the same idempotency key.",
    setup: (s) => { s.timeoutP = 0.6; s.policy = "new"; s.hooks = false; at(s, 20, reconcile); },
  },
  {
    id: "fail", tag: "failure", title: "Timeout treated as failure",
    watch: "Lost responses are marked FAILED. The customer was actually charged, sees 'payment failed', and pays again: two charges for one order, and one payment says failed while the PSP has the money. Reconciliation at t22 lists both problems.",
    lesson: "A timeout is 'unknown', not 'failed'. Resolve it before telling the customer anything final.",
    setup: (s) => { s.timeoutP = 0.5; s.policy = "fail"; s.hooks = false; at(s, 22, reconcile); },
  },
  {
    id: "unknown", tag: "basics", title: "Timeout → unknown → resolved",
    watch: "Same lost responses, but payments go to UNKNOWN and a status query with the same key asks the PSP what happened. Every payment ends captured exactly once; reconciliation at t20 is clean.",
    lesson: "Mark unknown, then retry with the same key, query status, or wait for the webhook. All three are safe.",
    setup: (s) => { s.timeoutP = 0.5; s.policy = "unknown"; at(s, 20, reconcile); },
  },
  {
    id: "hooks", tag: "gotcha", title: "Duplicate & out-of-order webhooks",
    watch: "Webhooks are delivered twice and the 'succeeded' event arrives after the refund. The handler applies them blindly: payments are posted to the ledger twice and refunded payments flip back to captured. At t16 the handler starts deduping event ids and using guarded transitions; reconciliation at t28 still finds the damage done before that.",
    lesson: "Webhooks are at-least-once and unordered: dedupe by event id and apply through the state machine.",
    setup: (s) => { s.guard = false; s.dupP = 0.6; s.reorder = true; s.refundP = 0.5; at(s, 16, (x) => { x.guard = true; emit(x, "Webhook handler: dedupe + guarded transitions ON.", "ok"); }); at(s, 28, reconcile); },
  },
  {
    id: "crash", tag: "failure", title: "Crash after the PSP charged",
    watch: "Webhooks are off. Three times the service crashes right after the PSP returns success, so those payments sit in 'processing' while the customer has been charged. At t14 the recovery job is turned on: it asks the PSP about stuck payments using their saved keys and finishes them.",
    lesson: "Because intent and key were saved before the call, a recovery job can always find out what happened.",
    setup: (s) => { s.hooks = false; s.recovery = false; at(s, 2, (x) => { x.crashNext = 3; }); at(s, 14, (x) => { x.recovery = true; emit(x, "Recovery job ON.", "ok"); }); at(s, 22, reconcile); },
  },
  {
    id: "split", tag: "durability", title: "Ledger entries written one by one",
    watch: "Ledger entries are inserted separately, and twice the process dies after the first insert. The trial balance (sum of debits − credits) is no longer zero and nobody can tell where the money went. From t14 entries are written in one transaction; the old damage needs correcting entries, which reconciliation flags at t20.",
    lesson: "All entries of a ledger transaction commit together, and the 'sum is zero' invariant is checked continuously.",
    setup: (s) => { s.atomic = false; at(s, 3, (x) => { x.splitNext = 1; }); at(s, 8, (x) => { x.splitNext = 1; }); at(s, 14, (x) => { x.atomic = true; emit(x, "Ledger entries now written in one transaction.", "ok"); }); at(s, 20, reconcile); },
  },
  {
    id: "recon", tag: "durability", title: "Nightly reconciliation finds it all",
    watch: "A messy day: timeouts treated as failures, blind webhooks with duplicates, refunds. At t30 reconciliation compares the PSP's records with payments and the ledger, and lists every category of problem.",
    lesson: "However good the code, compare your ledger with the PSP and bank every day and work every mismatch.",
    setup: (s) => { s.timeoutP = 0.3; s.policy = "fail"; s.guard = false; s.dupP = 0.4; s.refundP = 0.3; at(s, 30, reconcile); },
  },
];

export function PayPlayground() {
  const ref = useRef<St>(null as unknown as St);
  if (!ref.current) ref.current = init();
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { clientKey: o.clientKey, policy: o.policy, guard: o.guard, atomic: o.atomic, recovery: o.recovery, hooks: o.hooks, dupP: o.dupP, reorder: o.reorder, timeoutP: o.timeoutP, refundP: o.refundP, rate: o.rate, dbl: o.dbl });
    ref.current = n; setActive(null); force();
  };

  const live = Array.from(s.charges.values()).filter((c) => c.st === "succeeded");
  const perIntent = new Map<number, number>();
  live.forEach((c) => perIntent.set(c.intent, (perIntent.get(c.intent) ?? 0) + 1));
  const twice = Array.from(perIntent.values()).filter((n) => n > 1).length;
  const takenNotCaptured = live.filter((c) => pay(s, c.pay).st === "failed").length;
  const stuck = s.pays.filter((p) => (p.st === "processing" || p.st === "unknown") && s.tick - p.t0 > 5).length;
  const bal = s.ledger.reduce((a, e) => a + e.dr - e.cr, 0);
  const metrics: Metric[] = [
    { label: "payments captured", value: s.pays.filter((p) => p.st === "captured" || p.st === "refunded").length, tone: "ok" },
    { label: "customers charged twice", value: twice, tone: twice ? "bad" : "ok" },
    { label: "charged, but we say failed", value: takenNotCaptured, tone: takenNotCaptured ? "bad" : "ok" },
    { label: "stuck processing / unknown", value: stuck, tone: stuck ? "bad" : "ok" },
    { label: "duplicate ledger postings", value: s.stats.dupPostings, tone: s.stats.dupPostings ? "bad" : "ok" },
    { label: "ledger trial balance", value: bal === 0 ? "0 ✓" : usd(bal), tone: bal === 0 ? "ok" : "bad" },
    { label: "retries answered by idempotency", value: s.stats.replays + s.stats.inflight409, tone: "accent" },
    { label: "duplicates ignored (guards)", value: s.stats.ignored },
  ];

  const controls = (
    <>
      <G title="Idempotency & retries">
        <Toggle on={s.clientKey} label="Client sends Idempotency-Key" onChange={(v) => act((x) => { x.clientKey = v; })} />
        <div className="small">On PSP timeout:</div>
        <Seg value={s.policy} options={[["unknown", "unknown + query"], ["same", "retry same key"], ["new", "retry new key"], ["fail", "mark failed"]]} onChange={(v) => act((x) => { x.policy = v; })} />
        <label className="pg-slider">responses lost <input type="range" min={0} max={0.8} step={0.1} value={s.timeoutP} onChange={(e) => act((x) => { x.timeoutP = +e.target.value; })} /> <b>{Math.round(s.timeoutP * 100)}%</b></label>
      </G>
      <G title="State & ledger">
        <Toggle on={s.guard} label="Guarded transitions + webhook dedupe" onChange={(v) => act((x) => { x.guard = v; })} />
        <Toggle on={s.atomic} label="Ledger entries in one transaction" onChange={(v) => act((x) => { x.atomic = v; })} />
        <Toggle on={s.recovery} label="Recovery job for stuck payments" onChange={(v) => act((x) => { x.recovery = v; })} />
        <Toggle on={s.hooks} label="PSP sends webhooks" onChange={(v) => act((x) => { x.hooks = v; })} />
      </G>
      <G title="Make trouble">
        <button className="btn btn-sm" onClick={() => act((x) => buy(x, true))}>Customer double-clicks</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.loseNext++; emit(x, "The next PSP response will be lost.", "warn"); })}>Lose next PSP response</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.crashNext++; emit(x, "The service will crash after the next PSP success.", "warn"); })}>Crash after next charge</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.atomic = false; x.splitNext++; emit(x, "The next ledger write will be cut short.", "warn"); })}>Crash mid ledger write</button>
        <button className="btn btn-sm btn-primary" onClick={() => act(reconcile)}>Run reconciliation</button>
      </G>
    </>
  );

  const rows = s.pays.slice(-8).reverse();
  return (
    <Shell name="pay" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>checkout</em><b>{s.clientKey ? "sends Idempotency-Key" : "no key"}</b></span>
        <span><em>idempotency table</em><b>{s.idem.size} keys</b></span>
        <span><em>payments</em><b>{s.pays.length} · {s.pays.filter((p) => p.st === "processing" || p.st === "unknown").length} pending</b></span>
        <span><em>PSP charges</em><b>{s.charges.size} ({live.length} live)</b></span>
        <span><em>webhooks queued</em><b>{s.jobs.filter((j) => j.kind === "hook").length}</b></span>
        <span className={bal === 0 ? "is-ok" : "is-bad"}><em>trial balance</em><b>{bal === 0 ? "0 ✓" : usd(bal)}</b></span>
      </div>
      {s.stats.recon && (
        <div className={`sim-box ${s.stats.recon.length ? "is-down" : ""}`}>
          <b>Reconciliation at t{s.stats.reconAt}</b>
          <span className="small">{s.stats.recon.length ? s.stats.recon.join(" · ") : "everything matches"}</span>
        </div>
      )}
      <div className="sim-label">Payments (our records) vs PSP charges</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>payment</th><th>order</th><th>amount</th><th>idempotency key</th><th>PSP key</th><th>state</th><th>PSP charges</th><th>postings</th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const sib = Array.from(s.charges.values()).filter((c) => c.intent === p.intent && c.st === "succeeded").length;
              const bad = sib > 1 || (p.st === "failed" && p.charges.length > 0) || p.postings > (p.st === "refunded" ? 2 : 1);
              return (
                <tr key={p.id} className={bad ? "is-bad" : p.st === "unknown" || p.st === "processing" ? "is-warn" : ""}>
                  <td>{p.id}</td><td>{p.intent}</td><td>{usd(p.amount)}</td><td className="sim-mono">{p.idem ?? "—"}</td><td className="sim-mono">{p.key}</td><td>{p.st}</td>
                  <td>{p.charges.map((c) => `${c}${s.charges.get(c)?.st === "refunded" ? " (refunded)" : ""}`).join(", ") || "—"}</td><td>{p.postings}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="sim-label">Ledger (latest entries · append-only)</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>t</th><th>payment</th><th>account</th><th>debit</th><th>credit</th><th>for</th></tr></thead>
          <tbody>
            {s.ledger.slice(-9).reverse().map((e, i) => (
              <tr key={i}><td>{e.t}</td><td>{e.pay}</td><td className="sim-mono">{e.acct}</td><td>{e.dr ? usd(e.dr) : ""}</td><td>{e.cr ? usd(e.cr) : ""}</td><td>{e.note}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
