"use client";

import { useMemo, useState } from "react";
import { Slider, Stat, Hint, PALETTE, rng, fmt } from "./ui";

/* ───────── LRU cache ───────── */
export function LruSim() {
  const [cap, setCap] = useState(4);
  const [list, setList] = useState<string[]>([]); // MRU first
  const [msg, setMsg] = useState<{ t: string; kind: "hit" | "miss" | "evict" } | null>(null);
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);
  const [evicted, setEvicted] = useState<string | null>(null);

  const access = (k: string) => {
    if (list.includes(k)) {
      setList([k, ...list.filter((x) => x !== k)]);
      setHits((h) => h + 1);
      setEvicted(null);
      setMsg({ t: `get(${k}) → HIT, moved to front`, kind: "hit" });
    } else {
      setMisses((m) => m + 1);
      const next = [k, ...list];
      if (next.length > cap) {
        const ev = next.pop()!;
        setEvicted(ev);
        setMsg({ t: `get(${k}) → MISS, loaded from DB, evicted LRU "${ev}"`, kind: "evict" });
      } else {
        setEvicted(null);
        setMsg({ t: `get(${k}) → MISS, loaded from DB`, kind: "miss" });
      }
      setList(next);
    }
  };

  return (
    <div className="widget">
      <Slider label="Capacity" value={cap} min={2} max={6} onChange={(v) => { setCap(v); setList((l) => l.slice(0, v)); }} />
      <div className="chips">
        {"ABCDEFGH".split("").map((k) => (
          <button key={k} className="btn" onClick={() => access(k)}>get({k})</button>
        ))}
      </div>
      <div className="w-lru">
        <span className="small muted">head (MRU)</span>
        {Array.from({ length: cap }, (_, i) => (
          <div key={i} className={`w-lru-slot ${list[i] ? "" : "is-empty"} ${i === 0 && msg ? `is-${msg.kind}` : ""}`}>
            {list[i] ?? "·"}
          </div>
        ))}
        <span className="small muted">tail (LRU)</span>
        {evicted && <div className="w-lru-evicted">{evicted} ✕</div>}
      </div>
      {msg && <div className={`w-msgline is-${msg.kind}`}>{msg.t}</div>}
      <div className="w-stats">
        <Stat label="hits" value={hits} tone="ok" />
        <Stat label="misses" value={misses} tone="bad" />
        <Stat label="hit ratio" value={hits + misses ? `${Math.round((hits / (hits + misses)) * 100)}%` : "—"} />
      </div>
      <Hint>HashMap gives O(1) lookup; the doubly linked list gives O(1) move-to-front and evict-from-tail. Try a looping pattern A→E with capacity 4: every access misses. That is LRU&apos;s worst case.</Hint>
    </div>
  );
}

/* ───────── Splitwise debt simplification ───────── */
const PEOPLE = ["Asha", "Ben", "Chen", "Dev"];

