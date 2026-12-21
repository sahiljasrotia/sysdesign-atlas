"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* One storage node holding 1 KB records (so N million keys ≈ N GB of data), 1 tick = 1 minute of traffic.
   The same data can sit in a B-tree (pages + buffer pool), an LSM tree (WAL + memtable + SSTables + compaction)
   or Bitcask (append-only files + an in-memory hash "keydir"). Every minute we work out the disk work each
   engine needs for the workload: random IOs per second and MB/s written. Busy = the larger share of IOPS or
   bandwidth used; above 100% the disk is saturated, requests queue and only part of the traffic gets through. */

type Mode = "btree" | "lsm" | "bitcask";
type Dev = "nvme" | "cloud";
const DEV: Record<Dev, { iops: number; bw: number; lat: number; name: string }> = {
  nvme: { iops: 200_000, bw: 2000, lat: 0.1, name: "NVMe SSD (200K IOPS, 2 GB/s)" },
  cloud: { iops: 16_000, bw: 500, lat: 0.8, name: "Cloud volume (16K IOPS, 500 MB/s)" },
};
const NAME: Record<Mode, string> = { btree: "B-tree", lsm: "LSM tree", bitcask: "Bitcask" };
const RAM = 32, KEYDIR_RAM = 16, KEY_B = 80, COMP = 280, SLOW = 20, STOP = 36, DELAYED = 16, PAGE = 8, BASE_RUNS = 4;
// RAM = buffer pool / page cache GB; KEYDIR_RAM = RAM available for Bitcask's keydir; KEY_B = keydir bytes per key;
// COMP = LSM compaction throughput MB/s; SLOW/STOP = L0 file counts that throttle/stop writes; DELAYED = throttled write rate K/s

interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  mode: Mode; dev: Dev; bloom: boolean; fsync: boolean; tiered: boolean; merge: boolean; seq: boolean; missy: boolean;
  w: number; r: number; over: number; scans: number; keysM: number; disk: number;
  debt: number; l0: number; garbage: number; down: number;
  accW: number; wP99: number; rP99: number; scanP99: number | null; readIO: number; wa: number; busy: number; iops: number; mbw: number; used: number; full: boolean;
  lost: number; satMin: number; throttleMin: number; rejectedK: number; fullMin: number; maxL0: number; maxBusy: number;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (t: number) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
const n0 = (x: number) => Math.round(x).toLocaleString();
const ms = (x: number) => (x >= 10000 ? "stalled" : x >= 1000 ? `${(x / 1000).toFixed(1)} s` : x >= 10 ? `${Math.round(x)} ms` : `${x.toFixed(2)} ms`);

function init(): St {
  return {
    tick: 0, log: [], flags: {}, script: [],
    mode: "btree", dev: "nvme", bloom: true, fsync: true, tiered: false, merge: true, seq: false, missy: false,
    w: 20, r: 20, over: 0.3, scans: 0, keysM: 120, disk: 500,
    debt: 0, l0: BASE_RUNS, garbage: 0, down: 0,
    accW: 20, wP99: 1, rP99: 0.3, scanP99: null, readIO: 0, wa: 1, busy: 0, iops: 0, mbw: 0, used: 0, full: false,
    lost: 0, satMin: 0, throttleMin: 0, rejectedK: 0, fullMin: 0, maxL0: BASE_RUNS, maxBusy: 0,
  };
}

const usedGB = (s: St) => {
  const D = s.keysM;
  if (s.mode === "btree") return D * (s.seq ? 1.05 : 1.4);          // random inserts split pages → ~70% full
  if (s.mode === "lsm") return D * (s.tiered ? 2 : 1.1);            // tiered keeps several copies until merged
  return D + s.garbage;                                              // Bitcask: dead values until merge
};

function setMode(s: St, m: Mode) {
  s.mode = m; s.debt = 0; s.l0 = BASE_RUNS; s.garbage = 0;
  emit(s, `The same ${n0(s.keysM)} GB of data is now stored in a ${NAME[m]}.`, "info");
}

