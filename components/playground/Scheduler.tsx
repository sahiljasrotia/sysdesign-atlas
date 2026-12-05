"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Distributed job scheduler. 1 tick = 1 second. Executions live in a store; two dispatchers (one active,
   one standby) own the shard through a lease with a fencing token, preload due executions and fire them
   into a queue; 24 worker slots claim with a lease (optionally heartbeating), run, and finish. A sweeper
   re-queues expired leases. Three tenants, recurring jobs, a top-of-minute herd, retries, DLQ, misfires. */

const SLOTS = 24;
const LEASE = 5; // worker lease, seconds
const DLEASE = 3; // dispatcher lease
const PRELOAD = 10; // dispatcher loads executions due in the next 10 s
const MINUTE = 20; // a "minute" boundary every 20 ticks keeps the herd frequent enough to watch
const TENANTS = ["A · bulk import", "B · billing", "C · reports"];
const TCOLOR = ["var(--accent)", "var(--ok)", "var(--warn)"];

type Status = "pending" | "queued" | "running" | "done" | "wait" | "dead";
interface Exec { id: number; key: string; t: number; due: number; dur: number; status: Status; attempt: number; owner: number; leaseUntil: number; effects: number; started: boolean; recurring?: boolean; herd?: boolean }
interface Run { ex: number; left: number; elapsed: number }
interface Worker { alive: boolean; run: Run | null }
interface Disp { name: string; state: "active" | "standby" | "paused" | "down"; token: number; leaseUntil: number; wheel: Set<number>; wakeAt: number }
interface Def { id: number; every: number; next: number }

