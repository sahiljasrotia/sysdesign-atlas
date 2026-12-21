"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* A PostgreSQL-style `orders` table: 20M rows of ~120 bytes (294K 8 KB pages), 1M users (~20 orders each),
   rows appended in created_at order. 16 CPU cores. 1 tick = 10 seconds of traffic for one query shape.
   For every query the planner costs each usable plan using its STATISTICS (which can be stale), picks the
   cheapest estimate, and then the plan runs with the TRUE row counts. Load = qps × ms per query ÷ 16 cores. */

const N = 20_000_000, PAGES = 294_000, CORES = 16, RAND = 0.08, SEQP = 0.002, CPU = 0.00005, SORT = 0.0003, DESC = 0.24, PER_LEAF = 200, PER_PAGE = 68;
const SEQ_MS = PAGES * SEQP + N * CPU; // ≈ 1.6 s for a full scan

type Q = "recent" | "day" | "status" | "page" | "insert";
type Ix = "user" | "uc" | "cu" | "created" | "status" | "cover";
const IX: Record<Ix, string> = {
  user: "(user_id)", uc: "(user_id, created_at)", cu: "(created_at, user_id)", created: "(created_at)", status: "(status)", cover: "(user_id, created_at) INCLUDE (total)",
};
const QPS: Record<Q, number> = { recent: 2000, day: 20, status: 1, page: 50, insert: 20000 };
const SQL: Record<Q, (s: St) => string> = {
  recent: (s) => `SELECT id, created_at, total FROM orders\nWHERE user_id = ${s.power ? "7 -- B2B account, 10,000 orders" : "42"}\nORDER BY created_at DESC LIMIT 20;`,
  day: (s) => (s.sarg ? "SELECT * FROM orders\nWHERE created_at >= '2026-12-01' AND created_at < '2026-12-02';" : "SELECT * FROM orders\nWHERE date(created_at) = '2026-12-01';"),
  status: () => "SELECT sum(total) FROM orders\nWHERE status = 'archived';  -- dashboard tile",
  page: (s) => (s.keyset ? "SELECT * FROM orders\nWHERE created_at < :last_seen\nORDER BY created_at DESC LIMIT 20;" : "SELECT * FROM orders\nORDER BY created_at DESC\nOFFSET 200000 LIMIT 20;  -- page 10,001"),
  insert: () => "INSERT INTO orders (user_id, status, total, created_at, …)\nVALUES (…);",
};

interface Plan { name: string; est: number; act: number; lines: string[]; rows: number; heap: number }
interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  q: Q; qps: number; ix: Record<Ix, boolean>; power: boolean; sarg: boolean; keyset: boolean; fresh: boolean; extra: boolean;
  plan: Plan; u: number; p99: number; served: number; timeouts: number; satTicks: number; maxP99: number; lastPlan: string;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const clock = (t: number) => { const sec = t * 10; return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; };
const n0 = (x: number) => Math.round(x).toLocaleString();
const ms = (x: number) => (x >= 30000 ? "timeout (30 s)" : x >= 1000 ? `${(x / 1000).toFixed(1)} s` : x >= 10 ? `${Math.round(x)} ms` : `${x.toFixed(2)} ms`);

function init(): St {
  const s: St = {
    tick: 0, log: [], flags: {}, script: [],
    q: "recent", qps: QPS.recent, ix: { user: false, uc: false, cu: false, created: true, status: false, cover: false },
    power: false, sarg: false, keyset: false, fresh: true, extra: false,
    plan: { name: "", est: 0, act: 0, lines: [], rows: 0, heap: 0 }, u: 0, p99: 0, served: 0, timeouts: 0, satTicks: 0, maxP99: 0, lastPlan: "",
  };
  s.plan = choose(s);
  return s;
}

