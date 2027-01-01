#!/usr/bin/env python3
"""Tests for make_chart.py's note cutting, syllables, lyrics and chart writing. Needs only numpy.

    python tools/test_make_chart.py
"""
import json
import os
import sys
import tempfile
import urllib.error

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_chart as mc  # noqa: E402

fails = 0


def check(label, ok, detail=""):
    global fails
    print(("ok   " if ok else "FAIL ") + label + (f"  ({detail})" if detail != "" else ""))
    if not ok:
        fails += 1


def track(segments, vib=0.0):
    """10 ms pitch track from [(midi or None, frames)] -> f0, periodicity, dB."""
    f0, per, db = [], [], []
    t = 0
    for m, n in segments:
        for _ in range(n):
            if m is None:
                f0.append(0.0); per.append(0.05); db.append(-80.0)
            else:
                mm = m + vib * np.sin(2 * np.pi * 5.5 * t * 0.01)
                f0.append(440 * 2 ** ((mm - 69) / 12)); per.append(0.9); db.append(-20.0)
            t += 1
    return np.array(f0), np.array(per), np.array(db)


# ---- to_notes
notes = mc.to_notes(*track([(None, 20), (60, 40), (62, 40), (None, 30), (64, 50)]))
check("three notes cut from a clean track", [(m) for _, _, m in notes] == [60, 62, 64], notes)
check("note times in ms", notes[0][0] == 200 and abs(notes[0][1] - 400) <= 10 and notes[2][0] == 1300, notes)
notes = mc.to_notes(*track([(None, 10), (67, 120), (None, 10)], vib=0.4))
check("vibrato (±40¢) doesn't split a held note", len(notes) == 1 and notes[0][2] == 67, notes)
notes = mc.to_notes(*track([(None, 10), (60, 5), (None, 10), (62, 40)]))
check("blips under 90 ms dropped", [m for _, _, m in notes] == [62], notes)
notes = mc.to_notes(*track([(60, 30), (None, 3), (60, 30)]))
check("same pitch across a 30 ms consonant gap merged", len(notes) == 1 and abs(notes[0][1] - 630) <= 10, notes)
check("all-silent track -> no notes", mc.to_notes(*track([(None, 100)])) == [])

notes = mc.to_notes(*track([(60, 40), (61.1, 6), (62, 6), (61.2, 5), (64, 40)]))
check("a quick gliding syllable between two notes is a note too", [m for *_, m in notes] == [60, 61, 64], notes)
notes = mc.to_notes(*track([(None, 10), (63.2, 5), (64, 40), (64.8, 5), (None, 10)]))
check("sliding into and off a note belongs to it", notes == [(100, 500, 64)], notes)
notes = mc.to_notes(*track([(60, 40), (67, 5), (55, 5), (70, 5), (64, 40)]))
check("a jumble of far pitches isn't a note", [m for *_, m in notes] == [60, 64], notes)
notes = mc.to_notes(*track([(60 + .08 * k, 1) for k in range(60)]))
check("one long glide: notes in order, never overlapping", len(notes) > 1 and all(a[0] + a[1] <= b[0] and a[2] <= b[2] for a, b in zip(notes, notes[1:])), notes)

# ---- split_repeats: one pitch, sung again
t16 = np.arange(16000 * 2) / 16000
tone = np.sin(2 * np.pi * 220 * t16).astype(np.float32)
loud = np.ones_like(tone)
for at in (0.7, 1.3):  # a consonant: 12 dB down for 50 ms
    loud[np.abs(t16 - at) < 0.025] = 0.25
got = mc.split_repeats([(100, 1800, 57)], tone * loud)
check("la-la-la on one pitch: three notes, no time lost", len(got) == 3 and sum(d for _, d, _ in got) == 1800
      and abs(got[1][0] - 700) <= 20 and abs(got[2][0] - 1300) <= 20 and {m for *_, m in got} == {57}, got)
