"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Image CDN & avatar service. 1 tick = 1 s; 20,000 image requests/s here stands for ~2M/s in production.
   URL: /img/{id}/{version}/w_{width}.{fmt}?sig=…  →  200 CDN edges → origin shield → transform service
   (resize + encode, CPU bound) → variant store (already-transformed outputs) → originals in object storage.
   Around it: request coalescing at the shield, allowed size buckets + signed URLs, format negotiation in the
   cache key, versioned avatar URLs vs a fixed URL with a TTL, pixel limits against decompression bombs,
   and responsive sizes / modern formats for bytes on the wire. */

const RPS = 20000;
const XF_CAP = 600;       // transforms/s the service can do
const EDGES = 200;

interface St {
  tick: number; log: LogLine[]; seed: number;
  shield: boolean; buckets: boolean; key: "normalized" | "raw" | "none"; urls: "versioned" | "fixed"; limits: boolean; variants: boolean; bytes: "responsive" | "original";
  attack: number; bombAt: number; downUntil: number; avatarAt: number; evict: boolean;
  edgeHit: number; toShield: number; toXf: number; xfLoad: number; lat: number[];
  stats: { errors: number; stale: number; broken: number; transforms: number; crashes: number };
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

function init(seed = 31): St {
  return {
    tick: 0, log: [], seed,
    shield: true, buckets: true, key: "normalized", urls: "versioned", limits: true, variants: true, bytes: "responsive",
    attack: 0, bombAt: 0, downUntil: 0, avatarAt: 0, evict: false,
    edgeHit: 0, toShield: 0, toXf: 0, xfLoad: 0, lat: [],
    stats: { errors: 0, stale: 0, broken: 0, transforms: 0, crashes: 0 },
    script: [],
  };
}

const kb = (s: St) => (s.bytes === "responsive" ? 38 : 1400);
/** egress per day for the production fleet (2M img/s), $K, at $0.01/GB */
const egress = (s: St) => Math.round((2e6 * 86400 * kb(s) * 1e3) / 1e9 * 0.01 / 1000);

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));

  // ── edge cache ──
  // random widths (an attacker or a buggy client) are unique cache keys; with buckets they snap to 6 sizes, with signed URLs they're rejected
  const attackShare = s.attack && !s.buckets ? s.attack : 0;
  let hit = s.evict ? 0.82 : 0.95;
  if (s.key === "raw") hit *= 0.78;               // every distinct Accept header string is its own cache entry
  s.edgeHit = hit * (1 - attackShare);
  const misses = RPS * (1 - s.edgeHit);
  // ── shield: one regional cache in front of the origin, collapsing duplicate misses from 200 edges ──
  s.toShield = Math.round(misses);
  let toOrigin = s.shield ? misses * 0.22 + RPS * attackShare * 0.95 : misses;   // attack keys are unique: the shield can't collapse them
  // ── variant store: transformed outputs saved in object storage, so an evicted variant isn't re-encoded ──
  const xfNeeded = s.variants ? toOrigin * (attackShare > 0 ? 0.92 : 0.15) : toOrigin;
  s.toXf = Math.round(xfNeeded);
  let cap = XF_CAP;
  if (s.downUntil > s.tick) cap = 0;
  s.xfLoad = Math.round((xfNeeded / XF_CAP) * 100);
  const served = Math.min(xfNeeded, cap);
  const failed = xfNeeded - served;
  s.stats.transforms += served;
  if (failed > 0) { s.stats.errors += Math.round(failed); if (s.tick % 3 === 0) emit(s, cap === 0 ? `Transform service is down (crash loop): ${Math.round(failed)} image requests/s fail; new and evicted variants are broken images.` : `Transform service at ${s.xfLoad}% CPU: ${Math.round(failed)} requests/s get 503s or time out.`, "bad"); }
  // latencies
  for (let i = 0; i < 80; i++) {
    const r = rnd(s);
    let ms: number;
    if (r < s.edgeHit) ms = 8 + rnd(s) * 12;
    else if (r < s.edgeHit + (1 - s.edgeHit) * (1 - xfNeeded / Math.max(1, misses))) ms = 40 + rnd(s) * 50;
    else ms = s.xfLoad > 100 || cap === 0 ? 1500 + rnd(s) * 1500 : 120 + rnd(s) * 150 * (1 + s.xfLoad / 100);
    ms += (kb(s) / 1500) * 1000 * (s.bytes === "original" ? 0.6 : 0.6);   // time to download on a phone (~1.5 MB/s)
    s.lat.push(ms);
  }
  while (s.lat.length > 600) s.lat.shift();

  // ── decompression bomb ──
  if (s.bombAt && s.tick >= s.bombAt && !s.limits && s.downUntil <= s.tick && (s.tick - s.bombAt) % 6 === 0) {
    s.downUntil = s.tick + 4; s.stats.crashes++;
    emit(s, "A 30,000 × 30,000 PNG (a few MB compressed, 3.6 GB decoded) was requested: transform workers run out of memory and restart. The retry crashes them again.", "bad");
  }

  // ── avatar change ──
  if (s.avatarAt && s.tick >= s.avatarAt) {
    const since = s.tick - s.avatarAt;
    if (s.urls === "fixed" && since < 30) { s.stats.stale += 400; if (since % 6 === 1) emit(s, `Priya changed her profile photo ${since} s ago, but /avatar/priya.jpg is cached for a day: her friends still see the old one (and it varies by edge).`, "bad"); }
  }

  // ── format negotiation ──
  if (s.key === "none") { s.stats.broken += Math.round(RPS * 0.04 * 0.05); if (s.tick % 5 === 0) emit(s, "The cache key ignores the Accept header: an AVIF cached for a Chrome user is served to an old browser that can't decode it (broken image).", "bad"); }
  if (s.key === "raw" && s.tick % 7 === 0) emit(s, `The cache key includes the full Accept header: hundreds of variants of the same image per edge, hit ratio down to ${Math.round(s.edgeHit * 100)}%.`, "warn");
  if (attackShare && s.tick % 4 === 0) emit(s, `${Math.round(attackShare * 100)}% of requests ask for random widths (w=1…4000): every one is a cache miss and a fresh transform.`, "bad");
  if (s.bytes === "original" && s.tick % 8 === 0) emit(s, `Phones download the ${kb(s).toLocaleString()} KB original JPEG to show it 80 px wide.`, "warn");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Edge, shield, transform",
    watch: "20,000 image requests/s (≈2M/s in production). 95% are served by one of 200 CDN edges. Edge misses go to a regional shield, which answers most of them and collapses duplicates, so only a few hundred per second reach the origin. Of those, most variants were already transformed and stored; only ~100/s need a fresh resize-and-encode. Phones get a 38 KB WebP sized for the screen.",
    lesson: "Layer caches so the expensive step (transforming) runs for a tiny fraction of requests.",
    setup: () => {},
  },
  {
    id: "noshield", tag: "scale", title: "No origin shield",
    watch: "Edge misses go straight to the origin. A newly popular image misses on all 200 edges at once, and each edge fetches and transforms it separately. Origin traffic is about 4× higher and, with variant storage also off, the transform service is overloaded. At t15 a shield is added: misses from all edges in a region meet in one cache, and concurrent misses for the same key are coalesced into a single fetch.",
    lesson: "An origin shield plus request coalescing turns N edge misses into one origin request.",
    setup: (s) => { s.shield = false; s.variants = false; fix(s, 15, (x) => { x.shield = true; emit(x, "Origin shield on (with request coalescing).", "ok"); }); fix(s, 25, (x) => { x.variants = true; emit(x, "Variant store on: transformed outputs are saved, so evicted variants aren't re-encoded.", "ok"); }); },
  },
  {
    id: "sizes", tag: "failure", title: "Any size you like",
    watch: "The URL accepts any width: /img/123/w_317.webp. At t5 a scraper (or a buggy client) starts requesting random widths for 25% of its traffic. Every request is a new cache key: edges miss, the shield can't help, and each one triggers a fresh transform; the transform service falls over and everyone's new images break. At t15 only 6 widths are allowed (snap to the nearest) and URLs must be signed by the app.",
    lesson: "Never let clients choose arbitrary transform parameters: size buckets plus signed URLs.",
    setup: (s) => { s.buckets = false; at(s, 5, (x) => { x.attack = 0.25; emit(x, "Random-width requests start.", "warn"); }); fix(s, 15, (x) => { x.buckets = true; emit(x, "Widths snap to 64/128/256/512/1024/2048; unsigned URLs are rejected at the edge.", "ok"); }); },
  },
  {
    id: "avatar", tag: "gotcha", title: "Changed avatar, old picture",
    watch: "Avatars live at a fixed URL (/avatar/priya.jpg) cached for a day. At t5 Priya uploads a new photo. Her friends keep seeing the old one, and some edges show the new one while others don't (stale views climb). Switch URLs to 'versioned' and press Reset: the profile API returns /avatar/priya/v9/w_128.webp, a new URL that nothing has cached, so the change shows everywhere immediately and old versions can be cached forever.",
    lesson: "Put a version (or content hash) in the URL and cache it forever, instead of purging a fixed URL.",
    setup: (s) => { s.urls = "fixed"; at(s, 5, (x) => { x.avatarAt = x.tick; emit(x, "Priya uploads a new profile photo.", "info"); }); },
  },
  {
    id: "accept", tag: "gotcha", title: "Formats and the cache key",
    watch: "The service picks AVIF, WebP or JPEG from the browser's Accept header. With the header ignored in the cache key, the first browser to request an image decides its format for everyone: old browsers get AVIF and show a broken image. Including the full Accept header is just as bad the other way: hundreds of different header strings fragment the cache. At t12 the edge maps Accept to one of 3 values (avif / webp / jpeg) and uses only that in the key.",
    lesson: "Normalise negotiation inputs into a few buckets before they reach the cache key.",
    setup: (s) => { s.key = "none"; at(s, 8, (x) => { x.key = "raw"; emit(x, "Fix attempt: cache key now includes the full Accept header.", "warn"); }); fix(s, 16, (x) => { x.key = "normalized"; emit(x, "Edge maps Accept → avif | webp | jpeg and keys on that.", "ok"); }); },
  },
  {
    id: "bomb", tag: "failure", title: "Decompression bomb",
    watch: "Uploads are only checked for file size. At t5 someone uploads a 30,000 × 30,000 PNG that is tiny on disk but decodes to 3.6 GB. Each time it's requested, transform workers run out of memory and restart, taking every in-flight transform with them. At t20 uploads are validated (pixel count, dimensions, real format), transforms run in sandboxed workers with memory limits, and the bad image is quarantined.",
    lesson: "Validate pixels, not bytes, and isolate image decoding: it's untrusted input.",
    setup: (s) => { s.limits = false; at(s, 5, (x) => { x.bombAt = x.tick; }); fix(s, 20, (x) => { x.limits = true; x.downUntil = 0; emit(x, "Pixel limits at upload, sandboxed transforms with memory caps; the image is quarantined.", "ok"); }); },
  },
  {
    id: "evict", tag: "scale", title: "The long tail gets evicted",
    watch: "Most images are rarely viewed, so edges evict them and the hit ratio falls to about 82%. Without a variant store, each of those misses means decoding the original and encoding again, and the transform service is pushed past capacity. At t15 every transformed output is written to a variant bucket in object storage: a miss is now a cheap read, and only brand-new variants are transformed.",
    lesson: "Cache transformed outputs durably; CDN edges are not storage.",
    setup: (s) => { s.variants = false; s.evict = true; fix(s, 15, (x) => { x.variants = true; emit(x, "Transformed variants are stored in object storage (keyed by id/version/size/format).", "ok"); }); },
  },
  {
    id: "bytes", tag: "basics", title: "Bytes on the wire",
    watch: "Clients download the original 1.4 MB JPEG and scale it down on the phone: slow on mobile networks and a huge egress bill (look at egress per day). At t10 pages use srcset / the app asks for the size it displays, in WebP or AVIF: 38 KB per image, faster loads and a fraction of the cost.",
    lesson: "Serve the size the screen needs in a modern format; bytes are the biggest cost and the biggest latency.",
    setup: (s) => { s.bytes = "original"; fix(s, 10, (x) => { x.bytes = "responsive"; emit(x, "Responsive sizes + WebP/AVIF.", "ok"); }); },
  },
];

