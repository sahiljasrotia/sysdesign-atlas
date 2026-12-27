"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/* Delivering into a customer's environment. 1 tick = 1 working day. Tasks with fixed durations and dependencies; a task
   whose requirement isn't met is BLOCKED until the plan changes, which is how these projects really lose time.
   Durations are illustrative. Five days after go-live, something breaks, and support tools decide how long it lasts. */

type Host = "saas" | "cloud" | "onprem";
type Model = "public" | "cloudsvc" | "own";
type Net = "open" | "proxy" | "none";
type TaskId = "build" | "review" | "net" | "install" | "model" | "test";
interface Task { id: TaskId; label: string; left: number; total: number; start: number | null; end: number | null; block: string | null; waited: number }

interface St {
  tick: number; log: LogLine[];
  host: Host; model: Model; early: boolean; ca: boolean; bundle: boolean; diag: boolean; inbound: boolean;
  cust: { name: string; leave: boolean; net: Net };
  tasks: Task[]; live: number | null; incident: { from: number; left: number } | null; incidentDays: number; incidentDone: boolean;
  script: { at: number; run: (s: St) => void; fix?: boolean }[];
}

const emit = (s: St, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 250) s.log.shift(); };
const mk = (id: TaskId, label: string): Task => ({ id, label, left: 0, total: 0, start: null, end: null, block: null, waited: 0 });

function init(): St {
  return {
    tick: 0, log: [], host: "cloud", model: "cloudsvc", early: true, ca: true, bundle: false, diag: true, inbound: false,
    cust: { name: "Insurer: data stays in their cloud", leave: false, net: "open" },
    tasks: [mk("build", "Build version one"), mk("review", "Security review"), mk("net", "Network access"), mk("install", "Install"), mk("model", "Connect the model"), mk("test", "User test")],
    live: null, incident: null, incidentDays: 0, incidentDone: false, script: [],
  };
}

/** Days a task takes with today's plan (fixed when it starts). */
function days(s: St, id: TaskId): number {
  switch (id) {
    case "build": return 20;
    case "review": return s.cust.leave ? 8 : s.host === "saas" || s.model === "public" ? 30 : 20;
    case "net": return s.cust.net === "none" ? 1 : s.inbound ? 25 : 5;     // opening a door inwards needs many approvals
    case "install": return s.host === "saas" ? 1 : s.host === "cloud" ? 3 : 6;
    case "model": return s.model === "own" ? 8 : 2;
    case "test": return 5;
  }
}

const task = (s: St, id: TaskId) => s.tasks.find((x) => x.id === id)!;
const done = (s: St, id: TaskId) => task(s, id).end !== null;

function ready(s: St, id: TaskId): boolean {
  switch (id) {
    case "build": return true;
    case "review": case "net": return s.early || done(s, "build");
    case "install": return done(s, "build") && done(s, "review") && done(s, "net");
    case "model": return done(s, "install");
    case "test": return done(s, "model");
  }
}

/** Why a task can't finish with the current plan, or null. */
function blocked(s: St, id: TaskId): string | null {
  const c = s.cust;
  if (id === "review" && !c.leave && s.host === "saas") return "Refused: customer data may not leave their environment, and SaaS runs in ours.";
  if (id === "review" && !c.leave && s.model === "public") return "Refused: a public model API sends customer text outside.";
  if (id === "install" && c.net === "none" && s.host !== "onprem") return "There's no internet and no cloud here. It has to run on their own servers.";
  if (id === "install" && c.net === "none" && !s.bundle) return "The installer tries to download packages. There's no internet.";
  if (id === "model" && c.net === "none" && s.model !== "own") return "The model service can't be reached: no internet. The model must run on their servers.";
  if (id === "model" && c.net === "proxy" && !s.ca && s.model !== "own") return "Certificate error: the company proxy re-signs the traffic and our app doesn't trust it.";
  return null;
}

