"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Web crawler over a small simulated web: frontier with per-host back queues (or one global queue),
   priority vs FIFO, robots.txt, DNS cache, URL normalisation + seen-set (exact or Bloom), content
   dedupe (mirror), a calendar trap with per-host budgets, a fragile small site, and recrawl scheduling
   (uniform vs adaptive) for a news site whose section pages change every 4 ticks. */

interface Host { name: string; n: number; rate: number; cap: number; imp: number; trap?: boolean; mirrorOf?: number; robots?: string[]; news?: boolean; small?: boolean }
const HOSTS: Host[] = [
  { name: "wiki.example", n: 240, rate: 4, cap: 10, imp: 3 },
  { name: "news.example", n: 60, rate: 4, cap: 8, imp: 3, news: true },
  { name: "shop.example", n: 200, rate: 4, cap: 10, imp: 1, robots: ["/cart/", "/account/"] },
  { name: "docs.example", n: 120, rate: 3, cap: 6, imp: 2 },
  { name: "docs-mirror.net", n: 120, rate: 3, cap: 6, imp: 1, mirrorOf: 3 },
  { name: "tinyblog.net", n: 30, rate: 1, cap: 1, imp: 1, small: true },
  { name: "events-cal.org", n: Infinity, rate: 4, cap: 8, imp: 1, trap: true },
];
const SLOTS = 20;
const SECTIONS = 10; // news pages 0–9 change every PERIOD ticks
const PERIOD = 4;
const budgetOf = (h: Host) => (h.trap ? 30 : h.n);

type Res = "stored" | "dup-url" | "dup-content" | "robots" | "503" | "banned" | "trap" | "refresh" | "unchanged";
interface Url { h: number; path: string; raw: string; depth: number; prio: number; seq: number; revisit?: boolean }
interface St {
  tick: number; log: LogLine[]; seed: number;
  polite: boolean; priority: boolean; robots: boolean; dns: boolean; normalize: boolean; seenMode: "exact" | "bloom" | "off"; simhash: boolean; trapGuard: boolean; recrawl: "adaptive" | "uniform";
  hostQ: Url[][]; globalQ: Url[]; seq: number;
  seen: Set<string>; fetchedKeys: Set<string>; content: Map<string, number>; robotsLoaded: boolean[];
  perHostFetched: number[]; overLimit: number[]; demoted: boolean[]; wasteHist: [number, number][]; banned: boolean[]; tickReq: number[];
  newsStored: Map<number, number>; revisitAt: Map<number, number>; interval: Map<number, number>;
  recent: { url: string; res: Res }[];
  stats: { fetched: number; useful: number; wasted: number; dupUrl: number; dupContent: number; robots: number; over: number; trap: number; bloomMiss: number; refresh: number };
  lastFetched: number;
  flags: Record<string, boolean>;
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const fmtN = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(0)}G` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${n}`);

function init(seed = 9): St {
  const H = HOSTS.length;
  const s: St = {
    tick: 0, log: [], seed,
    polite: true, priority: true, robots: true, dns: true, normalize: true, seenMode: "exact", simhash: true, trapGuard: true, recrawl: "adaptive",
    hostQ: HOSTS.map(() => []), globalQ: [], seq: 0,
    seen: new Set(), fetchedKeys: new Set(), content: new Map(), robotsLoaded: HOSTS.map(() => false),
    perHostFetched: Array(H).fill(0), overLimit: Array(H).fill(0), demoted: Array(H).fill(false), wasteHist: [], banned: Array(H).fill(false), tickReq: Array(H).fill(0),
    newsStored: new Map(), revisitAt: new Map(), interval: new Map(),
    recent: [],
    stats: { fetched: 0, useful: 0, wasted: 0, dupUrl: 0, dupContent: 0, robots: 0, over: 0, trap: 0, bloomMiss: 0, refresh: 0 },
    lastFetched: 0, flags: {}, script: [],
  };
  HOSTS.forEach((h, i) => { if (!h.mirrorOf) enqueue(s, { h: i, path: h.trap ? "/cal/0" : "/p/0", raw: h.trap ? "/cal/0" : "/p/0", depth: 0 }); });
  enqueue(s, { h: 4, path: "/p/0", raw: "/p/0", depth: 2 }); // the mirror is found via a link later in real life
  return s;
}

