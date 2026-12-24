"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Backups, restores & retention. 1 tick = 3 hours. A 2 TB production database. Backup mechanisms: nightly full
   backup (02:00), hourly incrementals, continuous WAL archiving (point-in-time recovery), an off-site copy in a
   separate account with object lock, a delayed replica, and automated restore drills. Incidents: an operator
   drops a table, a bad deploy silently corrupts data, an attacker deletes everything in the account, the backup
   job silently breaks. When an incident is detected the on-call restores from the best surviving point:
   data lost (RPO) and time to restore (RTO) are computed from what actually exists. */

const H = 3;              // hours per tick
const SIZE_TB = 2;

interface Point { h: number; kind: "full" | "incr"; good: boolean; offsite: boolean }
interface Outcome { what: string; lost: number | null; rto: number | null; how: string; at: number }
interface St {
  tick: number; log: LogLine[];
  fulls: boolean; incr: boolean; pitr: boolean; offsite: boolean; drills: boolean; retention: 7 | 35; delayed: boolean; method: "snapshot" | "dump";
  points: Point[]; walFrom: number; brokenFrom: number; brokenFixed: boolean; lastDrill: number; drillOk: boolean;
  corruptFrom: number; discoverAt: number; dropAt: number; ransomAt: number;
  outcomes: Outcome[];
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const hours = (s: St) => s.tick * H;
const clock = (h: number) => { const m = Math.max(0, Math.round(h * 60)); return `day ${Math.floor(m / 1440)} ${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const dur = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);

function init(): St {
  return {
    tick: 0, log: [],
    fulls: true, incr: true, pitr: true, offsite: true, drills: true, retention: 35, delayed: false, method: "snapshot",
    points: [{ h: -22, kind: "full", good: true, offsite: true }], walFrom: -22, brokenFrom: 0, brokenFixed: false, lastDrill: -1, drillOk: true,
    corruptFrom: 0, discoverAt: 0, dropAt: 0, ransomAt: 0,
    outcomes: [],
    script: [],
  };
}

function restoreTime(s: St, p: Point | null, replayHours: number, fromOffsite: boolean) {
  const prep = s.drills ? 0.5 : 3;                                  // a rehearsed runbook vs working it out at 3 a.m.
  const base = s.method === "snapshot" ? SIZE_TB / 1.5 : SIZE_TB / 0.15;   // TB per hour
  const incr = p && p.kind === "incr" ? 0.3 : 0;
  return prep + base + incr + replayHours * 0.05 + (fromOffsite ? 2 : 0);
}

/** best restore point at or before `target` that survives (good, retained, and reachable) */
function best(s: St, target: number, opts: { offsiteOnly?: boolean } = {}) {
  const now = hours(s);
  const keep = (p: Point) => p.h >= now - s.retention * 24 && p.h <= target && (!opts.offsiteOnly || p.offsite);
  const fulls = s.points.filter((p) => p.kind === "full" && p.good && keep(p)).sort((a, b) => b.h - a.h);
  const incs = s.points.filter((p) => p.kind === "incr" && p.good && keep(p)).sort((a, b) => b.h - a.h);
  const base = fulls[0] || null;
  // incrementals need their full; PITR needs a base and the WAL since then
  const inc = base ? incs.find((p) => p.h > base.h) || null : null;
  if (s.pitr && !opts.offsiteOnly && base && s.walFrom <= base.h && target >= base.h) return { p: base, at: target, replay: target - base.h, how: `last good base backup (${clock(base.h)}) + WAL replay to ${clock(target)}` };
  if (inc) return { p: inc, at: inc.h, replay: 0, how: `incremental backup from ${clock(inc.h)}` };
  if (base) return { p: base, at: base.h, replay: 0, how: `full backup from ${clock(base.h)}` };
  return null;
}

function record(s: St, o: Outcome) {
  s.outcomes.unshift(o); if (s.outcomes.length > 4) s.outcomes.pop();
  if (o.lost === null) emit(s, `${o.what}: NO usable backup. ${o.how}`, "bad");
  else emit(s, `${o.what}: restored from ${o.how}. Data lost: ${o.lost < 0.02 ? "none" : dur(o.lost)}. Time to restore: ${dur(o.rto!)}.`, o.lost > 1 || o.rto! > 8 ? "bad" : "ok");
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const now = hours(s), prev = now - H;
  // ── backups taken during these 3 hours ──
  for (let h = Math.floor(prev) + 1; h <= now; h++) {
    const broken = s.brokenFrom > 0 && h >= s.brokenFrom && !s.brokenFixed;
    if (s.fulls && h % 24 === 2) { s.points.push({ h, kind: "full", good: !broken, offsite: s.offsite }); }
    if (s.incr && h % 24 !== 2) s.points.push({ h, kind: "incr", good: !broken, offsite: s.offsite });
  }
  if (!s.pitr) s.walFrom = Infinity; else if (s.walFrom === Infinity) s.walFrom = now;
  // retention: expire what's too old (off-site copies use the same policy)
  s.points = s.points.filter((p) => p.h >= now - s.retention * 24);
  // ── restore drills: once a day, restore last night's backup into a scratch environment and run checks ──
  if (s.drills && Math.floor(now / 24) !== Math.floor(prev / 24)) {
    const last = s.points.filter((p) => p.kind === "full").sort((a, b) => b.h - a.h)[0];
    s.lastDrill = now;
    if (last && !last.good && !s.brokenFixed) { s.drillOk = false; s.brokenFixed = true; emit(s, `Restore drill FAILED: last night's backup is an empty file (the backup job has been broken since ${clock(s.brokenFrom)}). Paged on-call; job fixed and a fresh full backup taken.`, "warn"); s.points.push({ h: now, kind: "full", good: true, offsite: s.offsite }); }
    else { s.drillOk = true; }
  }
  // ── incidents ──
  if (s.dropAt && prev < s.dropAt && s.dropAt <= now) {
    const what = `DROP TABLE orders at ${clock(s.dropAt)} (detected 30 min later)`;
    if (s.delayed) record(s, { what, lost: 0, rto: 0.4, how: "the delayed replica (1 h behind): replay stopped just before the DROP, then promoted", at: now });
    else { const b = best(s, s.dropAt - 0.001); record(s, b ? { what, lost: s.dropAt - b.at, rto: restoreTime(s, b.p, b.replay, false), how: b.how, at: now } : { what, lost: null, rto: null, how: "Replicas applied the DROP within milliseconds; there is nothing to restore from.", at: now }); }
  }
  if (s.ransomAt && prev < s.ransomAt && s.ransomAt <= now) {
    const what = `Attacker with admin credentials deleted the database, replicas and backups (${clock(s.ransomAt)})`;
    const b = s.offsite ? best(s, s.ransomAt, { offsiteOnly: true }) : null;
    record(s, b ? { what, lost: s.ransomAt - b.at, rto: restoreTime(s, b.p, 0, true), how: `the off-site, object-locked copy in a separate account: ${b.how}`, at: now } : { what, lost: null, rto: null, how: "Every backup lived in the same account and was deleted with it.", at: now });
    s.points = s.points.filter((p) => p.offsite);
  }
  if (s.corruptFrom && s.discoverAt && prev < s.discoverAt && s.discoverAt <= now) {
    const what = `Corruption from a bad deploy on ${clock(s.corruptFrom)}, discovered ${clock(s.discoverAt)}`;
    const b = best(s, s.corruptFrom - 0.001);
    record(s, b ? { what, lost: s.discoverAt - b.at, rto: restoreTime(s, b.p, b.replay, false), how: `${b.how}; the ${dur(s.discoverAt - b.at)} of changes since then must be re-applied from the event log`, at: now } : { what, lost: null, rto: null, how: `Every backup still kept was taken after ${clock(s.corruptFrom)} and contains the bad data; clean ones expired under the ${s.retention}-day retention.`, at: now });
  }
  if (s.brokenFrom && prev < s.brokenFrom && s.brokenFrom <= now) emit(s, "(Unseen) A config change makes the backup job write empty files. It still exits with success.", "warn");
  if (s.corruptFrom && prev < s.corruptFrom && s.corruptFrom <= now) emit(s, "(Unseen) A deploy starts writing wrong prices into orders. Nobody notices.", "warn");
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });
void at; void fix;

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A dropped table, recovered",
    watch: "A 2 TB database with nightly full backups, hourly incrementals, continuous WAL archiving, a copy in a separate account, and a daily automated restore drill. On day 2 at 14:00 an engineer runs DROP TABLE orders against production by mistake. On-call restores to one second before the DROP: no data lost, about two hours to restore (snapshot restore plus WAL replay).",
    lesson: "Point-in-time recovery turns \"we lost a day\" into \"we lost nothing\"; drills make the restore fast and boring.",
    setup: (s) => { s.dropAt = 2 * 24 + 14; },
  },
  {
    id: "replica", tag: "gotcha", title: "\"Our replicas are our backup\"",
    watch: "No backups: the team relies on three replicas across zones. On day 1 at 16:00 someone drops the orders table. Replication does its job perfectly and drops it everywhere within milliseconds. There is nothing to restore. Turn on full backups and PITR and press Reset, or turn on the delayed replica: a copy kept 1 hour behind can be stopped before it applies the DROP.",
    lesson: "Replicas protect against hardware failure, not against mistakes. Backups and delayed replicas protect against mistakes.",
    setup: (s) => { s.fulls = false; s.incr = false; s.pitr = false; s.offsite = false; s.drills = false; s.points = []; s.walFrom = Infinity; s.dropAt = 24 + 16; },
  },
  {
    id: "nightly", tag: "basics", title: "Nightly backups only",
    watch: "One full backup every night at 02:00, nothing else. On day 2 at 22:00 the orders table is dropped. The newest backup is from 02:00 that morning: 20 hours of orders are gone and must be rebuilt from payment-provider records and emails. Turn on PITR (WAL archiving) and press Reset: the restore goes to one second before the DROP.",
    lesson: "Your RPO is the gap between restore points. Continuous log archiving makes it seconds.",
    setup: (s) => { s.incr = false; s.pitr = false; s.walFrom = Infinity; s.dropAt = 2 * 24 + 22; },
  },
  {
    id: "untested", tag: "failure", title: "Backups nobody tested",
    watch: "Nightly + hourly backups, no PITR, no restore drills. On day 1 at 05:00 a config change makes the backup job write empty files, and it still reports success. On day 4 at 15:00 a table is dropped. Every backup since day 1 is useless; the newest good one is three days old, and figuring this out at 3 a.m. adds hours. Turn on 'Daily restore drill' and press Reset: the first drill catches the broken job within a day.",
    lesson: "A backup you haven't restored is a hope, not a backup. Automate restore tests and alert on them.",
    setup: (s) => { s.pitr = false; s.walFrom = Infinity; s.drills = false; s.brokenFrom = 24 + 5; s.dropAt = 4 * 24 + 15; },
  },
  {
    id: "retention", tag: "gotcha", title: "Retention shorter than detection",
    watch: "Backups are kept for 7 days. On day 2 a bad deploy starts silently writing wrong prices. Nobody notices until a customer complains on day 10, 8 days later. Every backup still kept contains the bad data, and the clean ones have expired. Set retention to 35 days and press Reset: restore to just before the deploy, then re-apply 8 days of good changes from the event log.",
    lesson: "Keep backups longer than it can take to notice a problem (weeks, plus monthly copies), not just long enough for outages.",
    setup: (s) => { s.retention = 7; s.corruptFrom = 2 * 24 + 10; s.discoverAt = 10 * 24 + 9; },
  },
  {
    id: "ransom", tag: "failure", title: "Everything in one account",
    watch: "Backups are thorough but all live in the production cloud account. On day 3 an attacker with stolen admin credentials deletes the database, the replicas and every backup. Turn on 'Off-site, object-locked copy' and press Reset: a copy in a separate account, which even admins can't delete before its retention ends, survives, and you restore from it (a little older, and slower to pull across accounts).",
    lesson: "Keep at least one immutable copy in a separate account or provider (the 3-2-1 rule).",
    setup: (s) => { s.offsite = false; s.points = s.points.map((p) => ({ ...p, offsite: false })); s.ransomAt = 3 * 24 + 4.6; },
  },
  {
    id: "rto", tag: "scale", title: "The restore takes too long",
    watch: "Backups are logical dumps (SQL), restored by re-inserting every row and rebuilding indexes: about 15 hours for 2 TB, plus a runbook nobody has practised. On day 2 a table is dropped: no data lost, but the site is down most of the day. Switch the restore method to 'storage snapshot', turn on restore drills, and press Reset; or add a delayed replica for this kind of mistake: minutes instead of hours.",
    lesson: "RTO is a design choice: snapshot restores, practised runbooks and delayed replicas, sized to your downtime budget.",
    setup: (s) => { s.method = "dump"; s.drills = false; s.dropAt = 2 * 24 + 11; },
  },
];

