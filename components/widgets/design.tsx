"use client";

import { useMemo, useState } from "react";
import { VizSpec } from "@/lib/types";
import { ArchDiagram } from "../ArchDiagram";
import { Slider, Stat, Hint, fmt } from "./ui";

/* ───────── SOLID: violation vs refactor ───────── */
interface Principle {
  key: string;
  name: string;
  rule: string;
  smell: string;
  fix: string;
  bad: VizSpec;
  good: VizSpec;
  badCode: string;
  goodCode: string;
}

const SOLID: Principle[] = [
  {
    key: "S",
    name: "Single Responsibility",
    rule: "A class should have one reason to change.",
    smell: "Invoice changes when tax rules, PDF layout OR the database schema change.",
    fix: "Split by reason to change: calculation, presentation and persistence each live in their own class.",
    bad: {
      nodes: [
        "inv|Invoice|class|1,1|calculateTotal() + printPdf() + saveToDb(): 3 reasons to change",
        "pdf|PDF library|external|2,0|Layout changes ripple into Invoice",
        "db|Database|db|2,2|Schema changes ripple into Invoice",
        "tax|Tax rules|doc|0,1|Business logic changes ripple too",
      ],
      edges: ["tax>inv", "inv>pdf|prints", "inv>db|saves"],
    },
    good: {
      nodes: [
        "inv|Invoice|class|1,1|calculateTotal() only: pure business logic",
        "tax|Tax rules|doc|0,1|",
        "pr|InvoicePrinter|class|1,0|printPdf(invoice)",
        "repo|InvoiceRepository|class|1,2|save(invoice)",
        "pdf|PDF library|external|2,0|",
        "db|Database|db|2,2|",
      ],
      edges: ["tax>inv", "pr>inv|reads", "repo>inv|reads", "pr>pdf", "repo>db"],
    },
    badCode: `class Invoice {
  total() { /* tax rules */ }
  printPdf() { /* layout */ }
  saveToDb() { /* SQL */ }
}`,
    goodCode: `class Invoice { total() { /* tax rules */ } }
class InvoicePrinter { print(i: Invoice) {} }
class InvoiceRepository { save(i: Invoice) {} }`,
  },
  {
    key: "O",
    name: "Open / Closed",
    rule: "Open for extension, closed for modification.",
    smell: "Adding a wallet payment means editing PaymentService's switch statement and re-testing every branch.",
    fix: "Depend on a PaymentMethod interface. A new method is a new class; existing code is untouched.",
    bad: {
      nodes: [
        "ps|PaymentService|class|0,1|switch (type) { case CARD … case UPI … case WALLET … }",
        "card|Card gateway|external|1,0|",
        "upi|UPI gateway|external|1,1|",
        "wal|Wallet (new!)|external|1,2|Requires editing PaymentService",
      ],
      edges: ["ps>card", "ps>upi", "ps>wal|edit switch"],
    },
    good: {
      nodes: [
        "ps|PaymentService|class|0,1|Knows only the interface",
        "pm|«PaymentMethod»|class|1,1|pay(amount)",
        "card|CardPayment|class|2,0|",
        "upi|UpiPayment|class|2,1|",
        "wal|WalletPayment|class|2,2|New class, zero edits elsewhere",
      ],
      edges: ["ps>pm|uses", "card>pm|implements", "upi>pm|implements", "wal>pm|implements"],
    },
    badCode: `pay(type: string, amt: number) {
  switch (type) {
    case "CARD": /* … */ break;
    case "UPI":  /* … */ break;
    // every new method edits this file
  }
}`,
    goodCode: `interface PaymentMethod { pay(amt: number): void }
class WalletPayment implements PaymentMethod { pay(amt) {} }
// PaymentService.pay(method: PaymentMethod) never changes`,
  },
  {
    key: "L",
    name: "Liskov Substitution",
    rule: "Subtypes must be usable anywhere the base type is expected.",
    smell: "Square extends Rectangle, but setWidth also changes height, so code that resizes a Rectangle breaks.",
    fix: "Don't inherit just to reuse code. Model the shared contract (Shape.area()) and make both independent implementations.",
    bad: {
      nodes: [
        "rect|Rectangle|class|0,1|setWidth(w), setHeight(h)",
        "sq|Square|class|1,0|extends Rectangle; setWidth() also sets height!",
        "cl|resize(rect)|client|1,2|setWidth(5); setHeight(4); expects area 20 → gets 16",
      ],
      edges: ["sq>rect|extends", "cl>rect|expects Rectangle"],
    },
    good: {
      nodes: [
        "sh|«Shape»|class|1,0|area()",
        "rect|Rectangle|class|0,1|immutable width, height",
        "sq|Square|class|2,1|immutable side",
        "cl|Client|client|1,2|Relies only on area(), safe for every Shape",
      ],
      edges: ["rect>sh|implements", "sq>sh|implements", "cl>sh|uses"],
    },
    badCode: `class Square extends Rectangle {
  setWidth(w) { this.w = w; this.h = w; } // surprise!
}
r.setWidth(5); r.setHeight(4); r.area(); // 16, not 20`,
    goodCode: `interface Shape { area(): number }
class Rectangle implements Shape { constructor(readonly w, readonly h) {} area() { return this.w * this.h } }
class Square implements Shape { constructor(readonly s) {} area() { return this.s ** 2 } }`,
  },
  {
    key: "I",
    name: "Interface Segregation",
    rule: "Clients shouldn't depend on methods they don't use.",
    smell: "Robot implements Worker, so it must stub eat() and sleep() and throw UnsupportedOperation.",
    fix: "Split fat interfaces into small role interfaces; classes implement only the roles they play.",
    bad: {
      nodes: [
        "w|«Worker»|class|1,0|work(), eat(), sleep()",
        "h|Human|class|0,1|Implements all three",
        "r|Robot|class|2,1|eat() { throw new UnsupportedOperation() }",
      ],
      edges: ["h>w|implements", "r>w|forced to implement"],
    },
    good: {
      nodes: [
        "wk|«Workable»|class|0,0|work()",
        "ea|«Eatable»|class|2,0|eat(), sleep()",
        "h|Human|class|1,1|Workable + Eatable",
        "r|Robot|class|0,2|Workable only",
      ],
      edges: ["h>wk", "h>ea", "r>wk"],
    },
    badCode: `interface Worker { work(): void; eat(): void; sleep(): void }
class Robot implements Worker {
  eat() { throw new Error("robots don't eat") } // smell
}`,
    goodCode: `interface Workable { work(): void }
interface Eatable { eat(): void; sleep(): void }
class Robot implements Workable { work() {} }`,
  },
  {
    key: "D",
    name: "Dependency Inversion",
    rule: "High-level modules depend on abstractions, not on concrete details.",
    smell: "OrderService does `new SmtpClient()`: you can't unit-test it or switch to SMS without editing it.",
    fix: "Inject a Notifier interface. Production wires EmailNotifier; tests wire a fake.",
    bad: {
      nodes: [
        "os|OrderService|class|0,1|High-level policy",
        "smtp|SmtpClient|external|1,1|Concrete detail, hard-wired",
        "test|Unit test|client|0,2|Sends real emails or needs heavy mocking",
      ],
      edges: ["os>smtp|new SmtpClient()", "test>os"],
    },
    good: {
      nodes: [
        "os|OrderService|class|0,1|constructor(notifier: Notifier)",
        "n|«Notifier»|class|1,1|send(msg)",
        "em|EmailNotifier|class|2,0|",
        "fake|FakeNotifier|class|2,1|Used in tests",
        "sms|SmsNotifier|class|2,2|Swap without touching OrderService",
      ],
      edges: ["os>n|depends on", "em>n|implements", "fake>n|implements", "sms>n|implements"],
    },
    badCode: `class OrderService {
  private mailer = new SmtpClient("smtp.prod") // hard-wired
  place(o) { /* … */ this.mailer.send(o.email) }
}`,
    goodCode: `class OrderService {
  constructor(private notifier: Notifier) {}
  place(o) { /* … */ this.notifier.send(o.email) }
}
new OrderService(new FakeNotifier()) // in tests`,
  },
];