function crash(s: St) {
  const lost = s.fsync ? 0 : Math.round(s.accW * 1000);
  s.lost += lost; s.down = 1;
  const where = s.mode === "btree" ? "redo log (WAL)" : s.mode === "lsm" ? "WAL" : "active data file";
  if (s.fsync) emit(s, `Power loss. Every acknowledged write had been fsynced to the ${where} (group commit batches hundreds of writes per fsync). Restart replays it: 0 acknowledged writes lost.`, "ok");
  else emit(s, `Power loss. Writes were acknowledged as soon as they reached the OS page cache; about the last second of them (${n0(lost)} writes) never reached the disk. After restart the ${where} simply ends early, so those writes are gone, though every client was told they succeeded.`, "bad");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const d = DEV[s.dev], D = s.keysM;

  if (s.down > 0) {
    s.down--; s.accW = 0; s.busy = 0;
    emit(s, s.mode === "bitcask" ? "Restarting: the keydir is rebuilt from hint files, then traffic resumes." : "Restarting: replaying the WAL, then traffic resumes.");
    return;
  }

  let accW = s.w;
  if (s.mode === "lsm") {
    if (s.l0 >= STOP) { accW = 0; once(s, "stop", `L0 reached ${STOP} files: writes stop completely until compaction catches up.`, "bad"); }
    else if (s.l0 >= SLOW) { accW = Math.min(accW, DELAYED); once(s, "slow", `L0 has ${Math.round(s.l0)} files (limit ${SLOW}). Every read must check each of them, so the engine throttles writes to ${DELAYED}K/s to let compaction catch up. Clients see slow, rejected writes.`, "bad"); }
  }
  s.used = usedGB(s);
  s.full = s.used >= s.disk;
  if (s.full) { accW = 0; once(s, "full", `Disk full (${n0(s.used)} of ${s.disk} GB). Every write now fails.`, "bad"); }

  let iops = 0, mbw = 0, readIO = 0, wa = 1, syncW = 0, scanIO: number | null = null;
  if (s.mode === "btree") {
    const hitR = Math.min(1, RAM / D), hitW = s.seq ? 1 : hitR, pageW = s.seq ? 1 / PAGE : 1;
    syncW = 1 - hitW;                                   // leaf must be read before it can be changed
    readIO = 1 - hitR;                                  // root + inner pages are always cached
    wa = 1 + pageW * PAGE;                              // WAL record + (eventually) the whole 8 KB page
    scanIO = 2;                                         // one seek, then neighbouring leaves
    mbw = accW * wa;
    iops = 1000 * (accW * (syncW + pageW) + s.r * readIO) + s.scans * scanIO + mbw * 4;
  } else if (s.mode === "lsm") {
    const cf = s.tiered ? 3 : 10;
    s.debt += accW * 60;
    const done = Math.min(s.debt, (COMP * 60) / cf);
    s.debt -= done;
    s.l0 = BASE_RUNS + s.debt / 512;
    s.maxL0 = Math.max(s.maxL0, s.l0);
    const runs = Math.round(s.l0) + (s.tiered ? 10 : 4);
    const present = s.bloom ? 1 + 0.01 * (runs - 1) : (runs + 1) / 2, absent = s.bloom ? 0.01 * runs : runs;
    const miss = s.missy ? 0.7 : 0.1;
    readIO = (1 - miss) * present + miss * absent;
    wa = 2 + cf;                                        // WAL + flush + compaction rewrites
    mbw = 2 * accW + (done * cf) / 60;
    scanIO = runs + 1;                                  // a range scan seeks in every sorted run; Bloom filters can't help
    iops = 1000 * s.r * readIO + s.scans * scanIO + mbw * 4;
  } else {
    const keydir = (s.keysM * KEY_B) / 1000;
    const swap = keydir > KEYDIR_RAM ? (keydir - KEYDIR_RAM) / keydir : 0;
    if (swap > 0) once(s, "swap", `The keydir (${keydir.toFixed(1)} GB) no longer fits in its ${KEYDIR_RAM} GB of RAM. The OS swaps parts of the hash table out, so lookups and writes now page-fault on random keys.`, "bad");
    const miss = s.missy ? 0.7 : 0.1;
    readIO = (1 - miss) * (1 + swap * 30) + miss * swap * 30;   // absent keys are answered by the keydir alone
    syncW = swap * 30;
    s.garbage += accW * s.over * 0.06;
    let mergeMBs = 0;
    if (s.merge && s.garbage > 0.1 * D) {
      const rec = Math.min(s.garbage, 20);
      s.garbage -= rec; mergeMBs = (rec * 1000 * 0.1) / 60;
      once(s, "merge", `Merge: old data files are rewritten keeping only live values, then deleted. ${rec.toFixed(0)} GB of overwritten values reclaimed this minute.`, "ok");
    }
    wa = 1 + (s.merge ? 0.1 * s.over : 0);
    mbw = accW + mergeMBs;
    iops = 1000 * (s.r * readIO + accW * syncW) + mbw * 4;
  }
  s.used = usedGB(s);

  const u = Math.max(iops / d.iops, mbw / d.bw);
  const sat = u >= 1, q = sat ? 1 : 1 / (1 - u), f = sat ? 1 / u : 1;
  if (sat) { s.satMin++; once(s, "sat", `Disk saturated: the ${NAME[s.mode]} needs ${n0(iops)} IOPS and ${n0(mbw)} MB/s; the ${d.name.split(" (")[0]} gives ${n0(d.iops)} IOPS and ${n0(d.bw)} MB/s. Requests queue, p99 reaches seconds and only ${Math.round(f * 100)}% of the traffic gets through.`, "bad"); }
  accW *= f;
  if (s.mode === "lsm" && s.l0 >= SLOW) s.throttleMin++;
  if (s.full) s.fullMin++;
  s.rejectedK += Math.max(0, s.w - accW) * 60;
  s.accW = accW; s.readIO = readIO; s.wa = wa; s.busy = u; s.iops = iops; s.mbw = mbw; s.maxBusy = Math.max(s.maxBusy, u);

  const wBase = (s.fsync ? 1.0 : 0.15) + syncW * d.lat * 3;
  s.wP99 = s.full ? 0 : sat ? 2000 : s.mode === "lsm" && s.l0 >= STOP ? 10000 : wBase * q + (s.mode === "lsm" && s.l0 >= SLOW ? 50 : 0);
  s.rP99 = sat ? 2000 : (0.05 + readIO * d.lat * 3) * q;
  s.scanP99 = s.scans > 0 && scanIO != null ? (sat ? 2000 : (0.3 + scanIO * d.lat * 3) * q) : null;

  s.keysM += accW * (1 - s.over) * 0.06;
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { before(x); run(x); emit(x, text, "ok"); });
const snapshot = (x: St) =>
  `${NAME[x.mode]}: writes accepted ${n0(x.accW)}K/s of ${x.w}K, write amp ${x.wa.toFixed(1)}×, ${x.readIO.toFixed(2)} disk reads per lookup, ${n0(x.iops)} IOPS, ${n0(x.mbw)} MB/s written, disk ${Math.round(x.busy * 100)}% busy, ${n0(x.used)} GB on disk for ${n0(x.keysM)} GB of data.`;
