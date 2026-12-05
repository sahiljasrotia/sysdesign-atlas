"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Real-time chat: WebSocket gateways, a session registry, per-conversation sequence numbers,
   acks + retries + dedupe, push for offline devices, sync from lastSeq, gateway crashes and
   reconnect storms. Everything is deterministic so scenarios replay the same way. */

type ConvId = "dm" | "team";
type User = "Alice" | "Bob" | "Carol";
interface Msg { conv: ConvId; seq: number; cid: string; from: User; dev: string; body: string; ts: number; replyTo?: string; deliv: Set<string>; dup?: boolean }
interface Out { cid: string; conv: ConvId; body: string; ts: number; replyTo?: string; lastTry: number; tries: number }
interface Dev { id: string; user: User; label: string; gw: number; online: boolean; want: boolean; reconnectAt: number; have: Record<ConvId, Map<number, Msg>>; outbox: Out[]; skew: number; n: number; pushes: number }
interface Gw { name: string; up: boolean; bulk: number; offered: number; overloaded: boolean }
type Pkt =
  | { at: number; kind: "send"; dev: string; gw: number; out: Out }
  | { at: number; kind: "ack"; dev: string; gw: number; cid: string; msg: Msg }
  | { at: number; kind: "deliver"; dev: string; gw: number; msg: Msg }
  | { at: number; kind: "dack"; dev: string; msg: Msg }
  | { at: number; kind: "sync"; dev: string; gw: number };
interface St {
  tick: number; log: LogLine[];
  devs: Dev[]; gws: Gw[];
  reg: Map<string, { gw: number; exp: number }>;
  convs: Record<ConvId, { members: User[]; seq: number; msgs: Msg[] }>;
  cmid: Map<string, Msg>;
  pkts: Pkt[];
  dedupe: boolean; order: "server" | "client"; sync: boolean; ttl: number; jitter: boolean; chatter: number; retryAfter: number;
  dropAcks: number; dropDeliver: number;
  storm: { at: number; n: number }[]; stormQuiet?: boolean;
  stats: { stored: number; dups: number; caught: number; pushes: number; lost: number; filled: number; retries: number; rejected: number; peak: number; fanout: number };
  script: { at: number; run: (s: St) => void }[];
  view: ConvId;
  lastFan: string;
}

const CAP = 20_000; // TLS handshakes a gateway can absorb per tick
const BODIES = ["hey!", "standup in 5", "PR is up", "can you review?", "deploy done", "on my way", "👍", "sounds good", "pushed the fix", "brb", "ok", "nice"];
const CONVS: Record<ConvId, User[]> = { dm: ["Alice", "Bob"], team: ["Alice", "Bob", "Carol"] };
const ROTATION: [string, ConvId][] = [["a-phone", "dm"], ["b-phone", "dm"], ["c-phone", "team"], ["a-laptop", "team"], ["b-laptop", "team"], ["a-phone", "team"], ["b-phone", "dm"]];
const fmt = (n: number) => n.toLocaleString("en-US");
const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const dev = (s: St, id: string) => s.devs.find((d) => d.id === id)!;
const memberDevs = (s: St, c: ConvId) => s.devs.filter((d) => s.convs[c].members.includes(d.user));
const contiguous = (d: Dev, c: ConvId) => { let n = 0; while (d.have[c].has(n + 1)) n++; return n; };

function init(): St {
  const mk = (id: string, user: User, label: string, gw: number): Dev => ({ id, user, label, gw, online: true, want: true, reconnectAt: 0, have: { dm: new Map(), team: new Map() }, outbox: [], skew: 0, n: 0, pushes: 0 });
  return {
    tick: 0, log: [],
    devs: [mk("a-phone", "Alice", "Alice · phone", 0), mk("a-laptop", "Alice", "Alice · laptop", 2), mk("b-phone", "Bob", "Bob · phone", 1), mk("b-laptop", "Bob", "Bob · laptop", 1), mk("c-phone", "Carol", "Carol · phone", 2)],
    gws: [{ name: "G1", up: true, bulk: 120_000, offered: 0, overloaded: false }, { name: "G2", up: true, bulk: 90_000, offered: 0, overloaded: false }, { name: "G3", up: true, bulk: 90_000, offered: 0, overloaded: false }],
    reg: new Map(),
    convs: { dm: { members: CONVS.dm, seq: 0, msgs: [] }, team: { members: CONVS.team, seq: 0, msgs: [] } },
    cmid: new Map(), pkts: [],
    dedupe: true, order: "server", sync: true, ttl: 4, jitter: true, chatter: 3, retryAfter: 4,
    dropAcks: 0, dropDeliver: 0, storm: [],
    stats: { stored: 0, dups: 0, caught: 0, pushes: 0, lost: 0, filled: 0, retries: 0, rejected: 0, peak: 0, fanout: 0 },
    script: [], view: "dm", lastFan: "",
  };
}

