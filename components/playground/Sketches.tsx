"use client";

import { useMemo, useState } from "react";
import { Shell, Group as G, Seg, Scenario, Metric, LogLine } from "./Shell";
import { rng } from "../widgets/ui";

const fnv = (s: string, seed: number) => { let x = 0x811c9dc5 ^ seed; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } x ^= x >>> 13; x = Math.imul(x, 0x5bd1e995); return (x ^ (x >>> 15)) >>> 0; };

type Tab = "bloom" | "cms" | "hll";

export function SketchPlayground() {
  const [tab, setTab] = useState<Tab>("bloom");
  // Bloom
  const [m, setM] = useState(512);
  const [kh, setKh] = useState(3);
  const [nIns, setNIns] = useState(80);
  // Count-Min
  const [w, setW] = useState(32);
  const [d, setD] = useState(3);
  const [events, setEvents] = useState(5000);
  // HLL
  const [p, setP] = useState(6);
  const [distinct, setDistinct] = useState(10000);
  const [active, setActive] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);

  const bloom = useMemo(() => {
    const bits = new Uint8Array(m);
    for (let i = 0; i < nIns; i++) for (let j = 0; j < kh; j++) bits[fnv(`user-${i}`, j) % m] = 1;
    let fp = 0; const probes = 2000;
    for (let i = 0; i < probes; i++) { let all = true; for (let j = 0; j < kh; j++) if (!bits[fnv(`other-${i}`, j) % m]) { all = false; break; } if (all) fp++; }
    const theory = Math.pow(1 - Math.exp((-kh * nIns) / m), kh);
    const optimalK = Math.max(1, Math.round((m / nIns) * Math.LN2));
    return { bits, fpRate: fp / probes, theory, fill: bits.reduce((a, b) => a + b, 0) / m, optimalK };
  }, [m, kh, nIns]);

  const cms = useMemo(() => {
    const r = rng(11);
    const truth = new Map<string, number>();
    const table = Array.from({ length: d }, () => new Uint32Array(w));
    for (let i = 0; i < events; i++) {
      const item = `song-${1 + Math.floor(Math.pow(r(), 2.4) * 300)}`;
      truth.set(item, (truth.get(item) ?? 0) + 1);
      for (let j = 0; j < d; j++) table[j][fnv(item, j) % w]++;
    }
    const est = (item: string) => Math.min(...table.map((row, j) => row[fnv(item, j) % w]));
    const rows = [...truth.entries()].sort((a, b) => b[1] - a[1]);
    const top = rows.slice(0, 8).map(([k, v]) => ({ k, v, e: est(k) }));
    const tail = rows.slice(-5).map(([k, v]) => ({ k, v, e: est(k) }));
    const avgErr = rows.reduce((a, [k, v]) => a + (est(k) - v), 0) / rows.length;
    return { table, top, tail, avgErr, bound: (Math.E / w) * events, memory: w * d * 4, exactMemory: truth.size * 24 };
  }, [w, d, events]);

  const hll = useMemo(() => {
    const M = 1 << p;
    const reg = new Uint8Array(M);
    for (let i = 0; i < distinct; i++) {
      const h = fnv(`visitor-${i}`, 7);
      const idx = h >>> (32 - p);
      const rest = (h << p) >>> 0;
      const rank = rest === 0 ? 32 - p + 1 : Math.clz32(rest) + 1;
      if (rank > reg[idx]) reg[idx] = rank;
    }
    const alpha = M === 16 ? 0.673 : M === 32 ? 0.697 : M === 64 ? 0.709 : 0.7213 / (1 + 1.079 / M);
    let est = alpha * M * M / reg.reduce((a, r) => a + Math.pow(2, -r), 0);
    const zeros = reg.filter((r) => r === 0).length;
    if (est <= 2.5 * M && zeros) est = M * Math.log(M / zeros);
    return { reg, est, err: Math.abs(est - distinct) / distinct, stdErr: 1.04 / Math.sqrt(M), bytes: M * 6 / 8 };
  }, [p, distinct]);

  const SCN: (Scenario & { apply: () => void })[] = [
    { id: "bloom-ok", tag: "basics", title: "Bloom filter: no false negatives", watch: "80 usernames inserted into 1,024 bits with 3 hashes. Every inserted name is reported present; only about 1% of never-inserted names are false positives, matching the formula.", lesson: "Bloom filters answer 'definitely not' or 'probably yes'. Use them to skip disk reads or check username availability.", apply: () => { setTab("bloom"); setM(1024); setKh(3); setNIns(80); } },
    { id: "bloom-full", tag: "gotcha", title: "Overfilled Bloom filter", watch: "Insert 400 items into the same 512 bits: most bits are set and the false-positive rate explodes.", lesson: "Size m ≈ −n·ln(p)/ln(2)² for n items at false-positive rate p (~9.6 bits per item for 1%).", apply: () => { setTab("bloom"); setM(512); setKh(3); setNIns(400); } },
    { id: "bloom-k", tag: "gotcha", title: "Too many hash functions", watch: "k=10 with modest load: each insert sets 10 bits, filling the array faster. The panel shows the optimal k = (m/n)·ln 2.", lesson: "More hashes isn't always better; there's an optimal k.", apply: () => { setTab("bloom"); setM(512); setKh(10); setNIns(80); } },
    { id: "cms", tag: "basics", title: "Count-Min sketch for heavy hitters", watch: "5,000 plays over 300 songs (skewed). The sketch's estimates for the top songs are close to the truth, using a fixed tiny table.", lesson: "Top-K / heavy hitters on streams in O(w·d) memory; estimates only ever overcount.", apply: () => { setTab("cms"); setW(32); setD(3); setEvents(5000); } },
    { id: "cms-narrow", tag: "gotcha", title: "Count-Min too narrow", watch: "Width 8: many songs collide in every row, so rare songs look popular (see the long-tail rows).", lesson: "Error ≤ (e/w)·N with probability 1 − e^−d: width controls error, depth controls confidence.", apply: () => { setTab("cms"); setW(8); setD(2); setEvents(5000); } },
    { id: "hll", tag: "basics", title: "HyperLogLog: count distinct visitors", watch: "Estimate 10,000 unique visitors with 64 tiny registers (~48 bytes). Typical error ≈ 1.04/√m.", lesson: "HLL counts billions of uniques in KBs and merges across shards (Redis PFADD / PFCOUNT).", apply: () => { setTab("hll"); setP(6); setDistinct(10000); } },
    { id: "hll-precise", tag: "scale", title: "More registers, less error", watch: "Precision 12 (4,096 registers, ~3 KB): error drops to around 1–2%.", lesson: "Memory vs accuracy is a dial: Redis uses 16,384 registers (12 KB) for 0.81% standard error.", apply: () => { setTab("hll"); setP(12); setDistinct(100000); } },
  ];
  const load = (id: string) => { SCN.find((s) => s.id === id)!.apply(); setActive(id); setLog((l) => [...l, { t: l.length, text: `Scenario: ${SCN.find((s) => s.id === id)!.title}`, kind: "ok" }]); };

  const metrics: Metric[] =
    tab === "bloom"
      ? [
          { label: "false-positive rate (measured)", value: `${(bloom.fpRate * 100).toFixed(2)}%`, tone: bloom.fpRate > 0.05 ? "bad" : "ok" },
          { label: "theory (1−e^−kn/m)^k", value: `${(bloom.theory * 100).toFixed(2)}%` },
          { label: "bits set", value: `${Math.round(bloom.fill * 100)}%`, tone: bloom.fill > 0.6 ? "bad" : undefined },
          { label: "false negatives", value: 0, tone: "ok" },
          { label: "optimal k", value: bloom.optimalK },
          { label: "memory", value: `${m / 8} bytes` },
        ]
      : tab === "cms"
      ? [
          { label: "avg overcount", value: cms.avgErr.toFixed(1), tone: cms.avgErr > 30 ? "bad" : "ok" },
          { label: "error bound (e/w)·N", value: Math.round(cms.bound) },
          { label: "sketch memory", value: `${cms.memory} B` },
          { label: "exact map memory", value: `~${cms.exactMemory} B` },
        ]
      : [
          { label: "true distinct", value: distinct.toLocaleString("en-US") },
          { label: "HLL estimate", value: Math.round(hll.est).toLocaleString("en-US") },
          { label: "error", value: `${(hll.err * 100).toFixed(1)}%`, tone: hll.err > 0.1 ? "bad" : "ok" },
          { label: "expected std error", value: `${(hll.stdErr * 100).toFixed(1)}%` },
          { label: "memory", value: `${Math.round(hll.bytes)} B` },
        ];

  const controls = (
    <>
      <G title="Structure"><Seg value={tab} options={[["bloom", "Bloom filter"], ["cms", "Count-Min"], ["hll", "HyperLogLog"]]} onChange={setTab} /></G>
      {tab === "bloom" && <G title="Bloom filter">
        <label className="pg-slider">bits m <input type="range" min={64} max={2048} step={64} value={m} onChange={(e) => setM(+e.target.value)} /> <b>{m}</b></label>
        <label className="pg-slider">hashes k <input type="range" min={1} max={12} value={kh} onChange={(e) => setKh(+e.target.value)} /> <b>{kh}</b></label>
        <label className="pg-slider">items n <input type="range" min={0} max={600} step={10} value={nIns} onChange={(e) => setNIns(+e.target.value)} /> <b>{nIns}</b></label>
      </G>}
      {tab === "cms" && <G title="Count-Min sketch">
        <label className="pg-slider">width w <input type="range" min={4} max={256} step={4} value={w} onChange={(e) => setW(+e.target.value)} /> <b>{w}</b></label>
        <label className="pg-slider">depth d <input type="range" min={1} max={8} value={d} onChange={(e) => setD(+e.target.value)} /> <b>{d}</b></label>
        <label className="pg-slider">events N <input type="range" min={500} max={50000} step={500} value={events} onChange={(e) => setEvents(+e.target.value)} /> <b>{events.toLocaleString("en-US")}</b></label>
      </G>}
      {tab === "hll" && <G title="HyperLogLog">
        <label className="pg-slider">precision p <input type="range" min={4} max={14} value={p} onChange={(e) => setP(+e.target.value)} /> <b>{p} ({1 << p} registers)</b></label>
        <label className="pg-slider">distinct items <input type="range" min={100} max={200000} step={100} value={distinct} onChange={(e) => setDistinct(+e.target.value)} /> <b>{distinct.toLocaleString("en-US")}</b></label>
      </G>}
    </>
  );

  return (
    <Shell name="sketches" noClock scenarios={SCN} active={active} onLoad={load} running={false} setRunning={() => {}} speed={1} setSpeed={() => {}} onStep={() => {}} onReset={() => setActive(null)}
      tick={0} metrics={metrics} log={log} controls={controls}>
      {tab === "bloom" && <div className="sk-bits">{Array.from(bloom.bits).map((b, i) => <span key={i} className={b ? "is-on" : ""} />)}</div>}
      {tab === "cms" && (
        <div className="w-row">
          <div className="w-col">
            <div className="panel-label">Sketch table ({d} × {w})</div>
            <div className="sk-cms" style={{ gridTemplateColumns: `repeat(${Math.min(w, 64)}, 1fr)` }}>
              {cms.table.flatMap((row, j) => Array.from(row).slice(0, 64).map((v, i) => <span key={`${j}-${i}`} style={{ opacity: 0.15 + Math.min(1, v / (events / w / 1.5)) * 0.85 }} title={`${v}`} />))}
            </div>
          </div>
          <div className="w-col">
            <table className="cs-table"><thead><tr><th>song</th><th>true</th><th>estimate</th></tr></thead><tbody>
              {[...cms.top, ...cms.tail].map((r) => <tr key={r.k}><td>{r.k}</td><td>{r.v}</td><td className={r.e - r.v > Math.max(5, r.v * 0.5) ? "cs-stale" : ""}>{r.e}</td></tr>)}
            </tbody></table>
          </div>
        </div>
      )}
      {tab === "hll" && <div className="sk-hll">{Array.from(hll.reg).slice(0, 256).map((r, i) => <span key={i} style={{ height: `${Math.min(100, r * 6)}%` }} title={`register ${i}: ${r}`} />)}</div>}
    </Shell>
  );
}
