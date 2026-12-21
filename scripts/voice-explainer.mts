/**
 * Generate a natural-sounding voice-over for an animated explainer.
 *
 *   npm run voice:video <lesson-slug> [--voice af_heart] [--speed 1.0]
 *
 * 1. Every subtitle in the script is spoken by Kokoro, a neural TTS model (scripts/kokoro_tts.py).
 * 2. The clip lengths are saved to components/explainers/voice/<slug>.json. The engine builds the timeline
 *    around them, so each subtitle stays on screen exactly while it is being said.
 * 3. The clips are laid out on that timeline as one track: public/explainers/<slug>/voice.mp3
 *    (played by the lesson video player).
 *
 * Re-run this whenever a subtitle changes: the player ignores a voice file that no longer matches
 * its script word for word. Voices: af_heart, af_bella, am_michael, am_fenrir (US); bf_emma, bm_george (UK).
 * Needs Python with kokoro-onnx + soundfile (see scripts/kokoro_tts.py); set KOKORO_PYTHON / KOKORO_DIR if not default.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { allCaptions, scriptLines, timeline, type VoiceTrack } from '../components/explainers/engine';
import { EXPLAINERS } from '../components/explainers/registry';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const entry = slug ? EXPLAINERS[slug] : undefined;
if (!slug || !entry) {
  console.error(`usage: npm run voice:video <slug> [--voice af_heart] [--speed 1.0]\nknown: ${Object.keys(EXPLAINERS).join(', ')}`);
  process.exit(1);
}
const VOICE = opt('voice', 'af_heart');
const SPEED = opt('speed', '1.0');
const PY = process.env.KOKORO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

/** Subtitles are written for reading; this rewrites code and symbols so they sound right spoken. */
export function toSpeech(text: string): string {
  const rules: [RegExp, string][] = [
    [/`put\(key, value\)`/g, 'put key, value'],
    [/`get\(key\)`/g, 'get key'],
    [/`get\("(\w+)"\)`/g, 'get $1'],
    [/`Map\.copyOf`/g, 'Map dot copy of'],
    [/Integer::sum/g, 'Integer sum'],
    [/(\w)\(\)/g, '$1'],
    [/`next\+\+`/g, 'next plus plus'],
    [/\+\+/g, ' plus plus'],
    [/\bCAS\b/g, 'C A S'],
    [/\bCDN\b/g, 'C D N'],
    [/\bAPI\b/g, 'A P I'],
    [/\bIP\b/g, 'I P'],
    [/\bIDs\b/g, 'I Dees'],
    [/\bID\b/g, 'I D'],
    [/\bURLs\b/g, 'U R Ls'],
    [/\bURL\b/g, 'U R L'],
    [/\bKV\b/g, 'key value'],
    [/\b302\b/g, 'three oh two'],
    [/\b301\b/g, 'three oh one'],
    [/\bbase62\b/gi, 'base 62'],
    [/\bCPU\b/g, 'C P U'],
    [/\be\.g\./g, 'for example'],
    [/→/g, ' to '],
    [/…/g, '...'],
    [/(\d)\s*%/g, '$1 percent'],
    [/&/g, ' and '],
    [/\*\*|\*|`/g, ''],
    // camelCase reads as one mumbled word: HashMap → Hash Map, computeIfAbsent → compute If Absent
    [/([a-z])([A-Z])/g, '$1 $2'],
    [/\s+/g, ' '],
  ];
  return rules.reduce((s, [re, to]) => s.replace(re, to), text).trim();
}

const spec = (await entry.load()).default;
const lines = scriptLines(spec);
const work = join('exports', '.voice', slug);
mkdirSync(work, { recursive: true });

console.log(`Voicing ${lines.length} lines of "${spec.title}" with ${VOICE} at speed ${SPEED}…`);
writeFileSync(join(work, 'job.json'), JSON.stringify({ voice: VOICE, speed: SPEED, lines: lines.map(toSpeech) }));
const durs: number[] = JSON.parse(execFileSync(PY, ['scripts/kokoro_tts.py', 'synth', join(work, 'job.json'), work], { stdio: ['ignore', 'pipe', 'inherit'] }).toString());

// lay the clips out on the voice-driven timeline
const draft: VoiceTrack = { src: '', voice: VOICE, lines: lines.map((text, i) => ({ text, dur: durs[i] })) };
const tl = timeline(spec, draft);
const caps = allCaptions(tl);
if (caps.length !== lines.length || caps.some((c, i) => c.text !== lines[i])) throw new Error('caption order does not match the script order (are a scene’s `say` times sorted?)');
writeFileSync(join(work, 'plan.json'), JSON.stringify({ duration: tl.duration, clips: caps.map((c, i) => ({ file: join(work, `${String(i).padStart(3, '0')}.wav`), at: c.from })) }));
execFileSync(PY, ['scripts/kokoro_tts.py', 'mix', join(work, 'plan.json'), join(work, 'voice.wav')], { stdio: 'inherit' });

const outDir = join('public', 'explainers', slug); // e.g. public/explainers/hld/url-shortener
mkdirSync(outDir, { recursive: true });
const mp3 = join(outDir, 'voice.mp3');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(work, 'voice.wav'), '-ac', '1', '-ar', '24000', '-b:a', '56k', mp3]);
const v = createHash('sha1').update(readFileSync(mp3)).digest('hex').slice(0, 10);

const track: VoiceTrack = { ...draft, src: `/explainers/${slug}/voice.mp3?v=${v}` };
mkdirSync('components/explainers/voice', { recursive: true });
const file = slug.replace(/\//g, '--'); // hld/url-shortener → hld--url-shortener.json
writeFileSync(join('components/explainers/voice', `${file}.json`), JSON.stringify(track, null, 1) + '\n');

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
console.log(`\nVideo length with voice: ${fmt(tl.duration)}`);
console.log(`  ${mp3}\n  components/explainers/voice/${file}.json`);
console.log(`Add  voice: () => import('./voice/${file}.json')  to its entry in components/explainers/registry.ts if it isn't there yet.`);
