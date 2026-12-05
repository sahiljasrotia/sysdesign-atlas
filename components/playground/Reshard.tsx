"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* 32 logical shards on 4 physical MySQL shards (2 TB disks at 85%, 12K writes/s each), 1 tick = 5 minutes.
   Growing to 8 shards moves whole logical shards: copy a snapshot (throttled on source load), catch up from the
   binlog filtered by range, verify, then cut over that range alone by bumping the routing version. The old owner
   fences writes stamped with an old version. Alternatively keys are placed by hash % N, where changing N remaps keys
   across all shards at once. */

const L = 32, CAP = 12, BIG_CAP = 24, DISK = 2, LSZ = 0.2125, SEC = 300, STALE_SHARE = 0.1, CATCHUP_RATE = 6000;
// CAP in K writes/s, sizes in TB, CATCHUP_RATE in K rows applied per tick

type Phase = "queued" | "copy" | "catchup" | "verify" | "ready" | "done";
interface Move { l: number; from: number; to: number; copied: number; phase: Phase; backlog: number }
interface Shard { cap: number; data: number; incoming: number; on: boolean }
interface HashMove { M: number; p: number; total: number; incoming: number[]; phase: "copy" | "ready" | "done" | "aborted" }
interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  logical: boolean; throttle: boolean; catchup: boolean; fencing: boolean; perRange: boolean; loadAware: boolean;
  shards: Shard[]; owner: number[]; lw: number[]; moves: Move[]; hash: HashMove | null; version: number; freezeLeft: number;
  staleUntil: number[]; prevOwner: number[]; cleanAt: { t: number; shard: number; tb: number }[];
  lost: number; diverged: number; retries: number; failTotal: number; failNow: number; p99: number; worst: number; movedTB: number; toMoveTB: number;
  util: number[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (t: number) => { const m = 10 * 60 + t * 5; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const fmtK = (k: number) => (k >= 1000 ? `${(k / 1000).toFixed(1)}M` : `${Math.round(k)}K`);

function fresh(): Pick<St, "shards" | "owner" | "lw" | "moves" | "hash" | "freezeLeft" | "staleUntil" | "prevOwner" | "cleanAt" | "movedTB" | "toMoveTB"> {
  const owner = Array.from({ length: L }, (_, l) => l % 4);
  const shards: Shard[] = Array.from({ length: 9 }, (_, i) => ({ cap: CAP, data: 0, incoming: 0, on: i < 4 }));
  owner.forEach((o) => { shards[o].data += LSZ; });
  return { shards, owner, lw: Array(L).fill(1), moves: [], hash: null, freezeLeft: 0, staleUntil: Array(L).fill(-1), prevOwner: [...owner], cleanAt: [], movedTB: 0, toMoveTB: 0 };
}

function init(): St {
  return {
    tick: 0, log: [], flags: {}, script: [],
    logical: true, throttle: true, catchup: true, fencing: true, perRange: true, loadAware: true,
    ...fresh(), version: 1, lost: 0, diverged: 0, retries: 0, failTotal: 0, failNow: 0, p99: 12, worst: 0, util: [],
  };
}

const writesOn = (s: St, i: number) => s.owner.reduce((a, o, l) => a + (o === i ? s.lw[l] : 0), 0);
const live = (s: St) => s.shards.map((x, i) => (x.on ? i : -1)).filter((i) => i >= 0);

/** Plan growth to M shards. */
function plan(s: St, M: number) {
  const N = live(s).length;
  if (!s.logical) {
    let stay = 0; const lcm = (N * M) / gcd(N, M);
    for (let k = 0; k < lcm; k++) if (k % N === k % M) stay++;
    const stayFrac = stay / lcm, total = s.shards.reduce((a, x) => a + x.data, 0);
    const incoming = s.shards.map((_, j) => (j < M ? total / M - (j < N ? (total * stayFrac) / N : 0) : 0));
    for (let j = N; j < M; j++) s.shards[j].on = true;
    s.hash = { M, p: 0, total: total * (1 - stayFrac), incoming, phase: "copy" };
    s.toMoveTB = total * (1 - stayFrac);
    emit(s, `hash % ${N} → hash % ${M}: ${Math.round((1 - stayFrac) * 100)}% of keys change shard (${s.toMoveTB.toFixed(1)} TB). Every shard sends${M % N === 0 ? "" : " and receives"} data, and the new function applies to all keys at once.`, M % N === 0 ? "warn" : "bad");
    return;
  }
  const moves: Move[] = [];
  const owner = [...s.owner];
  let next = N;
  if (s.loadAware) {
    owner.forEach((o, l) => {
      if (s.lw[l] > CAP * 0.5 && s.shards[o].cap === CAP) {
        const d = s.shards.findIndex((x, i) => i >= M && !x.on && !moves.some((m) => m.to === i));
        if (d >= 0) { s.shards[d].on = true; s.shards[d].cap = BIG_CAP; moves.push({ l, from: o, to: d, copied: 0, phase: "queued", backlog: 0 }); owner[l] = d; emit(s, `Load-aware placement: L${l} carries ${s.lw[l]}K writes/s on its own, so it gets a dedicated, larger shard ${d + 1}.`, "ok"); }
      }
    });
  }
  for (let j = N; j < M; j++) s.shards[j].on = true;
  const target = Math.floor(L / M);
  const count = (i: number) => owner.filter((o) => o === i).length;
  for (; next < M; next++) {
    while (count(next) < target) {
      const src = [...Array(N).keys()].sort((a, b) => count(b) - count(a))[0];
      const l = owner.map((o, i) => (o === src ? i : -1)).filter((i) => i >= 0).pop()!;
      moves.push({ l, from: src, to: next, copied: 0, phase: "queued", backlog: 0 }); owner[l] = next;
    }
  }
  s.moves.push(...moves);
  s.toMoveTB += moves.length * LSZ;
  if (moves.length) emit(s, `Plan: move ${moves.length} logical shard(s) (${(moves.length * LSZ).toFixed(1)} TB), at most one copy per source shard at a time. Nothing else moves.`);
}
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }

function cutover(s: St, m: Move) {
  s.prevOwner[m.l] = s.owner[m.l];
  s.owner[m.l] = m.to; s.version++; m.phase = "done";
  s.staleUntil[m.l] = s.tick + 2;
  s.cleanAt.push({ t: s.tick + 2, shard: m.from, tb: LSZ });
  s.movedTB += LSZ;
  if (!s.catchup && m.backlog > 0) { s.lost += m.backlog; emit(s, `Cutover L${m.l} → shard ${m.to + 1} without catch-up: ${fmtK(m.backlog)} writes made during the copy never reached the new owner.`, "bad"); }
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  /* base load per shard */
  const base = s.shards.map((x, i) => (x.on ? writesOn(s, i) / x.cap : 0));
  const copyLoad = Array(s.shards.length).fill(0);

  /* per-range moves */
  const active = s.moves.filter((m) => m.phase === "copy" || m.phase === "catchup" || m.phase === "verify");
  for (const m of s.moves.filter((x) => x.phase === "queued")) {
    if (active.length >= 4 || active.some((a) => a.from === m.from)) continue;
    m.phase = "copy"; active.push(m);
  }
  for (const m of active) {
    if (m.phase === "copy") {
      const full = s.shards[m.to].data + s.shards[m.to].incoming >= DISK;
      const hot = base[m.from] > 0.8;
      const rate = full ? 0 : s.throttle ? (hot ? 0.072 : 0.08) : 0.14;
      copyLoad[m.from] += s.throttle ? (hot ? 0.03 : 0.1) : 0.45;
      if (s.throttle && hot) once(s, "hotcopy", `Shard ${m.from + 1} is already above 80% load: the copier backs off to low priority there (copying from a replica would avoid loading the primary at all).`, "warn");
      const inc = Math.min(rate, LSZ - m.copied);
      m.copied += inc; s.shards[m.to].data += inc;
      m.backlog += s.lw[m.l] * SEC;
      if (m.copied >= LSZ) {
        if (s.catchup) m.phase = "catchup";
        else if (s.perRange) cutover(s, m); else m.phase = "ready";
      }
    } else if (m.phase === "catchup") {
      m.backlog = Math.max(0, m.backlog + s.lw[m.l] * SEC - CATCHUP_RATE);
      if (m.backlog <= s.lw[m.l] * SEC) { m.backlog = 0; m.phase = "verify"; }
    } else if (m.phase === "verify") {
      if (s.perRange) { cutover(s, m); emit(s, `L${m.l}: checksums match. Writes to this range pause ~200 ms, routing v${s.version}: L${m.l} → shard ${m.to + 1}.`, "ok"); }
      else m.phase = "ready";
    }
  }

  /* hash % N move */
  const h = s.hash;
  if (h && h.phase === "copy") {
    const sources = live(s).filter((i) => i < 4);
    let rate = 0;
    for (const i of sources) {
      const blocked = s.shards.some((x, j) => x.on && h.incoming[j] > 0 && x.data + h.incoming[j] * h.p >= DISK);
      if (blocked) continue;
      rate += s.throttle ? 0.08 : 0.14; copyLoad[i] += s.throttle ? 0.1 : 0.45;
    }
    const pMax = Math.min(1, ...s.shards.map((x, j) => (x.on && h.incoming[j] > 0 ? (DISK - x.data) / h.incoming[j] : 1)));
    h.p = Math.min(pMax, h.p + rate / h.total);
    s.shards.forEach((x, j) => { x.incoming = h.incoming[j] * h.p; });
    s.movedTB = h.total * h.p;
    const fullShards = s.shards.filter((x) => x.on && x.data + x.incoming >= DISK * 0.999).length;
    if (fullShards) once(s, "full", `${fullShards} shard(s) hit 100% disk: they hold their old keys plus the keys arriving for the new placement. Writes there fail and the copy stalls.`, "bad");
    if (h.p >= 1) { h.phase = "ready"; emit(s, "All keys copied to their new hash % N homes."); }
  }

  /* global cutover (stop-the-world or hash % N) */
  const ready = s.moves.filter((m) => m.phase === "ready");
  const pending = s.moves.filter((m) => m.phase !== "done" && m.phase !== "ready");
  if (s.freezeLeft > 0) {
    s.freezeLeft--;
    if (s.freezeLeft === 0) {
      ready.forEach((m) => cutover(s, m));
      if (h && h.phase === "ready") {
        h.phase = "done"; s.version++;
        s.shards.forEach((x) => { if (x.on) { x.data = (L * LSZ) / h.M; x.incoming = 0; } });
        s.owner = s.owner.map((_, l) => l % h.M);
      }
      emit(s, `Global cutover done: routing v${s.version}. Writes resume.`, "warn");
    }
  } else if ((ready.length && !pending.length) || (h && h.phase === "ready")) {
    s.freezeLeft = 2;
    emit(s, h && h.phase === "ready" ? "Switching every key to the new hash at once: all writes are frozen while the last changes drain and every router reloads." : `All ${ready.length} copies are ready. Stop-the-world cutover: all writes frozen while the last changes drain and every router reloads.`, "bad");
  }

  /* cleanup of moved data on the old owner */
  s.cleanAt = s.cleanAt.filter((c) => { if (c.t <= s.tick) { s.shards[c.shard].data = Math.max(0, s.shards[c.shard].data - c.tb); return false; } return true; });

  /* stale routers after a cutover */
  for (let l = 0; l < L; l++) {
    if (s.staleUntil[l] < s.tick) continue;
    const w = s.lw[l] * SEC * STALE_SHARE;
    if (s.fencing) s.retries += w;
    else { s.diverged += w; once(s, "stale", `A router with a cached routing table still sends writes for L${l} to its old owner, which accepts them. Those rows now differ from the new owner, which serves the reads.`, "bad"); }
  }
  if (s.fencing && s.retries > 0) once(s, "fence", "Writes stamped with an old routing version get MOVED from the old owner; the router refreshes its table and retries on the new owner.", "ok");

  /* traffic outcome */
  let total = 0, failed = 0, worstUtil = 0;
  s.util = s.shards.map((x, i) => {
    if (!x.on) return 0;
    const w = writesOn(s, i);
    const u = w / x.cap + copyLoad[i];
    total += w;
    if (s.freezeLeft > 0 || x.data + x.incoming >= DISK * 0.999) failed += w;
    else if (u > 1) failed += w * (1 - 1 / u);
    worstUtil = Math.max(worstUtil, u);
    return u;
  });
  s.failNow = total ? failed / total : 0;
  s.failTotal += failed * SEC;
  s.worst = worstUtil;
  s.p99 = s.freezeLeft > 0 ? 30000 : worstUtil >= 0.97 ? 2000 : Math.round(4 / (1 - worstUtil)) + (s.fencing && s.staleUntil.some((u) => u >= s.tick) ? 5 : 0);
  if (worstUtil > 1 && !s.freezeLeft) once(s, "over", `A shard is at ${Math.round(worstUtil * 100)}% of its write capacity: writes queue and time out.`, "bad");

  const done = s.moves.length && s.moves.every((m) => m.phase === "done") && !s.cleanAt.length;
  if (done && !s.flags.fin) { s.flags.fin = true; emit(s, `Resharding finished: ${s.moves.length} ranges moved, routing v${s.version}.`, "ok"); }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });
