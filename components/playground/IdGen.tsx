"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Short-code ID generation across regions: counter ranges, naive counters, hashing,
   random codes and Snowflake, with crashes, partitions and a forgetful allocator. */

type Strat = "range" | "naive" | "hash" | "random" | "snowflake";
type Mode = "regional" | "global";
type Rg = [number, number];
type Res = "ok" | "retried" | "overwrote" | "failed";
interface Srv { name: string; reg: number; idx: number; up: boolean; block: Rg | null; next: number; spare: Rg | null; wait: number; naive: number; lastMs: number; seq: number; skew: number; warned: boolean }
interface Reg { name: string; range: Rg | null; next: number; spare: Rg | null; wait: number }
interface Row { t: number; srv: string; raw: string; mixed: string; code: string; res: Res; tries: number; note?: string }
interface St {
  tick: number; log: LogLine[];
  strat: Strat; mode: Mode; shuffle: boolean; pia: boolean; len: 2 | 3 | 7; rate: number; block: number; sup: number; prefetch: boolean;
  co: { up: boolean; next: number; durable: boolean; saved: number; maxGiven: number; reissueBelow: number };
  link: boolean[]; regs: Reg[]; srvs: Srv[];
  kv: Map<string, string>; recent: Row[]; urls: number;
  guard: boolean; sharedWorker: boolean;
  stats: { created: number; failed: number; conflicts: number; overwrites: number; wasted: number; blockCalls: number; crossCalls: number; superCalls: number; clockWaits: number; aliasHits: number };
  script: { at: number; run: (s: St) => void }[];
}

const REG = ["US", "EU", "AP"];
const HOME = 0;
const CROSS = 3; // ticks for a cross-region round trip
const LOCAL = 1;
const B62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const RETRY: Record<Strat, string> = { range: "retrying with the next ID", naive: "retrying with the next ID", hash: "re-hashing with a salt", random: "drawing another code", snowflake: "trying the next sequence number" };
const pct = (p: number) => (p >= 0.9995 ? "≈100%" : p * 100 >= 0.01 ? `${+(p * 100).toFixed(2)}%` : p === 0 ? "0%" : `${(p * 100).toPrecision(2)}%`);
const STRAT_LABEL: Record<Strat, string> = { range: "Counter ranges", naive: "Per-server counter", hash: "Hash + truncate", random: "Random code", snowflake: "Snowflake" };

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const fmtN = (n: number) => n.toLocaleString("en-US");
const space = (len: number) => 62 ** len;

function b62(n: number | bigint): string {
  if (typeof n === "bigint") {
    if (n === BigInt(0)) return "0";
    let o = "", x = n;
    const b = BigInt(62);
    while (x > BigInt(0)) { o = B62[Number(x % b)] + o; x = x / b; }
    return o;
  }
  if (n === 0) return "0";
  let o = "", x = n;
  while (x > 0) { o = B62[x % 62] + o; x = Math.floor(x / 62); }
  return o;
}

