/**
 * Generate a natural-sounding voice-over for an animated explainer.
 *
 *   npm run voice:video <track/slug> [<track/slug> …] [--voice af_heart] [--speed 1.0]
 *   npm run voice:video -- --missing      voice every registered video that has no voice file yet
 *   add --dry to print the spoken text instead of synthesizing it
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
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { allCaptions, scriptLines, timeline, type VoiceTrack } from '../components/explainers/engine';
import { EXPLAINERS } from '../components/explainers/registry';

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const flagValues = new Set(['voice', 'speed'].map((n) => opt(n, '')).filter(Boolean));
const voiceFile = (slug: string) => join('components/explainers/voice', `${slug.replace(/\//g, '--')}.json`);
const slugs = args.includes('--missing')
  ? Object.keys(EXPLAINERS).filter((s) => !existsSync(voiceFile(s)))
  : args.filter((a) => !a.startsWith('--') && !flagValues.has(a));
const unknown = slugs.filter((s) => !EXPLAINERS[s]);
if (!slugs.length || unknown.length) {
  console.error(`usage: npm run voice:video <track/slug> [...] [--voice af_heart] [--speed 1.0] | --missing\nunknown: ${unknown.join(', ') || '(none given)'}\nknown: ${Object.keys(EXPLAINERS).join(', ')}`);
  process.exit(1);
}
const VOICE = opt('voice', 'af_heart');
const SPEED = opt('speed', '1.0');
const PY = process.env.KOKORO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

/** Subtitles are written for reading; this rewrites code and symbols so they sound right spoken. */
export function toSpeech(text: string): string {
  const rules: [RegExp, string | ((m: string) => string)][] = [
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
    [/\b429\b/g, 'four twenty nine'],
    [/\bLLMs?\b/g, (m: string) => (m.endsWith('s') ? 'L L Ms' : 'L L M')],
    [/\bTTL\b/g, 'time to live'],
    [/\bgRPC\b/g, 'G R P C'],
    [/\bHTTP\/2\b/g, 'H T T P 2'],
    [/\bHTTP\b/g, 'H T T P'],
    [/\ban L([47])\b/g, 'a layer $1'],
    [/\bL([47])\b/g, 'layer $1'],
    [/\bAPIs\b/g, 'A P Is'],
    [/\bCRDTs\b/g, 'C R D Ts'],
    [/\bCRDT\b/g, 'C R D T'],
    [/\bSQS\b/g, 'S Q S'],
    [/\bJSON\b/g, 'jay son'],
    [/GeoDNS/g, 'Geo D N S'],
    [/\bDNS\b/g, 'D N S'],
    [/\bPACELC\b/g, 'pass elk'],
    [/RabbitMQ/g, 'Rabbit M Q'],
    [/\bpub\/sub\b/gi, 'pub sub'],
    [/\bAI\b/g, 'A I'],
    [/OpenID/g, 'Open I D'],
    [/\bOAuth\b/g, 'Oh Auth'],
    [/\bOpenFGA\b/g, 'Open F G A'],
    [/\bMySQL\b/g, 'My S Q L'],
    [/\bJWTs\b/g, 'J W Ts'],
    [/\bJWT\b/g, 'J W T'],
    [/\bETags\b/g, 'E tags'],
    [/\bETag\b/g, 'E tag'],
    [/\bSLOs\b/g, 'S L Os'],
    [/\bSLO\b/g, 'S L O'],
    [/\bSLI\b/g, 'S L I'],
    [/\bRPO\b/g, 'R P O'],
    [/\bRTO\b/g, 'R T O'],
    [/\bTLS\b/g, 'T L S'],
    [/\bLSM\b/g, 'L S M'],
    [/\bSSE\b/g, 'S S E'],
    [/\bSSD\b/g, 'S S D'],
    [/\bPSP\b/g, 'P S P'],
    [/\bCDNs\b/g, 'C D Ns'],
    [/\bGPUs\b/g, 'G P Us'],
    [/\bGPU\b/g, 'G P U'],
    [/ChatGPT/g, 'Chat G P T'],
    [/\bDRM\b/g, 'D R M'],
    [/\bCDC\b/g, 'C D C'],
    [/\bOT\b/g, 'O T'],
    [/\b4K\b/g, 'four K'],
    [/\b1080p\b/g, 'ten eighty p'],
    [/\b720p\b/g, 'seven twenty p'],
    [/\b480p\b/g, 'four eighty p'],
    [/\b240p\b/g, 'two forty p'],
    [/\bPostgreSQL\b/g, 'Postgres'],
    [/\bS3\b/g, 'S three'],
    [/\bEXIF\b/g, 'ex if'],
    [/\bp99\.9\b/g, 'P ninety nine point nine'],
    [/\bp99s\b/g, 'P ninety nines'],
    [/\bp99\b/g, 'P ninety nine'],
    [/\bGPS\b/g, 'G P S'],
    [/\bFDE\b/g, 'F D E'],
    [/\bCRM\b/g, 'C R M'],
    [/\bHR\b/g, 'H R'],
    [/\bAVIF\b/g, 'A V I F'],
    [/\bWebP\b/g, 'web P'],
    [/\bGiST\b/g, 'gist'],
    [/\bGIN\b/g, 'gin'],
    [/\bBRIN\b/g, 'brin'],
    [/\bSSTables\b/g, 'S S tables'],
    [/\bSSTable\b/g, 'S S table'],
    [/\bIVF\b/g, 'I V F'],
    [/\betcd\b/g, 'et C D'],
    [/\bRocksDB\b/g, 'Rocks D B'],
    [/\bPgBouncer\b/g, 'P G Bouncer'],
    [/\bInnoDB\b/g, 'Inno D B'],
    [/\bVoltDB\b/g, 'Volt D B'],
    [/\bDynamoDB\b/g, 'Dynamo D B'],
    [/\bH3\b/g, 'H three'],
    [/\bHyperLogLog\b/g, 'Hyper Log Log'],
    [/\bMVCC\b/g, 'M V C C'],
    [/\bkeydir\b/g, 'key dir'],
    [/\bTTLs\b/g, 'time-to-live values'],
    [/(\w)DB\b/g, '$1 D B'],
    [/\bDB\b/g, 'database'],
    [/\bids\b/g, 'I Dees'],
    [/\bid\b/g, 'I D'],
    [/Retry-After/g, 'Retry After'],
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
  return rules.reduce((s, [re, to]) => s.replace(re, to as string), text).trim();
}

/** wav clips keyed by sha1 of their spoken text, per voice and speed: exports/.voice-cache/<voice>@<speed>/ */
const cache = (() => {
  const dir = join('exports', '.voice-cache', `${VOICE}@${SPEED}`);
  mkdirSync(dir, { recursive: true });
  const indexFile = join(dir, 'index.json');
  const index: Record<string, number> = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
  const key = (t: string) => createHash('sha1').update(t).digest('hex');
  const save = () => writeFileSync(indexFile, JSON.stringify(index));
  const api = {
    has: (t: string) => key(t) in index && existsSync(join(dir, `${key(t)}.wav`)),
    put(t: string, wav: string, dur: number) {
      copyFileSync(wav, join(dir, `${key(t)}.wav`));
      index[key(t)] = dur;
      save();
    },
    copyTo(t: string, dest: string) {
      copyFileSync(join(dir, `${key(t)}.wav`), dest);
      return index[key(t)];
    },
  };
  // seed from earlier runs: exports/.voice/<slug>/job.json + NNN.wav, with lengths from the voice JSON
  for (const slug of Object.keys(EXPLAINERS)) {
    const job = join('exports', '.voice', slug, 'job.json');
    if (!existsSync(job) || !existsSync(voiceFile(slug))) continue;
    const j = JSON.parse(readFileSync(job, 'utf8'));
    const v: VoiceTrack = JSON.parse(readFileSync(voiceFile(slug), 'utf8'));
    if (j.voice !== VOICE || String(j.speed) !== SPEED || j.lines.length !== v.lines.length) continue;
    j.lines.forEach((t: string, i: number) => {
      const wav = join('exports', '.voice', slug, `${String(i).padStart(3, '0')}.wav`);
      if (!api.has(t) && existsSync(wav)) api.put(t, wav, v.lines[i].dur);
    });
  }
  return api;
})();

async function voice(slug: string) {
  const spec = (await EXPLAINERS[slug].load()).default;
  const lines = scriptLines(spec);
  const work = join('exports', '.voice', slug);
  mkdirSync(work, { recursive: true });

  // Clips are cached by their spoken text, so editing one subtitle only re-synthesizes that line.
  const spoken = lines.map(toSpeech);
  const todo = spoken.map((t, i) => i).filter((i) => !cache.has(spoken[i]));
  console.log(`Voicing "${spec.title}" with ${VOICE} at speed ${SPEED}: ${todo.length} new of ${lines.length} lines…`);
  if (todo.length) {
    const fresh = join(work, 'fresh');
    mkdirSync(fresh, { recursive: true });
    writeFileSync(join(fresh, 'job.json'), JSON.stringify({ voice: VOICE, speed: SPEED, lines: todo.map((i) => spoken[i]) }));
    const got: number[] = JSON.parse(execFileSync(PY, ['scripts/kokoro_tts.py', 'synth', join(fresh, 'job.json'), fresh], { stdio: ['ignore', 'pipe', 'inherit'] }).toString());
    todo.forEach((i, k) => cache.put(spoken[i], join(fresh, `${String(k).padStart(3, '0')}.wav`), got[k]));
  }
  writeFileSync(join(work, 'job.json'), JSON.stringify({ voice: VOICE, speed: SPEED, lines: spoken }));
  const durs = spoken.map((t, i) => cache.copyTo(t, join(work, `${String(i).padStart(3, '0')}.wav`)));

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
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(work, 'voice.wav'), '-ac', '1', '-ar', '24000', '-b:a', '32k', mp3]);
  const v = createHash('sha1').update(readFileSync(mp3)).digest('hex').slice(0, 10);

  const track: VoiceTrack = { ...draft, src: `/explainers/${slug}/voice.mp3?v=${v}` };
  mkdirSync('components/explainers/voice', { recursive: true });
  const file = slug.replace(/\//g, '--'); // hld/url-shortener → hld--url-shortener.json
  writeFileSync(voiceFile(slug), JSON.stringify(track, null, 1) + '\n');

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  console.log(`\nVideo length with voice: ${fmt(tl.duration)}`);
  console.log(`  ${mp3}\n  components/explainers/voice/${file}.json`);
  console.log(`Add  voice: () => import('./voice/${file}.json')  to its entry in components/explainers/registry.ts if it isn't there yet.`);
}

if (args.includes('--dry')) {
  for (const slug of slugs) for (const line of scriptLines((await EXPLAINERS[slug].load()).default)) console.log(toSpeech(line));
} else {
  for (const slug of slugs) await voice(slug);
}
