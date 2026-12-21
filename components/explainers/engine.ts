/*
 * Animated explainers: a tiny, deterministic keyframe engine.
 *
 * A video is a list of scenes. Each scene has actors (boxes, chips, text, arrows, code…) on a
 * 1280×720 stage, keyframes that move them, and captions. Rendering a frame is a pure function of
 * time, so the in-app player and the MP4 exporter (which seeks frame by frame) show the same thing.
 */

export const STAGE_W = 1280;
export const STAGE_H = 720;
/** keep content above this line: the bottom band is reserved for burned-in captions */
export const SAFE_H = 600;

export type Tone = 'none' | 'ok' | 'bad' | 'warn' | 'info' | 'java' | 'spring' | 'a' | 'b' | 'c' | 'd' | 'ghost';
export type Ease = 'io' | 'out' | 'lin' | 'back';

/** numeric properties are interpolated between keyframes */
export interface NumProps {
  x: number;
  y: number;
  w: number;
  h: number;
  /** opacity 0..1 */
  o: number;
  /** scale */
  s: number;
  /** rotation in degrees */
  r: number;
  /** font size in stage px */
  size: number;
  /** arrows: end point, and how much of the line is drawn (0..1) */
  x2: number;
  y2: number;
  draw: number;
}

/** discrete properties switch at their keyframe */
export interface StepProps {
  text: string;
  sub: string;
  tone: Tone;
  /** pulsing outline to draw the eye */
  glow: boolean;
  /** strike-through (lost / rejected) */
  strike: boolean;
  /** code: highlighted line index (-1 = none) */
  hl: number;
  /** small badge in the top-right corner (🔒, ✓, CAS…) */
  badge: string;
}

export type Props = NumProps & StepProps;
export type ActorKind = 'box' | 'chip' | 'text' | 'emoji' | 'arrow' | 'code' | 'panel';

export interface Keyframe extends Partial<Props> {
  t: number;
  e?: Ease;
  /** the transition into this keyframe starts at this time (default: the previous keyframe) */
  from?: number;
}

export interface Actor extends Partial<Props> {
  id: string;
  kind: ActorKind;
  /** text alignment for text actors */
  align?: 'left' | 'center' | 'right';
  weight?: number;
  mono?: boolean;
  /** draw order; higher is on top (default by kind) */
  z?: number;
  keys?: Keyframe[];
}

export interface Scene {
  id: string;
  /** chapter title shown on the scrub bar and chapter list */
  title: string;
  /** seconds */
  dur: number;
  actors: Actor[];
  /** captions: [time in scene, text] */
  say: [number, string][];
}

export interface ExplainerSpec {
  slug: string;
  title: string;
  subtitle: string;
  scenes: Scene[];
}

const NUM_KEYS: (keyof NumProps)[] = ['x', 'y', 'w', 'h', 'o', 's', 'r', 'size', 'x2', 'y2', 'draw'];
const STEP_KEYS: (keyof StepProps)[] = ['text', 'sub', 'tone', 'glow', 'strike', 'hl', 'badge'];

const DEFAULTS: Props = {
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  o: 1,
  s: 1,
  r: 0,
  size: 30,
  x2: 0,
  y2: 0,
  draw: 1,
  text: '',
  sub: '',
  tone: 'none',
  glow: false,
  strike: false,
  hl: -1,
  badge: '',
};

function ease(k: number, e: Ease = 'io'): number {
  const p = Math.min(1, Math.max(0, k));
  switch (e) {
    case 'lin':
      return p;
    case 'out':
      return 1 - Math.pow(1 - p, 3);
    case 'back': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
    }
    default:
      return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  }
}

/** The actor's properties at time t (seconds since the scene started). */
export function sample(a: Actor, t: number): Props {
  const out: Props = { ...DEFAULTS, ...pick(a) };
  const keys = a.keys ?? [];
  for (const p of NUM_KEYS) {
    let prevT = 0;
    let prevV = out[p];
    for (const k of keys) {
      const v = k[p];
      if (v === undefined) continue;
      if (t >= k.t) {
        prevT = k.t;
        prevV = v;
        continue;
      }
      // t is before this keyframe: hold until the transition starts, then interpolate
      const start = Math.max(prevT, k.from ?? prevT);
      const span = k.t - start;
      const f = t < start ? 0 : span <= 0 ? 1 : ease((t - start) / span, k.e);
      out[p] = prevV + (v - prevV) * f;
      prevV = NaN;
      break;
    }
    if (!Number.isNaN(prevV)) out[p] = prevV;
  }
  for (const p of STEP_KEYS) {
    let best = -Infinity;
    for (const k of keys) {
      if (k.t > t || k[p] === undefined || k.t < best) continue;
      best = k.t;
      (out as unknown as Record<string, unknown>)[p] = k[p];
    }
  }
  return out;
}

function pick(a: Actor): Partial<Props> {
  const o: Partial<Props> = {};
  for (const p of [...NUM_KEYS, ...STEP_KEYS]) if (a[p] !== undefined) (o as Record<string, unknown>)[p] = a[p];
  return o;
}

/* ---------------- timeline helpers ---------------- */

/**
 * The whole video plays this much faster than the times written in the scripts
 * (scripts stay readable in round numbers; viewers asked for a brisker pace).
 */
export const PACE = 1.25;