/* Keyed Feistel permutation of [0, N) with cycle-walking: a bijection, so distinct IDs stay distinct. */
const KEYS = [0x3c6ef372, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc];
function feistel(x: number, half: number) {
  const m = 2 ** half;
  let L = Math.floor(x / m), R = x % m;
  for (let r = 0; r < 4; r++) {
    let f = Math.imul(R ^ KEYS[r], 0x9e3779b1) >>> 0;
    f = (f ^ (f >>> 15)) % m;
    const nl = R, nr = (L ^ f) % m;
    L = nl; R = nr >= 0 ? nr : nr + m;
  }
  return L * m + R;
}
function shuffle(x: number, N: number) {
  let bits = Math.ceil(Math.log2(N));
  if (bits % 2) bits++;
  let y = x;
  do { y = feistel(y, bits / 2); } while (y >= N);
  return y;
}
function fnv(str: string, seed: number) {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

function init(): St {
  return {
    tick: 0, log: [],
    strat: "range", mode: "regional", shuffle: true, pia: true, len: 7, rate: 2, block: 20, sup: 200, prefetch: true,
    co: { up: true, next: 0, durable: true, saved: 0, maxGiven: 0, reissueBelow: 0 },
    link: [true, true, true],
    regs: REG.map((name) => ({ name, range: null, next: 0, spare: null, wait: 0 })),
    srvs: REG.flatMap((r, ri) => [1, 2].map((i) => ({ name: `${r}-${i}`, reg: ri, idx: i, up: true, block: null, next: 0, spare: null, wait: 0, naive: 0, lastMs: 0, seq: 0, skew: 0, warned: false }))),
    kv: new Map(), recent: [], urls: 0, guard: true, sharedWorker: false,
    stats: { created: 0, failed: 0, conflicts: 0, overwrites: 0, wasted: 0, blockCalls: 0, crossCalls: 0, superCalls: 0, clockWaits: 0, aliasHits: 0 },
    script: [],
  };
}

/* ── coordinator / allocators ── */
function grantFromCoordinator(s: St, size: number): Rg {
  const r: Rg = [s.co.next, s.co.next + size];
  s.co.next += size;
  if (s.co.durable) s.co.saved = s.co.next;
  s.co.maxGiven = Math.max(s.co.maxGiven, s.co.next);
  if (r[0] < s.co.reissueBelow) emit(s, `Coordinator handed out [${r[0]}, ${r[1]}) AGAIN: it gave these IDs away before it restarted. Two owners now share them.`, "bad");
  return r;
}

/** Called once after a scenario's setup: servers start warm, as they would after boot. */
function boot(s: St) {
  if (s.mode === "regional") s.regs.forEach((g) => { g.range = grantFromCoordinator(s, s.sup); g.next = g.range[0]; });
  s.srvs.forEach((v) => { const r = takeBlock(s, v); if (r) { v.block = r; v.next = r[0]; } });
  s.co.saved = s.co.next;
  if (!s.log.length) emit(s, startMsg(s), "ok");
}
function startMsg(s: St) {
  if (s.strat === "range") return s.mode === "regional"
    ? `Coordinator gave each region a super-range of ${s.sup} IDs (US [0,${s.sup}), EU [${s.sup},${2 * s.sup}), AP [${2 * s.sup},${3 * s.sup})). Each regional allocator leases blocks of ${s.block} to its API servers.`
    : `One allocator in the US hands blocks of ${s.block} IDs straight to every API server, including those in EU and AP.`;
  if (s.strat === "naive") return "Each API server keeps its own counter, starting at 1. No coordination at all.";
  if (s.strat === "hash") return `Code = first bits of hash(long URL), base62, ${s.len} chars. On a clash, add a salt and hash again.`;
  if (s.strat === "random") return `Code = ${s.len} random base62 characters. On a clash, draw again.`;
  return "Snowflake: 41-bit milliseconds | 3-bit region | 7-bit worker id | 12-bit sequence. No allocator on the write path.";
}

/** Take a block for a server from wherever this mode gets blocks. null = not available right now. */
function takeBlock(s: St, v: Srv): Rg | null {
  if (s.mode === "global") {
    if (!s.co.up || !s.link[v.reg]) return null;
    return grantFromCoordinator(s, s.block);
  }
  const g = s.regs[v.reg];
  if (g.range && g.next + s.block > g.range[1]) {
    if (g.spare) {
      s.stats.wasted += g.range[1] - g.next;
      g.range = g.spare; g.next = g.range[0]; g.spare = null;
      emit(s, `${g.name} allocator switched to its spare super-range [${g.range[0]}, ${g.range[1]}).`, "info");
    } else return null;
  }
  if (!g.range) return null;
  const r: Rg = [g.next, g.next + s.block];
  g.next += s.block;
  return r;
}

const blockLatency = (s: St, v: Srv) => (s.mode === "global" && v.reg !== HOME ? CROSS : LOCAL);

function allocators(s: St) {
  // regional allocators top up their super-range in the background at 70% used
  if (s.strat === "range" && s.mode === "regional") {
    s.regs.forEach((g, gi) => {
      if (g.wait > 0) {
        g.wait--;
        if (g.wait === 0) {
          if (s.co.up && s.link[gi]) {
            g.spare = grantFromCoordinator(s, s.sup);
            emit(s, `${g.name} allocator leased spare super-range [${g.spare[0]}, ${g.spare[1]}) from the coordinator (background, off the request path).`, "ok");
          } else {
            emit(s, `${g.name} allocator could not reach the coordinator (${!s.co.up ? "coordinator down" : "link to US cut"}). It keeps serving from its current range (${g.range ? g.range[1] - g.next : 0} IDs left) and retries.`, "warn");
            g.wait = gi === HOME ? LOCAL : CROSS;
          }
        }
      } else if (!g.spare && g.range && g.next - g.range[0] >= 0.7 * (g.range[1] - g.range[0])) {
        g.wait = gi === HOME ? LOCAL : CROSS;
        s.stats.superCalls++;
        if (gi !== HOME) s.stats.crossCalls++;
      }
    });
  }
  // API servers lease blocks (prefetch at 80% used)
  if (s.strat !== "range") return;
  s.srvs.forEach((v) => {
    if (!v.up) return;
    if (v.wait > 0) {
      v.wait--;
      if (v.wait === 0) {
        const r = takeBlock(s, v);
        if (!r) {
          if (!v.warned) emit(s, `${v.name} couldn't lease a block: ${s.mode === "global" ? (!s.co.up ? "the allocator is down" : "the link to the US allocator is cut") : `${REG[v.reg]} allocator has no IDs left`}. Retrying.`, "warn");
          v.warned = true;
          v.wait = blockLatency(s, v);
          return;
        }
        v.warned = false;
        if (!v.block || v.next >= v.block[1]) { v.block = r; v.next = r[0]; } else v.spare = r;
      }
      return;
    }
    const empty = !v.block || v.next >= v.block[1];
    const low = !!v.block && v.next - v.block[0] >= 0.8 * (v.block[1] - v.block[0]);
    if ((empty && !v.spare) || (s.prefetch && low && !v.spare)) {
      v.wait = blockLatency(s, v);
      s.stats.blockCalls++;
      if (blockLatency(s, v) === CROSS) s.stats.crossCalls++;
    }
  });
}

/* ── generating one code ── */
interface Gen { raw: string; mixed: string; code: string }
function nextCounter(v: Srv): number | null {
  if (!v.block || v.next >= v.block[1]) {
    if (!v.spare) return null;
    v.block = v.spare; v.next = v.block[0]; v.spare = null;
  }
  return v.next++;
}
function codeFromNumber(s: St, id: number): Gen {
  const N = space(s.len);
  const mixed = s.shuffle && id < N ? shuffle(id, N) : id;
  return { raw: fmtN(id), mixed: s.shuffle ? fmtN(mixed) : "—", code: b62(mixed).padStart(s.len, "0") };
}
function gen(s: St, v: Srv, attempt: number, url: string): Gen | null {
  const N = space(s.len);
  if (s.strat === "range") { const id = nextCounter(v); return id == null ? null : codeFromNumber(s, id); }
  if (s.strat === "naive") return codeFromNumber(s, ++v.naive);
  if (s.strat === "hash") {
    const key = attempt ? `${url}#salt${attempt}` : url;
    const h = ((fnv(key, 1) % 2 ** 21) * 2 ** 21 + (fnv(key, 7) % 2 ** 21)) % N;
    return { raw: attempt ? `hash(url + salt ${attempt})` : "hash(url)", mixed: "—", code: b62(h).padStart(s.len, "0") };
  }
  if (s.strat === "random") return { raw: "random()", mixed: "—", code: b62(Math.floor(Math.random() * N)).padStart(s.len, "0") };
  // snowflake
  let ms = 50_000_000_000 + s.tick * 10 + v.skew;
  if (ms < v.lastMs) {
    if (s.guard) { ms = v.lastMs; s.stats.clockWaits++; }
  }
  if (ms === v.lastMs) v.seq++; else v.seq = 0;
  v.lastMs = ms;
  const worker = s.sharedWorker && v.name === "EU-2" ? 1 : v.idx;
  const id = (BigInt(ms) << BigInt(22)) | (BigInt(v.reg) << BigInt(19)) | (BigInt(worker) << BigInt(12)) | BigInt(v.seq);
  return { raw: `${ms % 100000}ms·r${v.reg}·w${worker}·s${v.seq}`, mixed: "—", code: b62(id) };
}

function create(s: St, v: Srv) {
  const url = `https://shop.example/item/${++s.urls}`;
  const owner = `${v.name} (link #${s.urls})`;
  let last: Gen | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const g = gen(s, v, attempt, url);
    if (!g) {
      s.stats.failed++;
      push(s, { t: s.tick, srv: v.name, raw: "—", mixed: "—", code: "—", res: "failed", tries: attempt + 1, note: "no ID available (block empty)" });
      return;
    }
    last = g;
    const prev = s.kv.get(g.code);
    if (prev != null) {
      const isAlias = prev.startsWith("custom alias");
      if (isAlias) s.stats.aliasHits++;
      if (s.pia) {
        s.stats.conflicts++;
        if (s.stats.conflicts <= 4 || s.stats.conflicts % 100 === 0) emit(s, `${v.name}: code ${g.code} is already taken by ${prev}. Put-if-absent rejected the write; ${attempt < 2 ? RETRY[s.strat] : "giving up after 3 tries"}.`, "warn");
        continue;
      }
      s.stats.overwrites++;
      s.kv.set(g.code, owner);
      if (s.stats.overwrites <= 4 || s.stats.overwrites % 100 === 0) emit(s, `${v.name}: code ${g.code} already belonged to ${prev}. A plain PUT replaced it, so that user's short link now opens a stranger's URL.`, "bad");
      push(s, { t: s.tick, srv: v.name, ...g, res: "overwrote", tries: attempt + 1, note: `was ${prev}` });
      return;
    }
    s.kv.set(g.code, owner);
    s.stats.created++;
    push(s, { t: s.tick, srv: v.name, ...g, res: attempt ? "retried" : "ok", tries: attempt + 1 });
    return;
  }
  s.stats.failed++;
  if (last) push(s, { t: s.tick, srv: v.name, ...last, res: "failed", tries: 3, note: "3 clashes in a row" });
}
function push(s: St, r: Row) { s.recent.push(r); if (s.recent.length > 12) s.recent.shift(); }

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (!s.co.durable && s.tick % 10 === 0 && s.co.saved !== s.co.next) { s.co.saved = s.co.next; emit(s, `Coordinator checkpointed its counter (${s.co.saved}) to disk. Anything handed out after this lives only in memory.`, "info"); }
  allocators(s);
  s.srvs.forEach((v) => { if (v.up) for (let i = 0; i < s.rate; i++) create(s, v); });
}

