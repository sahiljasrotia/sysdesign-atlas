"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Extracting the Orders capability from a 10-year-old monolith, 1 tick = 1 hour, ~180K orders an hour.
   An edge router sends a share of order traffic to the new orders service. The new code has three behaviours
   the monolith did implicitly (loyalty points, multi-currency tax rounding, gift-card orders). Data is either
   shared (the service uses the monolith's tables) or owned (its own DB, kept in sync by CDC or by dual writes).
   Creating an order needs users, pricing, shipping and inventory: called synchronously or read from local copies. */

const ORDERS = 180, NOTICE = 1.5; // K orders per tick; K harmed orders before customers' complaints surface a silent bug
const STEPS = [0.01, 0.1, 0.5, 1];

interface Bug { name: string; frac: number; error: boolean; state: "hidden" | "caught" | "live" | "fixed"; fixAt: number; harmed: number; liveAt?: number }
interface St {
  tick: number; log: LogLine[]; flags: Record<string, boolean>; script: { at: number; run: (s: St) => void }[];
  strangler: boolean; parallel: boolean; ownData: boolean; cdc: boolean; asyncDeps: boolean; saga: boolean;
  started: boolean; share: number; rampIdx: number; hold: number; clean: number; bugs: Bug[];
  owner: "monolith" | "service"; backfill: number; fullFor: number; switchAt: number | null;
  pricingSlow: boolean; schemaBreak: number; releaseBug: boolean;
  wrong: number; caught: number; inconsistent: number; diverged: number; missing: number; errNow: number; errTotal: number; p99Svc: number;
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const once = (s: St, key: string, text: string, kind: LogLine["kind"] = "info") => { if (!s.flags[key]) { s.flags[key] = true; emit(s, text, kind); } };
const clock = (t: number) => `Day ${1 + Math.floor((9 + t) / 24)} ${String((9 + t) % 24).padStart(2, "0")}:00`;
const fmtK = (k: number) => (k >= 1000 ? `${(k / 1000).toFixed(1)}M` : k >= 10 ? `${Math.round(k)}K` : k > 0 ? `${Math.round(k * 1000).toLocaleString()}` : "0");

const newBugs = (): Bug[] => [
  { name: "Loyalty points not credited", frac: 0.08, error: false, state: "hidden", fixAt: 0, harmed: 0 },
  { name: "Tax rounded per line, not per order (multi-currency)", frac: 0.03, error: false, state: "hidden", fixAt: 0, harmed: 0 },
  { name: "Gift-card orders rejected", frac: 0.01, error: true, state: "hidden", fixAt: 0, harmed: 0 },
];

function init(): St {
  return {
    tick: 0, log: [], flags: {}, script: [],
    strangler: true, parallel: true, ownData: true, cdc: true, asyncDeps: true, saga: true,
    started: false, share: 0, rampIdx: -1, hold: 0, clean: 0, bugs: newBugs(),
    owner: "monolith", backfill: 0, fullFor: 0, switchAt: null, pricingSlow: false, schemaBreak: 0, releaseBug: false,
    wrong: 0, caught: 0, inconsistent: 0, diverged: 0, missing: 0, errNow: 0.0005, errTotal: 0, p99Svc: 0,
  };
}

/** Jump to "the orders service already owns orders and takes all traffic" (for scenarios about life after extraction). */
function extracted(s: St) {
  Object.assign(s, { started: true, share: 1, rampIdx: 3, owner: s.ownData ? "service" : "monolith", backfill: 1, switchAt: -72, fullFor: 99 });
  s.bugs.forEach((b) => { b.state = "fixed"; });
}

function start(s: St) {
  s.started = true;
  emit(s, s.strangler
    ? "Edge router in front of the monolith; orders-svc deployed with 0% of traffic."
    : "Big-bang plan: build orders-svc, migrate the data, then switch all order traffic at once.");
  if (s.ownData) emit(s, `Backfilling 40M historical orders into the service's own database${s.cdc ? ", then CDC keeps it in sync with the monolith's tables" : "; meanwhile the monolith writes every new order to both databases"}.`);
  else emit(s, "orders-svc reads and writes the monolith's orders tables directly.", "warn");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  if (s.schemaBreak > 0) s.schemaBreak--;

  if (s.started) {
    /* data */
    if (s.ownData && s.backfill < 1) { s.backfill = Math.min(1, s.backfill + 0.34); if (s.backfill >= 1) emit(s, "Backfill complete.", "ok"); }
    const transition = s.ownData && s.owner === "monolith" && s.backfill >= 1;
    if (transition && !s.cdc) {
      s.diverged += (1 - s.share) * ORDERS * 0.003;
      once(s, "dual", "Dual writes: when the second write fails (timeouts, deploys, the service DB failing over), the two databases silently disagree.", "bad");
    }

    /* fixes land */
    s.bugs.forEach((b) => { if (b.state === "caught" && b.fixAt <= s.tick) { b.state = "fixed"; emit(s, `Fixed in orders-svc: ${b.name}.`, "ok"); } });

    /* parallel run: mirror traffic the service isn't serving yet, compare responses */
    const shadow = s.parallel && s.share < 1 && (!s.ownData || s.backfill >= 1) && !s.flags.hold;
    let mismatch = false;
    if (shadow) {
      once(s, "shadow", "Parallel run: the router mirrors every order request to orders-svc and compares its response with the monolith's (the monolith's answer is returned).");
      s.bugs.forEach((b) => {
        if (b.state === "hidden" || b.state === "live") {
          b.state = "caught"; b.fixAt = s.tick + 3; s.caught += ORDERS * (1 - s.share) * b.frac;
          emit(s, `Parallel run: ${(b.frac * 100).toFixed(0)}% of mirrored orders differ → ${b.name}. No customer affected.`, "ok");
        }
      });
      if (s.diverged > 0) { mismatch = true; once(s, "drift", "Parallel run keeps finding differences that aren't code bugs: the service's copy of the data has drifted. Ramp is blocked; nobody can tell real bugs from noise.", "bad"); }
    }
    const pending = s.bugs.some((b) => b.state === "caught");
    s.clean = !pending && !mismatch ? s.clean + 1 : 0;

    /* traffic share */
    if (s.flags.hold) {
      /* rolled back: stay on the monolith until a fixed release is ready */
    } else if (s.strangler) {
      const ready = (!s.ownData || s.backfill >= 1) && (!s.parallel || s.clean >= 2) && !pending && !mismatch;
      if (s.rampIdx < STEPS.length - 1 && ready) {
        s.hold++;
        if (s.rampIdx < 0 || s.hold >= 2) { s.rampIdx++; s.hold = 0; s.share = STEPS[s.rampIdx]; emit(s, `Router: ${Math.round(s.share * 100)}% of order traffic → orders-svc.`, "info"); }
      }
    } else if (!s.flags.bigbang && (!s.ownData || s.backfill >= 1)) {
      s.flags.bigbang = true; s.share = 1; s.rampIdx = 3;
      if (s.ownData) { s.owner = "service"; s.switchAt = s.tick; }
      emit(s, "Big-bang cutover: 100% of order traffic switches to orders-svc at once.", "warn");
    }

    /* bugs hit live traffic */
    for (const b of s.bugs) {
      if (b.state === "fixed" || b.state === "caught" || s.share === 0) continue;
      const hit = ORDERS * s.share * b.frac;
      if (b.state !== "live") b.liveAt = s.tick;
      b.state = "live"; b.harmed += hit;
      if (!b.error) s.wrong += hit;
      if (b.error || (b.harmed >= NOTICE && s.tick - (b.liveAt ?? s.tick) >= 2)) {
        b.state = "caught"; b.fixAt = s.tick + 3;
        emit(s, b.error ? `Error rate alert: ${b.name}.` : `Customer complaints (${fmtK(b.harmed)} orders affected): ${b.name}.`, "bad");
        if (s.strangler && s.share < 1) { s.share = 0; s.rampIdx = -1; s.hold = 0; emit(s, "Router flag flipped: order traffic back to the monolith until the fix ships.", "ok"); }
      }
    }

    /* ownership switch */
    s.fullFor = s.share === 1 ? s.fullFor + 1 : 0;
    if (s.ownData && s.owner === "monolith" && s.fullFor >= 2) {
      s.owner = "service"; s.switchAt = s.tick;
      emit(s, s.cdc ? "orders-svc's database becomes the source of truth. CDC now runs in reverse (service → monolith tables) so rolling back stays possible." : "orders-svc's database becomes the source of truth. Nothing writes to the monolith's orders tables any more.", "ok");
    }
    if (s.switchAt != null && s.cdc && s.tick - s.switchAt === 6 && s.switchAt > 0) emit(s, "Six hours stable: the monolith's remaining order code paths are deleted (reverse sync kept for a week).", "ok");
  }

  /* traffic outcome */
  const svc = s.share, mono = 1 - svc;
  let svcErr = s.asyncDeps ? 0.001 : 0.005;
  if (s.pricingSlow && !s.asyncDeps) svcErr = 1;
  if (s.schemaBreak > 0 && !s.ownData) svcErr = 1;
  if (s.releaseBug) svcErr = Math.max(svcErr, 0.3);
  s.bugs.forEach((b) => { if (b.error && b.state === "live") svcErr += b.frac; });
  s.errNow = mono * 0.0005 + svc * svcErr;
  s.errTotal += s.errNow * ORDERS;
  s.p99Svc = s.pricingSlow && !s.asyncDeps ? 3000 : s.asyncDeps ? 90 : 230;
  if (svc > 0 && !s.saga) s.inconsistent += svc * ORDERS * 0.005;
  if (svc > 0 && !s.saga) once(s, "nosaga", "orders-svc writes the order, then calls inventory's reserve endpoint. When that call times out, nobody knows whether stock was reserved: retries double-reserve, giving up leaves orders with no stock.", "bad");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, text: string, run: (s: St) => void) => at(s, tick, (x) => { run(x); emit(x, text, "ok"); });
const summary = (x: St) => emit(x, `Before: ${fmtK(x.wrong)} wrong orders, ${fmtK(x.errTotal)} failed, ${fmtK(x.inconsistent)} inconsistent, ${fmtK(x.diverged)} diverged rows, ${fmtK(x.missing)} missing after rollback.`, x.wrong + x.inconsistent + x.diverged + x.missing > 0 ? "bad" : "info");
function rewind(x: St) {
  summary(x);
  const keep = { strangler: x.strangler, parallel: x.parallel, ownData: x.ownData, cdc: x.cdc, asyncDeps: x.asyncDeps, saga: x.saga, tick: x.tick, log: x.log, script: x.script };
  Object.assign(x, init(), keep);
}

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Strangle the Orders module",
    watch: "Orders are carved out of the monolith. The service gets its own database (backfill + CDC); a parallel run mirrors real order requests to it and compares responses, catching three behaviours the old code did implicitly before any customer sees them. Then the router shifts 1% → 10% → 50% → 100%, the service's database becomes the source of truth, and CDC runs in reverse for rollback. (1 tick = 1 hour, ~180K orders/hour.)",
    lesson: "Replace one capability at a time behind a router, proving it in production before customers depend on it.",
    setup: (s) => { at(s, 1, start); },
  },
  {
    id: "bigbang", tag: "failure", title: "Big-bang cutover",
    watch: "The new orders service is built, the data migrated, and all traffic switched at once. The monolith quietly credited loyalty points, rounded tax per order and accepted gift cards; the rewrite doesn't, and every order hits those gaps until complaints and alerts surface them, one after another. At Day 1 23:00 the same extraction is replayed with a router ramp and a parallel run.",
    lesson: "Big rewrites miss hidden behaviour; incremental routing plus side-by-side comparison finds it safely.",
    setup: (s) => {
      s.strangler = false; s.parallel = false;
      at(s, 1, start);
      fix(s, 14, "Rewind. Strangler: router ramp + parallel run.", (x) => { rewind(x); x.strangler = true; x.parallel = true; });
      at(s, 15, start);
    },
  },
  {
    id: "shared", tag: "gotcha", title: "Sharing the monolith's database",
    watch: "orders-svc took all order traffic but still reads and writes the monolith's orders tables. At Day 1 12:00 the monolith team ships an unrelated schema change (a new NOT NULL column, a renamed status value). orders-svc's queries break and every order fails for three hours. At Day 1 15:00 the service owns its database, fed by CDC through a mapping layer; the same kind of change only pauses the sync pipeline while orders keep working.",
    lesson: "A service must own its data; integrate through APIs or events, never through someone else's tables.",
    setup: (s) => {
      s.ownData = false; extracted(s);
      at(s, 3, (x) => { x.schemaBreak = 3; emit(x, "Monolith deploy: ALTER TABLE orders … (unrelated feature).", "warn"); });
      at(s, 3, (x) => emit(x, "orders-svc's queries fail against the changed tables: every order errors until a hotfix ships.", "bad"));
      fix(s, 6, "Rewind. orders-svc owns its database; CDC with a mapping layer feeds it.", (x) => { rewind(x); x.ownData = true; extracted(x); });
      at(s, 9, (x) => { x.schemaBreak = 3; emit(x, "Monolith deploy: another ALTER TABLE on its tables. The CDC mapping needs an update and sync lags for an hour; orders-svc keeps serving from its own database.", "ok"); });
    },
  },
  {
    id: "chatty", tag: "scale", title: "A distributed monolith",
    watch: "orders-svc calls users, pricing, shipping, inventory and payments synchronously for every order: p99 is the sum of five calls and availability the product of five. At Day 1 12:00 pricing slows to 3 s; orders-svc's threads all wait on it and every order fails. At Day 1 18:00 users, pricing and shipping data are kept as local read models fed by events, inventory is reserved asynchronously, and calls have timeouts. Pricing slows again at Day 1 20:00 and orders don't notice.",
    lesson: "Avoid synchronous call chains: own the data you need (via events) and keep sync calls few, with timeouts.",
    setup: (s) => {
      s.asyncDeps = false; extracted(s);
      at(s, 3, (x) => { x.pricingSlow = true; emit(x, "pricing-svc regression: responses take 3 s.", "warn"); });
      at(s, 3, (x) => emit(x, "Cascading failure: orders-svc's request threads all wait on pricing; new orders time out.", "bad"));
      at(s, 6, (x) => { x.pricingSlow = false; emit(x, "pricing-svc rolled back."); });
      fix(s, 9, "Events + local read models for users/pricing/shipping; timeouts and a circuit breaker on payments.", (x) => { rewind(x); x.asyncDeps = true; extracted(x); });
      at(s, 11, (x) => { x.pricingSlow = true; emit(x, "pricing-svc slows to 3 s again. orders-svc prices from its local copy (seconds stale) and doesn't wait.", "ok"); });
      at(s, 14, (x) => { x.pricingSlow = false; });
    },
  },
  {
    id: "saga", tag: "durability", title: "Losing the shared transaction",
    watch: "In the monolith, creating an order and reserving its stock was one database transaction. Now they're two services: orders-svc writes the order, then calls inventory. When that call fails or times out, orders end up without stock, or stock gets reserved twice. At Day 1 17:00 it becomes a saga: the order and an outbox event are written in one local transaction, inventory consumes the event idempotently, and a failure triggers a compensating cancellation.",
    lesson: "Replace cross-module transactions with sagas, the outbox pattern and idempotent consumers.",
    setup: (s) => {
      s.saga = false; extracted(s);
      fix(s, 8, "Saga: order + outbox in one transaction; idempotent reservation; compensation on failure.", (x) => { rewind(x); x.saga = true; extracted(x); });
    },
  },
  {
    id: "dual", tag: "durability", title: "Dual writes during the transition",
    watch: "While both systems need order data, the monolith writes each new order to its own database and then to the service's. A fraction of second writes fail, so the copies drift. The parallel run then reports differences that come from the data, not the code, so the ramp can't proceed. At Day 1 19:00 the extraction restarts with CDC reading the monolith's binlog instead.",
    lesson: "Sync data during a migration with CDC (or the outbox), not with application dual writes.",
    setup: (s) => {
      s.cdc = false;
      at(s, 1, start);
      fix(s, 10, "Rewind. CDC from the monolith's binlog keeps the service's database in sync.", (x) => { rewind(x); x.cdc = true; });
      at(s, 11, start);
    },
  },
  {
    id: "rollback", tag: "failure", title: "Rolling back after the data moved",
    watch: "orders-svc has owned order data for three days. At Day 1 12:00 a release fails 30% of orders, and at 13:00 the router sends traffic back to the monolith. But nothing has written to the monolith's orders tables since the switch: three days of orders are invisible to customers. At Day 1 15:00 the same happens with reverse CDC (service → monolith) running since the switch, and the rollback is clean.",
    lesson: "Keep the old path's data current (reverse sync) until you're sure you'll never route back.",
    setup: (s) => {
      s.cdc = false; extracted(s);
      at(s, 3, (x) => { x.releaseBug = true; emit(x, "orders-svc v58 released: 30% of orders fail.", "bad"); });
      at(s, 4, (x) => {
        x.releaseBug = false; x.share = 0; x.rampIdx = -1; x.flags.hold = true;
        x.missing = 72 * ORDERS;
        emit(x, `Router: order traffic back to the monolith. Its orders tables stopped at the switch: ${fmtK(x.missing)} orders from the last three days are invisible.`, "bad");
      });
      fix(s, 6, "Rewind. Reverse CDC (service → monolith) runs from the moment of the switch.", (x) => { rewind(x); x.cdc = true; extracted(x); });
      at(s, 8, (x) => { x.releaseBug = true; emit(x, "orders-svc v58 released: 30% of orders fail.", "bad"); });
      at(s, 9, (x) => { x.releaseBug = false; x.share = 0; x.rampIdx = -1; x.flags.hold = true; emit(x, "Router: order traffic back to the monolith, whose tables are seconds behind thanks to reverse CDC. Nothing missing.", "ok"); });
    },
  },
];