function boot(s: St) {
  s.devs.forEach((d) => { if (d.online) s.reg.set(d.id, { gw: d.gw, exp: s.tick + s.ttl }); });
  if (!s.log.length) emit(s, "Five devices hold WebSockets to three gateways. The session registry maps each device to its gateway.", "ok");
}

/* ── client side ── */
function send(s: St, id: string, conv: ConvId, body: string, replyTo?: string): string {
  const d = dev(s, id);
  d.n++;
  const out: Out = { cid: `${id}#${d.n}`, conv, body, ts: s.tick + d.skew, replyTo, lastTry: s.tick, tries: 1 };
  d.outbox.push(out);
  if (d.online) s.pkts.push({ at: s.tick + 1, kind: "send", dev: id, gw: d.gw, out });
  else emit(s, `${d.label} is offline: "${body}" waits in its local outbox.`, "warn");
  return out.cid;
}

function receive(s: St, d: Dev, m: Msg, how: "live" | "sync") {
  const have = d.have[m.conv];
  if (have.has(m.seq)) { if (how === "live") emit(s, `${d.label} already has ${m.conv} seq ${m.seq}: duplicate push ignored.`); return false; }
  const last = contiguous(d, m.conv);
  have.set(m.seq, m);
  m.deliv.add(d.id);
  s.pkts.push({ at: s.tick + 1, kind: "dack", dev: d.id, msg: m });
  if (how === "live" && m.seq > last + 1) {
    if (s.sync) {
      emit(s, `${d.label} got ${m.conv} seq ${m.seq} but its last was ${last}: gap detected, fetching ${last + 1}–${m.seq - 1}.`, "warn");
      s.pkts.push({ at: s.tick + 1, kind: "sync", dev: d.id, gw: d.gw });
    } else {
      const miss: number[] = [];
      for (let q = 1; q < m.seq; q++) if (!have.has(q)) miss.push(q);
      emit(s, `${d.label} got ${m.conv} seq ${m.seq} but is still missing seq ${miss.join(", ")}, and gap sync is OFF.`, "bad");
    }
  }
  return true;
}

function connect(s: St, d: Dev, gw: number) {
  d.online = true; d.gw = gw;
  s.reg.set(d.id, { gw, exp: s.tick + s.ttl });
  emit(s, `${d.label} connected to ${s.gws[gw].name} and registered (${d.id} → ${s.gws[gw].name}).`, "ok");
  if (s.sync) s.pkts.push({ at: s.tick + 1, kind: "sync", dev: d.id, gw });
  d.outbox.forEach((o) => { o.lastTry = s.tick; s.pkts.push({ at: s.tick + 1, kind: "send", dev: d.id, gw, out: o }); });
  if (d.outbox.length) emit(s, `${d.label} flushes ${d.outbox.length} queued message(s) from its outbox, oldest first.`);
}

function goOffline(s: St, d: Dev, why: string) {
  d.online = false;
  emit(s, `${d.label} ${why}. Its registry entry stays until the TTL runs out (no clean goodbye).`, "warn");
}

/* ── server side ── */
function onSend(s: St, d: Dev, o: Out) {
  const c = s.convs[o.conv];
  const prior = s.cmid.get(o.cid);
  let m: Msg;
  if (prior && s.dedupe) {
    s.stats.caught++;
    emit(s, `Retry of ${o.cid} recognised by clientMsgId: returning the original seq ${prior.seq}, nothing stored twice.`, "ok");
    m = prior;
  } else {
    c.seq++;
    m = { conv: o.conv, seq: c.seq, cid: o.cid, from: d.user, dev: d.id, body: o.body, ts: o.ts, replyTo: o.replyTo, deliv: new Set([d.id]), dup: !!prior };
    c.msgs.push(m);
    s.stats.stored++;
    const fan = fanOut(s, m);
    if (prior) { s.stats.dups++; emit(s, `Retry of ${o.cid} stored AGAIN as ${o.conv} seq ${m.seq} (dedupe is off). Everyone will see "${o.body}" twice.`, "bad"); }
    else { s.cmid.set(o.cid, m); emit(s, `${d.label}: "${o.body}" stored as ${o.conv} seq ${m.seq} → ack to sender (✓). Fan-out: ${fan}.`); }
  }
  if (s.dropAcks > 0) { s.dropAcks--; emit(s, `The ack for ${o.cid} is lost on the way back (mobile network blip). The sender only knows it never got ✓.`, "bad"); return; }
  s.pkts.push({ at: s.tick + 1, kind: "ack", dev: d.id, gw: d.gw, cid: o.cid, msg: m });
}

