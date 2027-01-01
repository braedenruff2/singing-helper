#!/usr/bin/env python3
"""Generate an UltraStar karaoke chart (vocal notes + lyrics) from an audio file.

    pip install -r tools/requirements.txt
    python tools/make_chart.py song.mp3 --artist "Artist" --title "Title" -o song.txt

Pipeline: Demucs isolates the vocals -> CREPE tracks their pitch every 10 ms ->
pitch is cut into notes -> LRCLIB synced lyrics are spread over the notes.
Load the result in Singing Helper with "Load UltraStar .txt" while the song plays.
Use audio you own (e.g. a purchased download); Spotify streams can't be used.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

import numpy as np

MS_PER_BEAT = 10  # chart resolution; UltraStar BPM = 60000 / (MS_PER_BEAT * 4)


class ChartError(Exception):
    """No chart can be made from this file, said in words the page can show."""


# ---------------------------------------------------------------- audio
def ffmpeg():
    """The ffmpeg program: the computer's own, or the one that comes with the karaoke screen's setup (imageio-ffmpeg)."""
    own = shutil.which("ffmpeg")
    if own:
        return own
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        return None


def unreadable(path):
    """Why Demucs / soundfile couldn't read the file. MP3, WAV, FLAC and OGG need nothing else; M4A (iTunes) does."""
    ext = os.path.splitext(path)[1].lower()
    if ext not in (".mp3", ".wav", ".flac", ".ogg") and not ffmpeg():
        return (f"reading {ext or 'this kind of'} files needs ffmpeg: install it (on Windows: winget install ffmpeg) and "
                "start Singing Helper again, or convert the song to MP3 or WAV first")
    return "this file couldn't be read as music (damaged, copy-protected or not an audio file?)"


def run_shown(cmd):
    """Run cmd with its messages and progress shown as usual; returns (exit code, the last few KB of them)."""
    p = subprocess.Popen(cmd, stderr=subprocess.PIPE)
    tail = b""
    try:
        while chunk := p.stderr.read1(4096):
            tail = (tail + chunk)[-8000:]
            sys.stderr.write(chunk.decode("ascii", "replace").replace("\ufffd", "#"))  # any console can show this
            sys.stderr.flush()
        return p.wait(), tail.decode("utf-8", "replace")
    except BaseException:
        p.kill()
        raise
    finally:
        p.stderr.close()


def why_failed(path, code, log):
    if "LoadAudioError" in log or "Could not load file" in log:
        return unreadable(path)
    if re.search(r"ConnectionError|ConnectError|LocalEntryNotFound|URLError|getaddrinfo|Max retries|Name or service", log):
        return "the first run downloads the voice separation model (about 80 MB): connect to the internet and try again"
    if re.search(r"MemoryError|not enough memory|out of memory", log, re.I) or code in (-9, 137):
        return "not enough free memory to separate the vocals: close other programs and try again"
    last = [x.strip() for x in re.split(r"[\r\n]+", log) if x.strip()]
    return "separating the vocals failed" + (f" ({last[-1][:200]})" if last else f" (code {code})")


def separate_vocals(path, model, device):
    out = tempfile.mkdtemp(prefix="chart_")
    if os.path.splitext(path)[1].lower() not in (".mp3", ".wav", ".flac", ".ogg") and not shutil.which("ffmpeg") and ffmpeg():
        whole = os.path.join(out, "song.wav")  # Demucs only looks for an ffmpeg that's on the PATH
        if subprocess.run([ffmpeg(), "-v", "error", "-i", path, "-vn", "-ac", "2", "-ar", "44100", whole], stdin=subprocess.DEVNULL).returncode:
            shutil.rmtree(out, ignore_errors=True)
            raise ChartError(unreadable(path))
        path = whole
    cmd = [sys.executable, "-m", "demucs", "--two-stems=vocals", "-n", model, "-o", out, path]
    if device:
        cmd[3:3] = ["-d", device]
    print("Separating vocals (first run downloads the model, ~80 MB)...", file=sys.stderr)
    try:
        code, log = run_shown(cmd)
        if code:
            raise ChartError(why_failed(path, code, log))
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)  # no half-made temp folder left behind
        raise
    name = os.path.splitext(os.path.basename(path))[0]
    return os.path.join(out, model, name, "vocals.wav")


