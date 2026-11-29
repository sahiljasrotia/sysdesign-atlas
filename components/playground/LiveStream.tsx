"use client";

import { useReducer, useRef, useState } from "react";
import { Shell, Group as G, Seg, Toggle, useTicker, Scenario, Metric, LogLine } from "./Shell";

/** One tick ≈ 10 seconds of match time. Viewers in millions, egress in Tbps (M viewers × Mbps = Tbps). */
interface LState {
  tick: number; log: LogLine[];
  viewers: number; target: number; prevViewers: number; failedQueue: number; unableToJoin: number;
  authCap: number; authScaleTo: number | null; authScaleAt: number;
  cfg: {
    baseAuthCap: number; preScale: boolean; autoscale: boolean; tokenCache: boolean; jitter: boolean; shed: boolean;
    cdnA: number; cdnB: number; multiCdn: boolean; regionOutage: boolean; cap: number; autoDegrade: boolean;
    rungs: Record<number, boolean>; network: "good" | "average" | "congested"; premiumGate: boolean; efficientCodec: boolean;
    drmL1: boolean; fluctuating: boolean; hysteresis: boolean;
    shield: boolean; segDur: number; primaryUp: boolean; backup: boolean;
    languages: number; muxed: boolean; audioFallback: boolean; downLang: string | null; switching: number;
  };
  hist: { v: number; rb: number; jf: number }[];
  now: { watching: number; joinsDemand: number; authLoad: number; joinFail: number; egress: number; capTotal: number; rebuffer: number; originReq: number; originCap: number; bitrate: number; status: string; objects: number; silent: number; fallback: number; mix: Mix; maxRung: number };
  stats: { peak: number; maxRebuffer: number; totalJoinFail: number; outageTicks: number; failovers: number };
  script: { at: number; run: (s: LState) => void }[];
}
const emit = (s: LState, text: string, kind: LogLine["kind"] = "info") => { s.log.push({ t: s.tick, text, kind }); if (s.log.length > 200) s.log.shift(); };
/* ───────── Quality ladder ───────── */
/** Sports ladder (50/60 fps). kbps is H.264; 2K/4K can use HEVC/AV1 at ~60% of that. cost = relative transcode load. */
export const RUNGS = [
  { id: 240, label: "240p", kbps: 400, cost: 1 },
  { id: 360, label: "360p", kbps: 800, cost: 2.2 },
  { id: 480, label: "480p", kbps: 1400, cost: 4 },
  { id: 720, label: "720p", kbps: 2800, cost: 9 },
  { id: 1080, label: "1080p (Full HD)", kbps: 5000, cost: 20 },
  { id: 1440, label: "1440p (2K)", kbps: 9000, cost: 36 },
  { id: 2160, label: "2160p (4K)", kbps: 16000, cost: 80 },
];
/** Viewer bandwidth distribution (Mbps, share) on an average network. */
const BW: [number, number][] = [[0.6, 0.1], [1.2, 0.15], [2, 0.2], [4, 0.25], [8, 0.18], [25, 0.12]];
const NET = { good: 2, average: 1, congested: 0.4 };
/** Devices: share and the highest resolution they can decode / display. */
const DEVICES: [string, number, number][] = [["phone", 0.6, 1080], ["laptop", 0.25, 1440], ["tv", 0.15, 2160]];
const PREMIUM = 0.25; // subscribers entitled to Full HD and above
const DRM_L3 = 0.2; // devices with software-only DRM (Widevine L3)
const SAFETY = 0.75; // ABR picks a rung using at most 75% of measured bandwidth

export interface Mix { share: Record<number, number>; avgMbps: number; stalled: number; near: number; cappedDrm: number; hdPlus: number }

const eff = (c: LState["cfg"], id: number) => (RUNGS.find((r) => r.id === id)!.kbps / 1000) * (c.efficientCodec && id >= 1440 ? 0.6 : 1);

/** Which rung does each kind of viewer end up on, given the ladder and its caps? */
export function ladderMix(c: LState["cfg"], maxRung: number): Mix {
  const enabled = RUNGS.filter((r) => c.rungs[r.id]).map((r) => r.id);
  const share: Record<number, number> = {};
  RUNGS.forEach((r) => (share[r.id] = 0));
  let avg = 0, stalled = 0, near = 0, cappedDrm = 0;
  if (!enabled.length) return { share, avgMbps: 0, stalled: 1, near: 0, cappedDrm: 0, hdPlus: 0 };
  for (const [bw0, wb] of BW) {
    const bw = bw0 * NET[c.network];
    for (const [, wd, devMax] of DEVICES) {
      for (const premium of [true, false]) {
        for (const l3 of [true, false]) {
          const w = wb * wd * (premium ? PREMIUM : 1 - PREMIUM) * (l3 ? DRM_L3 : 1 - DRM_L3);
          let cap = Math.min(devMax, maxRung);
          if (c.premiumGate && !premium) cap = Math.min(cap, 720);
          if (c.drmL1 && l3) { if (cap > 480) cappedDrm += w; cap = Math.min(cap, 480); }
          let cands = enabled.filter((id) => id <= cap);
          if (!cands.length) cands = [enabled[0]];
          let pick = cands[0];
          for (const id of cands) if (eff(c, id) <= bw * SAFETY) pick = id;
          if (eff(c, pick) > bw) stalled += w; // even the lowest available rung needs more than the link can carry
          const next = cands.find((id) => id > pick);
          if (next && eff(c, next) <= bw * SAFETY * 1.8) near += w; // mobile throughput swings ±40–50%: one wobble away from switching up/down
          share[pick] += w;
          avg += w * eff(c, pick);
        }
      }
    }
  }
  const hdPlus = RUNGS.filter((r) => r.id >= 1080).reduce((a, r) => a + share[r.id], 0);
  return { share, avgMbps: avg, stalled, near, cappedDrm, hdPlus };
}