function step(s: St) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const t = s.tick;
  const can = s.tasks.filter((k) => k.end === null && ready(s, k.id));      // decided before anything finishes today
  for (const k of can) {
    if (k.start === null) { k.start = t; k.total = k.left = days(s, k.id); emit(s, `${k.label} starts (${k.total} day${k.total > 1 ? "s" : ""}).`); }
    // a wrong plan shows up at the end of a review, but on the first day of technical work
    const why = blocked(s, k.id);
    if (why && (k.id !== "review" || k.left <= 1)) {
      if (k.block !== why) emit(s, `${k.label} is BLOCKED. ${why}`, "bad");
      k.block = why; k.waited++; continue;
    }
    if (k.block) {
      emit(s, `${k.label}: plan changed, work continues.`, "ok"); k.block = null;
      if (k.id === "review") { k.left = 10; k.total += 10; emit(s, "The security team has to look at the new plan: 10 more days.", "warn"); }
    }
    k.left--;
    if (k.left <= 0) { k.end = t; emit(s, `${k.label} finished.`, "ok"); if (k.id === "test") { s.live = t; emit(s, `LIVE on day ${t}.`, "ok"); } }
  }
  // ── the first incident ──
  if (s.live !== null && !s.incidentDone) {
    if (!s.incident && t >= s.live + 5) {
      const n = s.host === "saas" ? 1 : s.diag ? 2 : 9;
      s.incident = { from: t, left: n };
      emit(s, s.host === "saas" ? "Something breaks. You can log in and look." : s.diag ? "Something breaks. You can't log in, but the customer sends a redacted support bundle." : "Something breaks. You can't log in, and there's no support bundle. The error only says 'Request failed'.", s.diag || s.host === "saas" ? "warn" : "bad");
    }
    if (s.incident) {
      s.incidentDays++; s.incident.left--;
      if (s.incident.left <= 0) { emit(s, `Fixed after ${s.incidentDays} day${s.incidentDays > 1 ? "s" : ""}.`, s.incidentDays > 3 ? "warn" : "ok"); s.incident = null; s.incidentDone = true; }
    }
  }
}

/* ── scenarios ── */
const fix = (s: St, tick: number, run: (s: St) => void) => s.script.push({ at: tick, run, fix: true });
const INS = { name: "Insurer: data stays in their cloud", leave: false, net: "open" as Net };

