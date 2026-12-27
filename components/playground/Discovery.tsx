"use client";

import { useState } from "react";
import { Shell, Group as G, Scenario, Metric, LogLine } from "./Shell";

/* Discovery call: 30 minutes with a customer who has a vague request. Each question costs time and reveals something.
   Then choose version one and a success number, and get feedback on the plan. No clock: you decide the pace. */

const TOTAL = 30;
interface Q { id: string; ask: string; min: number; answer: string; key?: string }
interface Opt { id: string; text: string; pts: number; why: string }
interface Case extends Scenario { who: string; request: string; qs: Q[]; v1: Opt[]; metric: Opt[]; summary: string }

const CASES: Case[] = [
  {
    id: "bank", tag: "basics", title: "Bank: 'We want an AI chatbot'",
    watch: "You have 30 minutes and more questions than time. Ask, read the answers, then choose version one and a success number. Four of the answers change the plan. Can you find all four?",
    lesson: "The request was a chatbot. The problem was four minutes of searching in every chat.",
    who: "Head of support", request: "We want an AI chatbot like our competitor has. Can it be live in three months?",
    qs: [
      { id: "walk", ask: "Can you walk me through the last chat your team handled, step by step?", min: 7, key: "The slow step is searching", answer: "Sure… about 9 minutes. 2 to read, then the agent looks for the right policy, that's maybe 4. Writing takes 2, closing 1. I hadn't noticed how long the searching takes." },
      { id: "wrong", ask: "What happens if a customer gets a wrong answer?", min: 4, key: "A person must check each answer", answer: "In banking? A complaint, maybe a fine. Compliance won't allow automatic answers to customers in a first version." },
      { id: "data", ask: "Can I see 20 real chats and the policies this week?", min: 5, key: "Old policies are mixed with current ones", answer: "Yes. I should warn you: we have 6,000 policy files, and only about a third are current. Agents sometimes find an old one." },
      { id: "done", ask: "In eight weeks, what would make you say this worked?", min: 4, key: "Handling time is the number that matters", answer: "If handling time went from 9 minutes to under 8 and customers didn't write back more often, I could defend the budget." },
      { id: "model", ask: "Which language model would you prefer?", min: 5, answer: "I have no idea. Isn't that your job?" },
      { id: "budget", ask: "What's the budget?", min: 3, answer: "It depends on what you propose. Finance wants a number they can check." },
      { id: "comp", ask: "What exactly does your competitor's chatbot do?", min: 6, answer: "I haven't used it. Our CEO saw it in a presentation." },
      { id: "arch", ask: "Do you run Kubernetes? What's your message broker?", min: 6, answer: "You'd have to ask IT. Shall I invite them? They're free in two weeks." },
    ],
    v1: [
      { id: "draft", text: "Show agents the right current policy and a draft reply, for cards and refunds, one team of 20", pts: 3, why: "It attacks the slow step, a person checks every answer, and it's small enough to finish." },
      { id: "bot", text: "A public chatbot that answers all customer questions", pts: 0, why: "Compliance won't allow it in a first version, and mistakes would be public." },
      { id: "all", text: "Draft replies for all topics and all 400 agents", pts: 1, why: "Right idea, too wide. The old policies would cause wrong drafts for everybody at once." },
      { id: "dash", text: "A dashboard that shows chat statistics", pts: 0, why: "Nobody works faster because of it." },
    ],
    metric: [
      { id: "aht", text: "Handling time from 9 to 7.5 minutes, with repeat contacts not going up", pts: 2, why: "A number the customer already watches, plus a guard number against rushed answers." },
      { id: "acc", text: "Model accuracy above 90%", pts: 1, why: "Useful for you, but the customer can't defend a budget with it." },
      { id: "use", text: "Number of AI answers created", pts: 0, why: "It goes up even if every answer is ignored." },
    ],
    summary: "Agents lose about four minutes a chat finding the right policy, and sometimes find an old one.",
  },
  {
    id: "airline", tag: "basics", title: "Airline: 'Predict our delays'",
    watch: "The request already contains a solution: prediction. Find out who would act on it, and what they could do differently. Some good-sounding technical questions cost time and give you nothing yet.",
    lesson: "A prediction is only useful if a named person can act on it in time.",
    who: "Operations director", request: "We have tons of data. We want AI to predict flight delays.",
    qs: [
      { id: "who", ask: "Who would use the prediction, and what would they do differently?", min: 5, key: "Dan can change gates, nothing else", answer: "Hm. Dan plans the gates. He starts at 5 a.m. and can move a flight to another gate. He can't change crews or aircraft." },
      { id: "cost", ask: "What does it cost when it goes wrong today?", min: 4, key: "Late gate changes cost 12 minutes each", answer: "A late gate change adds about 12 minutes to a turnaround. It happens around 9 times a day." },
      { id: "data", ask: "Which data do you have, and may I look at last month's?", min: 6, key: "Crew messages aren't kept", answer: "Arrival times are clean, five years of them. Crew messages are emails, and we delete them after 30 days." },
      { id: "undo", ask: "If a suggestion is wrong, can Dan undo it?", min: 3, key: "Mistakes can be undone", answer: "Up to about an hour before arrival, yes. It's annoying, but not dangerous." },
      { id: "algo", ask: "Have you tried gradient boosting or neural networks?", min: 6, answer: "Someone did a study in 2022. It's in a drawer somewhere." },
      { id: "cloud", ask: "Which cloud do you use?", min: 4, answer: "Two of them, I think." },
      { id: "fleet", ask: "How many aircraft do you have, and which types?", min: 5, answer: "84 aircraft, three types. Do you need the list?" },
      { id: "vision", ask: "Where do you see AI in the airline in five years?", min: 8, answer: "Oh, everywhere! Pricing, maintenance, food… (this goes on for a while)" },
    ],
    v1: [
      { id: "list", text: "Every morning at 5: the 10 flights most likely to need another gate, with the reason, for one terminal", pts: 3, why: "One user, one decision, in time to act. It can start with simple rules." },
      { id: "net", text: "A neural network that predicts the delay of every flight in minutes", pts: 1, why: "Interesting, but nobody can act on most of it, and the crew data is missing." },
      { id: "auto", text: "Automatic gate changes without asking anyone", pts: 0, why: "Trust comes first. Let Dan decide, and learn from what he rejects." },
      { id: "app", text: "A delay app for passengers", pts: 0, why: "A different user with a different problem." },
    ],
    metric: [
      { id: "gate", text: "Late gate changes from 9 to 6 a day, with no more unused gates than today", pts: 2, why: "Dan's daily result, with a guard number against moving flights for nothing." },
      { id: "err", text: "Average prediction error under 10 minutes", pts: 1, why: "Good for the team, but a smaller error doesn't prove that a gate change was avoided." },
      { id: "data", text: "Terabytes of data processed", pts: 0, why: "It measures effort, not benefit." },
    ],
    summary: "Dan makes about 9 late gate changes a day because he can't see early which flights will need another gate.",
  },
  {
    id: "hr", tag: "gotcha", title: "Company: 'Sync our two HR systems'",
    watch: "This sounds purely technical, so it's tempting to ask about APIs. The dangerous question is a different one: when the two systems disagree, who is right?",
    lesson: "Every sync is a decision about who is right. Settle that before you write code.",
    who: "HR director", request: "We bought another company. Please keep both HR systems in sync, in real time, both ways.",
    qs: [
      { id: "truth", ask: "When the two systems disagree about a person, which one is right?", min: 6, key: "Payroll wins for pay, the new system for the rest", answer: "Good question… For salary and bank details, payroll. For everything else, the new system. We've never written that down." },
      { id: "why", ask: "What goes wrong today because they aren't in sync?", min: 5, key: "The pain: leavers keep their access", answer: "Honestly? When somebody leaves, the other system doesn't know, and they keep their building pass and email for weeks. The auditors found 31 cases." },
      { id: "fast", ask: "How quickly does a change have to arrive?", min: 3, key: "Once a day is enough", answer: "Real time sounded good. For leavers, the same day. For the rest, a day later is fine." },
      { id: "may", ask: "Who is allowed to see salary data?", min: 4, key: "Salary must not be copied", answer: "Only the payroll team. It must not end up in the other system at all. I'm glad you asked." },
      { id: "api", ask: "Do both systems have a REST API with webhooks?", min: 5, answer: "One does. For the other, our IT gets a file every night. They can tell you more." },
      { id: "count", ask: "How many employees do you have in total?", min: 2, answer: "About 11,000." },
      { id: "kafka", ask: "Would you be open to an event streaming platform?", min: 6, answer: "A what?" },
      { id: "ui", ask: "Which of the two systems do people like more?", min: 5, answer: "Neither. Is that relevant?" },
    ],
    v1: [
      { id: "leav", text: "A daily one-way job: leavers and basic data only, no salary, with a report of differences", pts: 3, why: "It fixes the audit finding first, with clear rules about who is right and nothing sensitive copied." },
      { id: "two", text: "Two-way, real-time sync of all fields", pts: 0, why: "It copies salary data, and with no rule for conflicts, both systems can overwrite each other for ever." },
      { id: "merge", text: "Move everybody into one system", pts: 1, why: "Possibly the right end state, but it takes a year and people keep their passes in the meantime." },
      { id: "man", text: "A checklist for HR to update both by hand", pts: 1, why: "A fair stopgap for next week, but it depends on people remembering." },
    ],
    metric: [
      { id: "leav", text: "Access of leavers removed the same day, with no wrong removals", pts: 2, why: "It answers the audit finding, and the guard number protects people who still work there." },
      { id: "lat", text: "Sync delay below one second", pts: 0, why: "Nobody needs it, and it would drive the cost." },
      { id: "rows", text: "Number of records synced", pts: 0, why: "Copying more isn't the goal." },
    ],
    summary: "People who leave keep their access for weeks because the second system doesn't find out.",
  },
];