export function DebtSim() {
  const [exp, setExp] = useState([
    { payer: 0, amt: 1200 },
    { payer: 1, amt: 800 },
    { payer: 2, amt: 400 },
    { payer: 0, amt: 600 },
  ]);
  const [payer, setPayer] = useState(3);
  const [amt, setAmt] = useState(1000);

  const raw = useMemo(() => {
    const m: Record<string, number> = {};
    exp.forEach((e) => {
      const share = e.amt / PEOPLE.length;
      PEOPLE.forEach((_, p) => {
        if (p === e.payer) return;
        const k = `${p}>${e.payer}`, rk = `${e.payer}>${p}`;
        if (m[rk]) {
          const d = m[rk] - share;
          if (d >= 0) m[rk] = d; else { delete m[rk]; m[k] = -d; }
        } else m[k] = (m[k] ?? 0) + share;
      });
    });
    return Object.entries(m).filter(([, v]) => v > 0.5);
  }, [exp]);

  const net = PEOPLE.map((_, p) => exp.reduce((s, e) => s + (e.payer === p ? e.amt : 0) - e.amt / PEOPLE.length, 0));
  const simplified = useMemo(() => {
    const bal = net.map((v, i) => ({ i, v }));
    const out: [number, number, number][] = [];
    for (let guard = 0; guard < 10; guard++) {
      bal.sort((a, b) => a.v - b.v);
      const d = bal[0], c = bal[bal.length - 1];
      if (c.v < 0.5 || d.v > -0.5) break;
      const x = Math.min(-d.v, c.v);
      out.push([d.i, c.i, x]);
      d.v += x; c.v -= x;
    }
    return out;
  }, [exp]); // eslint-disable-line

  return (
    <div className="widget">
      <div className="chips">
        <select value={payer} onChange={(e) => setPayer(Number(e.target.value))} className="w-select">
          {PEOPLE.map((p, i) => <option key={p} value={i}>{p} paid</option>)}
        </select>
        <input type="number" className="w-num" value={amt} onChange={(e) => setAmt(Number(e.target.value))} />
        <button className="btn btn-primary" onClick={() => setExp([...exp, { payer, amt }])}>+ Add expense (split equally)</button>
        <button className="btn btn-ghost" onClick={() => setExp([])}>Clear</button>
      </div>
      <div className="w-balances">
        {PEOPLE.map((p, i) => (
          <div key={p} className={`w-balance ${net[i] >= 0 ? "w-ok" : "w-bad"}`}>
            <b>{p}</b>
            <span>{net[i] >= 0 ? "+" : "−"}₹{Math.abs(net[i]).toFixed(0)}</span>
          </div>
        ))}
      </div>
      <div className="w-row">
        <div className="w-col">
          <div className="panel-label">Pairwise debts ({raw.length} payments)</div>
          <ul className="w-debts">
            {raw.map(([k, v]) => {
              const [a, b] = k.split(">").map(Number);
              return <li key={k}>{PEOPLE[a]} → {PEOPLE[b]} <b>₹{v.toFixed(0)}</b></li>;
            })}
          </ul>
        </div>
        <div className="w-col">
          <div className="panel-label">Simplified ({simplified.length} payments)</div>
          <ul className="w-debts is-good">
            {simplified.map(([a, b, v], i) => (
              <li key={i}><span style={{ color: PALETTE[a] }}>{PEOPLE[a]}</span> → <span style={{ color: PALETTE[b] }}>{PEOPLE[b]}</span> <b>₹{v.toFixed(0)}</b></li>
            ))}
          </ul>
        </div>
      </div>
      <Hint>Only net balances matter. Greedily match the biggest debtor with the biggest creditor; that settles everyone in at most n − 1 payments.</Hint>
    </div>
  );
}

/* ───────── GPU memory for LLM serving ───────── */
const MODELS = {
  "8B": { p: 8, layers: 32, kv: 8, dim: 128 },
  "70B": { p: 70, layers: 80, kv: 8, dim: 128 },
  "405B": { p: 405, layers: 126, kv: 8, dim: 128 },
};

export function GpuMemCalc() {
  const [m, setM] = useState(MODELS["70B"]);
  const [wBytes, setWBytes] = useState(2);
  const [kvBytes, setKvBytes] = useState(2);
  const [ctx, setCtx] = useState(8);
  const [conc, setConc] = useState(32);
  const [gpu, setGpu] = useState(80);
  const weights = m.p * 1e9 * wBytes;
  const kvPerTok = 2 * m.layers * m.kv * m.dim * kvBytes;
  const kv = kvPerTok * ctx * 1024 * conc;
  const total = weights + kv;
  const gpus = Math.ceil(total / (gpu * 1e9 * 0.9));
  const wPct = (weights / total) * 100;

  return (
    <div className="widget">
      <div className="chips">
        {Object.keys(MODELS).map((k) => (
          <button key={k} className={`chip-btn ${m === MODELS[k as keyof typeof MODELS] ? "is-active" : ""}`} onClick={() => setM(MODELS[k as keyof typeof MODELS])}>{k} model</button>
        ))}
      </div>
      <div className="chips">
        <span className="small muted">Weights:</span>
        {[[2, "FP16"], [1, "FP8"], [0.5, "INT4"]].map(([b, l]) => (
          <button key={l} className={`chip-btn ${wBytes === b ? "is-active" : ""}`} onClick={() => setWBytes(b as number)}>{l}</button>
        ))}
        <span className="small muted">KV cache:</span>
        {[[2, "FP16"], [1, "FP8"]].map(([b, l]) => (
          <button key={l} className={`chip-btn ${kvBytes === b ? "is-active" : ""}`} onClick={() => setKvBytes(b as number)}>{l}</button>
        ))}
      </div>
      <div className="w-sliders w-grid2">
        <Slider label="Context per sequence" value={ctx} min={1} max={128} onChange={setCtx} suffix="K tokens" />
        <Slider label="Concurrent sequences" value={conc} min={1} max={256} onChange={setConc} />
        <Slider label="GPU memory" value={gpu} min={24} max={192} step={8} onChange={setGpu} suffix=" GB" />
      </div>
      <div className="w-stack-bar">
        <div style={{ width: `${wPct}%` }} className="w-seg-a">weights {(weights / 1e9).toFixed(0)} GB</div>
        <div style={{ width: `${100 - wPct}%` }} className="w-seg-b">KV {(kv / 1e9).toFixed(0)} GB</div>
      </div>
      <div className="w-stats">
        <Stat label="KV per token" value={`${(kvPerTok / 1024).toFixed(0)} KB`} />
        <Stat label="total memory" value={`${(total / 1e9).toFixed(0)} GB`} tone="accent" />
        <Stat label={`${gpu} GB GPUs needed`} value={gpus} tone={gpus <= 1 ? "ok" : gpus <= 8 ? "accent" : "bad"} />
      </div>
      <Hint>At long contexts and high concurrency the KV cache, not the weights, eats your GPUs. That is why PagedAttention, GQA, FP8 KV and prefix caching matter so much.</Hint>
    </div>
  );
}