export function BackupsPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Production database: ${SIZE_TB} TB. Each step = ${H} hours.`, "ok");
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
    Object.assign(n, { fulls: o.fulls, incr: o.incr, pitr: o.pitr, offsite: o.offsite, drills: o.drills, retention: o.retention, delayed: o.delayed, method: o.method });
    if (n.fulls && !n.points.length) n.points = [{ h: -22, kind: "full", good: true, offsite: n.offsite }];
    n.points = n.points.map((p) => ({ ...p, offsite: n.offsite }));
    n.walFrom = n.pitr ? -22 : Infinity;
    hello(n); ref.current = n; force();
  };

  const now = hours(s);
  const b = best(s, now);
  const rpo = s.pitr && b ? 0.01 : b ? now - b.at : null;
  const rto = b ? restoreTime(s, b.p, b.replay, false) : null;
  const tbStored = s.points.filter((p) => p.kind === "full").length * SIZE_TB * 0.6 + s.points.filter((p) => p.kind === "incr").length * 0.005 + (s.pitr ? Math.min(now + 22, s.retention * 24) * 0.008 : 0);
  const cost = Math.round(tbStored * (s.offsite ? 33 : 23));
  const last = s.outcomes[0];
  const metrics: Metric[] = [
    { label: "clock", value: clock(now), tone: "accent" },
    { label: "data at risk now (RPO)", value: rpo === null ? "everything" : dur(rpo), tone: rpo === null || rpo > 2 ? "bad" : "ok" },
    { label: "restore time (RTO)", value: rto === null ? "n/a" : dur(rto), tone: rto === null || rto > 6 ? "bad" : "ok" },
    { label: "last verified restore", value: s.drills && s.lastDrill >= 0 ? `${dur(now - s.lastDrill)} ago` : "never", tone: s.drills ? "ok" : "bad" },
    { label: "backup storage", value: `${tbStored.toFixed(1)} TB · $${cost}/mo`, tone: "accent" },
    { label: "last incident: data lost", value: last ? (last.lost === null ? "ALL" : last.lost < 0.02 ? "none" : dur(last.lost)) : "-", tone: last ? (last.lost === null || last.lost > 1 ? "bad" : "ok") : "ok" },
    { label: "last incident: downtime", value: last ? (last.rto === null ? "∞" : dur(last.rto)) : "-", tone: last ? (last.rto === null || last.rto > 6 ? "bad" : "ok") : "ok" },
  ];

  const controls = (
    <>
      <G title="Backups">
        <Toggle on={s.fulls} label="Nightly full backup (02:00)" onChange={(v) => act((x) => { x.fulls = v; })} />
        <Toggle on={s.incr} label="Hourly incrementals" onChange={(v) => act((x) => { x.incr = v; })} />
        <Toggle on={s.pitr} label="WAL archiving (point-in-time recovery)" onChange={(v) => act((x) => { x.pitr = v; })} />
        <Toggle on={s.offsite} label="Off-site, object-locked copy" onChange={(v) => act((x) => { x.offsite = v; })} />
        <Seg value={String(s.retention) as "7" | "35"} options={[["35", "keep 35 days"], ["7", "keep 7 days"]]} onChange={(v) => act((x) => { x.retention = v === "7" ? 7 : 35; })} />
      </G>
      <G title="Restores">
        <Toggle on={s.drills} label="Daily automated restore drill" onChange={(v) => act((x) => { x.drills = v; })} />
        <Toggle on={s.delayed} label="Delayed replica (1 h behind)" onChange={(v) => act((x) => { x.delayed = v; })} />
        <Seg value={s.method} options={[["snapshot", "storage snapshot"], ["dump", "logical dump"]]} onChange={(v) => act((x) => { x.method = v; })} />
      </G>
      <G title="Incidents">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.dropAt = hours(x) + 1; })}>DROP TABLE orders</button>
          <button className="btn" onClick={() => act((x) => { x.corruptFrom = hours(x) + 1; x.discoverAt = hours(x) + 1 + 8 * 24; })}>Silent corruption (found in 8 days)</button>
          <button className="btn" onClick={() => act((x) => { x.ransomAt = hours(x) + 1; })}>Attacker deletes the account</button>
          <button className="btn" onClick={() => act((x) => { x.brokenFrom = hours(x) + 1; x.brokenFixed = false; })}>Break the backup job</button>
        </div>
      </G>
    </>
  );

  // timeline: last 10 days
  const W = 400, HH = 70, span = 240, x0 = now - span;
  const X = (h: number) => ((h - x0) / span) * W;
  return (
    <Shell name="backups" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-label">Last 10 days: full backups ▮, incrementals ┃, WAL archive ━, retention window (shaded), incidents (red)</div>
      <svg viewBox={`0 0 ${W} ${HH}`} style={{ width: "100%", height: 100 }} preserveAspectRatio="none">
        <rect x={Math.max(0, X(now - s.retention * 24))} y={0} width={W - Math.max(0, X(now - s.retention * 24))} height={HH} fill="var(--accent, #6366f1)" opacity={0.07} />
        {s.pitr && <rect x={Math.max(0, X(s.walFrom))} y={56} width={Math.max(0, W - Math.max(0, X(s.walFrom)))} height={4} fill="var(--ok, #16a34a)" opacity={0.8} />}
        {s.corruptFrom > 0 && s.corruptFrom <= now && <rect x={Math.max(0, X(s.corruptFrom))} y={0} width={Math.max(0, X(Math.min(now, s.discoverAt || now)) - Math.max(0, X(s.corruptFrom)))} height={HH} fill="var(--bad, #dc2626)" opacity={0.12} />}
        {s.points.filter((p) => p.h >= x0).map((p, i) => (
          <rect key={i} x={X(p.h) - (p.kind === "full" ? 2 : 0.4)} y={p.kind === "full" ? 14 : 34} width={p.kind === "full" ? 4 : 0.8} height={p.kind === "full" ? 36 : 16}
            fill={!p.good ? "var(--bad, #dc2626)" : p.offsite ? "var(--accent, #6366f1)" : "var(--muted, #888)"} opacity={p.kind === "full" ? 0.9 : 0.6} />
        ))}
        {[s.dropAt, s.ransomAt, s.discoverAt].filter((h) => h && h <= now && h >= x0).map((h, i) => <rect key={i} x={X(h) - 1} y={0} width={2} height={HH} fill="var(--bad, #dc2626)" />)}
        {Array.from({ length: 11 }, (_, i) => Math.ceil(x0 / 24) * 24 + i * 24).filter((h) => h <= now).map((h) => <text key={h} x={X(h) + 2} y={10} fontSize={7} fill="var(--muted, #888)">d{h / 24}</text>)}
      </svg>
      <div className="sim-grid cols-3">
        {(s.outcomes.length ? s.outcomes.slice(0, 3) : [null]).map((o, i) => o ? (
          <div key={i} className={`sim-card ${o.lost === null ? "is-down" : o.lost > 1 || (o.rto ?? 0) > 6 ? "is-warn" : "is-ok"}`}>
            <span className="sim-card-head"><b>{o.lost === null ? "Unrecoverable" : o.lost < 0.02 ? "No data lost" : `Lost ${dur(o.lost)}`}</b><span className="sim-tag">{o.rto === null ? "down" : dur(o.rto)}</span></span>
            <span className="small muted">{o.what}</span>
          </div>
        ) : (
          <div key={i} className="sim-card"><span className="small muted">No incidents yet. Load a scenario or trigger one from Incidents.</span></div>
        ))}
      </div>
    </Shell>
  );
}

export const __backups = { init, step, SCN };
