"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Data-modelling patterns. 1 tick = 1 s. An orders store split over 8 partitions (10,000 work units/s each).
   Workload: 2,000 new orders/s; 5,000/s "my last 20 orders" pages; 4,000/s product pages that show how many
   times the product was ordered. Modelling choices: secondary index, partition key, how order items are stored,
   and how the per-product count is kept. Each choice changes how many partitions a query touches, how many rows
   it reads, how many round trips it makes, and where the load lands. */

const P = 8, CAP = 10000;
const W = 2000, R1 = 5000, R3 = 4000;

interface St {
  tick: number; log: LogLine[]; seed: number;
  index: boolean; pkey: "user" | "bucket" | "orderid" | "time"; items: "embed" | "batch" | "nplus1"; counts: "async-idem" | "async" | "txn" | "read";
  reseller: boolean;
  load: number[]; sizeGB: number[]; bigKeyGB: number; keyPct: number; r1: number[]; r3: number[];
  plan: { parts: number; rows: number; trips: number };
  drift: number; errors: number;
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
function rnd(s: St) { s.seed = (s.seed + 0x6d2b79f5) | 0; let t = s.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

function init(): St {
  return {
    tick: 0, log: [], seed: 3,
    index: true, pkey: "bucket", items: "embed", counts: "async-idem", reseller: false,
    load: Array(P).fill(0), sizeGB: Array(P).fill(100), bigKeyGB: 2, keyPct: 15, r1: [], r3: [],
    plan: { parts: 1, rows: 20, trips: 1 }, drift: 0, errors: 0,
    script: [],
  };
}

const lat = (u: number) => (u >= 0.98 ? 2000 : Math.min(2000, 1.5 / (1 - u)));

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const load = Array(P).fill(0);
  const spread = (units: number) => { for (let i = 0; i < P; i++) load[i] += units / P; };

  // ── writes ──
  const big = s.reseller ? 0.3 : 0;                     // a reseller account places 30% of all orders
  const wCost = 3 + (s.index ? 0.3 : 0) + (s.items === "embed" ? 0 : 0.6) + (s.counts === "txn" ? 1 : 0);   // a write: log, fsync, indexes
  if (s.pkey === "time") load[P - 1] += W * wCost;      // every new order has the newest timestamp
  else if (s.pkey === "user") { spread(W * (1 - big) * wCost); load[0] += W * big * wCost; }
  else spread(W * wCost);                               // order id hash, or user + bucket for big accounts
  if (s.counts !== "txn" && s.counts !== "read") spread(W * 1);   // async counter updates

  // ── "my last 20 orders" ──
  const scatter = s.pkey === "orderid" || s.pkey === "time";
  const rows = s.index ? 20 : 400_000;                  // without (user_id, created_at) the user's partition is scanned
  const perPart = s.index ? 1.2 : 40;
  const parts = scatter ? P : 1;
  const itemTrips = s.items === "nplus1" ? 60 : s.items === "batch" ? 1 : 0;
  s.plan = { parts, rows: scatter ? rows * P : rows, trips: 1 + itemTrips };
  const r1Cost = perPart * parts + itemTrips * 0.15;
  if (scatter) spread(R1 * r1Cost);
  else if (s.pkey === "user") { spread(R1 * 0.99 * r1Cost); load[0] += R1 * 0.01 * r1Cost; }
  else spread(R1 * r1Cost);

  // ── product page order counts ──
  const r3Cost = s.counts === "read" ? 1.5 * P : 1;     // count on read aggregates across every partition
  spread(R3 * r3Cost);

  // a single partition key can absorb ~1,000 write units/s; the reseller's key gets 30% of all writes
  s.keyPct = s.reseller && s.pkey === "user" ? Math.round(((W * big * wCost) / 1000) * 100) : s.reseller ? Math.round(((W * big * wCost) / 8 / 1000) * 100) : 15;
  if (s.keyPct > 100) s.errors += Math.round((W * big) * (1 - 100 / s.keyPct));
  s.load = load.map((l) => Math.round((l / CAP) * 100));
  const util = load.map((l) => l / CAP);
  const over = util.map((u) => (u > 1 ? (u - 1) / u : 0));
  s.errors += Math.round(over.reduce((a, o, i) => a + o * load[i], 0) / 3);
  // latency samples
  for (let k = 0; k < 40; k++) {
    let worst = 0;
    const touched = scatter ? Array.from({ length: P }, (_, i) => i) : [s.pkey === "user" && rnd(s) < big ? 0 : Math.floor(rnd(s) * P)];
    for (const i of touched) worst = Math.max(worst, lat(util[i]) * (0.6 + rnd(s) * 0.8) + (s.index ? 0 : 80) + (rnd(s) < 0.005 ? 40 : 0));   // occasional compaction/GC stall
    const ms = worst + (1 + itemTrips) * 0.6 + (scatter ? 2 : 0);
    s.r1.push(Math.round(ms));
    const r3 = s.counts === "read" ? Math.max(...util.map((u) => lat(u) * (0.6 + rnd(s) * 0.8))) + 30 : lat(util[Math.floor(rnd(s) * P)]) + 0.5;
    s.r3.push(Math.round(r3));
  }
  while (s.r1.length > 400) s.r1.shift();
  while (s.r3.length > 400) s.r3.shift();

  // ── sizes: the reseller's orders all live under one key unless bucketed ──
  for (let i = 0; i < P; i++) s.sizeGB[i] += (W * 2e-6) * (s.pkey === "time" && i === P - 1 ? P : s.pkey === "time" ? 0 : 1);
  if (s.reseller && s.pkey === "user") s.bigKeyGB += 0.35; else if (s.reseller) s.bigKeyGB = Math.min(s.bigKeyGB, 2);
  // ── counter drift: at-least-once events applied twice ──
  if (s.counts === "async") s.drift += Math.round(W * 0.01 * (0.5 + rnd(s)));

  const hot = Math.max(...s.load);
  if (hot > 100 && s.tick % 3 === 0) { const i = s.load.indexOf(hot); emit(s, `Partition ${i} at ${hot}% (${s.pkey === "time" ? "every new order has the newest timestamp" : s.pkey === "user" && s.reseller ? "the reseller account's orders all hash to it" : !s.index ? "full scans for each order-history page" : "overloaded"}): requests are timing out.`, "bad"); }
  if (!s.index && s.tick % 4 === 0) emit(s, "\"Last 20 orders\" has no index on (user_id, created_at): every page reads ~400K rows to return 20.", "bad");
  if (scatter && s.tick % 6 === 0) emit(s, `"Last 20 orders" must ask all ${P} partitions (orders aren't grouped by user) and wait for the slowest.`, "warn");
  if (s.items === "nplus1" && s.tick % 5 === 0) emit(s, "Order items fetched one query per order: 61 round trips per page (the N+1 pattern).", "warn");
  if (s.counts === "read" && s.tick % 5 === 0) emit(s, "Every product page runs COUNT(*) over orders on all partitions.", "bad");
  if (s.counts === "async" && s.tick % 5 === 0) emit(s, `Order events are delivered at least once; redelivered ones increment the counter again. Counts are now off by ${s.drift.toLocaleString()}.`, "bad");
  if (s.keyPct > 100 && s.tick % 3 === 0) emit(s, `The reseller's single partition key is asked for ${s.keyPct}% of what one key can absorb: its orders are throttled.`, "bad");
  if (s.reseller && s.pkey === "user" && s.bigKeyGB > 10 && s.tick % 4 === 0) emit(s, `The reseller's partition key holds ${s.bigKeyGB.toFixed(0)} GB, past the 10 GB per-key limit: writes for that account are rejected.`, "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Model for the access patterns",
    watch: "Orders are partitioned by user (big accounts are split into buckets), with an index on (user_id, created_at). Order items are embedded in the order, and product order counts are kept by an idempotent background consumer. \"My last 20 orders\" touches one partition, reads 20 rows, one round trip: a few milliseconds. Load is even across all 8 partitions.",
    lesson: "List the queries first, then choose keys and layouts so each one touches as little as possible.",
    setup: () => {},
  },
  {
    id: "noindex", tag: "gotcha", title: "The missing index",
    watch: "There's no index on (user_id, created_at), so each order-history page scans the user's whole partition, about 400,000 rows to return 20. Partitions run hot and p99 is seconds. At t10 the index is built online: the same page reads 20 rows.",
    lesson: "Every frequent query needs an index (or key) that matches its filter and sort.",
    setup: (s) => { s.index = false; fix(s, 10, (x) => { x.index = true; emit(x, "Index on orders(user_id, created_at DESC) built online.", "ok"); }); },
  },
  {
    id: "scatter", tag: "scale", title: "Partitioned by order id",
    watch: "Orders are spread by a hash of the order id. Writes are perfectly even, but a user's orders are on every partition, so \"my last 20 orders\" asks all 8, merges, and waits for the slowest: 8× the read work, and any one slow partition now delays the page (p99 jumps). Switch the partition key to 'user id + bucket' and press Reset.",
    lesson: "Partition by the key you query by most, so common reads hit one partition.",
    setup: (s) => { s.pkey = "orderid"; },
  },
  {
    id: "time", tag: "gotcha", title: "Partitioned by time",
    watch: "Orders are range-partitioned by created_at, which seemed natural for \"recent orders\". But every new order has the newest timestamp, so all 2,000 writes/s land on the last partition; it runs far hotter than the rest and writes fail. (Reads also have to ask every partition.) Switch the partition key and press Reset.",
    lesson: "Monotonic keys (timestamps, sequences) create a hot partition; hash or prefix them.",
    setup: (s) => { s.pkey = "time"; },
  },
  {
    id: "reseller", tag: "scale", title: "One giant account",
    watch: "Orders are partitioned by user id. At t3 a reseller account starts placing 30% of all orders. Its one partition key gets 600 orders/s, about twice what a single key can absorb, so its orders are throttled, and the key grows without limit, past the 10 GB per-key limit many stores have. At t18 big accounts are split into 8 buckets (user_id, hash(order_id) % 8): load evens out and no key grows forever.",
    lesson: "Plan for heavy hitters: bucket (write-shard) large keys and keep partition sizes bounded.",
    setup: (s) => { s.pkey = "user"; at(s, 3, (x) => { x.reseller = true; emit(x, "A reseller account starts placing 30% of all orders.", "warn"); }); fix(s, 18, (x) => { x.pkey = "bucket"; emit(x, "Big accounts are split into 8 buckets.", "ok"); }); },
  },
  {
    id: "nplus1", tag: "gotcha", title: "N+1 queries",
    watch: "Order items live in their own table and the page loads them one order at a time: 1 query for the orders, then 20 queries for items, then 40 for product names. 61 round trips per page. At t10 items are fetched in one batched query (WHERE order_id IN …); at t18 they're embedded in the order document, since they're always read together.",
    lesson: "Batch, join, or embed data that is always read together; round trips add up.",
    setup: (s) => { s.items = "nplus1"; fix(s, 10, (x) => { x.items = "batch"; emit(x, "Items loaded with one batched query.", "ok"); }); fix(s, 18, (x) => { x.items = "embed"; emit(x, "Items embedded in the order record.", "ok"); }); },
  },
  {
    id: "counts", tag: "gotcha", title: "Counting orders per product",
    watch: "Product pages show \"ordered 12,483 times\" by running COUNT(*) across every partition: the most expensive query in the system. At t10 the count becomes a stored counter updated from order events, but the consumer just does +1 per event and events can be delivered twice: the counts drift upward. At t20 the consumer records which order ids it has applied and skips repeats.",
    lesson: "Denormalise expensive aggregates, and make the updates idempotent (or transactional).",
    setup: (s) => { s.counts = "read"; fix(s, 10, (x) => { x.counts = "async"; emit(x, "Counts kept in a counter, updated from order events.", "info"); }); fix(s, 20, (x) => { x.counts = "async-idem"; x.drift = 0; emit(x, "Consumer dedupes by order id; counters rebuilt once from the orders table.", "ok"); }); },
  },
];

export function DataModelPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `${W.toLocaleString()} orders/s, ${R1.toLocaleString()} order-history pages/s, ${R3.toLocaleString()} product pages/s over ${P} partitions.`, "ok");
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
    Object.assign(n, { index: o.index, pkey: o.pkey, items: o.items, counts: o.counts });
    hello(n); ref.current = n; force();
  };

  const pct = (a: number[], p: number) => { const x = [...a].sort((m, n) => m - n); return x.length ? x[Math.min(x.length - 1, Math.floor(x.length * p))] : 0; };
  const p99a = pct(s.r1, 0.99), p99c = pct(s.r3, 0.99);
  const hot = Math.max(...s.load);
  const avg = Math.round(s.load.reduce((a, b) => a + b, 0) / P);
  const fmt = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
  const metrics: Metric[] = [
    { label: "order history p99", value: fmt(p99a), tone: p99a > 30 ? "bad" : "ok" },
    { label: "product page p99", value: fmt(p99c), tone: p99c > 30 ? "bad" : "ok" },
    { label: "partitions per page", value: s.plan.parts, tone: s.plan.parts > 1 ? "bad" : "ok" },
    { label: "rows read per page", value: s.plan.rows.toLocaleString(), tone: s.plan.rows > 200 ? "bad" : "ok" },
    { label: "round trips per page", value: s.plan.trips, tone: s.plan.trips > 3 ? "bad" : "ok" },
    { label: "hottest partition", value: `${hot}% (avg ${avg}%)`, tone: hot > 90 ? "bad" : "ok" },
    { label: "hottest key", value: `${s.keyPct}% of limit`, tone: s.keyPct > 100 ? "bad" : "ok" },
    { label: "largest key", value: `${s.reseller && s.pkey === "user" ? s.bigKeyGB.toFixed(1) : "2.0"} GB`, tone: s.reseller && s.pkey === "user" && s.bigKeyGB > 10 ? "bad" : "ok" },
    { label: "count drift", value: s.drift.toLocaleString(), tone: s.drift ? "bad" : "ok" },
    { label: "failed requests", value: s.errors.toLocaleString(), tone: s.errors ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Keys & indexes">
        <Toggle on={s.index} label="Index on (user_id, created_at)" onChange={(v) => act((x) => { x.index = v; })} />
        <Seg value={s.pkey} options={[["bucket", "user id + bucket"], ["user", "user id"], ["orderid", "order id hash"], ["time", "created_at range"]]} onChange={(v) => act((x) => { x.pkey = v; })} />
      </G>
      <G title="Layout & aggregates">
        <Seg value={s.items} options={[["embed", "items embedded"], ["batch", "items: 1 batched query"], ["nplus1", "items: 1 query per order"]]} onChange={(v) => act((x) => { x.items = v; })} />
        <Seg value={s.counts} options={[["async-idem", "counter, idempotent events"], ["async", "counter, +1 per event"], ["txn", "counter in the order txn"], ["read", "COUNT(*) on read"]]} onChange={(v) => act((x) => { x.counts = v; if (v !== "async") x.drift = 0; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.reseller = !x.reseller; })}>{s.reseller ? "Reseller leaves" : "A reseller places 30% of orders"}</button>
        </div>
      </G>
    </>
  );

  return (
    <Shell name="datamodel" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>orders table key</em><b className="sim-mono">{s.pkey === "bucket" ? "(user_id, bucket)" : s.pkey === "user" ? "user_id" : s.pkey === "orderid" ? "hash(order_id)" : "created_at"}</b></span>
        <span className={s.plan.parts > 1 || !s.index ? "is-bad" : ""}><em>last 20 orders</em><b>{s.plan.parts} partition{s.plan.parts > 1 ? "s" : ""} · {s.plan.rows.toLocaleString()} rows · {s.plan.trips} trip{s.plan.trips > 1 ? "s" : ""}</b></span>
        <span className={s.counts === "read" || s.counts === "async" ? "is-bad" : ""}><em>order count</em><b>{s.counts === "read" ? "COUNT(*) each view" : s.counts === "txn" ? "counter, same txn" : s.counts === "async" ? "counter, may double-count" : "counter, deduped"}</b></span>
      </div>
      <div className="sim-label">Partitions (load)</div>
      <div className="sim-grid cols-3">
        {s.load.map((l, i) => (
          <div key={i} className={`sim-card ${l > 100 ? "is-down" : l > 80 ? "is-warn" : "is-ok"}`}>
            <span className="sim-card-head"><b>p{i}</b><span className="sim-tag">{l}%</span></span>
            <span className={`sim-bar ${l > 100 ? "is-bad" : ""}`}><span style={{ width: `${Math.min(100, l)}%` }} /><em>{i === 0 && s.reseller && s.pkey === "user" ? `reseller key ${s.bigKeyGB.toFixed(0)} GB` : i === P - 1 && s.pkey === "time" ? "all new orders" : `${Math.round(s.sizeGB[i])} GB`}</em></span>
          </div>
        ))}
      </div>
    </Shell>
  );
}

export const __datamodel = { init, step, SCN };
