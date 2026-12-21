"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { allCaptions, captionAt, locate, STAGE_W, timeline, type ExplainerSpec, type VoiceTrack } from './engine';
import { Stage, rich } from './Stage';
import { canSpeak, estimateSeconds, loadVoicePref, pickVoice, saveVoicePref, speakable } from './narration';

const RATES = [1, 1.25, 1.5, 0.75];
export const STORE = 'sda-video-v1';

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
};

function loadPos(slug: string): number {
  try {
    return Number(JSON.parse(localStorage.getItem(STORE) ?? '{}')[slug]) || 0;
  } catch {
    return 0;
  }
}
function savePos(slug: string, t: number) {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    all[slug] = Math.round(t * 10) / 10;
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    /* storage unavailable: resume just won't work */
  }
}

declare global {
  interface Window {
    __explainer?: {
      duration: number;
      fps: number;
      seek: (t: number) => Promise<void>;
      captions: { from: number; to: number; text: string }[];
      chapters: { at: number; title: string }[];
    };
  }
}

/**
 * mode "inline": lesson tab / watch page, with controls and captions under the stage.
 * mode "render": stage only at a fixed scale with burned-in captions, driven by window.__explainer.seek (MP4 export).
 */
export default function Player({
  spec,
  voice: voiceTrack,
  mode = 'inline',
  renderScale = 1.5,
}: {
  spec: ExplainerSpec;
  voice?: VoiceTrack;
  mode?: 'inline' | 'render';
  renderScale?: number;
}) {
  const tl = useMemo(() => timeline(spec, voiceTrack), [spec, voiceTrack]);
  /** recorded voice-over that matches this script (otherwise the device's own voice is used) */
  const track = tl.voice;
  const render = mode === 'render';
  const [t, setT] = useState(() => {
    if (render) return 0;
    const saved = loadPos(spec.slug);
    return saved > 2 && saved < tl.duration - 3 ? saved : 0;
  });
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [full, setFull] = useState(false);
  const [subs, setSubs] = useState(true);
  const [voice, setVoice] = useState(() => !render && (!!track || canSpeak) && loadVoicePref());
  const [scale, setScale] = useState(render ? renderScale : 0.5);
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const caps = useMemo(() => allCaptions(tl), [tl]);
  const capIndex = (time: number) => caps.findIndex((c) => time >= c.from && time < c.to);
  // voice-over state lives in refs: the clock reads it every frame
  const speaking = useRef(false);
  const spoken = useRef(-1);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  // the recorded voice track; when it plays, the clock follows it so speech and picture stay in sync
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioFailed = useRef(false);
  useEffect(() => {
    if (!track || render) return;
    const a = new Audio();
    a.preload = 'metadata';
    a.muted = !voiceRef.current;
    a.addEventListener('error', () => (audioFailed.current = true));
    a.src = track.src;
    audio.current = a;
    audioFailed.current = false;
    return () => {
      a.pause();
      a.removeAttribute('src');
      a.load();
      audio.current = null;
    };
  }, [track, render]);
  useEffect(() => {
    if (!playing) audio.current?.pause();
  }, [playing]);
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);
  useEffect(() => {
    if (audio.current) audio.current.muted = !voice;
  }, [voice]);
  /** start the voice track at `from`; must run inside the click handler so phones allow it */
  const startAudio = (from: number) => {
    const a = audio.current;
    if (!a || audioFailed.current) return;
    a.muted = !voiceRef.current;
    a.playbackRate = rate;
    try {
      a.currentTime = from;
    } catch {
      /* not seekable yet: it starts from 0 and the clock below re-syncs */
    }
    // if the browser refuses, the video simply plays on without the voice
    a.play().catch(() => {});
  };

  // clock
  useEffect(() => {
    if (!playing || render) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      let next = tRef.current + dt * rate;
      const a = audio.current;
      if (a && !audioFailed.current && !a.paused) {
        // recorded voice: wait while it buffers, and follow it if the two drift apart
        if (a.readyState < 3 || a.seeking) next = tRef.current;
        else if (Math.abs(a.currentTime - next) > 0.2) next = a.currentTime;
      } else if (voiceRef.current && speaking.current) {
        // device voice: hold at the end of a subtitle until it has finished saying it
        const c = caps[capIndex(tRef.current)];
        if (c && next > c.to - 0.05) next = Math.max(tRef.current, c.to - 0.05);
      }
      if (next >= tl.duration) {
        setT(tl.duration);
        setPlaying(false);
        return;
      }
      setT(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, tl.duration, render, caps]);

  // voice-over: say each subtitle as it appears
  const stopVoice = useCallback(() => {
    if (canSpeak) window.speechSynthesis.cancel();
    speaking.current = false;
    spoken.current = -1;
  }, []);
  const ci = capIndex(t);
  useEffect(() => {
    if (track || !voice || !playing || ci < 0 || ci === spoken.current) return;
    spoken.current = ci;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(speakable(caps[ci].text));
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v?.lang ?? 'en-US';
    u.rate = Math.min(1.6, rate * 1.02);
    speaking.current = true;
    const safety = window.setTimeout(() => (speaking.current = false), estimateSeconds(caps[ci].text, rate) * 1000);
    u.onend = u.onerror = () => {
      window.clearTimeout(safety);
      if (spoken.current === ci) speaking.current = false;
    };
    window.speechSynthesis.speak(u);
  }, [ci, voice, playing, rate, caps, track]);
  useEffect(() => {
    if (!playing || !voice) stopVoice();
  }, [playing, voice, stopVoice]);
  useEffect(() => stopVoice, [stopVoice]);

  // remember where the viewer stopped
  useEffect(() => {
    if (render || playing) return;
    savePos(spec.slug, t >= tl.duration - 0.5 ? 0 : t);
  }, [playing, t, spec.slug, tl.duration, render]);

  // fit the 1280×720 stage into the available width (and height in fullscreen)
  useLayoutEffect(() => {
    if (render) return;
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      const h = full ? window.innerHeight - 64 : Infinity;
      setScale(Math.min(w / STAGE_W, h / 720));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [full, render]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // frame-exact seeking for the exporter
  useEffect(() => {
    if (!render) return;
    window.__explainer = {
      duration: tl.duration,
      fps: 30,
      captions: allCaptions(tl),
      chapters: spec.scenes.map((sc, i) => ({ at: tl.starts[i], title: sc.title })),
      seek: (time: number) =>
        new Promise<void>((resolve) => {
          flushSync(() => setT(time));
          requestAnimationFrame(() => resolve());
        }),
    };
    return () => {
      delete window.__explainer;
    };
  }, [render, tl]);

  const seek = useCallback(
    (time: number) => {
      stopVoice();
      const to = Math.max(0, Math.min(tl.duration, time));
      setT(to);
      const a = audio.current;
      if (a && !a.paused) {
        try {
          a.currentTime = to;
        } catch {
          /* ignore */
        }
      }
    },
    [tl.duration, stopVoice],
  );
  const toggle = () => {
    if (playing) {
      audio.current?.pause();
      setPlaying(false);
      return;
    }
    const from = t >= tl.duration - 0.05 ? 0 : t;
    setT(from);
    startAudio(from);
    setPlaying(true);
  };
  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await wrap.current?.requestFullscreen();
        // phones: turn sideways where the browser allows it
        await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {});
      }
    } catch {
      /* fullscreen not allowed here */
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'k') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'ArrowRight') seek(t + 5);
    else if (e.key === 'ArrowLeft') seek(t - 5);
    else if (e.key === 'f') void toggleFull();
    else if (e.key === 'c') setSubs((v) => !v);
    else return;
    e.stopPropagation();
  };

  const { index, local, frame } = locate(tl, t);
  const scene = spec.scenes[index];
  const caption = captionAt(scene, frame);
  // subtitles sit on the video like a normal player; on narrow screens the stage text would be too
  // small, so they move just below it (always on the video in full screen)
  const subsOnVideo = subs && (full || scale >= 0.55);
  const subsBelow = subs && !subsOnVideo;

  if (render) {
    return (
      <div className="ex-render" style={{ width: STAGE_W * scale, height: 720 * scale }}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}>
          <Stage scene={scene} local={frame} sceneTime={local} sceneDur={tl.warps[index].dur} index={index} caption={caption} burnCaptions={new URLSearchParams(location.search).get('burn') !== '0'} />
        </div>
      </div>
    );
  }

  return (
    <div className={`ex-player${full ? ' is-full' : ''}`} ref={wrap} tabIndex={0} onKeyDown={onKey} aria-label={`${spec.title} — animated explainer`}>
      <div className="ex-frame" ref={box} style={{ height: 720 * scale }} onClick={toggle}>
        <div className="ex-scaler" style={{ transform: `scale(${scale})` }}>
          <Stage scene={scene} local={frame} sceneTime={local} sceneDur={tl.warps[index].dur} index={index} caption={caption} burnCaptions={subsOnVideo} />
        </div>
        {!playing && (
          <button type="button" className="ex-bigplay" aria-label={t > 0 && t < tl.duration ? 'Resume' : 'Play'}>
            <span>▶</span>
            <small>{t > 0 && t < tl.duration - 0.05 ? `Resume from ${fmt(t)}` : `Play · ${fmt(tl.duration)}`}</small>
          </button>
        )}
      </div>

      {subsBelow && (
        <p className="ex-caption" aria-live="polite">
          {caption ? rich(caption) : ' '}
        </p>
      )}

      <div className="ex-controls">
        <button type="button" className="ex-btn primary" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button type="button" className="ex-btn" onClick={() => seek(t - 10)} aria-label="Back 10 seconds">
          ↺ 10
        </button>
        <div className="ex-scrub">
          <input
            type="range"
            min={0}
            max={tl.duration}
            step={0.1}
            value={t}
            aria-label="Seek"
            onChange={(e) => seek(Number(e.target.value))}
            style={{ ['--p' as string]: `${(t / tl.duration) * 100}%` }}
          />
          <div className="ex-ticks" aria-hidden>
            {tl.starts.slice(1).map((s, i) => (
              <span key={i} style={{ left: `${(s / tl.duration) * 100}%` }} />
            ))}
          </div>
        </div>
        <span className="ex-time">
          {fmt(t)} / {fmt(tl.duration)}
        </span>
        <button type="button" className="ex-btn" onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])} aria-label="Playback speed">
          {rate}×
        </button>
        {(track || canSpeak) && (
          <button
            type="button"
            className={`ex-btn${voice ? ' is-on' : ''}`}
            onClick={() => {
              saveVoicePref(!voice);
              setVoice(!voice);
            }}
            aria-pressed={voice}
            aria-label="Voice-over"
            title={track ? 'Voice-over' : "Voice-over (your device's voice)"}
          >
            {voice ? '🔊' : '🔇'}
          </button>
        )}
        <button
          type="button"
          className={`ex-btn${subs ? ' is-on' : ''}`}
          onClick={() => setSubs((v) => !v)}
          aria-pressed={subs}
          aria-label="Subtitles"
          title="Subtitles"
        >
          CC
        </button>
        <button type="button" className="ex-btn" onClick={() => void toggleFull()} aria-label={full ? 'Exit full screen' : 'Full screen'}>
          {full ? '⤡' : '⛶'}
        </button>
      </div>

      {!full && (
        <ol className="ex-chapters">
          {spec.scenes.map((s, i) => (
            <li key={s.id}>
              <button type="button" className={i === index ? 'is-current' : ''} onClick={() => seek(tl.starts[i] + 0.01)}>
                <span className="n">{String(i + 1).padStart(2, '0')}</span>
                <span className="title">{s.title}</span>
                <span className="at">{fmt(tl.starts[i])}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