function fanOut(s: St, m: Msg): string {
  const byGw = new Map<number, string[]>();
  for (const t of memberDevs(s, m.conv)) {
    if (t.id === m.dev) continue;
    const e = s.reg.get(t.id);
    if (!e) {
      s.stats.pushes++; t.pushes++;
      emit(s, `${t.label} has no registry entry → push notification for ${m.conv} seq ${m.seq} (best-effort wake-up).`);
      continue;
    }
    byGw.set(e.gw, [...(byGw.get(e.gw) ?? []), t.id]);
  }
  const parts: string[] = [];
  byGw.forEach((ids, gw) => {
    parts.push(`${s.gws[gw].name} (${ids.length})`);
    ids.forEach((id) => {
      s.stats.fanout++;
      if (s.dropDeliver > 0) { s.dropDeliver--; s.stats.lost++; emit(s, `Live push of seq ${m.seq} to ${dev(s, id).label} dropped in transit.`, "bad"); return; }
      s.pkts.push({ at: s.tick + 1, kind: "deliver", dev: id, gw, msg: m });
    });
  });
  s.lastFan = `${m.conv} seq ${m.seq} → ${parts.join(", ") || "nobody online"}`;
  return parts.length ? parts.join(", ") : "nobody connected";
}

/* ── one tick ── */
function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  storm(s);

  // devices whose gateway died try to reconnect
  for (const d of s.devs) {
    if (d.online || !d.want || d.reconnectAt > s.tick) continue;
    const ups = s.gws.map((g, i) => ({ g, i })).filter((x) => x.g.up);
    if (!ups.length) { d.reconnectAt = s.tick + 1; continue; }
    const pick = ups.sort((a, b) => a.g.bulk - b.g.bulk)[0];
    if (pick.g.overloaded) { d.reconnectAt = s.tick + (s.jitter ? 2 : 1); emit(s, `${d.label}'s reconnect to ${pick.g.name} timed out: gateway swamped by handshakes.`, "warn"); continue; }
    connect(s, d, pick.i);
  }

  // packets due now
  const due = s.pkts.filter((p) => p.at <= s.tick);
  s.pkts = s.pkts.filter((p) => p.at > s.tick);
  for (const p of due) {
    const d = dev(s, p.dev);
    if (p.kind === "send") {
      if (!s.gws[p.gw].up || !d.online || d.gw !== p.gw) { emit(s, `"${p.out.body}" from ${d.label} was lost with ${s.gws[p.gw].name}. Not acked, so the phone will retry.`, "warn"); continue; }
      onSend(s, d, p.out);
    } else if (p.kind === "ack") {
      if (!s.gws[p.gw].up || !d.online || d.gw !== p.gw) continue;
      const i = d.outbox.findIndex((o) => o.cid === p.cid);
      if (i >= 0) d.outbox.splice(i, 1);
      const last = contiguous(d, p.msg.conv);
      d.have[p.msg.conv].set(p.msg.seq, p.msg);
      if (p.msg.seq > last + 1 && s.sync) s.pkts.push({ at: s.tick + 1, kind: "sync", dev: d.id, gw: d.gw });
    } else if (p.kind === "deliver") {
      if (!s.gws[p.gw].up) { s.stats.lost++; emit(s, `Seq ${p.msg.seq} routed to ${s.gws[p.gw].name} (stale registry entry) but it's down: live push lost.`, "bad"); continue; }
      if (!d.online || d.gw !== p.gw) { s.stats.lost++; emit(s, `Seq ${p.msg.seq} reached ${s.gws[p.gw].name} but ${d.label} isn't connected there any more: live push lost.`, "warn"); continue; }
      receive(s, d, p.msg, "live");
    } else if (p.kind === "dack") {
      // delivered receipt reaches the server; sender's devices read it from the message
    } else if (p.kind === "sync") {
      if (!d.online || d.gw !== p.gw || !s.gws[p.gw].up) continue;
      let n = 0;
      (Object.keys(s.convs) as ConvId[]).forEach((c) => {
        if (!s.convs[c].members.includes(d.user)) return;
        const last = contiguous(d, c);
        s.convs[c].msgs.filter((m) => m.seq > last && !d.have[c].has(m.seq)).forEach((m) => { if (receive(s, d, m, "sync")) n++; });
      });
      s.stats.filled += n;
      emit(s, n ? `${d.label} synced after lastSeq and pulled ${n} missed message(s) from the store.` : `${d.label} synced: nothing missed.`, n ? "ok" : "info");
    }
  }

  // heartbeats refresh the registry; stale entries expire
  for (const d of s.devs) if (d.online && s.gws[d.gw].up) s.reg.set(d.id, { gw: d.gw, exp: s.tick + s.ttl });
  s.reg.forEach((e, id) => { if (e.exp <= s.tick) { s.reg.delete(id); emit(s, `Registry entry for ${dev(s, id).label} expired (no heartbeat for ${s.ttl} ticks). New messages go to push.`); } });

  // retries
  for (const d of s.devs) {
    if (!d.online) continue;
    for (const o of d.outbox) {
      if (s.tick - o.lastTry < s.retryAfter) continue;
      o.lastTry = s.tick; o.tries++; s.stats.retries++;
      emit(s, `${d.label}: no ack for "${o.body}" after ${s.retryAfter} ticks → resend with the SAME clientMsgId ${o.cid} (try ${o.tries}).`, "warn");
      s.pkts.push({ at: s.tick + 1, kind: "send", dev: d.id, gw: d.gw, out: o });
    }
  }

  // background chatter
  if (s.chatter && s.tick % s.chatter === 0) {
    const k = s.tick / s.chatter;
    for (let j = 0; j < ROTATION.length; j++) {
      const [id, conv] = ROTATION[(k + j) % ROTATION.length];
      if (dev(s, id).online) { send(s, id, conv, BODIES[s.tick % BODIES.length]); break; }
    }
  }
}