const summary = (x: St) => emit(x, `Before: ${fmtK(x.failTotal)} failed writes, ${fmtK(x.lost)} lost at cutover, ${fmtK(x.diverged)} diverged.`, x.failTotal + x.lost + x.diverged > 0 ? "bad" : "info");
const replay = (x: St) => { summary(x); Object.assign(x, fresh(), { version: 1, lost: 0, diverged: 0, retries: 0, failTotal: 0, flags: {} }); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Split 4 → 8 shards",
    watch: "Four shards are at 85% disk. At 10:05 four new shards are added and 16 of the 32 logical shards move, four at a time: copy (throttled), catch up from the binlog, verify, then a ~200 ms pause for that range only while the routing version bumps. Old copies are deleted 10 minutes later. Writes never fail and disk drops to ~43%. (1 tick = 5 minutes.)",
    lesson: "Move whole logical shards one range at a time; everything else keeps serving.",
    setup: (s) => { at(s, 1, (x) => plan(x, 8)); },
  },
  {
    id: "modn", tag: "gotcha", title: "Adding one shard with hash % N",
    watch: "Keys are placed by hash % 4. Adding a fifth shard changes the home of 80% of keys, and the old shards receive data as well as send it. Their disks, already at 85%, fill up before the copy finishes: writes fail and the copy stalls. At 10:45 the attempt is abandoned and the same growth is done with 32 logical shards: 6 ranges (20% of the data) move to the new shard, and nothing else moves.",
    lesson: "With logical shards, adding capacity moves only the data that must move, one range at a time.",
    setup: (s) => {
      s.logical = false;
      at(s, 1, (x) => plan(x, 5));
      fix(s, 9, "Abort and drop the partial copies. Switch to 32 logical shards mapped onto physical shards.", (x) => { replay(x); x.logical = true; });
      at(s, 10, (x) => plan(x, 5));
    },
  },
  {
    id: "throttle", tag: "scale", title: "Copying as fast as possible",
    watch: "The copier reads each range as fast as the source shard can serve it. Sources are already at 67% load from production; the copy pushes them past 100% and production writes time out on every source shard while it runs. At 11:30 the copy throttles itself: full speed only while the source stays under 80% load.",
    lesson: "Copy traffic competes with production; throttle on source load (or copy from a replica).",
    setup: (s) => {
      s.throttle = false;
      at(s, 1, (x) => plan(x, 8));
      fix(s, 18, "Rewind. Copies throttle on source load.", (x) => { replay(x); x.throttle = true; });
      at(s, 19, (x) => plan(x, 8));
    },
  },
  {
    id: "catchup", tag: "durability", title: "Snapshot without catch-up",
    watch: "Each range is copied from a snapshot and cut over as soon as the copy finishes, without replaying the changes made while it was copying. Every write to the range during those 15 minutes is lost. At 11:20 the copier tails the source's binlog for the range, applies the backlog, verifies checksums, and only then cuts over.",
    lesson: "Snapshot + change-stream catch-up + verify, then cut over.",
    setup: (s) => {
      s.catchup = false;
      at(s, 1, (x) => plan(x, 8));
      fix(s, 16, "Rewind. Copy = snapshot + binlog catch-up + checksum verify.", (x) => { replay(x); x.catchup = true; });
      at(s, 17, (x) => plan(x, 8));
    },
  },
  {
    id: "stale", tag: "failure", title: "Stale routers after cutover",
    watch: "Routers cache the routing table and refresh every 10 minutes. After each cutover, 10% of writes for the moved range still go to the old owner, which happily accepts them: data diverges between the two shards. At 12:00 every request carries the routing version; an old owner rejects writes for ranges it no longer owns (MOVED), and the router refreshes and retries.",
    lesson: "Fence the old owner: version every routing change and reject stale requests.",
    setup: (s) => {
      s.fencing = false;
      at(s, 1, (x) => plan(x, 8));
      fix(s, 24, "Rewind. Requests carry the routing version; old owners fence moved ranges.", (x) => { replay(x); x.fencing = true; });
      at(s, 25, (x) => plan(x, 8));
    },
  },
  {
    id: "freeze", tag: "scale", title: "Stop-the-world cutover",
    watch: "All 16 ranges are copied and caught up, then switched together under a global write freeze while the last changes drain and every router reloads: 10 minutes with no writes anywhere. At 12:10 the same split cuts over one range at a time, each pausing only its own writes for ~200 ms.",
    lesson: "Cut over per range: the blast radius of each step is one range for a fraction of a second.",
    setup: (s) => {
      s.perRange = false;
      at(s, 1, (x) => plan(x, 8));
      fix(s, 26, "Rewind. Cut over each range as soon as it's verified.", (x) => { replay(x); x.perRange = true; });
      at(s, 27, (x) => plan(x, 8));
    },
  },
  {
    id: "hot", tag: "failure", title: "One hot tenant",
    watch: "Tenant acme lives in logical shard L4 and writes 10K/s; shard 1 is at 142% of capacity and failing writes. At 10:05 the cluster splits 4 → 8 by count. That helps, but acme's range stays put and shard 1 is still over capacity. At 11:55 the planner places by load: L4 moves alone to a dedicated, larger shard. Its catch-up takes longer because the range is so busy.",
    lesson: "Splitting by count doesn't fix a hot key range; place by load, isolate big tenants, or shard the tenant itself.",
    setup: (s) => {
      s.loadAware = false; s.lw[4] = 10;
      at(s, 1, (x) => plan(x, 8));
      fix(s, 23, "Load-aware placement ON.", (x) => { summary(x); x.loadAware = true; x.failTotal = 0; x.flags.fin = false; plan(x, 8); });
    },
  },
];