trem = 1 + 0.3 * np.sin(2 * np.pi * 5.5 * t16)  # about 5 dB up and down with the vibrato
check("a held note with vibrato's loudness swing stays one", mc.split_repeats([(100, 1800, 57)], tone * trem) == [(100, 1800, 57)])
fade = np.where(t16 < 1, 1, 0.1)
check("getting quieter isn't a new note", mc.split_repeats([(100, 1800, 57)], tone * fade) == [(100, 1800, 57)])
check("a note past the end of the audio, or none at all, is fine", mc.split_repeats([(1900, 300, 57)], tone) == [(1900, 300, 57)]
      and mc.split_repeats([], tone) == [])

# ---- drop_backing: singers beside the lead's place in the stereo sound
rng = np.random.default_rng(1)


def voices(parts, room=0.03, secs=12):
    """Stereo sound from [(start s, length s, midi, left, right)] in a little room noise, and the notes."""
    snd = room * rng.standard_normal((2, 16000 * secs))
    for s, d, m, left, right in parts:
        t = np.arange(int(d * 16000)) / 16000
        y = np.sin(2 * np.pi * 440 * 2 ** ((m - 69) / 12) * t)
        a = int(s * 16000)
        snd[0, a:a + len(y)] += left * y
        snd[1, a:a + len(y)] += right * y
    return [(int(s * 1000), int(d * 1000), m) for s, d, m, _, _ in parts], snd.astype(np.float32)


lead = [(k, .8, 60 + k % 5, .5, .5) for k in range(9)]
notes, snd = voices(lead + [(9.2, .5, 72, .4, .05), (9.8, .5, 74, .05, .4)])
got = mc.drop_backing(notes, snd)
check("backing singers left and right while the lead rests are left out", got == notes[:9], got)
check("the same sound in mono: every note stays", mc.drop_backing(notes, snd.mean(axis=0)[None]) == notes
      and mc.drop_backing(notes, np.repeat(snd.mean(axis=0)[None], 2, 0)) == notes)
notes, snd = voices([(k, .8, 60 + k % 5, .6, .2) for k in range(9)])
check("a lead that isn't in the middle stays", mc.drop_backing(notes, snd) == notes)
notes, snd = voices(lead[:5] + [(k, .8, 67, .5, .1) for k in range(5, 9)])
check("a duet with one singer to the side keeps both", mc.drop_backing(notes, snd) == notes)
notes, snd = voices(lead)
check("silence, one note or none: nothing to compare", mc.drop_backing(notes, snd * 0) == notes
      and mc.drop_backing(notes[:1], snd) == notes[:1] and mc.drop_backing([], snd) == [])
check("a note past the end of the sound is fine", mc.drop_backing(notes + [(11900, 400, 60)], snd)[:9] == notes)

# ---- syllables
for word, want in [("singing", ["sing", "ing"]), ("little", ["lit", "tle"]), ("mother", ["mo", "ther"]),
                   ("music", ["mu", "sic"]), ("time", ["time"]), ("the", ["the"]), ("love", ["love"]),
                   ("yesterday", ["yes", "ter", "day"]), ("I", ["I"])]:
    got = mc.syllables(word)
    check(f"syllables({word})", got == want, got)
check("syllables never lose letters", all("".join(mc.syllables(w)) == w for w in
                                          "beautiful remember together smiles don't rock'n'roll a".split()))

# ---- lyrics
lrc = "[ar:x]\n[00:01.00]hello world\n[00:03.00]\n[00:07.00][00:11.00]again\n[00:12.00]\n[00:13.00]end\n"
lines = mc.parse_lrc(lrc)
check("parse_lrc: stamps, long empty lines kept (short ones are breaths), repeated stamps",
      lines == [(1000.0, "hello world"), (3000.0, ""), (7000.0, "again"), (11000.0, "again"), (13000.0, "end")], lines)
check("parse_lrc: [offset:] in ms, earlier when positive", mc.parse_lrc("[offset:+500]\n[00:02.00]a") == [(1500.0, "a")])
lines = lines[:4]
notes = [(1000, 300, 60), (1400, 300, 62), (1800, 300, 64), (7000, 500, 65), (11000, 400, 67)]
texts, starts = mc.attach_lyrics(notes, lines)
check("syllables spread over the line's notes", texts[:3] == ["hel", "lo ", "world "], texts)
check("each lyric line starts a chart line", starts == [0, 3, 4], starts)
texts, _ = mc.attach_lyrics([(1000, 300, 60)], [(1000.0, "so many words here")])
check("more syllables than notes: packed, none lost", texts == ["so many words here "], texts)