/* ── actions ── */
function crash(s: St, name: string) {
  const v = s.srvs.find((x) => x.name === name)!;
  if (!v.up) return;
  const lost = (v.block ? Math.max(0, v.block[1] - v.next) : 0) + (v.spare ? v.spare[1] - v.spare[0] : 0);
  v.up = false; v.block = null; v.spare = null; v.wait = 0;
  if (s.strat === "range") s.stats.wasted += lost;
  emit(s, `${name} CRASHED.${s.strat === "range" ? ` The ${lost} unused IDs in its memory are gone. They are never handed out again: a gap, not a duplicate.` : ""}`, "bad");
}
function restart(s: St, name: string) {
  const v = s.srvs.find((x) => x.name === name)!;
  if (v.up) return;
  v.up = true; v.naive = 0; v.warned = false;
  if (s.strat === "range") { v.wait = blockLatency(s, v); s.stats.blockCalls++; }
  emit(s, `${name} restarted${s.strat === "range" ? " and asks for a fresh block" : s.strat === "naive" ? ". Its in-memory counter starts from 1 again" : ""}.`, "ok");
}
function restartCoordinator(s: St) {
  const before = s.co.next;
  s.co.reissueBelow = Math.max(s.co.reissueBelow, before);
  s.co.next = s.co.saved;
  if (s.co.next < before) emit(s, `Coordinator RESTARTED and reloaded ${s.co.next} from disk, but it had already handed out IDs up to ${before}. It will give the range [${s.co.next}, ${before}) out a second time.`, "bad");
  else emit(s, `Coordinator restarted and reloaded ${s.co.next}: it saved before every grant, so nothing is handed out twice.`, "ok");
}
function customAlias(s: St) {
  const v = s.srvs.find((x) => x.up && x.reg === HOME) ?? s.srvs[0];
  let code: string | null = null;
  if (s.strat === "range" && v.block && v.next + 1 < v.block[1]) code = codeFromNumber(s, v.next + 1).code;
  if (s.strat === "naive") code = codeFromNumber(s, v.naive + 2).code;
  if (!code) { emit(s, "Demo needs a counter strategy (counter ranges or per-server counter) so we can predict a future code.", "warn"); return; }
  s.kv.set(code, `custom alias "${code}" (a marketing link)`);
  emit(s, `A user reserved the custom alias "${code}". By bad luck it equals the code ${v.name} will generate in a moment.`, "warn");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const say = (text: string, kind: LogLine["kind"] = "info") => (s: St) => emit(s, text, kind);

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Counter ranges: how IDs reach each server",
    watch: "Each region owns a super-range; its allocator leases blocks of 20 to local servers. Servers take IDs from memory (no network call per link) and fetch the next block in the background at 80% used. Codes look random thanks to the shuffle.",
    lesson: "Disjoint ranges make collisions impossible by construction, and the allocator is called once per block, not once per link.",
    setup: () => {},
  },
  {
    id: "sequential", tag: "gotcha", title: "No shuffle: codes can be guessed",
    watch: "With the shuffle off, codes are just the counter in base62: 0000000, 0000001, … A scraper can walk every link. At t8 the shuffle turns on and the same counters produce scattered codes.",
    lesson: "Pass the counter through a keyed permutation (Feistel / format-preserving encryption) before base62. It's a bijection, so it can't create collisions.",
    setup: (s) => { s.shuffle = false; at(s, 8, (x) => { x.shuffle = true; emit(x, "Shuffle ON: same counters, unguessable codes. Still 1-to-1, so still no collisions.", "ok"); }); },
  },
  {
    id: "naive", tag: "gotcha", title: "Every server keeps its own counter",
    watch: "All six servers count 1, 2, 3… so they generate the same codes. Put-if-absent catches the clashes and retries pile up; most creates fail. At t6 put-if-absent is turned off: now clashes silently overwrite other people's links.",
    lesson: "Local counters need disjoint ranges (or a server id in the ID). The shuffle doesn't help: equal IDs give equal codes.",
    setup: (s) => { s.strat = "naive"; at(s, 6, (x) => { x.pia = false; emit(x, "Put-if-absent turned OFF (plain PUT).", "warn"); }); },
  },
  {
    id: "global", tag: "scale", title: "One global allocator in the US",
    watch: "EU and AP servers must cross the ocean (3 ticks) for each block. At 4 links/tick a block of 20 runs dry before the next one arrives, so EU/AP creates fail while US is fine.",
    lesson: "Give each region its own allocator with a big super-range, or make blocks much bigger than (write rate × round-trip time).",
    setup: (s) => { s.mode = "global"; s.rate = 4; at(s, 14, say("Fix: switch to regional allocators, or raise the block size so a block outlasts a round trip.", "info")); },
  },
  {
    id: "partition", tag: "failure", title: "Region cut off from the coordinator",
    watch: "At t6 the EU and AP links to the US are cut. Their allocators still own a super-range, so servers keep creating links. From ~t34 EU and AP try to fetch a spare super-range in the background and fail, but nobody notices. Links heal at t40 and the top-up succeeds.",
    lesson: "Regional super-ranges give each region runway: it can create links for days without talking to the global coordinator.",
    setup: (s) => { s.sup = 200; at(s, 6, (x) => { x.link = [true, false, false]; emit(x, "Network partition: EU and AP can't reach the US.", "bad"); }); at(s, 40, (x) => { x.link = [true, true, true]; emit(x, "Partition healed.", "ok"); }); },
  },
  {
    id: "partition-global", tag: "failure", title: "Same cut, single global allocator",
    watch: "With one allocator in the US, EU and AP burn through the block they hold and then fail every create until the link heals at t30.",
    lesson: "A central allocator on the write path couples every region's availability to one region.",
    setup: (s) => { s.mode = "global"; s.block = 30; at(s, 6, (x) => { x.link = [true, false, false]; emit(x, "Network partition: EU and AP can't reach the US.", "bad"); }); at(s, 30, (x) => { x.link = [true, true, true]; emit(x, "Partition healed.", "ok"); }); },
  },
  {
    id: "crash", tag: "durability", title: "Server crashes holding a block",
    watch: "US-2 crashes at t5 with unused IDs in memory. It restarts at t9 and gets a NEW block. The lost IDs leave a gap; nothing is ever duplicated.",
    lesson: "Never try to recover or return a block. Gaps are free (3.5 trillion codes); duplicates are not.",
    setup: (s) => { at(s, 5, (x) => crash(x, "US-2")); at(s, 9, (x) => restart(x, "US-2")); },
  },
  {
    id: "forgetful", tag: "failure", title: "Allocator forgets what it handed out",
    watch: "The coordinator only saves its counter every 10 ticks. It restarts at t15 and hands out super-ranges a second time, so two regions own the same IDs. Put-if-absent catches the clashes; with plain PUTs they'd be silent overwrites.",
    lesson: "Persist the new high-water mark BEFORE returning a range (one atomic UPDATE … RETURNING, or an etcd compare-and-swap). After restoring from a backup, jump ahead by a safety margin.",
    setup: (s) => { s.block = 10; s.sup = 80; s.co.durable = false; at(s, 15, restartCoordinator); },
  },
  {
    id: "hash", tag: "gotcha", title: "Hash + truncate (3-char codes)",
    watch: "Codes are the first bits of hash(URL). With only 238K possible 3-char codes, the birthday effect causes clashes after a few hundred links, and each needs a retry (an extra database round trip).",
    lesson: "Truncated hashes collide long before the space is full. At 7 chars and 6 billion links you'd still hit millions of clashes, so every insert needs a check.",
    setup: (s) => { s.strat = "hash"; s.len = 3; s.rate = 4; },
  },
  {
    id: "random", tag: "gotcha", title: "Random codes as the space fills up",
    watch: "Random 2-char codes (3,844 possible). As the table fills, more draws hit a taken code: retries climb, then creates start failing after 3 tries.",
    lesson: "Random codes work while the space is mostly empty. Keep usage low (longer codes) and always use put-if-absent.",
    setup: (s) => { s.strat = "random"; s.len = 2; s.rate = 4; },
  },
  {
    id: "clock", tag: "failure", title: "Snowflake: clock jumps backwards",
    watch: "At t6 EU-1's clock is set back 30 ms (an NTP correction). With the guard OFF it reuses timestamps it already used, minting duplicate IDs. At t14 the guard turns on and the next jump is handled by waiting.",
    lesson: "Snowflake generators must refuse to issue IDs while the clock is behind the last timestamp they used.",
    setup: (s) => { s.strat = "snowflake"; s.guard = false; at(s, 6, (x) => { x.srvs[2].skew -= 30; emit(x, "EU-1's clock jumped back 30 ms.", "bad"); }); at(s, 14, (x) => { x.guard = true; emit(x, "Clock guard ON.", "ok"); }); at(s, 16, (x) => { x.srvs[2].skew -= 30; emit(x, "EU-1's clock jumped back again; this time it waits for the clock to catch up.", "warn"); }); },
  },
  {
    id: "worker", tag: "gotcha", title: "Snowflake: two servers share a worker id",
    watch: "From t5, EU-2 is misconfigured with EU-1's worker id. Same region, same millisecond, same sequence → identical IDs every tick.",
    lesson: "Lease worker ids (an ephemeral node in ZooKeeper/etcd) instead of hard-coding them, so two live servers can never hold the same one.",
    setup: (s) => { s.strat = "snowflake"; at(s, 5, (x) => { x.sharedWorker = true; emit(x, "EU-2 restarted with worker id 1 (copied config).", "bad"); }); },
  },
  {
    id: "alias", tag: "gotcha", title: "Custom alias takes a future code",
    watch: "At t4 a user reserves a custom alias that happens to equal a code US-1 is about to generate. Put-if-absent rejects US-1's write and it simply takes the next ID.",
    lesson: "Generated codes and custom aliases share one namespace. Use put-if-absent on every insert, or keep aliases in a separate shape (e.g. 8+ chars or containing '-').",
    setup: (s) => { at(s, 4, customAlias); },
  },
];