export function SolidExplorer() {
  const [i, setI] = useState(0);
  const [fixed, setFixed] = useState(false);
  const p = SOLID[i];
  return (
    <div className="widget">
      <div className="w-solid-letters">
        {SOLID.map((s, k) => (
          <button key={s.key} className={`w-solid-letter ${k === i ? "is-active" : ""}`} onClick={() => { setI(k); setFixed(false); }} title={s.name}>
            <b>{s.key}</b>
            <span>{s.name}</span>
          </button>
        ))}
      </div>
      <div className="w-solid-rule">
        <b>{p.name}:</b> {p.rule}
      </div>
      <div className="w-toggle">
        <button className={!fixed ? "is-bad" : ""} onClick={() => setFixed(false)}>✕ Violation</button>
        <button className={fixed ? "is-good" : ""} onClick={() => setFixed(true)}>✓ Refactored</button>
      </div>
      <ArchDiagram key={`${p.key}-${fixed}`} spec={fixed ? p.good : p.bad} />
      <div className={`w-msgline ${fixed ? "is-hit" : "is-evict"}`}>{fixed ? p.fix : p.smell}</div>
      <pre className="code">
        {(fixed ? p.goodCode : p.badCode).split("\n").map((l, k) => (
          <div key={k} className="code-line"><span className="ln">{k + 1}</span><span>{l || " "}</span></div>
        ))}
      </pre>
      <Hint>Flip between Violation and Refactored for each letter. In an interview, name the smell first (&ldquo;this class has three reasons to change&rdquo;), then the fix.</Hint>
    </div>
  );
}

