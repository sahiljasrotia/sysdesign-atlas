"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric } from "./Shell";
import * as K from "./kafkaModel";

const KEY_COLORS = ["#3b82c4", "#2f8f5b", "#b8862b", "#8b5cf6", "#0f9aa8", "#d9467a", "#64748b", "#c2410c"];
const keyColor = (k: string | null) => (k == null ? "#94a3b8" : k === "user-1" ? "#e2654a" : KEY_COLORS[Number(k.split("-")[1]) % KEY_COLORS.length]);

const SCENARIOS: (Scenario & { setup: (s: K.KState) => void })[] = [
  {
    id: "ordering", tag: "basics", title: "Ordering is per partition, by key",
    watch: "Chips of the same colour (same key) always land in the same partition lane, in order.",
    lesson: "Kafka only orders messages within a partition. Choose the key so that everything that must stay ordered (e.g. one orderId) shares it.",
    setup: (s) => { s.producers[0].rate = 2; },
  },
  {
    id: "fanout", tag: "basics", title: "Fan-out: several consumer groups",
    watch: "Each group has its own committed offset (coloured markers) and its own lag; the slow analytics group falls behind without slowing the others.",
    lesson: "Groups are independent subscribers. Within a group, each partition goes to exactly one consumer; across groups, every group sees every message.",
    setup: (s) => {
      s.groups.push(K.newGroup(s, "analytics", {}, 1));
      s.groups[1].consumers[0].rate = 1;
      s.groups.push(K.newGroup(s, "search-indexer", {}, 3));
      s.groups.slice(1).forEach((g) => K.rebalance(s, g, "group created", 1));
    },
  },
  {
    id: "replay", tag: "basics", title: "Replay history with a new group",
    watch: "At t12 a 'backfill' group joins with reset=earliest and reads all 600 retained messages from offset 0.",
    lesson: "Because Kafka retains the log, new services can backfill or rebuild state by replaying, which a classic queue can't do.",
    setup: (s) => {
      K.produceBulk(s, s.producers[0], 600);
      s.script.push({ at: 12, run: (x) => { const g = K.newGroup(x, "backfill", { reset: "earliest" }, 2); g.consumers.forEach((c) => (c.rate = 40)); x.groups.push(g); K.rebalance(x, g, "new group joined", 1); K.emit(x, "New group 'backfill' joined with auto.offset.reset=earliest", "info"); } });
    },
  },
  {
    id: "idle", tag: "scale", title: "More consumers than partitions",
    watch: "6 consumers, 4 partitions: two consumers are IDLE. Throughput doesn't improve past 4.",
    lesson: "Parallelism within a group is capped by the partition count. Plan partitions for peak consumer parallelism.",
    setup: (s) => { for (let i = 0; i < 4; i++) s.groups[0].consumers.push(K.newConsumer(s.groups[0])); K.rebalance(s, s.groups[0], "scaled to 6", 1); s.producers[0].rate = 10; },
  },
  {
    id: "hot", tag: "scale", title: "Hot key → hot partition",
    watch: "80% of traffic uses key user-1 (orange). One lane and one consumer drown while the others sit idle; lag piles up on a single partition.",
    lesson: "Adding consumers doesn't help a hot partition. Fix the key: salt it (user-1#0..9), split the entity, or pre-aggregate.",
    setup: (s) => { s.producers[0].keyMode = "hot"; s.producers[0].rate = 24; s.groups[0].consumers.forEach((c) => (c.rate = 6)); s.groups[0].consumers.push(K.newConsumer(s.groups[0])); s.groups[0].consumers.push(K.newConsumer(s.groups[0])); K.rebalance(s, s.groups[0], "4 consumers", 1); },
  },
  {
    id: "flood", tag: "scale", title: "10,000-message backlog, then scale out",
    watch: "Lag starts at 10K with 1 slow consumer. At t12 three more consumers join; after the rebalance pause, lag drains ~4× faster.",
    lesson: "Consumer lag is the autoscaling signal. You can scale consumers up to the partition count; beyond that, add partitions.",
    setup: (s) => {
      s.producers[0].rate = 0; s.groups[0].consumers = [K.newConsumer(s.groups[0], 25)]; K.rebalance(s, s.groups[0], "1 consumer", 1);
      K.produceBulk(s, s.producers[0], 10000);
      s.script.push({ at: 12, run: (x) => { for (let i = 0; i < 3; i++) x.groups[0].consumers.push(K.newConsumer(x.groups[0], 25)); K.rebalance(x, x.groups[0], "autoscaler added 3 consumers"); } });
    },
  },
  {
    id: "storm", tag: "scale", title: "Rebalance storm",
    watch: "A consumer joins or leaves every 5 ticks. Each change pauses the whole group, so processed throughput collapses while lag climbs.",
    lesson: "Eager rebalancing is stop-the-world. Use cooperative-sticky assignment, static membership and sensible session timeouts.",
    setup: (s) => {
      s.producers[0].rate = 12;
      for (let t = 6; t < 60; t += 5) s.script.push({ at: t, run: (x) => { const g = x.groups[0]; if (g.consumers.length > 2) K.removeConsumer(x, g, g.consumers[g.consumers.length - 1]); else K.addConsumer(x, g); } });
    },
  },
  {
    id: "crash-dupes", tag: "failure", title: "Consumer crash → duplicates (at-least-once)",
    watch: "At t14 a consumer crashes between commits. After the session timeout and rebalance, its uncommitted messages are processed again: 'consumer dupes' rises.",
    lesson: "Committing after processing gives at-least-once. Make consumers idempotent (dedupe by message id, upserts).",
    setup: (s) => { s.groups[0].commitEvery = 8; s.producers[0].rate = 6; s.script.push({ at: 14, run: (x) => K.crashConsumer(x, x.groups[0], x.groups[0].consumers[0]) }); },
  },
  {
    id: "crash-loss", tag: "failure", title: "Commit before processing → lost messages",
    watch: "Offsets are committed as soon as messages are fetched. The consumer crashes at t12 with a full buffer: 'consumer lost' jumps and nobody ever processes those messages.",
    lesson: "Commit-on-fetch is at-most-once. Commit after the side effect, or store offsets transactionally with your results.",
    setup: (s) => { const g = s.groups[0]; g.commitMode = "before"; g.consumers.forEach((c) => (c.rate = 2)); s.producers[0].rate = 8; s.script.push({ at: 12, run: (x) => K.crashConsumer(x, x.groups[0], x.groups[0].consumers[0]) }); },
  },
  {
    id: "poison", tag: "failure", title: "Poison message blocks a partition",
    watch: "At t6 a poison message arrives. Its partition is STUCK and lag grows only there. At t20 the DLQ is enabled and the partition recovers.",
    lesson: "One bad record can halt a partition (head-of-line blocking). Use bounded retries, a retry topic and a dead-letter topic.",
    setup: (s) => {
      s.script.push({ at: 6, run: (x) => K.sendPoison(x) });
      s.script.push({ at: 20, run: (x) => { x.groups[0].dlq = true; K.emit(x, "Operator enabled the dead-letter topic for orders-svc", "ok"); } });
    },
  },
  {
    id: "broker-rf3", tag: "durability", title: "Broker dies with RF=3",
    watch: "B1 dies at t10: its partitions elect new leaders from the ISR, under-replicated count rises, but no acked write is lost. B1 returns at t26 and catches up.",
    lesson: "With RF=3 and acks=all a single broker failure is invisible to correctness. You lose redundancy until it recovers.",
    setup: (s) => { s.producers[0].rate = 6; s.script.push({ at: 10, run: (x) => K.setBroker(x, 1, false) }); s.script.push({ at: 26, run: (x) => K.setBroker(x, 1, true) }); },
  },
  {
    id: "broker-rf1", tag: "durability", title: "Broker dies with RF=1",
    watch: "With a single replica, B2's partitions go OFFLINE at t10. Producers pile up retries and consumers stall until B2 returns at t24.",
    lesson: "RF=1 means any broker loss is an outage for its partitions. Production topics use RF=3.",
    setup: (s) => { s.config.rf = 1; K.reassign(s); s.config.minIsr = 1; s.producers[0].rate = 6; s.script.push({ at: 10, run: (x) => K.setBroker(x, 2, false) }); s.script.push({ at: 24, run: (x) => K.setBroker(x, 2, true) }); },
  },
  {
    id: "acks1", tag: "durability", title: "acks=1: leader dies before followers fetch",
    watch: "acks=1 at high rate. At t10 broker B1 dies right after accepting writes its followers haven't fetched. The new leader truncates them: 'lost acked writes' > 0.",
    lesson: "acks=1 acknowledges after the leader's write only. For anything you can't lose, use acks=all + min.insync.replicas=2 + RF=3.",
    setup: (s) => { s.producers[0].acks = "1"; s.producers[0].rate = 40; s.script.push({ at: 10, run: (x) => K.setBroker(x, 1, false) }); },
  },
  {
    id: "minisr", tag: "durability", title: "acks=all + min ISR: choosing durability over availability",
    watch: "B2 dies at t8 (still OK: ISR=2). B3 dies at t14: ISR=1 < 2, so producers get NotEnoughReplicas and retries pile up, yet nothing is lost. B2 returns at t26.",
    lesson: "min.insync.replicas makes the trade-off explicit: refuse writes rather than accept writes that only one disk holds.",
    setup: (s) => { s.producers[0].rate = 6; s.script.push({ at: 8, run: (x) => K.setBroker(x, 2, false) }); s.script.push({ at: 14, run: (x) => K.setBroker(x, 3, false) }); s.script.push({ at: 26, run: (x) => K.setBroker(x, 2, true) }); },
  },
  {
    id: "unclean", tag: "durability", title: "Unclean leader election",
    watch: "Followers B2 and B3 die (t5, t6) and fall out of the ISR. B1 keeps accepting acks=1 writes, then dies at t14. At t17 stale B2 returns: with unclean election ON it becomes leader and acked data disappears.",
    lesson: "unclean.leader.election trades consistency for availability. Keep it off for data you can't lose.",
    setup: (s) => {
      s.config.unclean = true; s.config.minIsr = 1; s.producers[0].acks = "1"; s.producers[0].rate = 8;
      s.script.push({ at: 5, run: (x) => K.setBroker(x, 2, false) });
      s.script.push({ at: 6, run: (x) => K.setBroker(x, 3, false) });
      s.script.push({ at: 14, run: (x) => K.setBroker(x, 1, false) });
      s.script.push({ at: 17, run: (x) => K.setBroker(x, 2, true) });
    },
  },
  {
    id: "idempotence", tag: "gotcha", title: "Retries without idempotence → duplicate writes",
    watch: "The network drops 25% of acks. producer-1 (idempotence OFF) writes duplicates; producer-2 (ON) gets deduped by the broker. Check 'duplicate writes' and the log.",
    lesson: "Retries + no idempotence = duplicates in the log. enable.idempotence=true (default in modern clients) fixes it per partition.",
    setup: (s) => { s.config.flaky = true; s.producers[0].idempotent = false; s.producers.push(K.newProducer("producer-2", { idempotent: true })); },
  },
  {
    id: "retention", tag: "gotcha", title: "Retention deletes data a slow consumer hasn't read",
    watch: "Retention is 100 messages per partition and the single consumer is far too slow. Once old segments are deleted, the group's offset is out of range: 'skipped' messages are gone for good.",
    lesson: "Size retention (time and bytes) for the worst-case consumer outage, not the average lag.",
    setup: (s) => { s.config.retention = 100; s.config.maxPoll = 10; s.producers[0].rate = 40; s.groups[0].consumers = [K.newConsumer(s.groups[0], 4)]; K.rebalance(s, s.groups[0], "1 slow consumer", 1); },
  },
  {
    id: "add-partition", tag: "gotcha", title: "Adding partitions breaks key ordering",
    watch: "At t10 a 5th partition is added. hash(key) % 5 ≠ hash(key) % 4, so many keys move: 'ordering breaks' climbs.",
    lesson: "Over-provision partitions up front. If you must add them, drain or version keyed streams.",
    setup: (s) => { s.producers[0].rate = 6; s.script.push({ at: 10, run: (x) => K.addPartition(x) }); },
  },
];

