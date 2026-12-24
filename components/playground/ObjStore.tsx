"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Object storage (S3-like). 1 tick = 1 s of simulated time (repair and lifecycle are sped up).
   12 storage nodes in 3 availability zones. Each object is stored either as 3 full replicas or erasure
   coded 6+3 (any 6 of 9 fragments rebuild it). A PUT is acknowledged after every fragment is written, or
   after one node has a copy (the rest is spread in the background). Disks die, zones lose power, bits rot,
   one node turns slow; a repair worker rebuilds missing fragments. Beside the data path: a metadata index
   split into key-range partitions, a front-end cache, and multipart uploads. */

const AZS = ["a", "b", "c"] as const;
const NODES = AZS.flatMap((z) => [1, 2, 3, 4].map((i) => `${z}${i}`));
const azOf = (n: string) => n[0];
const MAX_OBJ = 240;
const WORDS = ["avatars", "backups", "docs", "images", "media", "reports", "site", "users"];

interface Frag { node: string; ok: boolean; full?: boolean }
interface Obj { key: string; ver: number; frags: Frag[]; k: number; n: number; acked: boolean; lost: boolean; spreadAt: number; seq: number }
interface Node { id: string; up: boolean; dead: boolean; slow: boolean; deadAt: number }
interface Part { lo: string; load: number; hot: number; splits: number }
interface Upload { id: number; at: number; done: boolean; gb: number }

