"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Enterprise connector. 1 tick = 1 minute. A customer's document system has 10,000 documents; every minute 40 change
   and 5 are deleted. Our connector copies changes into a search index, either by polling "updated_at" or by webhooks.
   The source allows 100 API calls a minute, SHARED with the customer's own CRM, which needs 40. Each changed document
   costs one call (its body + permissions). A reconcile pass (every 15 ticks here, nightly in real life) compares the
   full id list and repairs misses, deletes and permissions. Counts are tracked, not single documents. */

const DOCS = 10_000, CHANGES = 40, DELETES = 5, LIMIT = 100, CRM = 40;
const TOKEN_LIFE = 10, RECON_EVERY = 15, ALERT_AFTER = 5;
const LATE = 0.05;        // share of changes that become visible after the checkpoint has moved past them
const LOST = 0.04;        // share of webhook messages that never arrive

interface St {
  tick: number; log: LogLine[];
  mode: "poll" | "webhook"; refresh: boolean; overlap: boolean; reconcile: boolean; perms: "copied" | "live" | "none"; polite: boolean; alert: boolean;
  backlog: number; missed: number; ghosts: number; restricted: number; leaked: number;
  tokenAge: number; authOk: boolean; lastGood: number; alerted: boolean; endpointDown: boolean;
  now: { ours: number; crm: number; crmFail: number; done: number };
  stats: { crmFail: number; fixed: number };
  hist: { lag: number; stale: number }[];
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };

function init(): St {
  return {
    tick: 0, log: [],
    mode: "poll", refresh: true, overlap: true, reconcile: true, perms: "live", polite: true, alert: true,
    backlog: 0, missed: 0, ghosts: 0, restricted: 0, leaked: 0,
    tokenAge: 0, authOk: true, lastGood: 0, alerted: false, endpointDown: false,
    now: { ours: 0, crm: CRM, crmFail: 0, done: 0 }, stats: { crmFail: 0, fixed: 0 },
    hist: [], script: [],
  };
}

/** Whoever holds access to a restricted document: who would wrongly see it right now? */
function leaks(s: St) { return s.perms === "none" ? s.restricted : s.perms === "live" ? 0 : s.leaked; }

function newToken(s: St) { s.tokenAge = 0; s.authOk = true; s.alerted = false; }

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick;

  // ── login ──
  s.tokenAge++;
  if (s.tokenAge >= TOKEN_LIFE) {
    if (s.refresh) { if (!s.authOk) emit(s, "New access token. The connector is working again.", "ok"); newToken(s); }
    else if (s.authOk) { s.authOk = false; emit(s, "Access token expired. Every call now returns 401 Unauthorized.", "bad"); }
  }

  // ── what changed at the source ──
  const late = s.mode === "poll" ? CHANGES * LATE : CHANGES * LOST;
  if (s.mode === "poll") {
    if (s.overlap) s.backlog += CHANGES;
    else { s.backlog += CHANGES - late; s.missed += late; }
    s.ghosts += DELETES;                                      // "what changed?" never lists deleted documents
  } else if (s.endpointDown) { s.missed += CHANGES; s.ghosts += DELETES; }   // nobody was listening
  else { s.backlog += CHANGES - late; s.missed += late; s.ghosts += DELETES * LOST; }

  // ── API budget, shared with the customer's CRM ──
  const want = s.authOk ? s.backlog + (s.mode === "poll" ? 1 : 0) : 0;
  const mine = Math.min(want, s.polite ? 50 : LIMIT);
  const over = Math.max(0, mine + CRM - LIMIT);
  s.now.crmFail = over;                                       // our burst uses up the shared limit first
  s.now.ours = mine; s.now.crm = CRM - over; s.stats.crmFail += over;
  s.now.done = s.authOk ? Math.min(s.backlog, Math.max(0, mine - (s.mode === "poll" ? 1 : 0))) : 0;
  s.backlog -= s.now.done;
  if (over > 0 && t % 2 === 0) emit(s, `We use ${Math.round(mine)} of the ${LIMIT} calls. The customer's own CRM gets ${Math.round(over)} errors this minute (429 Too Many Requests).`, "bad");
  if (s.authOk) s.lastGood = t;

  // ── nightly reconcile (every 15 minutes here) ──
  if (s.reconcile && s.authOk && t % RECON_EVERY === 0) {
    const n = s.missed + s.ghosts + s.leaked;
    if (n >= 1) { emit(s, `Reconcile: compared ${DOCS.toLocaleString()} ids. Removed ${Math.round(s.ghosts)} deleted documents, fetched ${Math.round(s.missed)} missed changes${s.perms === "copied" && s.leaked ? `, corrected ${s.leaked} permissions` : ""}.`, "ok"); s.stats.fixed += n; }
    s.missed = 0; s.ghosts = 0; s.leaked = 0;
  }

  // ── noticing ──
  const age = t - s.lastGood;
  if (s.alert && age >= ALERT_AFTER && !s.alerted) { s.alerted = true; emit(s, `ALERT: no successful sync for ${age} minutes. On-call engineer paged.`, "warn"); }
  if (!s.alert && age === 20) emit(s, "A user complains: 'The assistant is quoting last week's price.' This is how you find out.", "bad");

  s.hist.push({ lag: age, stale: s.backlog + s.missed }); if (s.hist.length > 60) s.hist.shift();
}