/* ───────── Context window builder ───────── */
interface Seg { id: string; label: string; tokens: number; stable: boolean; color: string; max: number }

const SEGS: Seg[] = [
  { id: "sys", label: "System prompt", tokens: 2000, stable: true, color: "#3b82c4", max: 10000 },
  { id: "tools", label: "Tool definitions", tokens: 4000, stable: true, color: "#0f9aa8", max: 20000 },
  { id: "shots", label: "Few-shot examples", tokens: 1500, stable: true, color: "#8b5cf6", max: 10000 },
  { id: "docs", label: "Retrieved documents", tokens: 12000, stable: false, color: "#b8862b", max: 80000 },
  { id: "hist", label: "Conversation history", tokens: 20000, stable: false, color: "#d9467a", max: 150000 },
  { id: "user", label: "User message", tokens: 300, stable: false, color: "#e2654a", max: 5000 },
];

export function ContextBuilder() {
  const [win, setWin] = useState(200000);
  const [out, setOut] = useState(4000);
  const [vals, setVals] = useState(() => Object.fromEntries(SEGS.map((s) => [s.id, s.tokens])) as Record<string, number>);
  const [stableFirst, setStableFirst] = useState(true);
  const [summarize, setSummarize] = useState(false);
  const [topK, setTopK] = useState(false);

  const segs = useMemo(() => {
    const list = SEGS.map((s) => ({
      ...s,
      tokens: s.id === "hist" && summarize ? Math.min(vals.hist, 1500) : s.id === "docs" && topK ? Math.min(vals.docs, 4000) : vals[s.id],
    }));
    if (stableFirst) return list;
    // naive ordering: dynamic content interleaved before stable content
    return [list[3], list[0], list[4], list[1], list[2], list[5]];
  }, [vals, stableFirst, summarize, topK]);

  const input = segs.reduce((a, s) => a + s.tokens, 0);
  const used = input + out;
  const over = used > win;
  let prefix = 0;
  for (const s of segs) {
    if (!s.stable) break;
    prefix += s.tokens;
  }
  const price = 3; // $ per 1M input tokens (placeholder)
  const costNo = (input * price) / 1e6;
  const costCached = ((input - prefix) * price + prefix * price * 0.1) / 1e6;

  return (
    <div className="widget">
      <div className="chips">
        <span className="small muted">Context window:</span>
        {[32000, 128000, 200000, 1000000].map((w) => (
          <button key={w} className={`chip-btn ${win === w ? "is-active" : ""}`} onClick={() => setWin(w)}>{fmt(w, 0)}</button>
        ))}
      </div>
      <div className="w-ctx">
        <div className="w-ctx-bar">
          {segs.map((s) => (
            <div key={s.id} style={{ width: `${(s.tokens / Math.max(win, used)) * 100}%`, background: s.color }} title={`${s.label}: ${fmt(s.tokens)} tokens`} />
          ))}
          <div style={{ width: `${(out / Math.max(win, used)) * 100}%` }} className="w-ctx-out" title="Reserved for output" />
        </div>
        {prefix > 0 && (
          <div className="w-ctx-cache" style={{ width: `${(prefix / Math.max(win, used)) * 100}%` }}>
            cacheable prefix
          </div>
        )}
        {over && <div className="w-ctx-limit" style={{ left: `${(win / used) * 100}%` }} />}
      </div>
      <div className="w-legend">
        {segs.map((s) => (
          <span key={s.id}><i style={{ background: s.color }} />{s.label}{s.stable ? " (stable)" : ""}</span>
        ))}
        <span><i className="w-ctx-out" />Output reserve</span>
      </div>
      <div className="w-grid2 w-sliders">
        {SEGS.map((s) => (
          <Slider key={s.id} label={s.label} value={vals[s.id]} min={0} max={s.max} step={100} onChange={(v) => setVals({ ...vals, [s.id]: v })} />
        ))}
        <Slider label="Output reserve" value={out} min={500} max={32000} step={500} onChange={setOut} />
      </div>
      <div className="chips">
        <button className={`chip-btn ${stableFirst ? "is-active" : ""}`} onClick={() => setStableFirst(!stableFirst)}>Stable content first</button>
        <button className={`chip-btn ${summarize ? "is-active" : ""}`} onClick={() => setSummarize(!summarize)}>Summarize history</button>
        <button className={`chip-btn ${topK ? "is-active" : ""}`} onClick={() => setTopK(!topK)}>Rerank → top-k docs only</button>
      </div>
      {over && <div className="w-warn">⚠ Over the window by {fmt(used - win)} tokens: the request fails or history gets truncated.</div>}
      <div className="w-stats">
        <Stat label="window used" value={`${Math.round((used / win) * 100)}%`} tone={over ? "bad" : used / win > 0.7 ? "accent" : "ok"} />
        <Stat label="cacheable prefix" value={`${fmt(prefix)} tok`} tone={prefix ? "ok" : "bad"} />
        <Stat label="input $ / call (no cache)" value={`$${costNo.toFixed(4)}`} />
        <Stat label="input $ / call (cached)" value={`$${costCached.toFixed(4)}`} tone="ok" />
      </div>
      <Hint>Put stable content (system prompt, tools, examples) first so it forms a cacheable prefix, then toggle it off and watch the prefix vanish. Summarizing history and sending only the top-k reranked docs keep the window lean, which also helps quality. Prices are placeholders.</Hint>
    </div>
  );
}