texts, starts = mc.attach_lyrics([(700, 200, 60), (1000, 300, 60), (4000, 300, 60)], [(0.0, "♪"), (1000.0, "a rose"), (3500.0, "(Instrumental)")])
check("a pickup before the line belongs to it; music marks aren't sung", texts == ["a ", "rose ", "~"] and starts == [0], (texts, starts))
check("CJK: one character per note", mc.syllables("我爱你") == ["我", "爱", "你"] and mc.syllables("きゃっと") == ["きゃっ", "と"])

# ---- instrumentals: what the band leaves in the separated voice isn't singing
def refused(voice, song):
    try:
        mc.check_singing(voice, song)
    except mc.ChartError as e:
        return str(e)


tone = np.sin(np.arange(16000 * 20) * 2 * np.pi * 220 / 16000)
band = np.stack([tone, tone]).astype(np.float32) * 0.3
check("leftovers of the band, 35 dB under it: no singing", "no singing" in (refused(band * 10 ** (-35 / 20), band) or ""))
check("a voice well under a loud band is singing", refused(band * 10 ** (-15 / 20), band) is None)
check("... in a quiet recording too", refused(band * 10 ** (-60 / 20), band * 10 ** (-50 / 20)) is None)
once = np.zeros_like(band); once[:, 16000:24000] = band[:, 16000:24000] * .5
check("one half-second of singing in 20 s is singing", refused(once, band) is None)
check("silence, and a file with hardly any sound in it: no crash", refused(band * 0, band) is not None and refused(band[:, :10], band[:, :10]) is None)

