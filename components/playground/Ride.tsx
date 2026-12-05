"use client";

import { useReducer, useRef, useState, type MouseEvent } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Ride hailing: GPS pings feed an in-memory cell index (two shards), dispatch searches the
   rider's cell plus rings, ranks by ETA, reserves a driver with compare-and-set and an expiring
   offer. Deterministic (seeded) so scenarios replay identically. */

const W = 10, H = 6, PX = 46;
type DState = "available" | "offered" | "en_route" | "on_trip";
type RState = "waiting" | "offered" | "matched" | "riding" | "done" | "failed" | "stranded";
interface Drv { id: string; x: number; y: number; tx: number; ty: number; st: DState; ride: number | null; offerExp: number; alive: boolean; ignores: boolean; phase: number; rides: number; off?: boolean }
interface Ride { id: number; x: number; y: number; dx: number; dy: number; t0: number; st: RState; drv: string | null; tried: Set<string>; offerAt: number; eta: number; wave?: string; strandAt?: number }
interface Ent { x: number; y: number; ts: number }
interface St {
  tick: number; log: LogLine[]; seed: number;
  drv: Drv[]; rides: Ride[]; idx: [Map<string, Ent>, Map<string, Ent>];
  ping: number; ttlOn: boolean; ttl: number; rings: boolean; lock: boolean; expiry: boolean; offerTtl: number; batch: boolean; surge: boolean;
  rate: number; hot: boolean; phase?: string;
  lastSearch: { cells: [number, number][]; rx: number; ry: number } | null;
  stats: { req: number; matched: number; waitSum: number; picked: number; failed: number; doubles: number; timeouts: number; ghostOffers: number; raceLost: number; etaErrSum: number; etaN: number; stranded: number };
  waves: Record<string, { sum: number; n: number }>;
  script: { at: number; run: (s: St) => void }[];
  nextRide: number;
}

const fmt1 = (n: number) => (Math.round(n * 10) / 10).toString();
const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const cellOf = (x: number, y: number): [number, number] => [Math.min(W - 1, Math.max(0, Math.floor(x))), Math.min(H - 1, Math.max(0, Math.floor(y)))];
const shardOf = (x: number) => (x < W / 2 ? 0 : 1);
const dist = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) + Math.abs(ay - by); // city blocks ≈ road ETA
const SPEED = 0.5;

function init(seed = 7): St {
  const s: St = {
    tick: 0, log: [], seed,
    drv: [], rides: [], idx: [new Map(), new Map()],
    ping: 2, ttlOn: true, ttl: 6, rings: true, lock: true, expiry: true, offerTtl: 4, batch: false, surge: false,
    rate: 3, hot: false, lastSearch: null,
    stats: { req: 0, matched: 0, waitSum: 0, picked: 0, failed: 0, doubles: 0, timeouts: 0, ghostOffers: 0, raceLost: 0, etaErrSum: 0, etaN: 0, stranded: 0 },
    waves: {}, script: [], nextRide: 1,
  };
  for (let i = 0; i < 14; i++) {
    const x = rnd(s) * W, y = rnd(s) * H;
    s.drv.push({ id: `D${i + 1}`, x, y, tx: rnd(s) * W, ty: rnd(s) * H, st: "available", ride: null, offerExp: 0, alive: true, ignores: false, phase: i % 4, rides: 0 });
  }
  return s;
}
function boot(s: St) {
  s.drv.forEach((d) => { if (d.alive && !d.off) s.idx[shardOf(d.x)].set(d.id, { x: d.x, y: d.y, ts: s.tick }); });
  if (!s.log.length) emit(s, "14 drivers are online and pinging their location. The index is split into two shards: West (columns 0–4) and East (5–9).", "ok");
}

const drvById = (s: St, id: string) => s.drv.find((d) => d.id === id)!;
const entOf = (s: St, id: string) => s.idx[0].get(id) ?? s.idx[1].get(id);

function request(s: St, x: number, y: number, wave?: string) {
  const clamp = (v: number, hi: number) => Math.min(hi - 0.3, Math.max(0.3, v));
  const r: Ride = { id: s.nextRide++, x, y, dx: clamp(x + (rnd(s) - 0.5) * 6, W), dy: clamp(y + (rnd(s) - 0.5) * 4, H), t0: s.tick, st: "waiting", drv: null, tried: new Set(), offerAt: 0, eta: 0, wave };
  s.rides.push(r); s.stats.req++;
  return r;
}