/** without a recorded voice: give each subtitle enough time to be read */
const WORDS_PER_SEC = 3;
const READ_PAD = 0.6;
export const readingTime = (text: string) => text.replace(/\*|`/g, '').trim().split(/\s+/).length / WORDS_PER_SEC + READ_PAD;
/** with a recorded voice: the line's audio plus a short breath before the next one */
const VOICE_GAP = 0.3;

/**
 * A pre-generated voice-over (scripts/voice-explainer.mts): one audio file for the whole video and the
 * spoken length of every subtitle, in order. The timeline is built around these lengths, so the
 * voice, the subtitles and the animation stay in sync in the player and in the exported MP4.
 */
export interface VoiceTrack {
  src: string;
  voice: string;
  lines: { text: string; dur: number }[];
}

/** every subtitle in playback order */
export const scriptLines = (spec: ExplainerSpec): string[] => spec.scenes.flatMap((s) => s.say.map(([, text]) => text));

/**
 * Scripts are written in "authored" time. Each subtitle gets the longer of its authored slot (sped up
 * by PACE) and the time needed to say or read it; if it needs longer, the scene holds on its last
 * frame before the next subtitle. A warp maps real playback time back to authored time.
 */
interface Seg {
  /** authored start, real start, authored length, real length */
  a: number;
  r: number;
  la: number;
  lr: number;
}
export interface Warp {
  segs: Seg[];
  /** real duration of the scene */
  dur: number;
}

function warpScene(s: Scene, need: (line: string, at: number) => number): Warp {
  const cuts = [0, ...s.say.map(([t]) => t).filter((t) => t > 0), s.dur];
  const segs: Seg[] = [];
  let r = 0;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k];
    const la = cuts[k + 1] - a;
    const line = s.say.find(([t]) => t === a)?.[1];
    const lr = Math.max(la / PACE, line ? need(line, a) : 0);
    segs.push({ a, r, la, lr });
    r += lr;
  }
  return { segs, dur: r };
}

/** real time within a scene → authored time (holds at the end of a segment while text is said/read) */
export function authored(w: Warp, real: number): number {
  let seg = w.segs[0];
  for (const g of w.segs) if (real >= g.r) seg = g;
  return seg.a + Math.min((real - seg.r) * PACE, seg.la);
}

export interface Timeline {
  spec: ExplainerSpec;
  /** real start time of each scene */
  starts: number[];
  warps: Warp[];
  duration: number;
  /** the voice track, if one was given and still matches the script word for word */
  voice?: VoiceTrack;
}

export function timeline(spec: ExplainerSpec, voice?: VoiceTrack): Timeline {
  const lines = scriptLines(spec);
  const track = voice && voice.lines.length === lines.length && voice.lines.every((l, i) => l.text === lines[i]) ? voice : undefined;
  if (voice && !track && typeof console !== 'undefined') console.warn(`[explainer] voice-over for "${spec.slug}" is out of date with its script; re-run scripts/voice-explainer.mts`);
  const starts: number[] = [];
  const warps: Warp[] = [];
  let acc = 0;
  let li = 0;
  for (const s of spec.scenes) {
    // keyframes must be in time order for sample(); sort once here
    for (const a of s.actors) a.keys?.sort((p, q) => p.t - q.t);
    const base = li;
    const w = warpScene(s, (line, at) => {
      if (!track) return readingTime(line);
      return track.lines[base + s.say.findIndex(([t]) => t === at)].dur + VOICE_GAP;
    });
    li += s.say.length;
    starts.push(acc);
    warps.push(w);
    acc += w.dur;
  }
  return { spec, starts, warps, duration: acc, voice: track };
}

/** which scene is playing at real time t, the real time inside it, and the authored time to draw */
export function locate(tl: Timeline, t: number): { index: number; local: number; frame: number } {
  const tt = Math.min(Math.max(0, t), tl.duration - 1e-6);
  let i = tl.starts.length - 1;
  while (i > 0 && tl.starts[i] > tt) i--;
  const local = tt - tl.starts[i];
  return { index: i, local, frame: authored(tl.warps[i], local) };
}

/** caption showing at an authored time */
export function captionAt(scene: Scene, frame: number): string {
  let text = '';
  for (const [at, s] of scene.say) if (at <= frame) text = s;
  return text;
}

/** Every caption with real start/end times (voice-over sync, SRT export, transcript). */
export function allCaptions(tl: Timeline): { from: number; to: number; text: string }[] {
  const out: { from: number; to: number; text: string }[] = [];
  tl.spec.scenes.forEach((s, i) => {
    const base = tl.starts[i];
    const w = tl.warps[i];
    for (const g of w.segs) {
      const line = s.say.find(([t]) => t === g.a);
      if (line) out.push({ from: base + g.r, to: base + g.r + g.lr, text: line[1] });
    }
  });
  return out;
}

/* ---------------- authoring helpers ---------------- */

/** fade (and optionally pop) an actor in at time `at` */
export const enter = (at: number, d = 0.45): Keyframe[] => [
  { t: 0, o: 0, s: 0.92 },
  { t: at, o: 0, s: 0.92 },
  { t: at + d, o: 1, s: 1, e: 'out' },
];
/** fade out at time `at` */
export const exit = (at: number, d = 0.4): Keyframe[] => [{ t: at + d, from: at, o: 0 }];
/** move to (x, y) between `at` and `at + d` */
export const move = (at: number, x: number, y: number, d = 0.8, e: Ease = 'io'): Keyframe[] => [{ t: at + d, from: at, x, y, e }];
/** set step props at a moment */
export const at = (t: number, p: Partial<Props>): Keyframe => ({ t, ...p });
