"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* File sync (Dropbox-like). 1 tick = 1 s, 1 content unit = 1 MB. Files are arrays of units; blocks are cut
   fixed (every 4 units) or content-defined (where the unit value says so, avg 4, max 8) and named by their
   content. Devices upload missing blocks (resumable or one big PUT), commit with a parent revision (or last
   writer wins), and learn about changes by long-poll or by polling a journal with a cursor. Fleet-wide load
   on API servers and the metadata DB is derived from the chosen designs. */

const BW: Record<string, number> = { laptop: 40, phone: 15, tablet: 15 }; // MB per second
const DEVS = ["laptop", "phone", "tablet"] as const;
type Dev = (typeof DEVS)[number];
const POLL = 30;
const PHASE: Record<Dev, number> = { laptop: 3, phone: 7, tablet: 19 };
const GRACE = 86_400; // 24 h in ticks

interface FileRow { path: string; rev: number; content: number[]; blocks: string[]; by: Dev | "-"; tick: number }
interface Job { dev: Dev; path: string; parentRev: number; chained: boolean; content: number[]; all: { h: string; size: number }[]; blocks: { h: string; size: number; done: number; stored: boolean }[]; neededMB: number; sentMB: number; commitAt: number; started: number }
interface Device { name: Dev; online: boolean; cursor: number; local: Map<string, number>; jobs: Job[]; nextFetch: number; drops: number[] }
interface Entry { seq: number; path: string; rev: number; by: Dev; tick: number }