const SCN: (Scenario & { setup: (s: St) => void })[] = [
  {
    id: "happy", tag: "basics", title: "Insurer, planned well",
    watch: "Data must stay in the customer's cloud account. The app runs there, the model is a service in the same account, and the security review starts on day one, next to the build. Both take 20 days, so nobody waits for anybody. Live on day 30. When something breaks five days later, a support bundle gets it fixed in two days.",
    lesson: "Fit the strictest rule from the start, and run the paperwork in parallel with the code.",
    setup: () => {},
  },
  {
    id: "late", tag: "gotcha", title: "The review starts when the code is ready",
    watch: "Same customer, same design. But the team contacts security only on day 20, when the build is finished. The finished software sits still for 20 working days. Turn on 'Start on day one' and press Reset to get those days back.",
    lesson: "The security review is part of the project, not a step after it.",
    setup: (s) => { s.early = false; },
  },
  {
    id: "leave", tag: "failure", title: "The data isn't allowed to leave",
    watch: "Nobody asked whether data may leave, and the plan uses SaaS with a public model API. The review ends with a no on day 30. At t34 the team moves to the customer's cloud with a model service in the same account, and security needs 10 more days for the new plan. It goes live on day 53 instead of day 30. One question in week one would have saved those 23 working days.",
    lesson: "'May the data leave?' is the first question, because its answer changes everything after it.",
    setup: (s) => { s.host = "saas"; s.model = "public"; fix(s, 34, (x) => { x.host = "cloud"; x.model = "cloudsvc"; emit(x, "New plan: the customer's cloud, with a model service in the same account.", "info"); }); },
  },
  {
    id: "proxy", tag: "gotcha", title: "It only fails at the customer",
    watch: "It worked in your office. In the customer's network, all traffic goes through a proxy that opens and re-signs it, and every model call fails with a certificate error. The team looks for the cause for six days. At t30 the company's root certificate is added to the app, and it works. Turning certificate checks off would also 'work', and would fail the next audit.",
    lesson: "Support a custom CA certificate as a setting. Never switch off TLS checks.",
    setup: (s) => { s.cust = { name: "Bank: all traffic through a proxy", leave: false, net: "proxy" }; s.ca = false; fix(s, 30, (x) => { x.ca = true; emit(x, "The company's root certificate is added to the app's trust list.", "info"); }); },
  },
  {
    id: "airgap", tag: "failure", title: "No internet at all",
    watch: "A defence customer. The design is right on paper: own servers, own model. But the installer still downloads packages, and nobody tested it without a network. On day 21 the install stops. At t29 a complete signed bundle arrives and the work continues. Then switch the model to 'cloud service' and press Reset to see the next wall.",
    lesson: "Air-gapped means everything is in the bundle. Test with the cable unplugged.",
    setup: (s) => { s.cust = { name: "Defence: no internet", leave: false, net: "none" }; s.host = "onprem"; s.model = "own"; s.bundle = false; fix(s, 29, (x) => { x.bundle = true; emit(x, "A complete offline bundle is ready, signed and checked.", "info"); }); },
  },
  {
    id: "blind", tag: "failure", title: "The bug you can't see",
    watch: "Everything goes live on day 30. Then something breaks. You aren't allowed to log in, there's no support bundle, and the error message says 'Request failed'. Nine days of emails and screenshots follow. Turn on 'Support bundle' and press Reset: two days.",
    lesson: "Build for the day you can't log in: clear errors and one command that collects what you need.",
    setup: (s) => { s.diag = false; },
  },
  {
    id: "inbound", tag: "gotcha", title: "Asking for an open door",
    watch: "The design needs a connection from your cloud INTO the customer's network. Their firewall team needs 25 days and several approvals. The build and the review are finished on day 20, and everybody waits. Switch to 'outbound only' and press Reset: the same data flows, but their side starts the connection, and approval takes 5 days.",
    lesson: "Ask for outbound only. It's safer for them and faster for you.",
    setup: (s) => { s.inbound = true; },
  },
];

const HOSTS: [Host, string][] = [["saas", "SaaS (yours)"], ["cloud", "their cloud"], ["onprem", "their servers"]];
const MODELS: [Model, string][] = [["public", "public API"], ["cloudsvc", "service in their cloud"], ["own", "own GPUs"]];
const CUSTS: { id: string; label: string; c: St["cust"] }[] = [
  { id: "shop", label: "Shop: data may leave", c: { name: "Shop: data may leave", leave: true, net: "open" } },
  { id: "ins", label: "Insurer: stays in their cloud", c: INS },
  { id: "bank", label: "Bank: company proxy", c: { name: "Bank: all traffic through a proxy", leave: false, net: "proxy" } },
  { id: "def", label: "Defence: no internet", c: { name: "Defence: no internet", leave: false, net: "none" } },
];

