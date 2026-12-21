/**
 * Sanity checks for every registered explainer video:  npm run check:videos
 * - no duplicate actor ids inside a scene (React keys: duplicates leave stale actors on later scenes)
 * - boxes, chips, code and arrows stay on the stage and above SAFE_H (the caption band)
 * - subtitle times increase and end before the scene does
 */
import { SAFE_H, STAGE_W } from '../components/explainers/engine';
import { EXPLAINERS } from '../components/explainers/registry';

let bad = 0;
const report = (msg: string) => {
  console.log(msg);
  bad++;
};
for (const [id, entry] of Object.entries(EXPLAINERS)) {
  const spec = (await entry.load()).default;
  for (const s of spec.scenes) {
    const seen = new Set<string>();
    for (const a of s.actors) {
      if (seen.has(a.id)) report(`${id}/${s.id}: duplicate actor id "${a.id}"`);
      seen.add(a.id);
      const bottom = a.kind === 'arrow' ? Math.max(a.y ?? 0, a.y2 ?? 0) : (a.y ?? 0) + (a.h ?? 0);
      const right = a.kind === 'arrow' ? Math.max(a.x ?? 0, a.x2 ?? 0) : (a.x ?? 0) + (a.w ?? 0);
      if (bottom > SAFE_H) report(`${id}/${s.id}: "${a.id}" reaches y=${bottom}, below the caption line (${SAFE_H})`);
      if (right > STAGE_W) report(`${id}/${s.id}: "${a.id}" reaches x=${right}, off the stage`);
    }
    const ts = s.say.map(([t]) => t);
    if (ts.some((t, i) => i > 0 && t <= ts[i - 1])) report(`${id}/${s.id}: subtitle times are not increasing`);
    if (ts.length && ts[ts.length - 1] >= s.dur) report(`${id}/${s.id}: last subtitle starts at or after the scene ends`);
  }
}
console.log(bad ? `${bad} problem(s)` : `all ${Object.keys(EXPLAINERS).length} videos clean`);
process.exit(bad ? 1 : 0);