const ALL_RUNGS = () => Object.fromEntries(RUNGS.map((r) => [r.id, true])) as Record<number, boolean>;
/** Commentary languages and their (skewed) share of the audience. */
export const LANGS: [string, number][] = [["Hindi", 0.44], ["English", 0.28], ["Tamil", 0.08], ["Telugu", 0.07], ["Bengali", 0.05], ["Kannada", 0.04], ["Marathi", 0.025], ["Malayalam", 0.015]];
const langShare = (s: LState, name: string) => {
  const active = LANGS.slice(0, s.cfg.languages);
  const total = active.reduce((a, [, w]) => a + w, 0);
  const w = active.find(([n]) => n === name)?.[1] ?? 0;
  return w / total;
};

function init(): LState {
  return {
    tick: 0, log: [{ t: 0, text: "Match feed live. One tick ≈ 10 s. Viewers in millions; egress in Tbps.", kind: "ok" }],
    viewers: 8, target: 8, prevViewers: 8, failedQueue: 0, unableToJoin: 0, authCap: 1.5, authScaleTo: null, authScaleAt: 0,
    cfg: { baseAuthCap: 1.5, preScale: false, autoscale: true, tokenCache: false, jitter: false, shed: false, cdnA: 32, cdnB: 26, multiCdn: true, regionOutage: false, cap: 2160, autoDegrade: false, shield: true, segDur: 6, primaryUp: true, backup: true, languages: 6, muxed: false, audioFallback: true, downLang: null, switching: 0,
      rungs: ALL_RUNGS(), network: "average", premiumGate: true, efficientCodec: true, drmL1: false, fluctuating: false, hysteresis: true },
    hist: [], now: { watching: 8, joinsDemand: 0, authLoad: 0, joinFail: 0, egress: 0, capTotal: 0, rebuffer: 0, originReq: 0, originCap: 4000, bitrate: 2.2, status: "live", objects: 12, silent: 0, fallback: 0, mix: { share: {}, avgMbps: 0, stalled: 0, near: 0, cappedDrm: 0, hdPlus: 0 }, maxRung: 2160 },
    stats: { peak: 8, maxRebuffer: 0, totalJoinFail: 0, outageTicks: 0, failovers: 0 }, script: [],
  };
}

function surge(s: LState, to: number, why: string) { s.target = to; emit(s, `${why}: audience heading to ${to}M`, to > s.viewers ? "warn" : "info"); }

