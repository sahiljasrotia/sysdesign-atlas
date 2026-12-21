"""Neural voice-over for the animated explainers, using Kokoro (Apache-2.0, runs offline on CPU).

Called by scripts/voice-explainer.mts; not meant to be run by hand.

  kokoro_tts.py synth <lines.json> <outdir>   lines.json: {"voice", "speed", "lines": [text, ...]}
                                              writes outdir/NNN.wav, prints [duration, ...] as JSON
  kokoro_tts.py mix <plan.json> <out.wav>     plan.json: {"duration", "clips": [{"file", "at"}]}
                                              places each clip at its start time in one track

Setup (once):  pip install kokoro-onnx soundfile
               put kokoro-v1.0.onnx and voices-v1.0.bin in .kokoro/ (or set KOKORO_DIR), from
               https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
"""

import json
import os
import sys

import numpy as np
import soundfile as sf

SR = 24000


def synth(lines_path: str, outdir: str) -> None:
    from kokoro_onnx import Kokoro

    models = os.environ.get("KOKORO_DIR", ".kokoro")
    k = Kokoro(os.path.join(models, "kokoro-v1.0.onnx"), os.path.join(models, "voices-v1.0.bin"))
    job = json.load(open(lines_path))
    voice, speed = job["voice"], float(job["speed"])
    lang = "en-gb" if voice.startswith("b") else "en-us"
    os.makedirs(outdir, exist_ok=True)
    durs = []
    for i, text in enumerate(job["lines"]):
        audio, sr = k.create(text, voice=voice, speed=speed, lang=lang)
        assert sr == SR, sr
        audio = trim(audio)
        sf.write(os.path.join(outdir, f"{i:03d}.wav"), audio, SR)
        durs.append(round(len(audio) / SR, 3))
        print(f"  {i + 1}/{len(job['lines'])}", file=sys.stderr, end="\r")
    print(json.dumps(durs))


def trim(audio: np.ndarray, floor: float = 0.004, keep: float = 0.04) -> np.ndarray:
    """cut leading/trailing near-silence, keeping a few ms so words don't clip"""
    loud = np.where(np.abs(audio) > floor)[0]
    if len(loud) == 0:
        return audio
    pad = int(keep * SR)
    return audio[max(0, loud[0] - pad) : min(len(audio), loud[-1] + pad)]


def mix(plan_path: str, out: str) -> None:
    plan = json.load(open(plan_path))
    track = np.zeros(int(plan["duration"] * SR) + SR, dtype=np.float32)
    for c in plan["clips"]:
        clip, sr = sf.read(c["file"], dtype="float32")
        start = int(c["at"] * SR)
        track[start : start + len(clip)] += clip[: max(0, len(track) - start)]
    track = track[: int(plan["duration"] * SR)]
    peak = float(np.max(np.abs(track))) or 1.0
    sf.write(out, track * min(1.0, 0.95 / peak), SR)


if __name__ == "__main__":
    {"synth": synth, "mix": mix}[sys.argv[1]](*sys.argv[2:])