function storm(s: St) {
  s.gws.forEach((g) => { g.offered = 0; g.overloaded = false; });
  const due = s.storm.filter((x) => x.at <= s.tick).reduce((a, x) => a + x.n, 0);
  s.storm = s.storm.filter((x) => x.at > s.tick);
  if (!due) return;
  const ups = s.gws.filter((g) => g.up);
  if (!ups.length) { s.storm.push({ at: s.tick + 1, n: due }); return; }
  let rejected = 0;
  ups.forEach((g) => {
    const offer = Math.round(due / ups.length);
    g.offered = offer;
    s.stats.peak = Math.max(s.stats.peak, offer);
    const ok = offer > CAP ? Math.round(CAP * 0.4) : offer;
    if (offer > CAP) g.overloaded = true;
    g.bulk += ok;
    rejected += offer - ok;
  });
  s.stats.rejected += rejected;
  if (rejected) {
    emit(s, `${fmt(due)} clients tried to reconnect this tick; gateways can take ${fmt(CAP)} each. ${fmt(rejected)} handshakes timed out${s.jitter ? " and back off with random jitter" : " and retry immediately"}.`, "bad");
    if (s.jitter) spread(s, rejected, 2, 8); else s.storm.push({ at: s.tick + 1, n: rejected });
  } else if (!s.storm.length) emit(s, `Last ${fmt(due)} clients reconnected. Every client from the dead gateway is back.`, "ok");
  else if (!s.stormQuiet) { s.stormQuiet = true; emit(s, `${fmt(due)} clients reconnected this tick, under every gateway's limit. The rest arrive over the next few ticks.`, "ok"); }
}
function spread(s: St, n: number, from: number, ticks: number) {
  for (let i = 0; i < ticks; i++) s.storm.push({ at: s.tick + from + i, n: Math.round(n / ticks) });
}