/* ───────── Database picker ───────── */
const NEEDS = [
  ["acid", "ACID multi-row transactions"],
  ["joins", "Joins / ad-hoc queries"],
  ["writes", "> 100K writes/s"],
  ["kv", "Key lookups at any scale"],
  ["schema", "Flexible / evolving schema"],
  ["text", "Full-text search"],
  ["olap", "Analytics aggregations"],
  ["fast", "Sub-millisecond reads"],
  ["graph", "Multi-hop graph traversal"],
  ["vector", "Similarity (vector) search"],
  ["blob", "Large files / blobs"],
  ["geo", "Multi-region writes"],
] as const;

type Need = (typeof NEEDS)[number][0];

const STORES: { name: string; kind: string; good: Need[]; bad: Need[]; note: string }[] = [
  { name: "PostgreSQL", kind: "Relational", good: ["acid", "joins", "schema", "vector"], bad: ["writes", "blob", "geo"], note: "Default choice; JSONB and pgvector stretch it far." },
  { name: "DynamoDB", kind: "Key-value / document", good: ["kv", "writes", "schema", "geo"], bad: ["joins", "olap", "text", "acid"], note: "Design tables for access patterns up front." },
  { name: "Cassandra / Scylla", kind: "Wide-column (LSM)", good: ["writes", "kv", "geo"], bad: ["acid", "joins", "olap"], note: "Time series, feeds, chat messages." },
  { name: "MongoDB", kind: "Document", good: ["schema", "kv", "text"], bad: ["joins", "olap"], note: "Entity-centric documents." },
  { name: "Elasticsearch", kind: "Search index", good: ["text", "olap", "vector"], bad: ["acid", "writes"], note: "Never your source of truth." },
  { name: "ClickHouse", kind: "Columnar OLAP", good: ["olap", "writes"], bad: ["acid", "kv", "fast"], note: "Billions of rows, aggregations in ms." },
  { name: "Redis", kind: "In-memory", good: ["fast", "kv"], bad: ["acid", "joins", "olap", "blob"], note: "Cache, counters, leaderboards, rate limits." },
  { name: "Neo4j", kind: "Graph", good: ["graph", "acid"], bad: ["writes", "olap"], note: "Fraud rings, social graphs, recommendations." },
  { name: "Vector DB (Milvus, Qdrant)", kind: "Vector", good: ["vector", "schema"], bad: ["acid", "joins"], note: "100M+ embeddings, high-QPS ANN." },
  { name: "S3 / object storage", kind: "Object store", good: ["blob", "geo"], bad: ["fast", "acid", "joins"], note: "Media, backups, data lake." },
  { name: "Spanner / CockroachDB", kind: "Distributed SQL", good: ["acid", "joins", "geo", "writes"], bad: ["fast", "blob"], note: "Global strong consistency, at a cost." },
];