/* ───────── Attention ───────── */
const SENTS = {
  tired: "The animal didn't cross the street because it was too tired".split(" "),
  wide: "The animal didn't cross the street because it was too wide".split(" "),
};

function weights(tokens: string[], q: number, variant: "tired" | "wide") {
  const w = tokens.map((t, i) => {
    let s = 0.04;
    if (i === q) s += 0.25;
    if (Math.abs(i - q) === 1) s += 0.1;
    if (["The", "the"].includes(t)) s *= 0.5;
    return s;
  });
  const it = tokens.indexOf("it");
  if (q === it) {
    w[1] += variant === "tired" ? 0.6 : 0.08;
    w[5] += variant === "wide" ? 0.6 : 0.08;
    w[9] += 0.1;
  }
  if (q === 9) w[it] += 0.35;
  if (q === 3) { w[5] += 0.3; w[1] += 0.2; }
  if (q === 5) w[3] += 0.25;
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}

export function AttentionViz() {
  const [variant, setVariant] = useState<"tired" | "wide">("tired");
  const tokens = SENTS[variant];
  const [q, setQ] = useState(7);
  const w = weights(tokens, q, variant);
  const max = Math.max(...w);

  return (
    <div className="widget">
      <div className="chips">
        <button className={`chip-btn ${variant === "tired" ? "is-active" : ""}`} onClick={() => setVariant("tired")}>…it was too <b>tired</b></button>
        <button className={`chip-btn ${variant === "wide" ? "is-active" : ""}`} onClick={() => setVariant("wide")}>…it was too <b>wide</b></button>
      </div>
      <p className="small muted">Click a token to make it the query. Shading = how much it attends to each other token.</p>
      <div className="w-tokens">
        {tokens.map((t, i) => (
          <button key={i} onClick={() => setQ(i)} className={`w-token ${i === q ? "is-q" : ""}`}
            style={{ background: i === q ? undefined : `color-mix(in srgb, var(--accent) ${Math.round((w[i] / max) * 85)}%, transparent)` }}>
            {t}
            <span className="w-token-w">{(w[i] * 100).toFixed(0)}%</span>
          </button>
        ))}
      </div>
      <div className="w-attn-bars">
        {tokens.map((t, i) => (
          <div key={i} className="w-attn-row">
            <span>{t}</span>
            <div className="w-bar"><div style={{ width: `${(w[i] / max) * 100}%`, background: "var(--accent)" }} /></div>
          </div>
        ))}
      </div>
      <Hint>Select “it”, then switch between tired and wide: one word changes which noun &ldquo;it&rdquo; attends to. Real heads learn patterns like this from data. (Weights here are illustrative.)</Hint>
    </div>
  );
}