function candidates(s: St): Plan[] {
  const out: Plan[] = [];
  const seq = (filter: string, rows: number, extra = 0, top: string[] = []): Plan => ({
    name: "Seq Scan", est: SEQ_MS + extra, act: SEQ_MS + extra, rows: N, heap: PAGES,
    lines: [...top.map((t, i) => `${"  ".repeat(i)}${t}`), `${"  ".repeat(top.length)}Seq Scan on orders  (rows read=${n0(N)})`, `${"  ".repeat(top.length + 1)}Filter: ${filter}  Rows Removed by Filter: ${n0(N - rows)}`],
  });
  if (s.q === "recent") {
    const m = s.power ? 10_000 : 20;
    out.push(seq("(user_id = …)", m, m * SORT, ["Limit (20 rows)", `Sort by created_at DESC (${n0(m)} rows)`]));
    if (s.ix.user) { const c = DESC + m * RAND + m * SORT; out.push({ name: "Index Scan (user_id) + Sort", est: c, act: c, rows: m, heap: m, lines: ["Limit (20 rows)", `  Sort by created_at DESC (${n0(m)} rows)`, `    Index Scan using orders_user_idx  (user_id = …)  rows=${n0(m)}`, `      ${n0(m)} heap pages fetched at random`] }); }
    if (s.ix.cover) { const c = DESC + RAND; out.push({ name: "Index Only Scan (covering)", est: c, act: c, rows: 20, heap: 0, lines: ["Limit (20 rows)", "  Index Only Scan Backward using orders_user_created_cov  (user_id = …)  rows=20", "    Heap Fetches: 0  (total comes from the index; visibility map says all pages are visible)"] }); }
    if (s.ix.uc) { const c = DESC + 20 * RAND; out.push({ name: "Index Scan (user_id, created_at)", est: c, act: c, rows: 20, heap: 20, lines: ["Limit (20 rows)", "  Index Scan Backward using orders_user_created_idx  (user_id = …)  rows=20", "    already in created_at order: no sort; stops after 20", "    20 heap pages fetched"] }); }
    if (s.ix.cu || s.ix.created) {
      const entries = Math.min(N, (N / m) * 20), heapy = s.ix.cu ? 0 : entries * SEQP;
      const c = (entries / PER_LEAF) * SEQP + entries * CPU + heapy + 20 * RAND;
      out.push({ name: `Index Scan ${s.ix.cu ? "(created_at, user_id)" : "(created_at)"} filtering user_id`, est: c, act: c, rows: entries, heap: s.ix.cu ? 20 : entries, lines: ["Limit (20 rows)", `  Index Scan Backward using ${s.ix.cu ? "orders_created_user_idx" : "orders_created_idx"}  rows read=${n0(entries)}`, `    Filter: (user_id = …)  — user_id isn't the leading column, so every entry must be checked`] });
    }
  } else if (s.q === "day") {
    const R = 27_000;
    out.push(seq(s.sarg ? "(created_at in range)" : "(date(created_at) = '2026-12-01')", R));
    if (s.sarg && (s.ix.created || s.ix.cu)) { const c = DESC + (R / PER_LEAF) * SEQP + (R / PER_PAGE) * 0.02 + R * CPU; out.push({ name: "Index Range Scan (created_at)", est: c, act: c, rows: R, heap: Math.round(R / PER_PAGE), lines: [`Index Scan using ${s.ix.created ? "orders_created_idx" : "orders_created_user_idx"}  rows=${n0(R)}`, "  Index Cond: (created_at >= '2026-12-01' AND created_at < '2026-12-02')", `  ${n0(R / PER_PAGE)} heap pages, mostly adjacent (rows were inserted in created_at order)`] }); }
  } else if (s.q === "status") {
    const act = N * 0.6, est = s.fresh ? act : 2_000;
    const p = seq("(status = 'archived')", act, 0, ["Aggregate"]);
    p.lines[1] += `  (estimated rows=${n0(est)}, actual=${n0(act)})`;
    out.push(p);
    if (s.ix.status) out.push({ name: "Index Scan (status)", est: DESC + est * RAND, act: DESC + act * RAND, rows: act, heap: act, lines: ["Aggregate", `  Index Scan using orders_status_idx  (status = 'archived')  estimated rows=${n0(est)}, actual rows=${n0(act)}`, `    ${n0(act)} heap pages fetched at random`] });
  } else if (s.q === "page") {
    const k = 200_000;
    out.push(seq("(none)", N, N * SORT * 0.05, ["Limit", "Top-N Sort by created_at DESC"]));
    if (s.ix.created || s.ix.cu) {
      if (s.keyset) { const c = DESC + 20 * SEQP + 20 * CPU; out.push({ name: "Index Scan (keyset)", est: c, act: c, rows: 20, heap: 1, lines: ["Limit (20 rows)", "  Index Scan Backward using orders_created_idx  rows=20", "    Index Cond: (created_at < :last_seen)  — starts right where the last page ended"] }); }
      else { const c = DESC + (k + 20) * (SEQP + CPU); out.push({ name: "Index Scan + OFFSET", est: c, act: c, rows: k + 20, heap: Math.round((k + 20) / PER_PAGE), lines: ["Limit (offset 200,000, 20 rows)", `  Index Scan Backward using orders_created_idx  rows read=${n0(k + 20)}`, "    200,000 rows read and thrown away to reach page 10,001"] }); }
    }
  } else {
    const n = (Object.keys(IX) as Ix[]).filter((i) => s.ix[i]).length + (s.extra ? 6 : 0) + 1;
    const c = 0.1 + n * RAND;
    out.push({ name: `Insert + ${n} index updates`, est: c, act: c, rows: 1, heap: 1, lines: ["Insert on orders", `  heap insert + WAL`, `  ${n} B-tree insertions (primary key${(Object.keys(IX) as Ix[]).filter((i) => s.ix[i]).map((i) => `, ${IX[i]}`).join("")}${s.extra ? ", + 6 indexes no query uses" : ""}), each a random leaf page`] });
  }
  return out;
}