/* nearby search over cells: own cell, then square rings */
function search(s: St, r: Ride, avail: Set<string>) {
  const [cx, cy] = cellOf(r.x, r.y);
  const maxK = s.rings ? 6 : 0;
  let cells: [number, number][] = [];
  let cands: { id: string; e: Ent; eta: number }[] = [];
  for (let k = 0; k <= maxK; k++) {
    cells = [];
    for (let x = cx - k; x <= cx + k; x++) for (let y = cy - k; y <= cy + k; y++) if (x >= 0 && y >= 0 && x < W && y < H) cells.push([x, y]);
    cands = [];
    for (const sh of s.idx) sh.forEach((e, id) => {
      const [ex, ey] = cellOf(e.x, e.y);
      if (!avail.has(id) || r.tried.has(id)) return;
      if (cells.some(([a, b]) => a === ex && b === ey)) cands.push({ id, e, eta: dist(e.x, e.y, r.x, r.y) / SPEED });
    });
    if (cands.length >= 2) break;
  }
  cands.sort((a, b) => a.eta - b.eta);
  return { cells, cands };
}

function reserve(s: St, r: Ride, id: string, eta: number): boolean {
  const d = drvById(s, id);
  if (s.lock && d.st !== "available") {
    s.stats.raceLost++;
    emit(s, `Ride ${r.id}: compare-and-set on ${id} failed (already ${d.st} for ride ${d.ride}). Trying the next candidate.`, "warn");
    return false;
  }
  if (!s.lock && d.st !== "available" && d.ride !== null) {
    const other = s.rides.find((x) => x.id === d.ride)!;
    s.stats.doubles++;
    emit(s, `Ride ${r.id} was ALSO given ${id}, who is already ${d.st} for ride ${other.id}. No lock, so the second write wins: ride ${other.id}'s rider is stranded.`, "bad");
    if (other.st === "offered" || other.st === "matched") { other.st = "stranded"; other.strandAt = s.tick; s.stats.stranded++; }
  }
  d.st = "offered"; d.ride = r.id; d.offerExp = s.expiry ? s.tick + s.offerTtl : Infinity;
  r.st = "offered"; r.drv = id; r.offerAt = s.tick; r.eta = eta; r.tried.add(id);
  if (!d.alive) s.stats.ghostOffers++;
  emit(s, `Ride ${r.id}: reserved ${id} (ETA ${fmt1(eta)} ticks) ${s.lock ? "with compare-and-set available → offered" : "with a plain write (no lock)"}${s.expiry ? `, offer expires in ${s.offerTtl}` : ", offer never expires"}.${d.alive ? "" : " (This driver's app is dead.)"}`, d.alive ? "info" : "warn");
  return true;
}

function dispatch(s: St) {
  const pending = s.rides.filter((r) => r.st === "waiting");
  if (!pending.length) return;
  if (s.batch && s.tick % 2 !== 0) return;
  const avail = new Set(s.drv.filter((d) => d.st === "available").map((d) => d.id)); // snapshot: every dispatcher reads at the same moment
  if (!s.batch) {
    for (const r of pending) {
      const { cells, cands } = search(s, r, avail);
      s.lastSearch = { cells, rx: r.x, ry: r.y };
      if (!cands.length) { if (s.tick - r.t0 > 20) fail(s, r, "no drivers found nearby"); continue; }
      let ok = false;
      for (const c of cands) if (reserve(s, r, c.id, c.eta)) { ok = true; break; }
      if (!ok && s.tick - r.t0 > 20) fail(s, r, "every candidate was taken");
    }
    return;
  }
  // batch: assign all pending riders at once, minimising total ETA
  const opts = pending.slice(0, 5).map((r) => ({ r, c: search(s, r, avail).cands.slice(0, 4) }));
  // brute force is fine for a handful of riders; real systems use Hungarian / min-cost flow
  let best = { score: Infinity, eta: 0, pick: [] as (string | null)[] };
  const rec = (i: number, used: Set<string>, eta: number, pick: (string | null)[]) => {
    if (i === opts.length) { const score = eta + pick.filter((p) => !p).length * 100; if (score < best.score) best = { score, eta, pick: [...pick] }; return; }
    for (const c of opts[i].c) if (!used.has(c.id)) { used.add(c.id); rec(i + 1, used, eta + c.eta, [...pick, c.id]); used.delete(c.id); }
    rec(i + 1, used, eta, [...pick, null]);
  };
  rec(0, new Set(), 0, []);
  if (opts.length > 1) emit(s, `Batch matching ${opts.length} riders together: lowest total pickup ETA is ${fmt1(best.eta)} ticks.`, "ok");
  opts.forEach((o, i) => { const id = best.pick[i]; if (id) reserve(s, o.r, id, o.c.find((c) => c.id === id)!.eta); });
}

