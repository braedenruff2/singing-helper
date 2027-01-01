#!/usr/bin/env python3
"""Serve Singing Helper locally and let it generate charts from dropped audio files.

    python tools/server.py            # then open http://127.0.0.1:8000/

Same as `python -m http.server`, plus:
- POST /api/chart runs make_chart.py on the uploaded audio and returns the UltraStar text.
- /songs/ is his karaoke songs folder (Music/Singing Helper, or SH_SONGS_DIR): UltraStar .txt files with their audio,
  in subfolders if he likes; audio without a chart too (words from a .lrc beside it, else looked up by the page). /songs/index.json lists them for tv.html; PUT /api/songs?name=x adds a file
  (&folder=Song pack: in that subfolder);
  POST /api/songs/open opens the folder on this computer. Nothing in it is ever deleted.
Listens on 127.0.0.1 only.
Works without the chart packages too (then it's just the web server and "Make notes" stays hidden).
"""
import argparse
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import traceback
import unicodedata
import urllib.parse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import make_chart as mc  # noqa: E402  (needs numpy)
except ImportError:
    mc = None
# packages "Make notes from audio" needs (Demucs only when separating); checked without importing them
CHART_PACKAGES = ("numpy", "soundfile", "torch", "torchaudio", "torchcrepe")


def chart_ready():
    return mc is not None and all(importlib.util.find_spec(p) is not None for p in CHART_PACKAGES)

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_UPLOAD = 200 * 1024 * 1024
LOCK = threading.Lock()  # one separation at a time; they're memory hungry


AUDIO = (".mp3", ".m4a", ".ogg", ".opus", ".wav", ".flac", ".webm")
VIDEO = (".mp4", ".m4v")  # karaoke videos: the words are in the picture (.webm is either: the page looks)
TEXT = (".txt", ".lrc")
LOCAL = ("127.0.0.1", "localhost")


def songs_dir():
    if os.environ.get("SH_SONGS_DIR"):
        return os.path.abspath(os.environ["SH_SONGS_DIR"])
    home = os.path.expanduser("~")
    music = os.path.join(home, "Music")
    return os.path.join(music if os.path.isdir(music) else home, "Singing Helper")


def same(name):
    """Names compared the way people see them: capitals and the two ways of writing an accent don't matter."""
    return unicodedata.normalize("NFC", name).casefold()


def chart_head(folder, name):
    """The start of an UltraStar chart; None for any other .txt (a readme, plain lyrics), which is no song."""
    try:
        with open(os.path.join(folder, name), "rb") as f:
            head = f.read(8192)
    except OSError:
        return None
    return head if re.search(rb"^\s*(?:\xef\xbb\xbf|\xff\xfe|\xfe\xff)?\s*#\s*[A-Za-z0-9]+\s*:", head.replace(b"\0", b""), re.M) else None


def named_files(head, *tags):
    """The file names a chart gives for these tags (#MP3:x.mp3), without folders, in the order of the tags."""
    named = []
    for tag in tags:
        m = re.search(rb"^\s*(?:\xef\xbb\xbf)?#" + tag + rb":([^\r\n]*)", head, re.M | re.I)
        if m and m.group(1).strip():
            for enc in ("utf-8", "cp1252"):
                try:
                    named.append(re.split(r"[\\/]", m.group(1).decode(enc).strip())[-1])
                    break
                except UnicodeDecodeError:
                    pass
    return named


def find_audio(head, chart, files, root):
    """The chart's audio in its own folder: the name it gives, else the same name as the .txt, else the only audio there."""
    audio = [f for f in files if f.lower().endswith(AUDIO)]
    for want in named_files(head, b"AUDIO", b"MP3"):
        for f in audio + [f for f in files if f.lower().endswith(VIDEO)]:  # (a chart's sound can be its video's)
            if same(f) == same(want):
                return f
    stem = same(os.path.splitext(chart)[0])
    for f in audio:
        if same(os.path.splitext(f)[0]) == stem:
            return f
    return audio[0] if len(audio) == 1 and not root else None