function choose(s: St): Plan {
  return candidates(s).reduce((a, b) => (b.est < a.est ? b : a));
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const p = choose(s);
  s.plan = p;
  if (p.name !== s.lastPlan) {
    if (s.lastPlan) emit(s, `Planner now picks: ${p.name} (estimated ${ms(p.est)}, actually ${ms(p.act)} per query).`, p.act < 50 ? "ok" : "warn");
    s.lastPlan = p.name;
  }
  s.u = (s.qps * p.act) / 1000 / CORES;
  const sat = s.u >= 1, q = sat ? 1 : 1 / (1 - s.u);
  s.served = sat ? s.qps / s.u : s.qps;
  s.p99 = sat ? 30000 : Math.min(30000, p.act * 2 * q);
  s.maxP99 = Math.max(s.maxP99, s.p99);
  if (sat) {
    s.satTicks++; s.timeouts += (s.qps - s.served) * 10;
    if (!s.flags.sat) { s.flags.sat = true; emit(s, `${s.qps.toLocaleString()} queries/s × ${ms(p.act)} each needs ${n0((s.qps * p.act) / 1000)} cores; the database has ${CORES}. CPUs pin at 100%, queries queue and time out, and the connection pool fills.`, "bad"); }
  }
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
function before(x: St) {
  emit(x, `Before: plan "${x.plan.name}", ${ms(x.plan.act)} per query, p99 up to ${ms(x.maxP99)}, ${x.satTicks * 10} s saturated, ${n0(x.timeouts)} queries timed out.`, x.satTicks ? "bad" : "info");
  Object.assign(x, { satTicks: 0, timeouts: 0, maxP99: 0, flags: {} });
}
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { before(x); run(x); emit(x, text, "ok"); });
const only = (on: Ix[]): Record<Ix, boolean> => ({ user: false, uc: false, cu: false, created: false, status: false, cover: false, ...Object.fromEntries(on.map((i) => [i, true])) });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "noindex", tag: "basics", title: "No index for the hottest query",
    watch: "2,000 requests/s ask for a user's 20 latest orders. With no index on user_id, every query scans all 20M rows (~1.6 s each): 3,200 cores of work on a 16-core database. At 0:50 an index on (user_id, created_at) is added. (1 tick = 10 s.)",
    lesson: "Index the columns your hot queries filter and sort on: a B-tree turns a full scan into a few page reads.",
    setup: (s) => { s.ix = only([]); fix(s, 5, "CREATE INDEX CONCURRENTLY orders_user_created_idx ON orders (user_id, created_at): built without blocking writes.", (x) => { x.ix.uc = true; }); },
  },
  {
    id: "colorder", tag: "gotcha", title: "Right columns, wrong order",
    watch: "There is an index on (created_at, user_id), but the query filters on user_id. A B-tree is sorted by its first column, so the planner can't jump to user 42; it walks the whole index checking user_id, ~1.2 s per query. At 0:50 the index is rebuilt as (user_id, created_at).",
    lesson: "Composite indexes serve queries on a leftmost prefix: put equality-filtered columns first, then the sort/range column.",
    setup: (s) => { s.ix = only(["cu"]); fix(s, 5, "New index (user_id, created_at): equality column first, then the ORDER BY column.", (x) => { x.ix = only(["uc"]); }); },
  },
  {
    id: "power", tag: "scale", title: "Index on user_id alone, for a 10,000-order account",
    watch: "500 requests/s for a B2B account with 10,000 orders. The (user_id) index finds all 10,000 rows (10,000 random heap reads), then sorts them to return 20. At 0:50 the index becomes (user_id, created_at): rows come out already sorted and the scan stops after 20.",
    lesson: "Include the ORDER BY column in the index so LIMIT can stop early. Test with your largest tenants, not the average user.",
    setup: (s) => { s.ix = only(["user"]); s.power = true; s.qps = 500; fix(s, 5, "Index (user_id, created_at): read 20 entries backwards and stop.", (x) => { x.ix = only(["uc"]); }); },
  },
  {
    id: "covering", tag: "scale", title: "Covering index: skip the table entirely",
    watch: "8,000 requests/s at peak. The (user_id, created_at) plan is fast (~1.8 ms) but still fetches 20 heap pages per query, and the database runs at ~90% CPU with a high p99. At 0:50 a covering index adds total to the index leaves, so the query never touches the table.",
    lesson: "INCLUDE the selected columns to get an index-only scan (needs a well-vacuumed table so the visibility map is current).",
    setup: (s) => { s.ix = only(["uc"]); s.qps = 8000; fix(s, 5, "CREATE INDEX … ON orders (user_id, created_at) INCLUDE (total): index-only scan.", (x) => { x.ix = only(["cover"]); }); },
  },
  {
    id: "func", tag: "gotcha", title: "A function on the column hides the index",
    watch: "The daily report filters date(created_at) = '2026-12-01' at 20 queries/s. An index on created_at exists, but it stores created_at, not date(created_at), so the planner can't use it: full scans. At 0:50 the filter is rewritten as a half-open range on created_at.",
    lesson: "Keep indexed columns bare in WHERE clauses (sargable), or create an expression index matching the function.",
    setup: (s) => { s.q = "day"; s.qps = 20; s.ix = only(["created"]); fix(s, 5, "Rewritten: created_at >= '2026-12-01' AND created_at < '2026-12-02'. Same rows, index usable.", (x) => { x.sarg = true; }); },
  },
  {
    id: "stale", tag: "failure", title: "Stale statistics pick a terrible plan",
    watch: "Last night's import archived 12M orders, but statistics weren't refreshed: the planner still thinks status = 'archived' matches ~2,000 rows, so it picks the status index (estimated 0.2 s). In reality it fetches 12M rows at random: ~16 minutes per query, and the dashboard asks once a second. At 0:50 ANALYZE runs.",
    lesson: "The planner is only as good as its statistics. ANALYZE after bulk changes; compare estimated vs actual rows in EXPLAIN ANALYZE.",
    setup: (s) => { s.q = "status"; s.qps = 1; s.fresh = false; s.ix = only(["status", "created"]); fix(s, 5, "ANALYZE orders: the planner now knows 60% of rows are archived and chooses a sequential scan.", (x) => { x.fresh = true; }); },
  },
  {
    id: "offset", tag: "scale", title: "Deep OFFSET pagination",
    watch: "Crawlers page through all orders at 50 requests/s, deep in the list (OFFSET 200000). Each request reads and throws away 200,000 rows to return 20. At 0:50 the API switches to keyset pagination: \"give me 20 rows older than the last one you saw\".",
    lesson: "OFFSET cost grows with page depth. Keyset (cursor) pagination seeks straight to the next page in constant time.",
    setup: (s) => { s.q = "page"; s.qps = 50; s.ix = only(["created"]); fix(s, 5, "Keyset pagination: WHERE created_at < :last_seen ORDER BY created_at DESC LIMIT 20 (with a unique tie-breaker in practice).", (x) => { x.keyset = true; }); },
  },
  {
    id: "writes", tag: "gotcha", title: "Every index slows every insert",
    watch: "20,000 orders/s are inserted. Over the years the table gathered three useful indexes and six that no query uses any more. Each insert updates all of them, each a random B-tree leaf: the database saturates on inserts alone. At 0:50 the unused indexes are dropped (found via pg_stat_user_indexes).",
    lesson: "Indexes speed reads but cost every write, plus space and memory. Audit index usage and drop what isn't used.",
    setup: (s) => { s.q = "insert"; s.qps = 20000; s.ix = only(["uc", "created", "status"]); s.extra = true; fix(s, 5, "Dropped 6 indexes with zero scans in pg_stat_user_indexes over 30 days.", (x) => { x.extra = false; }); },
  },
];