export function ReshardPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "32 logical shards on 4 physical shards. Disks at 85%, 32K writes/s.", "ok");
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
    Object.assign(n, { logical: o.logical, throttle: o.throttle, catchup: o.catchup, fencing: o.fencing, perRange: o.perRange, loadAware: o.loadAware });
    hello(n); ref.current = n; setActive(null); force();
  };

  const on = live(s);
  const maxDisk = Math.max(...on.map((i) => (s.shards[i].data + s.shards[i].incoming) / DISK));
  const doneMoves = s.moves.filter((m) => m.phase === "done").length;
  const metrics: Metric[] = [
    { label: "shards · ranges moved", value: s.hash ? `${on.length} · ${Math.round(s.hash.p * 100)}% of keys` : `${on.length} · ${doneMoves}/${s.moves.length}` },
    { label: "fullest disk", value: `${Math.round(maxDisk * 100)}%`, tone: maxDisk >= 0.999 ? "bad" : maxDisk > 0.8 ? undefined : "ok" },
    { label: "busiest shard load", value: `${Math.round(s.worst * 100)}%`, tone: s.worst > 1 ? "bad" : "ok" },
    { label: "write p99", value: s.p99 >= 30000 ? "frozen" : s.p99 >= 2000 ? "timeouts" : `${s.p99} ms`, tone: s.p99 > 100 ? "bad" : "ok" },
    { label: "failed writes", value: `${(s.failNow * 100).toFixed(0)}% now · ${fmtK(s.failTotal)} total`, tone: s.failNow > 0 ? "bad" : s.failTotal ? undefined : "ok" },
    { label: "writes lost at cutover", value: fmtK(s.lost), tone: s.lost ? "bad" : "ok" },
    { label: "diverged writes (stale router)", value: fmtK(s.diverged), tone: s.diverged ? "bad" : "ok" },
    { label: "MOVED → retried", value: fmtK(s.retries) },
    { label: "data moved", value: `${s.movedTB.toFixed(1)} / ${s.toMoveTB.toFixed(1)} TB` },
  ];

  const controls = (
    <>
      <G title="Placement">
        <Toggle on={s.logical} label="32 logical shards (vs hash % N)" onChange={(v) => act((x) => { x.logical = v; })} />
        <Toggle on={s.loadAware} label="Place by load (isolate hot ranges)" onChange={(v) => act((x) => { x.loadAware = v; })} />
      </G>
      <G title="Moving a range">
        <Toggle on={s.throttle} label="Throttle copy on source load" onChange={(v) => act((x) => { x.throttle = v; })} />
        <Toggle on={s.catchup} label="Binlog catch-up + verify" onChange={(v) => act((x) => { x.catchup = v; })} />
        <Toggle on={s.perRange} label="Per-range cutover (vs global freeze)" onChange={(v) => act((x) => { x.perRange = v; })} />
        <Toggle on={s.fencing} label="Routing versions + fencing" onChange={(v) => act((x) => { x.fencing = v; })} />
      </G>
      <G title="Grow">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" disabled={on.length !== 4} onClick={() => act((x) => plan(x, 8))}>Split 4 → 8</button>
          <button className="btn btn-sm" disabled={on.length !== 4} onClick={() => act((x) => plan(x, 5))}>Add one shard</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.lw[4] = x.lw[4] > 1 ? 1 : 10; emit(x, x.lw[4] > 1 ? "Tenant acme (L4) surges to 10K writes/s." : "acme calms down.", "warn"); })}>{s.lw[4] > 1 ? "Calm acme" : "acme surge"}</button>
        </div>
      </G>
    </>
  );

  const moving = s.moves.filter((m) => m.phase !== "done" && m.phase !== "queued");
  return (
    <Shell name="reshard" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>placement</em><b>{s.logical ? "logical shards" : `hash % ${s.hash && s.hash.phase === "done" ? s.hash.M : 4}`}</b></span>
        <span><em>routing</em><b>v{s.version}</b></span>
        <span><em>writes</em><b>{s.freezeLeft > 0 ? "FROZEN" : `${s.lw.reduce((a, b) => a + b, 0)}K/s`}</b></span>
      </div>
      <div className="sim-grid cols-4">
        {s.shards.map((x, i) => {
          if (!x.on) return null;
          const disk = (x.data + x.incoming) / DISK, u = s.util[i] ?? 0;
          const ls = s.owner.map((o, l) => (o === i ? l : -1)).filter((l) => l >= 0);
          return (
            <div key={i} className={`sim-card ${disk >= 0.999 || u > 1 || s.freezeLeft > 0 ? "is-down" : u > 0.8 || disk > 0.8 ? "is-warn" : ""}`}>
              <span className="small strong">Shard {i + 1}{x.cap > CAP ? " (large)" : ""}</span>
              <span className={`sim-bar ${disk >= 0.999 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, disk * 100)}%` }} /><em>disk {Math.round(disk * 100)}%</em></span>
              <span className={`sim-bar ${u > 1 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, u * 100)}%` }} /><em>load {Math.round(u * 100)}%</em></span>
              {s.logical && <span className="small muted sim-mono" style={{ lineHeight: 1.3 }}>{ls.map((l) => (l === 4 && s.lw[4] > 1 ? "L4★" : `L${l}`)).join(" ")}</span>}
            </div>
          );
        })}
      </div>
      {moving.length > 0 && (
        <>
          <div className="sim-label">Ranges in flight</div>
          <div className="sim-table-wrap">
            <table className="sim-table">
              <thead><tr><th>range</th><th>from → to</th><th>phase</th><th>copied</th><th>backlog</th></tr></thead>
              <tbody>
                {moving.map((m) => (
                  <tr key={m.l}>
                    <td className="sim-mono">L{m.l}</td>
                    <td>{m.from + 1} → {m.to + 1}</td>
                    <td>{m.phase === "ready" ? "waiting for global cutover" : m.phase}</td>
                    <td>{Math.round((m.copied / LSZ) * 100)}%</td>
                    <td>{m.backlog ? `${fmtK(m.backlog)} writes` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}