function fail(s: St, r: Ride, why: string) { r.st = "failed"; s.stats.failed++; emit(s, `Ride ${r.id} failed: ${why}.`, "bad"); }

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // pings → index (dead apps don't ping)
  for (const d of s.drv) {
    if (!d.alive || d.off || (s.tick + d.phase) % s.ping !== 0) continue;
    const sh = shardOf(d.x);
    s.idx[1 - sh].delete(d.id);
    s.idx[sh].set(d.id, { x: d.x, y: d.y, ts: s.tick });
  }
  // TTL eviction
  if (s.ttlOn) s.idx.forEach((sh) => sh.forEach((e, id) => { if (s.tick - e.ts > s.ttl) { sh.delete(id); emit(s, `${id} evicted from the index: no ping for ${s.ttl} ticks.`, drvById(s, id).alive ? "info" : "ok"); } }));

  // offers: answer, ignore, or expire
  for (const d of s.drv) {
    if (d.st !== "offered" || d.ride === null) continue;
    const r = s.rides.find((x) => x.id === d.ride)!;
    if (d.alive && !d.ignores && s.tick - r.offerAt >= 1) {
      d.st = "en_route"; r.st = r.st === "stranded" ? "stranded" : "matched";
      if (r.st === "matched") {
        s.stats.matched++;
        const actual = dist(d.x, d.y, r.x, r.y) / SPEED;
        s.stats.etaErrSum += Math.abs(actual - r.eta); s.stats.etaN++;
        emit(s, `${d.id} accepted ride ${r.id}. Predicted pickup ETA ${fmt1(r.eta)}, real distance means ${fmt1(actual)}.`, Math.abs(actual - r.eta) > 3 ? "warn" : "ok");
      }
      continue;
    }
    if (s.tick >= d.offerExp) {
      s.stats.timeouts++;
      emit(s, `${d.id} didn't answer ride ${r.id} in time: offer expired, ${d.id} back to available${d.alive ? "" : " (its app is dead)"}, ride ${r.id} goes to the next candidate.`, "warn");
      d.st = "available"; d.ride = null;
      if (r.st === "offered") { r.st = "waiting"; r.drv = null; }
    }
  }

  // movement
  for (const d of s.drv) {
    if (!d.alive || d.off) continue;
    if (d.st === "available" && s.surge && s.tick % 3 === 0) { const tgt = target(s); d.tx = tgt[0]; d.ty = tgt[1]; } // surge heat map: idle drivers re-aim at busy cells
    let tx = d.tx, ty = d.ty, v = 0.35;
    const r = d.ride !== null ? s.rides.find((x) => x.id === d.ride) : null;
    if (d.st === "en_route" && r) { tx = r.x; ty = r.y; v = SPEED; }
    else if (d.st === "on_trip" && r) { tx = r.dx; ty = r.dy; v = SPEED; }
    else if (d.st === "offered") v = 0;
    const dd = dist(d.x, d.y, tx, ty);
    if (dd <= v) {
      d.x = tx; d.y = ty;
      if (d.st === "en_route" && r) {
        if (r.st === "matched") { r.st = "riding"; s.stats.picked++; s.stats.waitSum += s.tick - r.t0; emit(s, `${d.id} picked up ride ${r.id} after ${s.tick - r.t0} ticks.`, "ok"); if (r.wave) { const w = (s.waves[r.wave] ??= { sum: 0, n: 0 }); w.sum += s.tick - r.t0; w.n++; } d.st = "on_trip"; }
        else { d.st = "available"; d.ride = null; }
      } else if (d.st === "on_trip" && r) { r.st = "done"; d.st = "available"; d.ride = null; d.rides++; }
      else if (d.st === "available") { const tgt = target(s); d.tx = tgt[0]; d.ty = tgt[1]; }
    } else if (v > 0) {
      const dx = tx - d.x, dy = ty - d.y;
      if (Math.abs(dx) > 0.01) d.x += Math.sign(dx) * Math.min(v, Math.abs(dx)); else d.y += Math.sign(dy) * Math.min(v, Math.abs(dy));
    }
  }

  // stranded riders re-request after a while
  s.rides.filter((r) => r.st === "stranded" && s.tick - (r.strandAt ?? 0) >= 6).forEach((r) => { r.st = "waiting"; r.drv = null; emit(s, `Ride ${r.id}'s rider gave up on a driver who never came and requested again.`, "warn"); });

  // new requests
  if (s.rate && s.tick % s.rate === 0) {
    const stadium = s.hot && rnd(s) < 0.75;
    const [x, y] = stadium ? [7.2 + rnd(s) * 1.6, 0.4 + rnd(s) * 1.6] : [rnd(s) * W, rnd(s) * H];
    request(s, x, y, stadium && s.phase ? s.phase : undefined);
  }
  dispatch(s);
}

