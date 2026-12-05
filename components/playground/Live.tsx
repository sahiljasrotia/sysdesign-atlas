"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Live comments on one huge stream (1M viewers) plus 10,000 small streams (20 viewers each), 1 tick = 1 s.
   A comment is written to the comments DB, then (push mode) published to a pub/sub channel per video, which
   realtime servers subscribe to and push over SSE to their viewers. The model is a set of rates against
   capacities with bounded queues: DB reads and per-partition writes, pub/sub deliveries, the busiest realtime
   server's pushes, and reconnect admissions after a server crash. One sample viewer's feed is drawn. */

const S = 20, CONN_CAP = 100_000, PUSH_CAP = 500_000, PS_CAP = 50_000, DB_READ_CAP = 100_000, PART_CAP = 2_000, SHARDS = 16;
const ACCEPT_CAP = 25_000, SAMPLE = 10, FRAMES = 4, POLL = 3;
const SMALL_STREAMS = 10_000, SMALL_VIEWERS = 20, SMALL_RATE = 0.5;
const SMALL_TOTAL = SMALL_STREAMS * SMALL_VIEWERS, SMALL_COMMENTS = SMALL_STREAMS * SMALL_RATE;
const P_SMALL_ON_SERVER = 1 - Math.pow(1 - 1 / S, SMALL_VIEWERS);

const NAMES = ["mia", "raj", "leo", "sana", "tom", "ivy", "omar", "kai", "zoe", "ben", "ana", "yuki"];
const TEXTS = ["GOAL!!!", "what a strike", "ref is blind", "unbelievable", "replay please", "let's goooo", "that defence though",
  "keeper had no chance", "chat is wild", "first time watching live", "best match this season", "watching from Lagos", "my heart can't take this"];
const SPAM = ["FREE COINS at free-coins.example", "cheap followers, dm me", "WIN A PHONE, click my profile", "crypto giveaway 🚀🚀"];