const keyOf = (s: St, u: { h: number; path: string; raw: string }) => `${HOSTS[u.h].name}${s.normalize ? u.path : u.raw}`;
const prioOf = (u: { h: number; depth: number }) => HOSTS[u.h].imp * 10 - u.depth;

function enqueue(s: St, u: Omit<Url, "prio" | "seq">, force = false) {
  const host = HOSTS[u.h];
  if (!force) {
    if (s.demoted[u.h]) return; // mirror: crawled only via its canonical twin
    if (s.robots && host.robots?.some((p) => u.path.startsWith(p))) return; // filtered before it costs anything
    if (s.trapGuard && (u.depth > 12 || s.perHostFetched[u.h] + s.hostQ[u.h].length >= budgetOf(host))) { if (host.trap) once(s, "trap-capped", `events-cal.org reached its crawl budget (depth/URL limit): no more calendar pages are queued.`, "ok"); return; }
    const k = keyOf(s, u);
    if (s.seenMode !== "off") {
      if (s.seen.has(k)) return;
      if (s.seenMode === "bloom" && rnd(s) < 0.01) { s.stats.bloomMiss++; return; } // false positive: never-seen URL skipped
      s.seen.add(k);
    }
  }
  const full: Url = { ...u, prio: prioOf(u) + (u.revisit ? 50 : 0), seq: s.seq++ };
  s.hostQ[u.h].push(full); s.globalQ.push(full);
}

/* outgoing links of a page (deterministic) */
function links(s: St, u: Url): Omit<Url, "prio" | "seq">[] {
  const host = HOSTS[u.h]; const out: Omit<Url, "prio" | "seq">[] = []; const d = u.depth + 1;
  const variant = (path: string, k: number) => (k % 3 === 0 ? `${path}?utm_source=feed` : k % 5 === 0 ? `${path}?sessionid=${s.tick}${k}` : path);
  if (host.trap) {
    const m = Number(u.path.split("/")[2]);
    [`/cal/${m + 1}`, `/cal/${m + 2}`, `/cal/${m}/e1`, `/cal/${m}/e2`, `/cal/${m}/e3`].forEach((p) => out.push({ h: u.h, path: p, raw: p, depth: d }));
    return out;
  }
  const i = Number(u.path.split("/")[2]) || 0;
  [(i * 3 + 1) % host.n, (i * 7 + 2) % host.n, (i + 1) % host.n].forEach((j, k) => out.push({ h: u.h, path: `/p/${j}`, raw: variant(`/p/${j}`, i + k), depth: d }));
  if (host.robots) out.push({ h: u.h, path: `/cart/${i}`, raw: `/cart/${i}`, depth: d }, { h: u.h, path: `/account/${i}`, raw: `/account/${i}`, depth: d });
  const xh = (u.h + 1 + (i % 5)) % HOSTS.length;
  if (i % 4 === 0 && !HOSTS[xh].mirrorOf) out.push({ h: xh, path: HOSTS[xh].trap ? `/cal/${i % 6}` : `/p/${(i * 13) % HOSTS[xh].n}`, raw: HOSTS[xh].trap ? `/cal/${i % 6}` : `/p/${(i * 13) % HOSTS[xh].n}`, depth: d });
  if (u.h === 3 && i % 10 === 0) out.push({ h: 4, path: `/p/${i}`, raw: `/p/${i}`, depth: d }); // docs link to the mirror
  return out;
}