function crashGw(s: St, i: number) {
  const g = s.gws[i];
  if (!g.up) return;
  g.up = false;
  const n = g.bulk;
  g.bulk = 0;
  s.stormQuiet = false;
  emit(s, `Gateway ${g.name} crashed with ${fmt(n)} open connections.`, "bad");
  s.devs.filter((d) => d.online && d.gw === i).forEach((d) => { goOffline(s, d, `lost its socket on ${g.name}`); d.reconnectAt = s.tick + 2; });
  if (s.jitter) spread(s, n, 1, 10); else s.storm.push({ at: s.tick + 1, n });
}
function restartGw(s: St, i: number) { s.gws[i].up = true; emit(s, `Gateway ${s.gws[i].name} is back (empty).`, "ok"); }

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const say = (text: string, kind: LogLine["kind"] = "info") => (s: St) => emit(s, text, kind);
const offline = (id: string) => (s: St) => { const d = dev(s, id); d.want = false; goOffline(s, d, "went offline (airplane mode)"); };
const online = (id: string, gw: number) => (s: St) => { const d = dev(s, id); d.want = true; connect(s, d, gw); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "One message, end to end",
    watch: "Each message goes phone → gateway → chat service (seq++, store) → ack (✓ for the sender) → registry lookup → recipient's gateway → device → delivered receipt (✓✓). The fan-out line shows deliveries batched per gateway.",
    lesson: "The message is safe the moment it's stored with a sequence number; that's when the sender gets ✓. Everything after is a best-effort push.",
    setup: () => {},
  },
  {
    id: "offline", tag: "basics", title: "Bob offline → push → sync",
    watch: "Bob's phone and laptop start offline with no registry entries, so each message to Bob triggers a push notification instead. At t12 his phone connects, syncs everything after its lastSeq, and shows the messages in order. His laptop joins at t18 and does the same.",
    lesson: "Push is just a wake-up call. The real delivery is the sync from lastSeq when the device connects.",
    setup: (s) => {
      s.devs.filter((d) => d.user === "Bob").forEach((d) => { d.online = false; d.want = false; });
      s.view = "team";
      at(s, 12, online("b-phone", 1)); at(s, 18, online("b-laptop", 1));
    },
  },
  {
    id: "outbox", tag: "basics", title: "Sending while offline (outbox)",
    watch: "Alice's phone goes into airplane mode at t3 but she keeps typing. Her messages wait in the local outbox (dashed). At t13 she reconnects: the outbox is flushed in order and the server gives them sequence numbers after what others sent in the meantime.",
    lesson: "Clients keep unacked messages in a durable outbox; the server, not the phone, decides each message's final position.",
    setup: (s) => {
      s.chatter = 4;
      at(s, 3, offline("a-phone"));
      at(s, 5, (x) => { send(x, "a-phone", "dm", "running late"); });
      at(s, 8, (x) => { send(x, "a-phone", "dm", "start without me"); });
      at(s, 13, online("a-phone", 0));
    },
  },
  {
    id: "dupes", tag: "gotcha", title: "Lost ack → retry → duplicate?",
    watch: "Dedupe by clientMsgId is OFF. At t3 and t6 the server stores a message but the ack is lost. The phone retries with the same clientMsgId and the server stores it again: duplicates appear (red). At t13 dedupe turns ON; the ack lost at t16 causes a retry that's recognised and answered with the original seq.",
    lesson: "Retries make delivery at-least-once. Dedupe by clientMsgId on the server (and by seq on devices) makes it effectively once.",
    setup: (s) => {
      s.dedupe = false;
      at(s, 2, (x) => { x.dropAcks = 1; }); at(s, 5, (x) => { x.dropAcks = 1; });
      at(s, 13, (x) => { x.dedupe = true; emit(x, "Dedupe by clientMsgId turned ON.", "ok"); });
      at(s, 14, (x) => { x.dropAcks = 1; });
    },
  },
  {
    id: "clock", tag: "gotcha", title: "Ordering by phone clocks",
    watch: "Messages are ordered by the sender's clock, and Bob's phone is 5 ticks behind. Alice asks at t4; Bob answers at t6, but his reply is stamped earlier and shows ABOVE the question on every device (red edge). At t12 ordering switches to the server's per-conversation seq: every device re-sorts and the reply drops below the question.",
    lesson: "Order by a per-conversation sequence number assigned by the server, never by device timestamps.",
    setup: (s) => {
      s.order = "client"; s.chatter = 0;
      dev(s, "b-phone").skew = -5;
      let q = "";
      at(s, 2, (x) => { send(x, "b-phone", "dm", "build is green"); });
      at(s, 4, (x) => { q = send(x, "a-phone", "dm", "lunch at 1?"); });
      at(s, 6, (x) => { send(x, "b-phone", "dm", "sure, see you there", q); });
      at(s, 12, (x) => { x.order = "server"; emit(x, "Ordering switched to server-assigned seq.", "ok"); });
      at(s, 14, (x) => { q = send(x, "a-phone", "dm", "table for 3?"); });
      at(s, 16, (x) => { send(x, "b-phone", "dm", "yes, Carol's coming", q); });
    },
  },
  {
    id: "crash", tag: "failure", title: "Gateway crash, healed by sync",
    watch: "G2 (Bob's devices) crashes at t6. For a few ticks its registry entries are stale, so messages are routed to a dead gateway and lost. Bob's devices reconnect to another gateway, sync after lastSeq, and the gaps close: 'missing' returns to 0.",
    lesson: "Live pushes can be lost; stored messages can't. Sync on reconnect (and gap detection by seq) makes the system self-healing.",
    setup: (s) => { s.view = "team"; at(s, 6, (x) => crashGw(x, 1)); at(s, 16, (x) => restartGw(x, 1)); },
  },
  {
    id: "crash-nosync", tag: "failure", title: "Same crash, no sync on reconnect",
    watch: "Same crash, but devices don't sync after reconnecting. The messages pushed to the dead gateway never arrive: Bob's devices show gaps for good, and 'missing' stays above 0.",
    lesson: "Without a sync-from-lastSeq step, every crash, deploy or flaky network silently loses messages on some devices.",
    setup: (s) => { s.view = "team"; s.sync = false; at(s, 6, (x) => crashGw(x, 1)); at(s, 16, (x) => restartGw(x, 1)); },
  },
  {
    id: "stale", tag: "failure", title: "Stale registry entry: no push",
    watch: "TTL is 20 ticks. Bob's phone goes into a tunnel at t4 (its socket dies silently) and comes back at t22. The registry still says it's on G2, so messages are routed there and dropped, and the phone gets no push (🔔 stays at 0). Reload with the TTL slider at 4 and the push fallback starts within a few ticks.",
    lesson: "Registry entries must expire quickly (≈2 missed heartbeats), or offline devices miss their push notifications.",
    setup: (s) => {
      s.ttl = 20; s.view = "dm";
      at(s, 4, (x) => { const d = dev(x, "b-phone"); d.want = false; d.online = false; emit(x, "Bob's phone entered a tunnel: its socket died without a goodbye. G2 hasn't noticed yet.", "warn"); });
      at(s, 22, online("b-phone", 1));
    },
  },
  {
    id: "storm", tag: "scale", title: "Reconnect storm (no jitter)",
    watch: "G1 crashes at t5 with 120,000 connections, and every client reconnects immediately. Each surviving gateway can take 20,000 handshakes a tick; past that it collapses and accepts far fewer. Rejected clients retry at once, so the overload lasts many ticks, and Alice's phone can't get back in.",
    lesson: "Clients must reconnect with exponential backoff and random jitter; gateways need admission limits.",
    setup: (s) => { s.jitter = false; at(s, 5, (x) => crashGw(x, 0)); },
  },
  {
    id: "storm-jitter", tag: "scale", title: "Same crash, with jitter",
    watch: "Same crash, but clients spread their reconnects over ~10 ticks with random jitter. Each gateway stays under its limit, almost nothing is rejected, and Alice's phone is back after a couple of ticks.",
    lesson: "Jitter turns one spike into a manageable ramp. It's the cheapest protection a chat system has.",
    setup: (s) => { s.jitter = true; at(s, 5, (x) => crashGw(x, 0)); },
  },
  {
    id: "group", tag: "scale", title: "Group fan-out per device",
    watch: "Watch the team chat. Each message is stored once, then fanned out to every member's devices (including the sender's other device, so Alice's laptop shows what she sent from her phone). The fan-out line shows deliveries grouped per gateway.",
    lesson: "Store once, deliver per device, and batch by gateway. Big groups switch to fan-out on read.",
    setup: (s) => { s.view = "team"; s.chatter = 2; },
  },
];