interface FeedItem { id: number; who: string; text: string; spam: boolean; lat: number; note?: "bad" | "ok" }
interface St {
  tick: number; log: LogLine[]; seed: number; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  delivery: "push" | "poll"; routing: "video" | "random"; sample: boolean; part: "shard" | "video"; reconnect: "jitter" | "immediate"; resume: boolean; guard: boolean;
  bigViewers: number; bigRate: number; spam: number;
  dbQ: number; psQ: number; srvQ: number;
  down: Set<number>; home: number; pending: number; retry: number[]; affected: number; waitSum: number; missSum: number; crashAt: number;
  homeU: number; homeDown: number | null; lost: number;
  // derived each tick (for display)
  lat: number; shown: number; spamShare: number; reads: number; hot: number; lostNow: number; psDel: number; subs: number; push: number; posted: number;
  feed: FeedItem[]; fid: number;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const pick = <T,>(s: St, a: T[]) => a[Math.floor(rnd(s) * a.length)];
const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1000)}K` : Math.round(n).toLocaleString());

function init(seed = 11): St {
  return {
    tick: 0, log: [], seed, flags: {}, script: [],
    delivery: "push", routing: "video", sample: true, part: "shard", reconnect: "jitter", resume: true, guard: true,
    bigViewers: 1_000_000, bigRate: 300, spam: 0,
    dbQ: 0, psQ: 0, srvQ: 0,
    down: new Set(), home: 0, pending: 0, retry: [], affected: 0, waitSum: 0, missSum: 0, crashAt: 0, homeU: 0, homeDown: null, lost: 0,
    lat: 0.45, shown: SAMPLE, spamShare: 0, reads: 0, hot: 0, lostNow: 0, psDel: 0, subs: 0, push: 0, posted: 0,
    feed: [], fid: 0,
  };
}

/* which servers hold the big stream's viewers */
const bigServers = (s: St) => {
  const alive = [...Array(S).keys()].filter((i) => !s.down.has(i));
  if (s.routing === "random") return alive;
  const n = Math.ceil(s.bigViewers / CONN_CAP);
  return alive.slice(0, n);
};
const conns = (s: St, i: number) => {
  if (s.down.has(i)) return 0;
  const alive = S - s.down.size, online = s.bigViewers - s.pending;
  if (s.routing === "random") return (online + SMALL_TOTAL) / alive;
  const big = bigServers(s);
  if (big.includes(i)) return online / big.length;
  return SMALL_TOTAL / Math.max(1, alive - big.length);
};

function crash(s: St, i: number) {
  const n = Math.round(conns(s, i));
  s.down.add(i); s.pending += n; s.affected = n; s.waitSum = 0; s.missSum = 0; s.crashAt = s.tick; s.retry = [];
  if (s.reconnect === "immediate") s.retry[0] = n;
  else for (let j = 0; j < 6; j++) s.retry[j] = (s.retry[j] ?? 0) + n / 6;
  if (i === s.home) { s.homeU = rnd(s); s.homeDown = s.tick; }
  emit(s, `Realtime server ${i + 1} crashes. Its ${k(n)} SSE connections drop and every one of those viewers reconnects ${s.reconnect === "immediate" ? "at once" : "after a random 0–6 s delay"}.`, "bad");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  /* ingest: per-account rate limits stop most bot traffic */
  const spamIn = s.guard ? s.spam * 0.05 : s.spam;
  const writes = s.bigRate + spamIn;
  s.posted = s.bigRate + s.spam;
  /* DB writes: one partition per video vs videoId#minute#shard */
  s.hot = s.part === "video" ? writes : writes / SHARDS;
  s.lostNow = Math.max(0, s.hot - PART_CAP) * (s.part === "video" ? 1 : SHARDS);
  const okFrac = writes ? 1 - s.lostNow / writes : 1;
  s.lost += s.lostNow;
  if (s.lostNow > 0) once(s, "hot", `One partition (videoId) takes every comment on this stream: ${k(s.hot)} writes/s against ${k(PART_CAP)}/s for a single partition. Writes time out and ${k(s.lostNow)} comments/s are lost.`, "bad");
  const org = s.bigRate * okFrac, spamD = spamIn * okFrac;

  /* what one viewer of the big stream gets */
  const demote = s.guard ? 0.1 : 1;
  if (s.sample) { s.shown = Math.min(SAMPLE, org + spamD); s.spamShare = org + spamD ? (spamD * demote) / (org + spamD * demote) : 0; }
  else { s.shown = org + spamD; s.spamShare = org + spamD ? spamD / (org + spamD) : 0; }
  const perViewerMsgs = s.sample ? Math.min(FRAMES, s.shown) : s.shown;

  /* reads */
  s.reads = s.delivery === "poll" ? (s.bigViewers + SMALL_TOTAL) / POLL : 2_000;
  s.dbQ = Math.min(DB_READ_CAP * 30, Math.max(0, s.dbQ + s.reads - DB_READ_CAP));
  if (s.delivery === "poll" && s.dbQ > 0) once(s, "poll", `Every viewer asks "anything new?" every ${POLL} s: ${k(s.reads)} DB reads/s against ${k(DB_READ_CAP)}/s, and almost every answer is the same few comments. Reads queue up and comments arrive later and later.`, "bad");

  /* pub/sub and realtime servers */
  const big = bigServers(s);
  const bigMsgs = s.sample ? FRAMES : org + spamD;
  if (s.delivery === "push") {
    const smallDel = s.routing === "random" ? SMALL_COMMENTS * (S - s.down.size) * P_SMALL_ON_SERVER : SMALL_COMMENTS;
    s.psDel = smallDel + bigMsgs * big.length;
    s.subs = Math.round(s.routing === "random" ? SMALL_STREAMS * P_SMALL_ON_SERVER + 1 : SMALL_STREAMS / Math.max(1, S - s.down.size - Math.ceil(s.bigViewers / CONN_CAP)) + 1);
    s.push = Math.max(...big.map((i) => conns(s, i))) * perViewerMsgs;
  } else { s.psDel = 0; s.subs = 0; s.push = 0; }
  s.psQ = Math.min(PS_CAP * 10, Math.max(0, s.psQ + s.psDel - PS_CAP));
  s.srvQ = Math.min(PUSH_CAP * 10, Math.max(0, s.srvQ + s.push - PUSH_CAP));
  if (s.psQ > 0 && s.routing === "random") once(s, "route", `Viewers land on random servers, so every server has someone watching almost every stream and subscribes to ~${k(s.subs)} channels. Each comment is delivered to ~${(S * P_SMALL_ON_SERVER).toFixed(0)} servers: ${k(s.psDel)} deliveries/s against ${k(PS_CAP)}/s.`, "bad");
  if (s.srvQ > 0 && !s.sample) once(s, "fire", `Every one of ${k(s.bigViewers)} viewers is sent all ${k(org + spamD)} comments/s. The busiest server must push ${k(s.push)} messages/s against ${k(PUSH_CAP)}/s; queues fill and comments arrive seconds late, too fast to read anyway.`, "bad");

  s.lat = s.delivery === "poll" ? POLL + s.dbQ / DB_READ_CAP : 0.2 + (s.sample ? 1 / FRAMES : 0) + s.psQ / PS_CAP + s.srvQ / PUSH_CAP;

  /* reconnects after a crash */
  if (s.pending > 0) {
    const waiting = s.pending;
    const attempts = s.retry.shift() ?? 0;
    const good = attempts <= ACCEPT_CAP ? attempts : ACCEPT_CAP * (ACCEPT_CAP / attempts);
    const failed = attempts - good;
    s.pending = Math.max(0, s.pending - good);
    if (failed > 0) {
      once(s, `storm${s.crashAt}`, `${k(attempts)} reconnects hit the servers in the same second (they can accept ${k(ACCEPT_CAP)}/s). TLS handshakes time out half-done, so only ${k(good)} get through and the rest retry at once: a reconnect storm.`, "bad");
      if (s.reconnect === "immediate") s.retry[0] = (s.retry[0] ?? 0) + failed;
      else for (let j = 1; j < 7; j++) s.retry[j] = (s.retry[j] ?? 0) + failed / 6;
    }
    s.waitSum += waiting;
    if (!s.resume) s.missSum += waiting * s.shown;
    if (s.pending < 1) {
      s.pending = 0; s.retry = [];
      const avgWait = s.waitSum / Math.max(1, s.affected), avgMiss = s.missSum / Math.max(1, s.affected);
      emit(s, `All ${k(s.affected)} viewers are back after ${s.tick - s.crashAt} s (average ${avgWait.toFixed(1)} s each). ${s.resume ? "Each sent Last-Event-ID and was replayed the comments it missed from the per-video recent buffer." : `Without a resume point, each missed about ${Math.round(avgMiss)} comments.`}`, s.resume && s.tick - s.crashAt <= 8 ? "ok" : "bad");
    }
  }

  /* the sample viewer's feed */
  const feed = (it: Omit<FeedItem, "id">) => { s.feed.push({ ...it, id: s.fid++ }); if (s.feed.length > 7) s.feed.shift(); };
  if (s.homeDown != null) {
    const back = s.affected ? (s.affected - s.pending) / s.affected : 1;
    if (back >= s.homeU || s.pending === 0) {
      const gap = s.tick - s.homeDown, n = Math.round(gap * s.shown);
      feed({ who: "", text: s.resume ? `reconnected after ${gap} s · replayed ${n} comments from Last-Event-ID` : `reconnected after ${gap} s · ${n} comments missed`, spam: false, lat: 0, note: s.resume ? "ok" : "bad" });
      s.homeDown = null; s.home = [...Array(S).keys()].find((i) => !s.down.has(i) && big.includes(i)) ?? 0;
    }
  } else {
    const n = s.delivery === "poll" ? (s.tick % POLL === 0 ? 3 : 0) : s.shown >= 1 ? 2 : rnd(s) < s.shown ? 1 : 0;
    for (let j = 0; j < n; j++) {
      const isSpam = rnd(s) < s.spamShare;
      feed({ who: isSpam ? `promo_bot${100 + Math.floor(rnd(s) * 900)}` : `${pick(s, NAMES)}${Math.floor(rnd(s) * 90)}`, text: isSpam ? pick(s, SPAM) : pick(s, TEXTS), spam: isSpam, lat: s.lat * (0.5 + rnd(s) * 0.5) });
    }
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });
const spike = (s: St, from: number, to: number, rate = 5000) => { at(s, from, (x) => { x.bigRate = rate; emit(x, `Goal! Comments jump to ${k(rate)}/s on the big stream.`, "warn"); }); at(s, to, (x) => { x.bigRate = 300; }); };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A final with 1M viewers",
    watch: "1M people watch one stream; 10,000 small streams run alongside. Comments are written to the DB, published once to the stream's channel, and pushed over SSE by the realtime servers that hold its viewers. At 0:10 a goal sends comments to 5,000/s: each viewer still gets a readable ~10/s in 4 batches, in under half a second.",
    lesson: "Write once, publish once per video, fan out on the edge; sample what humans can read.",
    setup: (s) => { spike(s, 10, 25); },
  },
  {
    id: "poll", tag: "gotcha", title: "Polling for new comments",
    watch: `Every viewer's app asks the API "anything new?" every ${POLL} s. That is 400K DB reads/s for a few new comments, four times what the DB can serve: reads queue and comments show up later and later. At 0:20 viewers switch to a server-sent events stream and the DB only handles writes and joins.`,
    lesson: "For one-way, high fan-out updates, keep a connection open and push.",
    setup: (s) => { s.delivery = "poll"; fix(s, 20, "Viewers now hold an SSE connection; the server pushes new comments. Stale poll requests time out.", (x) => { x.delivery = "push"; x.dbQ = 0; }); },
  },
  {
    id: "routing", tag: "gotcha", title: "Viewers on random servers",
    watch: "The load balancer puts each viewer on any server. With 10,000 small streams of 20 viewers spread over 20 servers, every server ends up subscribed to ~6,400 channels and every comment is copied to ~13 servers: pub/sub can't keep up. At 0:20 viewers are routed by video id (consistent hashing), so a small stream lives on one server.",
    lesson: "Route viewers of the same video to the same servers so each comment fans out to few servers.",
    setup: (s) => { s.routing = "random"; fix(s, 20, "Viewers are routed by hash(videoId); a big stream spans as many servers as it needs.", (x) => { x.routing = "video"; x.psQ = 0; }); },
  },
  {
    id: "firehose", tag: "gotcha", title: "Send every comment to everyone",
    watch: "No sampling. At 0:05 a goal sends comments to 5,000/s, and each of the 1M viewers is sent all of them: the busiest server needs 500M pushes/s. Queues fill, comments arrive 10+ s late, and nobody can read 5,000 lines a second anyway. At 0:25 a sampler picks ~10/s (friends, verified, top-liked) and servers send them in 4 batches a second.",
    lesson: "Sample and batch for big streams: show what a human can read, not everything written.",
    setup: (s) => { s.sample = false; spike(s, 5, 40); fix(s, 25, "Sampling ON: ~10 comments/s per viewer, sent in 4 batches/s. Servers drop the stale backlog.", (x) => { x.sample = true; x.srvQ = 0; x.psQ = 0; }); },
  },
  {
    id: "hot", tag: "scale", title: "One DB partition per stream",
    watch: "Comments are stored with partition key = videoId. During the goal at 0:05 one partition receives 5,000 writes/s, far past what one partition (one replica set) can take: writes time out and comments are lost. At 0:25 the key becomes videoId#minute#shard (16 shards), spreading the same writes over 16 partitions.",
    lesson: "A time bucket bounds partition size; a shard suffix spreads write rate.",
    setup: (s) => { s.part = "video"; spike(s, 5, 40); fix(s, 25, "Partition key is now videoId#minute#shard(0–15).", (x) => { x.part = "shard"; }); },
  },
  {
    id: "crash", tag: "failure", title: "A realtime server crashes",
    watch: "At 0:05 the server holding our viewer (and 100K others) dies. Everyone reconnects at once with no resume point: the servers can accept 25K new connections/s, half-finished handshakes waste capacity, and viewers miss everything posted while they were away. At 0:25 clients use jittered backoff and send Last-Event-ID; at 0:30 another server dies.",
    lesson: "Jittered reconnects + resume from the last event id make crashes invisible.",
    setup: (s) => {
      s.reconnect = "immediate"; s.resume = false;
      at(s, 5, (x) => crash(x, x.home));
      fix(s, 25, "Clients now reconnect after a random delay with exponential backoff, sending Last-Event-ID.", (x) => { x.reconnect = "jitter"; x.resume = true; });
      at(s, 30, (x) => crash(x, x.home));
    },
  },
  {
    id: "spam", tag: "failure", title: "A spam wave",
    watch: "At 0:05 bot accounts post 3,000 comments/s of spam. The sampler picks comments at random, so 9 in 10 comments a viewer sees are spam. At 0:25 per-account rate limits and slow mode for new accounts drop most of it at ingest, and the sampler ranks by trust (friends, verified, account age) so what remains is rarely shown.",
    lesson: "Rate-limit at ingest and rank by trust before you sample.",
    setup: (s) => { s.guard = false; at(s, 5, (x) => { x.spam = 3000; emit(x, "Spam wave: 3,000 comments/s from 600 bot accounts.", "warn"); }); fix(s, 25, "Per-account rate limits + slow mode at ingest; the sampler ranks by trust.", (x) => { x.guard = true; }); },
  },
];