function step(s: LState) {
  s.tick++;
  s.script.filter((x) => x.at === s.tick).forEach((x) => x.run(s));
  const c = s.cfg;
  // audience moves fast: most of the gap closes within one tick
  s.prevViewers = s.viewers;
  s.viewers = Math.max(0, s.viewers + (s.target - s.viewers) * 0.7);
  const newJoins = Math.max(0, s.viewers - s.prevViewers);
  const churn = s.viewers * 0.03; // app restarts, network switches, re-joins
  // retries from earlier failures: without jitter everyone retries immediately (and twice); with backoff they trickle back
  const retries = c.jitter ? s.failedQueue * 0.3 : s.failedQueue * 2;
  s.failedQueue = c.jitter ? s.failedQueue * 0.7 : 0;
  const joinsDemand = newJoins + churn + retries;
  // join path load: entitlement + DRM + config/ads/chat calls
  const perJoin = (c.tokenCache ? 0.45 : 1) * (c.shed ? 0.75 : 1);
  const authLoad = joinsDemand * perJoin;
  // capacity: pre-scaled, or reactive autoscaling that lags ~6 ticks (1 minute)
  const want = c.preScale ? c.baseAuthCap * 4 : c.baseAuthCap;
  if (!c.preScale && c.autoscale && authLoad > s.authCap * 0.8 && !s.authScaleTo) { s.authScaleTo = s.authCap * 2.2; s.authScaleAt = s.tick + 6; emit(s, `Autoscaler triggered for the join path; new capacity in ~1 minute`, "warn"); }
  if (s.authScaleTo && s.tick >= s.authScaleAt) { s.authCap = s.authScaleTo; s.authScaleTo = null; emit(s, `Join-path capacity raised to ${s.authCap.toFixed(1)}M joins/tick`, "ok"); }
  s.authCap = Math.max(s.authCap, want);
  const joinFail = Math.max(0, authLoad - s.authCap) / perJoin;
  if (joinFail > 0.05) { s.failedQueue += joinFail; if (s.tick % 2 === 0) emit(s, `${joinFail.toFixed(1)}M join attempts failing (entitlement/DRM overloaded)${c.jitter ? "" : "; clients retry immediately and multiply the load"}`, "bad"); }
  s.unableToJoin = Math.min(s.viewers, s.failedQueue);
  const watching = Math.max(0, s.viewers - s.unableToJoin);
  // encoder / ingest
  let status = "live";
  let glitch = 0;
  if (!c.primaryUp) {
    if (c.backup) { status = "live (backup encoder)"; }
    else { status = "OFFLINE"; s.stats.outageTicks++; }
  }
  // bitrate & CDN capacity
  const capA = c.cdnA * (c.regionOutage ? 0.6 : 1);
  const capTotal = capA + (c.multiCdn ? c.cdnB : 0);
  // ABR: each viewer segment lands on a rung; auto-degrade trims the top of the ladder until egress fits
  let maxRung = c.cap;
  let mix = ladderMix(c, maxRung);
  if (c.autoDegrade) {
    for (const r of [...RUNGS].reverse()) {
      if (r.id > c.cap) continue;
      maxRung = r.id; mix = ladderMix(c, maxRung);
      if (watching * mix.avgMbps <= capTotal * 0.9) break;
    }
  }
  const bitrate = mix.avgMbps;
  const egressDemand = watching * bitrate;
  const served = Math.min(egressDemand, capTotal);
  let rebuffer = egressDemand > 0 ? (egressDemand - served) / egressDemand : 0;
  // viewers whose link can't sustain even the lowest available rung stall continuously
  if (mix.stalled > 0.01) { rebuffer = Math.min(1, rebuffer + mix.stalled); if (s.tick % 4 === 0) emit(s, `${Math.round(mix.stalled * 100)}% of viewers can't sustain even the lowest rung (${RUNGS.find((r) => c.rungs[r.id])?.label ?? "none"}) and stall constantly`, "bad"); }
  // ABR oscillation: without hysteresis / buffer-based switching, viewers near a rung boundary flip-flop and stall
  if (c.fluctuating && !c.hysteresis && mix.near > 0.02) { rebuffer = Math.min(1, rebuffer + mix.near * 0.25); if (s.tick % 4 === 0) emit(s, `ABR oscillation: ${Math.round(mix.near * 100)}% of viewers flip between rungs as bandwidth wobbles, draining their buffers`, "bad"); }
  // objects per segment: video rungs (+ H.264 copies of 2K/4K for devices without HEVC/AV1), plus audio tracks (demuxed) or rungs × languages (muxed)
  const videoRungs = RUNGS.filter((r) => c.rungs[r.id]).length;
  const codecCopies = c.efficientCodec ? RUNGS.filter((r) => c.rungs[r.id] && r.id >= 1440).length : 0;
  const objects = c.muxed ? (videoRungs + codecCopies) * c.languages : videoRungs + codecCopies + c.languages;
  // origin: each new object is fetched once per regional shield (12), or once per edge PoP (~300) without shields
  const segmentsPerTick = (10 / c.segDur) * objects;
  const originReq = segmentsPerTick * (c.shield ? 12 : 300) * (c.segDur <= 2 ? 1.5 : 1);
  // language switches: demuxed = swap a tiny audio track; muxed = refetch the whole video+audio segment and stall
  if (c.switching > 0) {
    if (c.muxed) { rebuffer = Math.min(1, rebuffer + (c.switching / Math.max(1, watching)) * 0.9); if (s.tick % 2 === 0) emit(s, `${c.switching}M viewers switching commentary: with MUXED audio each switch refetches video+audio and stalls`, "bad"); }
    else if (s.tick % 3 === 0) emit(s, `${c.switching}M viewers switching commentary: demuxed audio swaps only the small audio track, video keeps playing`, "ok");
  }
  // a commentary feed drops: fall back to stadium sound / default language, or leave viewers in silence
  let silent = 0, fallback = 0;
  if (c.downLang) {
    const affected = watching * langShare(s, c.downLang);
    if (c.audioFallback) fallback = affected;
    else { silent = affected; s.target = Math.max(1, s.target - affected * 0.25); if (s.tick % 3 === 0) emit(s, `${affected.toFixed(1)}M ${c.downLang} viewers hear SILENCE; about a quarter give up each tick`, "bad"); }
  }
  const originCap = 4000;
  if (originReq > originCap) { rebuffer = Math.min(1, rebuffer + 0.35 * Math.min(1, (originReq - originCap) / originCap)); if (s.tick % 3 === 0) emit(s, `Origin overloaded: ${Math.round(originReq)} segment fetches/tick vs ${originCap}. New segments arrive late at the edges → stalls everywhere`, "bad"); }
  if (status === "OFFLINE") rebuffer = 1;
  rebuffer = Math.min(1, rebuffer + glitch);
  if (rebuffer > 0.05 && egressDemand > capTotal && s.tick % 3 === 0) emit(s, `CDN capacity exceeded: ${egressDemand.toFixed(0)} Tbps demanded vs ${capTotal.toFixed(0)} Tbps available → ${Math.round(rebuffer * 100)}% of viewers rebuffering`, "bad");
  if (maxRung !== c.cap && s.tick % 4 === 0) emit(s, `Auto-degrade trimmed the ladder to ${maxRung}p max (top rungs removed from the manifest) to stay within CDN capacity`, "warn");
  s.now = { watching, joinsDemand, authLoad, joinFail, egress: egressDemand, capTotal, rebuffer, originReq, originCap, bitrate, status, objects, silent, fallback, mix, maxRung };
  s.stats.peak = Math.max(s.stats.peak, s.viewers);
  s.stats.maxRebuffer = Math.max(s.stats.maxRebuffer, rebuffer);
  s.stats.totalJoinFail += joinFail;
  s.hist.push({ v: s.viewers, rb: rebuffer, jf: joinFail }); if (s.hist.length > 70) s.hist.shift();
}

function killPrimary(s: LState) {
  s.cfg.primaryUp = false; s.stats.failovers++;
  emit(s, s.cfg.backup ? "Primary encoder FAILED → origin switched to the timestamp-aligned backup pipeline; players don't notice" : "Primary encoder FAILED and there is no backup pipeline → STREAM OFFLINE for everyone", s.cfg.backup ? "warn" : "bad");
}