function before(x: St) {
  const bad = x.satMin || x.throttleMin || x.lost || x.fullMin;
  emit(x, `Before: ${x.satMin} min saturated, ${x.throttleMin} min throttled, ${x.fullMin} min disk full, ${n0(x.rejectedK / 1000)}M writes not accepted, ${n0(x.lost)} acknowledged writes lost, disk up to ${Math.round(x.maxBusy * 100)}% busy.`, bad ? "bad" : "info");
  Object.assign(x, { satMin: 0, throttleMin: 0, fullMin: 0, rejectedK: 0, lost: 0, maxBusy: 0, maxL0: x.l0, flags: {} });
}

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "tour", tag: "basics", title: "Same data, three engines",
    watch: "120 GB of 1 KB records, 20K writes/s and 20K reads/s on an NVMe SSD. The data starts in a B-tree, moves to an LSM tree at 0:04 and to Bitcask at 0:08; each switch logs the engine's numbers. Compare write amplification, disk reads per lookup and space on disk. (1 tick = 1 minute.)",
    lesson: "B-trees update pages in place (cheap reads, random writes); LSM trees write sequentially and merge later (cheap writes, more read and compaction work); Bitcask appends and keeps every key in RAM (one seek per read, no range queries).",
    setup: (s) => {
      at(s, 4, (x) => { emit(x, snapshot(x)); setMode(x, "lsm"); });
      at(s, 8, (x) => { emit(x, snapshot(x)); setMode(x, "bitcask"); });
      at(s, 12, (x) => emit(x, snapshot(x)));
    },
  },
  {
    id: "ingest", tag: "scale", title: "Random inserts into a B-tree bigger than RAM",
    watch: "On a cloud volume (16K IOPS), 20K random-key inserts/s go into a 120 GB B-tree with a 32 GB buffer pool. Most inserts must first read their leaf page from disk, then write the dirty 8 KB page back: ~1.7 random IOs per insert. The disk saturates and only ~40% of writes get through. At 0:08 the data moves to an LSM tree; at 0:14 it returns to a B-tree with time-ordered keys.",
    lesson: "Random writes into a big B-tree are IOPS-bound. LSM trees turn them into large sequential writes; time-ordered keys (Snowflake ids) make B-tree inserts cheap too.",
    setup: (s) => {
      s.dev = "cloud"; s.r = 5; s.over = 0;
      fix(s, 8, "Fix: an LSM tree. Inserts go to the WAL and an in-memory memtable; full memtables are written out as sorted files in one sequential pass.", (x) => setMode(x, "lsm"));
      fix(s, 14, "Back to the B-tree, but new keys are now time-ordered (e.g. Snowflake ids): every insert lands on the right-most leaf, which stays in memory and is written once when full.", (x) => { setMode(x, "btree"); x.seq = true; });
    },
  },
  {
    id: "stall", tag: "failure", title: "Compaction falls behind a write burst",
    watch: "An LSM tree with leveled compaction can rewrite 280 MB/s. At 0:02 writes jump to 80K/s: leveled compaction needs ~10 MB of rewriting per MB ingested (800 MB/s), so unmerged files pile up in L0. At 20 files the engine throttles writes to 16K/s; throughput saws between 16K and 80K. At 0:10 compaction switches to tiered.",
    lesson: "Sustained ingest must stay below what compaction can absorb. Tiered compaction rewrites less (higher write throughput) but keeps more sorted runs (more read work) and needs up to 2× space.",
    setup: (s) => {
      s.mode = "lsm";
      at(s, 2, (x) => { x.w = 80; emit(x, "Write burst: 80K writes/s (80 MB/s) for the next twenty minutes.", "warn"); });
      fix(s, 10, "Fix: tiered (size-tiered) compaction. Files of similar size are merged together, so each byte is rewritten ~3 times instead of ~10. Compaction now keeps up and L0 drains. Cost: more sorted runs per read and up to 2× disk space.", (x) => { x.tiered = true; });
    },
  },
  {
    id: "bloom", tag: "gotcha", title: "Lookups for keys that don't exist",
    watch: "70% of 40K lookups/s are for keys that don't exist (\"is this username taken?\", dedupe checks). Without Bloom filters the LSM tree must search every sorted run to prove a key is absent: ~7 disk reads per lookup, more than the NVMe drive can do. At 0:08 Bloom filters are turned on.",
    lesson: "Per-file Bloom filters (~10 bits per key, ~1% false positives) let an LSM tree skip almost every file that doesn't contain the key.",
    setup: (s) => {
      s.mode = "lsm"; s.bloom = false; s.missy = true; s.r = 40;
      fix(s, 8, "Fix: a Bloom filter per SSTable, kept in memory. A lookup reads a file only when its filter says \"maybe\".", (x) => { x.bloom = true; });
    },
  },
  {
    id: "crash", tag: "durability", title: "Power loss with writes acked before fsync",
    watch: "The LSM tree acknowledges writes once they're in the OS page cache, without waiting for fsync. Write p99 is a tiny 0.15 ms. Power fails at 0:04. At 0:08 the WAL is fsynced before acknowledging (with group commit), and power fails again at 0:11.",
    lesson: "Durability means fsync before acknowledging. Group commit shares one fsync among many writes, so the cost is ~1 ms of latency, not throughput.",
    setup: (s) => {
      s.mode = "lsm"; s.fsync = false; s.w = 30;
      at(s, 4, crash);
      fix(s, 8, "Fix: fsync the WAL before acknowledging, with group commit (writes arriving during one fsync share the next).", (x) => { x.fsync = true; });
      at(s, 11, crash);
    },
  },
  {
    id: "keydir", tag: "gotcha", title: "Bitcask: the keydir outgrows RAM",
    watch: "Bitcask keeps every key in an in-memory hash table (~80 bytes per key). 185M keys use 14.8 GB of the 16 GB available, and 50K new keys arrive every second. Around 0:06 the keydir stops fitting: the OS swaps parts of it out and every lookup and write starts page-faulting. At 0:14 the data moves to an LSM tree.",
    lesson: "Bitcask is superb while all keys fit in RAM (one seek per read, absent keys free) and falls apart once they don't. LSM trees keep only a sparse index and Bloom filters in memory.",
    setup: (s) => {
      s.mode = "bitcask"; s.keysM = 185; s.w = 50; s.over = 0;
      fix(s, 14, "Fix: move to an LSM tree. It keeps a sparse index and Bloom filters in memory (~1.5 bytes per key, ~0.3 GB here), not every key.", (x) => setMode(x, "lsm"));
    },
  },
  {
    id: "merge", tag: "durability", title: "Bitcask: overwrites fill the disk",
    watch: "Every write overwrites an existing key (session data, counters), 60K/s on a 160 GB disk holding 120 GB of live data. Bitcask only appends, so each overwrite leaves a dead value behind. With merging off, the disk fills at ~3.6 GB a minute and writes start failing. At 0:15 merge is turned on.",
    lesson: "Log-structured stores need compaction (Bitcask calls it merge) to reclaim overwritten and deleted values; size the disk for live data plus garbage.",
    setup: (s) => {
      s.mode = "bitcask"; s.over = 1; s.w = 60; s.disk = 160; s.merge = false;
      fix(s, 15, "Fix: merge on. When dead values pass 10% of the data, old files are rewritten with only live values and deleted.", (x) => { x.merge = true; });
    },
  },
  {
    id: "range", tag: "gotcha", title: "Range scans: ordered vs hashed",
    watch: "The app now asks 500 times a second for \"user 42's orders from the last 30 days\" (a key range). Bitcask's keydir is a hash table: keys aren't stored in order, so it can't answer without walking every key. At 0:05 the data moves to an LSM tree (one seek in every sorted run), at 0:09 to a B-tree (one seek, then neighbouring leaves).",
    lesson: "Need range queries? Use an ordered structure. B-trees do them best; LSM trees pay one seek per sorted run (Bloom filters don't help ranges).",
    setup: (s) => {
      s.mode = "bitcask"; s.scans = 500; s.w = 10; s.r = 10;
      at(s, 1, (x) => emit(x, "Bitcask: a range query would have to read all 120M keydir entries and sort them. 500 range queries/s cannot be served.", "bad"));
      at(s, 5, (x) => setMode(x, "lsm"));
      at(s, 6, (x) => emit(x, `LSM tree: each range query seeks once in each of ${Math.round(x.l0) + 4} sorted runs and merges the results: ${(x.scanP99 ?? 0).toFixed(1)} ms p99.`, "info"));
      at(s, 9, (x) => setMode(x, "btree"));
      at(s, 10, (x) => emit(x, `B-tree: one seek to the first key, then read neighbouring leaf pages: ${(x.scanP99 ?? 0).toFixed(1)} ms p99.`, "ok"));
    },
  },
];