export function DbPicker() {
  const [sel, setSel] = useState<Need[]>(["acid", "joins"]);
  const toggle = (n: Need) => setSel(sel.includes(n) ? sel.filter((x) => x !== n) : [...sel, n]);
  const ranked = STORES.map((s) => {
    const hits = sel.filter((n) => s.good.includes(n));
    const misses = sel.filter((n) => s.bad.includes(n));
    return { ...s, hits, misses, score: hits.length * 2 - misses.length * 2 };
  }).sort((a, b) => b.score - a.score);
  const top = Math.max(1, ranked[0].score);
  const label = (n: Need) => NEEDS.find((x) => x[0] === n)![1];

  return (
    <div className="widget">
      <div className="panel-label">What does the workload need?</div>
      <div className="chips">
        {NEEDS.map(([id, l]) => (
          <button key={id} className={`chip-btn ${sel.includes(id) ? "is-active" : ""}`} onClick={() => toggle(id)}>{l}</button>
        ))}
      </div>
      <div className="w-dbs">
        {ranked.slice(0, 6).map((s, k) => (
          <div key={s.name} className={`w-db ${k === 0 && s.score > 0 ? "is-best" : ""}`}>
            <div className="w-db-head">
              <b>{s.name}</b>
              <span className="small muted">{s.kind}</span>
            </div>
            <div className="w-bar"><div style={{ width: `${Math.max(0, (s.score / top) * 100)}%`, background: s.score > 0 ? "var(--ok)" : "var(--border)" }} /></div>
            <div className="small">
              {s.hits.map((h) => <span key={h} className="w-pro">✓ {label(h)}</span>)}
              {s.misses.map((m) => <span key={m} className="w-con">✕ {label(m)}</span>)}
            </div>
            <div className="small muted">{s.note}</div>
          </div>
        ))}
      </div>
      <Hint>Real systems are polyglot: Postgres as the source of truth, Redis for hot reads, Elasticsearch for search, ClickHouse for analytics, S3 for blobs, all kept in sync via CDC. Pick several needs and notice that no single store wins them all.</Hint>
    </div>
  );
}