# ---- rap and spoken lines (S43)
def spoken(secs, syl=15, sure=0.6, seed=3):
    """A spoken stretch: every syllable (syl frames) glides several semitones, with a dip in loudness between two."""
    r = np.random.default_rng(seed)
    f0, per, db = [], [], []
    for _ in range(int(secs * 100) // syl):
        m0, by = 48 + 6 * r.random(), r.choice([-1, 1]) * (4 + 3 * r.random())
        for k in range(syl):
            f0.append(440 * 2 ** ((m0 + by * k / syl - 69) / 12)); per.append(sure); db.append(-34.0 if k < 2 else -22.0)
    return np.array(f0), np.array(per), np.array(db)


def joined(*tracks):
    return tuple(np.concatenate(x) for x in zip(*tracks))


quiet = track([(None, 50)])
song = joined(quiet, track([(60, 50), (62, 50), (64, 50), (60, 50)]), quiet, spoken(1.5), track([(None, 40)]), spoken(0.9, seed=5), quiet, track([(65, 100), (64, 100)]), quiet)
silent = np.zeros((1, 16 * 10 * len(song[0])), np.float32)
words = [(500.0, "la la la la"), (3000.0, "this is what I said to you all"), (5800.0, "ah oh")]
rap = mc.find_rap(song, words)
check("only the spoken line is rap", list(rap) == [1], list(rap))
rn, rt = rap[1]
check("every word of it, in order", "".join(rt) == "this is what I said to you all ", rt)
check("it starts with the voice and comes back with it after the pause", rn[0][0] == 3000 and 4900 in [n[0] for n in rn] and not any(4500 <= n[0] < 4900 for n in rn), rn)
check("its notes follow each other, all on one pitch, none under 50 ms", all(a[0] + a[1] <= b[0] for a, b in zip(rn, rn[1:])) and len({n[2] for n in rn}) == 1
      and min(n[1] for n in rn) >= 50, rn)
check("the changes are at the dips between syllables", all(min((n[0] - 3000) % 150, -(n[0] - 3000) % 150) <= 20 for n in rn if n[0] < 4500), rn)
cn, ct, cs, cr = mc.chart(song, silent, words)
check("the chart has sung and rap notes in time order, each line starting a line", [k in cr for k in range(len(cn))] == [False] * 4 + [True] * len(rn) + [False] * 2
      and cs == [0, 4, 4 + len(rn)] and ct[:4] == ["la "] * 4 and ct[-2:] == ["ah ", "oh "], (cn, ct, cs, cr))
with tempfile.TemporaryDirectory() as d:
    mc.write_ultrastar(os.path.join(d, "c.txt"), cn, ct, cs, "A", "B", cr)
    txt = open(os.path.join(d, "c.txt"), encoding="utf-8").read().splitlines()
check("rap notes are written as R, sung ones as :", [x[0] for x in txt if x[0] in "R:-"] == list("::::-" + "R" * len(rn) + "-::"), txt)
plain = mc.chart(song, silent, [])
check("without lyrics nothing changes", plain[0] == mc.find_notes(song, silent) and not plain[3] and plain[2] == [] and set(plain[1]) == {"~"})
check("a line with hardly any pitch in it is rap too", list(mc.find_rap(joined(quiet, spoken(2.5, sure=0.3), spoken(.3), quiet, track([(60, 200)])), [(500.0, "psst come here"), (3700.0, "la")])) == [0])
still = lambda level: (np.full(2000, 100.0), np.full(2000, 0.05), np.full(2000, level) + np.random.default_rng(1).normal(0, 2, 2000))
said = [(1000.0, "there is nobody singing here"), (5000.0, "not a word"), (9000.0, "only the band")]
check("an instrumental with lyrics gets no rap: silence, faint leftovers of the band, drums", [mc.chart(still(v), np.zeros((1, 320000), np.float32), said)[0] for v in (-180.0, -75.0, -25.0)] == [[], [], []])
faint = joined(quiet, spoken(6), quiet)
check("nor do faint leftovers with some pitch in them", mc.find_rap((faint[0], faint[1], faint[2] - 30), said) == {})
# sung notes at the edges of a spoken line
t2 = joined(quiet, spoken(2.5), track([(None, 20), (64, 300)]), quiet)
cn, ct, cs, cr = mc.chart(t2, np.zeros((1, 160 * len(t2[0])), np.float32), [(500.0, "what I said to all of you"), (3450.0, "Oh")])
check("the next line comes in early: its note and word stay, the rap ends before it", cn[-1] == (3100, 3000, 64) and ct[-1] == "Oh " and len(cn) - 1 in cs and len(cr) == len(cn) - 1
      and all(n[0] + n[1] <= 3100 for n in cn[:-1]) and "".join(ct[:-1]) == "what I said to all of you ", (cn, ct))
t2 = joined(quiet, track([(60, 50), (62, 50), (64, 180)]), spoken(2.5), quiet)
cn, ct, cs, cr = mc.chart(t2, np.zeros((1, 160 * len(t2[0])), np.float32), [(500.0, "love you so"), (3300.0, "what I said to all of you")])
check("a note held until the spoken line starts stays whole", cn[:3] == [(500, 500, 60), (1000, 500, 62), (1500, 1800, 64)] and ct[:3] == ["love ", "you ", "so "] and min(cr) == 3 and cn[3][0] == 3300, (cn, ct))
check("a line with nobody heard, or only a music mark, isn't", mc.find_rap(joined(song, track([(None, 400)])), [(11000.0, "hello there")]) == {} and mc.find_rap(song, [(3000.0, "♪")]) == {})
short = joined(track([(60, 150)]), spoken(1.2), quiet, track([(62, 150)]), spoken(1.2), quiet, spoken(1.2, seed=9), quiet)
got = mc.find_rap(short, [(0.0, "la la"), (1500.0, "hey you there"), (3200.0, "la la"), (4700.0, "one two three"), (6400.0, "four five six")])
check("one short line that wobbles between sung ones stays sung; two in a row are rap", list(got) == [3, 4], list(got))
got = mc.rap_line(mc.line_syllables("so many many words for such a tiny little moment"), song[2], [(300, 330), (340, 360)], 50)
check("too many syllables for the time: they share notes, none lost", "".join(got[1]) == "so many many words for such a tiny little moment " and min(n[1] for n in got[0]) >= 40, got)
got = mc.rap_line(["hey "], song[2], [(300, 330), (340, 360), (390, 420)], 50)
check("fewer syllables than pauses: the pauses are bridged", got == ([(3000, 1200, 50)], ["hey "]), got)
vib = mc.find_rap(joined(quiet, track([(60, 100), (64, 100)], vib=0.4), quiet), [(500.0, "oh oh")])
check("singing with vibrato isn't rap", vib == {}, vib)

# ---- a lyric line nobody was heard for still shows (freestyle, not scored)
t3 = joined(track([(60, 200)]), quiet, quiet, quiet, track([(62, 200)]))
ms = len(t3[0]) * 10
gap = len(quiet[0]) * 10
fn, ft, fs, fk = mc.chart(t3, np.zeros((1, ms * 16), np.float32), [(0.0, "la la"), (2200.0, "whisper this"), (2000.0 + 3 * gap, "oh"), (ms + 5000.0, "after the end")])
free = [k for k in range(len(fn)) if fk.get(k) == "F"]
check("its words go on freestyle notes at its time, between the sung ones", "".join(ft[k] for k in free) == "whisper this " and fn[free[0]][0] == 2200 and free[0] in fs
      and all(a[0] + a[1] <= b[0] for a, b in zip(fn, fn[1:])) and "".join(ft).endswith("oh ") and "after" not in "".join(ft), (fn, ft))
with tempfile.TemporaryDirectory() as d:
    mc.write_ultrastar(os.path.join(d, "c.txt"), fn, ft, fs, "A", "B", fk)
    check("... written as F", sum(x.startswith("F ") for x in open(os.path.join(d, "c.txt"), encoding="utf-8")) == len(free))
check("no notes at all: no freestyle either", mc.chart(quiet, np.zeros((1, 16000), np.float32), [(0.0, "hello there")])[0] == [])

# ---- write_ultrastar round trip
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "c.txt")
    notes = [(1000, 300, 60), (1400, 300, 62), (1800, 300, 64), (4000, 500, 65), (4500, 400, 67)]
    mc.write_ultrastar(p, notes, ["a", "b", "c", "d", "e"], [0, 3, 4], "Art", "Tit")
    txt = open(p, encoding="utf-8").read().splitlines()