def load_16k(path):
    """The sound at 16 kHz as (channels, samples)."""
    import soundfile as sf
    import torch
    import torchaudio.functional as AF

    try:
        x, sr = sf.read(path, dtype="float32", always_2d=True)
    except sf.LibsndfileError as e:  # M4A and other types soundfile doesn't know: ffmpeg, when it's there
        r = ffmpeg() and subprocess.run([ffmpeg(), "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                                      stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
        if not r or r.returncode or not r.stdout:
            raise ChartError(unreadable(path)) from e
        return np.frombuffer(r.stdout, dtype="<f4").copy()[None]
    x = torch.from_numpy(x.T.copy())
    if sr != 16000:
        x = AF.resample(x, sr, 16000)
    return x.numpy()


def load_mono_16k(path):
    return load_16k(path).mean(axis=0)


NO_SINGING = "no singing found in this audio (an instrumental, or a karaoke version without the singer?)"


def loudness(sound):
    """How loud the loud moments are, in dB (64 ms windows; 98%: a song with one short sung part still has them)."""
    x = sound.mean(axis=0)
    n = len(x) // 1024
    return 20 * np.log10(np.percentile(np.sqrt((x[:n * 1024].reshape(n, 1024) ** 2).mean(axis=1)), 98) + 1e-9) if n else -180.0


# 1 Jan 2027, 60 s each from ccMixter: eight songs' voices were 0-7 dB under the song, what ten of sixteen instrumentals left there
# 28-63 dB (the other six have a cello, a guitar lead or voice samples that Demucs takes for a singer: 7-15 dB, not told apart).
def check_singing(vocals, song, under_db=25):
    """Stops (ChartError) when the separated voice is only what the band left there, before the slow pitch tracking: those
    leftovers hold a pitch here and there, and used to become a chart of notes nobody sings."""
    if loudness(vocals) < loudness(song) - under_db:
        raise ChartError(NO_SINGING)


# ---------------------------------------------------------------- pitch
# 1 Jan 2027: CREPE on a processor spent nearly all its time in convolutions with very long filters (512 and 64 samples). The same
# sums done as a matrix product (the first layer) and through the Fourier transform (the others) are about 7 times faster: 38 ->
# 280 frames a second on 2 cores, 100 of them being a second of song. The result is the same (within 0.000001; tests/real-quick.py).
def quicken(net):
    """Swaps the convolutions of torchcrepe's network for faster ones that give the same numbers."""
    import torch

    class Direct(torch.nn.Module):
        def __init__(self, conv):
            super().__init__()
            self.w, self.b, self.step = conv.weight.detach()[:, 0, :, 0].contiguous(), conv.bias.detach(), conv.stride[0]

        def forward(self, x):  # (batch, 1, time, 1) -> (batch, filters, time, 1)
            windows = x[:, 0, :, 0].unfold(1, self.w.shape[1], self.step)
            return torch.nn.functional.linear(windows, self.w, self.b).transpose(1, 2)[..., None]

    class Fourier(torch.nn.Module):
        def __init__(self, conv):
            super().__init__()
            self.raw, self.b, self.n = conv.weight.detach()[..., 0], conv.bias.detach()[None, :, None], 0

        def forward(self, x):  # (batch, channels, time, 1) -> (batch, filters, time - filter length + 1, 1)
            x = x[..., 0]
            size = next(n for n in (64, 72, 81, 96, 128, 144, 162, 192, 256, 384, 512, 768, 1024, 1536, 2048) if n >= x.shape[2])  # quick ones
            if size != self.n:
                self.n, self.w = size, torch.fft.rfft(self.raw, size).conj().permute(2, 1, 0).contiguous()
            y = torch.bmm(torch.fft.rfft(x, size).permute(2, 0, 1), self.w).permute(1, 2, 0)
            return (torch.fft.irfft(y, size)[..., :x.shape[2] - self.raw.shape[2] + 1] + self.b)[..., None]

    net.conv1 = Direct(net.conv1)
    for k in range(2, 7):
        setattr(net, f"conv{k}", Fourier(getattr(net, f"conv{k}")))
    whole = net.forward  # 64 frames at a time: as quick, and 1024 at once took over 3 GB of memory
    net.forward = lambda x, embed=False: torch.cat([whole(part, embed) for part in x.split(64)])


def track_pitch(audio16k, model, device):
    import torch
    import torchcrepe

    hop = 160  # 10 ms
    a = torch.from_numpy(audio16k)[None]
    print("Tracking pitch...", file=sys.stderr)
    if (device or "cpu") == "cpu" and getattr(torchcrepe.infer, "capacity", None) != model:
        torchcrepe.load.model("cpu", model)
        try:
            quicken(torchcrepe.infer.model)
        except (AttributeError, RuntimeError, IndexError):  # another version of torchcrepe, built differently: as it comes
            torchcrepe.load.model("cpu", model)
    f0, per = torchcrepe.predict(a, 16000, hop, 65.0, 1100.0, model, batch_size=1024,
                                 device=device or "cpu", return_periodicity=True,
                                 decoder=torchcrepe.decode.viterbi)
    per = torchcrepe.filter.median(per, 3)
    f0 = f0[0].numpy()
    per = per[0].numpy()
    # loudness per frame, to drop near-silent bleed (windows centred on the frame times, like CREPE's padded frames)
    n = len(f0)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio16k, (512, hop * n + 1024)), 1024)[::hop][:n]
    rms = np.sqrt((frames ** 2).mean(axis=1))
    db = 20 * np.log10(rms + 1e-9)
    return f0, per, db