interface St {
  tick: number; log: LogLine[]; seed: number;
  chunking: "cdc" | "fixed"; dedup: boolean; direct: boolean; resumable: boolean; notify: "longpoll" | "poll"; commit: "rev" | "lww"; fanout: "namespace" | "member"; gc: "grace" | "immediate";
  files: Map<string, FileRow>; store: Map<string, { size: number; refs: number; at: number }>; journal: Entry[];
  devs: Record<Dev, Device>; snaps: Map<string, number[]>;
  stats: { lastEditMB: number; lastEditOf: string; lastEditNew: boolean; wasted: number; sent: number; lost: number; conflicts: number; phoneDelay: number | null; gcDeleted: number };
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const unit = (s: St) => Math.floor(rnd(s) * 1e9);
const fmt = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

function chunk(s: St, content: number[]): { h: string; size: number }[] {
  const out: { h: string; size: number }[] = []; let cur: number[] = [];
  for (const u of content) {
    cur.push(u);
    const cut = s.chunking === "fixed" ? cur.length === 4 : u % 4 === 0 || cur.length === 8;
    if (cut) { out.push({ h: `${s.chunking}:${cur.join(".")}`, size: cur.length }); cur = []; }
  }
  if (cur.length) out.push({ h: `${s.chunking}:${cur.join(".")}`, size: cur.length });
  return out;
}

function putFile(s: St, path: string, content: number[], by: Dev | "-", given?: { h: string; size: number }[]) {
  const prev = s.files.get(path);
  const blocks = given ?? chunk(s, content);
  for (const b of blocks) { const x = s.store.get(b.h); if (x) x.refs++; else s.store.set(b.h, { size: b.size, refs: 1, at: s.tick }); }
  const row: FileRow = { path, rev: (prev?.rev ?? 0) + 1, content, blocks: blocks.map((b) => b.h), by, tick: s.tick };
  s.files.set(path, row);
  return row;
}

function init(seed = 21): St {
  const s: St = {
    tick: 0, log: [], seed,
    chunking: "cdc", dedup: true, direct: true, resumable: true, notify: "longpoll", commit: "rev", fanout: "namespace", gc: "grace",
    files: new Map(), store: new Map(), journal: [],
    devs: Object.fromEntries(DEVS.map((d): [Dev, Device] => [d, { name: d, online: true, cursor: 0, local: new Map(), jobs: [], nextFetch: Infinity, drops: [] }])) as Record<Dev, Device>,
    snaps: new Map(),
    stats: { lastEditMB: 0, lastEditOf: "", lastEditNew: false, wasted: 0, sent: 0, lost: 0, conflicts: 0, phoneDelay: null, gcDeleted: 0 },
    flags: {}, script: [],
  };
  const seedFile = (path: string, mb: number) => { const r = putFile(s, path, Array.from({ length: mb }, () => unit(s)), "-"); DEVS.forEach((d) => s.devs[d].local.set(path, r.rev)); };
  seedFile("plan.docx", 8); seedFile("sales.csv", 400); seedFile("design.psd", 1024); seedFile("Team/roadmap.key", 40);
  return s;
}

/* fleet-wide load derived from the designs in use */
const apiLoad = (s: St) => 15 + (s.direct ? 0 : 165) + (s.notify === "poll" ? 45 : 0);
const metaLoad = (s: St) => 35 + (s.fanout === "member" ? 230 : 0);

function edit(s: St, dev: Dev, path: string, kind: "small" | "insert" | "new", mb = 0) {
  const d = s.devs[dev];
  const base = s.files.get(path);
  // the device edits its own local copy (which may be behind the server if it's offline)
  const localRev = d.local.get(path) ?? 0;
  let content: number[];
  // a second edit while the first is still uploading builds on it (and commits on top of it)
  const prevJob = [...d.jobs].reverse().find((j) => j.path === path);
  if (kind === "new") content = Array.from({ length: mb }, () => unit(s));
  else {
    const src = prevJob ? prevJob.content : base && localRev === base.rev ? base.content : s.snaps.get(`${dev}:${path}`) ?? base!.content;
    content = [...src];
    if (kind === "small") content[Math.floor(rnd(s) * content.length)] = unit(s);
    else content.unshift(unit(s));
  }
  const blocks = chunk(s, content);
  const seen = new Set<string>(d.jobs.flatMap((j) => j.all.map((b) => b.h))); // already on their way up
  const need = blocks.filter((b) => { if (!s.dedup) return true; if (s.store.has(b.h) || seen.has(b.h)) return false; seen.add(b.h); return true; });
  const neededMB = need.reduce((a, b) => a + b.size, 0);
  const job: Job = { dev, path, parentRev: localRev, chained: !!prevJob, content, all: blocks, blocks: need.map((b) => ({ ...b, done: 0, stored: false })), neededMB, sentMB: 0, commitAt: 0, started: s.tick };
  d.jobs.push(job);
  s.stats.lastEditMB = neededMB; s.stats.lastEditOf = `${path} on ${dev}`; s.stats.lastEditNew = kind === "new";
  const total = content.length;
  emit(s, `${dev} ${kind === "new" ? `added ${path} (${fmt(total)})` : kind === "insert" ? `inserted a line at the top of ${path} (${fmt(total)})` : `edited ${path} (${fmt(total)})`}: ${need.length} of ${blocks.length} blocks to upload = ${fmt(neededMB)}${d.online ? "" : " (offline: queued)"}.`, neededMB > 100 && kind !== "new" ? "warn" : "info");
}

function commit(s: St, job: Job) {
  const d = s.devs[job.dev];
  // the server checks every block of the new blocklist exists (GC may have removed uploaded-but-uncommitted ones)
  const missing = job.all.filter((b) => !s.store.has(b.h));
  if (missing.length) {
    const mb = missing.reduce((a, b) => a + b.size, 0);
    s.stats.wasted += mb;
    emit(s, `Commit of ${job.path} rejected: ${missing.length} blocks (${fmt(mb)}) it uploaded were deleted by GC before the commit. Uploading them again.`, "bad");
    job.blocks = missing.map((b) => ({ ...b, done: 0, stored: false })); job.commitAt = 0;
    return false;
  }
  const cur = s.files.get(job.path);
  let path = job.path;
  if (job.chained) job.parentRev = d.local.get(job.path) ?? 0; // follows this device's own previous commit
  if (cur && cur.rev !== job.parentRev) {
    if (s.commit === "rev") {
      const dot = path.lastIndexOf(".");
      path = `${path.slice(0, dot)} (${job.dev}'s conflicted copy)${path.slice(dot)}`;
      s.stats.conflicts++;
      emit(s, `409: ${job.path} is at rev ${cur.rev} but ${job.dev} edited rev ${job.parentRev}. Its version is saved as "${path}"; both edits are kept.`, "ok");
    } else if (cur.by !== job.dev) {
      s.stats.lost++;
      emit(s, `${job.dev} overwrote ${job.path} rev ${cur.rev} (${cur.by}'s edit) with its version based on rev ${job.parentRev}. Last writer wins: ${cur.by}'s changes are gone and nobody was told.`, "bad");
    }
  }
  const row = putFile(s, path, job.content, job.dev, job.all);
  d.local.set(path, row.rev);
  if (job.neededMB >= 50) emit(s, `${job.dev} committed ${path} rev ${row.rev}: ${fmt(job.neededMB)} uploaded in ${s.tick - job.started} s.`, "ok");
  const writes = path.startsWith("Team/") && s.fanout === "member" ? 50_000 : 1;
  s.journal.push({ seq: s.journal.length + 1, path, rev: row.rev, by: job.dev, tick: s.tick });
  d.cursor = s.journal.length;
  if (writes > 1) emit(s, `Commit to the shared folder copied into 50,000 members' journals: 50,000 metadata writes for one edit.`, "bad");
  // tell the other devices
  for (const o of DEVS) {
    const od = s.devs[o];
    if (o === job.dev || !od.online) continue;
    const slow = (apiLoad(s) > 100 ? 2 : 0) + (metaLoad(s) > 100 ? 3 : 0);
    const when = s.notify === "longpoll" ? s.tick + 1 + slow : nextPoll(s, o) + slow;
    od.nextFetch = Math.min(od.nextFetch, when);
  }
  return true;
}

const nextPoll = (s: St, d: Dev) => { let t = s.tick + 1; while ((t - PHASE[d]) % POLL !== 0) t++; return t; };

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // uploads
  for (const name of DEVS) {
    const d = s.devs[name];
    if (!d.online) continue;
    const job = d.jobs[0];
    if (!job) continue;
    if (job.commitAt && s.tick >= job.commitAt) { if (commit(s, job)) d.jobs.shift(); continue; }
    if (job.commitAt) continue;
    if (d.drops.includes(s.tick)) {
      if (s.resumable) {
        const part = job.blocks.find((b) => !b.stored && b.done > 0);
        const lost = part ? part.done : 0; if (part) part.done = 0;
        s.stats.wasted += lost;
        emit(s, `${name}'s connection dropped. Resuming from the last finished block (lost ${fmt(lost)} of a partial block).`, "ok");
      } else {
        s.stats.wasted += job.sentMB;
        emit(s, `${name}'s connection dropped at ${fmt(job.sentMB)} of ${fmt(job.neededMB)}. One big PUT can't resume: starting again from zero.`, "bad");
        job.blocks.forEach((b) => (b.done = 0)); job.sentMB = 0;
      }
      continue;
    }
    let bw = BW[name];
    if (!s.direct && apiLoad(s) > 100) bw = (bw * 100) / apiLoad(s); // bytes squeezed through overloaded API servers
    s.stats.sent += Math.min(bw, job.neededMB - job.sentMB);
    for (const b of job.blocks) {
      if (b.done >= b.size) { if (s.resumable && !b.stored) { b.stored = true; if (!s.store.has(b.h)) s.store.set(b.h, { size: b.size, refs: 0, at: s.tick }); } continue; }
      if (bw <= 0) break;
      const take = Math.min(bw, b.size - b.done); b.done += take; bw -= take; job.sentMB += take;
      if (b.done >= b.size && s.resumable) { b.stored = true; if (!s.store.has(b.h)) s.store.set(b.h, { size: b.size, refs: 0, at: s.tick }); }
    }
    if (job.blocks.every((b) => b.done >= b.size)) {
      if (!s.resumable) job.blocks.forEach((b) => { b.stored = true; if (!s.store.has(b.h)) s.store.set(b.h, { size: b.size, refs: 0, at: s.tick }); });
      job.commitAt = s.tick + (metaLoad(s) > 100 ? 3 : 0) + (apiLoad(s) > 100 ? 1 : 0);
      if (s.tick >= job.commitAt) { if (commit(s, job)) d.jobs.shift(); }
    }
  }