interface St {
  tick: number; log: LogLine[]; seed: number;
  scheme: "ec" | "rep"; placement: "spread" | "one"; ack: "all" | "one"; checksums: boolean; repair: "priority" | "fifo"; split: boolean; cache: "index" | "ttl"; hedge: boolean; abort: boolean;
  nodes: Record<string, Node>; objs: Map<string, Obj>; seq: number;
  parts: Part[]; cached: Map<string, { ver: number; until: number }>; uploads: Upload[]; upSeq: number;
  lat: number[];
  stats: { puts: number; putErr: number; gets: number; getErr: number; corrupt: number; lostAcked: number; stale: number; throttled: number; repaired: number; orphanFreed: number };
  load: { hotPut: number; config: boolean; multipart: boolean };
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
function pick<T>(s: St, a: T[]): T { return a[Math.floor(rnd(s) * a.length)]; }
function shuffle<T>(s: St, a: T[]): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd(s) * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

const shape = (s: St) => (s.scheme === "ec" ? { k: 6, n: 9 } : { k: 1, n: 3 });
const overhead = (s: St) => (s.scheme === "ec" ? 1.5 : 3);

/** choose n homes: spread evenly over the zones (zones holding fewest first), or all in zone a */
function homes(s: St, n: number, avoid: string[] = []): string[] {
  const up = NODES.filter((x) => s.nodes[x].up && !avoid.includes(x));
  if (s.placement === "one") {
    const za = shuffle(s, up.filter((x) => azOf(x) === "a"));
    return za.length ? Array.from({ length: n }, (_, i) => za[i % za.length]) : [];
  }
  const out: string[] = []; const per: Record<string, number> = { a: 0, b: 0, c: 0 };
  avoid.forEach((x) => per[azOf(x)]++);
  for (let round = 0; round < 3 && out.length < n; round++) {
    for (const x of shuffle(s, up)) {
      if (out.length === n) break;
      if (out.includes(x)) continue;
      const open = AZS.filter((q) => up.some((u) => azOf(u) === q && !out.includes(u)));
      const min = Math.min(...open.map((q) => per[q]));
      if (per[azOf(x)] > min) continue;
      out.push(x); per[azOf(x)]++;
    }
  }
  return out;
}

function put(s: St, key: string) {
  const { k, n } = shape(s);
  const prev = s.objs.get(key);
  const spots = s.ack === "one" ? homes(s, 1) : homes(s, n);
  if (spots.length < (s.ack === "one" ? 1 : k + 1)) { s.stats.putErr++; return prev ?? null; }
  const o: Obj = { key, ver: (prev?.ver ?? 0) + 1, frags: [], k, n, acked: true, lost: false, spreadAt: 0, seq: prev?.seq ?? s.seq++ };
  if (s.ack === "one") { o.frags = [{ node: spots[0], ok: true, full: true }]; o.spreadAt = s.tick + 8; }
  else o.frags = spots.map((node) => ({ node, ok: true }));
  s.objs.set(key, o); s.stats.puts++;
  return o;
}

const intact = (s: St, o: Obj) => o.frags.filter((f) => !s.nodes[f.node].dead && f.ok);
const usable = (s: St, o: Obj) => o.frags.filter((f) => s.nodes[f.node].up && (f.ok || !s.checksums));
const fullCopy = (s: St, o: Obj) => o.frags.find((f) => f.full && s.nodes[f.node].up);

function nodeLat(s: St, n: string) { return s.nodes[n].slow ? 600 + rnd(s) * 300 : 18 + rnd(s) * 22; }

function get(s: St, o: Obj, by: "app" | "bg" = "bg") {
  s.stats.gets++;
  const full = fullCopy(s, o);
  const cands = full ? [full] : shuffle(s, usable(s, o));
  const want = full ? 1 : o.k;
  if (o.lost || cands.length < want) { s.stats.getErr++; s.lat.push(2000); if (s.lat.length > 300) s.lat.shift(); return null; }
  const ask = s.hedge && !full ? Math.min(cands.length, want + 2) : want;
  const got = cands.slice(0, ask).map((f) => ({ f, ms: nodeLat(s, f.node) })).sort((a, b) => a.ms - b.ms).slice(0, want);
  s.lat.push(Math.max(...got.map((x) => x.ms)) + 8); if (s.lat.length > 300) s.lat.shift();
  if (got.some((x) => !x.f.ok)) { s.stats.corrupt++; if (by === "app" || s.stats.corrupt % 5 === 1) emit(s, `GET ${o.key} returned corrupted bytes: a fragment rotted on disk and nothing checked it.`, "bad"); }
  return o;
}

function partOf(s: St, key: string) { let i = 0; for (let j = 0; j < s.parts.length; j++) if (key >= s.parts[j].lo) i = j; return i; }

function init(seed = 7): St {
  const s: St = {
    tick: 0, log: [], seed,
    scheme: "ec", placement: "spread", ack: "all", checksums: true, repair: "priority", split: true, cache: "index", hedge: true, abort: true,
    nodes: Object.fromEntries(NODES.map((id) => [id, { id, up: true, dead: false, slow: false, deadAt: 0 }])),
    objs: new Map(), seq: 0,
    parts: [{ lo: "", load: 0, hot: 0, splits: 0 }, { lo: "g", load: 0, hot: 0, splits: 0 }, { lo: "logs/", load: 0, hot: 0, splits: 0 }, { lo: "p", load: 0, hot: 0, splits: 0 }],
    cached: new Map(), uploads: [], upSeq: 0, lat: [],
    stats: { puts: 0, putErr: 0, gets: 0, getErr: 0, corrupt: 0, lostAcked: 0, stale: 0, throttled: 0, repaired: 0, orphanFreed: 0 },
    load: { hotPut: 0, config: false, multipart: false },
    script: [],
  };
  for (let i = 0; i < 180; i++) put(s, `${pick(s, WORDS)}/${((i * 7919) % 100000).toString(36)}.bin`);
  s.stats.puts = 0;
  return s;
}

const CAP = 40; // metadata requests per second one partition can serve

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const objs = [...s.objs.values()];

  // a dead disk is swapped for an empty one after 6 s; repair then refills it
  for (const n of Object.values(s.nodes)) if (n.dead && s.tick - n.deadAt >= 6) {
    for (const o of objs) o.frags = o.frags.filter((f) => f.node !== n.id);
    n.dead = false; n.up = !NODES.filter((x) => azOf(x) === azOf(n.id) && x !== n.id).every((x) => !s.nodes[x].up && !s.nodes[x].dead);
    emit(s, `Replacement disk installed in ${n.id} (empty); repair will refill it.`, "info");
  }

  // background spreading for "ack after one copy"
  for (const o of objs) if (o.spreadAt && s.tick >= o.spreadAt && !o.lost) {
    const src = fullCopy(s, o);
    if (!src) continue;
    const { k, n } = shape(s); o.k = k; o.n = n;
    o.frags = homes(s, n).map((node) => ({ node, ok: true })); o.spreadAt = 0;
  }

  // workload: new objects and overwrites, reads
  for (let i = 0; i < 2; i++) {
    const key = s.objs.size < MAX_OBJ ? `${pick(s, WORDS)}/${Math.floor(rnd(s) * 1e6).toString(36)}.bin` : pick(s, objs).key;
    s.parts[partOf(s, key)].load += 1;
    put(s, key);
  }
  for (let i = 0; i < 24; i++) { const o = pick(s, objs); if (o && !o.lost) get(s, o); }