interface St {
  tick: number; log: LogLine[]; seed: number;
  findMode: "bucket" | "scan"; lease: "hb" | "nohb" | "flag"; fencing: boolean; idem: boolean; retry: "backoff" | "immediate"; order: "fair" | "fifo"; jitter: boolean; misfire: "once" | "all" | "skip";
  ex: Exec[]; queue: number[]; workers: Worker[]; disp: Disp[]; defs: Def[]; storeToken: number;
  stored: number; growth: number; nextScan: number; extraB: number; failTicks: number[]; breaker: boolean; longC: boolean; herdSize: number; bTenantDown: [number, number] | null; fairCap: number;
  lags: { t: number; tenant: number; lag: number }[];
  stats: { dup: number; absorbed: number; retries: number; dead: number; rejected: number; stuck: number; retriesTick: number; misfired: number; catchup: number };
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (t: number) => { const m = Math.floor(t / MINUTE), sec = Math.round(((t % MINUTE) / MINUTE) * 60); return `02:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`; };

function init(seed = 5): St {
  return {
    tick: 0, log: [], seed,
    findMode: "bucket", lease: "hb", fencing: true, idem: true, retry: "backoff", order: "fair", jitter: true, misfire: "once",
    ex: [], queue: [], workers: Array.from({ length: SLOTS }, () => ({ alive: true, run: null })),
    disp: [
      { name: "D1", state: "active", token: 1, leaseUntil: DLEASE, wheel: new Set(), wakeAt: 0 },
      { name: "D2", state: "standby", token: 0, leaseUntil: 0, wheel: new Set(), wakeAt: 0 },
    ],
    defs: Array.from({ length: 10 }, (_, i) => ({ id: i, every: 5, next: 1 + (i % 5) })), storeToken: 1,
    stored: 300_000, growth: 0, nextScan: 0, extraB: 0, failTicks: [], breaker: false, longC: false, herdSize: 120, bTenantDown: null, fairCap: 8,
    lags: [], stats: { dup: 0, absorbed: 0, retries: 0, dead: 0, rejected: 0, stuck: 0, retriesTick: 0, misfired: 0, catchup: 0 },
    flags: {}, script: [],
  };
}

function add(s: St, t: number, due: number, dur: number, extra: Partial<Exec> = {}, label?: string) {
  const id = s.ex.length;
  s.ex.push({ id, key: label ?? `${"abc"[t]}${id}@${clock(due)}`, t, due, dur, status: "pending", attempt: 0, owner: -1, leaseUntil: 0, effects: 0, started: false, ...extra });
}

/* store write from a dispatcher: rejected when the fencing token is stale */
function fire(s: St, d: Disp, e: Exec): boolean {
  if (s.fencing && d.token < s.storeToken) { s.stats.rejected++; return false; }
  if (!s.fencing && d.token < s.storeToken) {
    // zombie without fencing: blind write puts the execution back to QUEUED, whatever happened since
    if (e.status === "done" || e.status === "running" || e.status === "queued") { e.status = "queued"; s.queue.push(e.id); return true; }
  }
  if (e.status !== "pending") return false;
  e.status = "queued"; s.queue.push(e.id); return true;
}

function dispatch(s: St, d: Disp) {
  // recurring definitions materialise their executions (with the misfire policy)
  let missedNow = 0, firedNow = 0;
  for (const def of s.defs) {
    if (def.next > s.tick) continue;
    const missed = Math.floor((s.tick - def.next) / def.every) + 1;
    if (missed > 1) {
      s.stats.misfired += missed; missedNow += missed;
      firedNow += s.misfire === "all" ? missed : s.misfire === "once" ? 1 : 0;
      if (s.misfire === "all") for (let k = 0; k < missed; k++) add(s, 2, def.next + k * def.every, 1, { recurring: true }, `sync-${def.id}@${clock(def.next + k * def.every)}`);
      else if (s.misfire === "once") add(s, 2, def.next + (missed - 1) * def.every, 1, { recurring: true }, `sync-${def.id}@${clock(def.next + (missed - 1) * def.every)}`);
    } else add(s, 2, def.next, 1, { recurring: true }, `sync-${def.id}@${clock(def.next)}`);
    def.next += missed * def.every;
  }
  if (missedNow) {
    s.stats.catchup += firedNow;
    emit(s, `${s.defs.length} recurring syncs missed ${missedNow} runs in total. Misfire policy "${s.misfire === "all" ? "run all" : s.misfire === "once" ? "run once" : "skip"}" → ${firedNow} catch-up runs fired now.`, s.misfire === "all" ? "bad" : "ok");
  }
  if (s.findMode === "scan") {
    if (s.tick < s.nextScan) return;
    s.nextScan = s.tick + Math.max(1, Math.ceil(s.stored / 500_000)); // a pass over the whole table takes this long
    for (const e of s.ex) if (e.status === "pending" && e.due <= s.tick) fire(s, d, e);
    return;
  }
  for (const e of s.ex) if (e.status === "pending" && e.due <= s.tick + PRELOAD) d.wheel.add(e.id); // preload
  for (const id of [...d.wheel]) { const e = s.ex[id]; if (e.due <= s.tick) { d.wheel.delete(id); fire(s, d, e); } }
}

function pick(s: St): number | undefined {
  if (s.order === "fifo") return s.queue.shift();
  // fair: round-robin across tenants by oldest message, skipping a tenant at its concurrency cap
  const running = [0, 0, 0];
  s.workers.forEach((w) => { if (w.run) running[s.ex[w.run.ex].t]++; });
  let best = -1, bestT = -1;
  for (let i = 0; i < s.queue.length; i++) {
    const e = s.ex[s.queue[i]];
    if (running[e.t] >= s.fairCap && s.queue.some((id) => s.ex[id].t !== e.t)) continue;
    const share = running[e.t];
    if (best < 0 || share < bestT) { best = i; bestT = share; if (share === 0) break; }
  }
  if (best < 0) return s.queue.shift();
  return s.queue.splice(best, 1)[0];
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  s.stats.retriesTick = 0;
  s.stored += s.growth;
  // circuit breaker on the payment API (part of the backoff policy): open after 5 failures in 3 s, probe every 4 s
  s.failTicks = s.failTicks.filter((t) => t > s.tick - 3);
  const wasOpen = s.breaker;
  s.breaker = s.retry === "backoff" && (s.failTicks.length >= 5 || (wasOpen && s.tick % 4 !== 0));
  if (s.breaker && !wasOpen) emit(s, "Circuit breaker on the payment API opened: billing jobs fail fast and back off instead of holding a worker for 3 s.", "ok");
  if (!s.breaker && wasOpen) emit(s, "Circuit breaker half-open: probing the payment API.", "info");

  // steady one-off load (created 5 s ahead): A 2/s, B 2/s, C 1/s
  for (let k = 0; k < 2; k++) add(s, 0, s.tick + 5, 1 + Math.floor(rnd(s) * 2));
  for (let k = 0; k < 2 + s.extraB; k++) add(s, 1, s.tick + 5, 1 + Math.floor(rnd(s) * 2));
  if (!s.longC) add(s, 2, s.tick + 5, 2 + Math.floor(rnd(s) * 2));
  else if (s.tick % 2 === 0) add(s, 2, s.tick + 5, 10 + Math.floor(rnd(s) * 5)); // one 10–14 s report every 2 s
  // top-of-minute herd: cron "0 * * * *" jobs created ahead for the next minute mark
  if ((s.tick + 5) % MINUTE === 0 && s.herdSize) {
    const due = s.tick + 5;
    for (let k = 0; k < s.herdSize; k++) {
      const flexible = s.jitter && k % 5 !== 0; // 80% of jobs accept "any time in the first 15 s"
      add(s, k % 3, flexible ? due + Math.floor(rnd(s) * 15) : due, 1, { herd: true });
    }
    if (!s.jitter) once(s, `herd-${due}`, `${s.herdSize} cron jobs ("0 * * * *") are all due at ${clock(due)}.`, "warn");
    else once(s, "herd-jit", `${s.herdSize} cron jobs due at the minute: 80% allow a window, so they're spread over 15 s.`, "ok");
  }

  // dispatchers: lease renewal, pause/wake, takeover
  for (const d of s.disp) {
    if (d.state === "paused" && s.tick >= d.wakeAt) {
      // zombie wakes up believing it's still the owner and fires its preloaded wheel
      const stale = [...d.wheel].map((id) => s.ex[id]).filter((e) => e.due <= s.tick);
      let fired = 0, rej = 0;
      for (const e of stale) { const before = s.stats.rejected; if (fire(s, d, e)) fired++; if (s.stats.rejected > before) rej++; }
      d.wheel.clear();
      if (s.fencing) emit(s, `${d.name} woke from a 10 s pause and tried to fire ${stale.length} preloaded jobs with token ${d.token}: the store's token is ${s.storeToken}, so all ${rej} writes were rejected. ${d.name} steps down.`, "ok");
      else emit(s, `${d.name} woke from a 10 s pause still thinking it owns the shard and fired ${fired} preloaded jobs again. No fencing token, so the store accepted them: most already ran under D2.`, "bad");
      d.state = "standby";
    }
    if (d.state === "active") d.leaseUntil = s.tick + DLEASE;
  }
  const active = s.disp.find((d) => d.state === "active");
  const zombie = s.disp.find((d) => d.state === "paused");
  if (!active && zombie && zombie.leaseUntil < s.tick) {
    const sb = s.disp.find((d) => d.state === "standby");
    if (sb) { sb.state = "active"; sb.token = ++s.storeToken; sb.leaseUntil = s.tick + DLEASE; emit(s, `${zombie.name}'s lease expired. ${sb.name} takes the shard with fencing token ${sb.token} and reloads due jobs (the ones due during the gap start late).`, "warn"); }
  }
  for (const d of s.disp) if (d.state === "active") dispatch(s, d);

  // retry waits come due
  for (const e of s.ex) if (e.status === "wait" && e.due <= s.tick) e.status = "pending";

  // sweeper: expired worker leases go back to the queue
  if (s.lease !== "flag") {
    for (const e of s.ex) if (e.status === "running" && e.leaseUntil < s.tick) {
      e.status = "queued"; e.owner = -1; s.queue.push(e.id);
      const stillRunning = s.workers.some((w) => w.alive && w.run?.ex === e.id);
      if (stillRunning) once(s, "nohb", `Lease on ${e.key} expired while its worker was still running it (no heartbeat). The sweeper re-queued it and a second worker will start it too.`, "bad");
    }
  }

  // workers: progress, heartbeat, finish
  s.workers.forEach((w, wi) => {
    if (!w.alive || !w.run) return;
    const e = s.ex[w.run.ex];
    if (s.lease === "hb" && e.owner === wi && e.status === "running") e.leaseUntil = s.tick + LEASE;
    w.run.left--; w.run.elapsed++;
    const failing = s.bTenantDown && e.t === 1 && s.tick >= s.bTenantDown[0] && s.tick < s.bTenantDown[1];
    // the call hangs until its 3 s timeout; with the breaker open it fails fast without calling
    if (failing && (w.run.elapsed >= 3 || s.breaker)) { w.run = null; fail(s, e, wi); return; }
    if (failing) return;
    if (w.run.left > 0) return;
    w.run = null;
    e.effects++;
    if (e.effects > 1) {
      if (s.idem) { s.stats.absorbed++; once(s, "absorbed", `${e.key} ran a second time, but the handler saw its idempotency key and skipped the side effect.`, "ok"); }
      else { s.stats.dup++; if (s.stats.dup <= 2 || s.stats.dup % 10 === 0) emit(s, `${e.key} finished again: its side effect happened twice${e.t === 1 ? " (customer charged twice)" : ""}. ${s.stats.dup} duplicate${s.stats.dup === 1 ? "" : "s"} so far.`, "bad"); }
    }
    if (e.owner === wi || s.lease === "flag") e.status = "done"; // conditional: DONE where owner = me
  });

  // claim
  for (let wi = 0; wi < SLOTS; wi++) {
    const w = s.workers[wi];
    if (!w.alive || w.run) continue;
    let id: number | undefined;
    while ((id = pick(s)) !== undefined) {
      const e = s.ex[id];
      if (e.status !== "queued") continue; // stale message: conditional claim loses
      e.status = "running"; e.owner = wi; e.leaseUntil = s.tick + LEASE; e.attempt++;
      if (!e.started) { e.started = true; s.lags.push({ t: s.tick, tenant: e.t, lag: s.tick - e.due }); }
      w.run = { ex: id, left: e.dur, elapsed: 0 };
      break;
    }
  }
  s.lags = s.lags.filter((l) => l.t > s.tick - 10);

  // stuck: RUNNING with nobody working on it and no lease to expire
  s.stats.stuck = s.lease === "flag" ? s.ex.filter((e) => e.status === "running" && !s.workers.some((w) => w.alive && w.run?.ex === e.id)).length : 0;
  if (s.stats.stuck) once(s, "stuck", `${s.stats.stuck} jobs are marked RUNNING by workers that no longer exist. With only a status flag (no lease), nothing will ever retry them.`, "bad");
  if (s.findMode === "scan") { const ev = Math.ceil(s.stored / 500_000); if (ev >= 3) once(s, `scan-${ev >= 6 ? 6 : 3}`, `${(s.stored / 1e6).toFixed(1)}M stored jobs: one scan for due jobs now takes ${ev} s, so jobs start up to ${ev} s late and the DB is busy scanning.`, "bad"); }
  const q = s.queue.length;
  if (q > 60) once(s, `q-${s.order}-${s.retry}-${s.jitter}`, `Work queue at ${q} messages: jobs are waiting for free workers.`, "warn");
}

function fail(s: St, e: Exec, wi: number) {
  if (e.owner !== wi && s.lease !== "flag") return;
  s.stats.retries++; s.stats.retriesTick++; s.failTicks.push(s.tick);
  if (s.retry === "immediate") { e.status = "queued"; s.queue.push(e.id); once(s, "storm", `Billing jobs fail (payment API down) and are retried immediately, with no limit: retries now fill worker slots and everyone else's jobs wait.`, "bad"); return; }
  if (e.attempt >= 5) { e.status = "dead"; s.stats.dead++; if (s.stats.dead <= 1 || s.stats.dead % 10 === 0) emit(s, `${e.key} failed 5 times → dead-letter queue (${s.stats.dead} so far). Replay them once the payment API is back.`, "warn"); return; }
  e.status = "wait"; e.due = s.tick + Math.max(1, Math.round(Math.min(30, 2 ** e.attempt) * (0.5 + rnd(s))));
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const crash = (s: St, from: number, to: number, label: string) => { for (let i = from; i < to; i++) { s.workers[i].alive = false; s.workers[i].run = null; } emit(s, label, "bad"); };
const revive = (s: St, from: number, to: number) => { for (let i = from; i < to; i++) s.workers[i] = { alive: true, run: null }; emit(s, `Workers ${from + 1}–${to} restarted (empty).`, "info"); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Jobs on time, every time",
    watch: "Tenants create ~5 jobs a second plus 10 recurring syncs every 5 s. The active dispatcher (D1) preloads executions due in the next 10 s into its timing wheel and fires each one on time; 24 workers claim, heartbeat and finish. Every 20 ticks a 'minute' starts and 120 cron jobs come due; 80% allow a window, so they're spread out. Start delay stays around a second.",
    lesson: "Bucket + preload to fire on time, leases to claim, heartbeats to keep long jobs, and spread the herd.",
    setup: () => {},
  },
  {
    id: "scan", tag: "scale", title: "Scanning the table for due jobs",
    watch: "Due jobs are found with WHERE due <= now over the whole table. Customers keep adding future jobs (300K → 5M stored): each scan takes longer, so the dispatcher can only check every few seconds and jobs start later and later. At t24 executions move to time-bucket partitions and a preloaded timing wheel: the cost no longer depends on how many jobs are stored.",
    lesson: "Read only the current time bucket; never scan all stored jobs to find the due ones.",
    setup: (s) => { s.findMode = "scan"; s.growth = 200_000; s.herdSize = 0; at(s, 24, (x) => { x.findMode = "bucket"; emit(x, "Time-bucket partitions + timing wheel ON.", "ok"); }); },
  },
  {
    id: "crash", tag: "failure", title: "A worker crash with no lease",
    watch: "Jobs are marked RUNNING with only a status flag. At t8 workers 1–8 crash: their 8 in-flight jobs stay RUNNING forever (stuck jobs), and nobody retries them. At t16 claims get a 5 s lease with heartbeats and a sweeper; the stuck jobs are re-queued. At t26 workers 1–8 crash again: this time their jobs come back on their own after the lease expires.",
    lesson: "Never claim without a lease: a sweeper must be able to tell a dead worker's job from a running one.",
    setup: (s) => {
      s.lease = "flag";
      at(s, 8, (x) => crash(x, 0, 8, "Workers 1–8 crashed mid-job."));
      at(s, 12, (x) => revive(x, 0, 8));
      at(s, 16, (x) => { x.lease = "hb"; x.ex.forEach((e) => { if (e.status === "running") e.leaseUntil = x.workers.some((w) => w.alive && w.run?.ex === e.id) ? x.tick + LEASE : x.tick - 1; }); emit(x, "Claims now take a 5 s lease, renewed by heartbeats; a sweeper re-queues expired leases.", "ok"); });
      at(s, 26, (x) => crash(x, 0, 8, "Workers 1–8 crashed mid-job again."));
      at(s, 30, (x) => revive(x, 0, 8));
    },
  },
  {
    id: "heartbeat", tag: "gotcha", title: "Long jobs, short lease, no heartbeat",
    watch: "Tenant C runs a 10–14 s report every 2 s, but the lease is 5 s and workers don't heartbeat. The sweeper sees an expired lease and re-queues a job that's still running; a second worker starts it, then a third. Duplicate side effects pile up and workers fill with copies. At t22 heartbeats are on (no new copies); at t40 handlers use the execution id as an idempotency key.",
    lesson: "Heartbeat to keep the lease while working, and make the handler idempotent anyway.",
    setup: (s) => {
      s.lease = "nohb"; s.idem = false; s.longC = true;
      at(s, 22, (x) => { x.lease = "hb"; emit(x, "Workers heartbeat every second while a job runs.", "ok"); });
      at(s, 40, (x) => { x.idem = true; emit(x, "Handlers dedupe on the execution id.", "ok"); });
    },
  },
  {
    id: "zombie", tag: "failure", title: "A paused dispatcher comes back",
    watch: "Fencing tokens are OFF. At t8 D1 freezes for 10 s (a long GC pause). Its lease expires at t11 and D2 takes over with a new token, firing everything due. At t18 D1 wakes up, still believing it owns the shard, and fires its preloaded wheel: those jobs already ran, so they run again. At t30 fencing is on and D2 is paused the same way: this time D2's stale writes are rejected.",
    lesson: "A lease alone isn't enough: tag writes with a fencing token so a returning owner can't act.",
    setup: (s) => {
      s.fencing = false; s.idem = false;
      at(s, 8, (x) => { const d = x.disp[0]; d.state = "paused"; d.wakeAt = 18; emit(x, "D1 froze (10 s GC pause). It holds a preloaded timing wheel.", "bad"); });
      at(s, 30, (x) => { x.fencing = true; const d = x.disp.find((y) => y.state === "active")!; d.state = "paused"; d.wakeAt = 40; emit(x, `Fencing tokens ON. ${d.name} now freezes for 10 s.`, "warn"); });
    },
  },
  {
    id: "retry", tag: "failure", title: "Payment API outage: retry storm",
    watch: "Month-end billing run: tenant B creates 4 jobs a second. The payment API is down from t5 to t34: every billing job (tenant B) hangs for its 3 s timeout, then fails. Failed jobs retry immediately with no limit, so retries take more and more worker slots, the queue grows, and tenants A and C start late too. (One shared FIFO queue here.) At t26 retries switch to exponential backoff with jitter, capped at 5 attempts, then the DLQ, plus a circuit breaker so calls fail fast while the API is down.",
    lesson: "Back off with jitter, cap attempts, dead-letter the rest, and fail fast with a breaker so failures don't starve healthy work.",
    setup: (s) => { s.retry = "immediate"; s.order = "fifo"; s.herdSize = 0; s.extraB = 2; s.bTenantDown = [5, 34]; at(s, 5, (x) => emit(x, "Payment API is down: billing calls hang until a 3 s timeout, then fail.", "bad")); at(s, 26, (x) => { x.retry = "backoff"; emit(x, "Retries: exponential backoff with jitter, max 5 attempts, then DLQ; circuit breaker on the payment API.", "ok"); }); at(s, 34, (x) => emit(x, "Payment API recovered.", "ok")); },
  },
  {
    id: "herd", tag: "scale", title: "Everyone picked the top of the minute",
    watch: "Every 20 ticks a new minute starts and 120 cron jobs written as \"0 * * * *\" are due in the same second. With no spreading, the workers need ~10 s to clear them: start delay jumps every minute. From t45, jobs that don't need an exact second (80%) get a window and are spread over 15 s.",
    lesson: "Let flexible jobs declare a window (or hash them into an offset) and keep exact-time jobs few.",
    setup: (s) => { s.jitter = false; at(s, 45, (x) => { x.jitter = true; emit(x, "Flexible cron jobs are spread over a 15 s window.", "ok"); }); },
  },
  {
    id: "fair", tag: "gotcha", title: "One tenant floods the queue",
    watch: "One FIFO queue for everyone. At t6 tenant A bulk-imports 400 jobs due immediately. They're ahead in the queue, so billing (B) and reports (C) wait behind all of them: the small tenants' start delay climbs. At t18 the queue becomes fair: round-robin across tenants and at most 8 concurrent jobs for A.",
    lesson: "Per-tenant queues with fair scheduling and concurrency caps; one customer mustn't delay everyone.",
    setup: (s) => {
      s.order = "fifo"; s.herdSize = 0;
      at(s, 6, (x) => { for (let k = 0; k < 400; k++) add(x, 0, x.tick, 1); emit(x, "Tenant A created 400 jobs due now.", "warn"); });
      at(s, 18, (x) => { x.order = "fair"; emit(x, "Fair queueing ON: round-robin by tenant, A capped at 8 concurrent.", "ok"); });
    },
  },
  {
    id: "misfire", tag: "failure", title: "Scheduler outage and missed cron runs",
    watch: "Both dispatchers are down from t6 to t31 (a bad deploy). 10 recurring syncs that run every 5 s miss 5 runs each. With misfire policy 'run all' they all fire together on recovery: a burst of 50+ extra runs on top of the backlog. The same outage at t45–t70 with 'run once': one catch-up run per job.",
    lesson: "Pick a misfire policy per job: usually run once and continue on schedule.",
    setup: (s) => {
      s.misfire = "all"; s.herdSize = 0;
      const down = (x: St, label: string) => { x.disp.forEach((d) => { d.state = "down"; d.wheel.clear(); }); emit(x, label, "bad"); };
      const up = (x: St) => { x.disp[0].state = "active"; x.disp[0].token = ++x.storeToken; x.disp[1].state = "standby"; emit(x, `Dispatchers back (policy: ${x.misfire === "all" ? "run all missed" : "run once"}).`, "warn"); };
      at(s, 6, (x) => down(x, "Both dispatchers down (bad deploy). Nothing is fired."));
      at(s, 31, up);
      at(s, 45, (x) => { x.misfire = "once"; down(x, "Both dispatchers down again; misfire policy switched to run once."); });
      at(s, 70, up);
    },
  },
];

export function SchedulerPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `D1 owns the shard (token 1). ${SLOTS} worker slots, 3 tenants, 10 recurring syncs every 5 s.`, "ok");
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
    Object.assign(n, { findMode: o.findMode, lease: o.lease, fencing: o.fencing, idem: o.idem, retry: o.retry, order: o.order, jitter: o.jitter, misfire: o.misfire });
    hello(n); ref.current = n; setActive(null); force();
  };

  const p95 = (xs: number[]) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * 0.95))]; };
  // started in the last 10 s, plus overdue jobs still waiting to start
  const waiting = s.ex.filter((e) => !e.started && e.due < s.tick && e.status !== "dead" && e.status !== "wait").map((e) => ({ tenant: e.t, lag: s.tick - e.due }));
  const lagPool = [...s.lags, ...waiting];
  const lagAll = p95(lagPool.map((l) => l.lag));
  const lagSmall = p95(lagPool.filter((l) => l.tenant !== 0).map((l) => l.lag));
  const busy = s.workers.filter((w) => w.alive && w.run).length;
  const metrics: Metric[] = [
    { label: "start delay p95", value: `${lagAll} s`, tone: lagAll > 4 ? "bad" : "ok" },
    { label: "B + C start delay p95", value: `${lagSmall} s`, tone: lagSmall > 4 ? "bad" : "ok" },
    { label: "queued", value: s.queue.length, tone: s.queue.length > 60 ? "bad" : undefined },
    { label: "workers busy", value: `${busy}/${SLOTS}`, tone: busy === SLOTS ? "bad" : "accent" },
    { label: "duplicate side effects", value: s.stats.dup, tone: s.stats.dup ? "bad" : "ok" },
    { label: "stuck jobs", value: s.stats.stuck, tone: s.stats.stuck ? "bad" : "ok" },
    { label: "retries this tick", value: s.stats.retriesTick, tone: s.stats.retriesTick > 6 ? "bad" : undefined },
    { label: "dead-lettered", value: s.stats.dead, tone: s.stats.dead ? "bad" : undefined },
  ];

  const controls = (
    <>
      <G title="Dispatch">
        <Seg value={s.findMode} options={[["bucket", "time buckets + wheel"], ["scan", "scan table"]]} onChange={(v) => act((x) => { x.findMode = v; })} />
        <Toggle on={s.fencing} label="Fencing tokens" onChange={(v) => act((x) => { x.fencing = v; })} />
        <Toggle on={s.jitter} label="Spread flexible cron jobs" onChange={(v) => act((x) => { x.jitter = v; })} />
        <Seg value={s.misfire} options={[["once", "misfire: run once"], ["all", "run all"], ["skip", "skip"]]} onChange={(v) => act((x) => { x.misfire = v; })} />
      </G>
      <G title="Execution">
        <Seg value={s.lease} options={[["hb", "lease + heartbeat"], ["nohb", "lease only"], ["flag", "status flag"]]} onChange={(v) => act((x) => { x.lease = v; })} />
        <Toggle on={s.idem} label="Idempotent handlers" onChange={(v) => act((x) => { x.idem = v; })} />
        <Seg value={s.retry} options={[["backoff", "backoff + breaker + DLQ"], ["immediate", "retry immediately"]]} onChange={(v) => act((x) => { x.retry = v; })} />
        <Seg value={s.order} options={[["fair", "fair per tenant"], ["fifo", "one FIFO"]]} onChange={(v) => act((x) => { x.order = v; })} />
      </G>
    </>
  );

  const scanEvery = Math.ceil(s.stored / 500_000);
  const tenantRows = [0, 1, 2].map((t) => ({
    t, queued: s.queue.filter((id) => s.ex[id].t === t && s.ex[id].status === "queued").length,
    running: s.workers.filter((w) => w.alive && w.run && s.ex[w.run.ex].t === t).length,
    lag: p95(lagPool.filter((l) => l.tenant === t).map((l) => l.lag)),
  }));
  const recent = s.ex.filter((e) => e.started).slice(-7).reverse();
  return (
    <Shell name="scheduler" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>clock</em><b>{clock(s.tick)}</b></span>
        <span><em>stored jobs</em><b>{(s.stored / 1e6).toFixed(1)}M</b></span>
        <span className={s.findMode === "scan" && scanEvery > 2 ? "is-bad" : ""}><em>find due jobs</em><b>{s.findMode === "scan" ? `scan, ${scanEvery} s per pass` : "read current bucket"}</b></span>
        <span><em>store fencing token</em><b>{s.storeToken}</b></span>
        <span className={s.queue.length > 60 ? "is-bad" : ""}><em>work queue</em><b>{s.queue.length} msgs</b></span>
        {s.stats.misfired > 0 && <span><em>missed cron runs → catch-up runs</em><b>{s.stats.misfired} → {s.stats.catchup}</b></span>}
        {s.stats.rejected > 0 && <span><em>stale writes rejected</em><b>{s.stats.rejected}</b></span>}
      </div>
      <div className="sim-grid cols-2">
        {s.disp.map((d) => (
          <div key={d.name} className={`sim-card ${d.state === "active" ? "is-ok" : d.state === "paused" ? "is-warn" : d.state === "down" ? "is-down" : "is-off"}`}>
            <span className="sim-card-head"><b>Dispatcher {d.name}</b><span className={`sim-tag ${d.state === "active" ? "is-ok" : d.state === "standby" ? "" : "is-bad"}`}>{d.state === "paused" ? "frozen (thinks it's owner)" : d.state}</span></span>
            <span className="small muted">token {d.token || "—"} · {d.state === "active" ? `lease to ${clock(d.leaseUntil)}` : d.state === "paused" ? `lease expired ${clock(d.leaseUntil)}` : "no lease"} · wheel {d.wheel.size} jobs</span>
          </div>
        ))}
      </div>
      <div className="sim-label">Workers</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(42px, 1fr))", gap: 4 }}>
        {s.workers.map((w, i) => {
          const e = w.run ? s.ex[w.run.ex] : null;
          return (
            <div key={i} title={e ? e.key : w.alive ? "idle" : "crashed"} style={{ height: 34, borderRadius: 6, display: "grid", placeItems: "center", fontSize: "0.68rem", fontWeight: 600, border: "1px solid var(--border)",
              background: !w.alive ? "color-mix(in srgb, var(--bad) 25%, transparent)" : e ? `color-mix(in srgb, ${TCOLOR[e.t]} 28%, transparent)` : "var(--panel-2)", color: !w.alive ? "var(--bad)" : "var(--text)" }}>
              {!w.alive ? "✕" : e ? `${"ABC"[e.t]} ${w.run!.left}s` : "·"}
            </div>
          );
        })}
      </div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>tenant</th><th>queued</th><th>running</th><th>start delay p95</th></tr></thead>
          <tbody>
            {tenantRows.map((r) => (
              <tr key={r.t} className={r.lag > 4 ? "is-bad" : ""}><td><span style={{ color: TCOLOR[r.t] }}>■</span> {TENANTS[r.t]}</td><td>{r.queued}</td><td>{r.running}</td><td>{r.lag} s</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sim-label">Latest starts</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>execution</th><th>status</th><th>attempt</th><th>runs</th></tr></thead>
          <tbody>
            {recent.map((e) => (
              <tr key={e.id} className={e.effects > 1 && !s.idem ? "is-bad" : e.status === "dead" ? "is-bad" : e.status === "done" ? "is-ok" : ""}>
                <td className="sim-mono">{e.key}</td><td>{e.status}</td><td>{e.attempt}</td><td>{e.effects}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
