import { enter, type Actor, type ExplainerSpec, type Keyframe, type Tone } from "./engine";

/*
 * Shared builders for explainer scripts. Every video draws on the same 1280×720 stage, so these keep
 * sizes and spacing consistent: boxes, chips, text, emoji, arrows, code, panels and a recap list.
 * Keep content above y = 600 (SAFE_H): the bottom band is reserved for captions.
 */

export type Scene = ExplainerSpec["scenes"][number];

export const box = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "box",
  x,
  y,
  w,
  h,
  text,
  size: 30,
  ...extra,
});

export const chip = (id: string, x: number, y: number, w: number, text: string, tone: Tone, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "chip",
  x,
  y,
  w,
  h: 52,
  text,
  tone,
  size: 26,
  ...extra,
});

export const txt = (id: string, x: number, y: number, w: number, text: string, size = 30, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "text",
  x,
  y,
  w,
  text,
  size,
  align: "center",
  ...extra,
});

/** left-aligned paragraph */
export const para = (id: string, x: number, y: number, w: number, text: string, size = 28, extra: Partial<Actor> = {}): Actor =>
  txt(id, x, y, w, text, size, { align: "left", ...extra });

export const emo = (id: string, x: number, y: number, text: string, size = 72, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "emoji",
  x,
  y,
  w: size * 1.6,
  text,
  size,
  ...extra,
});

export const arrow = (id: string, x: number, y: number, x2: number, y2: number, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "arrow",
  x,
  y,
  x2,
  y2,
  size: 26,
  ...extra,
});

export const code = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "code",
  x,
  y,
  w,
  h,
  text,
  size: 26,
  ...extra,
});

export const panel = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<Actor> = {}): Actor => ({
  id,
  kind: "panel",
  x,
  y,
  w,
  h,
  text,
  ...extra,
});

/** draw an arrow from nothing to full length */
export const drawIn = (t: number, d = 0.7): Keyframe[] => [
  { t: 0, draw: 0, o: 0 },
  { t, draw: 0 },
  { t: t + 0.12, from: t, o: 1 },
  { t: t + d, draw: 1, e: "out" },
];

/** fade back in (after an exit) between `at` and `at + d` */
export const reenter = (at: number, d = 0.45): Keyframe[] => [{ t: at + d, from: at, o: 1, s: 1, e: "out" }];

/** title card: big two-line title, a ghost subtitle and a row of emoji */
export function introScene(title: string, tagline: string, sub: string, emojis: string, say: [number, string][], dur = 10): Scene {
  return {
    id: "intro",
    title,
    dur,
    actors: [
      txt("t", 140, 170, 1000, `${title}\n**${tagline}**`, 66, { weight: 800, keys: enter(0.3, 0.6) }),
      txt("s", 140, 370, 1000, sub, 30, { tone: "ghost", keys: enter(1.4) }),
      emo("e", 440, 440, emojis, 56, { w: 400, keys: enter(2.3) }),
    ],
    say,
  };
}

/**
 * Recap list: one ✓ line per point, each appearing as it is said. `lines[k]` is shown, `spoken[k]` is
 * the caption; the scene opens with "To recap." and closes with `outro`.
 */
export function recapScene(lines: string[], spoken: string[], outro: string, gap = 4.2): Scene {
  const times = lines.map((_, k) => 2 + k * gap);
  const end = 2 + lines.length * gap;
  return {
    id: "recap",
    title: "Recap",
    dur: end + 6,
    actors: lines.map((line, k) => para(`r${k}`, 110, 100 + k * 84, 1060, `✓  ${line}`, 28, { keys: enter(times[k]) })),
    say: [[0.3, "To recap."], ...spoken.map((s, k): [number, string] => [times[k], s]), [end + 1, outro]],
  };
}
