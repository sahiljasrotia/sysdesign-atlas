"use client";

import { useEffect, useState } from "react";
import { Inline } from "../Inline";
import { Hint, hash } from "./ui";

/* ───────────────────────── Generic side-by-side comparison ───────────────────────── */

type Verdict = "good" | "ok" | "bad";
interface Hop { label: string; ms?: number; note?: string; bg?: boolean }
interface Opt { name: string; tag: string; flows: Record<string, Hop[]> }
export interface CompareData {
  flowNames: string[];
  options: Opt[];
  scenarios: { q: string; r: [Verdict, string][] }[];
  facts: string[][];
  hint?: string;
}

const fmtMs = (ms?: number) => (ms == null ? "" : ms >= 60000 ? `~${Math.round(ms / 60000)} min` : ms >= 1000 ? `~${+(ms / 1000).toFixed(1)} s` : `${+ms.toFixed(2)} ms`);
const hopDur = (h: Hop) => (h.bg ? 550 : 320 + 150 * Math.log10(1 + (h.ms ?? 0) * 10));
const VERDICT: Record<Verdict, string> = { good: "✓ good fit", ok: "~ works, with care", bad: "✗ poor fit" };

export function CompareView({ data }: { data: CompareData }) {
  const [flow, setFlow] = useState(data.flowNames[0]);
  const [scn, setScn] = useState(0);
  const [t, setT] = useState(-1);
  const sched = data.options.map((o) => {
    let c = 0;
    return o.flows[flow].map((h) => (c += hopDur(h)));
  });
  const total = Math.max(...sched.map((s) => s[s.length - 1] ?? 0));
  useEffect(() => {
    if (t < 0 || t > total + 400) return;
    const id = setTimeout(() => setT((x) => x + 40), 40);
    return () => clearTimeout(id);
  }, [t, total]);
  const play = () => setT(0);
  const s = data.scenarios[scn];

  return (
    <div className="widget cmp">
      <div className="cmp-bar">
        {data.flowNames.length > 1 && (
          <div className="chips">
            {data.flowNames.map((f) => (
              <button key={f} className={`chip-btn ${flow === f ? "is-active" : ""}`} onClick={() => { setFlow(f); setT(-1); }}>{f}</button>
            ))}
          </div>
        )}
        <button className="btn btn-primary btn-sm" onClick={play}>▶ Play side by side</button>
      </div>
      <div className="cmp-cols" style={{ gridTemplateColumns: `repeat(${data.options.length}, minmax(0, 1fr))` }}>
        {data.options.map((o, oi) => {
          const hops = o.flows[flow];
          const cur = t < 0 ? -1 : sched[oi].findIndex((c) => c > t);
          const finished = t >= 0 && cur === -1;
          const waits = hops.filter((h) => !h.bg).reduce((a, h) => a + (h.ms ?? 0), 0);
          const hasBg = hops.some((h) => h.bg);
          const v = s.r[oi];
          return (
            <div key={o.name} className="cmp-col">
              <div className="cmp-head"><b>{o.name}</b><span className="small muted">{o.tag}</span></div>
              <div className={`cmp-verdict cmp-${v[0]}`}><b>{VERDICT[v[0]]}</b><span><Inline text={v[1]} /></span></div>
              <ol className="cmp-hops">
                {hops.map((h, hi) => {
                  const state = t < 0 ? "" : finished || hi < cur ? "is-done" : hi === cur ? "is-now" : "";
                  return (
                    <li key={hi} className={`${state} ${h.bg ? "is-bg" : ""}`}>
                      <span className="cmp-dot">{state === "is-done" ? "✓" : hi + 1}</span>
                      <span className="cmp-hop-txt"><span><Inline text={h.label} /></span>{h.note && <em><Inline text={h.note} /></em>}</span>
                      <span className="cmp-ms">{h.bg ? "background" : fmtMs(h.ms)}</span>
                    </li>
                  );
                })}
              </ol>
              {hops.some((h) => h.ms != null) && <div className="cmp-total">User waits ≈ <b>{fmtMs(waits) || "0 ms"}</b>{hasBg && <span className="small muted"> + background work</span>}</div>}
            </div>
          );
        })}
      </div>
      <div className="panel-label">Which one fits? Pick a situation</div>
      <div className="chips">
        {data.scenarios.map((x, i) => (
          <button key={x.q} className={`chip-btn small ${scn === i ? "is-active" : ""}`} onClick={() => setScn(i)}>{x.q}</button>
        ))}
      </div>
      <div className="cmp-table-wrap">
        <table className="cmp-table">
          <thead><tr><th />{data.options.map((o) => <th key={o.name}>{o.name}</th>)}</tr></thead>
          <tbody>
            {data.facts.map((row) => (
              <tr key={row[0]}><th>{row[0]}</th>{row.slice(1).map((c, i) => <td key={i}><Inline text={c} /></td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.hint && <Hint><Inline text={data.hint} /></Hint>}
    </div>
  );
}

/* ───────────────────────── L4 vs L7 load balancer explorer ───────────────────────── */

interface LbReq { id: string; label: string; method: string; path: string; headers: string[]; pool: string; why: string; grpc?: boolean }
const LB_REQS: LbReq[] = [
  { id: "api", label: "GET /api/orders", method: "GET", path: "/api/orders?page=2", headers: ["Cookie: session=7f3a…", "Accept: application/json"], pool: "api", why: "path starts with `/api/` → **api** pool" },
  { id: "img", label: "GET /images/logo.png", method: "GET", path: "/images/logo.png", headers: ["Accept: image/png", "If-None-Match: \"a1b2\""], pool: "static", why: "path `/images/*` → **static** pool (or answered from the proxy cache)" },
  { id: "gold", label: "POST /api/pay (premium tenant)", method: "POST", path: "/api/pay", headers: ["X-Tenant: gold", "Authorization: Bearer eyJhbGci…"], pool: "gold", why: "header `X-Tenant: gold` → dedicated **gold** pool; token checked at the edge" },
  { id: "ws", label: "WebSocket /live", method: "GET", path: "/live", headers: ["Upgrade: websocket", "Connection: Upgrade"], pool: "realtime", why: "`Upgrade: websocket` → **realtime** pool; connection then stays open" },
  { id: "grpc", label: "gRPC: 40 calls on one HTTP/2 connection", method: "POST", path: "/orders.v1.Orders/Get", headers: ["content-type: application/grpc", "te: trailers"], pool: "api", why: "each gRPC call (HTTP/2 stream) is balanced **separately**", grpc: true },
];
const POOLS: Record<string, string[]> = { api: ["API-1", "API-2", "API-3"], static: ["Static-1", "Static-2"], gold: ["Gold-1"], realtime: ["RT-1", "RT-2"] };
const L4_SERVERS = ["Server 1", "Server 2", "Server 3", "Server 4"];
const LB_FACTS: [string, string, string][] = [
  ["OSI layer", "4: transport (TCP / UDP)", "7: application (HTTP, gRPC, WebSocket)"],
  ["Can read", "IP addresses and ports only", "Method, path, host, headers, cookies, body"],
  ["Decides", "Once per **connection** (hash of IPs + ports)", "Per **request** (path, host, header, cookie)"],
  ["TLS", "Passes encrypted bytes through", "Terminates TLS (holds the certificate)"],
  ["Connections", "One end-to-end client ⇄ server connection", "Two: client ⇄ proxy and proxy ⇄ server (pooled)"],
  ["Added latency", "Microseconds", "Roughly a millisecond (TLS + parsing)"],
  ["Extras", "Static IPs, UDP, any protocol (DBs, MQTT, games)", "Retries, rewrites, auth, WAF, caching, canary by header"],
  ["Examples", "AWS NLB, Google Maglev, HAProxy (tcp), IPVS", "AWS ALB, Envoy, NGINX, HAProxy (http), Cloudflare"],
];
const LB_SCN: { q: string; l4: [Verdict, string]; l7: [Verdict, string] }[] = [
  { q: "Send /api and /images to different services", l4: ["bad", "Can't see the path; you'd need a separate IP or port per service."], l7: ["good", "Path-based routing rules."] },
  { q: "Balance a Postgres / Redis connection", l4: ["good", "Any TCP protocol works."], l7: ["bad", "HTTP proxies don't understand database protocols."] },
  { q: "Multiplayer game over UDP", l4: ["good", "Forwards UDP datagrams."], l7: ["bad", "Not HTTP."] },
  { q: "Spread gRPC calls evenly", l4: ["bad", "All calls on a connection stick to one server."], l7: ["good", "Balances every HTTP/2 stream."] },
  { q: "Millions of idle connections, lowest latency", l4: ["good", "Just forwards packets."], l7: ["ok", "Possible, but more CPU and memory per connection."] },
  { q: "Canary 5% of users by cookie", l4: ["bad", "Can't read cookies."], l7: ["good", "Weighted routes by header or cookie."] },
  { q: "Block SQL injection (WAF)", l4: ["bad", "Payload is opaque."], l7: ["good", "Inspects requests before they reach the app."] },
  { q: "Server must see the real client IP", l4: ["good", "Client IP is preserved."], l7: ["ok", "Passed in `X-Forwarded-For` or the PROXY protocol."] },
];

export function LbLayers() {
  const [rid, setRid] = useState("api");
  const [https, setHttps] = useState(true);
  const [burst, setBurst] = useState<{ l4: number[]; l7: Record<string, number> } | null>(null);
  const [scn, setScn] = useState(0);
  const r = LB_REQS.find((x) => x.id === rid)!;
  const srcPort = 51234;
  const l4Pick = hash(`49.36.12.7:${srcPort}:${rid}`) % 4;
  const pool = POOLS[r.pool];
  const l7Pick = pool[hash(rid) % pool.length];

  const sendBurst = () => {
    const l4 = [0, 0, 0, 0];
    const l7: Record<string, number> = Object.fromEntries(pool.map((p) => [p, 0]));
    for (let k = 0; k < 40; k++) {
      // gRPC: one client connection carries every call. Otherwise: 40 different clients/ports.
      const s = r.grpc ? l4Pick : hash(`client-${k}:${40000 + k * 7}`) % 4;
      l4[s]++;
      l7[pool[k % pool.length]]++; // least-requests ≈ even spread across the pool
    }
    setBurst({ l4, l7 });
  };
  const max = burst ? Math.max(1, ...burst.l4, ...Object.values(burst.l7)) : 1;
  const sc = LB_SCN[scn];

  const layers = (who: "l4" | "l7") => {
    const rows: { k: string; v: string; state: "seen" | "opaque" | "term" }[] = [
      { k: "IP", v: "src 49.36.12.7 → dst 203.0.113.10", state: "seen" },
      { k: "TCP", v: `port ${srcPort} → ${https ? 443 : 80}`, state: "seen" },
    ];
    if (https) rows.push({ k: "TLS", v: who === "l4" ? "🔒 encrypted record: unreadable here" : "TLS ends here (the proxy holds the certificate)", state: who === "l4" ? "opaque" : "term" });
    rows.push({ k: r.grpc ? "HTTP/2" : "HTTP", v: who === "l4" ? (https ? "🔒 hidden inside TLS" : "bytes forwarded without parsing") : `${r.method} ${r.path}`, state: who === "l4" ? "opaque" : "seen" });
    if (who === "l7") r.headers.forEach((h) => rows.push({ k: "", v: h, state: "seen" }));
    return rows;
  };

  return (
    <div className="widget l47">
      <div className="cmp-bar">
        <div className="chips">
          {LB_REQS.map((x) => (
            <button key={x.id} className={`chip-btn small ${rid === x.id ? "is-active" : ""}`} onClick={() => { setRid(x.id); setBurst(null); }}>{x.label}</button>
          ))}
        </div>
        <label className="pg-toggle"><input type="checkbox" checked={https} onChange={(e) => setHttps(e.target.checked)} /><span>HTTPS</span></label>
      </div>

      <div className="cmp-cols" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        {(["l4", "l7"] as const).map((who) => (
          <div key={who} className={`cmp-col l47-${who}`}>
            <div className="cmp-head">
              <b>{who === "l4" ? "L4 load balancer" : "L7 load balancer"}</b>
              <span className="small muted">{who === "l4" ? "TCP/UDP · AWS NLB, Maglev" : "HTTP · AWS ALB, Envoy, NGINX"}</span>
            </div>
            <div className="panel-label">What it can see</div>
            <div className="l47-packet">
              {layers(who).map((row, i) => (
                <div key={i} className={`l47-layer is-${row.state}`}><span>{row.k}</span><code>{row.v}</code></div>
              ))}
            </div>
            <div className="panel-label">How it decides</div>
            <div className="l47-decision">
              {who === "l4" ? (
                <Inline text={`\`hash(49.36.12.7:${srcPort} → 203.0.113.10:${https ? 443 : 80}) mod 4\` → **${L4_SERVERS[l4Pick]}**. Every request on this connection goes there too.`} />
              ) : (
                <Inline text={`${r.why} → **${l7Pick}** (least outstanding requests).`} />
              )}
            </div>
            <div className="panel-label">Connections</div>
            <div className="l47-conn">
              {who === "l4" ? (
                <><span className="l47-node">Client</span><span className="l47-wire">one TCP connection (packets forwarded)</span><span className="l47-node">{L4_SERVERS[l4Pick]}</span></>
              ) : (
                <><span className="l47-node">Client</span><span className="l47-wire">{https ? "TLS" : "HTTP"}</span><span className="l47-node is-lb">Proxy</span><span className="l47-wire">pooled, reused</span><span className="l47-node">{l7Pick}</span></>
              )}
            </div>
            <div className="l47-servers">
              {(who === "l4" ? L4_SERVERS : pool).map((sv, i) => {
                const n = burst ? (who === "l4" ? burst.l4[i] : burst.l7[sv]) : 0;
                const hit = !burst && (who === "l4" ? i === l4Pick : sv === l7Pick);
                return (
                  <div key={sv} className={`l47-srv ${hit ? "is-hit" : ""}`}>
                    <div className="l47-srv-bar"><div style={{ height: `${burst ? (n / max) * 100 : hit ? 100 : 0}%` }} /></div>
                    <b>{burst ? n : hit ? "●" : ""}</b>
                    <span className="small">{sv}</span>
                  </div>
                );
              })}
            </div>
            {who === "l4" && <div className="small muted">L4 servers must all run every route: it can't split traffic by path.</div>}
            {who === "l7" && <div className="small muted">Only the <b>{r.pool}</b> pool is used for this request.</div>}
          </div>
        ))}
      </div>
      <button className="btn btn-sm" onClick={sendBurst}>{r.grpc ? "Send 40 gRPC calls on one connection" : "Send 40 requests from 40 different clients"}</button>
      {burst && r.grpc && <Hint>One HTTP/2 connection carries all 40 calls. The L4 balancer chose a server once, so <b>{L4_SERVERS[l4Pick]}</b> gets all 40 while the others idle. The L7 proxy balances each call.</Hint>}

      <div className="panel-label">Which one fits? Pick a situation</div>
      <div className="chips">
        {LB_SCN.map((x, i) => <button key={x.q} className={`chip-btn small ${scn === i ? "is-active" : ""}`} onClick={() => setScn(i)}>{x.q}</button>)}
      </div>
      <div className="cmp-cols" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        {[sc.l4, sc.l7].map((v, i) => (
          <div key={i} className={`cmp-verdict cmp-${v[0]}`}><b>{i ? "L7" : "L4"}: {VERDICT[v[0]]}</b><span><Inline text={v[1]} /></span></div>
        ))}
      </div>
      <div className="cmp-table-wrap">
        <table className="cmp-table">
          <thead><tr><th /><th>L4</th><th>L7</th></tr></thead>
          <tbody>{LB_FACTS.map((row) => <tr key={row[0]}><th>{row[0]}</th><td><Inline text={row[1]} /></td><td><Inline text={row[2]} /></td></tr>)}</tbody>
        </table>
      </div>
      <Hint>Most large sites use both: an <b>L4</b> layer at the edge (static IPs, absorbs connection floods, any protocol) in front of an <b>L7</b> proxy fleet that does the smart per-request routing.</Hint>
    </div>
  );
}

/* ───────────────────────── Comparison data sets ───────────────────────── */

const CACHE: CompareData = {
  flowNames: ["Write", "Read (cache miss)", "Read (cache hit)"],
  options: [
    {
      name: "Cache-aside", tag: "App manages cache and DB",
      flows: {
        Write: [{ label: "App writes to the **database**", ms: 10 }, { label: "App **deletes** the cache key", ms: 0.5, note: "next read reloads fresh data" }],
        "Read (cache miss)": [{ label: "App checks cache: miss", ms: 0.5 }, { label: "App reads the database", ms: 10 }, { label: "App stores the value in cache with a TTL", ms: 0.5 }],
        "Read (cache hit)": [{ label: "App checks cache: hit", ms: 0.5 }],
      },
    },
    {
      name: "Write-through", tag: "Cache sits in front of the DB",
      flows: {
        Write: [{ label: "App writes to the **cache**", ms: 0.5 }, { label: "Cache writes to the database **synchronously**", ms: 10 }, { label: "Acknowledged after both succeed", ms: 0 }],
        "Read (cache miss)": [{ label: "App asks the cache: miss", ms: 0.5 }, { label: "Cache loads from the database (read-through)", ms: 10 }, { label: "Cache stores it and returns", ms: 0.5 }],
        "Read (cache hit)": [{ label: "Cache answers: hit", ms: 0.5 }],
      },
    },
    {
      name: "Write-back", tag: "Write cache now, DB later",
      flows: {
        Write: [{ label: "App writes to the **cache**: acknowledged immediately", ms: 0.5 }, { label: "Cache flushes batched writes to the DB", bg: true, note: "lost if the cache node dies before flushing" }],
        "Read (cache miss)": [{ label: "App asks the cache: miss", ms: 0.5 }, { label: "Cache loads from the database", ms: 10 }, { label: "Cache stores it and returns", ms: 0.5 }],
        "Read (cache hit)": [{ label: "Cache answers: hit (includes unflushed writes)", ms: 0.5 }],
      },
    },
  ],
  scenarios: [
    { q: "Read-heavy product catalog", r: [["good", "Simple and robust; most reads hit the cache."], ["good", "Also fine; the cache layer handles loading."], ["ok", "Works, but the loss risk buys nothing for a read-heavy load."]] },
    { q: "Write-heavy counters (likes, views)", r: [["ok", "Every write still hits the DB."], ["bad", "Every write waits for the DB **and** the cache."], ["good", "Batches thousands of increments into a few DB writes."]] },
    { q: "Orders & payments (never lose a write)", r: [["good", "DB is written first."], ["good", "DB write is part of the request."], ["bad", "A cache crash loses acknowledged writes."]] },
    { q: "Cache cluster goes down", r: [["good", "App falls back to the DB (slower)."], ["bad", "Writes fail: the cache is in the write path."], ["bad", "Unflushed writes are lost."]] },
    { q: "Readers must see writes immediately", r: [["ok", "Delete-on-write leaves a small race window."], ["good", "Cache always holds the latest value."], ["good", "Reads come from the cache, which has the write."]] },
  ],
  facts: [
    ["Who talks to the DB", "The app", "The cache", "The cache, asynchronously"],
    ["Write latency", "DB write", "Cache + DB write", "Cache only (fastest)"],
    ["Main risk", "Stale data in race windows", "Slower writes; cache must be highly available", "Data loss before flush"],
    ["Typical use", "Redis/Memcached + any DB (most apps)", "DynamoDB DAX, ORM second-level caches", "Counters, metrics, CPU and disk caches"],
  ],
  hint: "Default to **cache-aside with delete-on-write**. Reach for write-back only where losing a few seconds of writes is acceptable.",
};

const STORAGE: CompareData = {
  flowNames: ["Write a row", "Read by key", "Range scan"],
  options: [
    {
      name: "B-tree", tag: "Update pages in place",
      flows: {
        "Write a row": [{ label: "Append to the write-ahead log", ms: 0.1 }, { label: "Walk root → leaf to find the page", ms: 0.3, note: "upper levels usually cached" }, { label: "Update the leaf page **in place** (random write)", ms: 1 }, { label: "Occasionally split a full page", ms: 0.5 }],
        "Read by key": [{ label: "Walk 3–4 levels of the tree", ms: 0.3 }, { label: "Read the leaf page", ms: 1 }],
        "Range scan": [{ label: "Seek to the first leaf", ms: 0.5 }, { label: "Read neighbouring sorted leaves", ms: 2 }],
      },
    },
    {
      name: "LSM tree", tag: "Append now, merge later",
      flows: {
        "Write a row": [{ label: "Append to the write-ahead log", ms: 0.1 }, { label: "Insert into the in-memory **memtable**: acknowledged", ms: 0.05 }, { label: "Flush memtable to a new immutable SSTable", bg: true }, { label: "**Compaction** merges SSTables", bg: true, note: "rewrites data several times (write amplification)" }],
        "Read by key": [{ label: "Check the memtable", ms: 0.05 }, { label: "Check Bloom filters to skip SSTables", ms: 0.1 }, { label: "Read 1–3 SSTables; newest version wins", ms: 2 }],
        "Range scan": [{ label: "Merge iterators over memtable + every level", ms: 4, note: "more files to merge than a B-tree" }],
      },
    },
  ],
  scenarios: [
    { q: "Write-heavy ingestion (100K writes/s)", r: [["ok", "Random page writes become the bottleneck."], ["good", "Sequential appends absorb huge write rates."]] },
    { q: "Read-heavy point lookups", r: [["good", "One predictable path down the tree."], ["ok", "Fine with Bloom filters, but may touch several files."]] },
    { q: "Range scans and reports", r: [["good", "Leaves are already sorted and linked."], ["ok", "Must merge across many files."]] },
    { q: "Predictable p99 latency", r: [["good", "No background merging."], ["ok", "Compaction can cause latency spikes."]] },
    { q: "Frequent deletes", r: [["good", "Rows are removed in place."], ["ok", "Tombstones linger until compaction."]] },
  ],
  facts: [
    ["Writes", "In-place page updates (random I/O)", "Sequential appends, merged later"],
    ["Reads", "One path down the tree", "May check several files"],
    ["Amplification", "Write amp from rewriting whole pages", "Write amp from compaction; read amp from levels"],
    ["Used by", "Postgres, MySQL InnoDB, SQL Server, MongoDB (WiredTiger)", "Cassandra, ScyllaDB, RocksDB, HBase, Bigtable"],
  ],
  hint: "Both use a **write-ahead log** for durability. The difference is what happens after: update the page now (B-tree) or append and sort it out later (LSM).",
};

const QUEUE_LOG: CompareData = {
  flowNames: ["Publish & consume", "Add a new consumer", "Replay after a bug"],
  options: [
    {
      name: "Queue", tag: "SQS, RabbitMQ",
      flows: {
        "Publish & consume": [{ label: "Producer sends a message", ms: 2 }, { label: "Broker stores it", ms: 1 }, { label: "**One** worker receives it", ms: 1 }, { label: "Worker acks → message **deleted**", ms: 1 }],
        "Add a new consumer": [{ label: "New service subscribes", ms: 1 }, { label: "Only sees messages from now on", note: "past messages were already deleted" }],
        "Replay after a bug": [{ label: "Messages were deleted after ack" }, { label: "Re-export from the source system, if it still has the data", ms: 60000 }],
      },
    },
    {
      name: "Log", tag: "Kafka, Kinesis, Pulsar",
      flows: {
        "Publish & consume": [{ label: "Producer appends to a partition", ms: 2 }, { label: "Replicated to followers", ms: 2 }, { label: "**Every** consumer group reads at its own offset", ms: 1 }, { label: "Offset committed; message **stays** (e.g. 7 days)", ms: 1 }],
        "Add a new consumer": [{ label: "New consumer group starts at the oldest offset", ms: 1 }, { label: "Reads the full retained history, then keeps up", note: "no change to producers" }],
        "Replay after a bug": [{ label: "Reset the group's offset to yesterday", ms: 1 }, { label: "Re-read and re-process with the fixed code", ms: 30000 }],
      },
    },
  ],
  scenarios: [
    { q: "Distribute background jobs to workers", r: [["good", "Competing consumers, per-message acks, retries and delays built in."], ["ok", "Works, but parallelism is capped by partition count."]] },
    { q: "Several services react to the same event", r: [["ok", "Needs a fan-out exchange or one queue per subscriber."], ["good", "Each service is just another consumer group."]] },
    { q: "Re-process last week's events", r: [["bad", "They're gone after ack."], ["good", "Reset the offset and replay."]] },
    { q: "Per-message retry with delay", r: [["good", "Visibility timeouts and DLQs are built in."], ["ok", "Needs retry topics or a separate queue."]] },
    { q: "Strict order per customer", r: [["ok", "FIFO queues with a group id."], ["good", "Key by customer → one partition keeps order."]] },
  ],
  facts: [
    ["After consume", "Deleted", "Kept until retention"],
    ["Consumers", "Competing workers share the messages", "Each group gets every message"],
    ["Ordering", "Best-effort (FIFO variants exist)", "Per partition"],
    ["Throughput", "High", "Very high (sequential disk, batching)"],
  ],
  hint: "A queue is a **to-do list** (done items disappear). A log is a **diary** (entries stay, anyone can read from any page).",
};

const API_STYLES: CompareData = {
  flowNames: ["Load an order page", "Add a field to the API"],
  options: [
    {
      name: "REST", tag: "JSON over HTTP, resources",
      flows: {
        "Load an order page": [{ label: "`GET /orders/42`", ms: 40 }, { label: "`GET /customers/7`", ms: 40 }, { label: "`GET /products?ids=3,8,9`", ms: 40 }, { label: "Client stitches 3 responses", ms: 2, note: "often over-fetches fields it doesn't show" }],
        "Add a field to the API": [{ label: "Add a JSON field to the response" }, { label: "Old clients ignore unknown fields", note: "removing or renaming needs a new version" }],
      },
    },
    {
      name: "GraphQL", tag: "One endpoint, client picks fields",
      flows: {
        "Load an order page": [{ label: "One `POST /graphql` with the exact fields needed", ms: 40 }, { label: "Server resolvers fetch order, customer, items", ms: 15, note: "watch for N+1 queries; use DataLoader" }, { label: "Returns exactly the requested shape", ms: 1 }],
        "Add a field to the API": [{ label: "Add the field to the schema" }, { label: "Clients opt in by asking for it; deprecate old fields" }],
      },
    },
    {
      name: "gRPC", tag: "Protobuf over HTTP/2",
      flows: {
        "Load an order page": [{ label: "`OrderService.GetOrderPage` on an existing HTTP/2 connection", ms: 8, note: "browsers need a gRPC-Web proxy" }, { label: "Server aggregates", ms: 10 }, { label: "Compact binary response decoded into typed objects", ms: 0.5 }],
        "Add a field to the API": [{ label: "Add a field with a **new number** in the .proto" }, { label: "Regenerate clients; old ones skip unknown fields" }],
      },
    },
  ],
  scenarios: [
    { q: "Public API for third-party developers", r: [["good", "Universal tooling, docs, HTTP caching."], ["ok", "Powerful, but needs query cost limits."], ["bad", "Hard to call from browsers and curl."]] },
    { q: "High-volume service-to-service calls", r: [["ok", "Fine, but JSON is verbose."], ["bad", "Extra resolver layer for no benefit."], ["good", "Fast binary, typed contracts, streaming."]] },
    { q: "Many UIs needing different fields", r: [["ok", "Over- or under-fetching, or many endpoints."], ["good", "Each screen asks for exactly what it needs."], ["ok", "Needs a backend-for-frontend layer."]] },
    { q: "Cache responses at a CDN", r: [["good", "`GET` + cache headers."], ["bad", "Single POST endpoint; needs persisted queries."], ["bad", "Not HTTP-cacheable."]] },
    { q: "Two-way streaming", r: [["bad", "Use SSE/WebSocket alongside."], ["ok", "Subscriptions over WebSocket."], ["good", "Built-in bidirectional streams."]] },
  ],
  facts: [
    ["Payload", "JSON", "JSON", "Protobuf (binary)"],
    ["Contract", "OpenAPI (optional)", "Typed schema", "Typed .proto with code generation"],
    ["Round trips", "Often several per screen", "One per screen", "One per call; connection reused"],
    ["Watch out for", "Over/under-fetching", "N+1 resolvers, expensive queries", "Browser support, needs an L7 load balancer"],
  ],
  hint: "Common split: **REST** for public APIs, **gRPC** between internal services, **GraphQL** as a gateway for many client apps.",
};

const FANOUT: CompareData = {
  flowNames: ["Normal user posts (300 followers)", "Celebrity posts (50M followers)", "User opens their feed"],
  options: [
    {
      name: "Fan-out on write", tag: "Push into every follower's feed",
      flows: {
        "Normal user posts (300 followers)": [{ label: "Save the post", ms: 5 }, { label: "Append post id to 300 follower feeds", bg: true }],
        "Celebrity posts (50M followers)": [{ label: "Save the post", ms: 5 }, { label: "Append to **50M** feeds: minutes of work", bg: true, note: "mostly wasted on inactive followers" }],
        "User opens their feed": [{ label: "Read the precomputed feed list", ms: 1 }, { label: "Hydrate the top posts", ms: 5 }],
      },
    },
    {
      name: "Fan-out on read", tag: "Pull when the feed is opened",
      flows: {
        "Normal user posts (300 followers)": [{ label: "Save the post", ms: 5 }],
        "Celebrity posts (50M followers)": [{ label: "Save the post", ms: 5 }],
        "User opens their feed": [{ label: "Fetch recent posts from ~500 followed accounts", ms: 60 }, { label: "Merge and rank", ms: 20 }, { label: "Hydrate the top posts", ms: 5 }],
      },
    },
    {
      name: "Hybrid", tag: "Push for most, pull for celebrities",
      flows: {
        "Normal user posts (300 followers)": [{ label: "Save the post", ms: 5 }, { label: "Append to 300 follower feeds", bg: true }],
        "Celebrity posts (50M followers)": [{ label: "Save the post; **no fan-out**", ms: 5, note: "author is flagged as a celebrity" }],
        "User opens their feed": [{ label: "Read the precomputed feed list", ms: 1 }, { label: "Pull recent posts from ~20 followed celebrities", ms: 8 }, { label: "Merge, rank and hydrate", ms: 12 }],
      },
    },
  ],
  scenarios: [
    { q: "Feed must load fast", r: [["good", "Already assembled."], ["bad", "Hundreds of lookups per open."], ["good", "Mostly precomputed."]] },
    { q: "A celebrity with 50M followers posts", r: [["bad", "Write storm lasting minutes."], ["good", "One write."], ["good", "Celebrities are pulled at read time."]] },
    { q: "Many inactive users", r: [["bad", "Feeds are built for people who never read them."], ["good", "No work for inactive users."], ["ok", "Some wasted writes for normal authors."]] },
    { q: "Simplest to build", r: [["ok", "Needs fan-out workers and feed storage."], ["good", "Just queries."], ["bad", "Both paths plus the merge logic."]] },
  ],
  facts: [
    ["Work happens", "When posting", "When reading", "Posting for most authors, reading for celebrities"],
    ["Extra storage", "A feed list per user", "None", "Feed lists"],
    ["Read cost", "Lowest", "Highest", "Low"],
  ],
  hint: "Large social networks use the **hybrid**: precompute feeds for typical authors, and merge celebrity posts in when the feed is read.",
};

const TXN: CompareData = {
  flowNames: ["Happy path", "Step 3 fails", "Coordinator crashes"],
  options: [
    {
      name: "Two-phase commit", tag: "Coordinator + locks",
      flows: {
        "Happy path": [{ label: "Coordinator sends PREPARE to 3 services", ms: 5 }, { label: "Each locks its rows and votes YES", ms: 10 }, { label: "Coordinator sends COMMIT", ms: 5 }, { label: "Each commits and releases locks", ms: 5 }],
        "Step 3 fails": [{ label: "PREPARE to 3 services", ms: 5 }, { label: "Service 3 votes NO", ms: 10 }, { label: "Coordinator sends ABORT; all roll back", ms: 5 }],
        "Coordinator crashes": [{ label: "PREPARE to 3 services", ms: 5 }, { label: "All vote YES and **hold locks**", ms: 10 }, { label: "Coordinator crashes before deciding" }, { label: "Participants are **blocked**, holding locks until it recovers", ms: 30000, note: "other requests for those rows wait" }],
      },
    },
    {
      name: "Saga", tag: "Local steps + compensations",
      flows: {
        "Happy path": [{ label: "Reserve inventory (local commit)", ms: 10 }, { label: "Charge payment (local commit)", ms: 10 }, { label: "Book shipping (local commit)", ms: 10 }],
        "Step 3 fails": [{ label: "Reserve inventory ✓", ms: 10 }, { label: "Charge payment ✓", ms: 10 }, { label: "Book shipping ✗", ms: 10 }, { label: "Compensate: **refund** payment", ms: 10 }, { label: "Compensate: **release** inventory", ms: 10 }],
        "Coordinator crashes": [{ label: "Reserve inventory ✓", ms: 10 }, { label: "Orchestrator crashes; its state is durable" }, { label: "Restarts and resumes from the last step", ms: 500 }, { label: "Charge payment ✓, book shipping ✓", ms: 20 }],
      },
    },
  ],
  scenarios: [
    { q: "Services owned by different teams", r: [["bad", "Cross-service locks couple everyone's availability."], ["good", "Each service only commits locally."]] },
    { q: "Nobody may ever see a half-done state", r: [["good", "All-or-nothing with isolation."], ["bad", "Intermediate states are visible (reserved but not paid)."]] },
    { q: "High throughput", r: [["bad", "Locks held across network round trips."], ["good", "No distributed locks."]] },
    { q: "Inside one distributed database (Spanner)", r: [["good", "The database runs it for you."], ["ok", "Unnecessary complexity there."]] },
  ],
  facts: [
    ["Atomicity", "All-or-nothing", "Eventually, via compensations"],
    ["Isolation", "Locks held until commit", "None between steps"],
    ["On failure", "Blocks if the coordinator dies", "Retries + compensations (must be idempotent)"],
    ["Used in", "Spanner, XA inside one database system", "Microservices with Temporal / Step Functions"],
  ],
  hint: "Across microservices, use a **saga** with idempotent steps and compensations. Keep 2PC for inside a single database system.",
};

export const CacheCompare = () => <CompareView data={CACHE} />;
export const StorageCompare = () => <CompareView data={STORAGE} />;
export const QueueLogCompare = () => <CompareView data={QUEUE_LOG} />;
export const ApiCompare = () => <CompareView data={API_STYLES} />;
export const FanoutCompare = () => <CompareView data={FANOUT} />;
export const TxnCompare = () => <CompareView data={TXN} />;

const IDGEN: CompareData = {
  flowNames: ["Create a link", "Two regions create at once", "Generator crashes"],
  options: [
    {
      name: "Hash + truncate", tag: "hash(url) → first 43 bits",
      flows: {
        "Create a link": [{ label: "MD5(longUrl), keep 43 bits, base62 → 7 chars", ms: 0.01 }, { label: "Conditional insert: is the code free?", ms: 3 }, { label: "Sometimes taken: add a salt, hash again, insert again", note: "+3 ms each time; ~1 in 600 inserts once you hold 6B links" }],
        "Two regions create at once": [{ label: "US and EU hash two different URLs to the **same** code (rare)", ms: 0.01 }, { label: "Each region's conditional insert succeeds **locally**", ms: 3 }, { label: "Replication: last writer wins; one link now opens the other URL", bg: true, note: "needs a strongly consistent store or a home region per code" }],
        "Generator crashes": [{ label: "No generator state to lose", ms: 0 }, { label: "Another server computes the same hash for the same URL", ms: 0.01 }],
      },
    },
    {
      name: "Random + check", tag: "7 random base62 chars",
      flows: {
        "Create a link": [{ label: "Draw 7 random chars", ms: 0.01 }, { label: "Conditional insert: is the code free?", ms: 3 }, { label: "Retry when taken; more often as the space fills", note: "+3 ms each time; at 10% full, 1 in 10 draws is wasted" }],
        "Two regions create at once": [{ label: "Both draw the same code (very rare)", ms: 0.01 }, { label: "Both inserts succeed locally", ms: 3 }, { label: "Replication conflict: one link is lost", bg: true }],
        "Generator crashes": [{ label: "No generator state to lose", ms: 0 }],
      },
    },
    {
      name: "Counter ranges", tag: "blocks of IDs + shuffle + base62",
      flows: {
        "Create a link": [{ label: "Take the next ID from the in-memory block", ms: 0.001, note: "no network call" }, { label: "Keyed shuffle + base62 → 7 chars", ms: 0.01 }, { label: "Insert (put-if-absent never fails in practice)", ms: 3 }, { label: "At 80% used: lease the next block", bg: true }],
        "Two regions create at once": [{ label: "US takes an ID from its range [0, 100M)", ms: 0.001 }, { label: "EU takes one from [100M, 200M)", ms: 0.001 }, { label: "Ranges are disjoint, so codes can't match. No cross-region call", ms: 3 }],
        "Generator crashes": [{ label: "Server dies with 4,000 unused IDs in memory", ms: 0 }, { label: "On restart it leases a **fresh** block", ms: 5 }, { label: "The 4,000 IDs are skipped forever: a gap, never a duplicate", ms: 0 }],
      },
    },
    {
      name: "Snowflake", tag: "time | region | worker | seq",
      flows: {
        "Create a link": [{ label: "Read the clock; combine ms + region + worker + sequence", ms: 0.001 }, { label: "64-bit ID → base62 = ~11 chars", ms: 0.01, note: "too long unless you shrink the epoch and bits" }, { label: "Insert", ms: 3 }],
        "Two regions create at once": [{ label: "Same millisecond, different region bits", ms: 0.001 }, { label: "IDs differ, no coordination", ms: 3 }],
        "Generator crashes": [{ label: "Restart must re-lease a worker id (ZooKeeper / etcd)", ms: 20 }, { label: "If its clock went backwards: wait until it passes the last used ms", ms: 100, note: "or it mints duplicates" }],
      },
    },
  ],
  scenarios: [
    { q: "Shortest possible codes", r: [["ok", "Fixed 7 chars, but clashes need retries."], ["ok", "7 chars while the space stays mostly empty."], ["good", "6–7 chars for trillions of links."], ["bad", "~11 chars unless you squeeze the bit layout."]] },
    { q: "Billions of links", r: [["bad", "Millions of clashes at 6B links."], ["ok", "Retries grow as the space fills."], ["good", "Collision-free at any size."], ["good", "Collision-free if clocks and worker ids behave."]] },
    { q: "Several active regions", r: [["bad", "Cross-region races on the same code."], ["bad", "Same race, just rarer."], ["good", "Each region owns a disjoint super-range."], ["good", "Region bits keep them apart."]] },
    { q: "Same long URL → same short link", r: [["good", "Built in: same input, same hash."], ["bad", "Needs a url → code index."], ["bad", "Needs a url → code index."], ["bad", "Needs a url → code index."]] },
    { q: "Codes must not be guessable", r: [["good", "Hash output looks random."], ["good", "Random by definition."], ["ok", "Only with a keyed shuffle before base62."], ["bad", "Time-ordered; easy to enumerate."]] },
    { q: "No extra infrastructure", r: [["good", "Just a hash function."], ["good", "Just a random generator."], ["bad", "Needs an allocator (and regional ones)."], ["ok", "Needs worker-id leasing and good NTP."]] },
  ],
  facts: [
    ["Uniqueness comes from", "Luck + a check on every insert", "Luck + a check on every insert", "Disjoint ranges (by construction)", "Clock + region + worker id"],
    ["Code length", "7 (fixed)", "7 (fixed)", "6–7", "~11"],
    ["Write-path coordination", "None, but a read/condition per insert", "Same", "None (block in memory)", "None"],
    ["Failure that breaks it", "Space filling up; replication races", "Space filling up", "Allocator forgetting a grant (backup restore)", "Clock going backwards; duplicate worker ids"],
    ["Seen in", "Simple tutorials", "Small shorteners", "Most production shorteners, Flickr ticket servers", "Twitter, Discord, Instagram IDs"],
  ],
  hint: "For a shortener, say **counter ranges + keyed shuffle + base62**, with regional super-ranges for multi-region and **put-if-absent** as a safety net.",
};

export const IdGenCompare = () => <CompareView data={IDGEN} />;