check("header", txt[:4] == ["#TITLE:Tit", "#ARTIST:Art", "#BPM:1500", "#GAP:0"], txt[:4])
body = [l for l in txt if l[:1] in ":-"]
check("notes and breaks in beats of 10 ms", body[:4] == [": 100 30 0 a", ": 140 30 2 b", ": 180 30 4 c", "- 399"], body)
check("a break never cuts into the note before it", body[5] == "- 450", body)
check("ends with E", txt[-1] == "E")
with tempfile.TemporaryDirectory() as d:
    mc.write_ultrastar(os.path.join(d, "c.txt"), notes[:1], ["a"], [0], "A\nB", "Song: #2")
    txt = open(os.path.join(d, "c.txt"), encoding="utf-8").read().splitlines()
check("a title with : # or a new line stays inside its header line", txt[:3] == ["#TITLE:Song   2", "#ARTIST:A B", "#BPM:1500"], txt[:3])

with tempfile.TemporaryDirectory() as d:
    mc.write_ultrastar(os.path.join(d, "c.txt"), notes[:1], ["a"], [0], "A", "T", audio="A - T é.mp3")
    check("the chart names its audio file", "#MP3:A - T é.mp3" in open(os.path.join(d, "c.txt"), encoding="utf-8").read().splitlines())
    for enc, b in [("Windows-1252", "[00:01.00]é".encode("cp1252")), ("UTF-8 with its mark", b"\xef\xbb\xbf[00:01.00]\xc3\xa9"), ("UTF-16", "[00:01.00]é".encode("utf-16"))]:
        with open(os.path.join(d, "w.lrc"), "wb") as f:
            f.write(b)
        check(f"words saved as {enc} are read", mc.parse_lrc(mc.read_lrc(os.path.join(d, "w.lrc"))) == [(1000.0, "é")], mc.read_lrc(os.path.join(d, "w.lrc")))

# ---- fetch_lrc: exact match, search fallback, duration limit (network faked)
calls = []


def fake(answers):
    def _lrclib(endpoint, params):
        calls.append(endpoint)
        a = answers[endpoint]
        if isinstance(a, Exception):
            raise a
        return a
    return _lrclib