/* ── scenarios ── */
const at = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run });
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "A healthy connector",
    watch: "Each minute, 40 documents change and 5 are deleted. The connector polls with a small overlap, refreshes its login before it expires, uses at most half of the API limit and compares all ids every 15 minutes. Deleted documents pile up a little between two reconcile runs, then go back to zero. Everything else stays at zero.",
    lesson: "Checkpoint + overlap + reconcile + freshness alert. Boring, and correct.",
    setup: () => {},
  },
  {
    id: "token", tag: "failure", title: "The login expires quietly",
    watch: "Token refresh and the freshness alert are both off. At t10 the access token expires. The connector gets 401 errors, but the assistant keeps answering from old data, so nothing looks broken. Changes pile up until a user complains at about t29. At t34 someone fixes the login and adds the alert. Press Reset and turn the alert on yourself: you'd know after 5 minutes.",
    lesson: "A stopped sync looks healthy from outside. Refresh tokens early, and alert on 'how old is the data'.",
    setup: (s) => { s.refresh = false; s.alert = false; fix(s, 34, (x) => { x.refresh = true; x.alert = true; newToken(x); emit(x, "Login renewed, automatic refresh and freshness alert added. The backlog now drains slowly.", "ok"); }); },
  },
  {
    id: "missed", tag: "gotcha", title: "Changes that vanish",
    watch: "The connector asks for 'everything changed since my last run', with no overlap and no reconcile. About 2 of the 40 changes a minute are saved just before the checkpoint but become visible just after it. No later run will ever ask for them. 'Missed for ever' climbs and there's no error in the log. At t24 the overlap window is added: the climb stops, but the old misses stay. At t30 reconcile repairs them.",
    lesson: "An overlap stops new misses. Only a full comparison repairs old ones.",
    setup: (s) => { s.overlap = false; s.reconcile = false; fix(s, 24, (x) => { x.overlap = true; emit(x, "Overlap window: every run also re-reads the last 5 minutes.", "ok"); }); fix(s, 29, (x) => { x.reconcile = true; emit(x, "Reconcile job switched on.", "ok"); }); },
  },
  {
    id: "ghost", tag: "gotcha", title: "Ghost documents",
    watch: "Reconcile is off. 5 documents a minute are deleted at the source, but a list of changes never mentions deleted items. They stay in the index as ghosts, and the assistant can quote a policy that was withdrawn. At t30 the reconcile job starts and removes them all in one go.",
    lesson: "Asking 'what's new?' never tells you what's gone. Compare the full id list regularly.",
    setup: (s) => { s.reconcile = false; fix(s, 29, (x) => { x.reconcile = true; emit(x, "Reconcile job switched on.", "ok"); }); },
  },
  {
    id: "perm", tag: "failure", title: "The HR folder becomes private",
    watch: "Permissions are copied during the sync. At t4 the customer makes 500 documents 'HR only'. That doesn't change their modified time, so the sync doesn't pick it up. For 11 minutes, anyone can get salary details from the assistant, until reconcile corrects it at t15. Switch Permissions to 'check at the source' and press Reset: zero wrong views. Then try 'ignored' to see the worst case.",
    lesson: "Permission changes often don't look like document changes. For sensitive data, check with the source when the question is asked.",
    setup: (s) => { s.perms = "copied"; at(s, 4, (x) => { x.restricted = 500; x.leaked = 500; emit(x, "Customer: 500 documents moved to 'HR only'.", "warn"); }); },
  },
  {
    id: "limit", tag: "scale", title: "You slow down their CRM",
    watch: "At t5 the customer imports 3,000 documents. The connector tries to catch up as fast as it can and uses the whole shared limit of 100 calls a minute. The customer's own CRM needs 40 of them, and its users see errors. At t16 the connector limits itself to 50 calls. The CRM recovers at once, and catching up now takes a very long time, so for big loads you ask for a higher limit or a night-time slot.",
    lesson: "The API limit belongs to the customer's business. Take a share, never all of it.",
    setup: (s) => { s.polite = false; at(s, 5, (x) => { x.backlog += 3000; emit(x, "Bulk import: 3,000 documents changed at once.", "warn"); }); fix(s, 16, (x) => { x.polite = true; emit(x, "Connector now uses at most 50 calls a minute.", "ok"); }); },
  },
  {
    id: "hook", tag: "failure", title: "Webhooks with nobody listening",
    watch: "Webhooks deliver changes in seconds, and deletes too. But reconcile is off, and from t8 to t14 our endpoint is down for an update. Messages sent in that time are gone. About 240 changes and 30 deletes are lost, on top of the few that always get lost. At t29 reconcile is switched on and repairs everything at t30.",
    lesson: "Webhooks for speed, reconcile for truth.",
    setup: (s) => { s.mode = "webhook"; s.reconcile = false; at(s, 8, (x) => { x.endpointDown = true; emit(x, "Our webhook endpoint is down for an update.", "warn"); }); at(s, 14, (x) => { x.endpointDown = false; emit(x, "Endpoint is back. The missed messages aren't sent again.", "info"); }); fix(s, 29, (x) => { x.reconcile = true; emit(x, "Reconcile job switched on.", "ok"); }); },
  },
];