function surgeGrid(s: St): number[][] {
  const g: number[][] = [];
  for (let x = 0; x < W; x++) {
    g.push([]);
    for (let y = 0; y < H; y++) {
      const dem = s.rides.filter((r) => s.tick - r.t0 <= 12 && Math.abs(Math.floor(r.x) - x) <= 1 && Math.abs(Math.floor(r.y) - y) <= 1).length;
      const sup = s.drv.filter((d) => d.st === "available" && d.alive && Math.abs(Math.floor(d.x) - x) <= 1 && Math.abs(Math.floor(d.y) - y) <= 1).length;
      g[x].push(Math.min(3, Math.max(1, 1 + (dem - sup) / 3)));
    }
  }
  return g;
}
function target(s: St): [number, number] {
  if (s.surge && rnd(s) < 0.7) {
    const g = surgeGrid(s);
    let best: [number, number] = [rnd(s) * W, rnd(s) * H], m = 1;
    g.forEach((col, x) => col.forEach((v, y) => { if (v > m) { m = v; best = [x + 0.5, y + 0.5]; } }));
    return best;
  }
  return [rnd(s) * W, rnd(s) * H];
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const place = (s: St, id: string, x: number, y: number) => { const d = drvById(s, id); d.x = x; d.y = y; d.tx = x; d.ty = y; };
/** Take every other driver off duty so a scripted situation is easy to read. */
const park = (s: St, keep: string[]) => s.drv.forEach((d) => { d.off = !keep.includes(d.id); if (d.off) { s.idx[0].delete(d.id); s.idx[1].delete(d.id); } });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Ping → index → ring search → offer",
    watch: "Drivers ping every 2 ticks; the index (hollow rings) trails their real position slightly. When a rider appears, dispatch searches the rider's cell, then rings around it (highlighted), ranks by ETA, reserves the best driver with compare-and-set and offers the ride.",
    lesson: "Locations live in a lossy in-memory index; the driver's state record decides who's actually free.",
    setup: () => {},
  },
  {
    id: "border", tag: "gotcha", title: "Rider at a cell border",
    watch: "The rider stands at the edge of their cell. D1 is one step away across the border; D2 is in the rider's own cell but much farther. Searching only the own cell picks D2 (t2). At t12 ring search is turned on and the same setup picks D1.",
    lesson: "Always search the rider's cell plus at least one ring of neighbours, then rank by ETA.",
    setup: (s) => {
      s.rate = 0; s.rings = false; s.ping = 1;
      const setupWave = (x: St) => { park(x, ["D1", "D2"]); place(x, "D1", 3.9, 2.5); place(x, "D2", 4.9, 2.9); x.drv.forEach((d) => { d.st = "available"; d.ride = null; }); };
      setupWave(s);
      at(s, 2, (x) => { request(x, 4.1, 2.5, "own cell only"); });
      at(s, 11, (x) => { x.rides.forEach((r) => { if (r.st !== "done") r.st = "done"; }); setupWave(x); x.rings = true; emit(x, "Ring search ON. Same rider, same drivers.", "ok"); });
      at(s, 12, (x) => { request(x, 4.1, 2.5, "cell + rings"); });
    },
  },
  {
    id: "race", tag: "gotcha", title: "Two riders, one driver, no lock",
    watch: "Two riders request in the same tick; both dispatchers see D1 as the best available driver. Without a lock both write 'offered' and the second write wins: one rider is stranded, waiting for a car that's going elsewhere. At t14 compare-and-set is turned on and the race is replayed: the loser moves to the next driver instantly.",
    lesson: "The index can't prevent double assignment. A compare-and-set on the driver record (available → offered) lets exactly one dispatcher win.",
    setup: (s) => {
      s.rate = 0; s.lock = false; s.ping = 1;
      const wave = (x: St) => { park(x, ["D1", "D2"]); place(x, "D1", 4.5, 2.5); place(x, "D2", 6.5, 4.5); x.drv.forEach((d) => { if (d.st === "available" || d.id === "D1" || d.id === "D2") { d.st = "available"; d.ride = null; } }); };
      wave(s);
      at(s, 2, (x) => { request(x, 4.2, 2.2); request(x, 4.8, 2.8); });
      at(s, 13, (x) => { x.rides.forEach((r) => { r.st = "done"; }); x.drv.forEach((d) => { d.st = "available"; d.ride = null; }); wave(x); x.lock = true; emit(x, "Compare-and-set ON. Same race again.", "ok"); });
      at(s, 14, (x) => { request(x, 4.2, 2.2); request(x, 4.8, 2.8); });
    },
  },
  {
    id: "expiry", tag: "failure", title: "Offer that never expires",
    watch: "The nearest driver gets an offer but never answers (phone in a pocket). Offers don't expire, so the rider waits and the driver is stuck in 'offered', invisible to everyone. At t12 expiry is switched on: the offer times out and the ride goes to the next driver.",
    lesson: "Every reservation needs an expiry (a TTL on the lock, or a sweeper), or a crashed dispatcher or silent driver removes supply forever.",
    setup: (s) => {
      s.rate = 0; s.expiry = false; s.ping = 1;
      park(s, ["D1", "D2"]); place(s, "D1", 4.4, 2.5); place(s, "D2", 6.2, 3.5); s.drv[0].ignores = true;
      at(s, 2, (x) => { request(x, 4.6, 2.6); });
      at(s, 12, (x) => { x.expiry = true; x.drv.forEach((d) => { if (d.st === "offered") d.offerExp = x.tick + 1; }); emit(x, "Offer expiry ON (stuck offers are released).", "ok"); });
    },
  },
  {
    id: "ghost", tag: "failure", title: "Ghost drivers (no TTL)",
    watch: "At t1 the apps of the three drivers parked downtown (D1–D3) die. They stop pinging, but with no TTL the index keeps their last position and their state still says 'available'. Every downtown rider is offered a ghost first and waits for each offer to expire. At t16 the index TTL is turned on, the ghosts are evicted, and riders go straight to live drivers.",
    lesson: "Expire index entries that stop pinging (≈ a few missed pings), and treat unanswered offers as a sign the driver is gone.",
    setup: (s) => {
      s.ttlOn = false; s.rate = 0; s.ping = 1;
      park(s, ["D1", "D2", "D3", "D4", "D5", "D6", "D7"]);
      place(s, "D1", 4.6, 2.6); place(s, "D2", 5.3, 3.2); place(s, "D3", 4.2, 3.4); place(s, "D4", 1, 1); place(s, "D5", 8.5, 1); place(s, "D6", 8.5, 5); place(s, "D7", 1, 5);
      at(s, 1, (x) => { ["D1", "D2", "D3"].forEach((id) => { drvById(x, id).alive = false; }); emit(x, "D1, D2 and D3's apps crashed. They stop pinging; nobody tells the index.", "bad"); });
      for (let t = 3; t <= 36; t += 5) at(s, t, (x) => { request(x, 4.8, 2.9, x.ttlOn ? "TTL on" : "no TTL"); });
      at(s, 16, (x) => { x.ttlOn = true; emit(x, "Index TTL ON: entries with no ping for 6 ticks are evicted.", "ok"); });
    },
  },
  {
    id: "stale", tag: "scale", title: "Slow pings: stale positions",
    watch: "Drivers ping only every 8 ticks, so the index (hollow rings) lags far behind the real cars. Dispatch picks drivers who are no longer close and the predicted ETA is wrong. At t16 pings go to every 2 ticks and ETA error drops.",
    lesson: "Ping interval trades write volume for accuracy: 4 s × 5M drivers = 1.25M writes/s, which is why the index is in memory.",
    setup: (s) => { s.ping = 8; s.ttl = 20; s.rate = 2; at(s, 16, (x) => { x.ping = 2; x.ttl = 6; emit(x, "Ping interval lowered to 2 ticks.", "ok"); }); },
  },
  {
    id: "shard", tag: "failure", title: "Index shard crashes",
    watch: "At t6 the West shard restarts empty. Riders in the West find no drivers in their cells and ring search reaches into the East. Within one ping interval every West driver has pinged again and the shard is whole.",
    lesson: "The location index is rebuildable: no backups needed, just the next round of pings (or a replica to hide the gap).",
    setup: (s) => { s.rate = 2; at(s, 6, (x) => { const n = x.idx[0].size; x.idx[0].clear(); emit(x, `West index shard restarted empty (${n} drivers forgotten). It refills from pings.`, "bad"); }); },
  },
  {
    id: "batch", tag: "scale", title: "Greedy vs batch matching",
    watch: "Two riders, two drivers. Greedy handles the first rider alone and gives them D1 (1 block away), leaving the second rider with D2 far away. At t14 the same situation is matched as a batch: total pickup time is lower even though rider 1's car is a bit farther. Compare the two waves in the log.",
    lesson: "Batch matching over a 1–2 s window minimises total wait across riders. It costs a little latency.",
    setup: (s) => {
      s.rate = 0; s.ping = 1;
      const wave = (x: St) => { park(x, ["D1", "D2"]); place(x, "D1", 4.5, 2.5); place(x, "D2", 0.5, 2.5); x.drv.forEach((d) => { d.st = "available"; d.ride = null; }); };
      wave(s);
      at(s, 2, (x) => { request(x, 3.5, 2.5, "greedy"); });
      at(s, 2, (x) => { request(x, 5.5, 2.5, "greedy"); });
      at(s, 13, (x) => { x.rides.forEach((r) => { r.st = "done"; }); wave(x); x.batch = true; emit(x, "Batch matching ON. Same riders and drivers.", "ok"); });
      at(s, 14, (x) => { request(x, 3.5, 2.5, "batch"); request(x, 5.5, 2.5, "batch"); });
    },
  },
  {
    id: "surge", tag: "scale", title: "Stadium crowd and surge",
    watch: "From t1 most requests come from the stadium (top right). Without surge, idle drivers wander randomly and stadium riders wait. At t20 surge pricing turns on: the heat map shows the multiplier, idle drivers head toward it, and the average wait for stadium riders (see 'by phase' under the map) drops.",
    lesson: "Surge is computed per cell from demand vs supply (stream job), smoothed, and works mostly by moving supply.",
    setup: (s) => { s.hot = true; s.rate = 2; s.phase = "no surge"; at(s, 20, (x) => { x.surge = true; x.phase = "surge"; emit(x, "Surge ON: idle drivers move toward high-multiplier cells.", "ok"); }); },
  },
];

