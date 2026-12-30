#!/usr/bin/env python3
"""S26: tools/make_chart.py with the real Demucs and CREPE on real singers, alone and over a made-up band.

Vocadito (CC BY 4.0, see real-voice.cjs) has the notes a listener wrote down for each of 40 singers. Each singer is
charted from the voice alone, then mixed under chords, bass, drums and (where nobody sings) a lead line, with 6 s of band
before and after, separated by Demucs and charted again. Then once more with backing vocals (S34): the same voice a third
higher, 3 dB softer and 18 ms late, in every other pair of phrases. Optional: not in run-all (about 5 minutes a singer).

    pip install -r tools/requirements.txt          (CPU only: --extra-index-url https://download.pytorch.org/whl/cpu)
    VOCADITO=/path/to/vocadito python tests/real-chart.py [singer numbers, default 1 5 9 13]

right = share of sung time with a note within 0.75 semitone; extra = seconds of notes where nobody sings;
found / true = notes found with the right pitch starting within 0.1 s / notes of the chart that are real ones.
"""
import csv
import os
import shutil
import sys
import tempfile

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))
import make_chart as mc  # noqa: E402

DIR = os.environ.get("VOCADITO", "/home/claude/data")
INTRO = 6.0


def hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def labels(i):
    with open(os.path.join(DIR, "Annotations", "Notes", f"vocadito_{i}_notesA1.csv")) as f:
        rows = [tuple(map(float, r[:3])) for r in csv.reader(f) if r]
    return [(t, d, 69 + 12 * np.log2(f / 440)) for t, f, d in rows if f > 0 and d > 0]


def tuning(notes):  # how far the singer as a whole sits from A440 (they sang without a backing track)
    o, m, d = np.arange(-.5, .5, .02), np.array([n[2] for n in notes]), np.array([n[1] for n in notes])
    return o[np.argmin([(((m - k - np.round(m - k)) ** 2) * d).sum() for k in o])]