export function IdGenPlayground() {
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
  const reset = (mut?: (n: St) => void) => {
    const n = init();
    const o = ref.current;
    Object.assign(n, { strat: o.strat, mode: o.mode, shuffle: o.shuffle, pia: o.pia, len: o.len, rate: o.rate, block: o.block, sup: o.sup, prefetch: o.prefetch, guard: o.guard });
    n.co.durable = o.co.durable;
    mut?.(n);
    boot(n);
    ref.current = n; setActive(null); force();
  };

  const N = space(s.len);
  const used = s.kv.size;
  const birthday = 1 - Math.exp(-(used * (used - 1)) / (2 * N));
  const isRange = s.strat === "range";
  const metrics: Metric[] = [
    { label: "strategy", value: STRAT_LABEL[s.strat], tone: "accent" },
    { label: "links created", value: fmtN(s.stats.created), tone: "ok" },
    { label: "failed creates", value: s.stats.failed, tone: s.stats.failed ? "bad" : "ok" },
    { label: "clashes caught (put-if-absent)", value: s.stats.conflicts, tone: s.stats.conflicts ? "accent" : "ok" },
    { label: "links silently overwritten", value: s.stats.overwrites, tone: s.stats.overwrites ? "bad" : "ok" },
    isRange ? { label: "IDs skipped (gaps, harmless)", value: s.stats.wasted } : { label: "codes used / possible", value: `${fmtN(used)} / ${N > 1e9 ? `${(N / 1e12).toFixed(1)}T` : fmtN(N)}` },
    isRange ? { label: "allocator calls (cross-region)", value: `${s.stats.blockCalls + s.stats.superCalls} (${s.stats.crossCalls})` } : s.strat === "snowflake" ? { label: "clock waits", value: s.stats.clockWaits } : { label: "chance of ≥1 clash so far", value: s.strat === "naive" ? "—" : pct(birthday), tone: birthday > 0.5 ? "bad" : undefined },
  ];

  const controls = (
    <>
      <G title="How codes are generated">
        <Seg value={s.strat} options={[["range", "ranges"], ["naive", "local counter"], ["hash", "hash"], ["random", "random"], ["snowflake", "snowflake"]]} onChange={(v) => reset((n) => { n.strat = v; })} />
        {(s.strat === "hash" || s.strat === "random" || s.strat === "range" || s.strat === "naive") && (
          <label className="pg-slider">code length <Seg value={s.len} options={[[7, "7"], [3, "3"], [2, "2"]]} onChange={(v) => reset((n) => { n.len = v; })} /></label>
        )}
        {(isRange || s.strat === "naive") && <Toggle on={s.shuffle} label="Shuffle IDs before base62 (unguessable)" onChange={(v) => act((x) => { x.shuffle = v; })} />}
        <Toggle on={s.pia} label="Put-if-absent on insert (safety net)" onChange={(v) => act((x) => { x.pia = v; emit(x, v ? "Put-if-absent ON" : "Put-if-absent OFF: inserts overwrite", v ? "ok" : "warn"); })} />
        <label className="pg-slider">links / server / tick <input type="range" min={0} max={8} value={s.rate} onChange={(e) => act((x) => { x.rate = +e.target.value; })} /> <b>{s.rate}</b></label>
      </G>
      {isRange && (
        <G title="Ranges">
          <Seg value={s.mode} options={[["regional", "allocator per region"], ["global", "one global allocator"]]} onChange={(v) => reset((n) => { n.mode = v; })} />
          <label className="pg-slider">block size <input type="range" min={10} max={100} step={10} value={s.block} onChange={(e) => act((x) => { x.block = +e.target.value; })} /> <b>{s.block}</b></label>
          {s.mode === "regional" && <label className="pg-slider">super-range <input type="range" min={60} max={1000} step={20} value={s.sup} onChange={(e) => act((x) => { x.sup = +e.target.value; })} /> <b>{s.sup}</b></label>}
          <Toggle on={s.prefetch} label="Prefetch next block at 80% used" onChange={(v) => act((x) => { x.prefetch = v; })} />
          <Toggle on={s.co.durable} label="Coordinator saves before each grant" onChange={(v) => act((x) => { x.co.durable = v; if (v) x.co.saved = x.co.next; })} />
          <button className="btn btn-sm" onClick={() => act(restartCoordinator)}>Restart coordinator</button>
          <Toggle on={s.co.up} label="Coordinator up" onChange={(v) => act((x) => { x.co.up = v; emit(x, v ? "Coordinator back up" : "Coordinator DOWN", v ? "ok" : "bad"); })} />
        </G>
      )}
      <G title="Failures">
        <Toggle on={s.link[1]} label="EU ↔ US link up" onChange={(v) => act((x) => { x.link[1] = v; emit(x, v ? "EU link healed" : "EU cut off from the US", v ? "ok" : "bad"); })} />
        <Toggle on={s.link[2]} label="AP ↔ US link up" onChange={(v) => act((x) => { x.link[2] = v; emit(x, v ? "AP link healed" : "AP cut off from the US", v ? "ok" : "bad"); })} />
        {(isRange || s.strat === "naive") && <button className="btn btn-sm" onClick={() => act(customAlias)}>User grabs a custom alias</button>}
        {s.strat === "snowflake" && (
          <>
            <Toggle on={s.guard} label="Clock-backwards guard" onChange={(v) => act((x) => { x.guard = v; })} />
            <button className="btn btn-sm" onClick={() => act((x) => { x.srvs[2].skew -= 30; emit(x, "EU-1's clock jumped back 30 ms.", "bad"); })}>EU-1 clock jumps back</button>
            <Toggle on={s.sharedWorker} label="EU-2 reuses EU-1's worker id" onChange={(v) => act((x) => { x.sharedWorker = v; })} />
          </>
        )}
        <div className="small muted">Click a server below to crash or restart it.</div>
      </G>
    </>
  );

  const last = s.recent[s.recent.length - 1];
  const coLabel = s.mode === "regional" ? "Global coordinator · hands super-ranges to regions" : "Global allocator (US) · hands blocks to every server";

  return (
    <Shell name="idgen" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => reset()} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      {isRange && (
        <div className={`idg-coord ${s.co.up ? "" : "is-down"}`}>
          <b>{coLabel}</b>
          <span className="small">{s.co.up ? "up" : "DOWN"} · next free ID <code>{fmtN(s.co.next)}</code>{!s.co.durable && <> · saved on disk <code>{fmtN(s.co.saved)}</code></>}</span>
        </div>
      )}
      <div className="idg-regions">
        {s.regs.map((g, gi) => {
          const srvs = s.srvs.filter((v) => v.reg === gi);
          return (
            <div key={g.name} className="idg-reg">
              <div className="idg-reg-head">
                <b>{g.name}{gi === HOME ? " (home)" : ""}</b>
                {gi !== HOME && <span className={`chip ${s.link[gi] ? "" : "is-bad"}`}>{s.link[gi] ? "link to US up" : "link CUT"}</span>}
              </div>
              {isRange && s.mode === "regional" && (
                <div className={`idg-alloc ${g.wait ? "is-busy" : ""}`}>
                  <span className="small"><b>Regional allocator</b></span>
                  {g.range ? <RangeBar r={g.range} next={g.next} /> : <span className="small muted">no range</span>}
                  <span className="small muted">{g.spare ? `spare [${fmtN(g.spare[0])}, ${fmtN(g.spare[1])})` : g.wait ? "fetching spare super-range…" : "no spare yet"}</span>
                </div>
              )}
              {isRange && s.mode === "global" && <div className="idg-alloc small muted">{gi === HOME ? "Allocator is local (1 tick)" : "Blocks come from the US: 3-tick round trip"}</div>}
              {srvs.map((v) => (
                <button key={v.name} className={`idg-srv ${v.up ? "" : "is-down"}`} onClick={() => act((x) => (v.up ? crash(x, v.name) : restart(x, v.name)))} title={v.up ? "Click to crash" : "Click to restart"}>
                  <span className="idg-srv-head"><b>{v.name}</b><span className="small">{v.up ? "● up" : "✕ down"}</span></span>
                  {isRange && v.up && (
                    <>
                      {v.block && v.next < v.block[1] ? <RangeBar r={v.block} next={v.next} /> : <span className="small idg-empty">block empty</span>}
                      <span className="small muted">{v.spare ? `next block ready [${fmtN(v.spare[0])}, ${fmtN(v.spare[1])})` : v.wait ? `leasing a block… (${v.wait})` : "—"}</span>
                    </>
                  )}
                  {s.strat === "naive" && v.up && <span className="small">own counter at <code>{v.naive}</code></span>}
                  {(s.strat === "hash" || s.strat === "random") && v.up && <span className="small muted">no shared state</span>}
                  {s.strat === "snowflake" && v.up && <span className="small">region {v.reg} · worker {s.sharedWorker && v.name === "EU-2" ? 1 : v.idx}{v.skew ? ` · clock ${v.skew} ms` : ""}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="panel-label">Latest link: number → code → key-value store</div>
      <div className="idg-pipe">
        {last ? (
          <>
            <span><em>server</em><b>{last.srv}</b></span>
            <span><em>{s.strat === "snowflake" ? "ID parts" : "ID"}</em><b>{last.raw}</b></span>
            {last.mixed !== "—" && <span><em>shuffled</em><b>{last.mixed}</b></span>}
            <span><em>base62 code</em><b className="idg-code">{last.code}</b></span>
            <span className={`idg-res is-${last.res}`}><em>insert</em><b>{last.res === "ok" ? "✓ stored" : last.res === "retried" ? `✓ after ${last.tries} tries` : last.res === "overwrote" ? "✗ overwrote" : "✗ failed"}</b></span>
          </>
        ) : <span className="small muted">Press ▶ Run to create links.</span>}
      </div>

      <div className="idg-table-wrap">
        <table className="idg-table">
          <thead><tr><th>t</th><th>server</th><th>{s.strat === "snowflake" ? "ID parts" : "ID"}</th><th>code</th><th>result</th></tr></thead>
          <tbody>
            {s.recent.slice().reverse().map((r, i) => (
              <tr key={i} className={`is-${r.res}`}>
                <td>{r.t}</td><td>{r.srv}</td><td>{r.raw}</td><td><code>{r.code}</code></td>
                <td>{r.res === "ok" ? "stored" : r.res === "retried" ? `stored after ${r.tries} tries` : r.res === "overwrote" ? `OVERWROTE ${r.note}` : `failed: ${r.note}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

function RangeBar({ r, next }: { r: Rg; next: number }) {
  const pct = Math.min(100, ((next - r[0]) / (r[1] - r[0])) * 100);
  return (
    <span className="idg-bar" title={`[${r[0]}, ${r[1]}) · next ${next}`}>
      <span style={{ width: `${pct}%` }} />
      <em>[{fmtN(r[0])}, {fmtN(r[1])}) · next {fmtN(next)}</em>
    </span>
  );
}