export function ImageCdnPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${RPS.toLocaleString()} image requests/s across ${EDGES} edges.`, "ok");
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
    n.script = n.script.filter((x) => !x.fix);
    Object.assign(n, { shield: o.shield, buckets: o.buckets, key: o.key, urls: o.urls, limits: o.limits, variants: o.variants, bytes: o.bytes });
    hello(n); ref.current = n; force();
  };

  const lat = [...s.lat].sort((a, b) => a - b);
  const pct = (p: number) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))]) : 0);
  const p50 = pct(0.5), p99 = pct(0.99);
  const st = s.stats;
  const metrics: Metric[] = [
    { label: "edge hit ratio", value: `${Math.round(s.edgeHit * 100)}%`, tone: s.edgeHit < 0.9 ? "bad" : "ok" },
    { label: "transforms needed/s", value: s.toXf, tone: s.xfLoad > 100 ? "bad" : "ok" },
    { label: "transform CPU", value: `${s.downUntil > s.tick ? "down" : s.xfLoad + "%"}`, tone: s.xfLoad > 100 || s.downUntil > s.tick ? "bad" : "ok" },
    { label: "failed images", value: st.errors.toLocaleString(), tone: st.errors ? "bad" : "ok" },
    { label: "load p50 / p99", value: `${p50 >= 1000 ? (p50 / 1000).toFixed(1) + " s" : p50 + " ms"} / ${p99 >= 1000 ? (p99 / 1000).toFixed(1) + " s" : p99 + " ms"}`, tone: p99 > 1000 ? "bad" : "ok" },
    { label: "stale avatar views", value: st.stale.toLocaleString(), tone: st.stale ? "bad" : "ok" },
    { label: "wrong-format images", value: st.broken.toLocaleString(), tone: st.broken ? "bad" : "ok" },
    { label: "avg image", value: `${kb(s).toLocaleString()} KB`, tone: kb(s) > 200 ? "bad" : "ok" },
    { label: "egress / day", value: `$${egress(s).toLocaleString()}K`, tone: kb(s) > 200 ? "bad" : "accent" },
  ];

  const controls = (
    <>
      <G title="Caching">
        <Toggle on={s.shield} label="Origin shield + request coalescing" onChange={(v) => act((x) => { x.shield = v; })} />
        <Toggle on={s.variants} label="Store transformed variants" onChange={(v) => act((x) => { x.variants = v; })} />
        <Seg value={s.key} options={[["normalized", "key: avif|webp|jpeg"], ["raw", "key: full Accept"], ["none", "key ignores Accept"]]} onChange={(v) => act((x) => { x.key = v; })} />
        <Seg value={s.urls} options={[["versioned", "versioned avatar URLs"], ["fixed", "fixed URL + 1 day TTL"]]} onChange={(v) => act((x) => { x.urls = v; })} />
      </G>
      <G title="Safety & bytes">
        <Toggle on={s.buckets} label="Size buckets + signed URLs" onChange={(v) => act((x) => { x.buckets = v; })} />
        <Toggle on={s.limits} label="Pixel limits + sandboxed decode" onChange={(v) => act((x) => { x.limits = v; if (v) x.downUntil = 0; })} />
        <Seg value={s.bytes} options={[["responsive", "sized WebP/AVIF"], ["original", "original JPEG"]]} onChange={(v) => act((x) => { x.bytes = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.attack = x.attack ? 0 : 0.25; })}>{s.attack ? "Stop random sizes" : "Random-size scraper"}</button>
          <button className="btn" onClick={() => act((x) => { x.avatarAt = x.tick; emit(x, "Priya uploads a new profile photo.", "info"); })}>Change an avatar</button>
          <button className="btn" onClick={() => act((x) => { x.bombAt = x.bombAt ? 0 : x.tick; })}>{s.bombAt ? "Remove the bomb image" : "Upload a decompression bomb"}</button>
        </div>
      </G>
    </>
  );

  const down = s.downUntil > s.tick;
  return (
    <Shell name="imagecdn" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>requests</em><b>{RPS.toLocaleString()}/s</b></span>
        <span className={s.edgeHit < 0.9 ? "is-bad" : ""}><em>{EDGES} edges</em><b>{Math.round(s.edgeHit * 100)}% hit · {s.toShield.toLocaleString()} miss/s</b></span>
        <span><em>shield</em><b>{s.shield ? "on · coalescing" : "off"}</b></span>
        <span className={s.xfLoad > 100 || down ? "is-bad" : ""}><em>transform</em><b>{down ? "crash loop" : `${s.toXf}/s of ${XF_CAP}`}</b></span>
        <span><em>originals</em><b>object storage</b></span>
      </div>
      <div className="sim-grid cols-3">
        <div className={`sim-card ${s.edgeHit < 0.9 ? "is-warn" : "is-ok"}`}>
          <span className="sim-card-head"><b>Edge caches</b><span className="sim-tag">{Math.round(s.edgeHit * 100)}%</span></span>
          <span className="sim-bar"><span style={{ width: `${s.edgeHit * 100}%` }} /><em>{s.key === "normalized" ? "key: id/version/width/format" : s.key === "raw" ? "key includes full Accept header" : "key ignores format"}</em></span>
        </div>
        <div className={`sim-card ${s.xfLoad > 100 || down ? "is-down" : "is-ok"}`}>
          <span className="sim-card-head"><b>Transform service</b><span className="sim-tag">{down ? "down" : `${s.xfLoad}%`}</span></span>
          <span className={`sim-bar ${s.xfLoad > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, s.xfLoad)}%` }} /><em>{s.limits ? "sandboxed, pixel limits" : "no limits on decode"}</em></span>
        </div>
        <div className={`sim-card ${s.urls === "fixed" && s.avatarAt && s.tick - s.avatarAt < 30 ? "is-down" : "is-ok"}`}>
          <span className="sim-card-head"><b>Priya's avatar</b><span className="sim-tag">{s.urls === "versioned" ? "v9" : "fixed"}</span></span>
          <span className="small muted sim-mono">{s.urls === "versioned" ? "/avatar/priya/v9/w_128.webp" : "/avatar/priya.jpg (TTL 1 day)"}</span>
        </div>
      </div>
    </Shell>
  );
}

export const __imagecdn = { init, step, SCN };