export function LivePlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "1M viewers on the final, 200K more across 10,000 small streams.", "ok");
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
    Object.assign(n, { delivery: o.delivery, routing: o.routing, sample: o.sample, part: o.part, reconnect: o.reconnect, resume: o.resume, guard: o.guard });
    hello(n); ref.current = n; setActive(null); force();
  };

  const avgMiss = s.missSum / Math.max(1, s.affected);
  const metrics: Metric[] = [
    { label: "comment → screen (p99)", value: s.tick ? (s.lat >= 10 ? "10+ s" : `${s.lat.toFixed(1)} s`) : "—", tone: s.lat > 2 ? "bad" : "ok" },
    { label: "comments shown per viewer", value: `${k(s.shown)}/s${s.shown > 30 ? " (unreadable)" : ""}`, tone: s.shown > 30 ? "bad" : "ok" },
    { label: "spam among shown comments", value: `${(s.spamShare * 100).toFixed(0)}%`, tone: s.spamShare > 0.2 ? "bad" : "ok" },
    { label: "hottest partition writes/s", value: `${k(s.hot)} / ${k(PART_CAP)}`, tone: s.hot > PART_CAP ? "bad" : "ok" },
    { label: "comments lost (write timeouts)", value: k(s.lost), tone: s.lostNow > 0 ? "bad" : "ok" },
    { label: "DB reads/s", value: `${k(s.reads)} / ${k(DB_READ_CAP)}`, tone: s.reads > DB_READ_CAP ? "bad" : "ok" },
    { label: s.delivery === "push" ? `pub/sub deliveries/s · ${k(s.subs)} channels per server` : "pub/sub deliveries/s", value: s.delivery === "push" ? `${k(s.psDel)} / ${k(PS_CAP)}` : "not used", tone: s.psDel > PS_CAP ? "bad" : "ok" },
    { label: "busiest server pushes/s", value: s.delivery === "push" ? `${k(s.push)} / ${k(PUSH_CAP)}` : "not used", tone: s.push > PUSH_CAP ? "bad" : "ok" },
    { label: "reconnecting viewers", value: s.affected ? `${k(s.pending)} waiting · ${s.resume ? "0 missed" : `~${Math.round(avgMiss)} missed each`}` : "—", tone: s.pending > 0 || (!s.resume && avgMiss >= 1) ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Delivery">
        <Seg value={s.delivery} options={[["push", "SSE push"], ["poll", `poll every ${POLL} s`]]} onChange={(v) => act((x) => { x.delivery = v; x.dbQ = 0; })} />
        <Seg value={s.routing} options={[["video", "route by video"], ["random", "random server"]]} onChange={(v) => act((x) => { x.routing = v; x.psQ = 0; })} />
        <Toggle on={s.sample} label="Sample ~10/s + batch" onChange={(v) => act((x) => { x.sample = v; x.srvQ = 0; })} />
      </G>
      <G title="Storage & ingest">
        <Seg value={s.part} options={[["shard", "videoId#minute#shard"], ["video", "partition = videoId"]]} onChange={(v) => act((x) => { x.part = v; })} />
        <Toggle on={s.guard} label="Rate limits + trust ranking" onChange={(v) => act((x) => { x.guard = v; })} />
      </G>
      <G title="Failures">
        <Seg value={s.reconnect} options={[["jitter", "jittered backoff"], ["immediate", "reconnect at once"]]} onChange={(v) => act((x) => { x.reconnect = v; })} />
        <Toggle on={s.resume} label="Resume with Last-Event-ID" onChange={(v) => act((x) => { x.resume = v; })} />
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => act((x) => { if (x.pending === 0 && x.down.size < 4) crash(x, x.home); })}>Crash our viewer&apos;s server</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.bigRate = x.bigRate > 300 ? 300 : 5000; emit(x, x.bigRate > 300 ? "Goal! 5,000 comments/s." : "Back to 300 comments/s.", "warn"); })}>{s.bigRate > 300 ? "End goal moment" : "Goal! (5K comments/s)"}</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.spam = x.spam ? 0 : 3000; })}>{s.spam ? "Stop spam" : "Spam wave"}</button>
        </div>
      </G>
    </>
  );

  const big = bigServers(s);
  return (
    <Shell name="comments" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{Math.floor(s.tick / 60)}:{String(s.tick % 60).padStart(2, "0")}</b></span>
        <span><em>big stream</em><b>{k(s.bigViewers)} viewers</b></span>
        <span><em>posted</em><b>{k(s.posted)}/s{s.spam ? ` (${k(s.spam)} spam)` : ""}</b></span>
        <span><em>delivery</em><b>{s.delivery === "push" ? "SSE push" : `poll / ${POLL} s`}</b></span>
      </div>
      <div className="sim-grid cols-3">
        <div className={`sim-card ${s.hot > PART_CAP ? "is-down" : ""}`}>
          <span className="small strong">Comments DB</span>
          <span className="small muted">{s.part === "video" ? "1 partition for the stream" : `${SHARDS} partitions per minute`}</span>
          <span className={`sim-bar ${s.hot > PART_CAP ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.hot / PART_CAP) * 100)}%` }} /><em>{k(s.hot)} w/s</em></span>
        </div>
        <div className={`sim-card ${s.delivery === "poll" ? "is-off" : s.psDel > PS_CAP ? "is-down" : ""}`}>
          <span className="small strong">Pub/sub · channel per video</span>
          <span className="small muted">{s.delivery === "poll" ? "not used: clients poll the DB" : s.sample ? "sampler publishes ~10/s, batched" : "every comment published"}</span>
          <span className={`sim-bar ${s.psDel > PS_CAP ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.psDel / PS_CAP) * 100)}%` }} /><em>{k(s.psDel)}/s</em></span>
        </div>
        <div className={`sim-card ${s.delivery === "poll" && s.reads > DB_READ_CAP ? "is-down" : ""}`}>
          <span className="small strong">DB reads</span>
          <span className="small muted">{s.delivery === "poll" ? "every viewer, every 3 s" : "joins + history only"}</span>
          <span className={`sim-bar ${s.reads > DB_READ_CAP ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.reads / DB_READ_CAP) * 100)}%` }} /><em>{k(s.reads)}/s</em></span>
        </div>
      </div>
      <div className="sim-label">Realtime servers (SSE) · darker = big-stream viewers · bar = push load</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(62px, 1fr))", gap: 4 }}>
        {[...Array(S).keys()].map((i) => {
          const dn = s.down.has(i), c = conns(s, i), isBig = big.includes(i);
          const load = s.delivery === "push" ? (isBig ? c * (s.sample ? Math.min(FRAMES, s.shown) : s.shown) : c * 0.05) / PUSH_CAP : 0;
          return (
            <div key={i} className={`sim-card ${dn ? "is-down" : load > 1 ? "is-warn" : ""}`} style={{ padding: "4px 6px", gap: 2, background: !dn && isBig && s.routing === "video" ? "color-mix(in srgb, var(--accent) 12%, var(--panel))" : undefined }}>
              <span className="small strong">S{i + 1}{i === s.home && s.homeDown == null ? " ●" : ""}</span>
              <span className="small muted">{dn ? "down" : `${k(c)} conns`}</span>
              <span className={`sim-bar ${load > 1 ? "is-bad" : ""}`} style={{ height: 4 }}><span style={{ width: `${Math.min(100, load * 100)}%` }} /></span>
            </div>
          );
        })}
      </div>
      <div className="sim-label">Our viewer&apos;s comment feed (● marks their server)</div>
      <div className="sim-card" style={{ gap: 3, minHeight: 150 }}>
        {s.homeDown != null && <span className="small" style={{ color: "var(--bad)" }}>connection lost · reconnecting…</span>}
        {s.feed.length === 0 && s.homeDown == null && <span className="small muted">waiting for comments…</span>}
        {s.feed.map((f) => f.note ? (
          <span key={f.id} className="small" style={{ color: f.note === "bad" ? "var(--bad)" : "var(--ok)" }}>— {f.text} —</span>
        ) : (
          <span key={f.id} className="small" style={{ display: "flex", gap: 6, alignItems: "baseline", opacity: f.spam ? 0.85 : 1 }}>
            <b style={{ color: f.spam ? "var(--bad)" : "var(--accent)" }}>{f.who}</b>
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.text}</span>
            <span className="sim-mono muted">+{f.lat >= 10 ? "10+" : f.lat.toFixed(1)} s</span>
          </span>
        ))}
        {s.shown > 30 && <span className="small" style={{ color: "var(--bad)" }}>…and {k(s.shown - 2)} more this second, scrolling faster than anyone can read</span>}
      </div>
    </Shell>
  );
}