def list_songs(top):
    """[{"txt": "songs/...", "audio": "songs/..."}] for every .txt under the folder, in name order; then its audio that has no
    chart ({"audio": ..., "lrc": ...}), karaoke videos too, but not in a chart's own folder (there it's an instrumental or vocals-only extra)."""
    out = []
    for folder, dirs, files in os.walk(top):
        dirs[:] = sorted((d for d in dirs if not d.startswith(".")), key=same)
        rel = os.path.relpath(folder, top)
        parts = [] if rel == "." else rel.split(os.sep)
        if len(parts) > 5:
            dirs[:] = []
        url = lambda f: "songs/" + "/".join(urllib.parse.quote(p) for p in parts + [f])  # noqa: E731
        files = sorted((f for f in files if not f.startswith(".")), key=same)
        used, background = set(), set()  # background: a chart's video, by its #VIDEO or its own name
        for f in files:
            head = chart_head(folder, f) if f.lower().endswith(".txt") else None
            if head is not None:
                a = find_audio(head, f, files, not parts)
                used.add(a)
                background.update(same(n) for n in named_files(head, b"VIDEO") + [os.path.splitext(f)[0] + v for v in VIDEO])
                out.append({"txt": url(f), **({"audio": url(a)} if a else {})})
        if parts and used:
            continue
        lrc = {same(os.path.splitext(f)[0]): f for f in files if f.lower().endswith(".lrc")}
        for f in files:
            if f.lower().endswith(AUDIO + VIDEO) and f not in used and same(f) not in background:
                words = lrc.get(same(os.path.splitext(f)[0]))
                out.append({"audio": url(f), **({"lrc": url(words)} if words else {})})
    return out


def safe_name(name):
    """A plain file name for an added song, or None: no folders, nothing Windows can't store, only charts and audio."""
    name = unicodedata.normalize("NFC", re.split(r"[\\/]", name or "")[-1])
    name = re.sub(r'[<>:"|?*\x00-\x1f]', "_", name).strip().strip(".")
    if re.match(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\.|$)", name):
        name = "_" + name
    stem, ext = os.path.splitext(name)
    return stem[:120] + ext if stem and ext.lower() in AUDIO + VIDEO + TEXT else None


def safe_folder(rel):
    """The subfolder an added song pack goes in, as a list of plain names ([]: the songs folder itself)."""
    out = []
    for p in re.split(r"[\\/]", rel or ""):
        p = re.sub(r'[<>:"|?*\x00-\x1f]', "_", unicodedata.normalize("NFC", p)).strip().lstrip(".")[:80].strip(" .")
        if re.match(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\.|$)", p):
            p = "_" + p
        if p:
            out.append(p)
    return out[:5]


class NoSinging(Exception):
    """The audio has no sung notes (an instrumental, or silence): there's no chart to make."""


def build_chart(audio_path, artist, title, opts, name=None):
    vocals = audio_path if opts.no_separate else mc.separate_vocals(audio_path, opts.demucs_model, opts.device)
    try:
        return _build(audio_path, vocals, artist, title, opts, name)
    finally:
        if vocals != audio_path:  # <tmp>/<model>/<name>/vocals.wav: remove Demucs' temp folder
            shutil.rmtree(os.path.dirname(os.path.dirname(os.path.dirname(vocals))), ignore_errors=True)


def _build(audio_path, vocals, artist, title, opts, name=None):
    sound = mc.load_16k(vocals)
    notes = mc.find_notes(mc.track_pitch(sound.mean(axis=0), opts.crepe_model, opts.device), sound)
    if not notes:  # a chart with no notes is "Not a valid UltraStar file" on the page: say why instead
        raise NoSinging("no singing found in this audio (an instrumental?): there are no notes to make a chart from")
    lrc = mc.fetch_lrc(artist, title, sound.shape[1] / 16000) if title else None
    texts, starts = mc.attach_lyrics(notes, mc.parse_lrc(lrc)) if lrc else (["~"] * len(notes), [])
    out = audio_path + ".txt"
    name = os.path.splitext(name or os.path.basename(audio_path))[0]
    mc.write_ultrastar(out, notes, texts, starts, artist, title or name)
    with open(out, encoding="utf-8") as f:
        return f.read(), len(notes), bool(lrc)