function fetchOne(s: St, u: Url): Res {
  const host = HOSTS[u.h];
  s.tickReq[u.h]++;
  if (s.banned[u.h]) return "banned";
  if (s.tickReq[u.h] > host.cap) {
    s.overLimit[u.h]++; s.stats.over++;
    if (host.small && s.overLimit[u.h] >= 6 && !s.banned[u.h]) { s.banned[u.h] = true; emit(s, `${host.name} (a one-server blog) got ${s.overLimit[u.h]} requests above what it can serve and has blocked our crawler. Its pages are lost to the crawl.`, "bad"); }
    s.hostQ[u.h].push(u); s.globalQ.push(u); // retried later
    return "503";
  }
  if (!s.robots && host.robots?.some((p) => u.path.startsWith(p))) { s.stats.robots++; return "robots"; }
  const key = keyOf(s, u);
  const nkey = `${host.name}${u.path}`;
  if (u.revisit) {
    const i = Number(u.path.split("/")[2]);
    const cur = i < SECTIONS ? Math.floor(s.tick / PERIOD) : 0;
    const had = s.newsStored.get(i) ?? -1;
    s.newsStored.set(i, cur); s.stats.refresh++;
    scheduleRevisit(s, i, cur !== had);
    return cur !== had ? "refresh" : "unchanged";
  }
  if (s.fetchedKeys.has(nkey)) { s.stats.dupUrl++; return "dup-url"; }
  s.fetchedKeys.add(key); s.fetchedKeys.add(nkey);
  s.perHostFetched[u.h]++;
  if (host.trap) { s.stats.trap++; links(s, u).forEach((l) => enqueue(s, l)); return "trap"; }
  const ckey = host.mirrorOf !== undefined ? `${host.mirrorOf}:${u.path}` : `${u.h}:${u.path}`;
  if (s.content.has(ckey)) {
    if (s.simhash) {
      s.stats.dupContent++;
      if (!s.demoted[u.h]) { s.demoted[u.h] = true; const dropped = s.hostQ[u.h].length; s.hostQ[u.h] = []; s.globalQ = s.globalQ.filter((x) => x.h !== u.h); emit(s, `SimHash: ${host.name}${u.path} is a near-duplicate of a stored docs.example page → not stored, links not re-parsed. ${host.name} marked as a mirror: ${dropped ? `${dropped} queued URL${dropped === 1 ? "" : "s"} dropped, ` : ""}no more queued.`, "ok"); }
      return "dup-content";
    }
    s.stats.dupContent++; s.content.set(ckey, s.content.get(ckey)! + 1);
    once(s, "dupstore", `${host.name}${u.path} has the same content as a stored docs.example page, but without content dedupe it's stored again.`, "bad");
    links(s, u).forEach((l) => enqueue(s, l));
    return "dup-content";
  }
  s.content.set(ckey, 1); s.stats.useful++;
  if (host.news) { const i = Number(u.path.split("/")[2]); s.newsStored.set(i, i < SECTIONS ? Math.floor(s.tick / PERIOD) : 0); scheduleRevisit(s, i, true); }
  links(s, u).forEach((l) => enqueue(s, l));
  return "stored";
}

function scheduleRevisit(s: St, i: number, changed: boolean) {
  let iv = s.interval.get(i) ?? 8;
  if (s.recrawl === "adaptive") iv = changed ? Math.max(2, Math.floor(iv / 2)) : Math.min(32, iv * 2);
  else iv = 8;
  s.interval.set(i, iv); s.revisitAt.set(i, s.tick + iv);
}

