#!/usr/bin/env python3
"""S43: does tools/make_chart.py tell rap from singing? Real rap vocals (ccMixter, CC BY / BY-NC) against Vocadito's singers.

Made-up lyric lines of 2.5 s go through find_rap, like the real lines of a song. The sounds are downloaded to a folder
outside the repo for this measurement only. Optional: not in run-all (about 20 minutes on 2 cores the first time; the pitch
tracks are kept, so a second run takes seconds).

    RAP=/path/outside/the/repo VOCADITO=/path/to/vocadito python tests/real-rap.py

1 Jan 2027, lines called rap: 4nsic 15/16 and 9/16 (half sung), BABADI 12/16, donnieozone 15/16, FrankWhite 16/16 and 16/16,
Kruzzial 15/16; ten singers 1/92. Coruscate's "Chill, Relax" out of its mix (tests/real-song.py) 34/36, snowflake's "Stay" 0/31.
"""
import os
import pickle
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import make_chart as mc  # noqa: E402

DIR = os.environ.get("RAP", "/home/claude/data/rap")
VOCADITO = os.environ.get("VOCADITO", "/home/claude/data")
BASE, LINE = "https://ccmixter.org/content/", 2.5
RAP = {"4n1": "4nsic/4nsic_-_just_spittin.mp3", "4n2": "4nsic/4nsic_-_Demons_got_ahold_of_me.mp3", "babadi": "BABADI/BABADI_-_I_Think_I_Broke_It.mp3",
       "donnie": "donnieozone/donnieozone_-_It_s_Only_Me.mp3", "fw1": "FrankWhite/FrankWhite_-_The_Enlightenment.mp3",
       "fw2": "FrankWhite/FrankWhite_-_Take_Flight.mp3", "kruzz": "Kruzzial/Kruzzial_-_Dos_platos_y_un_microfono_acapella.mp3"}


def track(name, src, url=None, start=0):
    kept = os.path.join(DIR, name + ".pkl")
    if not os.path.exists(kept):
        if url and not os.path.exists(src):
            subprocess.run(["curl", "-sSfL", "-m", "300", "-e", "https://ccmixter.org/", "-o", src, BASE + url], check=True)
        sound = mc.load_mono_16k(src)[start * 16000:(start + 40) * 16000]
        with open(kept, "wb") as f:
            pickle.dump((mc.track_pitch(sound, "full", None), sound), f)
    with open(kept, "rb") as f:
        return pickle.load(f)[0]


def called_rap(t):
    lines = [(k * LINE * 1000, "this is a line of words here") for k in range(int(len(t[2]) / 100 / LINE))]
    voiced = [1 for at, _ in lines if sum(b - a for a, b in mc.heard(t[2], int(at / 10), int(at / 10 + LINE * 100))) >= 40]
    return np.array([len(mc.find_rap(t, lines)), len(voiced)])


def main():
    os.makedirs(DIR, exist_ok=True)
    total = {"rap": np.zeros(2, int), "sung": np.zeros(2, int)}
    for name, url in RAP.items():
        n = called_rap(track("rap_" + name, os.path.join(DIR, name + ".mp3"), url, 40))
        total["rap"] += n
        print(f"rap  {name:8} {n[0]}/{n[1]}", flush=True)
    for i in range(1, 41, 4):
        n = called_rap(track(f"sung_{i}", os.path.join(VOCADITO, "Audio", f"vocadito_{i}.wav")))
        total["sung"] += n
        print(f"sung {i:<8} {n[0]}/{n[1]}", flush=True)
    share = {k: v[0] / v[1] for k, v in total.items()}
    ok = share["rap"] >= .8 and share["sung"] <= .03
    print(f"real-rap: {'passed' if ok else 'FAILED'} (called rap: {share['rap']:.0%} of the rap lines, {share['sung']:.0%} of the sung ones)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