export function CustomerEnvPlayground() {
  const ref = useRef<St>(null as unknown as St);
  const hello = (n: St) => emit(n, `Customer: ${n.cust.name}. Plan the delivery and press Run.`, "ok");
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
    Object.assign(n, { cust: o.cust, host: o.host, model: o.model, early: o.early, ca: o.ca, bundle: o.bundle, diag: o.diag, inbound: o.inbound });
    hello(n); ref.current = n; force();
  };

  const lost = s.tasks.reduce((a, k) => a + k.waited, 0);
  const stuck = s.tasks.find((k) => k.block);
  const idle = done(s, "build") && !done(s, "install") && task(s, "install").start === null;
  const metrics: Metric[] = [
    { label: "day", value: s.tick },
    { label: "live since", value: s.live !== null ? `day ${s.live}` : "not yet", tone: s.live !== null ? "ok" : undefined },
    { label: "days blocked", value: lost, tone: lost ? "bad" : "ok" },
    { label: "status", value: s.incident ? "incident" : s.live !== null ? "live" : stuck ? "blocked" : idle ? "code is waiting" : s.tick ? "on track" : "planning", tone: s.incident || stuck || idle ? "bad" : "ok" },
    { label: "first incident", value: s.incidentDays ? `${s.incidentDays} day${s.incidentDays > 1 ? "s" : ""}` : "none yet", tone: s.incidentDays > 3 ? "bad" : "ok" },
  ];

  const controls = (
    <>
      <G title="Customer (applies from day 0: press Reset)">
        <Seg value={CUSTS.find((c) => c.c.name === s.cust.name)?.id ?? "ins"} options={CUSTS.map((c) => [c.id, c.label] as [string, string])} onChange={(v) => { act((x) => { x.cust = CUSTS.find((c) => c.id === v)!.c; }); reset(); }} />
      </G>
      <G title="Where the app runs"><Seg value={s.host} options={HOSTS} onChange={(v) => act((x) => { x.host = v; })} /></G>
      <G title="Where the model runs"><Seg value={s.model} options={MODELS} onChange={(v) => act((x) => { x.model = v; })} /></G>
      <G title="Plan">
        <Toggle on={s.early} label="Start review and network on day one" onChange={(v) => act((x) => { x.early = v; })} />
        <Seg value={s.inbound ? "in" : "out"} options={[["out", "outbound only"], ["in", "open an inbound port"]]} onChange={(v) => act((x) => { x.inbound = v === "in"; })} />
        <Toggle on={s.ca} label="Trust the company's certificate" onChange={(v) => act((x) => { x.ca = v; })} />
        <Toggle on={s.bundle} label="Complete offline bundle" onChange={(v) => act((x) => { x.bundle = v; })} />
        <Toggle on={s.diag} label="Support bundle + clear errors" onChange={(v) => act((x) => { x.diag = v; })} />
      </G>
    </>
  );

  const span = Math.max(45, s.tick + 5);
  return (
    <Shell name="customerenv" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={reset} tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-flow">
        <span><em>customer</em><b>{s.cust.name}</b></span>
        <span><em>data may leave?</em><b>{s.cust.leave ? "yes" : "no"}</b></span>
        <span><em>internet</em><b>{s.cust.net === "open" ? "direct" : s.cust.net === "proxy" ? "through a proxy" : "none"}</b></span>
      </div>
      <div className="sim-label">Plan, in working days (1 to {span})</div>
      <div style={{ display: "grid", gap: 6 }}>
        {s.tasks.map((k) => {
          const from = k.start ?? 0, to = k.end ?? s.tick;
          const len = k.start === null ? 0 : to - from + 1;
          return (
            <div key={k.id} style={{ display: "grid", gridTemplateColumns: "minmax(96px, 150px) 1fr 64px", gap: 8, alignItems: "center" }}>
              <span className="small">{k.label}</span>
              <div style={{ position: "relative", height: 22, borderRadius: 6, background: "var(--panel, #8881)", border: "1px solid var(--border, #8883)" }}>
                {len > 0 && <div style={{ position: "absolute", left: `${((from - 1) / span) * 100}%`, width: `${(len / span) * 100}%`, top: 0, bottom: 0, borderRadius: 5, background: k.block ? "var(--bad, #dc2626)" : k.end !== null ? "var(--ok, #16a34a)" : "var(--accent, #4f46e5)" }} />}
              </div>
              <span className="small" style={{ whiteSpace: "nowrap" }}>{k.block ? "blocked" : k.end !== null ? `day ${k.end}` : k.start !== null ? `${k.left} left` : "waiting"}</span>
            </div>
          );
        })}
      </div>
      {stuck && <p className="small" role="status" style={{ color: "var(--bad, #dc2626)", marginTop: 10 }}><b>{stuck.label}:</b> {stuck.block} Change the plan on the right.</p>}
    </Shell>
  );
}

export const __customerEnv = { init, step, SCN };
