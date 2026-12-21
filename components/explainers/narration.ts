/*
 * Voice-over using the device's built-in speech (Web Speech API): free, offline on most devices,
 * and the voice quality is whatever the phone or computer provides.
 */

export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

/** caption markup → something pleasant to hear */
export function speakable(text: string): string {
  return text
    .replace(/\*\*|`|\*/g, '')
    .replace(/→/g, ' to ')
    .replace(/…/g, ', ')
    .replace(/\be\.g\./g, 'for example')
    .replace(/\s+/g, ' ')
    .trim();
}

const PREFERRED = [/natural/i, /google.*(us|uk) english/i, /samantha/i, /daniel/i, /aria|jenny|guy/i, /karen|moira|serena/i];

export function pickVoice(): SpeechSynthesisVoice | null {
  if (!canSpeak) return null;
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (!voices.length) return null;
  for (const re of PREFERRED) {
    const v = voices.find((x) => re.test(x.name));
    if (v) return v;
  }
  return voices.find((v) => v.default) ?? voices[0];
}

/** rough speaking time, used as a safety net if the browser never reports the end of an utterance */
export const estimateSeconds = (text: string, rate: number) => speakable(text).split(' ').length / (2.5 * rate) + 2;

const PREF = 'sda-video-voice-v1';
export function loadVoicePref(): boolean {
  try {
    return localStorage.getItem(PREF) !== 'off';
  } catch {
    return true;
  }
}
export function saveVoicePref(on: boolean) {
  try {
    localStorage.setItem(PREF, on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
}
