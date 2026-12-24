"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Photo sharing (Instagram-like). 1 tick = 1 s; counts are scaled (1 upload here ≈ 1,000 in production).
   Clients upload originals straight to object storage, then create a post. Resizing into 4 variants runs
   either inside the API request or on a queue of workers. A post is shown when its variants are ready, or
   immediately. Around it: EXIF stripping, moderation, idempotent post creation, a like counter for a
   celebrity post (one row vs sharded), storage tiering, and what happens to CDN copies when a photo is deleted. */

const API_CAP = 100;           // API work units per second
const WORKERS = 30;            // uploads resized per second by the base worker pool (autoscales to 3×)
const ROW_CAP = 500;           // like increments one counter row absorbs per second
const SHARDS = 32;

interface Post { id: number; at: number; state: "processing" | "ready"; readyAt: number; gps: boolean; unsafe: boolean; checkedAt: number; dup: boolean; deletedAt: number; celeb?: boolean }

interface St {
  tick: number; log: LogLine[]; seed: number;
  processing: "async" | "sync"; publish: "ready" | "now"; idem: boolean; exif: boolean; counter: "sharded" | "row"; moderation: "gate" | "after"; tiering: boolean; onDelete: "purge" | "ttl";
  rate: number; flaky: boolean; likeRate: number; deleteDemo: boolean;
  posts: Post[]; queue: number[]; nextId: number; workers: number;
  apiLoad: number; lat: number[]; likes: number; likeLat: number;
  stats: { uploads: number; failed: number; broken: number; dups: number; gpsLeaks: number; unsafeViews: number; likeErr: number; zombieViews: number };
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

function init(seed = 11): St {
  return {
    tick: 0, log: [], seed,
    processing: "async", publish: "ready", idem: true, exif: true, counter: "sharded", moderation: "gate", tiering: true, onDelete: "purge",
    rate: 20, flaky: false, likeRate: 0, deleteDemo: false,
    posts: [], queue: [], nextId: 1, workers: WORKERS, apiLoad: 0, lat: [], likes: 0, likeLat: 4,
    stats: { uploads: 0, failed: 0, broken: 0, dups: 0, gpsLeaks: 0, unsafeViews: 0, likeErr: 0, zombieViews: 0 },
    script: [],
  };
}

/** monthly storage bill for the whole fleet (100M new photos/day, 1 year of history), in $K */
function bill(s: St) {
  const photosM = 100 * 365;                 // millions of photos kept
  const origGB = photosM * 1e6 * 3 / 1e9;    // 3 MB originals
  const varGB = photosM * 1e6 * 1.2 / 1e9;   // 4 variants ≈ 1.2 MB
  const hot = 0.023, cold = 0.004;
  const origCost = s.tiering ? origGB * (30 / 365) * hot + origGB * (335 / 365) * cold : origGB * hot;
  return Math.round((origCost + varGB * hot) / 1000);
}

function createPost(s: St, opts: { celeb?: boolean } = {}) {
  const p: Post = { id: s.nextId++, at: s.tick, state: "processing", readyAt: 0, gps: rnd(s) < 0.6, unsafe: rnd(s) < 0.02, checkedAt: 0, dup: false, deletedAt: 0, celeb: opts.celeb };
  s.posts.push(p);
  if (s.processing === "sync") { p.state = "ready"; p.readyAt = s.tick; }
  else s.queue.push(p.id);
  // a lost response makes the client retry the create call
  if (s.flaky && rnd(s) < 0.2) {
    if (s.idem) { if (rnd(s) < 0.1) emit(s, `Client retried POST /posts with the same Idempotency-Key: the server returned the post it already created.`, "ok"); }
    else { const d: Post = { ...p, id: s.nextId++, dup: true }; s.posts.push(d); if (s.processing === "async") s.queue.push(d.id); s.stats.dups++; if (s.stats.dups % 4 === 1) emit(s, `Response to POST /posts was lost; the client retried and the server created post #${d.id}, a duplicate of #${p.id}.`, "bad"); }
  }
  return p;
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // uploads: originals go straight to object storage (presigned), then the client creates the post
  const n = Math.round(s.rate * (0.9 + rnd(s) * 0.2));
  const cost = s.processing === "sync" ? 5 : 0.5;     // resizing inside the request is expensive
  s.apiLoad = Math.round(((n * cost + 20) / API_CAP) * 100);
  const overload = s.apiLoad > 100;
  let failedNow = 0;
  for (let i = 0; i < n; i++) {
    const base = s.processing === "sync" ? 1800 + rnd(s) * 900 : 120 + rnd(s) * 80;
    const ms = overload ? base * (s.apiLoad / 100) * 2.5 : base;
    s.lat.push(ms); if (s.lat.length > 400) s.lat.shift();
    if (ms > 10000) { s.stats.failed++; failedNow++; continue; }
    s.stats.uploads++;
    createPost(s);
  }
  if (failedNow && s.tick % 3 === 0) emit(s, `API at ${s.apiLoad}%: ${failedNow} uploads timed out after 10 s while servers were busy resizing images.`, "bad");

  // worker pool resizes from the queue; it autoscales on backlog (new workers take a few seconds to start)
  if (s.queue.length > 60 && s.workers < WORKERS * 3) { s.workers += 6; if (s.workers % 30 === 0) emit(s, `Backlog ${s.queue.length}: worker pool scaled to ${s.workers}/s.`, "info"); }
  else if (s.queue.length < 10 && s.workers > WORKERS) s.workers -= 2;
  for (let i = 0; i < s.workers && s.queue.length; i++) {
    const id = s.queue.shift()!; const p = s.posts.find((x) => x.id === id);
    if (p) { p.state = "ready"; p.readyAt = s.tick; }
  }

  // moderation: classifier result arrives 1 s after processing (gate) or 20 s later in a batch (after)
  for (const p of s.posts) if (p.state === "ready" && !p.checkedAt && s.tick - p.readyAt >= (s.moderation === "gate" ? 1 : 20)) {
    p.checkedAt = s.tick;
    if (p.unsafe) emit(s, `Classifier flagged post #${p.id} as unsafe and removed it${s.moderation === "after" ? " (it had been public for 20 s)" : " before anyone saw it"}.`, s.moderation === "after" ? "warn" : "ok");
  }

  // viewers: 200 views/s spread over recent posts
  const recent = s.posts.slice(-60);
  for (let i = 0; i < 200 && recent.length; i++) {
    const p = recent[Math.floor(rnd(s) * recent.length)];
    if (p.deletedAt) continue;
    const visible = s.publish === "now" ? true : p.state === "ready" && (s.moderation === "after" || p.checkedAt > 0);
    if (!visible) continue;
    if (p.state !== "ready") { s.stats.broken++; continue; }
    if (p.unsafe && !p.checkedAt) s.stats.unsafeViews++;
    else if (p.unsafe) continue;
    if (p.gps && !s.exif) s.stats.gpsLeaks++;
  }
  if (s.publish === "now" && s.tick % 4 === 0) { const proc = recent.filter((p) => p.state === "processing").length; if (proc) emit(s, `${proc} posts in the feed still have no resized images: viewers see grey boxes.`, "bad"); }
  if (!s.exif && s.tick % 6 === 0) emit(s, `Photos are served with their EXIF block intact: the GPS coordinates of people's homes are in the files.`, "bad");

  // celebrity post likes
  if (s.likeRate) {
    const cap = s.counter === "row" ? ROW_CAP : ROW_CAP * SHARDS;
    const ok = Math.min(s.likeRate, cap); const err = s.likeRate - ok;
    s.likes += ok; s.stats.likeErr += err;
    s.likeLat = s.counter === "row" ? Math.min(5000, Math.round(4 * (s.likeRate / ROW_CAP) ** 2)) : 4;
    if (err && s.tick % 3 === 0) emit(s, `Celebrity post: ${s.likeRate} likes/s on one counter row (lock held per update, ~${ROW_CAP}/s max): ${err} likes failed, p99 ${s.likeLat} ms.`, "bad");
  }

  // deleted photo: CDN copies
  if (s.deleteDemo) {
    const del = s.posts.filter((p) => p.deletedAt);
    for (const p of del) {
      const servedFor = s.onDelete === "purge" ? 0 : 30; // 30 s here = a 24 h CDN TTL
      if (s.tick - p.deletedAt < servedFor) { s.stats.zombieViews += 12; if ((s.tick - p.deletedAt) % 8 === 1) emit(s, `Post #${p.id} was deleted ${s.tick - p.deletedAt} s ago, but edge caches still serve its image to anyone with the URL (TTL 24 h).`, "bad"); }
    }
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const delOne = (s: St) => { const p = s.posts.filter((x) => x.state === "ready" && !x.deletedAt).slice(-1)[0]; if (p) { p.deletedAt = s.tick; emit(s, `User deleted post #${p.id} (a photo they shared by mistake).${s.onDelete === "purge" ? " Index row removed, CDN purged by surrogate key, URL was unguessable and signed: gone everywhere within seconds." : ""}`, s.onDelete === "purge" ? "ok" : "warn"); } };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Upload, process, publish",
    watch: "20 uploads/s (×1,000 in production). Each original goes straight to object storage; the API only creates the post (~150 ms) and drops a job on a queue. 30 workers resize each photo into 4 sizes; the post appears in feeds when its images are ready and the safety check has passed, usually 1–2 s later.",
    lesson: "Keep heavy work off the request path: upload direct to storage, process on a queue, publish when ready.",
    setup: () => {},
  },
  {
    id: "sync", tag: "scale", title: "Resizing inside the request (New Year spike)",
    watch: "The API resizes every photo before answering: ~2 s per upload and 10× the CPU. At t8 New Year's Eve hits: uploads jump to 60/s, the API goes past 100%, latency climbs and uploads start timing out. At t20 resizing moves to the queue: the API is back under 50%; the spike only grows a backlog, the worker pool scales out and drains it.",
    lesson: "A queue turns a traffic spike into a backlog instead of an outage.",
    setup: (s) => { s.processing = "sync"; at(s, 8, (x) => { x.rate = 60; emit(x, "Midnight: uploads jump to 60/s.", "warn"); }); at(s, 20, (x) => { x.processing = "async"; emit(x, "Resizing moved to background workers.", "ok"); }); at(s, 40, (x) => { x.rate = 20; emit(x, "Spike over: 20 uploads/s.", "info"); }); },
  },
  {
    id: "early", tag: "gotcha", title: "Publishing before images exist",
    watch: "Posts go into feeds the moment they're created. At t6 uploads rise to 45/s, faster than the workers can resize until they scale out, so the queue grows and many feed items have no images yet: grey boxes for viewers (broken views climb). At t22 a post becomes visible only when its variants are ready; the uploader's own app shows the local copy meanwhile.",
    lesson: "Model the post lifecycle (processing → ready) and publish only ready posts.",
    setup: (s) => { s.publish = "now"; at(s, 6, (x) => { x.rate = 45; emit(x, "Uploads rise to 45/s, more than the workers can keep up with.", "warn"); }); at(s, 22, (x) => { x.publish = "ready"; emit(x, "Posts are published only when their images are ready.", "ok"); }); at(s, 30, (x) => { x.rate = 20; }); },
  },
  {
    id: "dups", tag: "failure", title: "Duplicate posts on retry",
    watch: "Mobile networks drop 20% of responses to POST /posts; the app retries. Without an idempotency key, each retry creates another post: followers see the same photo twice. At t18 the app sends an Idempotency-Key (the upload id) and the server returns the existing post on a retry.",
    lesson: "Every create call from a mobile client needs an idempotency key.",
    setup: (s) => { s.idem = false; s.flaky = true; at(s, 18, (x) => { x.idem = true; emit(x, "POST /posts now requires an Idempotency-Key; retries return the original post.", "ok"); }); },
  },
  {
    id: "exif", tag: "gotcha", title: "Location leaks in EXIF",
    watch: "Phones embed GPS coordinates, device and time in each photo's EXIF block. The pipeline copies files as they are, so every public photo reveals where it was taken (GPS leaks climb). At t15 workers strip EXIF (keeping orientation) when they generate variants; only variants are ever served.",
    lesson: "Re-encode and strip metadata during processing; never serve the original upload.",
    setup: (s) => { s.exif = false; at(s, 15, (x) => { x.exif = true; emit(x, "Workers strip EXIF (GPS, device, time) and apply orientation when resizing.", "ok"); }); },
  },
  {
    id: "likes", tag: "scale", title: "A celebrity post's like counter",
    watch: "A celebrity posts; 3,000 likes/s hit one counter row. Each update takes the row lock, so the row tops out around 500/s: likes fail and the like button takes seconds. At t15 the counter is split into 32 shards (pick one at random to increment, sum them on read and cache the total): every like succeeds in a few ms.",
    lesson: "Shard hot counters (and cache the total); don't make every write fight for one row.",
    setup: (s) => { s.counter = "row"; at(s, 3, (x) => { x.likeRate = 3000; createPost(x, { celeb: true }); emit(x, "A celebrity with 300M followers just posted.", "warn"); }); at(s, 15, (x) => { x.counter = "sharded"; emit(x, "Like counter split into 32 shards; reads sum the shards (cached for 1 s).", "ok"); }); },
  },
  {
    id: "moderation", tag: "gotcha", title: "Unsafe images go live",
    watch: "Uploads are published as soon as they're resized and checked by a batch classifier 20 s later. About 2% are unsafe, and they collect views before they're taken down (unsafe views climb). At t20 publishing waits for the classifier (about 1 s extra): unsafe images are removed before anyone sees them.",
    lesson: "Put a fast safety check in the pipeline before publishing; batch review is for the long tail.",
    setup: (s) => { s.moderation = "after"; at(s, 20, (x) => { x.moderation = "gate"; emit(x, "Safety classifier now runs before a post is published.", "ok"); }); },
  },
  {
    id: "cost", tag: "scale", title: "Storage bill",
    watch: "Originals (3 MB) and 4 variants are kept in hot storage forever: look at the fleet's monthly bill. Almost nobody opens an original after the first week. At t10 a lifecycle rule moves originals to an infrequent-access class after 30 days; the bill drops by more than half.",
    lesson: "Tier by access pattern: variants stay hot, originals go cold, and the CDN serves most reads anyway.",
    setup: (s) => { s.tiering = false; at(s, 10, (x) => { x.tiering = true; emit(x, `Originals move to cold storage after 30 days: storage bill $${bill(x)}K/month.`, "ok"); }); },
  },
  {
    id: "delete", tag: "failure", title: "Deleted, but still on the CDN",
    watch: "Images are cached at the edge for 24 h under predictable URLs. At t5 a user deletes a photo they posted by mistake; the database row is gone, but edge caches keep serving it to anyone who has the link. At t25 deletes also purge the CDN by surrogate key, and URLs are unguessable and signed; the delete at t30 is gone within seconds.",
    lesson: "Deleting means every copy: index, variants, caches. Plan purge paths (and unguessable URLs) from day one.",
    setup: (s) => { s.onDelete = "ttl"; s.deleteDemo = true; at(s, 5, delOne); at(s, 25, (x) => { x.onDelete = "purge"; emit(x, "Deletes now purge CDN copies by surrogate key.", "ok"); }); at(s, 30, delOne); },
  },
];

export function PhotosPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Uploads flowing at ${n.rate}/s (×1,000 in production).`, "ok");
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
    const o = ref.current; const n = init();
    const sc = SCN.find((x) => x.id === active); if (sc) sc.setup(n);
    Object.assign(n, { processing: o.processing, publish: o.publish, idem: o.idem, exif: o.exif, counter: o.counter, moderation: o.moderation, tiering: o.tiering, onDelete: o.onDelete });
    hello(n); ref.current = n; force();
  };

  const lat = [...s.lat].sort((a, b) => a - b);
  const p99 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.99))] : 0;
  const st = s.stats;
  const metrics: Metric[] = [
    { label: "upload p99", value: p99 >= 1000 ? `${(p99 / 1000).toFixed(1)} s` : `${Math.round(p99)} ms`, tone: p99 > 1000 ? "bad" : "ok" },
    { label: "API CPU", value: `${s.apiLoad}%`, tone: s.apiLoad > 100 ? "bad" : "ok" },
    { label: "uploads failed", value: st.failed, tone: st.failed ? "bad" : "ok" },
    { label: "resize backlog", value: s.queue.length, tone: s.queue.length > 60 ? "bad" : "ok" },
    { label: "broken image views", value: st.broken, tone: st.broken ? "bad" : "ok" },
    { label: "duplicate posts", value: st.dups, tone: st.dups ? "bad" : "ok" },
    { label: "GPS leaks", value: st.gpsLeaks, tone: st.gpsLeaks ? "bad" : "ok" },
    { label: "unsafe views", value: st.unsafeViews, tone: st.unsafeViews ? "bad" : "ok" },
    { label: "likes failed", value: st.likeErr, tone: st.likeErr ? "bad" : "ok" },
    { label: "storage / month", value: `$${bill(s)}K`, tone: s.tiering ? "accent" : "bad" },
    { label: "deleted but served", value: st.zombieViews, tone: st.zombieViews ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Upload pipeline">
        <Seg value={s.processing} options={[["async", "resize on a queue"], ["sync", "resize in the request"]]} onChange={(v) => act((x) => { x.processing = v; })} />
        <Seg value={s.publish} options={[["ready", "publish when ready"], ["now", "publish immediately"]]} onChange={(v) => act((x) => { x.publish = v; })} />
        <Toggle on={s.idem} label="Idempotency key on POST /posts" onChange={(v) => act((x) => { x.idem = v; })} />
        <Toggle on={s.exif} label="Strip EXIF (GPS) from variants" onChange={(v) => act((x) => { x.exif = v; })} />
        <Seg value={s.moderation} options={[["gate", "safety check before publish"], ["after", "check in a later batch"]]} onChange={(v) => act((x) => { x.moderation = v; })} />
      </G>
      <G title="Engagement & storage">
        <Seg value={s.counter} options={[["sharded", "sharded like counter"], ["row", "one counter row"]]} onChange={(v) => act((x) => { x.counter = v; })} />
        <Toggle on={s.tiering} label="Originals to cold storage after 30 days" onChange={(v) => act((x) => { x.tiering = v; })} />
        <Seg value={s.onDelete} options={[["purge", "delete purges CDN"], ["ttl", "wait for CDN TTL"]]} onChange={(v) => act((x) => { x.onDelete = v; })} />
      </G>
      <G title="Load">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.rate = x.rate >= 60 ? 20 : 60; emit(x, `Uploads now ${x.rate}/s.`, "info"); })}>{s.rate >= 60 ? "End the spike" : "Upload spike ×3"}</button>
          <button className="btn" onClick={() => act((x) => { x.likeRate = x.likeRate ? 0 : 3000; if (x.likeRate) createPost(x, { celeb: true }); })}>{s.likeRate ? "Stop celebrity likes" : "Celebrity post"}</button>
          <button className="btn" onClick={() => act((x) => { x.flaky = !x.flaky; })}>{s.flaky ? "Stable network" : "Flaky network"}</button>
        </div>
      </G>
    </>
  );

  const recent = s.posts.slice(-12).reverse();
  return (
    <Shell name="photos" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>uploads</em><b>{s.rate}/s → object storage</b></span>
        <span className={s.apiLoad > 100 ? "is-bad" : ""}><em>API (create post)</em><b>{s.apiLoad}% · {s.processing === "sync" ? "resizing inline" : "enqueue only"}</b></span>
        <span className={s.queue.length > 60 ? "is-bad" : ""}><em>resize queue</em><b>{s.queue.length} waiting · workers {s.workers}/s</b></span>
        <span><em>variants</em><b>150 · 320 · 640 · 1080 px</b></span>
        {s.likeRate > 0 && <span className={s.counter === "row" ? "is-bad" : "is-ok"}><em>celebrity likes</em><b>{s.likes.toLocaleString()} · p99 {s.likeLat} ms</b></span>}
      </div>
      <div className="sim-label">Latest posts</div>
      <div className="sim-grid">
        {recent.map((p) => {
          const hidden = p.unsafe && p.checkedAt;
          return (
            <div key={p.id} className={`sim-card ${p.deletedAt ? "is-off" : hidden ? "is-off" : p.state === "processing" ? "is-warn" : p.dup ? "is-down" : "is-ok"}`}>
              <span className="sim-card-head"><b>#{p.id}{p.celeb ? " ⭐" : ""}</b><span className={`sim-tag ${p.state === "ready" ? "is-ok" : ""}`}>{p.deletedAt ? "deleted" : hidden ? "removed" : p.state}</span></span>
              <span className="small muted">{p.dup ? "duplicate" : p.unsafe ? (p.checkedAt ? "unsafe, removed" : "unsafe, unchecked") : p.gps && !s.exif ? "GPS in EXIF" : "clean"}</span>
            </div>
          );
        })}
        {!recent.length && <span className="small muted">No posts yet: press ▶ Run.</span>}
      </div>
      {s.likeRate > 0 && (
        <>
          <div className="sim-label">Like counter for the celebrity post</div>
          <div className="sim-grid">
            {(s.counter === "row" ? [0] : Array.from({ length: 8 }, (_, i) => i)).map((i) => (
              <div key={i} className={`sim-card ${s.counter === "row" ? "is-down" : "is-ok"}`}>
                <span className="sim-card-head"><b>{s.counter === "row" ? "post_likes row" : `shard ${i}${i === 7 ? " … 31" : ""}`}</b></span>
                <span className="small muted">{s.counter === "row" ? `${s.likeRate}/s vs ~${ROW_CAP}/s` : `~${Math.round(s.likeRate / SHARDS)}/s each`}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}

export const __photos = { init, step, SCN };