  // hot sequential prefix: an ingest job writes logs/<timestamp>; every key lands in the same range
  if (s.load.hotPut) {
    const p = s.parts.findIndex((x) => x.lo === "logs/");
    const cap = CAP * (1 + s.parts[p].splits);
    const over = Math.max(0, s.load.hotPut - cap);
    if (over) { s.stats.throttled += over; s.parts[p].hot++; if (s.tick % 4 === 0) emit(s, `Partition "logs/…" got ${s.load.hotPut} PUTs this second, capacity ${cap}: ${over} answered 503 Slow Down.`, "bad"); }
    if (s.split && s.parts[p].hot >= 3 && s.parts[p].splits < 3) { s.parts[p].splits++; s.parts[p].hot = 0; emit(s, `Index auto-split the hot "logs/…" range (now ${1 + s.parts[p].splits} partitions, ${CAP * (1 + s.parts[p].splits)} req/s).`, "ok"); }
  }

  // read-after-write on an object that changes every few seconds
  if (s.load.config && s.tick % 3 === 0) {
    const o = put(s, "app/config.json")!;
    let served = o.ver;
    if (s.cache === "ttl") {
      const c = s.cached.get(o.key);
      if (c && c.until > s.tick) served = c.ver; else s.cached.set(o.key, { ver: o.ver, until: s.tick + 10 });
    }
    get(s, o, "app");
    if (served !== o.ver) { s.stats.stale++; emit(s, `PUT app/config.json v${o.ver}, then GET returned v${served}: the front-end cache entry hasn't expired yet.`, "bad"); }
    else if (s.tick % 9 === 0) emit(s, `PUT app/config.json v${o.ver}, GET right after returned v${o.ver}.`, "ok");
  }

  // multipart uploads: 2 GB each; one client in three crashes before CompleteMultipartUpload
  if (s.load.multipart) s.uploads.push({ id: ++s.upSeq, at: s.tick, done: false, gb: 8 });
  for (const u of s.uploads) if (!u.done && s.tick - u.at === 4 && u.id % 2 !== 0) u.done = true;
  s.uploads = s.uploads.filter((u) => !u.done);
  if (s.abort) {
    const old = s.uploads.filter((u) => s.tick - u.at > 10);
    if (old.length) { s.stats.orphanFreed += old.reduce((a, u) => a + u.gb, 0); s.uploads = s.uploads.filter((u) => !old.includes(u)); if (s.tick % 6 === 0) emit(s, `Lifecycle rule aborted incomplete multipart uploads older than 7 days and freed their parts.`, "ok"); }
  }

  // scrubbing: checksums find rotten fragments so repair can rebuild them
  if (s.checksums) {
    let found = 0;
    for (let i = 0; i < 30; i++) { const o = pick(s, objs); if (!o) continue; const bad = o.frags.filter((f) => !f.ok && s.nodes[f.node].up); if (bad.length) { o.frags = o.frags.filter((f) => !bad.includes(f)); found += bad.length; } }
    if (found) emit(s, `Scrubber found ${found} fragment(s) whose checksum no longer matches; queued for repair.`, "ok");
  }

  // repair: rebuild fragments lost on dead disks (or dropped by the scrubber), within a bandwidth budget
  let budget = 20;
  const need = objs.filter((o) => !o.lost && !o.spreadAt && intact(s, o).length < o.n && intact(s, o).length >= o.k);
  const margin = (o: Obj) => intact(s, o).length - o.k;
  const order = s.repair === "priority" ? need.sort((a, b) => margin(a) - margin(b)) : need.sort((a, b) => a.seq - b.seq);
  order.forEach((o) => (o.frags = o.frags.filter((f) => !s.nodes[f.node].dead && (f.ok || !s.checksums))));
  // priority: restore one fragment per object per pass (riskiest first) so every object regains a spare quickly
  for (let pass = 0; pass < 9 && budget > 0; pass++) {
    let did = false;
    for (const o of order) {
      if (budget <= 0) break;
      const want = s.repair === "priority" ? 1 : o.n - o.frags.length;
      if (o.frags.length >= o.n) continue;
      for (const node of homes(s, Math.min(want, o.n - o.frags.length), o.frags.map((f) => f.node))) { if (budget <= 0) break; o.frags.push({ node, ok: true }); budget--; s.stats.repaired++; did = true; }
    }
    if (!did) break;
    if (s.repair === "priority") order.sort((a, b) => margin(a) - margin(b));
  }