const SCN: (Scenario & { setup: (s: LState) => void })[] = [
  { id: "normal", tag: "basics", title: "Steady first innings", watch: "8M viewers watching smoothly: low join load, egress well within CDN capacity, the origin protected by the shield.", lesson: "Steady state is easy; the design is judged by the spikes.", setup: () => {} },
  { id: "toss-unprepared", tag: "failure", title: "Toss surge, unprepared join path", watch: "At t3 the toss pulls the audience from 4M to 22M in about 20 seconds. Entitlement/DRM is sized for normal load, autoscaling lags a minute, and clients retry instantly: join failures snowball into a retry storm.", lesson: "Video scales through CDNs; the join path (auth, entitlement, DRM, config) is what falls over first.", setup: (s) => { s.viewers = 4; s.target = 4; s.script.push({ at: 3, run: (x) => surge(x, 22, "Toss") }); } },
  { id: "toss-prepared", tag: "scale", title: "Same surge, prepared", watch: "Join services were pre-scaled from the forecast, entitlements are cached as signed tokens, clients back off with jitter and chat/recommendations are shed: almost no failed joins.", lesson: "Pre-scale from forecasts, make joins cheap and cacheable, jitter retries, shed non-essential features.", setup: (s) => { s.viewers = 4; s.target = 4; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.cfg.shed = true; s.script.push({ at: 3, run: (x) => surge(x, 22, "Toss") }); } },
  { id: "wicket-single", tag: "failure", title: "Last-over spike on a single CDN", watch: "A wicket in the final over pushes 18M → 30M viewers. One CDN (32 Tbps) can't carry 30M × 2.2 Mbps, so most viewers rebuffer.", lesson: "At this scale no single CDN has the capacity. Multi-CDN is a requirement, not an optimization.", setup: (s) => { s.viewers = 18; s.target = 18; s.cfg.multiCdn = false; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.script.push({ at: 4, run: (x) => surge(x, 30, "WICKET in the last over") }); } },
  { id: "wicket-multi", tag: "scale", title: "Same spike with multi-CDN steering", watch: "CDN B and ISP caches absorb the overflow: capacity rises to 58 Tbps and rebuffering drops sharply, though peak demand still slightly exceeds it.", lesson: "Steer by real-time capacity and QoE across CDNs; keep per-region headroom.", setup: (s) => { s.viewers = 18; s.target = 18; s.cfg.multiCdn = true; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.script.push({ at: 4, run: (x) => surge(x, 30, "WICKET in the last over") }); } },
  { id: "degrade", tag: "scale", title: "Graceful degradation: trim the top of the ladder", watch: "Same spike with auto-degrade on. As demand nears capacity, 4K, 2K, 1080p and then 720p are removed from the manifest, so average bitrate drops but rebuffering disappears. Watch the Quality ladder panel.", lesson: "Lower quality for everyone beats stalls for millions. Have the lever ready before the match.", setup: (s) => { s.viewers = 18; s.target = 18; s.cfg.multiCdn = true; s.cfg.autoDegrade = true; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.script.push({ at: 4, run: (x) => surge(x, 32, "WICKET in the last over") }); } },
  { id: "herd", tag: "failure", title: "New-segment thundering herd (no origin shield)", watch: "The shield tier is off: every new segment of every rendition is requested by ~300 edge PoPs at once. The origin saturates and segments arrive late everywhere.", lesson: "Origin shields + request collapsing turn N edge misses into one origin fetch per segment.", setup: (s) => { s.cfg.shield = false; s.viewers = 12; s.target = 12; s.script.push({ at: 12, run: (x) => { x.cfg.shield = true; emit(x, "Origin shield + request collapsing enabled", "ok"); } }); } },
  { id: "low-latency", tag: "gotcha", title: "Low latency multiplies requests", watch: "Switching to 2-second segments cuts latency from ~20 s to ~8 s but triples segment requests. With the shield off, the origin falls over; with it on (from t12), it holds.", lesson: "Latency is a trade-off against request volume and buffer safety. Only go LL-HLS where it pays (betting, second screen).", setup: (s) => { s.cfg.segDur = 2; s.cfg.shield = false; s.viewers = 12; s.target = 12; s.script.push({ at: 12, run: (x) => { x.cfg.shield = true; emit(x, "Origin shield enabled", "ok"); } }); } },
  { id: "encoder-backup", tag: "durability", title: "Primary encoder dies, backup takes over", watch: "At t6 the primary encoder fails. The origin switches to the timestamp-aligned backup pipeline in another region: no rebuffering spike.", lesson: "Run two complete contribution + encoding paths in different regions, producing identical segments.", setup: (s) => { s.viewers = 15; s.target = 15; s.script.push({ at: 6, run: killPrimary }); } },
  { id: "encoder-none", tag: "durability", title: "Encoder failure without a backup", watch: "Same failure with a single pipeline: the stream goes OFFLINE for everyone until it's restored at t14.", lesson: "A single encoder is a single point of failure for the whole event.", setup: (s) => { s.viewers = 15; s.target = 15; s.cfg.backup = false; s.script.push({ at: 6, run: killPrimary }); s.script.push({ at: 14, run: (x) => { x.cfg.primaryUp = true; emit(x, "Primary encoder restored", "ok"); } }); } },
  { id: "rain", tag: "gotcha", title: "Rain delay → reconnect storm", watch: "Viewers drift away during a rain delay (t3), then 24M reconnect the instant play resumes (t10). Instant retries swamp the join path; at t18 jittered backoff is enabled for the next wave.", lesson: "Synchronized reconnects are a spike you schedule yourself: show a slate, stagger reconnects, honour Retry-After.", setup: (s) => { s.viewers = 20; s.target = 20; s.cfg.autoscale = false; s.script.push({ at: 3, run: (x) => surge(x, 6, "Rain delay") }); s.script.push({ at: 10, run: (x) => surge(x, 24, "Play resumes") }); s.script.push({ at: 18, run: (x) => { x.cfg.jitter = true; x.cfg.tokenCache = true; emit(x, "Clients updated: jittered backoff + cached entitlements", "ok"); } }); } },
  { id: "audio-muxed", tag: "gotcha", title: "Muxed audio × 8 languages", watch: "Audio is muxed into every video rendition for 8 commentary languages with low-latency segments: 48 objects per segment instead of 14. Shields can't keep up and segments arrive late. At t12 packaging switches to demuxed audio tracks and the origin recovers.", lesson: "Package commentary as separate audio renditions (EXT-X-MEDIA / DASH AdaptationSets): 6 + N objects, not 6 × N.", setup: (s) => { s.viewers = 14; s.target = 14; s.cfg.languages = 8; s.cfg.muxed = true; s.cfg.segDur = 2; s.script.push({ at: 12, run: (x) => { x.cfg.muxed = false; emit(x, "Repackaged with demuxed audio tracks", "ok"); } }); } },
  { id: "audio-switch", tag: "gotcha", title: "Commentary-switch surge", watch: "A star commentator goes on air in Hindi and 5M viewers switch language at once (t4–t7). With muxed packaging every switch refetches video and stalls; from t10 the same surge with demuxed audio barely registers.", lesson: "Demuxed audio makes language switching an audio-only swap: no video refetch, no rebuffer.", setup: (s) => { s.viewers = 16; s.target = 16; s.cfg.muxed = true; s.script.push({ at: 4, run: (x) => { x.cfg.switching = 5; } }); s.script.push({ at: 8, run: (x) => { x.cfg.switching = 0; x.cfg.muxed = false; emit(x, "Switched to demuxed audio", "ok"); } }); s.script.push({ at: 10, run: (x) => { x.cfg.switching = 5; } }); s.script.push({ at: 14, run: (x) => { x.cfg.switching = 0; } }); } },
  { id: "audio-down", tag: "failure", title: "Tamil commentary feed drops (no fallback)", watch: "At t5 the Tamil booth's feed dies. Without a fallback, Tamil viewers hear silence and steadily leave the stream ('no commentary' and viewers both move).", lesson: "Monitor every audio track; a silent stream loses viewers almost as fast as a frozen one.", setup: (s) => { s.viewers = 20; s.target = 20; s.cfg.audioFallback = false; s.script.push({ at: 5, run: (x) => { x.cfg.downLang = "Tamil"; emit(x, "Tamil commentary feed LOST", "bad"); } }); s.script.push({ at: 16, run: (x) => { x.cfg.downLang = null; emit(x, "Tamil feed restored", "ok"); } }); } },
  { id: "audio-fallback", tag: "durability", title: "Same failure with audio fallback", watch: "The packager substitutes stadium sound (or the default language) on the Tamil track. Viewers keep watching; nobody leaves.", lesson: "Fail over per track: substitute natural sound or a default language automatically and restore when the feed returns.", setup: (s) => { s.viewers = 20; s.target = 20; s.cfg.audioFallback = true; s.script.push({ at: 5, run: (x) => { x.cfg.downLang = "Tamil"; emit(x, "Tamil commentary feed LOST → stadium sound substituted", "warn"); } }); s.script.push({ at: 16, run: (x) => { x.cfg.downLang = null; emit(x, "Tamil feed restored", "ok"); } }); } },
  { id: "ladder", tag: "basics", title: "Quality ladder 240p → 4K", watch: "All seven rungs are live. Each viewer gets the highest rung their bandwidth, device, subscription and DRM level allow: most phones sit at 480p–720p, premium TVs on good links reach 4K. See the Quality ladder panel.", lesson: "ABR serves one ladder to very different viewers; the mix of rungs drives egress, not the top rung alone.", setup: (s) => { s.viewers = 12; s.target = 12; } },
  { id: "4k-everyone", tag: "failure", title: "Full HD and 4K for everyone at peak", watch: "Home Wi-Fi at night (good networks), no premium gating, H.264 only: 19M viewers pull 4+ Mbps on average and blow past 58 Tbps. At t10, Full HD+ is limited to premium and 2K/4K switch to HEVC/AV1: egress fits again.", lesson: "Top rungs are the expensive ones: one 4K viewer costs as much as ~6 at 720p. Gate them by tier and serve them with efficient codecs.", setup: (s) => { s.viewers = 19; s.target = 19; s.cfg.network = "good"; s.cfg.premiumGate = false; s.cfg.efficientCodec = false; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.script.push({ at: 10, run: (x) => { x.cfg.premiumGate = true; x.cfg.efficientCodec = true; emit(x, "Full HD+ limited to premium; 2K/4K served as HEVC/AV1", "ok"); } }); } },
  { id: "no-low-rung", tag: "gotcha", title: "Ladder without low rungs (starts at 480p)", watch: "240p and 360p were dropped to save encoding. Viewers on weak 2G/3G-class links can't sustain even 480p and stall constantly; a quarter of the audience rebuffers while the CDN is half empty.", lesson: "Always keep a very low rung (and an audio-only fallback). The bottom of the ladder decides who can watch at all.", setup: (s) => { s.viewers = 12; s.target = 12; s.cfg.rungs = { ...ALL_RUNGS(), 240: false, 360: false }; } },
  { id: "congestion", tag: "scale", title: "Evening network congestion", watch: "Mobile networks congest at peak hours (bandwidth ×0.4). ABR moves most viewers down to 240p–480p and egress falls, which is ABR doing its job. The weakest ~10% still stall even at 240p.", lesson: "Congestion is handled per viewer by ABR; plan an even lower rung (144p / audio-only) for the long tail of bad links.", setup: (s) => { s.viewers = 16; s.target = 16; s.cfg.network = "congested"; } },
  { id: "oscillation", tag: "gotcha", title: "ABR oscillation on fluctuating mobile links", watch: "Bandwidth wobbles every few seconds. With naive throughput-based switching, viewers near a rung boundary flip up and down, draining buffers and stalling. At t10 buffer-based ABR with hysteresis is enabled and the flapping stops.", lesson: "Use buffer-based / hybrid ABR (e.g. BOLA) with hysteresis: switch up slowly, down quickly, and never on a single sample.", setup: (s) => { s.viewers = 12; s.target = 12; s.cfg.fluctuating = true; s.cfg.hysteresis = false; s.script.push({ at: 10, run: (x) => { x.cfg.hysteresis = true; emit(x, "Player update: buffer-based ABR with hysteresis", "ok"); } }); } },
  { id: "drm", tag: "gotcha", title: "DRM security level caps HD", watch: "Studio rules require hardware DRM (Widevine L1 / FairPlay) for HD and above. Devices with only software DRM (L3, ~20%) are capped at 480p no matter how fast their connection is.", lesson: "Rights and DRM levels are part of the ladder: expect 'why is my phone stuck at 480p' tickets, and surface it in the UI.", setup: (s) => { s.viewers = 12; s.target = 12; s.cfg.network = "good"; s.cfg.drmL1 = true; } },
  { id: "codec-copies", tag: "gotcha", title: "Efficient codecs cost extra encodes", watch: "Serving 2K/4K in HEVC/AV1 cuts top-rung egress ~40%, but devices without those decoders still need H.264 copies: more objects per segment and much higher transcode load. Toggle 'HEVC/AV1 for 2K/4K' and compare.", lesson: "Codec choice trades CDN cost for encoding cost and complexity; for one-off live events, CDN savings usually win at the top rungs only.", setup: (s) => { s.viewers = 12; s.target = 12; s.cfg.network = "good"; s.cfg.efficientCodec = true; } },
  { id: "region", tag: "failure", title: "Regional CDN outage at peak", watch: "At t5 a large region of CDN A goes dark (−40% capacity) with 26M watching. Steering shifts load to CDN B and ISP caches; auto-degrade trims bitrate to cover the remaining gap.", lesson: "Plan headroom per region and per CDN, and rehearse steering changes before match day.", setup: (s) => { s.viewers = 26; s.target = 26; s.cfg.autoDegrade = true; s.cfg.preScale = true; s.cfg.tokenCache = true; s.cfg.jitter = true; s.script.push({ at: 5, run: (x) => { x.cfg.regionOutage = true; emit(x, "CDN A regional outage: −40% capacity", "bad"); } }); } },
];

