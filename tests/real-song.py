#!/usr/bin/env python3
"""S37: tools/make_chart.py on real produced songs whose lead vocal is published next to the mix (ccMixter, CC BY / BY-NC).

The songs are downloaded to a folder outside the repo for this measurement only. 90 s of each mix goes through Demucs and
CREPE like any song of his; the truth is CREPE on the dry lead vocal, only where it's sure (so it isn't hand-checked).
Optional: not in run-all (about 7 minutes a song on 2 cores; the pitch tracks are kept, a second run takes seconds).

    SONGS=/path/outside/the/repo python tests/real-song.py [upload numbers]

It leaves the 90 s of each mix and the lead's pitch in that folder for tests/melody-songs.mjs (Live song pitch).

right = share of the lead's sung time with a chart note within 0.75 semitone; octave = the same note an octave off (the app
scores any octave); none = no note there; backing = seconds of notes while the lead rests (backing singers, mostly).
30 Dec 2026, CREPE's limit 0.45 -> 0.35 -> 0.25 (0.35 is used), right: 83.5 84.3 85.0 | 87.6 88.0 88.7 | 42.3 45.6 47.8 |
78.2 80.7 82.2 (the first four songs). Then two changes, before -> after:
                         right           none            backing, s
  24642 Where Do We Go   84.5 -> 86.6     8.6 ->  4.5     3.1 ->  3.1
  26852 My Reflection    88.5 -> 90.4     6.0 ->  3.5     5.0 ->  3.9
  28397 Goodbye          45.1 -> 45.8    27.3 -> 25.4     4.2 ->  2.0   (+ 22% an octave off, before and after)
  30378 Stay             80.1 -> 80.3    10.4 ->  9.8    27.6 -> 19.3
  68853 The Homeless Man 26.7 -> 32.2    60.0 -> 49.0     0.0 ->  0.0   (rap-like, gliding fast)
  68893 In the In-between 90.3 -> 91.2    3.3 ->  1.8     2.5 ->  1.1
  68969 Chill, Relax     42.5 -> 49.0    49.5 -> 39.3     0.0 ->  0.0   (rap-like too)
  70018 It's Not Too Late 79.2 -> 81.7   11.2 ->  7.6     4.4 ->  0.1
drop_backing (find_notes) took the backing singers beside the lead out; held() (to_notes) keeps short pieces in fast singing.
Tried and dropped: turning down what's beside the lead before CREPE (Stay 80 -> 76% right, the others no better).
(Goodbye has three backing voices and a double under the lead, one of them an octave lower.)
"""
import json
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
LENGTH = 90
# upload: (mix, lead vocal, seconds the mix is behind the lead, least right + octave, title and artist, where the 90 s start)
BASE = "https://ccmixter.org/content/"
SONGS = {
    "24642": ("romancito/romancito_-_Where_Do_We_Go_1.mp3", "romancito/romancito_-_Where_Do_We_Go.mp3", .669, 82, "Where Do We Go (romancito)", 40),
    "26852": ("snowflake/snowflake_-_My_Reflection_(the_song).mp3", "snowflake/snowflake_-_My_Reflection_(the_song)_1.mp3", -.002, 86, "My Reflection (snowflake)", 40),
    "28397": ("snowflake/snowflake_-_Goodbye_(Wells_Fargo).mp3", "snowflake/snowflake_-_Goodbye_(Wells_Fargo)_1.mp3", 0, 63, "Goodbye (snowflake)", 40),
    "30378": ("snowflake/snowflake_-_Stay_(for_this_Moment).mp3", "snowflake/snowflake_-_Stay_(for_this_Moment).flac", .024, 76, "Stay (snowflake)", 40),
    "68853": ("Coruscate/Coruscate_-_The_Homeless_Man_2.mp3", "Coruscate/Coruscate_-_The_Homeless_Man_4.mp3", 0, 27, "The Homeless Man (Coruscate)", 60),
    "68893": ("snowflake/snowflake_-_In_the_In-between_4.flac", "snowflake/snowflake_-_In_the_In-between_6.flac", 0, 87, "In the In-between (snowflake)", 60),
    "68969": ("Coruscate/Coruscate_-_Chill_Relax_2.mp3", "Coruscate/Coruscate_-_Chill_Relax_3.mp3", 0, 44, "Chill, Relax (Coruscate)", 60),
    "70018": ("snowflake/snowflake_-_It_s_Not_Too_Late_1.flac", "snowflake/snowflake_-_It_s_Not_Too_Late_4.flac", 0, 77, "It's Not Too Late (snowflake)", 60),
}


def segment(src, dst, start):
    x, sr = sf.read(src, always_2d=True)
    a = int(start * sr)
    sf.write(dst, x[a:a + LENGTH * sr], sr)


def tracks(i):
    kept = os.path.join(DIR, i + "_stereo.pkl")
    if os.path.exists(kept):
        with open(kept, "rb") as f:
            return pickle.load(f)
    mix, lead, late, start = *SONGS[i][:3], SONGS[i][5]
    cut = []
    for name, url, at in ((i + "_mix", mix, start), (i + "_lead", lead, start - late)):
        src = os.path.join(DIR, name + os.path.splitext(url)[1])
        if not os.path.exists(src):
            subprocess.run(["curl", "-sSfL", "-m", "300", "-e", "https://ccmixter.org/", "-o", src, BASE + url], check=True)
        cut.append(os.path.join(DIR, name + "_cut.wav"))
        segment(src, cut[-1], at)
    voc = mc.separate_vocals(cut[0], "htdemucs", None)
    try:
        sound = mc.load_16k(voc)
    finally:
        shutil.rmtree(os.path.dirname(os.path.dirname(os.path.dirname(voc))), ignore_errors=True)
    alone = mc.load_mono_16k(cut[1])
    out = (mc.track_pitch(sound.mean(axis=0), "full", None), sound, mc.track_pitch(alone, "full", None), alone)
    with open(kept, "wb") as f:
        pickle.dump(out, f)
    return out


def sung_pitch(lead):  # MIDI every 10 ms where the lead surely sings, else NaN
    f0, sure, db = lead
    return np.where((sure > .6) & (db > np.percentile(db, 95) - 30) & (f0 > 0), 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440), np.nan)


def measure(track, sound, lead):
    n = min(len(track[0]), len(lead[0]))
    ref = sung_pitch(lead)[:n]
    sung, got = ~np.isnan(ref), np.full(n, np.nan)
    rest = np.convolve(sung, np.ones(61), "same") == 0
    for s, d, m in mc.find_notes(track, sound):
        got[s // 10:(s + d) // 10] = m
    off = np.abs(got - ref)[sung]
    return {"right": 100 * (off <= .75).mean(), "octave": 100 * (np.abs(off - 12) <= .75).mean(), "none": 100 * np.isnan(off).mean(),
            "backing": (~np.isnan(got) & rest).sum() / 100}


def main():
    os.makedirs(DIR, exist_ok=True)
    fails = 0
    for i in sys.argv[1:] or SONGS:
        track, sound, lead, _ = tracks(i)
        with open(os.path.join(DIR, i + "_lead.json"), "w") as f:  # for tests/melody-songs.mjs
            json.dump([None if np.isnan(x) else round(float(x), 3) for x in sung_pitch(lead)], f)
        m = measure(track, sound, lead)
        ok = m["right"] + m["octave"] >= SONGS[i][3]
        fails += not ok
        print("ok  " if ok else "FAIL", i, f"{SONGS[i][4]:32}", " ".join(f"{k} {v:.1f}" for k, v in m.items()), flush=True)
    print("real-song: " + (f"{fails} FAILED" if fails else "passed"))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