# per_th 0.35 (was 0.45, 30 Dec): with backing vocals CREPE is less sure of the lead, and notes went missing (it never followed
# a harmony a third or a fifth away instead). tests/real-chart.py, 4 singers over a band: +1.1 points on the right note, +1.6 of
# the notes found, no more notes where nobody sings; lower than 0.35 starts to let the band in.
def to_notes(f0, per, db, per_th=0.35, db_floor=None, min_ms=90, split_semitones=0.7):
    """Cut a 10 ms pitch track into notes: [(start_ms, dur_ms, midi)]."""
    if db_floor is None:
        db_floor = np.percentile(db, 95) - 35
    voiced = (per > per_th) & (db > db_floor) & (f0 > 0)
    midi = np.where(voiced, 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440.0), np.nan)
    notes = []
    i, n, least = 0, len(midi), int(min_ms / 10)
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i
        while j < n and voiced[j]:
            j += 1
        notes += held(midi, i, j, split_semitones, least)
        i = j
    # merge same-pitch neighbours separated by tiny gaps (consonants)
    merged = []
    for s, d, m in notes:
        if merged and merged[-1][2] == m and s - (merged[-1][0] + merged[-1][1]) <= 6:
            ps, pd, pm = merged[-1]
            merged[-1] = (ps, s + d - ps, pm)
        else:
            merged.append((s, d, m))
    return [(s * 10, d * 10, m) for s, d, m in merged]


# 30 Dec 2026: pieces under 90 ms used to be thrown away, and in fast or gliding singing that was most of what was missing
# (the pitch itself was right). Measured in tests/real-song.py and against listeners' notes (Vocadito): see README, Tests.
def held(midi, i, j, th, least):
    """The notes [(start, frames, midi)] of one voiced run midi[i:j], each at least `least` frames."""
    notes, a = [], i
    pieces = split_run(midi[i:j], i, th)
    for s, d, m in pieces + [(j, least, None)]:
        if d < least:
            continue
        # short pieces in a row (a quick syllable that glides, a wide vibrato): one note where most of it stays near one pitch
        if s - a >= least:
            for s2, d2, m2 in split_run(midi[a:s], a, 2 * th + 0.1):
                x = midi[s2:s2 + d2]
                if d2 >= least and np.mean(np.abs(x - np.median(x)) <= 0.75) >= 0.5:
                    notes.append([s2, s2 + d2, m2])
        if m is not None:
            notes.append([s, s + d, m])
        a = s + d
    # what's left between them belongs to the note it's within a semitone of: first the next one (sliding up into it)
    for k, (s, _, m) in enumerate(notes):
        first = notes[k - 1][1] if k else i
        while s > first and abs(midi[s - 1] - m) <= 1:
            s -= 1
        notes[k][0] = s
        if k:
            notes[k - 1][1] = reach(midi, first, s, notes[k - 1][2])
    if notes:
        notes[-1][1] = reach(midi, notes[-1][1], j, notes[-1][2])
    return [(s, e - s, m) for s, e, m in notes]


def reach(midi, e, limit, m):
    """How far a note that ends at e goes on within a semitone of m."""
    while e < limit and abs(midi[e] - m) <= 1:
        e += 1
    return e


def split_run(run, offset, th):
    """Split a voiced run where the pitch settles on a new semitone (ignores vibrato)."""
    out = []
    start = 0
    k = 0
    while k < len(run):
        cur = np.median(run[start:k + 1])
        # a change must hold for 4 frames (40 ms) to count, so vibrato doesn't split notes
        if k - start >= 4 and np.all(np.abs(run[k:k + 4] - cur) > th) and k + 4 <= len(run):
            out.append((offset + start, k - start, int(round(np.median(run[start:k])))))
            start = k
        k += 1
    out.append((offset + start, len(run) - start, int(round(np.median(run[start:])))))
    return out