def band(notes, tune, length, sr, seed):
    rng, x, bar = np.random.default_rng(seed), np.zeros(length), 1.92
    n = int(bar * sr)
    sung = [(int(round(m - tune)) % 12, t + INTRO, d) for t, d, m in notes]
    weight = np.zeros(12)
    for p, _, d in sung:
        weight[p] += d
    key = max(range(12), key=lambda k: sum(weight[(k + s) % 12] for s in (0, 2, 4, 5, 7, 9, 11)))
    chords = [(0, 4, 7), (5, 9, 0), (7, 11, 2), (9, 0, 4), (2, 5, 9), (4, 7, 11)]
    lead = [0, 2, 4, 7, 9, 7, 4, 2]
    for b in range(length // n + 1):
        t0, a, e = b * bar, b * n, min(length, (b + 1) * n)
        if a >= e:
            break
        w = [sum(max(0, min(t + d, t0 + bar) - max(t, t0)) for p, t, d in sung if (p - key) % 12 in c) for c in chords]
        c = chords[int(np.argmax(w))] if max(w) > 0 else chords[b % 4]
        t = np.arange(e - a) / sr
        s = np.zeros(e - a)
        for pc in c:
            f = hz(48 + (key + pc) % 12 + tune)
            s += sum(np.sin(2 * np.pi * f * h * t + h) / h * .09 for h in range(1, 12))
        root = hz(36 + (key + c[0]) % 12 + tune)
        s += .35 * np.sin(2 * np.pi * root * t) + .12 * np.sin(4 * np.pi * root * t)
        x[a:e] += s * np.minimum(1, t / .02) * np.minimum(1, (bar - t) / .05)
        for q in range(4):
            i = a + int(q * bar / 4 * sr)
            tt = np.arange(max(0, min(length - i, int(.25 * sr)))) / sr
            x[i:i + len(tt)] += (.7 * np.sin(2 * np.pi * (50 * tt + 4 * (1 - np.exp(-tt * 30)))) * np.exp(-tt * 14) if q % 2 == 0
                                 else .35 * rng.standard_normal(len(tt)) * np.exp(-tt * 22))
            for half in range(2 if max(w) <= .15 else 0):
                j = i + int(half * bar / 8 * sr)
                t2 = np.arange(max(0, min(length - j, int(.4 * sr)))) / sr
                f = hz(60 + key % 12 + lead[(q * 2 + half + b) % 8] + tune)
                x[j:j + len(t2)] += .3 * sum(np.sin(2 * np.pi * f * h * t2) / h ** 1.5 for h in range(1, 7)) * np.exp(-t2 * 5)
    return x


def with_harmony(x, sr, ref):  # the "chorus": every other pair of phrases (split at rests over 0.35 s)
    import librosa  # comes with torchcrepe
    y = np.concatenate([np.zeros(int(.018 * sr)), librosa.effects.pitch_shift(x.astype("f4"), sr=sr, n_steps=4)])[:len(x)]
    ph, cur = [], []
    for t, d, _ in sorted(ref):
        if cur and t - cur[1] > .35:
            ph.append(cur)
            cur = []
        cur = [cur[0] if cur else t, t + d]
    ph.append(cur)
    g = np.zeros(len(x))
    for a, b in [q for k, q in enumerate(ph) if k // 2 % 2] or ph[-1:]:
        g[int(max(0, a - .05) * sr):int((b + .05) * sr)] = 10 ** (-3 / 20)
    return x + y * g


def chart(path):
    audio = mc.load_mono_16k(path)
    return mc.split_repeats(mc.to_notes(*mc.track_pitch(audio, "full", None)), audio), len(audio) // 160 + 1


def measure(notes, n, ref, intro):
    want, got = np.full(n, np.nan), np.full(n, np.nan)
    for t, d, m in ref:
        want[int((t + intro) * 100):int((t + intro + d) * 100)] = m
    for s, d, m in notes:
        got[s // 10:(s + d) // 10] = m
    sung = ~np.isnan(want)
    near = np.convolve(sung, np.ones(31), "same") > 0  # within 150 ms of singing
    used = set()
    for t, _, m in ref:
        c = [(abs(s - (t + intro) * 1000), j) for j, (s, d, k) in enumerate(notes)
             if j not in used and abs(s - (t + intro) * 1000) <= 100 and abs(k - m) <= .8]
        if c:
            used.add(min(c)[1])
    return {"right": 100 * (np.abs(got - want) <= .75)[sung].mean(), "extra": (~np.isnan(got) & ~near).sum() / 100,
            "found": 100 * len(used) / len(ref), "true": 100 * len(used) / max(1, len(notes))}


def main():
    if not os.path.isdir(os.path.join(DIR, "Annotations", "Notes")):
        print(f"real-chart: skipped (no Vocadito data at {DIR})")
        return 0
    rows, tmp = {"voice alone": [], "with a band": [], "band + harmony": []}, tempfile.mkdtemp(prefix="realchart_")
    try:
        for i in sys.argv[1:] or ["1", "5", "9", "13"]:
            src, ref = os.path.join(DIR, "Audio", f"vocadito_{i}.wav"), labels(i)
            rows["voice alone"].append(measure(*chart(src), ref, 0))
            x, sr = sf.read(src, always_2d=True)
            x = x.mean(axis=1)
            for key, voice in (("with a band", x), ("band + harmony", with_harmony(x, sr, ref))):
                voice = voice * .8 / np.abs(voice).max()
                quiet = np.zeros(int(INTRO * sr))
                y = np.concatenate([quiet, voice, quiet])
                b = band(ref, tuning(ref), len(y), sr, int(i))
                b *= .9 * np.sqrt((voice[np.abs(voice) > .016] ** 2).mean() / (b ** 2).mean())  # about as loud as the singer
                mix = os.path.join(tmp, f"mix{i}.wav")
                sf.write(mix, (y + b) / np.abs(y + b).max() / 1.02, sr)
                voc = mc.separate_vocals(mix, "htdemucs", None)
                try:
                    rows[key].append(measure(*chart(voc), ref, INTRO))
                finally:
                    shutil.rmtree(os.path.dirname(os.path.dirname(os.path.dirname(voc))), ignore_errors=True)
            for k, r in rows.items():
                print(f"  singer {i:>2} {k:14}", " ".join(f"{a} {v:.1f}" for a, v in r[-1].items()), flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    fails = 0
    for k, right, found in (("voice alone", 78, 68), ("with a band", 76, 66), ("band + harmony", 76, 66)):
        m = {a: float(np.mean([r[a] for r in rows[k]])) for a in rows[k][0]}
        ok = m["right"] >= right and m["found"] >= found and m["true"] >= 78 and m["extra"] <= 1
        fails += not ok
        print("ok  " if ok else "FAIL", f"{k}:", " ".join(f"{a} {v:.1f}" for a, v in m.items()))
    print("real-chart: " + (f"{fails} FAILED" if fails else "passed"))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