interface St { asked: string[]; v1: string | null; metric: string | null; log: LogLine[]; done: boolean }
const fresh = (c: Case): St => ({ asked: [], v1: null, metric: null, done: false, log: [{ t: 0, text: `${c.who}: “${c.request}”`, kind: "info" }] });
const spent = (c: Case, s: St) => c.qs.filter((q) => s.asked.includes(q.id)).reduce((a, q) => a + q.min, 0);
/** Up to 10 points: 1.25 per key fact (4), 3 for version one, 2 for the number. */
const points = (c: Case, s: St) => c.qs.filter((q) => q.key && s.asked.includes(q.id)).length * 1.25 + (c.v1.find((o) => o.id === s.v1)?.pts ?? 0) + (c.metric.find((o) => o.id === s.metric)?.pts ?? 0);

export function DiscoveryPlayground() {
  const [cid, setCid] = useState<string>(CASES[0].id);
  const [active, setActive] = useState<string | null>(null);
  const c = CASES.find((x) => x.id === cid)!;
  const [s, setS] = useState<St>(() => fresh(CASES[0]));
  const load = (id: string) => { setCid(id); setActive(id); setS(fresh(CASES.find((x) => x.id === id)!)); };
  const used = spent(c, s), left = TOTAL - used;
  const keys = c.qs.filter((q) => q.key), found = keys.filter((q) => s.asked.includes(q.id));
  const pts = points(c, s);

  const ask = (q: Q) => setS((o) => o.asked.includes(q.id) || o.done || spent(c, o) + q.min > TOTAL ? o : { ...o, asked: [...o.asked, q.id], log: [...o.log, { t: spent(c, o) + q.min, text: q.key ? `Found: ${q.key}.` : `“${q.ask}” used ${q.min} minutes and didn't change the plan.`, kind: q.key ? "ok" : "warn" }] });
  const finish = () => setS((o) => ({ ...o, done: true, log: [...o.log, { t: spent(c, o), text: `Plan presented: ${points(c, o)} of 10 points.`, kind: points(c, o) >= 8 ? "ok" : "warn" }] }));

  const metrics: Metric[] = [
    { label: "minutes left", value: left, tone: left < 5 ? "bad" : "ok" },
    { label: "questions asked", value: s.asked.length },
    { label: "facts that change the plan", value: `${found.length} of ${keys.length}`, tone: found.length === keys.length ? "ok" : undefined },
    { label: "score", value: s.done ? `${pts} / 10` : "after the plan", tone: s.done ? (pts >= 8 ? "ok" : "bad") : undefined },
  ];

  const pick = (opts: Opt[], val: string | null, set: (id: string) => void, best: number) => (
    <div style={{ display: "grid", gap: 6 }}>
      {opts.map((o) => {
        const on = val === o.id;
        return (
          <button key={o.id} className="btn" aria-pressed={on} disabled={s.done} onClick={() => set(o.id)}
            style={{ textAlign: "left", whiteSpace: "normal", height: "auto", justifyContent: "flex-start", display: "block", opacity: 1, borderColor: s.done && o.pts === best ? "var(--ok, #16a34a)" : on ? "var(--accent, #4f46e5)" : undefined, boxShadow: on ? "inset 3px 0 0 var(--accent, #4f46e5)" : undefined }}>
            {on ? "● " : "○ "}{o.text}
            {s.done && <span className="small muted" style={{ display: "block", marginTop: 4 }}>{o.pts === best ? "✓ Strongest. " : on ? "Your choice. " : ""}{o.why}</span>}
          </button>
        );
      })}
    </div>
  );

  const controls = (
    <G title="Meeting">
      <button className="btn btn-primary" disabled={!s.v1 || !s.metric || s.done} onClick={finish}>Present the plan</button>
      <button className="btn" onClick={() => setS(fresh(c))}>Start again</button>
      <p className="small muted">{s.done ? "Read the reasons under each option, then try the next customer." : !s.v1 || !s.metric ? "Choose version one and a success number first." : "Ready when you are."}</p>
    </G>
  );

  return (
    <Shell noClock name="discovery" scenarios={CASES} active={active} onLoad={load} running={false} setRunning={() => {}} speed={1} setSpeed={() => {}}
      onStep={() => {}} onReset={() => {}} tick={0} metrics={metrics} log={s.log} controls={controls}>
      <div className="sim-label">{c.who}</div>
      <p style={{ margin: "0 0 14px", fontSize: 17 }}><b>“{c.request}”</b></p>
      <div className="sim-label">1. Ask (you can&apos;t ask everything)</div>
      <div style={{ display: "grid", gap: 6, marginBottom: 18 }}>
        {c.qs.map((q) => {
          const on = s.asked.includes(q.id), no = !on && q.min > left;
          return (
            <div key={q.id}>
              <button className="btn" disabled={on || no || s.done} onClick={() => ask(q)} style={{ width: "100%", textAlign: "left", whiteSpace: "normal", height: "auto", display: "flex", justifyContent: "space-between", gap: 10, opacity: no ? 0.5 : 1 }}>
                <span>{q.ask}</span><span className="small muted" style={{ flex: "none" }}>{no ? "no time" : `${q.min} min`}</span>
              </button>
              {on && <div className="small" style={{ padding: "6px 12px", margin: "4px 0 6px", borderLeft: `3px solid ${q.key ? "var(--ok, #16a34a)" : "var(--border, #8886)"}` }}>“{q.answer}”{q.key && <b style={{ display: "block", marginTop: 3 }}>→ {q.key}</b>}</div>}
              {s.done && !on && q.key && <div className="small muted" style={{ padding: "4px 12px" }}>You missed: {q.key}</div>}
            </div>
          );
        })}
      </div>
      <div className="sim-label">2. Choose version one</div>
      {pick(c.v1, s.v1, (id) => setS((o) => ({ ...o, v1: id })), 3)}
      <div className="sim-label" style={{ marginTop: 18 }}>3. Choose the number that means success</div>
      {pick(c.metric, s.metric, (id) => setS((o) => ({ ...o, metric: id })), 2)}
      {s.done && (
        <div className="small" role="status" style={{ marginTop: 18, padding: 12, borderRadius: 8, border: "1px solid var(--border, #8884)" }}>
          <b>{pts} of 10.</b> The problem in one sentence: <b>{c.summary}</b>
        </div>
      )}
    </Shell>
  );
}

export const __discovery = { CASES, TOTAL };