export function RidePlayground() {
  const ref = useRef<St>(null as unknown as St);
  if (!ref.current) { const n = init(); boot(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); boot(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { ping: o.ping, ttlOn: o.ttlOn, ttl: o.ttl, rings: o.rings, lock: o.lock, expiry: o.expiry, offerTtl: o.offerTtl, batch: o.batch, surge: o.surge, rate: o.rate, hot: o.hot });
    boot(n); ref.current = n; setActive(null); force();
  };

  const alive = s.drv.filter((d) => d.alive && !d.off);
  const stale = alive.length ? alive.reduce((a, d) => { const e = entOf(s, d.id); return a + (e ? dist(e.x, e.y, d.x, d.y) : 0); }, 0) / alive.length : 0;
  const waiting = s.rides.filter((r) => r.st === "waiting" || r.st === "offered" || r.st === "stranded").length;
  const waveTxt = Object.entries(s.waves).map(([k, v]) => `${k}: ${v.n} ride${v.n > 1 ? "s" : ""}, total ${v.sum}, avg ${fmt1(v.sum / v.n)}`).join(" · ");
  const metrics: Metric[] = [
    { label: "rides requested", value: s.stats.req },
    { label: "avg wait to pickup (ticks)", value: s.stats.picked ? fmt1(s.stats.waitSum / s.stats.picked) : "—", tone: "accent" },
    { label: "waiting now", value: waiting, tone: waiting > 3 ? "bad" : undefined },
    { label: "drivers double-booked", value: s.stats.doubles, tone: s.stats.doubles ? "bad" : "ok" },
    { label: "lost CAS races (retried)", value: s.stats.raceLost, tone: s.stats.raceLost ? "accent" : undefined },
    { label: "offers expired", value: s.stats.timeouts, tone: s.stats.timeouts ? "accent" : undefined },
    { label: "offers sent to ghost drivers", value: s.stats.ghostOffers, tone: s.stats.ghostOffers ? "bad" : "ok" },
    { label: "index lag (blocks) / ETA error", value: `${fmt1(stale)} / ${s.stats.etaN ? fmt1(s.stats.etaErrSum / s.stats.etaN) : "—"}` },
  ];

  const controls = (
    <>
      <G title="Location index">
        <label className="pg-slider">ping every <input type="range" min={1} max={8} value={s.ping} onChange={(e) => act((x) => { x.ping = +e.target.value; })} /> <b>{s.ping} ticks</b></label>
        <Toggle on={s.ttlOn} label={`Evict drivers with no ping for ${s.ttl} ticks`} onChange={(v) => act((x) => { x.ttlOn = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => { x.idx[0].clear(); emit(x, "West index shard restarted empty.", "bad"); })}>Crash West shard</button>
      </G>
      <G title="Dispatch">
        <Toggle on={s.rings} label="Search neighbouring rings (not just own cell)" onChange={(v) => act((x) => { x.rings = v; })} />
        <Toggle on={s.lock} label="Reserve with compare-and-set" onChange={(v) => act((x) => { x.lock = v; })} />
        <Toggle on={s.expiry} label={`Offers expire after ${s.offerTtl} ticks`} onChange={(v) => act((x) => { x.expiry = v; })} />
        <Seg value={s.batch ? "batch" : "greedy"} options={[["greedy", "greedy"], ["batch", "batch (every 2 ticks)"]]} onChange={(v) => act((x) => { x.batch = v === "batch"; })} />
        <Toggle on={s.surge} label="Surge pricing moves idle drivers" onChange={(v) => act((x) => { x.surge = v; })} />
      </G>
      <G title="Demand">
        <label className="pg-slider">a request every <input type="range" min={0} max={6} value={s.rate} onChange={(e) => act((x) => { x.rate = +e.target.value; })} /> <b>{s.rate ? `${s.rate} ticks` : "off"}</b></label>
        <Toggle on={s.hot} label="Stadium crowd (top right)" onChange={(v) => act((x) => { x.hot = v; })} />
        <div className="small muted">Click a driver to kill or revive its app. Click the map to request a ride there.</div>
      </G>
    </>
  );

  const g = s.surge ? surgeGrid(s) : null;
  const COL: Record<DState, string> = { available: "var(--ok)", offered: "var(--accent)", en_route: "#3b82f6", on_trip: "var(--muted)" };
  const clickMap = (e: MouseEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - b.left) / b.width) * W, y = ((e.clientY - b.top) / b.height) * H;
    act((st) => { const r = request(st, x, y); emit(st, `You requested ride ${r.id} at cell (${Math.floor(x)}, ${Math.floor(y)}).`); });
  };

  return (
    <Shell name="ride" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-grid cols-2">
        {[0, 1].map((i) => (
          <div key={i} className={`sim-card ${s.idx[i].size === 0 ? "is-down" : ""}`}>
            <span className="sim-card-head"><b>Index shard {i === 0 ? "West" : "East"}</b><span className="sim-tag">{s.idx[i].size} drivers</span></span>
            <span className="small muted">cells {i === 0 ? "0–4" : "5–9"} · in memory · rebuilt from pings</span>
          </div>
        ))}
      </div>
      <svg viewBox={`0 0 ${W * PX} ${H * PX}`} className="ride-map" onClick={clickMap} role="img" aria-label="City map with drivers and riders">
        {Array.from({ length: W }).map((_, x) => Array.from({ length: H }).map((__, y) => {
          const searched = s.lastSearch?.cells.some(([a, b]) => a === x && b === y);
          const m = g ? g[x][y] : 1;
          return <rect key={`${x}-${y}`} x={x * PX} y={y * PX} width={PX} height={PX} className="ride-cell" style={{ fill: m > 1 ? `color-mix(in srgb, var(--bad) ${Math.round((m - 1) * 22)}%, transparent)` : searched ? "color-mix(in srgb, var(--accent) 14%, transparent)" : undefined }} />;
        }))}
        <line x1={(W / 2) * PX} y1={0} x2={(W / 2) * PX} y2={H * PX} className="ride-shard" />
        {g && g.map((col, x) => col.map((v, y) => v >= 1.5 ? <text key={`m${x}-${y}`} x={x * PX + 3} y={y * PX + 11} className="ride-surge">{v.toFixed(1)}×</text> : null))}
        {s.drv.map((d) => {
          const e = entOf(s, d.id);
          return e ? <g key={`e${d.id}`}><line x1={e.x * PX} y1={e.y * PX} x2={d.x * PX} y2={d.y * PX} className="ride-lag" /><circle cx={e.x * PX} cy={e.y * PX} r={7} className="ride-ent" /></g> : null;
        })}
        {s.rides.filter((r) => r.drv && (r.st === "offered" || r.st === "matched" || r.st === "stranded")).map((r) => { const d = drvById(s, r.drv!); return <line key={`l${r.id}`} x1={d.x * PX} y1={d.y * PX} x2={r.x * PX} y2={r.y * PX} className={`ride-link ${r.st === "stranded" ? "is-bad" : ""}`} />; })}
        {s.rides.filter((r) => r.st === "waiting" || r.st === "offered" || r.st === "matched" || r.st === "stranded").map((r) => (
          <g key={`r${r.id}`}><rect x={r.x * PX - 6} y={r.y * PX - 6} width={12} height={12} rx={2} className={`ride-rider ${r.st === "stranded" ? "is-bad" : ""}`} /><text x={r.x * PX + 8} y={r.y * PX - 6} className="ride-lbl">R{r.id}</text></g>
        ))}
        {s.drv.map((d) => (
          <g key={d.id} onClick={(e) => { e.stopPropagation(); act((x) => { const y = drvById(x, d.id); y.alive = !y.alive; emit(x, y.alive ? `${d.id}'s app is back and pinging.` : `${d.id}'s app died. It stops pinging but nobody has told the index.`, y.alive ? "ok" : "bad"); }); }} style={{ cursor: "pointer" }}>
            <circle cx={d.x * PX} cy={d.y * PX} r={6} style={{ fill: d.alive ? COL[d.st] : "var(--bad)", opacity: d.off ? 0.18 : 1 }} className="ride-drv" />
            {!d.off && <text x={d.x * PX + 7} y={d.y * PX + 12} className="ride-lbl">{d.id}{d.alive ? "" : " ✕"}</text>}
          </g>
        ))}
      </svg>
      <div className="small muted ride-legend">
        <span><i style={{ background: "var(--ok)" }} /> available</span><span><i style={{ background: "var(--accent)" }} /> offered</span><span><i style={{ background: "#3b82f6" }} /> en route</span><span><i style={{ background: "var(--muted)" }} /> on trip</span><span><i style={{ background: "var(--bad)" }} /> app dead</span><span>○ = where the index thinks the driver is</span><span>▢ = rider</span>
      </div>
      {waveTxt && <div className="small" style={{ marginTop: 4 }}><b>Pickup wait (ticks) by phase</b> · {waveTxt}</div>}
      <div className="sim-label" style={{ marginTop: 8 }}>Driver state records (source of truth)</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>driver</th><th>state</th><th>ride</th><th>offer expires</th><th>last ping</th></tr></thead>
          <tbody>
            {s.drv.filter((d) => !d.off && (d.st !== "available" || !d.alive)).concat(s.drv.filter((d) => !d.off && d.st === "available" && d.alive).slice(0, 3)).map((d) => {
              const e = entOf(s, d.id);
              return (
                <tr key={d.id} className={!d.alive ? "is-bad" : d.st === "offered" ? "is-warn" : ""}>
                  <td>{d.id}</td><td>{d.alive ? d.st : `${d.st} (app dead)`}</td><td>{d.ride ?? "—"}</td>
                  <td>{d.st === "offered" ? (Number.isFinite(d.offerExp) ? `t${d.offerExp}` : "never") : "—"}</td>
                  <td>{e ? `t${e.ts}` : "not in index"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