  // loss: not enough intact fragments anywhere to rebuild
  for (const o of objs) if (!o.lost && intact(s, o).length < o.k && !o.frags.some((f) => f.full && !s.nodes[f.node].dead)) {
    o.lost = true; if (o.acked) s.stats.lostAcked++;
    if (s.stats.lostAcked <= 3 || s.stats.lostAcked % 10 === 0) emit(s, `LOST ${o.key}: only ${intact(s, o).length} intact fragment(s) left, ${o.k} needed. Its PUT had already returned 200 OK.`, "bad");
  }
}

/* ── scenario helpers ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const kill = (s: St, id: string) => { const n = s.nodes[id]; n.up = false; n.dead = true; n.deadAt = s.tick; emit(s, `Disk on node ${id} died: every fragment on it is gone.`, "bad"); };
const azDown = (s: St, z: string) => { NODES.filter((x) => azOf(x) === z).forEach((x) => (s.nodes[x].up = false)); emit(s, `Zone ${z.toUpperCase()} lost power: its 4 nodes are unreachable (data on them is intact).`, "bad"); };
const azUp = (s: St, z: string) => { NODES.filter((x) => azOf(x) === z && !s.nodes[x].dead).forEach((x) => (s.nodes[x].up = true)); emit(s, `Zone ${z.toUpperCase()} is back.`, "ok"); };
const rot = (s: St, n: number) => { let c = 0; for (const o of shuffle(s, [...s.objs.values()]).slice(0, n)) { const f = pick(s, o.frags); if (f) { f.ok = false; c++; } } emit(s, `${c} fragments silently flipped bits on disk (no error raised).`, "warn"); };
/** rewrite every object with the current scheme and placement */
const reput = (s: St) => { const keys = [...s.objs.keys()]; s.objs.clear(); s.seq = 0; keys.forEach((k) => put(s, k)); s.stats.puts = 0; };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "PUT and GET across three zones",
    watch: "180 objects are erasure coded 6+3: 9 fragments, 3 in each zone, and any 6 rebuild the object. PUTs return 200 only after all fragments are written; GETs read 6 fragments in parallel. At t10 a disk dies and the repair worker rebuilds its fragments elsewhere; at t25 a whole zone loses power and every GET still succeeds.",
    lesson: "Erasure-code across zones and acknowledge only once the data is durable; a zone can disappear without failing a read.",
    setup: (s) => { at(s, 10, (x) => kill(x, "b2")); at(s, 25, (x) => azDown(x, "c")); at(s, 40, (x) => azUp(x, "c")); },
  },
  {
    id: "ack", tag: "durability", title: "200 OK after one copy",
    watch: "To make PUTs faster, the front end answers 200 as soon as one node has the object and spreads the fragments 8 s later. At t6 and t9 two disks die: recent objects whose only copy was on them are gone, although every client was told the write succeeded. From t20 PUTs are acknowledged only after all 9 fragments are written; the same kind of failures at t32 and t35 lose nothing.",
    lesson: "Never acknowledge a write before it survives the failures you promise to survive.",
    setup: (s) => { s.ack = "one"; at(s, 6, (x) => kill(x, "a1")); at(s, 9, (x) => kill(x, "b3")); at(s, 20, (x) => { x.ack = "all"; emit(x, "PUT now returns 200 only after all fragments are durable.", "ok"); }); at(s, 32, (x) => kill(x, "c2")); at(s, 35, (x) => kill(x, "a4")); },
  },
  {
    id: "onezone", tag: "failure", title: "All fragments in one zone",
    watch: "Placement keeps every fragment in zone A (no cross-zone traffic, cheaper). At t8 zone A loses power: every GET and PUT fails until it comes back at t20. Placement then switches to spread and objects are rewritten; the same outage at t32 doesn't fail a single read.",
    lesson: "Spread fragments so that losing any one zone still leaves enough to rebuild.",
    setup: (s) => { s.placement = "one"; reput(s); at(s, 8, (x) => azDown(x, "a")); at(s, 20, (x) => { azUp(x, "a"); x.placement = "spread"; reput(x); emit(x, "Placement: spread 3 fragments per zone (objects rewritten).", "ok"); }); at(s, 32, (x) => azDown(x, "a")); at(s, 44, (x) => azUp(x, "a")); },
  },
  {
    id: "cost", tag: "scale", title: "3 replicas vs erasure coding",
    watch: "Objects are stored as 3 full copies, one per zone: 3.0× raw storage. GETs read one copy, simple and fast. Zone B goes dark at t6 and nothing fails. At t15 the cluster re-encodes to 6+3: 1.5× storage, half the disks, and the same zone outage at t25 still fails nothing (6 fragments remain, exactly enough).",
    lesson: "Replication is simple; erasure coding survives the same zone loss for half the bytes, paid for with wider reads and more repair work (and with 6+3 over 3 zones, a zone outage leaves no spare).",
    setup: (s) => { s.scheme = "rep"; reput(s); at(s, 6, (x) => azDown(x, "b")); at(s, 12, (x) => azUp(x, "b")); at(s, 15, (x) => { x.scheme = "ec"; reput(x); emit(x, "Re-encoded as 6+3 erasure coding: storage 3.0× → 1.5×.", "ok"); }); at(s, 25, (x) => azDown(x, "b")); at(s, 35, (x) => azUp(x, "b")); },
  },
  {
    id: "repair", tag: "durability", title: "Repair in the wrong order",
    watch: "Four disks die 4 s apart (a correlated failure: same batch of drives). The repair worker has limited bandwidth and rebuilds objects in key order, so objects that already lost 3 of 9 fragments wait behind ones that lost 1, and the fourth failure kills them. Switch Repair to 'most at risk first' and press Reset: the same failures lose nothing.",
    lesson: "Prioritise repair by remaining margin, not by order: the dangerous objects are the ones with no spare fragment left.",
    setup: (s) => { s.repair = "fifo"; at(s, 4, (x) => kill(x, "a2")); at(s, 8, (x) => kill(x, "b1")); at(s, 12, (x) => kill(x, "c3")); at(s, 16, (x) => kill(x, "a4")); },
  },
  {
    id: "rot", tag: "durability", title: "Silent bit rot",
    watch: "Checksums are OFF. At t4 and t12, 40 fragments flip bits on disk without any error. GETs that happen to read a rotten fragment return wrong bytes to the customer (corrupt reads climb). At t20 end-to-end checksums and a background scrubber are turned on: bad fragments are skipped on read, found by the scrubber and rebuilt.",
    lesson: "Checksum every fragment end to end and scrub continuously; disks don't always report errors.",
    setup: (s) => { s.checksums = false; at(s, 4, (x) => rot(x, 40)); at(s, 12, (x) => rot(x, 40)); at(s, 20, (x) => { x.checksums = true; emit(x, "Checksums verified on every read + background scrubbing ON.", "ok"); }); at(s, 28, (x) => rot(x, 40)); },
  },
  {
    id: "hot", tag: "scale", title: "Hot key prefix",
    watch: "A log shipper writes 150 objects/s named logs/2026-12-24T10:00:01…: sequential keys, so every one lands in the same index partition (capacity 40/s) and most PUTs get 503 Slow Down. Auto-split is OFF; at t15 it's turned on and the hot range splits until it can take the load.",
    lesson: "The index is range-partitioned so LIST by prefix works; that makes sequential keys a hot spot. Split hot ranges automatically, and spread key names when you can.",
    setup: (s) => { s.split = false; s.load.hotPut = 150; at(s, 15, (x) => { x.split = true; emit(x, "Partition auto-split ON.", "ok"); }); },
  },
  {
    id: "stale", tag: "gotcha", title: "Read-after-write returns old data",
    watch: "An app overwrites app/config.json every 3 s and reads it straight back. Front ends cache metadata for 10 s, so the GET often returns the previous version. At t20 front ends always ask the index for the current version (one cheap lookup) and cache only immutable (key, version) data: no more stale reads.",
    lesson: "Strong read-after-write needs every GET to resolve the current version from the consistent index; cache by (key, version), never by key with a TTL.",
    setup: (s) => { s.cache = "ttl"; s.load.config = true; at(s, 20, (x) => { x.cache = "index"; x.cached.clear(); emit(x, "GET resolves the latest version in the index; caches keyed by (key, version).", "ok"); }); },
  },
  {
    id: "multipart", tag: "gotcha", title: "Abandoned multipart uploads",
    watch: "A backup tool uploads an 8 GB file in parts every second. Half the clients crash before CompleteMultipartUpload: those parts don't show in LIST but are still stored and billed (orphaned parts climb). At t30 a lifecycle rule aborts incomplete uploads older than 7 days (10 s here) and the space comes back.",
    lesson: "Uploaded parts cost money until the upload is completed or aborted: always add an abort-incomplete-multipart lifecycle rule.",
    setup: (s) => { s.abort = false; s.load.multipart = true; at(s, 30, (x) => { x.abort = true; emit(x, "Lifecycle: abort incomplete multipart uploads after 7 days.", "ok"); }); },
  },
  {
    id: "tail", tag: "failure", title: "One slow disk ruins p99",
    watch: "Node b2's disk is failing slowly: still up, but every read takes 600–900 ms. Each GET waits for 6 fragments, so most GETs include b2 and p99 jumps. Hedged reads are OFF. At t15 GETs ask 8 nodes and use the first 6 that answer: p99 drops back to about 50 ms.",
    lesson: "With erasure coding you only need k of n fragments: request a couple extra and take the fastest (hedged reads), so one slow node doesn't set your tail latency.",
    setup: (s) => { s.hedge = false; at(s, 2, (x) => { x.nodes.b2.slow = true; emit(x, "Node b2 turned slow (reads 600–900 ms).", "warn"); }); at(s, 15, (x) => { x.hedge = true; emit(x, "Hedged reads ON: ask k+2 fragments, use the first k.", "ok"); }); },
  },
];

