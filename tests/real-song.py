#!/usr/bin/env python3
"""S37: tools/make_chart.py on real produced songs whose lead vocal is published next to the mix (ccMixter, CC BY / BY-NC).

The songs are downloaded to a folder outside the repo for this measurement only. 90 s of each mix goes through Demucs and
CREPE like any song of his; the truth is CREPE on the dry lead vocal, only where it's sure (so it isn't hand-checked).
Optional: not in run-all (about 7 minutes a song on 2 cores; the pitch tracks are kept, a second run takes seconds).

    SONGS=/path/outside/the/repo python tests/real-song.py [upload numbers]

right = share of the lead's sung time with a chart note within 0.75 semitone; octave = the same note an octave off (the app
scores any octave); none = no note there; backing = seconds of notes while the lead rests (backing singers, mostly).
30 Dec 2026, with CREPE's limit at 0.45 -> 0.35 -> 0.25 (0.35 is used):
  24642 Where Do We Go   right 83.5 84.3 85.0  octave  0.0  0.0  0.0  none  9.8  8.5  8.1  backing  2.8  3.2  3.6
  26852 My Reflection    right 87.6 88.0 88.7  octave  0.0  0.0  0.0  none  6.5  6.0  5.3  backing  4.8  5.1  5.5
  28397 Goodbye          right 42.3 45.6 47.8  octave 20.5 22.6 24.9  none 32.4 26.3 21.3  backing  4.2  4.2  4.3
  30378 Stay             right 78.2 80.7 82.2  octave  0.0  0.0  0.0  none 13.4 10.0  7.3  backing 25.5 27.3 28.9
(Goodbye has three backing voices and a double under the lead, one of them an octave lower.)
"""
import os
import pickle
import shutil
import subprocess
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import make_chart as mc  # noqa: E402

DIR = os.environ.get("SONGS", "/home/claude/data/s37")
START, LENGTH = 40, 90
# upload: (mix, lead vocal, seconds the mix is behind the lead, least right + octave, title and artist)
BASE = "https://ccmixter.org/content/"
SONGS = {
    "24642": ("romancito/romancito_-_Where_Do_We_Go_1.mp3", "romancito/romancito_-_Where_Do_We_Go.mp3", .669, 78, "Where Do We Go (romancito)"),
    "26852": ("snowflake/snowflake_-_My_Reflection_(the_song).mp3", "snowflake/snowflake_-_My_Reflection_(the_song)_1.mp3", -.002, 82, "My Reflection (snowflake)"),
    "28397": ("snowflake/snowflake_-_Goodbye_(Wells_Fargo).mp3", "snowflake/snowflake_-_Goodbye_(Wells_Fargo)_1.mp3", 0, 60, "Goodbye (snowflake)"),
    "30378": ("snowflake/snowflake_-_Stay_(for_this_Moment).mp3", "snowflake/snowflake_-_Stay_(for_this_Moment).flac", .024, 74, "Stay (snowflake)"),
}


def segment(src, dst, start):
    x, sr = sf.read(src, always_2d=True)
    a = int(start * sr)
    sf.write(dst, x[a:a + LENGTH * sr], sr)


def tracks(i):
    kept = os.path.join(DIR, i + ".pkl")
    if os.path.exists(kept):
        with open(kept, "rb") as f:
            return pickle.load(f)
    mix, lead, late = SONGS[i][:3]
    cut = []
    for name, url, start in ((i + "_mix", mix, START), (i + "_lead", lead, START - late)):
        src = os.path.join(DIR, name + os.path.splitext(url)[1])
        if not os.path.exists(src):
            subprocess.run(["curl", "-sSfL", "-m", "300", "-e", "https://ccmixter.org/", "-o", src, BASE + url], check=True)
        cut.append(os.path.join(DIR, name + "_cut.wav"))
        segment(src, cut[-1], start)
    voc = mc.separate_vocals(cut[0], "htdemucs", None)
    try:
        audio = mc.load_mono_16k(voc)
    finally:
        shutil.rmtree(os.path.dirname(os.path.dirname(os.path.dirname(voc))), ignore_errors=True)
    alone = mc.load_mono_16k(cut[1])
    out = (mc.track_pitch(audio, "full", None), audio, mc.track_pitch(alone, "full", None), alone)
    with open(kept, "wb") as f:
        pickle.dump(out, f)
    return out


def measure(track, audio, lead):
    f0, sure, db = lead
    n = min(len(track[0]), len(f0))
    ref = np.where((sure > .6) & (db > np.percentile(db, 95) - 30) & (f0 > 0), 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440), np.nan)[:n]
    sung, got = ~np.isnan(ref), np.full(n, np.nan)
    rest = np.convolve(sung, np.ones(61), "same") == 0
    for s, d, m in mc.split_repeats(mc.to_notes(*track), audio):
        got[s // 10:(s + d) // 10] = m
    off = np.abs(got - ref)[sung]
    return {"right": 100 * (off <= .75).mean(), "octave": 100 * (np.abs(off - 12) <= .75).mean(), "none": 100 * np.isnan(off).mean(),
            "backing": (~np.isnan(got) & rest).sum() / 100}


def main():
    os.makedirs(DIR, exist_ok=True)
    fails = 0
    for i in sys.argv[1:] or SONGS:
        track, audio, lead, _ = tracks(i)
        m = measure(track, audio, lead)
        ok = m["right"] + m["octave"] >= SONGS[i][3]
        fails += not ok
        print("ok  " if ok else "FAIL", i, f"{SONGS[i][4]:32}", " ".join(f"{k} {v:.1f}" for k, v in m.items()), flush=True)
    print("real-song: " + (f"{fails} FAILED" if fails else "passed"))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