export function EnginePlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${n0(n.keysM)} GB of 1 KB records in a ${NAME[n.mode]} on an ${DEV[n.dev].name}.`, "ok");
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
    Object.assign(n, { mode: o.mode, dev: o.dev, bloom: o.bloom, fsync: o.fsync, tiered: o.tiered, merge: o.merge, seq: o.seq, missy: o.missy, w: o.w, r: o.r });
    hello(n); ref.current = n; setActive(null); force();
  };

  const keydir = (s.keysM * KEY_B) / 1000;
  const runs = Math.round(s.l0) + (s.tiered ? 10 : 4);
  const special: Metric =
    s.mode === "btree" ? { label: "buffer pool hit rate", value: `${Math.round(Math.min(1, RAM / s.keysM) * 100)}%` }
    : s.mode === "lsm" ? { label: "L0 files · sorted runs", value: `${Math.round(s.l0)} · ${runs}`, tone: s.l0 >= SLOW ? "bad" : "ok" }
    : { label: "keydir RAM", value: `${keydir.toFixed(1)} / ${KEYDIR_RAM} GB`, tone: keydir > KEYDIR_RAM ? "bad" : "ok" };
  const metrics: Metric[] = [
    { label: "writes accepted", value: `${s.accW.toFixed(s.accW < 10 ? 1 : 0)}K/s of ${s.w}K`, tone: s.accW < s.w * 0.98 ? "bad" : "ok" },
    { label: "write p99", value: s.full ? "rejected" : ms(s.wP99), tone: s.full || s.wP99 > 20 ? "bad" : "ok" },
    { label: "read p99", value: ms(s.rP99), tone: s.rP99 > 20 ? "bad" : "ok" },
    { label: "disk reads per lookup", value: s.readIO.toFixed(2), tone: s.readIO > 2 ? "bad" : undefined },
    { label: "write amplification", value: `${s.wa.toFixed(1)}×` },
    { label: "disk busy", value: `${Math.round(s.busy * 100)}%`, tone: s.busy >= 1 ? "bad" : s.busy > 0.7 ? undefined : "ok" },
    { label: "space on disk", value: `${n0(s.used)} / ${s.disk} GB (${(s.used / Math.max(1, s.keysM)).toFixed(2)}×)`, tone: s.used >= s.disk ? "bad" : undefined },
    special,
    ...(s.scans > 0 ? [{ label: "range query p99", value: s.mode === "bitcask" ? "not supported" : s.scanP99 != null ? ms(s.scanP99) : "–", tone: (s.mode === "bitcask" ? "bad" : "ok") as Metric["tone"] }] : []),
    { label: "acked writes lost", value: n0(s.lost), tone: s.lost ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Engine">
        <Seg value={s.mode} options={[["btree", "B-tree"], ["lsm", "LSM tree"], ["bitcask", "Bitcask"]]} onChange={(v) => act((x) => setMode(x, v))} />
        <Seg value={s.dev} options={[["nvme", "NVMe SSD"], ["cloud", "Cloud volume"]]} onChange={(v) => act((x) => { x.dev = v; })} />
      </G>
      <G title="Workload">
        <Seg value={s.w} options={[[10, "10K w/s"], [20, "20K"], [40, "40K"], [80, "80K"]]} onChange={(v) => act((x) => { x.w = v; })} />
        <Seg value={s.r} options={[[5, "5K r/s"], [20, "20K"], [40, "40K"]]} onChange={(v) => act((x) => { x.r = v; })} />
        <Toggle on={s.seq} label="Time-ordered keys (inserts append)" onChange={(v) => act((x) => { x.seq = v; })} />
        <Toggle on={s.missy} label="70% of lookups are for absent keys" onChange={(v) => act((x) => { x.missy = v; })} />
        <Toggle on={s.scans > 0} label="500 range queries/s" onChange={(v) => act((x) => { x.scans = v ? 500 : 0; })} />
      </G>
      <G title="Settings">
        <Toggle on={s.fsync} label="fsync WAL before ack (group commit)" onChange={(v) => act((x) => { x.fsync = v; })} />
        <Toggle on={s.bloom} label="Bloom filters (LSM)" onChange={(v) => act((x) => { x.bloom = v; })} />
        <Toggle on={s.tiered} label="Tiered compaction (LSM)" onChange={(v) => act((x) => { x.tiered = v; })} />
        <Toggle on={s.merge} label="Merge old files (Bitcask)" onChange={(v) => act((x) => { x.merge = v; })} />
        <button className="btn btn-sm" onClick={() => act(crash)}>⚡ Power loss</button>
      </G>
    </>
  );

  const card = (m: Mode) => `sim-card ${s.mode === m ? (m === "lsm" && s.l0 >= SLOW) || (m === "bitcask" && keydir > KEYDIR_RAM) ? "is-down" : "is-active" : "is-off"}`;
  const hit = Math.min(1, RAM / s.keysM);
  const mem = s.accW > 0 ? ((s.tick * 37) % 64) / 64 : 0;
  const live = s.keysM / (s.keysM + s.garbage);
  return (
    <Shell name="engine" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>engine</em><b>{NAME[s.mode]}</b></span>
        <span><em>disk</em><b>{DEV[s.dev].name.split(" (")[0]}</b></span>
        <span><em>workload</em><b>{s.w}K w/s · {s.r}K r/s{s.scans ? " · 500 ranges/s" : ""}</b></span>
        <span><em>data</em><b>{n0(s.keysM)}M keys</b></span>
      </div>
      <div className="sim-grid cols-3">
        <div className={card("btree")}>
          <span className="small strong">B-tree</span>
          <span className="small muted">root → inner pages (cached) → leaf; pages updated in place</span>
          <span className="sim-bar"><span style={{ width: `${hit * 100}%` }} /><em>buffer pool holds {Math.round(hit * 100)}% of pages</em></span>
        </div>
        <div className={card("lsm")}>
          <span className="small strong">LSM tree</span>
          <span className="sim-bar"><span style={{ width: `${mem * 100}%` }} /><em>memtable {Math.round(mem * 64)} / 64 MB</em></span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
            {Array.from({ length: Math.min(40, Math.round(s.l0)) }, (_, i) => (
              <span key={i} style={{ width: 7, height: 10, borderRadius: 2, background: i >= SLOW ? "var(--bad)" : "var(--accent)" }} />
            ))}
          </span>
          <span className="small muted">L0 {Math.round(s.l0)} files · {s.tiered ? "tiered: ~10 runs below" : "leveled: L1–L4 below"}</span>
        </div>
        <div className={card("bitcask")}>
          <span className="small strong">Bitcask</span>
          <span className={`sim-bar ${keydir > KEYDIR_RAM ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (keydir / KEYDIR_RAM) * 100)}%` }} /><em>keydir {keydir.toFixed(1)} / {KEYDIR_RAM} GB RAM</em></span>
          <span className="sim-bar"><span style={{ width: `${live * 100}%` }} /><em>data files: {Math.round(live * 100)}% live, {n0(s.garbage)} GB dead</em></span>
        </div>
      </div>
      <div className="sim-grid cols-2">
        <div className={`sim-card ${s.busy >= 1 ? "is-down" : ""}`}>
          <span className="small strong">Disk work</span>
          <span className={`sim-bar ${s.busy >= 1 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, s.busy * 100)}%` }} /><em>{Math.round(s.busy * 100)}% busy · {n0(s.iops)} IOPS · {n0(s.mbw)} MB/s written</em></span>
        </div>
        <div className={`sim-card ${s.full ? "is-down" : ""}`}>
          <span className="small strong">Disk space</span>
          <span className={`sim-bar ${s.used >= s.disk ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.used / s.disk) * 100)}%` }} /><em>{n0(s.used)} of {s.disk} GB</em></span>
        </div>
      </div>
    </Shell>
  );
}
