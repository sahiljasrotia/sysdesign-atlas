"use client";

import { ReactNode, useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Three people edit one document. 1 tick = 100 ms. Ana types lowercase, Ben UPPERCASE, Cy digits, so you can
   see whose characters end up where. Edits travel over the network (Ana 100 ms, Ben 200 ms, Cy 300 ms one way)
   to the document's session server, which orders them. Sync modes:
   - OT: each op carries the revision it was based on; the server transforms it against ops it hasn't seen and
     broadcasts; clients transform incoming ops against their own unacknowledged ones (one batch in flight).
   - no transform: same messages, positions applied as-is.
   - whole-document saves: each client autosaves its full text; last write wins.
   - CRDT (RGA): every character has a unique id; inserts reference the id to their left; deletes leave tombstones.
   Everyone types for 1 s and pauses for 1 s; at the end of each pause the copies are compared. */

const N = 3, LAT = [1, 2, 3], NAMES = ["Ana", "Ben", "Cy"];
const PHRASES = ["ship the beta on friday. ", "RISKS: LATENCY AND COST. ", "2026 03 42 1337 "];
const COLORS = ["var(--accent)", "var(--warn, #d97706)", "var(--ok)"];
const INIT = "• \n• \n• ";
const START_CUR = [2, 5, 8];
const HIST_OPS = 1_200_000, SNAP_EVERY = 500, OWNER_CAP = 1000, VIEWERS = 5000;

type Op = { t: "ins"; p: number; c: string; s: number } | { t: "del"; p: number; s: number } | { t: "nop"; s: number };
type COp = { t: "cins"; id: string; ts: number; s: number; c: string; ref: string | null } | { t: "cdel"; id: string };
interface El { id: string; ts: number; s: number; c: string; del: boolean }
interface CDoc { els: El[]; clock: number }

type Msg =
  | { kind: "ops"; from: number; ops: Op[]; base: number; cur: number }
  | { kind: "bcast"; ops: Op[]; rev: number; site: number; cur: number; raw: number }
  | { kind: "save"; from: number; text: string; base: number; edits: number }
  | { kind: "full"; text: string; version: number; site: number }
  | { kind: "cops"; from: number; ops: COp[] };
interface Env { at: number; to: number; msg: Msg } // to: -1 = server

interface Client {
  text: string; rev: number; inflight: Op[] | null; buffer: Op[]; sentAt: number; cursor: number; online: boolean; mailbox: Msg[];
  unsaved: number; idle: boolean; base: number; doc: CDoc; out: COp[]; anchor: string | null; view: number[]; echo: number; phrase: number;
}

interface St {
  tick: number; log: LogLine[]; seed: number;
  mode: "ot" | "naive" | "lww" | "crdt"; durable: "sync" | "async"; presence: "ephemeral" | "db"; snapshots: boolean; fanout: "direct" | "pubsub"; viewers: boolean;
  clients: Client[]; net: Env[];
  server: { text: string; hist: { ops: Op[]; site: number }[]; durable: number; version: number; saves: { v: number; site: number; edits: number }[]; doc: CDoc; down: number; backlog: number };
  lost: number; sends: number[]; check: { t: number; same: boolean; versions: number; curErr: number | null } | null; msgsTick: number;
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };

/* ── OT ── */
const apply = (text: string, op: Op) => {
  if (op.t === "ins") { const p = Math.min(Math.max(0, op.p), text.length); return text.slice(0, p) + op.c + text.slice(p); }
  if (op.t === "del") return op.p >= 0 && op.p < text.length ? text.slice(0, op.p) + text.slice(op.p + 1) : text;
  return text;
};
function T(a: Op, b: Op): Op {
  if (a.t === "nop" || b.t === "nop") return a;
  if (a.t === "ins") {
    if (b.t === "ins") return a.p < b.p || (a.p === b.p && a.s < b.s) ? a : { ...a, p: a.p + 1 };
    return a.p <= b.p ? a : { ...a, p: a.p - 1 };
  }
  if (b.t === "ins") return a.p < b.p ? a : { ...a, p: a.p + 1 };
  if (a.p < b.p) return a;
  if (a.p > b.p) return { ...a, p: a.p - 1 };
  return { t: "nop", s: a.s };
}
function xf1(a: Op, bs: Op[]): [Op, Op[]] { const out: Op[] = []; for (const b of bs) { const a2 = T(a, b), b2 = T(b, a); a = a2; out.push(b2); } return [a, out]; }
function xf(as: Op[], bs: Op[]): [Op[], Op[]] { const res: Op[] = []; let cur = bs; for (const a of as) { const [a2, c2] = xf1(a, cur); res.push(a2); cur = c2; } return [res, cur]; }
const shiftCur = (cur: number, op: Op) => (op.t === "ins" && op.p < cur ? cur + 1 : op.t === "del" && op.p < cur ? cur - 1 : cur);
const curAfter = (ops: Op[], fallback: number) => { for (let i = ops.length - 1; i >= 0; i--) { const o = ops[i]; if (o.t === "ins") return o.p + 1; if (o.t === "del") return o.p; } return fallback; };

/* ── CRDT (RGA) ── */
const visible = (d: CDoc) => d.els.filter((e) => !e.del).map((e) => e.c).join("");
function integrate(d: CDoc, op: COp) {
  if (op.t === "cdel") { const e = d.els.find((x) => x.id === op.id); if (e) e.del = true; return; }
  if (d.els.some((e) => e.id === op.id)) return;
  let i = op.ref ? d.els.findIndex((e) => e.id === op.ref) + 1 : 0;
  if (op.ref && i === 0) i = d.els.length;
  while (i < d.els.length && (d.els[i].ts > op.ts || (d.els[i].ts === op.ts && d.els[i].s > op.s))) i++;
  d.els.splice(i, 0, { id: op.id, ts: op.ts, s: op.s, c: op.c, del: false });
  d.clock = Math.max(d.clock, op.ts);
}
const visIds = (d: CDoc) => d.els.filter((e) => !e.del).map((e) => e.id);
// visible position just after the anchor element (which may itself be deleted)
const visPos = (d: CDoc, anchor: string | null) => { if (!anchor) return 0; const k = d.els.findIndex((e) => e.id === anchor); let n = 0; for (let j = 0; j <= k; j++) if (!d.els[j].del) n++; return k < 0 ? 0 : n; };
const initDoc = (): CDoc => ({ els: [...INIT].map((c, i) => ({ id: `0:${i + 1}`, ts: 0, s: -1, c, del: false })), clock: 0 });
const cloneDoc = (d: CDoc): CDoc => ({ els: d.els.map((e) => ({ ...e })), clock: d.clock });

function newClient(i: number): Client {
  const doc = initDoc();
  return { text: INIT, rev: 0, inflight: null, buffer: [], sentAt: 0, cursor: START_CUR[i], online: true, mailbox: [], unsaved: 0, idle: false, base: 0, doc, out: [], anchor: visIds(doc)[START_CUR[i] - 1], view: [...START_CUR], echo: 0, phrase: 0 };
}
function init(seed = 5): St {
  return {
    tick: 0, log: [], seed, mode: "ot", durable: "sync", presence: "ephemeral", snapshots: true, fanout: "direct", viewers: false,
    clients: Array.from({ length: N }, (_, i) => newClient(i)), net: [],
    server: { text: INIT, hist: [], durable: 0, version: 0, saves: [], doc: initDoc(), down: 0, backlog: 0 },
    lost: 0, sends: [], check: null, msgsTick: 0, flags: {}, script: [],
  };
}

const textOf = (s: St, c: Client) => (s.mode === "crdt" ? visible(c.doc) : c.text);
const serverText = (s: St) => (s.mode === "crdt" ? visible(s.server.doc) : s.server.text);
const send = (s: St, to: number, msg: Msg, lat: number) => s.net.push({ at: s.tick + lat, to, msg });

function broadcast(s: St, mk: (to: number) => Msg) {
  const recipients = N + (s.viewers ? (s.fanout === "pubsub" ? 1 : VIEWERS) : 0);
  s.server.backlog += recipients; s.msgsTick += recipients;
  const delay = Math.floor(s.server.backlog / OWNER_CAP);
  for (let i = 0; i < N; i++) send(s, i, mk(i), LAT[i] + delay);
}

/* ── server ── */
function onServer(s: St, m: Msg) {
  const sv = s.server;
  if (m.kind === "ops") {
    let ops = m.ops;
    if (s.mode === "ot") { const concurrent = sv.hist.slice(m.base).flatMap((h) => h.ops); ops = xf(ops, concurrent)[0]; if (concurrent.length > 25) emit(s, `${NAMES[m.from]}'s ${ops.length} edits were based on revision ${m.base}; the server transformed them against ${concurrent.length} ops made since, then applied them.`, "ok"); }
    for (const o of ops) sv.text = apply(sv.text, o);
    sv.hist.push({ ops, site: m.from });
    if (s.durable === "sync") sv.durable = sv.hist.length;
    const rev = sv.hist.length, cur = s.mode === "ot" ? curAfter(ops, m.cur) : m.cur;
    broadcast(s, () => ({ kind: "bcast", ops, rev, site: m.from, cur, raw: m.cur }));
  } else if (m.kind === "save") {
    const overwritten = sv.saves.filter((x) => x.v > m.base && x.site !== m.from).reduce((a, x) => a + x.edits, 0);
    if (overwritten) { s.lost += overwritten; emit(s, `${NAMES[m.from]} saved a copy based on version ${m.base}; it replaced version ${sv.version} and wiped ${overwritten} edits others had saved since.`, "bad"); }
    sv.version++; sv.text = m.text; sv.saves.push({ v: sv.version, site: m.from, edits: m.edits });
    const v = sv.version;
    broadcast(s, () => ({ kind: "full", text: m.text, version: v, site: m.from }));
  } else if (m.kind === "cops") {
    for (const o of m.ops) integrate(sv.doc, o);
    s.msgsTick += N - 1;
    for (let i = 0; i < N; i++) if (i !== m.from) send(s, i, m, LAT[i]);
  }
}

/* ── client ── */
function onClient(s: St, i: number, m: Msg) {
  const c = s.clients[i];
  if (m.kind === "bcast") {
    if (m.site === i) { c.inflight = null; c.rev = m.rev; c.echo = (s.tick - c.sentAt) * 100; return; }
    let r = m.ops;
    if (s.mode === "ot") {
      const [r1, inf2] = xf(r, c.inflight ?? []); const [r2, buf2] = xf(r1, c.buffer);
      if (c.inflight) c.inflight = inf2; c.buffer = buf2; r = r2;
    }
    for (const o of r) { c.text = apply(c.text, o); c.cursor = shiftCur(c.cursor, o); }
    c.rev = m.rev;
    if (s.presence === "ephemeral") {
      for (let u = 0; u < N; u++) if (u !== i && u !== m.site) for (const o of r) c.view[u] = shiftCur(c.view[u], o);
      c.view[m.site] = curAfter(r, c.view[m.site]);
    } else c.view[m.site] = m.raw;
  } else if (m.kind === "full") {
    if (m.site === i) { c.base = m.version; return; }
    if (c.unsaved) { s.lost += c.unsaved; emit(s, `${NAMES[i]} received ${NAMES[m.site]}'s saved copy: it replaced ${NAMES[i]}'s screen and ${c.unsaved} unsaved keystrokes vanished.`, "bad"); c.unsaved = 0; }
    c.text = m.text; c.base = m.version; c.cursor = Math.min(c.cursor, c.text.length);
  } else if (m.kind === "cops") {
    for (const o of m.ops) integrate(c.doc, o);
  }
}

function type(s: St, i: number) {
  const c = s.clients[i];
  const del = rnd(s) < 0.12;
  if (s.mode === "crdt") {
    const ids = visIds(c.doc); const p = visPos(c.doc, c.anchor);
    if (del && p > 0) { const op: COp = { t: "cdel", id: ids[p - 1] }; integrate(c.doc, op); c.out.push(op); c.anchor = p >= 2 ? ids[p - 2] : null; c.phrase = Math.max(0, c.phrase - 1); return; }
    const ch = PHRASES[i][c.phrase++ % PHRASES[i].length], ts = c.doc.clock + 1;
    const op: COp = { t: "cins", id: `${i}:${ts}:${s.tick}`, ts, s: i, c: ch, ref: p ? ids[p - 1] : null };
    integrate(c.doc, op); c.out.push(op); c.anchor = op.id; return;
  }
  const len = c.text.length; c.cursor = Math.min(c.cursor, len);
  let op: Op;
  if (del && c.cursor > 0) { op = { t: "del", p: c.cursor - 1, s: i }; c.cursor--; c.phrase = Math.max(0, c.phrase - 1); }
  else { op = { t: "ins", p: c.cursor, c: PHRASES[i][c.phrase++ % PHRASES[i].length], s: i }; c.cursor++; }
  c.text = apply(c.text, op);
  if (s.presence === "ephemeral") for (let u = 0; u < N; u++) if (u !== i) c.view[u] = shiftCur(c.view[u], op);
  if (s.mode === "lww") c.unsaved++; else c.buffer.push(op);
}

function flush(s: St, i: number) {
  const c = s.clients[i];
  if (!c.online) return;
  if (s.mode === "crdt") { if (c.out.length) { send(s, -1, { kind: "cops", from: i, ops: c.out }, LAT[i]); c.out = []; } return; }
  if (s.mode === "lww") {
    if ((s.tick + i * 2) % 5 === 0 && c.unsaved) { send(s, -1, { kind: "save", from: i, text: c.text, base: c.base, edits: c.unsaved }, LAT[i]); c.unsaved = 0; }
    return;
  }
  if (!c.inflight && c.buffer.length) { c.inflight = c.buffer; c.buffer = []; c.sentAt = s.tick; send(s, -1, { kind: "ops", from: i, ops: c.inflight, base: c.rev, cur: c.cursor }, LAT[i]); }
}

function crash(s: St) {
  const sv = s.server, lostOps = sv.hist.length - sv.durable;
  const lostEdits = sv.hist.slice(sv.durable).reduce((a, h) => a + h.ops.filter((o) => o.t !== "nop").length, 0);
  sv.hist = sv.hist.slice(0, sv.durable);
  sv.text = sv.hist.reduce((t, h) => h.ops.reduce(apply, t), INIT);
  sv.down = 3; s.net = s.net.filter((e) => e.to !== -1 && e.msg.kind !== "bcast");
  s.lost += lostEdits;
  s.clients.forEach((c) => {
    const pending = [...(c.inflight ?? []), ...c.buffer];
    c.text = sv.text; c.rev = sv.hist.length; c.inflight = null; c.cursor = Math.min(c.cursor, c.text.length);
    c.buffer = pending.map((o) => (o.t === "nop" ? o : { ...o, p: Math.min(o.p, c.text.length) }));
    for (const o of c.buffer) c.text = apply(c.text, o);
  });
  emit(s, lostOps
    ? `Session server crashed. A new owner loaded the snapshot + op log: the last ${lostOps} batches (${lostEdits} edits) were acknowledged but never written, so they're gone from everyone's screen after the reload.`
    : `Session server crashed. A new owner took the lease and replayed the op log: every acknowledged edit was already durable, so nothing was lost; clients resent their unacknowledged edits.`, lostOps ? "bad" : "ok");
}

function step(s: St) {
  s.tick++; s.msgsTick = 0;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const sv = s.server;
  sv.backlog = Math.max(0, sv.backlog - OWNER_CAP);

  // deliver due messages in order
  const due = s.net.filter((e) => e.at <= s.tick); s.net = s.net.filter((e) => e.at > s.tick);
  for (const e of due) {
    if (e.to === -1) { if (sv.down > 0) { e.at = s.tick + 1; s.net.push(e); } else onServer(s, e.msg); }
    else if (!s.clients[e.to].online) s.clients[e.to].mailbox.push(e.msg);
    else onClient(s, e.to, e.msg);
  }
  if (sv.down > 0) sv.down--;
  s.clients.forEach((c, i) => { if (c.online && c.mailbox.length) { const mb = c.mailbox; c.mailbox = []; mb.forEach((m) => onClient(s, i, m)); } });

  // typing: 1 s on, 1 s off
  if (s.tick % 20 < 10) s.clients.forEach((c, i) => { if (rnd(s) < 0.85 && !c.idle) type(s, i); });
  s.clients.forEach((_, i) => flush(s, i));
  if (s.durable === "async" && s.tick % 10 === 0) sv.durable = sv.hist.length;

  // compare copies at the end of each pause
  if (s.tick % 20 === 19) {
    const idle = !s.net.length && s.clients.every((c) => c.online && !c.inflight && !c.buffer.length && !c.out.length && !c.unsaved);
    if (idle) {
      const texts = [...s.clients.map((c) => textOf(s, c)), serverText(s)];
      const versions = new Set(texts).size;
      let curErr: number | null = null;
      if (s.mode === "ot") { let e = 0, n = 0; s.clients.forEach((c, i) => s.clients.forEach((u, j) => { if (i !== j) { e += Math.abs(c.view[j] - u.cursor); n++; } })); curErr = e / n; }
      s.check = { t: s.tick, same: versions === 1, versions, curErr };
      if (versions > 1) once(s, `div-${s.mode}`, s.mode === "naive"
        ? `Positions applied without transforming: "insert at 12" meant different places on different screens. After the pause there are ${versions} different versions of the document, and they will never converge on their own.`
        : `The copies differ after the pause: ${versions} versions.`, "bad");
      if (curErr !== null && curErr > 2) once(s, "cur", `Cursors stored as raw positions in the database and never adjusted: other people's carets now sit ${curErr.toFixed(0)} characters away from where those people are actually typing.`, "bad");
    }
  }
  s.sends.push(s.msgsTick); if (s.sends.length > 20) s.sends.shift();
  if (s.viewers && s.fanout === "direct" && sv.backlog > 3 * OWNER_CAP) once(s, "fan", `${VIEWERS.toLocaleString()} viewers opened the doc. The session server sends every edit to each of them itself (5,003 messages per edit) and can push ~10K messages/s: its send queue grows, and even the editors wait seconds for their own acknowledgements.`, "bad");
}

// everyone re-announces their cursor (as on reconnect)
const resyncPresence = (x: St) => x.clients.forEach((c) => { c.view = x.clients.map((u) => u.cursor); });

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const reload = (x: St) => { x.clients = Array.from({ length: N }, (_, i) => newClient(i)); x.server = { ...x.server, text: INIT, hist: [], durable: 0, version: 0, saves: [], doc: initDoc() }; x.net = []; };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Three people, one paragraph",
    watch: "Ana, Ben and Cy type at the same time (lowercase, UPPERCASE, digits). Each edit is applied locally at once, sent with the revision it was based on, transformed by the session server against anything newer, and broadcast. After each pause all four copies are identical and every keystroke survived.",
    lesson: "One server orders the ops for a document; OT makes concurrent positions line up.",
    setup: () => {},
  },
  {
    id: "lww", tag: "gotcha", title: "Saving the whole document",
    watch: "Each editor autosaves the full text every 500 ms and the server keeps the last save. Saves based on an older version wipe out others' edits, and incoming saves replace the screen under people's fingers. At t60 the editor switches to sending individual operations (OT).",
    lesson: "Send operations, not documents; whole-document writes lose concurrent edits.",
    setup: (s) => { s.mode = "lww"; at(s, 60, (x) => { reload(x); x.mode = "ot"; emit(x, "Switched to operation-based sync with OT (everyone reloads the document).", "ok"); }); },
  },
  {
    id: "naive", tag: "gotcha", title: "Operations without transformation",
    watch: "Edits are sent as \"insert 'x' at position 12\" and applied as-is everywhere. When two people edit concurrently, position 12 means different places on different screens: after the first pause the copies already differ, and they never come back together. At t60 everyone reloads and OT is turned on.",
    lesson: "Concurrent positional ops must be transformed (OT) or replaced with position-free ids (CRDT).",
    setup: (s) => { s.mode = "naive"; at(s, 60, (x) => { reload(x); x.mode = "ot"; emit(x, "Reloaded; ops are now transformed (OT).", "ok"); }); },
  },
  {
    id: "offline", tag: "failure", title: "Editing offline on a train",
    watch: "Ben loses his connection at t5 and keeps typing for 3 seconds; his edits queue up locally. Meanwhile Ana and Cy make dozens of changes. At t35 Ben reconnects: the ops he missed arrive, his queued edits are transformed against them and sent as one batch. Everyone converges and no keystroke is lost.",
    lesson: "Each op records its base revision; the server transforms late batches against the history since then.",
    setup: (s) => { at(s, 5, (x) => { x.clients[1].online = false; emit(x, "Ben goes offline (tunnel). He keeps typing.", "warn"); }); at(s, 35, (x) => { const b = x.clients[1]; emit(x, `Ben is back online. ${b.mailbox.reduce((a, m) => a + (m.kind === "bcast" ? m.ops.length : 0), 0)} ops he missed arrive first; his ${b.buffer.length + (b.inflight?.length ?? 0)} queued edits are transformed against them, then sent with the new revision.`, "ok"); b.online = true; }); },
  },
  {
    id: "crdt", tag: "scale", title: "The same thing with a CRDT",
    watch: "Every character gets a unique id and an insert says \"after character X\", so no transformation is needed: ops merge in any order. Ben goes offline from t5 to t35 again and still converges. The price is metadata: ids and tombstones for deleted characters, many bytes per visible character. At t60 the document is compacted (tombstones dropped) once everyone has seen every op.",
    lesson: "CRDTs trade coordination for metadata; plan for garbage collection.",
    setup: (s) => {
      s.mode = "crdt";
      at(s, 5, (x) => { x.clients[1].online = false; emit(x, "Ben goes offline. He keeps typing.", "warn"); });
      at(s, 35, (x) => { x.clients[1].online = true; emit(x, `Ben is back online with ${x.clients[1].out.length} queued ops; they merge without transformation.`, "ok"); });
      at(s, 60, (x) => { [x.server.doc, ...x.clients.map((c) => c.doc)].forEach((d) => { d.els = d.els.filter((e) => !e.del); }); emit(x, "Compaction: every replica has seen every op, so tombstones are removed from the snapshot.", "ok"); });
    },
  },
  {
    id: "crash", tag: "durability", title: "The session server crashes",
    watch: "The server acknowledges edits as soon as they're in memory and writes the op log every second. At t29 it crashes; the new owner loads the snapshot + log, and the last second of acknowledged edits is gone from everyone's screen. At t40 it appends to the log before acknowledging; the crash at t66 loses nothing.",
    lesson: "Append to a durable op log before you acknowledge; recover from snapshot + log.",
    setup: (s) => {
      s.durable = "async";
      at(s, 29, crash);
      at(s, 40, (x) => { x.durable = "sync"; x.server.durable = x.server.hist.length; emit(x, "Ops are now appended to the durable log before the ack.", "ok"); });
      at(s, 66, crash);
    },
  },
  {
    id: "presence", tag: "gotcha", title: "Cursors in the database",
    watch: "Cy is reading (cursor parked on the last line) while Ana and Ben type above. Each keystroke writes the typist's cursor position to the database, and other clients show it as a raw number. Text inserted above Cy moves where Cy really is, so Cy's caret on the others' screens drifts away from where Cy really is, and at scale that's millions of writes per second for data nobody needs tomorrow. At t40 presence becomes ephemeral: sent through the session server with the ops, transformed like them, never stored.",
    lesson: "Presence is ephemeral state: send it, transform it, don't persist it.",
    setup: (s) => { s.presence = "db"; s.clients[2].idle = true; at(s, 40, (x) => { x.presence = "ephemeral"; resyncPresence(x); emit(x, "Presence is now ephemeral (with the ops, transformed, not stored).", "ok"); }); },
  },
  {
    id: "hot", tag: "scale", title: "5,000 people open the all-hands doc",
    watch: "At t10, 5,000 viewers open the document during an all-hands. The session server sends every op to every viewer itself; its send queue grows, and Ana, Ben and Cy wait seconds for their own edits to be acknowledged. At t40 viewers are served by a pub/sub fan-out tier: the server publishes each op once.",
    lesson: "Keep the per-document owner for ordering; fan out to read-only viewers through a separate tier.",
    setup: (s) => { at(s, 10, (x) => { x.viewers = true; emit(x, "5,000 viewers joined.", "warn"); }); at(s, 40, (x) => { x.fanout = "pubsub"; emit(x, "Viewers moved to a pub/sub fan-out tier.", "ok"); }); },
  },
  {
    id: "snap", tag: "durability", title: "Opening a three-year-old document",
    watch: "The document has 1.2M operations in its log and no snapshots: everyone who opens it replays the whole history first. At t20 the server snapshots every 500 ops; opening means loading the latest snapshot plus a short tail.",
    lesson: "Snapshot + tail of the log; compact old history into versions.",
    setup: (s) => {
      s.snapshots = false;
      for (const t of [6, 14, 26, 34]) at(s, t, (x) => { emit(x, `Dana opens the doc: ${x.snapshots ? `loads the latest snapshot and ${(x.server.hist.length % SNAP_EVERY)} ops: 45 ms` : `replays ${(HIST_OPS + x.server.hist.length).toLocaleString()} ops: ${((HIST_OPS + x.server.hist.length) * 2 / 1000 / 1000).toFixed(1)} s`}.`, x.snapshots ? "ok" : "bad"); });
      at(s, 20, (x) => { x.snapshots = true; emit(x, "Snapshots every 500 ops (old ops archived as version history).", "ok"); });
    },
  },
];