function take(s: St, budget: number): Url[] {
  const out: Url[] = [];
  const order = (a: Url, b: Url) => (s.priority ? b.prio - a.prio : 0) || a.seq - b.seq;
  if (s.polite) {
    // back queues: each host at most `rate` per tick, hosts visited in priority order of their head URL
    const hosts = HOSTS.map((_, i) => i).filter((i) => s.hostQ[i].length).sort((a, b) => order(s.hostQ[a].slice().sort(order)[0], s.hostQ[b].slice().sort(order)[0]));
    for (const h of hosts) {
      s.hostQ[h].sort(order);
      const n = Math.min(HOSTS[h].rate, s.hostQ[h].length, budget - out.length);
      out.push(...s.hostQ[h].splice(0, n));
      if (out.length >= budget) break;
    }
    const taken = new Set(out); s.globalQ = s.globalQ.filter((u) => !taken.has(u));
  } else {
    s.globalQ.sort(order);
    out.push(...s.globalQ.splice(0, budget));
    const taken = new Set(out); s.hostQ = s.hostQ.map((q) => q.filter((u) => !taken.has(u)));
  }
  return out;
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  s.tickReq = HOSTS.map(() => 0);
  // due revisits for news pages
  for (const [i, t] of s.revisitAt) if (t <= s.tick && !s.hostQ[1].some((u) => u.revisit && u.path === `/p/${i}`)) { s.revisitAt.delete(i); enqueue(s, { h: 1, path: `/p/${i}`, raw: `/p/${i}`, depth: 1, revisit: true }, true); }

  let budget = SLOTS;
  if (s.robots) HOSTS.forEach((h, i) => { if (!s.robotsLoaded[i] && s.hostQ[i].length && budget > 0) { s.robotsLoaded[i] = true; budget--; if (h.robots) emit(s, `Fetched ${h.name}/robots.txt: Disallow ${h.robots.join(", ")} (cached 24 h).`); } });
  const perFetch = s.dns ? 1 : 2; // without a DNS cache each fetch also waits on a resolver
  const batch = take(s, Math.floor(budget / perFetch));
  let wasted = 0;
  for (const u of batch) {
    const res = fetchOne(s, u);
    s.stats.fetched++;
    if (res !== "stored" && res !== "refresh") wasted++;
    s.recent.unshift({ url: `${HOSTS[u.h].name}${u.raw}`, res }); if (s.recent.length > 9) s.recent.length = 9;
  }
  s.stats.wasted += wasted; s.lastFetched = batch.length;
  s.wasteHist.push([batch.length, wasted]); if (s.wasteHist.length > 5) s.wasteHist.shift();
  if (!s.dns) once(s, "dns", `No DNS cache: every fetch first waits on a resolver, so ${SLOTS} fetcher slots only complete ~${Math.floor(SLOTS / 2)} fetches a tick.`, "bad");
  if (!s.polite) { const hot = s.tickReq.findIndex((n, i) => n > HOSTS[i].cap); if (hot >= 0) once(s, `over-${hot}`, `One global queue: ${s.tickReq[hot]} requests hit ${HOSTS[hot].name} this tick (it can take ${HOSTS[hot].cap}).`, "bad"); }
  if (!s.robots && s.stats.robots) once(s, "robots", `Fetched shop.example/cart/… and /account/…: robots.txt disallows these paths.`, "bad");
  if (s.seenMode === "off" || !s.normalize) { const d = s.stats.dupUrl; if (d >= 20) once(s, `dupurl-${s.seenMode}-${s.normalize}`, s.seenMode === "off" ? "No seen-set: pages already crawled are queued and fetched again every time a link to them is found." : "Without normalisation, ?utm_source and ?sessionid variants look like new URLs: the same pages are fetched again.", "bad"); }
  if (!s.trapGuard && s.stats.trap >= 20) once(s, "trap", `events-cal.org keeps generating 'next month' links: ${s.hostQ[6].length} calendar URLs queued and growing.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A polite, deduplicated crawl",
    watch: "20 fetcher slots a tick. Back queues give each host at most its allowed rate (the blog 1, wiki 4…), priority sends wiki and news first, robots.txt is loaded once per host, URLs are normalised and checked against the seen-set, the mirror is caught by SimHash, and the calendar stops at its budget. About 9 in 10 fetches store a new page; the rest are calendar pages up to its budget and news recrawls.",
    lesson: "Priority decides what to crawl, per-host queues decide when; dedupe URLs and content before they cost a fetch.",
    setup: () => {},
  },
  {
    id: "impolite", tag: "gotcha", title: "One global queue hammers a small site",
    watch: "Politeness is OFF: one global queue in discovery order. tinyblog.net links mostly to itself, so its URLs bunch up and many are fetched in the same tick from a server that can handle 1. Over-limit requests pile up and the blog blocks the crawler, losing its pages for good. At t10 per-host back queues with rate limits are on (too late for the blog).",
    lesson: "Never let one queue decide timing: one back queue per host, one connection, a delay that grows with the host's response time.",
    setup: (s) => { s.polite = false; s.priority = false; at(s, 10, (x) => { x.polite = true; x.priority = true; emit(x, "Per-host back queues + priority ON.", "ok"); }); },
  },
  {
    id: "robots", tag: "gotcha", title: "Ignoring robots.txt",
    watch: "robots.txt is not loaded. shop.example disallows /cart/ and /account/, but every product page links to both, so the crawler fetches them (robots violations, wasted fetches). At t10 robots.txt is fetched once per host and cached; disallowed links are dropped before they're queued.",
    lesson: "Load and cache robots.txt per host and filter disallowed paths before enqueueing.",
    setup: (s) => { s.robots = false; at(s, 10, (x) => { x.robots = true; x.hostQ[2] = x.hostQ[2].filter((u) => !HOSTS[2].robots!.some((p) => u.path.startsWith(p))); x.globalQ = x.globalQ.filter((u) => !(u.h === 2 && HOSTS[2].robots!.some((p) => u.path.startsWith(p)))); emit(x, "robots.txt honoured: disallowed URLs removed from the frontier.", "ok"); }); },
  },
  {
    id: "dns", tag: "scale", title: "DNS without a cache",
    watch: "No DNS cache: every fetch starts with a resolver round trip, so fetcher slots spend half their time waiting and pages per tick halve. At t8 a local caching resolver is on and throughput doubles with the same fetchers.",
    lesson: "Cache DNS and resolve asynchronously; otherwise the resolver, not the network, limits the crawl.",
    setup: (s) => { s.dns = false; at(s, 8, (x) => { x.dns = true; emit(x, "Local caching DNS resolver ON.", "ok"); }); },
  },
  {
    id: "dupes", tag: "gotcha", title: "Same page, many URLs",
    watch: "Normalisation and the seen-set are OFF: links carry ?utm_source and ?sessionid variants, and pages already crawled are queued again whenever another link points to them. Duplicate fetches climb (wasted %). At t10 URLs are normalised and checked against an exact seen-set; at t16 the set becomes a Bloom filter: ~60× less memory, and ~1% of new URLs are skipped by false positives.",
    lesson: "Normalise every URL and check a seen-set before enqueueing. A Bloom filter trades a little coverage for a lot of memory.",
    setup: (s) => {
      s.normalize = false; s.seenMode = "off";
      at(s, 10, (x) => {
        x.normalize = true; x.seenMode = "exact";
        // build the seen-set from what was fetched and drop queued URLs that normalise to something already known
        const before = x.globalQ.length;
        x.fetchedKeys.forEach((k) => x.seen.add(k));
        const keep = new Set<Url>();
        for (const u of x.globalQ) { const k = keyOf(x, u); if (u.revisit || !x.seen.has(k)) { if (!u.revisit) x.seen.add(k); keep.add(u); } }
        x.globalQ = x.globalQ.filter((u) => keep.has(u)); x.hostQ = x.hostQ.map((q) => q.filter((u) => keep.has(u)));
        emit(x, `URL normalisation + exact seen-set ON: the frontier is deduped too, ${before} queued URLs → ${x.globalQ.length}.`, "ok");
      });
      at(s, 16, (x) => { x.seenMode = "bloom"; emit(x, "Seen-set switched to a Bloom filter (1% false positives).", "ok"); });
    },
  },
  {
    id: "mirror", tag: "gotcha", title: "A mirror site",
    watch: "docs-mirror.net serves exactly the same pages as docs.example. Without content dedupe each mirror page is stored again and its links parsed again (duplicate content). At t10 checksum + SimHash are on: mirror pages are recognised and dropped after one fetch.",
    lesson: "Dedupe by content as well as by URL: checksums for exact copies, SimHash for near-duplicates.",
    setup: (s) => { s.simhash = false; at(s, 10, (x) => { x.simhash = true; emit(x, "Content dedupe (checksum + SimHash) ON.", "ok"); }); },
  },
  {
    id: "trap", tag: "failure", title: "An infinite calendar",
    watch: "Trap guards are OFF. events-cal.org links every month to the next month and to event pages, forever. Each calendar fetch queues 4 more URLs: the frontier for that host grows without bound and calendar fetches take slots every tick (trap pages). At t12 a depth limit and per-host budget are on and the calendar stops at its budget.",
    lesson: "Bound every host: depth and URL-length limits, a crawl budget per host, and pattern detection.",
    setup: (s) => { s.trapGuard = false; s.priority = false; at(s, 12, (x) => { x.trapGuard = true; x.priority = true; x.hostQ[6] = x.hostQ[6].slice(0, 2); x.globalQ = x.globalQ.filter((u) => u.h !== 6 || x.hostQ[6].includes(u)); emit(x, "Depth limit + per-host budget ON; queued calendar URLs dropped.", "ok"); }); },
  },
  {
    id: "fresh", tag: "scale", title: "Recrawl: same schedule vs change rate",
    watch: "news.example's 10 section pages change every 4 ticks; its 50 articles never change. With a uniform schedule every page is revisited every 8 ticks: lots of refetches of unchanged articles, and the sections are stale most of the time (stale copies). At t20 revisits adapt to each page's observed change rate: sections every 2–4 ticks, articles stretch out to every 32.",
    lesson: "Revisit pages according to how often they actually change (and how important they are), not on one schedule.",
    setup: (s) => { s.recrawl = "uniform"; at(s, 20, (x) => { x.recrawl = "adaptive"; emit(x, "Recrawl interval now adapts to each page's change history.", "ok"); }); },
  },
];

export function CrawlerPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Seeds queued for ${HOSTS.length} hosts. ${SLOTS} fetcher slots per tick.`, "ok");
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
    Object.assign(n, { polite: o.polite, priority: o.priority, robots: o.robots, dns: o.dns, normalize: o.normalize, seenMode: o.seenMode, simhash: o.simhash, trapGuard: o.trapGuard, recrawl: o.recrawl });
    hello(n); ref.current = n; setActive(null); force();
  };

  const st = s.stats;
  const [wf, ww] = s.wasteHist.reduce(([a, b], [f, w]) => [a + f, b + w], [0, 0]);
  const wastePct = wf ? Math.round((ww / wf) * 100) : 0;
  // a section is stale once it changed 2+ ticks ago and our stored copy is older
  const ver = Math.floor(s.tick / PERIOD), sinceChange = s.tick - ver * PERIOD;
  const staleNews = [...Array(SECTIONS).keys()].filter((i) => s.newsStored.has(i) && ((s.newsStored.get(i) ?? 0) < ver - 1 || ((s.newsStored.get(i) ?? 0) < ver && sinceChange >= 2))).length;
  const frontier = s.hostQ.reduce((a, q) => a + q.length, 0);
  const metrics: Metric[] = [
    { label: "fetches this tick", value: s.lastFetched, tone: s.lastFetched < SLOTS / 2 && s.tick > 2 ? "bad" : "accent" },
    { label: "new pages stored", value: st.useful, tone: "ok" },
    { label: "wasted fetches (last 5 ticks)", value: `${wastePct}%`, tone: wastePct > 25 ? "bad" : "ok" },
    { label: "requests over a site's limit", value: st.over, tone: st.over ? "bad" : "ok" },
    { label: "robots.txt violations", value: st.robots, tone: st.robots ? "bad" : "ok" },
    { label: "trap pages fetched", value: st.trap, tone: st.trap > 40 ? "bad" : undefined },
    { label: "duplicate content fetched", value: st.dupContent, tone: st.dupContent && !s.simhash ? "bad" : undefined },
    { label: `stale news sections (of ${SECTIONS})`, value: staleNews, tone: staleNews > 3 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Frontier & fetching">
        <Toggle on={s.polite} label="Per-host back queues (politeness)" onChange={(v) => act((x) => { x.polite = v; })} />
        <Toggle on={s.priority} label="Priority (importance) order" onChange={(v) => act((x) => { x.priority = v; })} />
        <Toggle on={s.robots} label="Obey robots.txt" onChange={(v) => act((x) => { x.robots = v; })} />
        <Toggle on={s.dns} label="DNS cache" onChange={(v) => act((x) => { x.dns = v; })} />
        <Toggle on={s.trapGuard} label="Depth limit + per-host budget" onChange={(v) => act((x) => { x.trapGuard = v; })} />
      </G>
      <G title="Dedupe & freshness">
        <Toggle on={s.normalize} label="Normalise URLs" onChange={(v) => act((x) => { x.normalize = v; })} />
        <Seg value={s.seenMode} options={[["exact", "seen-set: exact"], ["bloom", "Bloom 1%"], ["off", "none"]]} onChange={(v) => act((x) => { x.seenMode = v; })} />
        <Toggle on={s.simhash} label="Content dedupe (SimHash)" onChange={(v) => act((x) => { x.simhash = v; })} />
        <Seg value={s.recrawl} options={[["adaptive", "recrawl by change rate"], ["uniform", "every 8 ticks"]]} onChange={(v) => act((x) => { x.recrawl = v; })} />
      </G>
    </>
  );

  const RES: Record<Res, [string, string]> = {
    stored: ["new page stored", "is-ok"], "dup-url": ["already fetched (same page, other URL)", "is-bad"], "dup-content": ["duplicate content", "is-warn"], robots: ["robots.txt disallows", "is-bad"],
    "503": ["503: site overloaded", "is-bad"], banned: ["403: crawler blocked", "is-bad"], trap: ["calendar trap page", "is-warn"], refresh: ["recrawl: changed", "is-ok"], unchanged: ["recrawl: unchanged (wasted)", "is-warn"],
  };
  const seenBytes = s.seenMode === "bloom" ? 1.25 : 8;
  return (
    <Shell name="crawler" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>frontier</em><b>{frontier} URLs</b></span>
        <span className={!s.dns ? "is-bad" : ""}><em>fetchers</em><b>{s.lastFetched}/{SLOTS} slots{!s.dns ? " (DNS waits)" : ""}</b></span>
        <span><em>seen-set</em><b>{s.seenMode === "off" ? "none" : `${fmtN(s.seen.size)} URLs`}</b></span>
        <span><em>at 10B URLs</em><b>{s.seenMode === "off" ? "—" : `${fmtN(10e9 * seenBytes)}B ${s.seenMode === "bloom" ? "(Bloom)" : "(8-byte hashes)"}`}</b></span>
        {st.bloomMiss > 0 && <span><em>Bloom false positives</em><b>{st.bloomMiss} URLs skipped</b></span>}
      </div>
      <div className="sim-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {HOSTS.map((h, i) => {
          const over = s.tickReq[i] > h.cap;
          return (
            <div key={h.name} className={`sim-card ${s.banned[i] ? "is-down" : over ? "is-warn" : ""}`}>
              <span className="sim-card-head"><b className="sim-mono" style={{ fontSize: "0.74rem" }}>{h.name}</b><span className={`sim-tag ${s.banned[i] ? "is-bad" : over ? "is-accent" : "is-ok"}`}>{s.banned[i] ? "blocked us" : h.trap ? "trap" : h.mirrorOf !== undefined ? "mirror" : `≤${h.rate}/tick`}</span></span>
              <span className={`sim-bar ${over ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, (s.tickReq[i] / h.cap) * 100)}%` }} /><em>{s.tickReq[i]} req this tick / site handles {h.cap}</em></span>
              <span className="small muted">{s.perHostFetched[i]} fetched · {s.hostQ[i].length} queued</span>
            </div>
          );
        })}
      </div>
      <div className="sim-label">Latest fetches</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>URL</th><th>result</th></tr></thead>
          <tbody>
            {s.recent.map((r, i) => (
              <tr key={i} className={RES[r.res][1]}><td className="sim-mono">{r.url}</td><td>{RES[r.res][0]}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