export function PlannerPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `orders: ${n0(N)} rows (${n0(PAGES)} pages), ${CORES} cores. A full scan costs ~${ms(SEQ_MS)}.`, "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); ref.current.plan = choose(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); n.plan = choose(n); n.lastPlan = n.plan.name; hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current, n = init();
    Object.assign(n, { q: o.q, qps: o.qps, ix: { ...o.ix }, power: o.power, sarg: o.sarg, keyset: o.keyset, fresh: o.fresh, extra: o.extra });
    n.plan = choose(n); n.lastPlan = n.plan.name; hello(n); ref.current = n; setActive(null); force();
  };

  const p = s.plan;
  const metrics: Metric[] = [
    { label: "plan", value: p.name },
    { label: "time per query", value: ms(p.act), tone: p.act > 50 ? "bad" : "ok" },
    { label: "p99 latency", value: s.tick ? ms(s.p99) : "–", tone: s.p99 > 200 ? "bad" : "ok" },
    { label: "queries/s served", value: s.tick ? `${n0(s.served)} of ${n0(s.qps)}` : `– of ${n0(s.qps)}`, tone: s.tick && s.served < s.qps * 0.99 ? "bad" : "ok" },
    { label: "CPU busy", value: s.tick ? `${Math.min(999, Math.round(s.u * 100))}%` : "–", tone: s.u >= 1 ? "bad" : s.u > 0.7 ? undefined : "ok" },
    { label: "rows read per query", value: n0(p.rows), tone: p.rows > 100_000 ? "bad" : undefined },
    { label: "heap pages per query", value: n0(p.heap) },
    { label: "planner estimate vs actual", value: `${ms(p.est)} vs ${ms(p.act)}`, tone: p.act > p.est * 5 ? "bad" : undefined },
    { label: "queries timed out", value: n0(s.timeouts), tone: s.timeouts ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Query">
        <Seg value={s.q} options={[["recent", "User's orders"], ["day", "One day"], ["status", "Archived sum"], ["page", "Paging"], ["insert", "Inserts"]]} onChange={(v) => act((x) => { x.q = v; x.qps = QPS[v]; })} />
        <Toggle on={s.power} label="User with 10,000 orders" onChange={(v) => act((x) => { x.power = v; })} />
        <Toggle on={s.sarg} label="Range instead of date(created_at)" onChange={(v) => act((x) => { x.sarg = v; })} />
        <Toggle on={s.keyset} label="Keyset instead of OFFSET" onChange={(v) => act((x) => { x.keyset = v; })} />
      </G>
      <G title="Indexes">
        {(Object.keys(IX) as Ix[]).map((i) => (
          <Toggle key={i} on={s.ix[i]} label={IX[i]} onChange={(v) => act((x) => { x.ix[i] = v; })} />
        ))}
        <Toggle on={s.extra} label="+ 6 unused indexes" onChange={(v) => act((x) => { x.extra = v; })} />
      </G>
      <G title="Statistics">
        <Toggle on={s.fresh} label="Statistics up to date (ANALYZE)" onChange={(v) => act((x) => { x.fresh = v; })} />
      </G>
    </>
  );

  const loadPct = Math.min(100, s.u * 100);
  return (
    <Shell name="planner" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>traffic</em><b>{n0(s.qps)} queries/s</b></span>
        <span><em>indexes</em><b>{(Object.keys(IX) as Ix[]).filter((i) => s.ix[i]).length + (s.extra ? 6 : 0) + 1} (incl. primary key)</b></span>
        <span><em>statistics</em><b>{s.fresh ? "fresh" : "stale"}</b></span>
      </div>
      <div className="sim-label">Query</div>
      <pre className="sim-mono small" style={{ margin: "0 0 10px", padding: "8px 10px", borderRadius: 8, background: "var(--panel-2)", border: "1px solid var(--border)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{SQL[s.q](s)}</pre>
      <div className="sim-label">EXPLAIN (chosen plan)</div>
      <pre className="sim-mono small" style={{ margin: "0 0 10px", padding: "8px 10px", borderRadius: 8, background: "var(--panel)", border: `1px solid ${p.act > 50 ? "var(--bad)" : "var(--border)"}`, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{p.lines.join("\n")}</pre>
      <div className="sim-grid cols-2">
        <div className={`sim-card ${s.u >= 1 ? "is-down" : ""}`}>
          <span className="small strong">Database CPU ({CORES} cores)</span>
          <span className={`sim-bar ${s.u >= 1 ? "is-bad" : ""}`}><span style={{ width: `${loadPct}%` }} /><em>{s.tick ? `${Math.min(999, Math.round(s.u * 100))}% · needs ${((s.qps * p.act) / 1000).toFixed(1)} cores` : "press ▶"}</em></span>
        </div>
        <div className="sim-card">
          <span className="small strong">Other plans considered</span>
          <span className="small muted">{candidates(s).filter((c) => c.name !== p.name).map((c) => `${c.name}: est. ${ms(c.est)}`).join(" · ") || "none"}</span>
        </div>
      </div>
    </Shell>
  );
}
