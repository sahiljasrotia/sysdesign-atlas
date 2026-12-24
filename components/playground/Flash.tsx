"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Product catalog + flash sale. 1 tick = 1 s. A phone goes on sale at 12:00:00 (t10): 5,000 units, $499
   instead of $999, one per customer. 20,000 shoppers arrive in the first seconds. Product pages come from a
   CDN in front of the catalog service. Checkout reserves a unit (Redis atomic decrement, a locked database
   row, or read-then-write), holds it while the customer pays, and releases abandoned holds. A waiting room
   can meter shoppers into checkout; per-customer limits and verified tokens keep bots out. */

const SALE = 10;
const STOCK = 5000;
const CHECKOUT_CAP = 2000;   // checkout requests/s the service handles
const ADMIT = 400;           // waiting room admits per second
const ROW_CAP = 300;         // reservations/s through one locked inventory row
const ORIGIN_CAP = 3000;     // catalog service page renders/s
const HOLD = 20;             // hold time (20 s here ≈ 10 min)

interface St {
  tick: number; log: LogLine[]; seed: number;
  room: boolean; inventory: "redis" | "row" | "rw"; holdTtl: boolean; limits: boolean; pages: "cdn" | "none"; herdSafe: boolean; price: "purge" | "ttl";
  bots: boolean; priceChangeAt: number; pageTtlAlign: boolean;
  stock: number; sold: number; botUnits: number; queue: number; retry: number; dbBacklog: number;
  holds: { at: number; n: number; abandon: number; bot: number }[]; stuck: number;
  arrivedHumans: number; servedHumans: number;
  lat: number[]; checkoutLoad: number; originLoad: number; hitRatio: number;
  livePrice: number; pagePrice: number; pagePriceUntil: number;
  stats: { errors: number; oversold: number; pageErr: number; wrongPrice: number; soldOutAt: number; timeouts: number };
  script: { at: number; run: (s: St) => void }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const clock = (t: number) => { const sec = t - SALE; const m = sec < 0 ? 59 : 0, ss = sec < 0 ? 60 + sec : sec; return `${sec < 0 ? 11 : 12}:${String(m).padStart(2, "0")}:${String(ss % 60).padStart(2, "0")}`; };

function init(seed = 5): St {
  return {
    tick: 0, log: [], seed,
    room: true, inventory: "redis", holdTtl: true, limits: true, pages: "cdn", herdSafe: true, price: "purge",
    bots: false, priceChangeAt: 0, pageTtlAlign: false,
    stock: STOCK, sold: 0, botUnits: 0, queue: 0, retry: 0, dbBacklog: 0, holds: [], stuck: 0,
    arrivedHumans: 0, servedHumans: 0,
    lat: [], checkoutLoad: 0, originLoad: 0, hitRatio: 98,
    livePrice: 999, pagePrice: 999, pagePriceUntil: 0,
    stats: { errors: 0, oversold: 0, pageErr: 0, wrongPrice: 0, soldOutAt: 0, timeouts: 0 },
    script: [],
  };
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const sec = s.tick - SALE;
  if (sec === 0) { s.livePrice = 499; emit(s, "12:00:00, the sale is live: 5,000 phones at $499.", "warn"); if (s.price === "purge") { s.pagePrice = 499; emit(s, "Price change event purged the cached product page in every CDN region.", "ok"); } }

  // ── product pages ──
  const views = sec < 0 ? 4000 : sec < 6 ? 30000 : 8000;
  if (s.pages === "none") { s.hitRatio = 0; }
  else if (sec >= 0 && sec < 3 && s.pageTtlAlign && !s.herdSafe) s.hitRatio = 5;  // every cached copy expired at 12:00
  else s.hitRatio = 98;
  const misses = s.herdSafe && s.pages === "cdn" ? Math.min(views * (1 - s.hitRatio / 100), 120) : views * (1 - s.hitRatio / 100);
  s.originLoad = Math.round((misses / ORIGIN_CAP) * 100);
  if (misses > ORIGIN_CAP) { const e = Math.round(misses - ORIGIN_CAP); s.stats.pageErr += e; if (s.tick % 2 === 0) emit(s, `${Math.round(misses).toLocaleString()} page requests reached the catalog service (capacity ${ORIGIN_CAP}/s): ${e.toLocaleString()} shoppers got an error page.`, "bad"); }
  // cached page price vs live price
  if (s.pagePrice !== s.livePrice) {
    if (s.price === "ttl" && s.pagePriceUntil && s.tick >= s.pagePriceUntil) { s.pagePrice = s.livePrice; s.pagePriceUntil = 0; emit(s, "Cached product pages finally expired: the right price is showing.", "info"); }
    else { s.stats.wrongPrice += Math.round(views * (s.hitRatio / 100)); if (s.tick % 4 === 0) emit(s, `Cached pages still show $${s.pagePrice} while the real price is $${s.livePrice} (page TTL 60 s).`, "bad"); }
  }
  if (sec === 0 && s.price === "ttl") s.pagePriceUntil = s.tick + 30;

  if (sec < 0) { s.checkoutLoad = 5; return; }

  // ── shoppers arrive ──
  const humansNow = sec < 3 ? 6000 : sec < 15 ? 300 : 50;
  s.arrivedHumans += humansNow;
  const botReq = s.bots ? (s.limits ? 400 : 8000) : 0;     // verified-token + per-account limits block most bot traffic
  // waiting room meters humans (and bots holding a token) into checkout
  let offeredHumans: number, offeredBots: number;
  if (s.room) { s.queue += humansNow; const take = Math.min(s.queue, Math.max(0, ADMIT - Math.round(botReq * 0.05))); s.queue -= take; offeredHumans = take; offeredBots = Math.round(botReq * 0.05); }
  else { offeredHumans = humansNow + s.retry; offeredBots = botReq; }
  s.retry = 0;
  const offered = offeredHumans + offeredBots;
  s.checkoutLoad = Math.round((offered / CHECKOUT_CAP) * 100);
  // an overloaded service does less useful work than its capacity (timeouts, retries, GC, locks)
  const good = offered <= CHECKOUT_CAP ? offered : Math.round(CHECKOUT_CAP * Math.max(0.15, 1 - (offered / CHECKOUT_CAP - 1) * 0.25));
  const failed = offered - good;
  if (failed > 0) {
    s.stats.errors += failed;
    if (!s.room) s.retry += Math.round(failed * (offeredHumans / offered) * 0.8);
    if (s.tick % 2 === 0) emit(s, `Checkout offered ${offered.toLocaleString()} req/s (capacity ${CHECKOUT_CAP}): only ${good.toLocaleString()} succeeded. Everyone else got 503 and hits refresh.`, "bad");
  }
  const goodBots = Math.round(good * (offeredBots / Math.max(1, offered)));
  let goodHumans = good - goodBots;

  // ── reserve units ──
  let want = goodHumans + goodBots;
  let latency = 15;
  if (s.inventory === "row") {
    s.dbBacklog += want; const done = Math.min(s.dbBacklog, ROW_CAP); s.dbBacklog -= done;
    latency = Math.round(15 + (s.dbBacklog / ROW_CAP) * 1000);
    const timeouts = s.dbBacklog > ROW_CAP * 5 ? s.dbBacklog - ROW_CAP * 5 : 0;
    if (timeouts) { s.dbBacklog -= timeouts; s.stats.timeouts += timeouts; s.stats.errors += timeouts; if (s.tick % 3 === 0) emit(s, `UPDATE inventory … WHERE sku=P9 AND stock > 0: every reservation waits for the same row lock. ${timeouts} timed out after 5 s.`, "bad"); }
    want = done;
    goodHumans = Math.round(done * (goodHumans / Math.max(1, goodHumans + goodBots)));
  }
  for (let i = 0; i < 40; i++) s.lat.push(latency * (0.7 + rnd(s) * 0.6));
  while (s.lat.length > 400) s.lat.shift();

  let units = 0;
  if (s.inventory === "rw") {
    // read stock, then write stock-1: concurrent requests read the same value and all "succeed"
    if (s.stock > 0) { units = want; s.stock = Math.max(0, s.stock - Math.ceil(want / 6)); }
  } else { units = Math.min(want, s.stock); s.stock -= units; }
  if (units > 0) {
    const bot = Math.round(units * (goodBots / Math.max(1, want || 1)));
    s.holds.push({ at: s.tick, n: units, abandon: Math.round(units * 0.25), bot });
  }
  if (s.stock === 0 && !s.stats.soldOutAt && s.inventory !== "rw") { s.stats.soldOutAt = s.tick; emit(s, `Sold out at ${clock(s.tick)} (every unit is reserved or paid).`, "info"); }

  // ── holds: pay, or abandon (and maybe come back to stock) ──
  for (const h of s.holds) {
    if (s.tick - h.at === 3) { const paid = h.n - h.abandon; s.sold += paid; s.botUnits += Math.round(h.bot * (paid / Math.max(1, h.n))); }
    if (s.tick - h.at === HOLD && h.abandon) {
      if (s.holdTtl) { s.stock += h.abandon; if (s.stats.soldOutAt) { s.stats.soldOutAt = 0; } emit(s, `${h.abandon} holds expired unpaid after 10 min and went back on sale.`, "ok"); }
      else { s.stuck += h.abandon; emit(s, `${h.abandon} units are held by carts nobody will pay for, and holds never expire. They will never be sold.`, "bad"); }
      h.abandon = 0;
    }
  }
  s.holds = s.holds.filter((h) => s.tick - h.at <= HOLD);
  s.stats.oversold = Math.max(0, s.sold - STOCK);
  if (s.inventory === "rw" && s.sold > STOCK && s.tick % 3 === 0) emit(s, `${s.sold.toLocaleString()} orders paid for ${STOCK.toLocaleString()} phones: ${(s.sold - STOCK).toLocaleString()} customers will get a cancellation email.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A well-run flash sale",
    watch: "At 12:00:00 (t10) 18,000 shoppers arrive in 3 seconds for 5,000 phones. Product pages come from the CDN, already warm. A waiting room lets 400 shoppers per second into checkout, below its capacity, in arrival order. Each reservation is one atomic Redis operation (check the per-customer limit, decrement stock). A quarter of carts are abandoned; their holds expire and go back on sale. No errors, no overselling.",
    lesson: "Meter demand to what checkout can handle, reserve atomically in memory, and expire holds.",
    setup: () => {},
  },
  {
    id: "oversell", tag: "gotcha", title: "Read stock, then write stock − 1",
    watch: "Checkout reads the stock, checks it's above zero, then writes stock − 1. Hundreds of requests per second read the same value and all succeed, so the stock goes down much slower than units are sold. Paid orders climb past 5,000: oversold. Switch Inventory to 'Redis atomic' and press Reset.",
    lesson: "Check and decrement in one atomic step (DECR with a floor, a Lua script, or UPDATE … WHERE stock > 0).",
    setup: (s) => { s.inventory = "rw"; },
  },
  {
    id: "hotrow", tag: "scale", title: "One inventory row for everyone",
    watch: "Reservations run `UPDATE inventory SET stock = stock − 1 WHERE sku = 'P9' AND stock > 0` on a single row. It's correct, but every request waits for the same row lock: about 300 per second get through, the rest queue, latency climbs to seconds and requests time out while phones are still in stock. Switch Inventory to 'Redis atomic' and press Reset.",
    lesson: "Move the hot counter to memory (Redis) or split stock into buckets; write orders to the database asynchronously.",
    setup: (s) => { s.inventory = "row"; },
  },
  {
    id: "noroom", tag: "failure", title: "No waiting room",
    watch: "Everyone is let straight into checkout. 6,000 requests per second hit a service built for 2,000: it slows down, times out, and does less useful work than when it's not overloaded. Failed shoppers refresh, which adds even more load. At t20 a waiting room meters shoppers in at 400/s: errors stop and the queue drains in order.",
    lesson: "Overload makes a service do less useful work, not more. Put a queue in front and admit what it can handle.",
    setup: (s) => { s.room = false; at(s, 20, (x) => { x.room = true; x.queue += x.retry; x.retry = 0; emit(x, "Waiting room ON: shoppers get a place in line and are admitted at 400/s.", "ok"); }); },
  },
  {
    id: "herd", tag: "failure", title: "Every cached page expires at noon",
    watch: "At 12:00 the price change purges the product page from every CDN region at once (and the old copies were set to expire at noon anyway). Every edge misses together: 30,000 page requests per second reach the catalog service (built for 3,000) and shoppers get error pages. Turn on 'pre-warm + request coalescing' and press Reset: pages are pushed before the sale, and the few misses are collapsed into one request per page.",
    lesson: "Never let a cache expire everywhere at once at peak; pre-warm, purge-and-refill, and coalesce misses.",
    setup: (s) => { s.herdSafe = false; s.pageTtlAlign = true; },
  },
  {
    id: "holds", tag: "gotcha", title: "Holds that never expire",
    watch: "A reserved unit is held while the customer pays. A quarter of shoppers close the tab. Holds have no expiry, so those phones stay reserved forever: the sale shows sold out with hundreds of units that will never be sold (stuck units). Switch 'Expire unpaid holds' on and press Reset: unpaid holds go back on sale after 10 minutes.",
    lesson: "Every reservation needs an expiry, enforced by the system, not by the client.",
    setup: (s) => { s.holdTtl = false; },
  },
  {
    id: "bots", tag: "gotcha", title: "Bots buy the stock",
    watch: "Scalper bots send 8,000 requests per second from thousands of accounts, with no per-customer limit and no check that a real person is shopping. They get through checkout far more often than people, and a large share of phones goes to bots. At t15 the waiting room requires a verified token, each account can buy one unit, and repeated requests from one device are rate-limited.",
    lesson: "Limit per customer and per device, verify humans at the door, and keep the limit check inside the atomic reservation.",
    setup: (s) => { s.bots = true; s.limits = false; s.room = false; at(s, 15, (x) => { x.limits = true; x.room = true; emit(x, "Verified waiting-room tokens + 1 unit per account + per-device rate limits.", "ok"); }); },
  },
  {
    id: "price", tag: "gotcha", title: "Stale price on cached pages",
    watch: "Product pages are cached for 60 s and nobody purges them when the price changes. At 12:00 the price drops to $499, but most shoppers still see $999 for a long time (wrong-price views climb) and many leave. Switch Price updates to 'purge on change' and press Reset: a price-change event purges the page everywhere. Checkout always uses the price from the pricing service, never the one on the page.",
    lesson: "Catalog pages can be cached; prices and stock need event-driven invalidation, and checkout must use the authoritative price.",
    setup: (s) => { s.price = "ttl"; },
  },
];

export function FlashPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `11:59:50: 5,000 phones go on sale at 12:00:00 for $499 (normally $999).`, "info");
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
    Object.assign(n, { room: o.room, inventory: o.inventory, holdTtl: o.holdTtl, limits: o.limits, pages: o.pages, herdSafe: o.herdSafe, price: o.price });
    n.script = []; // replay without the scripted fix: the controls decide
    hello(n); ref.current = n; force();
  };

  const lat = [...s.lat].sort((a, b) => a - b);
  const p99 = lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.99))]) : 0;
  const st = s.stats;
  const botShare = s.sold ? Math.round((s.botUnits / s.sold) * 100) : 0;
  const metrics: Metric[] = [
    { label: "clock", value: clock(s.tick), tone: "accent" },
    { label: "phones sold (paid)", value: `${s.sold.toLocaleString()} / ${STOCK.toLocaleString()}`, tone: s.sold > STOCK ? "bad" : "ok" },
    { label: "oversold", value: Math.max(0, s.sold - STOCK), tone: s.sold > STOCK ? "bad" : "ok" },
    { label: "checkout errors", value: st.errors.toLocaleString(), tone: st.errors ? "bad" : "ok" },
    { label: "reserve p99", value: p99 >= 1000 ? `${(p99 / 1000).toFixed(1)} s` : `${p99} ms`, tone: p99 > 500 ? "bad" : "ok" },
    { label: "error pages", value: st.pageErr.toLocaleString(), tone: st.pageErr ? "bad" : "ok" },
    { label: "stuck in holds", value: s.stuck, tone: s.stuck ? "bad" : "ok" },
    { label: "phones to bots", value: `${botShare}%`, tone: botShare > 10 ? "bad" : "ok" },
    { label: "wrong-price views", value: st.wrongPrice.toLocaleString(), tone: st.wrongPrice ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Checkout">
        <Toggle on={s.room} label="Waiting room (admit 400/s)" onChange={(v) => act((x) => { x.room = v; })} />
        <Seg value={s.inventory} options={[["redis", "Redis atomic"], ["row", "one DB row"], ["rw", "read, then write"]]} onChange={(v) => act((x) => { x.inventory = v; })} />
        <Toggle on={s.holdTtl} label="Expire unpaid holds (10 min)" onChange={(v) => act((x) => { x.holdTtl = v; })} />
        <Toggle on={s.limits} label="1 per customer + verified tokens" onChange={(v) => act((x) => { x.limits = v; })} />
      </G>
      <G title="Catalog pages">
        <Seg value={s.pages} options={[["cdn", "CDN cached"], ["none", "no page cache"]]} onChange={(v) => act((x) => { x.pages = v; })} />
        <Toggle on={s.herdSafe} label="Pre-warm + request coalescing" onChange={(v) => act((x) => { x.herdSafe = v; })} />
        <Seg value={s.price} options={[["purge", "purge on price change"], ["ttl", "wait for 60 s TTL"]]} onChange={(v) => act((x) => { x.price = v; })} />
      </G>
      <G title="Traffic">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.bots = !x.bots; })}>{s.bots ? "Stop the bots" : "Unleash scalper bots"}</button>
        </div>
      </G>
    </>
  );

  const held = s.holds.reduce((a, h) => a + h.n, 0);
  const stockPct = Math.max(0, Math.min(100, (s.stock / STOCK) * 100));
  return (
    <Shell name="flash" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span className={s.originLoad > 100 ? "is-bad" : ""}><em>product page</em><b>CDN hit {s.hitRatio}% · catalog {s.originLoad}%</b></span>
        <span><em>price on page / real</em><b>${s.pagePrice} / ${s.livePrice}</b></span>
        {s.room && <span><em>waiting room</em><b>{s.queue.toLocaleString()} in line · ~{Math.ceil(s.queue / ADMIT)} s wait</b></span>}
        <span className={s.checkoutLoad > 100 ? "is-bad" : ""}><em>checkout</em><b>{s.checkoutLoad}% of capacity</b></span>
        <span><em>inventory</em><b>{s.inventory === "redis" ? "Redis DECR + limit (Lua)" : s.inventory === "row" ? `1 locked row · ${s.dbBacklog} waiting` : "SELECT then UPDATE"}</b></span>
      </div>
      <div className="sim-grid cols-3">
        <div className="sim-card">
          <span className="sim-card-head"><b>Stock left</b><span className="sim-tag">{s.stock.toLocaleString()}</span></span>
          <span className="sim-bar"><span style={{ width: `${stockPct}%` }} /><em>{s.stats.soldOutAt ? `sold out at ${clock(s.stats.soldOutAt)}` : `${Math.round(stockPct)}% available`}</em></span>
        </div>
        <div className="sim-card">
          <span className="sim-card-head"><b>Held in carts</b><span className="sim-tag">{held.toLocaleString()}</span></span>
          <span className="small muted">{s.holdTtl ? "unpaid holds expire after 10 min" : `holds never expire · ${s.stuck} stuck`}</span>
        </div>
        <div className={`sim-card ${s.sold > STOCK ? "is-down" : ""}`}>
          <span className="sim-card-head"><b>Paid orders</b><span className={`sim-tag ${s.sold > STOCK ? "is-bad" : "is-ok"}`}>{s.sold.toLocaleString()}</span></span>
          <span className="small muted">{s.botUnits ? `${s.botUnits.toLocaleString()} to bots` : "all to people"}</span>
        </div>
      </div>
    </Shell>
  );
}

export const __flash = { init, step, SCN };