/* ───────── Vector search ───────── */
const WORDS: [string, number, number, number][] = [
  ["cat", 0, 18, 22], ["kitten", 0, 22, 18], ["dog", 0, 26, 28], ["puppy", 0, 30, 22], ["lion", 0, 14, 30], ["wolf", 0, 24, 34],
  ["apple", 1, 72, 20], ["banana", 1, 80, 26], ["mango", 1, 76, 14], ["cherry", 1, 68, 28], ["grape", 1, 84, 18],
  ["car", 2, 22, 74], ["truck", 2, 28, 80], ["bus", 2, 18, 84], ["bike", 2, 32, 70], ["train", 2, 14, 76],
  ["python", 3, 74, 72], ["java", 3, 80, 78], ["rust", 3, 70, 82], ["kotlin", 3, 84, 70], ["golang", 3, 76, 86],
  ["jaguar", 0, 40, 46], ["apple-inc", 3, 62, 56],
];
const CL = ["animals", "fruits", "vehicles", "programming"];

export function VectorSearch() {
  const [qp, setQp] = useState({ x: 46, y: 52 });
  const [k, setK] = useState(4);
  const ranked = WORDS.map(([w, c, x, y]) => ({ w, c, x, y, d: Math.hypot(x - qp.x, y - qp.y) })).sort((a, b) => a.d - b.d);
  const top = ranked.slice(0, k);

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setQp({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
  };

  return (
    <div className="widget">
      <div className="w-row">
        <svg viewBox="0 0 100 100" className="w-svg w-plane" onClick={onClick} style={{ maxWidth: 360, cursor: "crosshair" }}>
          {top.map((t) => <line key={t.w} x1={qp.x} y1={qp.y} x2={t.x} y2={t.y} className="w-nn-line" />)}
          {WORDS.map(([w, c, x, y]) => (
            <g key={w}>
              <circle cx={x} cy={y} r={top.some((t) => t.w === w) ? 2.2 : 1.5} fill={PALETTE[c + 1]} />
              <text x={x + 2.5} y={y + 1.2} className="w-word">{w}</text>
            </g>
          ))}
          <circle cx={qp.x} cy={qp.y} r={2.6} className="w-query" />
        </svg>
        <div className="w-col">
          <Slider label="k (nearest neighbours)" value={k} min={1} max={8} onChange={setK} />
          <div className="chips">
            {[["“kitty”", 20, 20], ["“sedan”", 24, 77], ["“tropical fruit”", 78, 18], ["“JVM language”", 81, 75]].map(([l, x, y]) => (
              <button key={l as string} className="chip-btn" onClick={() => setQp({ x: x as number, y: y as number })}>{l}</button>
            ))}
          </div>
          <ol className="w-nn">
            {top.map((t) => (
              <li key={t.w}><b style={{ color: PALETTE[t.c + 1] }}>{t.w}</b> <span className="small muted">{CL[t.c]} · d={t.d.toFixed(1)}</span></li>
            ))}
          </ol>
        </div>
      </div>
      <Hint>Click anywhere to place a query embedding. Words with similar meaning sit close together. Note &ldquo;jaguar&rdquo; and &ldquo;apple-inc&rdquo; between clusters: ambiguity is why hybrid search with BM25 and reranking helps. (2-D toy projection; real embeddings have hundreds of dimensions.)</Hint>
    </div>
  );
}

/* ───────── LLM cost calculator ───────── */
export function LlmCostCalc() {
  const [reqs, setReqs] = useState(10);
  const [tin, setTin] = useState(3000);
  const [tout, setTout] = useState(500);
  const [pin, setPin] = useState(3);
  const [pout, setPout] = useState(15);
  const [cacheHit, setCacheHit] = useState(0);
  const [route, setRoute] = useState(0);
  const base = (tin * pin + tout * pout) / 1e6;
  const cachedIn = tin * (cacheHit / 100);
  const big = ((tin - cachedIn) * pin + cachedIn * pin * 0.1 + tout * pout) / 1e6;
  const small = big / 5;
  const per = big * (1 - route / 100) + small * (route / 100);
  const monthly = per * reqs * 1e6;

  return (
    <div className="widget">
      <div className="w-sliders w-grid2">
        <Slider label="Requests / month" value={reqs} min={0.1} max={200} step={0.1} onChange={setReqs} suffix="M" />
        <Slider label="Input tokens / request" value={tin} min={100} max={50000} step={100} onChange={setTin} />
        <Slider label="Output tokens / request" value={tout} min={50} max={4000} step={50} onChange={setTout} />
        <Slider label="Input price" value={pin} min={0.1} max={15} step={0.1} onChange={setPin} suffix=" $/1M" />
        <Slider label="Output price" value={pout} min={0.4} max={75} step={0.1} onChange={setPout} suffix=" $/1M" />
        <Slider label="Prompt-cache hit (input)" value={cacheHit} min={0} max={95} onChange={setCacheHit} suffix="%" />
        <Slider label="Routed to small model (≈5× cheaper)" value={route} min={0} max={90} onChange={setRoute} suffix="%" />
      </div>
      <div className="w-stack-bar">
        <div className="w-seg-a" style={{ width: `${((tin * pin) / (tin * pin + tout * pout)) * 100}%` }}>input</div>
        <div className="w-seg-b" style={{ width: `${((tout * pout) / (tin * pin + tout * pout)) * 100}%` }}>output</div>
      </div>
      <div className="w-stats">
        <Stat label="cost / request" value={`$${per.toFixed(4)}`} />
        <Stat label="monthly" value={`$${fmt(monthly)}`} tone="accent" />
        <Stat label="saved vs baseline" value={`${base ? Math.round((1 - per / base) * 100) : 0}%`} tone="ok" />
      </div>
      <Hint>Prices are editable placeholders; plug in your provider&apos;s current rates. Turn on prompt caching and routing and watch how much they save compared with simply buying more GPUs.</Hint>
    </div>
  );
}

/* ───────── Precision / recall ───────── */
export function PrecisionRecall() {
  const data = useMemo(() => {
    const r = rng(42);
    const beta = (m: number) => Math.min(0.999, Math.max(0.001, m + (r() + r() + r() - 1.5) * 0.28));
    return [
      ...Array.from({ length: 980 }, () => ({ s: beta(0.28), y: 0 })),
      ...Array.from({ length: 20 }, () => ({ s: beta(0.72), y: 1 })),
    ];
  }, []);
  const [t, setT] = useState(0.5);
  const tp = data.filter((d) => d.y && d.s >= t).length;
  const fp = data.filter((d) => !d.y && d.s >= t).length;
  const fn = data.filter((d) => d.y && d.s < t).length;
  const tn = data.length - tp - fp - fn;
  const prec = tp + fp ? tp / (tp + fp) : 0;
  const rec = tp / (tp + fn);
  const acc = (tp + tn) / data.length;
  const bins = 25;
  const hist = (y: number) => Array.from({ length: bins }, (_, b) => data.filter((d) => d.y === y && Math.floor(d.s * bins) === b).length);
  const h0 = hist(0), h1 = hist(1);
  const max0 = Math.max(...h0), max1 = Math.max(...h1);

  return (
    <div className="widget">
      <svg viewBox="0 0 250 110" className="w-svg">
        {h0.map((c, b) => <rect key={`a${b}`} x={b * 10} y={60 - (c / max0) * 55} width={9} height={(c / max0) * 55} fill="var(--ok)" opacity={0.7} />)}
        {h1.map((c, b) => <rect key={`b${b}`} x={b * 10} y={105 - (c / max1) * 40} width={9} height={(c / max1) * 40} fill="var(--accent)" opacity={0.85} />)}
        <line x1={t * 250} x2={t * 250} y1={0} y2={110} className="w-threshold" />
        <text x={4} y={10} className="w-hist-label">legit (980)</text>
        <text x={4} y={72} className="w-hist-label">fraud (20)</text>
      </svg>
      <Slider label="Decision threshold" value={t} min={0.05} max={0.95} step={0.01} onChange={setT} />
      <div className="w-confusion">
        <div className="w-ok">TP {tp}</div><div className="w-bad">FP {fp}</div>
        <div className="w-bad">FN {fn}</div><div>TN {tn}</div>
      </div>
      <div className="w-stats">
        <Stat label="precision" value={`${(prec * 100).toFixed(0)}%`} tone="accent" />
        <Stat label="recall" value={`${(rec * 100).toFixed(0)}%`} tone="accent" />
        <Stat label="accuracy" value={`${(acc * 100).toFixed(1)}%`} />
        <Stat label="always say 'legit' accuracy" value="98.0%" tone="bad" />
      </div>
      <Hint>With 2% fraud, a model that never flags anything is 98% accurate and useless. Slide the threshold: precision means less customer friction, recall means less fraud loss.</Hint>
    </div>
  );
}