def split_repeats(notes, audio16k, depth_db=8, near_ms=100, min_ms=60):
    """Cut a note where the voice dips and comes back at the same pitch ("la la la" on one note): the pitch never
    leaves, but the loudness (25 ms windows) falls at least depth_db under what's just before and just after."""
    if not notes:
        return notes
    n, w, near = len(audio16k) // 160 + 1, 400, near_ms // 10
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio16k, (w // 2, w + 160)), w)[::160][:n]
    db = 20 * np.log10(np.sqrt((frames ** 2).mean(axis=1)) + 1e-9)
    gap = max(1, min_ms // 10)
    out = []
    for s, d, m in notes:
        cur, end = s // 10, (s + d) // 10
        for k in range(cur + gap, min(end - gap, n - 1)):
            if k - cur >= gap and db[k] == db[max(0, k - 3):k + 4].min() \
                    and min(db[max(0, k - near):k].max(), db[k + 1:k + 1 + near].max()) - db[k] >= depth_db:
                out.append((cur * 10, (k - cur) * 10, m))
                cur = k
        out.append((cur * 10, s + d - cur * 10, m))
    return out


# over_db 7, near_ms 100 (30 Dec, tests/real-song.py and four more ccMixter songs with the lead alone beside them, 90 s each):
# notes charted while the lead rests 46.8 -> 29.3 s, 0.1 points of the lead's time lost; from 6 dB on, whole lead notes go.
def drop_backing(notes, sound, over_db=7, floor_db=-22, near_ms=100, most=0.25):
    """Leave out the notes sung by backing singers: a mix puts the lead in one place and spreads the others left and right.

    sound: the separated vocals, (2, samples) at 16 kHz. For each note (with what's sung within near_ms of it): how much of
    the sound lies outside the lead's place, compared with the usual for this song's loud notes. Mono sound says nothing,
    and when that would be more than `most` of the singing it's a duet or an odd mix: all notes stay."""
    if len(notes) < 2 or len(sound) != 2:
        return notes
    cov = np.array([sound[:, s * 16:(s + d) * 16] @ sound[:, s * 16:(s + d) * 16].T for s, d, _ in notes], dtype=float)
    total = cov.sum(axis=0)
    if not np.trace(total) > 0:
        return notes
    lead = np.linalg.eigh(total)[1][:, -1]  # the left/right balance most of the sound has

    def outside(c):
        whole = np.trace(c, axis1=1, axis2=2) + 1e-12
        return 10 * np.log10(np.maximum(whole - np.einsum("i,nij,j->n", lead, c, lead), 1e-12 * whole) / whole)

    start = np.array([s for s, _, _ in notes])
    length = np.array([d for _, d, _ in notes])
    each, loud = outside(cov), np.trace(cov, axis1=1, axis2=2)
    order = np.argsort(each)
    usual = each[order][np.searchsorted(np.cumsum(loud[order]), loud.sum() / 2)]
    near = np.array([cov[(start < s + d + near_ms) & (start + length > s - near_ms)].sum(axis=0) for s, d, _ in notes])
    out = outside(near) - max(usual, floor_db) > over_db
    if length[out].sum() > most * length.sum():
        return notes
    return [n for n, o in zip(notes, out) if not o]


def find_notes(track, sound):
    """The chart's notes from track_pitch's result and the vocals it came from, (channels, samples)."""
    return drop_backing(split_repeats(to_notes(*track), sound.mean(axis=0)), sound)


# ---------------------------------------------------------------- lyrics
MAX_DURATION_DIFF_S = 10  # same rule as lyrics.js: a version this much longer/shorter would be out of sync


def _lrclib(endpoint, params):
    req = urllib.request.Request("https://lrclib.net/api/" + endpoint + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": "SingingHelper/0.1"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


def fetch_lrc(artist, title, duration_s):
    """Synced lyrics from LRCLIB: exact match first, then a search (like the app's lyrics.js)."""
    try:
        j = _lrclib("get", {"artist_name": artist, "track_name": title, "duration": int(round(duration_s))})
        if j.get("syncedLyrics"):
            return j["syncedLyrics"]
    except Exception:  # noqa: BLE001  (404 = no exact match; fall through to the search)
        pass
    try:
        hits = _lrclib("search", {"artist_name": artist, "track_name": title})
    except Exception as e:  # noqa: BLE001
        print(f"LRCLIB lookup failed ({e}); continuing without lyrics", file=sys.stderr)
        return None
    hits = [h for h in hits if h.get("syncedLyrics") and abs((h.get("duration") or 0) - duration_s) <= MAX_DURATION_DIFF_S]
    hits.sort(key=lambda h: abs(h["duration"] - duration_s))
    return hits[0]["syncedLyrics"] if hits else None


def find_lrc(artist, title, duration_s):
    """Lyrics for a song known by its file's name: "Title - Artist" too, when "Artist - Title" finds none (as the karaoke screen does)."""
    return fetch_lrc(artist, title, duration_s) or (fetch_lrc(title, artist, duration_s) if artist and title else None)


def read_lrc(path):
    """A lyrics file as text: UTF-8 or UTF-16, or the Windows code page older ones are saved in."""
    with open(path, "rb") as f:
        b = f.read()
    if b[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return b.decode("utf-16", "replace")
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp1252", "replace")


def parse_lrc(text):
    """[(ms, words)] sorted, read like the app does (lyrics.js parseLrc), without the word times."""
    # [offset:+500]: the lyrics should show 500 ms earlier
    om = re.search(r"^\s*\[offset:\s*([+-]?\d+)\s*\]", text, re.I | re.M)
    off = int(om.group(1)) if om else 0
    lines = []
    for raw in re.split(r"\r\n|\r|\n", text):
        lm = re.match(r"\s*((?:\[\d+:\d+(?:[.:]\d+)?\])+)(.*)$", raw)  # stamps at the line start; later ones are word times
        if not lm:
            continue
        body = re.sub(r"<\d+:\d+(?:[.:]\d+)?>|\[[^\]]*\]", "", lm.group(2)).strip()
        for mm, ss, fr in re.findall(r"\[(\d+):(\d+)(?:[.:](\d+))?\]", lm.group(1)):
            lines.append(((int(mm) * 60 + float(ss + "." + (fr or "0"))) * 1000 - off, body))
    lines.sort(key=lambda x: x[0])
    # a positive offset can put lines before the song starts: only the last of those is showing at 0
    first_on = next((i for i, (t, _) in enumerate(lines) if t >= 0), len(lines))
    if first_on < len(lines) and lines[first_on][0] == 0:
        lines = lines[first_on:]
    elif first_on > 1:
        lines = lines[first_on - 1:]
    out = []
    for t, body in lines:
        t = max(0.0, t)
        if out and out[-1][0] == t:  # a line and its translation at the same moment: the first one is sung
            out[-1] = (t, out[-1][1] or body)
        else:
            out.append((t, body))
    # an empty line shorter than 3 s is only a breath: the line before it runs on to the next one
    return [(t, b) for (t, b), nxt in zip(out, [x[0] for x in out[1:]] + [float("inf")]) if b or nxt - t > 3000]


# The syllables, line rules and chart format below are the same as notes.js ("Make notes from this song"):
# change both together (tests/chart-parity.mjs compares them).
VOWELS = set("aeiouyAEIOUYàáâäèéêëìíîïòóôöùúûüÀÁÂÄÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜ")
DIGRAPHS = ("ng", "ck", "sh", "ch", "th", "ph", "wh", "gh")
# Chinese characters, kana and Hangul: each one is sung on its own note
_CJK = "\u3005-\u3007\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fd-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff6f\uff71-\uff9d\u1100-\u11ff\uac00-\ud7a3\U00020000-\U0003ffff"
CJK = re.compile(f"[{_CJK}]")
CJK_TOKENS = re.compile(f"[{_CJK}ー]|(?:(?![{_CJK}ー])(?:[^\\W_]|['’-]))+|(?:[^\\w]|_)+")
SMALL_KANA = set("ぁぃぅぇぉゃゅょっゎァィゥェォャュョッヮー")


def syllables(word):
    """Rough English-ish syllable split: 'singing' -> ['sing', 'ing'], 'little' -> ['lit', 'tle']."""
    if CJK.search(word):
        # one syllable per character; small kana and punctuation stay with the one before (leading punctuation with the
        # one after); a Latin run in the middle is split as a word
        out, lead = [], ""
        for tok in CJK_TOKENS.findall(word):
            if not re.search(r"[^\W_]", tok) and tok != "ー":
                if out:
                    out[-1] += tok
                else:
                    lead += tok
                continue
            if tok in SMALL_KANA and out:
                out[-1] += tok
                continue
            parts = [tok] if CJK.search(tok) or tok == "ー" else syllables(tok)
            parts[0] = lead + parts[0]
            lead = ""
            out += parts
        if lead:
            out.append(lead)
        return out or [word]
    # vowel groups (a 'y' at the very start is a consonant)
    groups = []
    i = 0
    while i < len(word):
        if word[i] in VOWELS and not (i == 0 and word[i] in "yY"):
            j = i
            while j < len(word) and word[j] in VOWELS:
                j += 1
            groups.append((i, j))
            i = j
        else:
            i += 1
    # silent final e: 'time', 'love', 'smile(s)' (but not 'the', 'be')
    if len(groups) > 1 and re.search(r"[^aeiouy]e[sd]?$", word, re.I) and groups[-1][1] - groups[-1][0] == 1 \
            and word[groups[-1][0]].lower() == "e" and not re.search(r"[^aeiouy]le$", word, re.I):
        groups.pop()
    if len(groups) < 2:
        return [word]
    cuts = []
    for (_, end), (start, _) in zip(groups, groups[1:]):
        cons = word[end:start]
        if len(cons) <= 1:
            cut = end  # V-CV: 'mu-sic'
        elif cons[:2].lower() in DIGRAPHS and len(cons) >= 2:
            cut = end + 2 if len(cons) > 2 or cons.lower() == "ng" else end  # 'sing-ing', 'mo-ther'
        else:
            cut = end + 1  # VC-CV: 'lit-tle', 'win-ter'
        cuts.append(cut)
    parts, prev = [], 0
    for c in cuts:
        parts.append(word[prev:c])
        prev = c
    parts.append(word[prev:])
    return [p for p in parts if p]


def sung_text(text):
    """The words of a line without music marks: "♪", "(Instrumental)", "[Music]" -> "" (not sung)."""
    t = re.sub("[♪♫♬♩🎵🎶]", " ", text or "")
    t = re.sub(r"[(\[]\s*(instrumental|music|intro|outro|interlude|solo|guitar solo|break)\s*[)\]]", " ", t, flags=re.I)
    return " ".join(t.split()) if re.search(r"[^\W_]", t) else ""


def line_syllables(line):
    """A line's syllables, the last of each word with its space."""
    out = []
    for w in sung_text(line).split():
        ss = syllables(w)
        ss[-1] += " "
        out += ss
    return out


def sung_lines(notes, lrc_lines):
    """For each lyric line with words: (its number, its syllables, the indexes of its notes, when it ends at the latest)."""
    # a note right after a rest may come in up to 400 ms before its line's time (a pickup); otherwise only 150 ms, so a
    # line's last syllable sung just before the next line's time stays on its own line
    at = [s + (400 if k == 0 or s - (notes[k - 1][0] + notes[k - 1][1]) >= 250 else 150)
          for k, (s, d, m) in enumerate(notes)]
    for li, (t, line) in enumerate(lrc_lines):
        sylls = line_syllables(line)
        if sylls:
            end = lrc_lines[li + 1][0] if li + 1 < len(lrc_lines) else t + 8000
            yield li, sylls, [k for k, a in enumerate(at) if t <= a < end], end


def attach_lyrics(notes, lrc_lines):
    """Give each note a syllable. Returns texts and the note indexes where lines start."""
    texts = ["~"] * len(notes)
    line_starts = []
    for _, sylls, idx, _ in sung_lines(notes, lrc_lines):
        if not idx:
            continue
        line_starts.append(idx[0])
        if len(sylls) > len(idx):  # more syllables than notes: share them out
            per = len(sylls) / len(idx)
            cut = [int(k * per + 0.5) for k in range(len(idx) + 1)]
            for k, a, b in zip(idx, cut, cut[1:]):
                texts[k] = "".join(sylls[a:b]) or "~"
        else:  # spread syllables over notes in time; leftover notes are held vowels ("~")
            span = len(idx) / len(sylls)
            for si, syl in enumerate(sylls):
                texts[idx[int(si * span)]] = syl
    return texts, line_starts


def free_lines(notes, lrc_lines, until, taken):
    """[(note, text, starts a line)] for the lyric lines no note was found for (whispered, or buried in the band), until the
    sound ends: their words on freestyle notes, which aren't scored, so that every line still shows. taken: all the notes, rap too."""
    out = []
    for li, sylls, idx, end in sung_lines(notes, lrc_lines):
        t = lrc_lines[li][0]
        a = max([t] + [s + d for s, d, _ in taken if s < t])  # a note held into the line ends first
        b = min([until, end - 150, a + max(1500, 250 * len(sylls))] + [s for s, _, _ in taken if s >= t])
        if idx or b - a < 300:
            continue
        near = min(taken, key=lambda n: abs(n[0] - t))[2]
        n = min(len(sylls), int((b - a) // 80))
        cut = [a + (b - a) * i / n for i in range(n + 1)]
        out += [((int(x), int(y) - int(x), near), "".join(sylls[round(i * len(sylls) / n):round((i + 1) * len(sylls) / n)]), i == 0)
                for i, (x, y) in enumerate(zip(cut, cut[1:]))]
    return out


# ---------------------------------------------------------------- rap and spoken lines
# 1 Jan 2027, tests/real-rap.py: the share of the voice that holds a pitch, in 3 s pieces, is 0.02-0.29 (middle of each) for seven
# rappers and 0.52-0.92 for ten singers and a mixed song, so 0.3 tells them apart.
RAP_STEADY, RAP_NEAR = 0.3, 0.4
VOICE_DB = -40  # the loud parts of a separated voice are at -7 to -24 dB; what an instrumental leaves there was at -48 and -50
LOUD_DB = 30  # how far under the song's loud singing the voice still counts as heard


def heard(db, a, b):
    """Where the voice is heard between frames a and b: [(start, end)], short gaps (consonants) bridged, clicks left out."""
    loud = db[a:b] > np.percentile(db, 95) - LOUD_DB
    edge = np.flatnonzero(np.diff(np.concatenate([[0], loud.astype(int), [0]])))
    out = []
    for x, y in zip(edge[::2], edge[1::2]):
        if out and x + a - out[-1][1] < 12:
            out[-1][1] = int(y + a)
        else:
            out.append([int(x + a), int(y + a)])
    return [(x, y) for x, y in out if y - x >= 8]


def steady(f0, per, db, a, b):
    """Share of the voice heard between frames a and b that holds a pitch: within 0.5 semitone for 120 ms."""
    parts = heard(db, a, b)
    if not parts:
        return 1.0
    midi = np.where((per > 0.35) & (f0 > 0), 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440), np.nan)
    still = np.zeros(len(midi), bool)
    w = np.lib.stride_tricks.sliding_window_view(midi[a:b], 12) if b - a >= 12 else np.empty((0, 12))
    for k in np.flatnonzero(np.ptp(w, axis=1) <= 1.0) if len(w) else []:  # (a NaN in the window compares false)
        still[a + k:a + k + 12] = True
    return sum(still[x:y].sum() for x, y in parts) / sum(y - x for x, y in parts)


def rap_line(sylls, db, parts, midi):
    """Notes [(ms, ms, midi)] and texts for a spoken line: its syllables spread over the time the voice is heard, a new one
    where it comes back after a pause, each change moved to the quietest moment near it."""
    while len(parts) > len(sylls):  # more pauses than syllables: bridge the shortest
        k = min(range(len(parts) - 1), key=lambda i: parts[i + 1][0] - parts[i][1])
        parts = parts[:k] + [(parts[k][0], parts[k + 1][1])] + parts[k + 2:]
    length = np.array([b - a for a, b in parts], float)
    share = np.ones(len(parts), int)
    for _ in range(len(sylls) - len(parts)):  # the next syllable goes where they're longest
        share[np.argmax(length / share)] += 1
    notes, texts, k = [], [], 0
    for (a, b), n in zip(parts, share):
        n_cut = max(1, min(int(n), (b - a) // 8))  # no room for 80 ms each: some share a note
        step = (b - a) / n_cut
        by, cut = int(min(5, step / 4)), [a]
        for i in range(1, n_cut):
            near = np.arange(round(a + step * i) - by, round(a + step * i) + by + 1)
            cut.append(int(near[np.argmin(db[near])]))
        cut.append(b)
        mine = sylls[k:k + n]
        k += n
        for i, (x, y) in enumerate(zip(cut, cut[1:])):
            notes.append((x * 10, (y - x) * 10, midi))
            texts.append("".join(mine[round(i * n / n_cut):round((i + 1) * n / n_cut)]))
    return notes, texts


def find_rap(track, lrc_lines, notes=(), most=RAP_STEADY, beside=RAP_NEAR):
    """{line number: (notes, texts)} for the lyric lines that are spoken: a voice is heard, but it hardly holds a pitch
    (share under most, or under beside for a line next to a spoken one; a short line on its own says too little).
    notes: the sung ones; one that lies mostly outside the line (held into it, or the next line's early start) keeps its time."""
    f0, per, db = track
    if not len(db) or np.percentile(db, 95) < VOICE_DB:
        return {}
    midi = 69 + 12 * np.log2(np.maximum(f0, 1e-6) / 440)
    lines = []
    for li, (t, line) in enumerate(lrc_lines):
        sylls = line_syllables(line)
        # until the next line, but no longer than it can take (as notes.js singingWindows): then it's the band
        end = min(lrc_lines[li + 1][0] if li + 1 < len(lrc_lines) else t + 8000, t + max(4000, 250 * len("".join(sylls).replace(" ", ""))))
        a, b = int(max(0, t - 150) // 10), int(min(len(db), (end - 150) // 10))
        if not sylls or b - a < 30:
            continue
        for s, d, _ in notes:
            x, y = s // 10, (s + d) // 10
            if 0 < min(b, y) - max(a, x) < (y - x) / 2:
                a, b = (y, b) if x < a else (a, x)
        parts = heard(db, a, b) if b - a >= 30 else []
        voice = sum(y - x for x, y in parts)
        if voice >= 40 and sum((per[x:y] > 0.35).sum() for x, y in parts) >= 0.04 * voice:  # (none at all: drums, noise)
            lines.append((li, sylls, parts, steady(f0, per, db, a, b)))
    spoken = [s < most and (sum(y - x for x, y in parts) >= 200 or any(n[3] < beside for n in lines[max(0, k - 1):k] + lines[k + 1:k + 2]))
              for k, (_, _, parts, s) in enumerate(lines)]
    for order in (range(len(lines)), reversed(range(len(lines)))):
        for k in order:
            spoken[k] = spoken[k] or lines[k][3] < beside and any(spoken[max(0, k - 1):k + 2])
    out = {}
    for (li, sylls, parts, _), yes in zip(lines, spoken):
        if not yes:
            continue
        sure = np.zeros(len(db), bool)
        for x, y in parts:
            sure[x:y] = per[x:y] > 0.35
        out[li] = rap_line(sylls, db, parts, int(round(np.median(midi[sure]))) if sure.any() else 60)
    return out


def chart(track, sound, lrc_lines):
    """Everything a chart needs: notes, their texts, the notes lines start on, and the notes that are rap ("R") or freestyle ("F")."""
    notes = find_notes(track, sound)
    rap = find_rap(track, lrc_lines, notes)
    if rap:  # the spoken lines' scraps of pitch go, and their words aren't given to the sung notes around them
        spoken = [(r[0][0], r[-1][0] + r[-1][1]) for r, _ in rap.values()]
        notes = [n for n in notes if not any(n[0] < e and n[0] + n[1] > s for s, e in spoken)]
    others = [(t, "" if li in rap else line) for li, (t, line) in enumerate(lrc_lines)]
    texts, starts = attach_lyrics(notes, others)
    rows = [(n, x, k in set(starts), None) for k, (n, x) in enumerate(zip(notes, texts))]
    for r_notes, r_texts in rap.values():
        rows += [(n, x, k == 0, "R") for k, (n, x) in enumerate(zip(r_notes, r_texts))]
    if rows:
        rows += [(n, x, first, "F") for n, x, first in free_lines(notes, others, sound.shape[1] / 16, [r[0] for r in rows])]
    rows.sort(key=lambda r: r[0][0])
    return [r[0] for r in rows], [r[1] for r in rows], [k for k, r in enumerate(rows) if r[2]], {k: r[3] for k, r in enumerate(rows) if r[3]}


# ---------------------------------------------------------------- output
def clean(s):
    return re.sub(r"[\r\n#:]", " ", s or "").strip()  # a title can't break the header it's written in


def write_ultrastar(path, notes, texts, line_starts, artist, title, kind=None, audio=None):
    bpm = 60000 / (MS_PER_BEAT * 4)
    out = [f"#TITLE:{clean(title) or 'Unknown'}", f"#ARTIST:{clean(artist) or 'Unknown'}", *([f"#MP3:{audio}"] if audio else []), f"#BPM:{bpm:g}", "#GAP:0",
           "#COMMENT:generated by Singing Helper make_chart.py"]
    starts = set(line_starts)
    prev_end = 0
    for k, ((s, d, m), txt) in enumerate(zip(notes, texts)):
        b, n = int(s // MS_PER_BEAT), max(1, int(d // MS_PER_BEAT))
        if k in starts and k > 0:  # the break goes after the previous note ends, never inside it (legato into the line)
            out.append(f"- {min(b, max(prev_end, b - 1))}")
        out.append(f"{(kind or {}).get(k, ':')} {b} {n} {m - 60} {txt}")
        prev_end = b + n
    out.append("E")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio")
    ap.add_argument("-o", "--out", help="output .txt (default: next to the audio)")
    ap.add_argument("--artist", default="")
    ap.add_argument("--title", default="")
    ap.add_argument("--lyrics", help="local .lrc file instead of looking it up on LRCLIB")
    ap.add_argument("--shift", type=int, default=0, help="the lyrics' times are this many ms early (negative: late)")
    ap.add_argument("--no-separate", action="store_true", help="audio is already an isolated vocal")
    ap.add_argument("--demucs-model", default="htdemucs")
    ap.add_argument("--crepe-model", default="full", choices=["full", "tiny"])
    ap.add_argument("--device", default=None, help="cpu, cuda or mps")
    a = ap.parse_args()

    vocals = a.audio if a.no_separate else separate_vocals(a.audio, a.demucs_model, a.device)
    try:
        sound = load_16k(vocals)
        if vocals != a.audio:
            check_singing(sound, load_16k(a.audio))
    finally:
        if vocals != a.audio:  # <tmp>/<model>/<name>/vocals.wav: Demucs' temp folder (~80 MB a song)
            shutil.rmtree(os.path.dirname(os.path.dirname(os.path.dirname(vocals))), ignore_errors=True)
    lrc = read_lrc(a.lyrics) if a.lyrics else (
        find_lrc(a.artist, a.title, sound.shape[1] / 16000) if a.title else None)
    notes, texts, starts, rap = chart(track_pitch(sound.mean(axis=0), a.crepe_model, a.device), sound,
                                     [(max(0.0, t + a.shift), line) for t, line in parse_lrc(lrc or "")])
    n_rap = list(rap.values()).count("R")
    print(f"{len(notes) - list(rap.values()).count('F')} notes found" + (f", {n_rap} of them rap" if n_rap else ""), file=sys.stderr)
    if not notes:  # an instrumental (or silence): a chart with no notes would only be "not a valid UltraStar file"
        raise ChartError(NO_SINGING)

    out = a.out or os.path.splitext(a.audio)[0] + ".txt"
    write_ultrastar(out, notes, texts, starts, a.artist, a.title, rap, os.path.basename(a.audio))
    print("wrote " + out, file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except ChartError as err:
        sys.exit(str(err))