export function ConnectorPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `First load finished: ${DOCS.toLocaleString()} documents in the index.`, "ok");
  if (!ref.current) { const n = init(); hello(n); ref.current = n; }
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: St) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); hello(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const reset = () => {
    const o = ref.current; const n = init();
    const sc = SCN.find((x) => x.id === active); if (sc) sc.setup(n);
    n.script = n.script.filter((x) => !x.fix);
    Object.assign(n, { mode: o.mode, refresh: o.refresh, overlap: o.overlap, reconcile: o.reconcile, perms: o.perms, polite: o.polite, alert: o.alert });
    hello(n); ref.current = n; force();
  };

  const age = s.tick - s.lastGood, leak = leaks(s);
  const metrics: Metric[] = [
    { label: "data age", value: `${age} min`, tone: age >= ALERT_AFTER ? "bad" : "ok" },
    { label: "waiting to sync", value: Math.round(s.backlog).toLocaleString(), tone: s.backlog > 100 ? "bad" : "ok" },
    { label: "missed for ever", value: Math.round(s.missed).toLocaleString(), tone: s.missed >= 10 ? "bad" : "ok" },
    { label: "ghost documents", value: Math.round(s.ghosts).toLocaleString(), tone: s.ghosts > 75 ? "bad" : "ok" },
    { label: "visible to the wrong people", value: leak.toLocaleString(), tone: leak ? "bad" : "ok" },
    { label: "our API calls / min", value: `${Math.round(s.now.ours)} of ${LIMIT}`, tone: s.now.ours > LIMIT - CRM ? "bad" : "ok" },
    { label: "CRM errors (total)", value: Math.round(s.stats.crmFail).toLocaleString(), tone: s.stats.crmFail ? "bad" : "ok" },
    { label: "repaired by reconcile", value: Math.round(s.stats.fixed).toLocaleString() },
  ];

  const controls = (
    <>
      <G title="How changes arrive">
        <Seg value={s.mode} options={[["poll", "ask every minute"], ["webhook", "webhooks"]]} onChange={(v) => act((x) => { x.mode = v; })} />
        <Toggle on={s.overlap} label="Overlap window (polling)" onChange={(v) => act((x) => { x.overlap = v; })} />
        <Toggle on={s.reconcile} label="Reconcile (every 15 min)" onChange={(v) => act((x) => { x.reconcile = v; })} />
      </G>
      <G title="Permissions">
        <Seg value={s.perms} options={[["live", "check at the source"], ["copied", "copied with sync"], ["none", "ignored"]]} onChange={(v) => act((x) => { x.perms = v; })} />
      </G>
      <G title="Running it">
        <Toggle on={s.refresh} label="Refresh the token automatically" onChange={(v) => act((x) => { x.refresh = v; })} />
        <Toggle on={s.alert} label="Freshness alert (5 min)" onChange={(v) => act((x) => { x.alert = v; })} />
        <Toggle on={s.polite} label="Use at most 50 API calls / min" onChange={(v) => act((x) => { x.polite = v; })} />
      </G>
      <G title="Events">
        <div className="chips">
          <button className="btn" onClick={() => act((x) => { x.backlog += 1000; emit(x, "Bulk import: 1,000 documents changed.", "warn"); })}>Bulk import</button>
          <button className="btn" onClick={() => act((x) => { x.restricted += 500; x.leaked += 500; emit(x, "500 documents become 'HR only'.", "warn"); })}>Restrict a folder</button>
          <button className="btn" onClick={() => act((x) => { x.authOk = false; x.tokenAge = x.refresh ? TOKEN_LIFE - 3 : TOKEN_LIFE; emit(x, "The customer resets the service account. The token is no longer valid.", "warn"); })}>Break the login</button>
        </div>
      </G>
    </>
  );

  const W = 400, H = 90;
  const maxY = Math.max(100, ...s.hist.map((h) => h.stale));
  const wrong = Math.round(s.backlog + s.missed + s.ghosts);
  return (
    <Shell name="connector" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>customer&apos;s documents</em><b>{CHANGES} change, {DELETES} deleted / min</b></span>
        <span className={s.authOk ? "" : "is-bad"}><em>login</em><b>{s.authOk ? `valid (${Math.max(0, TOKEN_LIFE - s.tokenAge)} min left)` : "expired: 401"}</b></span>
        <span className={s.endpointDown ? "is-bad" : ""}><em>connector</em><b>{s.endpointDown ? "endpoint down" : `${Math.round(s.now.done)} copied / min`}</b></span>
        <span className={wrong > 150 ? "is-bad" : ""}><em>our index</em><b>{wrong.toLocaleString()} wrong or old</b></span>
        <span className={leak ? "is-bad" : ""}><em>assistant</em><b>{leak ? `can leak ${leak} private docs` : "shows only what's allowed"}</b></span>
      </div>
      <div className="sim-label">Share of the {LIMIT} API calls a minute</div>
      <div style={{ display: "flex", height: 22, borderRadius: 6, overflow: "hidden", border: "1px solid var(--border, #8884)", marginBottom: 12, fontSize: 12, lineHeight: "22px" }}>
        <div style={{ width: `${s.now.ours}%`, background: "var(--accent, #4f46e5)", color: "#fff", paddingLeft: s.now.ours > 12 ? 6 : 0, overflow: "hidden", whiteSpace: "nowrap" }}>{s.now.ours > 12 ? "us" : ""}</div>
        <div style={{ width: `${s.now.crm}%`, background: "var(--ok, #16a34a)", color: "#fff", paddingLeft: s.now.crm > 12 ? 6 : 0, overflow: "hidden", whiteSpace: "nowrap" }}>{s.now.crm > 12 ? "customer's CRM" : ""}</div>
      </div>
      <div className="sim-label">Changes our copy doesn&apos;t have yet (waiting + missed), last 60 min</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 110, background: "var(--panel, transparent)", borderRadius: 8 }} preserveAspectRatio="none" role="img" aria-label="Changes missing from our copy over time">
        <polyline points={s.hist.map((h, i) => `${(i / 59) * W},${H - 2 - (h.stale / maxY) * (H - 6)}`).join(" ")} fill="none" stroke="var(--bad, #dc2626)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </Shell>
  );
}

export const __connector = { init, step, SCN, leaks };