export function StranglerPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, "A 10-year-old monolith handles every order (~180K/hour).", "ok");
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
    Object.assign(n, { strangler: o.strangler, parallel: o.parallel, ownData: o.ownData, cdc: o.cdc, asyncDeps: o.asyncDeps, saga: o.saga });
    hello(n); ref.current = n; setActive(null); force();
  };

  const pct = (x: number) => `${(x * 100).toFixed(x < 0.01 && x > 0 ? 2 : x < 0.1 ? 1 : 0)}%`;
  const metrics: Metric[] = [
    { label: "order traffic on orders-svc", value: pct(s.share) },
    { label: "order error rate", value: pct(s.errNow), tone: s.errNow > 0.002 ? "bad" : "ok" },
    { label: "orders-svc p99", value: s.share === 0 ? "—" : s.p99Svc >= 3000 ? "timeouts" : `${s.p99Svc} ms`, tone: s.share > 0 && s.p99Svc > 200 ? "bad" : "ok" },
    { label: "wrong orders reaching customers", value: fmtK(s.wrong), tone: s.wrong ? "bad" : "ok" },
    { label: "differences caught in parallel run", value: fmtK(s.caught) },
    { label: "orders inconsistent with inventory", value: fmtK(s.inconsistent), tone: s.inconsistent ? "bad" : "ok" },
    { label: "diverged rows (data sync)", value: fmtK(s.diverged), tone: s.diverged ? "bad" : "ok" },
    { label: "orders missing after rollback", value: fmtK(s.missing), tone: s.missing ? "bad" : "ok" },
    { label: "order data owner", value: s.ownData ? (s.owner === "service" ? "orders-svc DB" : s.started ? `monolith (backfill ${Math.round(s.backfill * 100)}%)` : "monolith") : "shared tables" },
  ];

  const controls = (
    <>
      <G title="Rollout">
        <Toggle on={s.strangler} label="Router ramp (vs big-bang switch)" onChange={(v) => act((x) => { x.strangler = v; })} />
        <Toggle on={s.parallel} label="Parallel run (mirror + compare)" onChange={(v) => act((x) => { x.parallel = v; })} />
      </G>
      <G title="Data">
        <Toggle on={s.ownData} label="Service owns its database" onChange={(v) => act((x) => { x.ownData = v; })} />
        <Toggle on={s.cdc} label="CDC sync, reversed after switch (vs dual writes)" onChange={(v) => act((x) => { x.cdc = v; })} />
      </G>
      <G title="Coupling">
        <Toggle on={s.asyncDeps} label="Events + local read models (vs sync calls)" onChange={(v) => act((x) => { x.asyncDeps = v; })} />
        <Toggle on={s.saga} label="Saga + outbox for order + stock" onChange={(v) => act((x) => { x.saga = v; })} />
      </G>
      <G title="Events">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" disabled={s.started} onClick={() => act(start)}>Start extraction</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.pricingSlow = !x.pricingSlow; emit(x, x.pricingSlow ? "pricing-svc slows to 3 s." : "pricing-svc recovers.", "warn"); })}>{s.pricingSlow ? "Pricing recovers" : "Slow pricing"}</button>
          <button className="btn btn-sm" onClick={() => act((x) => { x.schemaBreak = 3; emit(x, "Monolith deploy changes its orders tables.", "warn"); })}>Monolith schema change</button>
        </div>
      </G>
    </>
  );

  const svcDown = s.share > 0 && ((s.pricingSlow && !s.asyncDeps) || (s.schemaBreak > 0 && !s.ownData) || s.releaseBug);
  const card = (title: string, sub: string, cls = "") => (
    <div className={`sim-card ${cls}`}><span className="small strong">{title}</span><span className="small muted">{sub}</span></div>
  );
  return (
    <Shell name="strangler" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>time</em><b>{clock(s.tick)}</b></span>
        <span><em>rollout</em><b>{s.strangler ? "router ramp" : "big bang"}</b></span>
        <span><em>parallel run</em><b>{s.parallel && s.started && s.share < 1 && !s.flags.hold ? "mirroring" : "off"}</b></span>
        <span><em>orders data</em><b>{s.ownData ? (s.owner === "service" ? "orders-svc" : "monolith → svc") : "shared"}</b></span>
      </div>
      <div className="sim-label">Order traffic</div>
      <div style={{ display: "flex", height: 22, borderRadius: 6, overflow: "hidden", border: "1px solid var(--border)" }}>
        <div className="small" style={{ width: `${(1 - s.share) * 100}%`, background: "var(--muted)", color: "var(--panel)", display: "flex", alignItems: "center", paddingLeft: 6, whiteSpace: "nowrap", overflow: "hidden" }}>{s.share < 1 ? `monolith ${Math.round((1 - s.share) * 100)}%` : ""}</div>
        <div className="small" style={{ width: `${s.share * 100}%`, background: svcDown ? "var(--bad)" : "var(--accent)", color: "var(--panel)", display: "flex", alignItems: "center", paddingLeft: s.share ? 6 : 0, whiteSpace: "nowrap", overflow: "hidden" }}>{s.share >= 0.1 ? `orders-svc ${Math.round(s.share * 100)}%` : ""}</div>
      </div>
      <div className="sim-grid cols-3">
        {card("Edge router", s.strangler ? `ramp step ${Math.max(0, s.rampIdx + 1)}/4` : "all-or-nothing switch")}
        {card("Monolith", s.share === 1 ? "orders code idle" : "serving orders", s.missing ? "is-down" : "")}
        {card("orders-svc", svcDown ? "failing" : s.share ? `${Math.round(s.share * 100)}% of orders` : s.flags.hold ? "rolled back" : s.started ? "shadow only" : "not deployed", svcDown ? "is-down" : s.share ? "is-ok" : "is-off")}
        {card("Orders data", s.ownData ? (s.owner === "service" ? `svc DB is the truth${s.cdc ? " · reverse CDC" : ""}` : `svc DB ${Math.round(s.backfill * 100)}% · ${s.cdc ? "CDC" : "dual writes"}`) : "monolith tables, shared", s.diverged || (s.schemaBreak > 0 && !s.ownData) ? "is-down" : "")}
        {card("Dependencies", `${s.asyncDeps ? "read models + events" : "5 sync calls"} · pricing ${s.pricingSlow ? "SLOW" : "ok"}`, s.pricingSlow && !s.asyncDeps ? "is-down" : s.pricingSlow ? "is-warn" : "")}
        {card("Order + stock", s.saga ? "saga + outbox" : "two separate calls", s.saga ? "" : "is-warn")}
      </div>
      <div className="sim-label">Behaviours the monolith did implicitly</div>
      <div className="sim-table-wrap">
        <table className="sim-table">
          <thead><tr><th>behaviour</th><th>orders affected</th><th>status</th></tr></thead>
          <tbody>
            {s.bugs.map((b) => (
              <tr key={b.name}>
                <td>{b.name}</td>
                <td>{(b.frac * 100).toFixed(0)}%</td>
                <td style={{ color: b.state === "live" ? "var(--bad)" : b.state === "fixed" ? "var(--ok)" : undefined }}>
                  {b.state === "hidden" ? "unknown" : b.state === "live" ? `hitting customers (${fmtK(b.harmed)})` : b.state === "caught" ? `found${b.harmed ? ` after ${fmtK(b.harmed)} orders` : " in parallel run"}, fix in progress` : b.harmed ? `fixed (${fmtK(b.harmed)} affected)` : "fixed before launch"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