real = mc._lrclib
try:
    nf = urllib.error.HTTPError("u", 404, "not found", {}, None)
    mc._lrclib = fake({"get": {"syncedLyrics": "[00:01.00]exact"}, "search": []})
    calls.clear()
    check("LRCLIB exact match", mc.fetch_lrc("A", "T", 200) == "[00:01.00]exact" and calls == ["get"], calls)
    mc._lrclib = fake({"get": nf, "search": [{"duration": 260, "syncedLyrics": "far"}, {"duration": 203, "syncedLyrics": "near"},
                                             {"duration": 200, "syncedLyrics": None}]})
    check("LRCLIB search fallback picks the closest synced version", mc.fetch_lrc("A", "T", 200) == "near")
    mc._lrclib = fake({"get": nf, "search": [{"duration": 260, "syncedLyrics": "live"}]})
    check("LRCLIB: a version 60 s longer is not used", mc.fetch_lrc("A", "T", 200) is None)
    mc._lrclib = fake({"get": OSError("offline"), "search": OSError("offline")})
    check("LRCLIB offline -> no lyrics, no crash", mc.fetch_lrc("A", "T", 200) is None)
    mc._lrclib = lambda e, p: {"syncedLyrics": "[00:01.00]hit"} if e == "get" and p["artist_name"] == "Singer" else [] if e == "search" else {}
    check("a file named Title - Artist finds its words too", mc.find_lrc("Song", "Singer", 200) == "[00:01.00]hit" and mc.find_lrc("", "Singer", 200) is None)
finally:
    mc._lrclib = real

sys.modules["imageio_ffmpeg"] = None  # (this computer may have it: not for these)
# Demucs failing (no ffmpeg, bad file) leaves no temp folder behind
import glob  # noqa: E402
before = set(glob.glob(os.path.join(tempfile.gettempdir(), "chart_*")))


def failing(path, stderr, code=1, ffmpeg=None):
    """separate_vocals with a stand-in for Demucs that prints `stderr` and ends with `code`; returns what the page shows."""
    real_exe, real_which = sys.executable, mc.shutil.which
    real_popen = mc.subprocess.Popen
    mc.shutil.which = lambda c: ffmpeg
    mc.subprocess.Popen = lambda cmd, **k: real_popen(
        [real_exe, "-c", f"import sys; sys.stderr.buffer.write({stderr.encode()!r}); sys.exit({code})"], **k)
    try:
        mc.separate_vocals(path, "htdemucs", None)
        return None
    except mc.ChartError as e:
        return str(e)
    finally:
        mc.shutil.which, mc.subprocess.Popen = real_which, real_popen


load = "Separating track song.m4a\nTraceback...\ndemucs.api.LoadAudioError: When trying to load using ffmpeg, got: not installed\n"
m = failing("song.m4a", load)
check("an M4A without ffmpeg says what to install, not a command line", m and "winget install ffmpeg" in m and "MP3 or WAV" in m, m)
m = failing("song.m4a", load, ffmpeg="/usr/bin/ffmpeg")
check("an M4A ffmpeg can't read either: the file is the problem", m and "couldn't be read" in m and "ffmpeg" not in m, m)
m = failing("song.mp3", load)
check("a damaged MP3 doesn't ask for ffmpeg", m and "couldn't be read" in m and "ffmpeg" not in m, m)
m = failing("song.mp3", "huggingface_hub.errors.LocalEntryNotFoundError: cannot find the requested files\n")
check("offline on the first run: says it needs the internet", m and "internet" in m, m)
m = failing("song.mp3", "100%|\u2588\u2588| 3/3\rRuntimeError: [enforce fail] not enough memory: you tried to allocate\n")
check("out of memory says so", m and "memory" in m, m)
m = failing("song.mp3", "a\nValueError: something new\n")
check("anything else: the last line of the error", m and m.endswith("(ValueError: something new)"), m)
check("separate_vocals: no temp folder left on failure", set(glob.glob(os.path.join(tempfile.gettempdir(), "chart_*"))) == before)

print("make_chart: " + (f"{fails} FAILED" if fails else "passed"))
sys.exit(1 if fails else 0)