export function ObjStorePlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${n.objs.size} objects stored, ${n.scheme === "ec" ? "erasure coded 6+3" : "3 replicas"}, across zones A, B, C.`, "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const keep = (o: St, n: St) => Object.assign(n, { scheme: o.scheme, placement: o.placement, ack: o.ack, checksums: o.checksums, repair: o.repair, split: o.split, cache: o.cache, hedge: o.hedge, abort: o.abort });
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  // Reset replays the loaded scenario with the controls as they are now, so you can rerun it the right way
  const reset = () => {
    const o = ref.current; const n = init();
    const sc = SCN.find((x) => x.id === active);
    if (sc) sc.setup(n);
    keep(o, n); reput(n);
    hello(n); ref.current = n; force();
  };

  const objs = [...s.objs.values()];
  const lat = [...s.lat].sort((a, b) => a - b);
  const p99 = lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.99))]) : 0;
  const atRisk = objs.filter((o) => !o.lost && !o.spreadAt && intact(s, o).length === o.k).length;
  const orphan = s.uploads.filter((u) => s.tick - u.at > 4).reduce((a, u) => a + u.gb, 0);
  const st = s.stats;
  const metrics: Metric[] = [
    { label: "acked objects lost", value: st.lostAcked, tone: st.lostAcked ? "bad" : "ok" },
    { label: "GET / PUT errors", value: `${st.getErr} / ${st.putErr}`, tone: st.getErr + st.putErr ? "bad" : "ok" },
    { label: "corrupt reads", value: st.corrupt, tone: st.corrupt ? "bad" : "ok" },
    { label: "stale reads", value: st.stale, tone: st.stale ? "bad" : "ok" },
    { label: "p99 GET", value: `${p99} ms`, tone: p99 > 200 ? "bad" : "ok" },
    { label: "raw storage", value: `${overhead(s).toFixed(1)}×`, tone: overhead(s) > 2 ? "bad" : "accent" },
    { label: "503 Slow Down", value: st.throttled, tone: st.throttled ? "bad" : "ok" },
    { label: "orphaned parts", value: `${orphan} GB`, tone: orphan > 30 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Data">
        <Seg value={s.scheme} options={[["ec", "erasure code 6+3"], ["rep", "3 replicas"]]} onChange={(v) => act((x) => { x.scheme = v; })} />
        <Seg value={s.placement} options={[["spread", "spread over 3 zones"], ["one", "one zone"]]} onChange={(v) => act((x) => { x.placement = v; })} />
        <Seg value={s.ack} options={[["all", "ack when durable"], ["one", "ack after 1 copy"]]} onChange={(v) => act((x) => { x.ack = v; })} />
        <Seg value={s.repair} options={[["priority", "repair most at risk first"], ["fifo", "repair in key order"]]} onChange={(v) => act((x) => { x.repair = v; })} />
        <Toggle on={s.checksums} label="Checksums + scrubbing" onChange={(v) => act((x) => { x.checksums = v; })} />
        <Toggle on={s.hedge} label="Hedged reads (k+2, use first k)" onChange={(v) => act((x) => { x.hedge = v; })} />
      </G>
      <G title="Index & front end">
        <Toggle on={s.split} label="Auto-split hot partitions" onChange={(v) => act((x) => { x.split = v; })} />
        <Seg value={s.cache} options={[["index", "GET checks the index"], ["ttl", "cache metadata 10 s"]]} onChange={(v) => act((x) => { x.cache = v; })} />
        <Toggle on={s.abort} label="Abort stale multipart uploads" onChange={(v) => act((x) => { x.abort = v; })} />
      </G>
      <G title="Break it">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { const c = NODES.filter((n) => !x.nodes[n].dead); if (c.length > 6) kill(x, pick(x, c)); })}>Kill a disk</button>
          <button className="btn" onClick={() => act((x) => { const down = AZS.find((q) => NODES.filter((n) => azOf(n) === q).every((n) => !x.nodes[n].up)); if (down) azUp(x, down); else azDown(x, pick(x, [...AZS])); })}>Zone outage / restore</button>
          <button className="btn" onClick={() => act((x) => rot(x, 30))}>Rot 30 fragments</button>
        </div>
      </G>
    </>
  );

  const fragsOn = (n: string) => objs.reduce((a, o) => a + o.frags.filter((f) => f.node === n).length, 0);
  const repairQ = objs.filter((o) => !o.lost && !o.spreadAt && intact(s, o).length < o.n).length;
  return (
    <Shell name="objstore" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>objects</em><b>{objs.filter((o) => !o.lost).length} stored · {objs.filter((o) => o.lost).length} lost</b></span>
        <span><em>layout</em><b>{s.scheme === "ec" ? "6+3 fragments" : "3 full copies"} · {s.placement === "spread" ? "3 zones" : "zone A only"}</b></span>
        <span className={repairQ ? "is-bad" : ""}><em>repair queue</em><b>{repairQ} objects · {st.repaired} fragments rebuilt</b></span>
        <span className={atRisk ? "is-bad" : ""}><em>at risk (no spare fragment)</em><b>{atRisk}</b></span>
        {s.ack === "one" && <span className="is-bad"><em>acked, not yet spread</em><b>{objs.filter((o) => o.spreadAt && !o.lost).length}</b></span>}
      </div>
      <div className="sim-grid cols-3">
        {AZS.map((z) => (
          <div key={z} className="sim-card">
            <span className="sim-card-head"><b>Zone {z.toUpperCase()}</b><span className={`sim-tag ${NODES.filter((n) => azOf(n) === z).every((n) => !s.nodes[n].up) ? "is-bad" : "is-ok"}`}>{NODES.filter((n) => azOf(n) === z && s.nodes[n].up).length}/4 up</span></span>
            {NODES.filter((n) => azOf(n) === z).map((n) => {
              const nd = s.nodes[n];
              return (
                <span key={n} className={`sim-bar ${!nd.up || nd.slow ? "is-bad" : ""}`}>
                  <span style={{ width: `${Math.min(100, (fragsOn(n) / 200) * 100)}%` }} />
                  <em>{n} · {nd.dead ? "disk dead" : !nd.up ? "unreachable" : nd.slow ? "SLOW 600+ ms" : `${fragsOn(n)} fragments`}</em>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="sim-label">Metadata index (range partitions)</div>
      <div className="sim-grid">
        {s.parts.map((p, i) => {
          const cap = CAP * (1 + p.splits);
          const hot = p.lo === "logs/" && s.load.hotPut > cap;
          return (
            <div key={i} className={`sim-card ${hot ? "is-down" : ""}`}>
              <span className="sim-card-head"><b className="sim-mono">{p.lo || "a"}…</b>{p.splits > 0 && <span className="sim-tag is-ok">split ×{1 + p.splits}</span>}</span>
              <span className="small muted">{p.lo === "logs/" && s.load.hotPut ? `${s.load.hotPut} PUT/s · cap ${cap}` : `cap ${cap} req/s`}</span>
            </div>
          );
        })}
      </div>
    </Shell>
  );
}

export const __objstore = { init, step, SCN };