export function LiveStreamPlayground() {
  const ref = useRef<LState>(init());
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [active, setActive] = useState<string | null>(null);
  const s = ref.current;
  const act = (fn: (s: LState) => void) => { fn(ref.current); force(); };
  useTicker(running, speed, () => act(step));
  const load = (id: string) => { const n = init(); SCN.find((x) => x.id === id)!.setup(n); ref.current = n; setActive(id); setRunning(true); force(); };
  const n = s.now;
  const latency = s.cfg.segDur * 3 + 2;
  const metrics: Metric[] = [
    { label: "viewers (M)", value: s.viewers.toFixed(1) },
    { label: "unable to join (M)", value: s.unableToJoin.toFixed(1), tone: s.unableToJoin > 0.3 ? "bad" : "ok" },
    { label: "join load / capacity", value: `${n.authLoad.toFixed(1)} / ${s.authCap.toFixed(1)}`, tone: n.authLoad > s.authCap ? "bad" : undefined },
    { label: "egress / CDN capacity", value: `${n.egress.toFixed(0)} / ${n.capTotal.toFixed(0)} Tbps`, tone: n.egress > n.capTotal ? "bad" : undefined },
    { label: "rebuffering", value: `${Math.round(n.rebuffer * 100)}%`, tone: n.rebuffer > 0.05 ? "bad" : "ok" },
    { label: "avg bitrate", value: `${n.bitrate.toFixed(2)} Mbps`, tone: n.bitrate < 1.5 ? "accent" : undefined },
    { label: "Full HD+ share / 4K viewers", value: `${Math.round(n.mix.hdPlus * 100)}% / ${(n.watching * (n.mix.share[2160] ?? 0)).toFixed(1)}M` },
    { label: "top rung served", value: `${n.maxRung}p`, tone: n.maxRung < s.cfg.cap ? "accent" : undefined },
    { label: "transcode load", value: `${Math.round(RUNGS.filter((r) => s.cfg.rungs[r.id]).reduce((a, r) => a + r.cost * (s.cfg.efficientCodec && r.id >= 1440 ? 3.5 : 1), 0))} units` },
    { label: "origin fetches / cap", value: `${Math.round(n.originReq)} / ${n.originCap}`, tone: n.originReq > n.originCap ? "bad" : undefined },
    { label: "latency (est.)", value: `~${latency} s` },
    { label: "stream", value: n.status, tone: n.status === "OFFLINE" ? "bad" : n.status === "live" ? "ok" : "accent" },
    { label: "peak / worst rebuffer", value: `${s.stats.peak.toFixed(0)}M / ${Math.round(s.stats.maxRebuffer * 100)}%` },
    { label: "objects per segment", value: `${n.objects} (${s.cfg.muxed ? "muxed" : "demuxed"})`, tone: s.cfg.muxed ? "accent" : undefined },
    { label: "no commentary (M)", value: n.silent.toFixed(1), tone: n.silent > 0 ? "bad" : "ok" },
  ];
  const maxV = Math.max(10, ...s.hist.map((h) => h.v));
  const controls = (
    <>
      <G title="Match events">
        <div className="chips">
          <button className="btn btn-sm" onClick={() => act((x) => surge(x, x.viewers * 2.2, "Toss / first ball"))}>🪙 Toss (×2.2)</button>
          <button className="btn btn-sm" onClick={() => act((x) => surge(x, x.viewers * 1.6, "WICKET"))}>☝ Wicket (×1.6)</button>
          <button className="btn btn-sm" onClick={() => act((x) => surge(x, x.viewers * 1.4, "Last over"))}>🔥 Last over (×1.4)</button>
          <button className="btn btn-sm" onClick={() => act((x) => surge(x, x.viewers * 0.35, "Innings break / rain delay"))}>🌧 Break (×0.35)</button>
        </div>
        <label className="pg-slider">audience target <input type="range" min={1} max={50} value={Math.round(s.target)} onChange={(e) => act((x) => { x.target = +e.target.value; })} /> <b>{Math.round(s.target)}M</b></label>
      </G>
      <G title="Join path">
        <label className="pg-slider">base capacity <input type="range" min={0.5} max={10} step={0.5} value={s.cfg.baseAuthCap} onChange={(e) => act((x) => { x.cfg.baseAuthCap = +e.target.value; x.authCap = Math.max(x.authCap, x.cfg.baseAuthCap); })} /> <b>{s.cfg.baseAuthCap}M/tick</b></label>
        <Toggle on={s.cfg.preScale} label="Pre-scaled from match forecast (×4)" onChange={(v) => act((x) => { x.cfg.preScale = v; })} />
        <Toggle on={s.cfg.autoscale} label="Reactive autoscaling (~1 min lag)" onChange={(v) => act((x) => { x.cfg.autoscale = v; })} />
        <Toggle on={s.cfg.tokenCache} label="Cached entitlement tokens + DRM licenses" onChange={(v) => act((x) => { x.cfg.tokenCache = v; })} />
        <Toggle on={s.cfg.jitter} label="Client backoff + jitter (Retry-After)" onChange={(v) => act((x) => { x.cfg.jitter = v; })} />
        <Toggle on={s.cfg.shed} label="Shed chat / recs / personalized ads" onChange={(v) => act((x) => { x.cfg.shed = v; })} />
      </G>
      <G title="Delivery">
        <Toggle on={s.cfg.multiCdn} label="Multi-CDN steering (+ CDN B / ISP caches)" onChange={(v) => act((x) => { x.cfg.multiCdn = v; })} />
        <label className="pg-slider">CDN A <input type="range" min={10} max={60} value={s.cfg.cdnA} onChange={(e) => act((x) => { x.cfg.cdnA = +e.target.value; })} /> <b>{s.cfg.cdnA} Tbps</b></label>
        <label className="pg-slider">CDN B <input type="range" min={0} max={60} value={s.cfg.cdnB} onChange={(e) => act((x) => { x.cfg.cdnB = +e.target.value; })} /> <b>{s.cfg.cdnB} Tbps</b></label>
        <Toggle on={s.cfg.regionOutage} label="Regional outage on CDN A (−40%)" onChange={(v) => act((x) => { x.cfg.regionOutage = v; })} />
        <Toggle on={s.cfg.autoDegrade} label="Auto-degrade near capacity (trim top rungs)" onChange={(v) => act((x) => { x.cfg.autoDegrade = v; })} />
        <Toggle on={s.cfg.shield} label="Origin shield + request collapsing" onChange={(v) => act((x) => { x.cfg.shield = v; })} />
        <div className="pg-row"><span>segment length</span><Seg value={s.cfg.segDur} options={[[6, "6 s"], [4, "4 s"], [2, "2 s (LL)"]]} onChange={(v) => act((x) => { x.cfg.segDur = v; })} /></div>
      </G>
      <G title="Quality ladder (ABR)">
        <div className="pg-row"><span>max rung</span><Seg value={s.cfg.cap} options={[[2160, "4K"], [1440, "2K"], [1080, "1080"], [720, "720"], [480, "480"]]} onChange={(v) => act((x) => { x.cfg.cap = v; })} /></div>
        <div className="pg-row"><span>viewer networks</span><Seg value={s.cfg.network} options={[["good", "good"], ["average", "average"], ["congested", "congested"]]} onChange={(v) => act((x) => { x.cfg.network = v; })} /></div>
        <Toggle on={s.cfg.premiumGate} label="Full HD and above for premium only" onChange={(v) => act((x) => { x.cfg.premiumGate = v; })} />
        <Toggle on={s.cfg.efficientCodec} label="HEVC/AV1 for 2K/4K (+ H.264 copies)" onChange={(v) => act((x) => { x.cfg.efficientCodec = v; })} />
        <Toggle on={s.cfg.drmL1} label="Require hardware DRM (L1) for HD" onChange={(v) => act((x) => { x.cfg.drmL1 = v; })} />
        <Toggle on={s.cfg.fluctuating} label="Fluctuating mobile bandwidth" onChange={(v) => act((x) => { x.cfg.fluctuating = v; })} />
        <Toggle on={s.cfg.hysteresis} label="Buffer-based ABR with hysteresis" onChange={(v) => act((x) => { x.cfg.hysteresis = v; })} />
        <span className="small muted">Toggle individual rungs in the Quality ladder panel.</span>
      </G>
      <G title="Commentary audio">
        <label className="pg-slider">languages <input type="range" min={1} max={8} value={s.cfg.languages} onChange={(e) => act((x) => { x.cfg.languages = +e.target.value; })} /> <b>{s.cfg.languages}</b></label>
        <div className="pg-row"><span>packaging</span><Seg value={s.cfg.muxed ? "mux" : "demux"} options={[["demux", "demuxed tracks"], ["mux", "muxed"]]} onChange={(v) => act((x) => { x.cfg.muxed = v === "mux"; })} /></div>
        <Toggle on={s.cfg.audioFallback} label="Fallback to stadium sound / default language" onChange={(v) => act((x) => { x.cfg.audioFallback = v; })} />
        <div className="chips">
          {LANGS.slice(0, s.cfg.languages).map(([l]) => (
            <button key={l} className={`chip-btn small ${s.cfg.downLang === l ? "is-active" : ""}`} onClick={() => act((x) => { x.cfg.downLang = x.cfg.downLang === l ? null : l; emit(x, x.cfg.downLang ? `${l} commentary feed LOST` : `${l} feed restored`, x.cfg.downLang ? "bad" : "ok"); })}>
              {s.cfg.downLang === l ? "✕ " : ""}{l}
            </button>
          ))}
        </div>
        <span className="small muted">Click a language to drop / restore its feed.</span>
        <button className="btn btn-sm" onClick={() => act((x) => { x.cfg.switching = x.cfg.switching ? 0 : 5; emit(x, x.cfg.switching ? "5M viewers start switching commentary language" : "Language switching settles", "info"); })}>{s.cfg.switching ? "Stop switch surge" : "🔁 5M switch language"}</button>
      </G>
      <G title="Ingest">
        <Toggle on={s.cfg.backup} label="Backup encoder pipeline (other region)" onChange={(v) => act((x) => { x.cfg.backup = v; })} />
        <button className="btn btn-sm" onClick={() => act((x) => (x.cfg.primaryUp ? killPrimary(x) : (x.cfg.primaryUp = true, emit(x, "Primary encoder restored", "ok"))))}>{s.cfg.primaryUp ? "💥 Fail primary encoder" : "Restore primary encoder"}</button>
      </G>
    </>
  );
  const stages = [
    { n: "Stadium → encoders", v: s.cfg.primaryUp ? "primary ✓" : s.cfg.backup ? "backup ✓" : "OFFLINE", hot: n.status === "OFFLINE" },
    { n: "Origin", v: `${Math.round(n.originReq)} fetches`, hot: n.originReq > n.originCap },
    { n: s.cfg.shield ? "Shield" : "No shield", v: s.cfg.shield ? "collapsing" : "300 PoPs miss", hot: !s.cfg.shield },
    { n: "CDNs", v: `${n.egress.toFixed(0)}/${n.capTotal.toFixed(0)} Tbps`, hot: n.egress > n.capTotal },
    { n: "Join APIs", v: `${n.authLoad.toFixed(1)}/${s.authCap.toFixed(1)}M`, hot: n.authLoad > s.authCap },
    { n: "Viewers", v: `${n.watching.toFixed(1)}M watching`, hot: n.rebuffer > 0.05 },
  ];
  return (
    <Shell name="live-streaming" scenarios={SCN} active={active} onLoad={load} running={running} setRunning={setRunning} speed={speed} setSpeed={setSpeed}
      onStep={() => act(step)} onReset={() => { ref.current = init(); setActive(null); setRunning(false); force(); }}
      tick={s.tick} metrics={metrics} log={s.log} controls={controls}>
      <div className="gw-pipeline">{stages.map((x) => <div key={x.n} className={`gw-stage ${x.hot ? "is-hot" : ""}`}><b>{x.n}</b><span className="small">{x.v}</span></div>)}</div>
      <div className="rd-db">
        <div className="rd-db-head"><b>Concurrent viewers (bars) & rebuffering (red)</b><span className="small muted">1 tick ≈ 10 s</span></div>
        <div className="rd-chart" style={{ height: 140 }}>
          {s.hist.map((h, i) => (
            <span key={i} style={{ height: `${(h.v / maxV) * 100}%`, background: `linear-gradient(to top, var(--bad) ${Math.round(h.rb * 100)}%, ${h.jf > 0.05 ? "#f59e0b" : "var(--accent)"} ${Math.round(h.rb * 100)}%)` }} title={`${h.v.toFixed(1)}M viewers · ${Math.round(h.rb * 100)}% rebuffering · ${h.jf.toFixed(1)}M failed joins`} />
          ))}
        </div>
        <div className="small muted">Bar height = viewers · red fill = share rebuffering · amber = join failures that tick</div>
      </div>
      <div className="rd-db">
        <div className="rd-db-head"><b>Quality ladder</b><span className="small muted">avg {n.bitrate.toFixed(2)} Mbps · top rung served {n.maxRung}p{n.mix.cappedDrm > 0 ? ` · ${Math.round(n.mix.cappedDrm * 100)}% capped by DRM` : ""}</span></div>
        <div className="ls-ladder">
          {[...RUNGS].reverse().map((r) => {
            const on = s.cfg.rungs[r.id];
            const share = n.mix.share[r.id] ?? 0;
            const trimmed = on && r.id > n.maxRung;
            const mbps = (r.kbps / 1000) * (s.cfg.efficientCodec && r.id >= 1440 ? 0.6 : 1);
            return (
              <div key={r.id} className={`ls-rung ${!on ? "is-off" : trimmed ? "is-trimmed" : ""}`}>
                <label className="ls-rung-name"><input type="checkbox" checked={on} onChange={() => act((x) => { x.cfg.rungs = { ...x.cfg.rungs, [r.id]: !on }; emit(x, `${r.label} rung ${on ? "removed from" : "added to"} the ladder`, "info"); })} /> <b>{r.label}</b></label>
                <span className="small muted">{mbps.toFixed(1)} Mbps{s.cfg.efficientCodec && r.id >= 1440 ? " (HEVC/AV1)" : ""}</span>
                <div className="w-bar"><div style={{ width: `${Math.min(100, share * 250)}%`, background: r.id >= 1440 ? "var(--accent-2)" : "var(--accent)" }} /></div>
                <span className="small">{!on ? "off" : trimmed ? "trimmed" : `${(n.watching * share).toFixed(1)}M · ${Math.round(share * 100)}%`}</span>
              </div>
            );
          })}
        </div>
        {n.mix.stalled > 0.01 && <div className="w-warn">{Math.round(n.mix.stalled * 100)}% of viewers can't sustain the lowest available rung and stall.</div>}
      </div>
      <div className="rd-db">
        <div className="rd-db-head"><b>Commentary tracks</b><span className="small muted">{s.cfg.muxed ? `muxed: ${n.objects} files per segment` : `demuxed: ${n.objects - s.cfg.languages} video + ${s.cfg.languages} audio files per segment`}</span></div>
        <div className="ls-langs">
          {LANGS.slice(0, s.cfg.languages).map(([l]) => {
            const share = langShare(s, l);
            const down = s.cfg.downLang === l;
            return (
              <div key={l} className={`ls-lang ${down ? (s.cfg.audioFallback ? "is-fallback" : "is-down") : ""}`}>
                <div className="ls-lang-head"><b>{l}</b><span className="small">{(n.watching * share).toFixed(1)}M</span></div>
                <div className="w-bar"><div style={{ width: `${share * 100 / 0.44}%`, background: down ? (s.cfg.audioFallback ? "#f59e0b" : "var(--bad)") : "var(--accent)" }} /></div>
                <span className="small muted">{down ? (s.cfg.audioFallback ? "stadium sound (fallback)" : "SILENT") : `${Math.round(share * 100)}% of viewers`}</span>
              </div>
            );
          })}
        </div>
      </div>
    </Shell>
  );
}