class Handler(SimpleHTTPRequestHandler):
    opts = None
    ready = None  # set in main(); tests may set it
    # Windows can map .js to text/plain in the registry, and browsers refuse ES modules served that way
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript",
                      ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".html": "text/html",
                      ".json": "application/json", ".txt": "text/plain", ".mp4": "video/mp4", ".m4v": "video/mp4"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def local(self, need_origin=False):
        """Only this computer's own page may see or change his songs (not a website that points its name at 127.0.0.1)."""
        host = urllib.parse.urlparse("//" + self.headers.get("Host", "")).hostname
        origin = self.headers.get("Origin", "")
        return host in LOCAL and ((not origin and not need_origin) or urllib.parse.urlparse(origin).hostname in LOCAL)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/health"):
            ready = chart_ready() if self.ready is None else self.ready
            return self.reply(200 if ready else 404, {"ok": ready})
        if path == "/api/songs" or path.startswith("/songs/"):
            if not self.local():
                return self.reply(403, {"error": "forbidden"})
            if path == "/api/songs":
                return self.reply(200, {"folder": songs_dir()})
            if path == "/songs/index.json":
                return self.reply(200, list_songs(songs_dir()))
            return self.song_file(urllib.parse.unquote(path[len("/songs/"):]))
        return super().do_GET()

    def song_file(self, rel):
        """One file of the songs folder, whole or the part asked for (the browser asks for parts of long audio)."""
        top = os.path.realpath(songs_dir())
        full = os.path.realpath(os.path.join(top, *rel.split("/")))
        if not full.startswith(top + os.sep) or not full.lower().endswith(AUDIO + VIDEO + TEXT) or not os.path.isfile(full):
            return self.reply(404, {"error": "no such song"})
        size = os.path.getsize(full)
        start, end, part = 0, size - 1, False
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "").strip())
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start, end = int(m.group(1)), min(size - 1, int(m.group(2) or size - 1))
            else:
                start = max(0, size - int(m.group(2)))
            if start >= size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                return self.end_headers()
            part = True
        self.send_response(206 if part else 200)
        self.send_header("Content-Type", self.guess_type(full))
        self.send_header("Accept-Ranges", "bytes")
        if part:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        try:
            with open(full, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    b = f.read(min(left, 1 << 18))
                    if not b:
                        break
                    self.wfile.write(b)
                    left -= len(b)
        except (BrokenPipeError, ConnectionError):
            self.close_connection = True  # the browser had enough (another song, a pause): normal

    def do_PUT(self):
        u = urllib.parse.urlparse(self.path)
        self.close_connection = True
        if u.path != "/api/songs":
            return self.reply(404, {"error": "not found"})
        if not self.local(need_origin=True):
            return self.reply(403, {"error": "forbidden origin"})
        q = urllib.parse.parse_qs(u.query)
        given = q.get("name", [""])[0]
        name = safe_name(given)
        try:
            n = int(self.headers.get("Content-Length", -1))
        except ValueError:
            n = -1
        if not name:
            if given.lower().endswith((".zip", ".rar", ".7z")):
                return self.refuse(n, 400, "unpack it first (right-click, Extract all), then add the folder")
            return self.refuse(n, 400, "only UltraStar .txt, .lrc, audio and video files (" + " ".join(AUDIO + VIDEO) + ")")
        if n < 0 or n > MAX_UPLOAD:
            return self.refuse(n, 400, "too big (200 MB at most)")
        top = os.path.join(songs_dir(), *safe_folder(q.get("folder", [""])[0]))
        part = None
        try:
            os.makedirs(top, exist_ok=True)
            fd, part = tempfile.mkstemp(prefix=".adding-", dir=top)
            left = n
            with os.fdopen(fd, "wb") as f:
                while left:
                    b = self.rfile.read(min(left, 1 << 20))
                    if not b:
                        break
                    f.write(b)
                    left -= len(b)
            if left:
                return self.reply(400, {"error": "cut off, try again"})
            os.replace(part, os.path.join(top, name))  # the same file added again: the new one
            part = None
            return self.reply(200, {"ok": True, "name": name})
        except OSError as e:
            return self.reply(500, {"error": "couldn't save it: " + (e.strerror or str(e))})
        finally:
            if part and os.path.exists(part):
                os.remove(part)

    def refuse(self, n, code, why):
        """Answer, then read a little of the file, so the browser gets the message and not a reset connection."""
        self.reply(code, {"error": why})
        self.wfile.flush()
        left = min(max(n, 0), 8 << 20)
        self.connection.settimeout(2)
        try:
            while left > 0:
                b = self.rfile.read(min(left, 1 << 16))
                if not b:
                    break
                left -= len(b)
        except OSError:
            pass

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        # a refused request's body is never read: close the connection after the answer, or the unread body would be
        # taken for the next request on the same connection
        if u.path == "/api/songs/open":
            self.close_connection = True
            if not self.local(need_origin=True):
                return self.reply(403, {"error": "forbidden origin"})
            return self.open_folder()
        if u.path != "/api/chart":
            self.close_connection = True
            return self.reply(404, {"error": "not found"})
        if not (chart_ready() if self.ready is None else self.ready):
            self.close_connection = True
            return self.reply(503, {"error": "install the chart packages first: pip install -r tools/requirements.txt"})
        # only accept requests from the page itself
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlparse(origin).hostname not in ("127.0.0.1", "localhost"):
            self.close_connection = True
            return self.reply(403, {"error": "forbidden origin"})
        q = urllib.parse.parse_qs(u.query)
        try:
            n = int(self.headers.get("Content-Length", 0))
        except ValueError:
            n = -1
        if n <= 0 or n > MAX_UPLOAD:  # (the page checks the size first, so a too-big file never gets here)
            self.close_connection = True
            return self.reply(400, {"error": "send the audio file as the request body (max 200 MB)"})
        name = os.path.basename(q.get("name", ["song.mp3"])[0]) or "song.mp3"
        # saved as song.<ext>: a long name (~85 CJK characters is 255 bytes) is "File name too long" on disk; the
        # chart's title still comes from the real name
        ext = os.path.splitext(name)[1].lower()
        ext = ext if 1 < len(ext) <= 6 and ext[1:].isalnum() else ".mp3"
        tmp = tempfile.mkdtemp(prefix="upload_")
        path = os.path.join(tmp, "song" + ext)
        try:
            with open(path, "wb") as f:
                left = n
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            if left:  # the upload was cut off: don't make a chart from half a song
                code, obj = 400, {"error": "upload incomplete, try again"}
            else:
                with LOCK:
                    text, count, has_lyrics = build_chart(path, q.get("artist", [""])[0], q.get("title", [""])[0], self.opts, name)
                code, obj = 200, {"chart": text, "notes": count, "lyrics": has_lyrics}
        except (NoSinging, mc.ChartError) as e:
            code, obj = 422, {"error": str(e)}
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            code, obj = 500, {"error": str(e)}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)  # uploads can be 200 MB; don't leave them in the temp folder
        self.reply(code, obj)

    def open_folder(self):
        top = songs_dir()
        try:
            os.makedirs(top, exist_ok=True)
            if os.name == "nt":
                os.startfile(top)  # noqa: S606
            else:
                subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", top], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return self.reply(200, {"ok": True})
        except OSError as e:
            return self.reply(500, {"error": str(e)})

    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--device", default=None, help="cpu, cuda or mps")
    ap.add_argument("--demucs-model", default="htdemucs")
    ap.add_argument("--crepe-model", default="full", choices=["full", "tiny"])
    ap.add_argument("--no-separate", action="store_true", help=argparse.SUPPRESS)  # for tests
    Handler.opts = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", Handler.opts.port), partial(Handler, directory=APP_DIR))
    print(f"Singing Helper on http://127.0.0.1:{Handler.opts.port}/  (karaoke: /tv.html, songs in {songs_dir()})", file=sys.stderr)
    if not chart_ready():
        print("(\"Make notes from audio\" is off: pip install -r tools/requirements.txt to turn it on)", file=sys.stderr)
    srv.serve_forever()


if __name__ == "__main__":
    main()