export function CollabPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "Ana (lowercase), Ben (UPPERCASE) and Cy (digits) share one document. They type for 1 s, pause for 1 s; copies are compared after each pause.", "ok");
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
    Object.assign(n, { mode: o.mode, durable: o.durable, presence: o.presence, snapshots: o.snapshots, fanout: o.fanout, viewers: o.viewers });
    hello(n); ref.current = n; setActive(null); force();
  };

  const echo = Math.max(...s.clients.map((c) => (c.inflight ? Math.max(c.echo, (s.tick - c.sentAt) * 100) : c.echo)));
  const meta = s.mode === "crdt" ? (() => { const d = s.server.doc, vis = d.els.filter((e) => !e.del).length || 1; return (d.els.length * 17) / vis; })() : 1;
  const open = s.snapshots ? 45 : ((HIST_OPS + s.server.hist.length) * 2) / 1000;
  const typing = s.tick % 20 < 10 ? s.clients.filter((c) => c.online).length : 0;
  const metrics: Metric[] = [
    { label: "copies identical after last pause", value: s.check ? (s.check.same ? "✓ 4 of 4" : `✗ ${s.check.versions} versions`) : "—", tone: s.check && !s.check.same ? "bad" : "ok" },
    { label: "edits lost", value: s.lost, tone: s.lost ? "bad" : "ok" },
    { label: "own edit acknowledged after", value: s.mode === "ot" || s.mode === "naive" ? `${echo} ms` : "—", tone: echo > 1000 ? "bad" : "ok" },
    { label: "others' cursors off by", value: s.check?.curErr != null ? `${s.check.curErr.toFixed(1)} chars` : "—", tone: (s.check?.curErr ?? 0) > 2 ? "bad" : "ok" },
    { label: "presence DB writes (2M open docs)", value: s.presence === "db" ? `${((typing * 8.5 * 2e6) / 1e6).toFixed(0)}M/s` : "0", tone: s.presence === "db" ? "bad" : "ok" },
    { label: "session server sends", value: `${Math.round(s.sends.length ? (s.sends.reduce((a, b) => a + b, 0) / s.sends.length) * 10 : 0).toLocaleString()}/s`, tone: s.server.backlog > OWNER_CAP ? "bad" : "ok" },
    { label: "stored per visible char", value: s.mode === "crdt" ? `${meta.toFixed(1)} B (${s.server.doc.els.filter((e) => e.del).length} tombstones)` : "1 B", tone: meta > 30 ? "bad" : meta > 1 ? "accent" : "ok" },
    { label: "time to open the doc", value: open >= 1000 ? `${(open / 1000).toFixed(1)} s` : `${Math.round(open)} ms`, tone: open > 500 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Sync">
        <Seg value={s.mode} options={[["ot", "OT"], ["crdt", "CRDT"], ["naive", "no transform"], ["lww", "save whole doc"]]} onChange={(v) => act((x) => { reload(x); x.mode = v; emit(x, `Everyone reloads; sync mode: ${v}.`, "info"); })} />
        <Seg value={s.durable} options={[["sync", "log, then ack"], ["async", "ack, log later"]]} onChange={(v) => act((x) => { x.durable = v; })} />
        <Toggle on={s.snapshots} label="Snapshots every 500 ops" onChange={(v) => act((x) => { x.snapshots = v; })} />
      </G>
      <G title="People">
        {s.clients.map((c, i) => <Toggle key={i} on={c.online} label={`${NAMES[i]} online`} onChange={(v) => act((x) => { x.clients[i].online = v; })} />)}
        <Seg value={s.presence} options={[["ephemeral", "cursors: ephemeral"], ["db", "cursors: in DB"]]} onChange={(v) => act((x) => { x.presence = v; if (v === "ephemeral") resyncPresence(x); })} />
        <Toggle on={s.viewers} label="5,000 viewers" onChange={(v) => act((x) => { x.viewers = v; })} />
        <Seg value={s.fanout} options={[["direct", "server sends to all"], ["pubsub", "pub/sub fan-out"]]} onChange={(v) => act((x) => { x.fanout = v; })} />
        <button className="btn btn-sm" onClick={() => act(crash)} disabled={s.mode !== "ot"}>Crash the session server</button>
      </G>
    </>
  );

  const render = (text: string, carets: { at: number; who: number; own: boolean }[]) => {
    const out: ReactNode[] = [];
    const caretAt = (p: number) => carets.filter((c) => c.at === p).map((c) => (
      <span key={`c${c.who}-${p}`} style={{ borderLeft: `2px solid ${COLORS[c.who]}`, marginLeft: -1, marginRight: -1, opacity: c.own ? 1 : 0.7 }} title={NAMES[c.who]} />
    ));
    [...text].forEach((ch, k) => {
      out.push(...caretAt(k));
      const who = /[a-z]/.test(ch) ? 0 : /[A-Z]/.test(ch) ? 1 : /[0-9]/.test(ch) ? 2 : -1;
      out.push(<span key={k} style={{ color: who >= 0 ? COLORS[who] : undefined }}>{ch}</span>);
    });
    out.push(...caretAt(text.length));
    return <div className="sim-mono" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 12, lineHeight: 1.5, minHeight: 66 }}>{out}</div>;
  };

  return (
    <Shell name="collab" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{(s.tick / 10).toFixed(1)} s</b></span>
        <span><em>phase</em><b>{s.tick % 20 < 10 ? "typing" : "paused"}</b></span>
        <span><em>sync</em><b>{{ ot: "OT via session server", crdt: "CRDT (RGA)", naive: "ops, no transform", lww: "whole-doc saves" }[s.mode]}</b></span>
        <span><em>server</em><b>{s.server.down ? "recovering" : s.mode === "lww" ? `version ${s.server.version}` : s.mode === "crdt" ? `${s.server.doc.els.length} elements` : `rev ${s.server.hist.length}`}</b></span>
        <span><em>last check</em><b>{s.check ? `${(s.check.t / 10).toFixed(1)} s: ${s.check.same ? "identical" : `${s.check.versions} versions`}` : "—"}</b></span>
      </div>
      <div className="sim-grid cols-2">
        {s.clients.map((c, i) => {
          const queued = s.mode === "crdt" ? c.out.length : s.mode === "lww" ? c.unsaved : c.buffer.length + (c.inflight?.length ?? 0);
          const t = textOf(s, c);
          const own = s.mode === "crdt" ? visPos(c.doc, c.anchor) : c.cursor;
          const carets = [{ at: Math.min(own, t.length), who: i, own: true }, ...(s.mode === "crdt" ? [] : c.view.map((v, u) => ({ at: Math.max(0, Math.min(v, t.length)), who: u, own: false })).filter((x) => x.who !== i))];
          return (
            <div key={i} className={`sim-card ${c.online ? "" : "is-off"}`} style={{ display: "block" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                <span className="small strong" style={{ color: COLORS[i] }}>{NAMES[i]} · {LAT[i] * 100} ms</span>
                <span className="small muted">{c.online ? "" : "offline · "}{queued ? `${queued} unsent` : s.mode === "ot" || s.mode === "naive" ? `rev ${c.rev}` : "synced"}</span>
              </div>
              {render(t, carets)}
            </div>
          );
        })}
        <div className={`sim-card ${s.server.down ? "is-down" : ""}`} style={{ display: "block" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
            <span className="small strong">Session server</span>
            <span className="small muted">{s.mode === "ot" || s.mode === "naive" ? `log ${s.server.durable}/${s.server.hist.length} durable` : ""}</span>
          </div>
          {render(serverText(s), [])}
        </div>
      </div>
    </Shell>
  );
}