export function ChatPlayground() {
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
    Object.assign(n, { dedupe: o.dedupe, order: o.order, sync: o.sync, ttl: o.ttl, jitter: o.jitter, chatter: o.chatter, view: o.view });
    boot(n); ref.current = n; setActive(null); force();
  };

  // derived numbers
  let missing = 0, misorder = 0;
  const viewOf = (d: Dev, c: ConvId) => Array.from(d.have[c].values()).sort((a, b) => (s.order === "server" ? a.seq - b.seq : a.ts - b.ts || a.seq - b.seq));
  for (const d of s.devs) {
    if (!d.online) continue;
    (Object.keys(s.convs) as ConvId[]).forEach((c) => {
      if (!s.convs[c].members.includes(d.user)) return;
      missing += s.convs[c].msgs.filter((m) => !d.have[c].has(m.seq) && !inFlightTo(s, d.id, m)).length;
      const v = viewOf(d, c);
      v.forEach((m, i) => { if (m.replyTo) { const p = v.findIndex((x) => x.cid === m.replyTo); if (p > i) misorder++; } });
    });
  }

  const metrics: Metric[] = [
    { label: "messages stored", value: s.stats.stored, tone: "ok" },
    { label: "duplicates stored", value: s.stats.dups, tone: s.stats.dups ? "bad" : "ok" },
    { label: "retries caught by dedupe", value: s.stats.caught, tone: s.stats.caught ? "accent" : undefined },
    { label: "missing on online devices", value: missing, tone: missing ? "bad" : "ok" },
    { label: "replies shown above their question", value: misorder, tone: misorder ? "bad" : "ok" },
    { label: "live pushes lost", value: s.stats.lost, tone: s.stats.lost ? "accent" : undefined },
    { label: "push notifications", value: s.stats.pushes },
    { label: "reconnect handshakes rejected", value: fmt(s.stats.rejected), tone: s.stats.rejected ? "bad" : undefined },
  ];

  const controls = (
    <>
      <G title="Delivery rules">
        <Toggle on={s.dedupe} label="Server dedupes retries by clientMsgId" onChange={(v) => act((x) => { x.dedupe = v; })} />
        <Seg value={s.order} options={[["server", "order by server seq"], ["client", "order by phone clock"]]} onChange={(v) => act((x) => { x.order = v; })} />
        <Toggle on={s.sync} label="Sync after lastSeq on reconnect / gap" onChange={(v) => act((x) => { x.sync = v; })} />
        <label className="pg-slider">registry TTL <input type="range" min={2} max={20} value={s.ttl} onChange={(e) => act((x) => { x.ttl = +e.target.value; })} /> <b>{s.ttl}</b></label>
        <Toggle on={s.jitter} label="Clients reconnect with jitter + backoff" onChange={(v) => act((x) => { x.jitter = v; })} />
      </G>
      <G title="Traffic">
        <label className="pg-slider">a message every <input type="range" min={0} max={6} value={s.chatter} onChange={(e) => act((x) => { x.chatter = +e.target.value; })} /> <b>{s.chatter ? `${s.chatter} ticks` : "off"}</b></label>
        <button className="btn btn-sm" onClick={() => act((x) => { send(x, "a-phone", x.view, "hello from Alice"); })}>Alice sends to {s.view}</button>
        <button className="btn btn-sm" onClick={() => act((x) => { send(x, "b-phone", x.view, "hi from Bob"); })}>Bob sends to {s.view}</button>
      </G>
      <G title="Break things">
        <button className="btn btn-sm" onClick={() => act((x) => { x.dropAcks++; emit(x, "The next ack will be lost.", "warn"); })}>Lose the next ack</button>
        <button className="btn btn-sm" onClick={() => act((x) => { x.dropDeliver++; emit(x, "The next live push will be lost.", "warn"); })}>Lose the next live push</button>
        <div className="small muted">Click a gateway to crash or restart it, or a device to toggle airplane mode.</div>
      </G>
    </>
  );

  const regRows = Array.from(s.reg.entries());

  return (
    <Shell name="chat" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-grid cols-3">
        {s.gws.map((g, i) => (
          <button key={g.name} className={`sim-card ${g.up ? (g.overloaded ? "is-warn" : "") : "is-down"}`} onClick={() => act((x) => (g.up ? crashGw(x, i) : restartGw(x, i)))} title={g.up ? "Click to crash" : "Click to restart"}>
            <span className="sim-card-head"><b>WS gateway {g.name}</b><span className={`sim-tag ${g.up ? (g.overloaded ? "is-bad" : "is-ok") : "is-bad"}`}>{g.up ? (g.overloaded ? "overloaded" : "up") : "down"}</span></span>
            <span className="small">{fmt(g.bulk)} other sockets</span>
            {g.offered > 0 && <span className={`sim-bar ${g.offered > CAP ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (g.offered / CAP) * 100)}%` }} /><em>{fmt(g.offered)} handshakes / {fmt(CAP)} max</em></span>}
            <span className="small muted">{s.devs.filter((d) => d.online && d.gw === i).map((d) => d.label).join(", ") || "no demo devices"}</span>
          </button>
        ))}
      </div>

      <div className="sim-grid cols-2">
        <div className="sim-card">
          <div className="sim-label">Chat service · seq counters</div>
          {(Object.keys(s.convs) as ConvId[]).map((c) => <span key={c} className="small"><b>{c}</b> ({s.convs[c].members.join(", ")}): last seq <b>{s.convs[c].seq}</b></span>)}
          <span className="small">ordering by <b>{s.order === "server" ? "server seq" : "phone clock"}</b> · dedupe <b>{s.dedupe ? "on" : "OFF"}</b></span>
          <span className="small muted">last fan-out: {s.lastFan || "—"}</span>
        </div>
        <div className="sim-card">
          <div className="sim-label">Session registry (device → gateway, TTL)</div>
          <ul className="sim-list">
            {regRows.map(([id, e]) => {
              const d = dev(s, id);
              const stale = !s.gws[e.gw]?.up || !d.online || d.gw !== e.gw;
              return <li key={id} className={stale ? "is-bad" : ""}>{d.label} → {s.gws[e.gw]?.name} · expires in {e.exp - s.tick}{stale ? " · STALE" : ""}</li>;
            })}
            {!regRows.length && <li className="muted">empty</li>}
          </ul>
        </div>
      </div>

      <div className="sim-card-head" style={{ marginBottom: 6 }}>
        <span className="sim-label">What each device shows</span>
        <Seg value={s.view} options={[["dm", "Alice ↔ Bob"], ["team", "team group"]]} onChange={(v) => act((x) => { x.view = v; })} />
      </div>
      <div className="sim-grid">
        {s.devs.map((d) => {
          const member = s.convs[s.view].members.includes(d.user);
          const v = member ? viewOf(d, s.view) : [];
          const shown = v.slice(-7);
          const last = contiguous(d, s.view);
          const maxHave = v.length ? Math.max(...v.map((m) => m.seq)) : 0;
          const pend = d.outbox.filter((o) => o.conv === s.view);
          return (
            <button key={d.id} className={`sim-card ${d.online ? "" : "is-off"}`} onClick={() => act((x) => { const y = dev(x, d.id); if (y.online) { y.want = false; goOffline(x, y, "went offline (airplane mode)"); } else { const g = x.gws.findIndex((q) => q.up); if (g >= 0) { y.want = true; connect(x, y, g); } } })} title="Click to toggle airplane mode">
              <span className="sim-card-head"><b>{d.label}</b><span className={`sim-tag ${d.online ? "is-ok" : "is-bad"}`}>{d.online ? s.gws[d.gw].name : "offline"}</span></span>
              <span className="small muted">lastSeq {last}{maxHave > last ? ` · has up to ${maxHave}` : ""}{d.pushes ? ` · 🔔 ${d.pushes}` : ""}{d.skew ? ` · clock ${d.skew}` : ""}</span>
              {!member ? <span className="small muted">not in this chat</span> : (
                <span className="chat-view">
                  {shown.map((m, i) => {
                    const mine = m.from === d.user;
                    const others = s.convs[m.conv].members.filter((u) => u !== m.from);
                    const delivered = others.every((u) => s.devs.some((x) => x.user === u && m.deliv.has(x.id)));
                    const parent = m.replyTo ? v.findIndex((x) => x.cid === m.replyTo) : -1;
                    const gapBefore = i > 0 ? m.seq - shown[i - 1].seq > 1 && s.order === "server" : false;
                    return (
                      <span key={`${m.conv}-${m.seq}`} style={{ display: "contents" }}>
                        {gapBefore && <span className="chat-gap">missing seq {shown[i - 1].seq + 1}–{m.seq - 1}</span>}
                        <span className={`chat-msg ${mine ? "is-mine" : ""} ${m.dup ? "is-dup" : ""} ${parent > v.indexOf(m) ? "is-misorder" : ""}`}>
                          <small>#{m.seq} {mine ? "" : `${m.from}: `}</small>{m.body}{mine && <small> {delivered ? "✓✓" : "✓"}</small>}
                        </span>
                      </span>
                    );
                  })}
                  {pend.map((o) => <span key={o.cid} className="chat-msg is-mine is-pending">{o.body} <small>🕓{o.tries > 1 ? ` try ${o.tries}` : ""}</small></span>)}
                  {!shown.length && !pend.length && <span className="small muted">no messages yet</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="sim-label">Stored messages ({s.view}) · source of truth</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>seq</th><th>from</th><th>text</th><th>clientMsgId</th><th>delivered to</th></tr></thead>
          <tbody>
            {s.convs[s.view].msgs.slice(-8).reverse().map((m) => (
              <tr key={m.seq} className={m.dup ? "is-bad" : ""}>
                <td>{m.seq}</td><td>{m.from}</td><td>{m.body}{m.dup ? " (duplicate)" : ""}</td><td className="sim-mono">{m.cid}</td>
                <td>{Array.from(m.deliv).filter((x) => x !== m.dev).map((x) => dev(s, x).label).join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

function inFlightTo(s: St, id: string, m: Msg) {
  if (m.dev === id && dev(s, id).outbox.some((o) => o.cid === m.cid)) return true;
  return s.pkts.some((p) => (p.kind === "deliver" || p.kind === "ack" || p.kind === "sync") && p.dev === id && (p.kind === "sync" || p.msg === m));
}