  // GC every 5 s: delete unreferenced blocks (immediately, or only after the grace period)
  if (s.tick % 5 === 0) {
    let n = 0, mb = 0;
    for (const [h, b] of s.store) if (b.refs === 0 && (s.gc === "immediate" || s.tick - b.at > GRACE)) { s.store.delete(h); n++; mb += b.size; }
    if (n) { s.stats.gcDeleted += n; emit(s, `GC deleted ${n} unreferenced blocks (${fmt(mb)}), including blocks of an upload that hasn't committed yet.`, "bad"); }
  }

  // sync: devices fetch the journal after their cursor
  for (const name of DEVS) {
    const d = s.devs[name];
    if (!d.online) continue;
    const due = s.notify === "poll" ? (s.tick - PHASE[name]) % POLL === 0 || s.tick >= d.nextFetch : s.tick >= d.nextFetch;
    if (!due) continue;
    d.nextFetch = Infinity;
    const news = s.journal.filter((e) => e.seq > d.cursor);
    for (const e of news) {
      if (e.by === name) continue; // echo suppression
      d.local.set(e.path, e.rev);
      if (name === "phone") s.stats.phoneDelay = s.tick - e.tick;
    }
    const others = news.filter((e) => e.by !== name);
    if (others.length && name === "phone") emit(s, `phone synced ${others.map((e) => `${e.path} rev ${e.rev}`).join(", ")} ${s.tick - others[others.length - 1].tick} s after the commit.`, s.tick - others[others.length - 1].tick > 5 ? "warn" : "ok");
    d.cursor = s.journal.length;
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const offline = (s: St, dev: Dev) => {
  s.devs[dev].online = false;
  // remember the content the device has locally so offline edits are based on it
  for (const [p, f] of s.files) if (s.devs[dev].local.get(p) === f.rev) s.snaps.set(`${dev}:${p}`, f.content);
  emit(s, `${dev} went offline.`, "warn");
};
const online = (s: St, dev: Dev) => { s.devs[dev].online = true; s.devs[dev].nextFetch = s.tick + 1; emit(s, `${dev} is back online: uploading its queued edits.`, "info"); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Edit on one device, see it on the others",
    watch: "Maya's laptop, phone and tablet share four files. She edits plan.docx on the laptop (one 4 MB block changes), adds a 120 MB clip from her phone, and tweaks a 1 GB design file: only the changed block goes up, straight to the block store. Each commit bumps the journal; the other devices are long-polling and fetch it within a second or two.",
    lesson: "Upload only missing blocks, directly to storage; commit a blocklist; notify, then read after the cursor.",
    setup: (s) => { at(s, 2, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 6, (x) => edit(x, "phone", "clip.mov", "new", 120)); at(s, 18, (x) => edit(x, "laptop", "design.psd", "small")); at(s, 22, (x) => edit(x, "tablet", "Team/roadmap.key", "small")); },
  },
  {
    id: "proxy", tag: "scale", title: "File bytes through the API servers",
    watch: "Uploads are streamed through the app servers instead of going straight to blob storage. Across the fleet that's ~2 GB/s on servers sized for metadata calls: API load 180%. Maya's 300 MB phone upload crawls, and even small commits and syncs slow down. At t14 clients get presigned URLs and upload directly.",
    lesson: "Keep app servers out of the data path: presigned uploads and downloads straight to storage / CDN.",
    setup: (s) => { s.direct = false; at(s, 2, (x) => edit(x, "phone", "trip.mov", "new", 300)); at(s, 5, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 14, (x) => { x.direct = true; emit(x, "Presigned direct-to-store uploads ON: API servers only handle metadata.", "ok"); }); at(s, 18, (x) => edit(x, "laptop", "plan.docx", "small")); },
  },
  {
    id: "delta", tag: "gotcha", title: "Re-uploading the whole file",
    watch: "Dedup is OFF: every save uploads every block of the file. Maya fixes one cell in sales.csv (400 MB) and the whole 400 MB goes up again, ten seconds each time. At t24 the client asks which hashes the server already has: the same edit is 4–8 MB.",
    lesson: "Content-address blocks and upload only the ones the server lacks (delta sync).",
    setup: (s) => { s.dedup = false; at(s, 2, (x) => edit(x, "laptop", "sales.csv", "small")); at(s, 13, (x) => edit(x, "laptop", "sales.csv", "small")); at(s, 24, (x) => { x.dedup = true; emit(x, "Dedup ON: the client sends hashes first and uploads only missing blocks.", "ok"); }); at(s, 25, (x) => edit(x, "laptop", "sales.csv", "small")); at(s, 30, (x) => edit(x, "laptop", "sales.csv", "small")); },
  },
  {
    id: "insert", tag: "gotcha", title: "Insert at the top, fixed-size blocks",
    watch: "Blocks are cut every 4 MB. Maya adds a header line at the top of sales.csv: every boundary shifts by one, every block hash changes, and dedup can't help: 400 MB goes up. At t23 the client switches to content-defined chunking (boundaries chosen by the content); the same kind of insert changes only the first block.",
    lesson: "Use content-defined chunking so an insertion only changes the block it lands in.",
    setup: (s) => {
      s.chunking = "fixed";
      for (const f of [...s.files.values()]) { for (const b of chunk(s, f.content)) if (!s.store.has(b.h)) s.store.set(b.h, { size: b.size, refs: 1, at: 0 }); }
      at(s, 2, (x) => edit(x, "laptop", "sales.csv", "insert")); at(s, 12, (x) => edit(x, "laptop", "sales.csv", "insert"));
      at(s, 23, (x) => { x.chunking = "cdc"; for (const f of [...x.files.values()]) { f.blocks = chunk(x, f.content).map((b) => b.h); for (const b of chunk(x, f.content)) if (!x.store.has(b.h)) x.store.set(b.h, { size: b.size, refs: 1, at: x.tick }); } emit(x, "Content-defined chunking ON (existing files re-chunked in the background).", "ok"); });
      at(s, 25, (x) => edit(x, "laptop", "sales.csv", "insert")); at(s, 31, (x) => edit(x, "laptop", "sales.csv", "insert"));
    },
  },
  {
    id: "flaky", tag: "failure", title: "Big upload on a flaky connection",
    watch: "Maya uploads an 800 MB video from her laptop on a train: the connection drops every 8 seconds. As one big PUT, every drop restarts from zero and it never gets past ~300 MB (wasted MB climbs). At t20 uploads become block by block: a drop only loses the block in flight and the upload finishes.",
    lesson: "Upload in blocks so a reconnect resumes where it stopped.",
    setup: (s) => { s.resumable = false; s.devs.laptop.drops = Array.from({ length: 12 }, (_, i) => 8 * (i + 1)); at(s, 1, (x) => edit(x, "laptop", "film.mov", "new", 800)); at(s, 20, (x) => { x.resumable = true; emit(x, "Resumable block uploads ON.", "ok"); }); },
  },
  {
    id: "poll", tag: "scale", title: "Polling for changes",
    watch: "Every device asks \"anything new?\" every 30 s. Across 30M online devices that's 1M requests/s, nearly all empty, and Maya's phone sees her laptop's edits up to 30 s late. At t40 devices hold a long-poll instead: answered the moment the namespace changes.",
    lesson: "Notify with long-polls (or push) and fetch by cursor; don't poll on a timer.",
    setup: (s) => { s.notify = "poll"; at(s, 3, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 14, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 40, (x) => { x.notify = "longpoll"; DEVS.forEach((d) => (x.devs[d].nextFetch = Infinity)); emit(x, "Long-poll notifications ON.", "ok"); }); at(s, 43, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 50, (x) => edit(x, "laptop", "plan.docx", "small")); },
  },
  {
    id: "conflict", tag: "gotcha", title: "Offline laptop vs phone",
    watch: "Commits are last-writer-wins. The laptop goes offline and Maya edits plan.docx on it; meanwhile she edits plan.docx on her phone, which commits. When the laptop reconnects it overwrites the phone's edit: lost, silently. At t16 commits carry the parent revision: the same race at t17–t26 ends with a conflicted copy and both edits kept.",
    lesson: "Commit with parentRev; on mismatch keep a conflicted copy instead of overwriting.",
    setup: (s) => {
      s.commit = "lww";
      at(s, 3, (x) => offline(x, "laptop")); at(s, 5, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 7, (x) => edit(x, "phone", "plan.docx", "small")); at(s, 12, (x) => online(x, "laptop"));
      at(s, 16, (x) => { x.commit = "rev"; emit(x, "Commits now include parentRev; stale commits get 409.", "ok"); });
      at(s, 17, (x) => offline(x, "laptop")); at(s, 19, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 21, (x) => edit(x, "phone", "plan.docx", "small")); at(s, 26, (x) => online(x, "laptop"));
    },
  },
  {
    id: "shared", tag: "scale", title: "A 50,000-member shared folder",
    watch: "\"Team\" is shared with the whole company. Changes are copied into every member's own journal: one edit = 50,000 metadata writes, and with many such folders the metadata DB runs at 265%. Commits and syncs slow down for everyone. At t14 the folder becomes its own namespace mounted into members' trees: one journal write per edit.",
    lesson: "Give each shared folder its own namespace and journal; members read it, nobody copies it.",
    setup: (s) => { s.fanout = "member"; at(s, 2, (x) => edit(x, "laptop", "Team/roadmap.key", "small")); at(s, 8, (x) => edit(x, "laptop", "plan.docx", "small")); at(s, 14, (x) => { x.fanout = "namespace"; emit(x, "Shared folder = its own namespace + journal, mounted into each member's tree.", "ok"); }); at(s, 16, (x) => edit(x, "laptop", "Team/roadmap.key", "small")); at(s, 22, (x) => edit(x, "laptop", "plan.docx", "small")); },
  },
  {
    id: "gc", tag: "failure", title: "GC races an upload",
    watch: "Garbage collection runs every 5 s and deletes every block with no references right away. Maya uploads a 600 MB backup: blocks she has already sent aren't referenced until the commit, so GC deletes them. The commit finds blocks missing and has to re-upload, and GC strikes again. At t30 GC only deletes blocks unreferenced for over 24 hours.",
    lesson: "Never GC blocks younger than a grace period, and verify blocks exist at commit.",
    setup: (s) => { s.gc = "immediate"; at(s, 1, (x) => edit(x, "laptop", "backup.zip", "new", 600)); at(s, 30, (x) => { x.gc = "grace"; emit(x, "GC grace period: only blocks unreferenced for 24 h+ are deleted.", "ok"); }); },
  },
];

export function DrivePlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Maya's laptop, phone and tablet are in sync: ${n.files.size} files, ${n.store.size} blocks stored.`, "ok");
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
    Object.assign(n, { chunking: o.chunking, dedup: o.dedup, direct: o.direct, resumable: o.resumable, notify: o.notify, commit: o.commit, fanout: o.fanout, gc: o.gc });
    hello(n); ref.current = n; setActive(null); force();
  };

  const api = apiLoad(s), meta = metaLoad(s);
  const st = s.stats;
  const metrics: Metric[] = [
    { label: `last edit uploads${st.lastEditOf ? ` (${st.lastEditOf.split(" on ")[0]})` : ""}`, value: fmt(st.lastEditMB), tone: st.lastEditMB > 100 && !st.lastEditNew ? "bad" : "accent" },
    { label: "re-sent (wasted)", value: fmt(st.wasted), tone: st.wasted > 50 ? "bad" : "ok" },
    { label: "API servers", value: `${api}%`, tone: api > 100 ? "bad" : "ok" },
    { label: "metadata DB", value: `${meta}%`, tone: meta > 100 ? "bad" : "ok" },
    { label: "phone sync delay", value: st.phoneDelay === null ? "—" : `${st.phoneDelay} s`, tone: (st.phoneDelay ?? 0) > 5 ? "bad" : "ok" },
    { label: "sync requests/s (fleet)", value: s.notify === "poll" ? "1.0M" : "25K", tone: s.notify === "poll" ? "bad" : "ok" },
    { label: "edits lost", value: st.lost, tone: st.lost ? "bad" : "ok" },
    { label: "conflicted copies kept", value: st.conflicts, tone: st.conflicts ? "accent" : undefined },
  ];

  const controls = (
    <>
      <G title="Upload">
        <Seg value={s.chunking} options={[["cdc", "content-defined blocks"], ["fixed", "fixed 4 MB"]]} onChange={(v) => act((x) => { x.chunking = v; })} />
        <Toggle on={s.dedup} label="Upload only missing blocks" onChange={(v) => act((x) => { x.dedup = v; })} />
        <Toggle on={s.direct} label="Presigned, straight to storage" onChange={(v) => act((x) => { x.direct = v; })} />
        <Toggle on={s.resumable} label="Resumable (per block)" onChange={(v) => act((x) => { x.resumable = v; })} />
        <Seg value={s.gc} options={[["grace", "GC after 24 h"], ["immediate", "GC immediately"]]} onChange={(v) => act((x) => { x.gc = v; })} />
      </G>
      <G title="Metadata & sync">
        <Seg value={s.commit} options={[["rev", "commit with parentRev"], ["lww", "last writer wins"]]} onChange={(v) => act((x) => { x.commit = v; })} />
        <Seg value={s.notify} options={[["longpoll", "long-poll"], ["poll", "poll every 30 s"]]} onChange={(v) => act((x) => { x.notify = v; })} />
        <Seg value={s.fanout} options={[["namespace", "journal per namespace"], ["member", "copy to each member"]]} onChange={(v) => act((x) => { x.fanout = v; })} />
      </G>
    </>
  );

  const storeMB = [...s.store.values()].reduce((a, b) => a + b.size, 0);
  const files = [...s.files.values()].sort((a, b) => b.tick - a.tick || a.path.localeCompare(b.path)).slice(0, 7);
  return (
    <Shell name="drive" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>block store</em><b>{s.store.size} blocks · {fmt(storeMB)}</b></span>
        <span><em>chunking</em><b>{s.chunking === "cdc" ? "content-defined (avg 4 MB)" : "fixed 4 MB"}</b></span>
        <span><em>journal</em><b>seq {s.journal.length}</b></span>
        <span><em>sent over the network</em><b>{fmt(s.stats.sent)}</b></span>
        {s.stats.gcDeleted > 0 && <span className="is-bad"><em>blocks deleted by GC</em><b>{s.stats.gcDeleted}</b></span>}
      </div>
      <div className="sim-grid cols-3">
        {DEVS.map((name) => {
          const d = s.devs[name];
          const job = d.jobs[0];
          const pct = job ? Math.round((Math.min(job.sentMB, job.neededMB) / Math.max(1, job.neededMB)) * 100) : 0;
          const behind = s.journal.length - d.cursor;
          return (
            <div key={name} className={`sim-card ${!d.online ? "is-off" : job ? "is-warn" : "is-ok"}`}>
              <span className="sim-card-head"><b style={{ textTransform: "capitalize" }}>{name}</b><span className={`sim-tag ${!d.online ? "is-bad" : "is-ok"}`}>{d.online ? `${BW[name]} MB/s` : "offline"}</span></span>
              {job ? (
                <span className="sim-bar"><span style={{ width: `${pct}%` }} /><em>{job.commitAt ? `committing ${job.path}` : `${job.path}: ${fmt(Math.min(job.sentMB, job.neededMB))} / ${fmt(job.neededMB)}`}</em></span>
              ) : (
                <span className="small muted">{d.jobs.length ? `${d.jobs.length} edits queued` : "nothing to upload"}</span>
              )}
              <span className="small muted">cursor seq {d.cursor}{behind > 0 && d.online ? ` · ${behind} change${behind === 1 ? "" : "s"} to fetch` : ""}{d.jobs.length > 1 ? ` · ${d.jobs.length - 1} more queued` : ""}</span>
            </div>
          );
        })}
      </div>
      <div className="sim-label">Files (server)</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>path</th><th>rev</th><th>size</th><th>by</th><th>laptop · phone · tablet</th></tr></thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.path} className={f.path.includes("conflicted") ? "is-warn" : ""}>
                <td className="sim-mono">{f.path}</td><td>{f.rev}</td><td>{fmt(f.content.length)}</td><td>{f.by}</td>
                <td>{DEVS.map((d) => (s.devs[d].local.get(f.path) === f.rev ? "✓" : "…")).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