export function KafkaPlayground() {
  const ref = useRef<K.KState>(K.initial());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: K.KState) => void) => { fn(ref.current); force(); };

  useTicker(running, speed, () => act(K.step));

  const load = (id: string) => {
    const sc = SCENARIOS.find((x) => x.id === id)!;
    const ns = K.initial();
    sc.setup(ns);
    K.emit(ns, `Scenario loaded: ${sc.title}`, "ok");
    ref.current = ns;
    setActive(id);
    setRunning(true);
    force();
  };

  const totalLag = s.groups.reduce((a, g) => a + K.lag(s, g), 0);
  const retrying = s.producers.reduce((a, p) => a + p.retry.length, 0);
  const cDupes = s.groups.reduce((a, g) => a + g.stats.dupes, 0);
  const cLost = s.groups.reduce((a, g) => a + g.stats.lost + g.stats.skipped, 0);
  const metrics: Metric[] = [
    { label: "produced", value: s.stats.produced.toLocaleString("en-US") },
    { label: "acked", value: s.stats.acked.toLocaleString("en-US"), tone: "ok" },
    { label: "retrying", value: retrying.toLocaleString("en-US"), tone: retrying ? "accent" : undefined },
    { label: "lost acked writes", value: s.stats.lostAcked, tone: s.stats.lostAcked ? "bad" : "ok" },
    { label: "duplicate writes", value: s.stats.dupWrites, tone: s.stats.dupWrites ? "bad" : undefined },
    { label: "total lag", value: totalLag.toLocaleString("en-US"), tone: totalLag > 500 ? "bad" : undefined },
    { label: "consumer dupes", value: cDupes, tone: cDupes ? "accent" : undefined },
    { label: "consumer lost / skipped", value: cLost, tone: cLost ? "bad" : undefined },
    { label: "under-replicated", value: K.underReplicated(s), tone: K.underReplicated(s) ? "accent" : undefined },
    { label: "offline partitions", value: K.offline(s), tone: K.offline(s) ? "bad" : undefined },
    { label: "ordering breaks", value: s.stats.orderingBreaks, tone: s.stats.orderingBreaks ? "accent" : undefined },
  ];

  const controls = (
    <>
      <G title="Brokers">
        <div className="chips">
          {s.brokers.map((b) => (
            <button key={b.id} className={`pg-broker-btn ${b.up ? "is-up" : "is-down"}`} onClick={() => act((x) => K.setBroker(x, b.id, !b.up))} title={b.up ? "Click to kill" : "Click to restart"}>
              B{b.id} {b.up ? "● up" : "✕ down"}
            </button>
          ))}
        </div>
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act(K.addBroker)}>+ broker</button>
          <button className="btn btn-sm" onClick={() => act(K.reassign)}>Reassign replicas</button>
        </div>
      </G>
      <G title="Topic">
        <div className="pg-row"><span>Replication factor</span><Seg value={s.config.rf} options={[[1, "1"], [2, "2"], [3, "3"]]} onChange={(v) => act((x) => { x.config.rf = v; K.reassign(x); })} /></div>
        <div className="pg-row"><span>min.insync.replicas</span><Seg value={s.config.minIsr} options={[[1, "1"], [2, "2"], [3, "3"]]} onChange={(v) => act((x) => { x.config.minIsr = v; })} /></div>
        <div className="pg-row"><span>Partitions: {s.partitions.length}</span><button className="btn btn-sm" disabled={s.partitions.length >= 8} onClick={() => act((x) => K.addPartition(x))}>+ partition</button></div>
        <div className="pg-row"><span>Retention / partition</span><Seg value={s.config.retention} options={[[0, "∞"], [1000, "1K"], [300, "300"], [100, "100"]]} onChange={(v) => act((x) => { x.config.retention = v; })} /></div>
        <Toggle on={s.config.flaky} label="Flaky network (25% of acks lost)" onChange={(v) => act((x) => { x.config.flaky = v; })} />
        <Toggle on={s.config.unclean} label="Allow unclean leader election" onChange={(v) => act((x) => { x.config.unclean = v; })} />
      </G>
      <G title="Producers">
        {s.producers.map((p) => (
          <div key={p.id} className="pg-card">
            <div className="pg-card-head">
              <b>{p.id}</b>
              <Toggle on={p.on} label="on" onChange={(v) => act(() => { p.on = v; })} />
              <button className="link-btn" style={{ display: "inline", marginTop: 0 }} onClick={() => act((x) => { x.producers = x.producers.filter((q) => q !== p); K.emit(x, `${p.id} removed`, "info"); })}>remove</button>
            </div>
            <label className="pg-slider">rate <input type="range" min={0} max={100} value={p.rate} onChange={(e) => act(() => { p.rate = Number(e.target.value); })} /> <b>{p.rate}/tick</b></label>
            <div className="pg-row"><span>key</span><Seg value={p.keyMode} options={[["random", "random"], ["hot", "hot key"], ["none", "no key"]]} onChange={(v) => act(() => { p.keyMode = v; })} /></div>
            <div className="pg-row"><span>acks</span><Seg value={p.acks} options={[["0", "0"], ["1", "1"], ["all", "all"]]} onChange={(v) => act(() => { p.acks = v; })} /></div>
            <Toggle on={p.idempotent} label="enable.idempotence" onChange={(v) => act(() => { p.idempotent = v; })} />
            <div className="chips">
              {[100, 1000, 10000].map((n) => <button key={n} className="btn btn-sm" onClick={() => act((x) => K.produceBulk(x, p, n))}>+{n >= 1000 ? `${n / 1000}K` : n} msgs</button>)}
            </div>
            <div className="small muted">sent {p.sent.toLocaleString("en-US")} · acked {p.acked.toLocaleString("en-US")} · failed {p.failed.toLocaleString("en-US")} · retry queue {p.retry.length}</div>
          </div>
        ))}
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act((x) => x.producers.push(K.newProducer(`producer-${x.producers.length + 1}`)))}>+ producer</button>
          <button className="btn btn-sm" onClick={() => act(K.sendPoison)}>☠ poison message</button>
        </div>
      </G>
      <G title="Consumer groups">
        {s.groups.map((g) => (
          <div key={g.id} className="pg-card" style={{ borderLeftColor: g.color }}>
            <div className="pg-card-head">
              <b style={{ color: g.color }}>{g.id}</b>
              <button className="link-btn" style={{ display: "inline", marginTop: 0 }} onClick={() => act((x) => { x.groups = x.groups.filter((q) => q !== g); K.emit(x, `Group ${g.id} deleted`, "info"); })}>remove</button>
            </div>
            <div className="pg-row"><span>commit</span><Seg value={g.commitMode} options={[["after", "after processing"], ["before", "on fetch"]]} onChange={(v) => act(() => { g.commitMode = v; })} /></div>
            <label className="pg-slider">commit every <input type="range" min={1} max={12} value={g.commitEvery} onChange={(e) => act(() => { g.commitEvery = Number(e.target.value); })} /> <b>{g.commitEvery} ticks</b></label>
            <div className="pg-row"><span>new group starts at</span><Seg value={g.reset} options={[["earliest", "earliest"], ["latest", "latest"]]} onChange={(v) => act(() => { g.reset = v; })} /></div>
            <Toggle on={g.dlq} label="Dead-letter topic for failures" onChange={(v) => act(() => { g.dlq = v; })} />
            <div className="pg-consumers">
              {g.consumers.map((c) => (
                <div key={c.id} className={`pg-consumer ${c.alive ? "" : "is-dead"}`}>
                  <span>{c.id.split("·")[0]}</span>
                  <input type="range" min={1} max={60} value={c.rate} title="msgs/tick" onChange={(e) => act(() => { c.rate = Number(e.target.value); })} />
                  <span className="small">{c.rate}/t</span>
                  <button title="Crash (no commit)" onClick={() => act((x) => K.crashConsumer(x, g, c))} disabled={!c.alive}>💥</button>
                  <button title="Leave gracefully" onClick={() => act((x) => K.removeConsumer(x, g, c))}>−</button>
                </div>
              ))}
            </div>
            <div className="chips">
              <button className="btn btn-sm" onClick={() => act((x) => K.addConsumer(x, g))}>+ consumer</button>
              <button className="btn btn-sm" onClick={() => act((x) => K.replay(x, g))}>⟲ replay from earliest</button>
            </div>
          </div>
        ))}
        <button className="btn btn-sm" onClick={() => act((x) => { const g = K.newGroup(x, `group-${x.groups.length + 1}`, {}, 1); x.groups.push(g); K.rebalance(x, g, "group created", 1); })}>+ consumer group</button>
      </G>
    </>
  );

  return (
    <Shell
      name="kafka" scenarios={SCENARIOS} active={active} onLoad={load}
      running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(K.step)} onReset={() => { ref.current = K.initial(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}
    >
      <div className="kf-brokers">
        {s.brokers.map((b) => {
          const leads = s.partitions.filter((p) => p.leader === b.id).length;
          const holds = s.partitions.filter((p) => p.replicas.some((r) => r.broker === b.id)).length;
          return (
            <button key={b.id} className={`kf-broker ${b.up ? "" : "is-down"}`} onClick={() => act((x) => K.setBroker(x, b.id, !b.up))} title={b.up ? "Click to kill this broker" : "Click to restart"}>
              <b>B{b.id}</b>
              <span>{b.up ? `leads ${leads} · holds ${holds}` : "DOWN"}</span>
            </button>
          );
        })}
      </div>

      <div className="kf-lanes">
        {s.partitions.map((p) => {
          const L = K.leo(p);
          const span = Math.max(1, L - p.logStart);
          const inSync = K.isr(s, p);
          const pct = (o: number) => `${Math.max(0, Math.min(100, ((o - p.logStart) / span) * 100))}%`;
          const tail = p.log.slice(-22);
          return (
            <div key={p.id} className={`kf-lane ${p.leader == null ? "is-offline" : ""}`}>
              <div className="kf-lane-head">
                <b>P{p.id}</b>
                <span className="kf-reps">
                  {p.replicas.map((r) => {
                    const up = s.brokers.find((b) => b.id === r.broker)?.up;
                    const cls = !up ? "is-down" : r.broker === p.leader ? "is-leader" : inSync.includes(r.broker) ? "is-isr" : "is-lagging";
                    return <span key={r.broker} className={`kf-rep ${cls}`} title={`B${r.broker} ${cls.slice(3)} · LEO ${r.leo}`}>B{r.broker}{r.broker === p.leader ? "★" : ""}</span>;
                  })}
                </span>
                <span className="small muted">{p.leader == null ? "OFFLINE" : `start ${p.logStart} · HW ${p.hw} · LEO ${L}`}</span>
              </div>
              <div className="kf-track">
                <div className="kf-track-fill" style={{ width: pct(p.hw) }} />
                <div className="kf-track-unrep" style={{ left: pct(p.hw), width: `calc(100% - ${pct(p.hw)})` }} />
                {s.groups.map((g) => (
                  <span key={g.id} className="kf-marker" style={{ left: pct(g.committed[p.id] ?? p.logStart), borderBottomColor: g.color }} title={`${g.id} committed ${g.committed[p.id] ?? "–"}`} />
                ))}
              </div>
              <div className="kf-msgs">
                {p.log.length > tail.length && <span className="kf-more">…{(p.log.length - tail.length).toLocaleString("en-US")}</span>}
                {tail.map((m) => (
                  <span key={m.id} className={`kf-msg ${m.offset >= p.hw ? "is-unrep" : ""} ${m.poison ? "is-poison" : ""}`} style={{ background: m.poison ? undefined : keyColor(m.key) }} title={`#${m.id} key=${m.key ?? "null"} offset=${m.offset}${m.acked ? " acked" : " not acked"}`}>
                    {m.poison ? "☠" : ""}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="kf-groups">
        {s.groups.map((g) => (
          <div key={g.id} className="kf-group" style={{ borderColor: g.color }}>
            <div className="kf-group-head">
              <b style={{ color: g.color }}>▼ {g.id}</b>
              <span className="small">{g.rebalancing ? `⏸ rebalancing (${g.rebalancing})` : g.pendingRebalance ? `⏳ waiting for session timeout (${g.pendingRebalance})` : `lag ${K.lag(s, g).toLocaleString("en-US")}`}</span>
            </div>
            <div className="kf-consumers">
              {g.consumers.map((c) => (
                <span key={c.id} className={`kf-consumer ${!c.alive ? "is-dead" : c.stuckOn ? "is-stuck" : !c.assigned.length && !g.rebalancing ? "is-idle" : ""}`}>
                  {c.id.split("·")[0]} {!c.alive ? "💥" : c.stuckOn ? "⛔ stuck" : c.assigned.length ? `→ ${c.assigned.map((x) => `P${x}`).join(",")}` : g.rebalancing ? "…" : "idle"}
                  {c.alive && c.buffer.length ? <i> · buf {c.buffer.length}</i> : null}
                </span>
              ))}
            </div>
            <div className="small muted">
              processed {g.stats.processed.toLocaleString("en-US")} · dupes {g.stats.dupes} · lost {g.stats.lost} · retention-skipped {g.stats.skipped} · DLQ {g.stats.dlq}
            </div>
          </div>
        ))}
      </div>
      <div className="kf-legend small muted">
        <span><i className="kf-msg" style={{ background: "#e2654a" }} /> hot key user-1</span>
        <span><i className="kf-msg is-unrep" style={{ background: "#3b82c4" }} /> above high watermark (not yet on all ISR, invisible to consumers)</span>
        <span><i className="kf-marker-legend" /> group&apos;s committed offset</span>
        <span>B★ leader · solid = in-sync · dashed = lagging · red = down</span>
      </div>
    </Shell>
  );
}
