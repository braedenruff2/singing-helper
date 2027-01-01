#!/usr/bin/env python3
"""Pitch bars for his own songs, for real: a laptop with only Python gets the parts (tools/song_notes.py, setup), then makes the
notes of a real song as MP3 and as M4A (which needs the ffmpeg the setup brings). Nothing is faked: about 400 MB of downloads and
10-20 minutes, so it isn't in run-all; the workflow "laptop-notes" runs it on Windows when the chart maker changes.

    python tests/real-laptop-notes.py        (any Python 3.8 or newer; everything goes into a temporary folder)
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
# snowflake, "My Reflection" (ccMixter, CC BY): downloaded for this test only
SONG = "https://ccmixter.org/content/snowflake/snowflake_-_My_Reflection_(the_song).mp3"
PORT = 8137


def ask(path, body=None):
    url = f"http://127.0.0.1:{PORT}/{path}"
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), headers={"Origin": f"http://127.0.0.1:{PORT}"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=30) as r:
        return json.load(r)


def wait(minutes):
    last, end = None, time.monotonic() + minutes * 60
    while time.monotonic() < end:
        s = ask("api/songs/notes")
        step = s["now"] and (s["now"]["audio"], s["now"]["step"].split(",")[0])
        if step != last:
            print(time.strftime("%H:%M:%S"), step, flush=True)
            last = step
        if not s["now"] and not s["wait"]:
            return s["done"]
        time.sleep(1)
    raise SystemExit("FAIL: not done after " + str(minutes) + " minutes")


def size(d):
    return sum(os.path.getsize(os.path.join(p, f)) for p, _, fs in os.walk(d) for f in fs if not os.path.islink(os.path.join(p, f)))


def main():
    tmp = tempfile.mkdtemp(prefix="real notes ")  # (a space, as in many a user name)
    songs, parts = os.path.join(tmp, "Música"), os.path.join(tmp, "parts")
    os.makedirs(songs)
    req = urllib.request.Request(SONG, headers={"User-Agent": "singing-helper test", "Referer": "https://ccmixter.org/"})
    with urllib.request.urlopen(req, timeout=120) as r:
        mp3 = r.read()
    mp3 = mp3[len(mp3) // 4:len(mp3) // 4 + 1_200_000]  # about a minute (MP3 can be cut anywhere)
    with open(os.path.join(songs, "snowflake - My Reflection.mp3"), "wb") as f:
        f.write(mp3)
    with open(os.path.join(songs, "snowflake - My Reflection.lrc"), "w", encoding="cp1252") as f:
        f.write("[00:02.00] first made up line né\n[00:12.00] second made up line\n[00:25.00] third\n")
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "tools", "server.py"), "--port", str(PORT)],
                           env={**os.environ, "SH_SONGS_DIR": songs, "SH_NOTES_DIR": parts}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    bad = 0
    try:
        for _ in range(100):
            try:
                ask("api/songs")
                break
            except OSError:
                time.sleep(.2)
        todo = [{"audio": e["audio"], "artist": "snowflake", "title": "My Reflection"} for e in ask("songs/index.json")]
        t0 = time.monotonic()
        ask("api/songs/notes", {"setup": True, "songs": todo})
        done = wait(40)
        print(f"setup and one song: {(time.monotonic() - t0) / 60:.1f} min; the parts take {size(parts) / 1e9:.2f} GB", flush=True)
        py = os.path.join(parts, "venv", "Scripts" if os.name == "nt" else "bin", "python")
        if done.get("setup", {}).get("ok"):
            bad += subprocess.run([py, os.path.join(ROOT, "tests", "real-quick.py")]).returncode != 0
            exe = subprocess.run([py, "-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], capture_output=True, text=True).stdout.strip()
            m4a = os.path.join(songs, "iTunes - Song.m4a")
            subprocess.run([exe, "-v", "error", "-i", os.path.join(songs, "snowflake - My Reflection.mp3"), "-t", "30", "-vn", "-c:a", "aac", m4a], check=True)
            url = "songs/" + urllib.parse.quote("iTunes - Song.m4a")
            t0 = time.monotonic()
            ask("api/songs/notes", {"songs": [{"audio": url, "artist": "snowflake", "title": "no such song at all"}]})
            done = wait(20)
            print(f"30 s of M4A: {(time.monotonic() - t0) / 60:.1f} min", flush=True)
            # the practice page's "Make notes from audio" with the same parts
            req = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/chart?name=x.mp3", data=mp3[:600_000], headers={"Origin": f"http://127.0.0.1:{PORT}"})
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=1200) as r:
                n = json.load(r)["notes"]
            print("ok  " if n >= 15 else "FAIL", "the practice page:", n, "notes")
            bad += n < 15
        for what, r in done.items():
            print("ok  " if r["ok"] else "FAIL", what, r.get("why", ""))
            bad += not r["ok"]
        for name, least in (("snowflake - My Reflection.txt", 40), ("iTunes - Song.txt", 15)):
            try:
                with open(os.path.join(songs, name), encoding="utf-8") as f:
                    text = f.read()
            except OSError:
                text = ""
            n = sum(x[:1] in ":R" for x in text.splitlines())
            print("ok  " if n >= least else "FAIL", name, n, "notes")
            bad += n < least
            if least == 40:
                print("ok  " if "né" in text else "FAIL", "with its words, accents too")
                bad += "né" not in text
    finally:
        srv.terminate()
        srv.wait()
        shutil.rmtree(tmp, ignore_errors=True)
    print("real-laptop-notes: " + (f"{bad} FAILED" if bad else "passed"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
