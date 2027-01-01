#!/usr/bin/env python3
"""Pitch bars for the songs in his own folder, made while the karaoke goes on (used by tools/server.py, for tv.html).

One song at a time, tools/make_chart.py runs as a program of its own at low priority (so the song that's playing doesn't
stutter) and its chart goes beside the audio file as an UltraStar .txt. Nothing is ever overwritten.

make_chart.py needs packages a new laptop doesn't have (Demucs, CREPE, torch). "Setup" puts them, when he asks for it, into a
Python environment of their own (%LOCALAPPDATA%\\SingingHelper\\notes on Windows, ~/.singing-helper/notes elsewhere), so his
own Python stays as it is and the whole thing can go by deleting that folder.

Env (tests): SH_NOTES_DIR (that folder), SH_CHART_TOOL (a script to run instead of make_chart.py, with this Python).
"""
import importlib.util
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
WINDOWS = os.name == "nt"
# packages make_chart.py needs; checked without importing them
PACKAGES = ("numpy", "soundfile", "torch", "torchaudio", "torchcrepe", "demucs")
TRY = "import " + ", ".join(PACKAGES)
ROOM = 5 << 30  # free space to ask for before the setup (it ends at 1.5 GB, and needs the downloads beside it)


def notes_dir():
    base = os.environ.get("LOCALAPPDATA")
    d = os.environ.get("SH_NOTES_DIR") or (os.path.join(base, "SingingHelper", "notes") if base else os.path.join(os.path.expanduser("~"), ".singing-helper", "notes"))
    return os.path.realpath(d)  # (Python from the Microsoft Store writes to another place than it says; not tried on one yet)


def own_python():
    return os.path.join(notes_dir(), "venv", "Scripts" if WINDOWS else "bin", "python.exe" if WINDOWS else "python")


def set_up():
    return os.path.isfile(os.path.join(notes_dir(), "ready")) and os.path.isfile(own_python())


def own_folders():
    """Where its programs keep their models and temporary files: in that folder too, so deleting it leaves nothing behind."""
    d = notes_dir()
    tmp = os.path.join(d, "tmp")
    os.makedirs(tmp, exist_ok=True)
    return {"TMPDIR": tmp, "TEMP": tmp, "TMP": tmp, **({"TORCH_HOME": os.path.join(d, "models"), "HF_HOME": os.path.join(d, "models")} if set_up() else {})}


def tool():
    """The command that makes a chart, or None when its packages aren't there."""
    if os.environ.get("SH_CHART_TOOL"):
        return [sys.executable, os.environ["SH_CHART_TOOL"]]
    make = os.path.join(HERE, "make_chart.py")
    if set_up():
        return [own_python(), make]
    return [sys.executable, make] if all(importlib.util.find_spec(p) is not None for p in PACKAGES) else None


def free_name(audio):
    """Where a song's chart goes: its own name with .txt, or beside a file that has that name already (lyrics, say)."""
    stem = os.path.splitext(audio)[0]
    for end in [".txt", " (notes).txt"] + [f" (notes {n}).txt" for n in range(2, 100)]:
        if not os.path.exists(stem + end):
            return stem + end
    raise OSError("too many charts beside it")


def last_line(log):
    """What a program said last, without progress bars: make_chart.py ends with its reason in plain words."""
    log = re.sub(r"\d+%\|[^|\r\n]*\|(?: *[\w.]+/[\w.]+(?: \[[^\]\r\n]*\])?)?", "\n", log)
    lines = [x.strip() for x in re.split(r"[\r\n]+", log) if x.strip()]
    return lines[-1][:300] if lines else ""


class Stopped(Exception):
    pass


class Failed(Exception):
    """No chart, with the reason in plain words."""


class Maker:
    def __init__(self, find, busy=None):
        """find() -> {url: (audio file, its words' file or None)} for the songs that have no chart yet.
        busy: a lock held while a song is worked on (the practice page's "Make notes from audio" needs the same memory)."""
        self.find, self.busy = find, busy or threading.Lock()
        self.lock = threading.Lock()
        self.wait, self.now, self.done, self.proc, self.stopping, self.thread = [], None, {}, None, False, None
        self.tidy = True

    # ---- what the page sees
    def state(self):
        can = tool() is not None  # (looks on the disk: outside the lock)
        with self.lock:
            now = self.now and {k: v for k, v in self.now.items() if k != "since"}
            if now:
                now["seconds"] = int(time.monotonic() - self.now["since"])
            return {"ready": can, "now": now, "wait": [s["audio"] for s in self.wait], "done": dict(self.done)}

    # ---- what the page asks for
    def add(self, songs, setup=False, first=False):
        """Puts songs ([{audio: url, artist, title, shift}]) in the queue, or at its front; setup: gets what they need before them."""
        bare, new = self.find(), []
        for s in songs:
            url = s.get("audio") if isinstance(s, dict) else None
            if isinstance(url, str) and url in bare and all(url != j["audio"] for j in new):
                shift = s.get("shift")
                new.append({"audio": url, **{k: str(s.get(k) or "")[:200] for k in ("artist", "title")},
                            "shift": int(shift) if isinstance(shift, (int, float)) and abs(shift) <= 10000 else 0})
        with self.lock:
            on = self.now and self.now["audio"]
            if setup and on != "setup":
                new.insert(0, {"audio": "setup"})
            if first or setup:  # one that waits already moves up
                self.wait = [w for w in self.wait if all(w["audio"] != j["audio"] for j in new)]
            new = [j for j in new if j["audio"] != on and all(w["audio"] != j["audio"] for w in self.wait)]
            for j in new:
                self.done.pop(j["audio"], None)
            self.wait = new + self.wait if first or setup else self.wait + new
            if self.thread is None and self.wait:
                self.thread = threading.Thread(target=self.work, daemon=True)
                self.thread.start()

    def stop(self):
        """Forget the queue and end the song (or the setup) that's being worked on."""
        with self.lock:
            self.wait.clear()
            self.stopping = self.now is not None
            p = self.proc
        if p:
            end(p)

    # ---- the work
    def work(self):
        if self.tidy:  # left by a window that was closed in the middle of a song
            self.tidy = False
            shutil.rmtree(os.path.join(notes_dir(), "tmp"), ignore_errors=True)
        while True:
            with self.lock:
                if not self.wait:
                    self.thread = None
                    return
                job = self.wait.pop(0)
                self.stopping = False
                self.now = {"audio": job["audio"], "step": "waiting", "since": time.monotonic()}
            try:
                with self.busy:
                    result = self.install() if job["audio"] == "setup" else self.make(job)
            except Stopped:
                result = None
            except Exception as e:  # noqa: BLE001  (a full disk, a folder he can't write to: said, and on to the next)
                result = {"ok": False, "why": getattr(e, "strerror", None) or str(e) or type(e).__name__}
            with self.lock:
                if result:
                    self.done[job["audio"]] = result
                    if job["audio"] == "setup" and not result["ok"]:
                        self.wait.clear()  # the songs after it need it
                self.now = self.proc = None

    def step(self, text):
        with self.lock:
            if self.now:
                self.now["step"] = text

    def run(self, cmd, env, seen):
        """Runs a program at low priority; seen(text) gets what it says as it comes. Returns (exit code, all it said last)."""
        kw = {"creationflags": subprocess.BELOW_NORMAL_PRIORITY_CLASS} if WINDOWS else {"start_new_session": True}
        nice = [] if WINDOWS or not shutil.which("nice") else ["nice", "-n", "10"]
        with self.lock:
            if self.stopping:
                raise Stopped
            p = self.proc = subprocess.Popen(nice + cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                             env={**os.environ, "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1", **env}, **kw)
        log = ""
        try:
            while True:
                b = p.stdout.read1(65536)
                if not b:
                    break
                log = (log + b.decode("utf-8", "replace"))[-20000:]
                seen(log)
            code = p.wait()
        except BaseException:
            end(p)
            raise
        finally:
            p.stdout.close()
            with self.lock:
                self.proc = None
        if self.stopping:
            raise Stopped
        return code, log

    def one(self, audio, artist, title):
        """The chart (its text) of one sound file, now, for the practice page; raises Failed with the reason."""
        cmd = tool()
        if cmd is None:
            raise Failed("its parts aren't set up on this computer")
        env = own_folders()
        tmp = tempfile.mkdtemp(prefix="n_", dir=env["TEMP"])
        try:
            out = os.path.join(tmp, "chart.txt")
            r = subprocess.run(cmd + [audio, "-o", out, "--artist=" + artist, "--title=" + title, "--shift=0"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                               stderr=subprocess.PIPE, env={**os.environ, "PYTHONUTF8": "1", **env, "TMPDIR": tmp, "TEMP": tmp, "TMP": tmp})
            if r.returncode or not os.path.isfile(out):
                raise Failed(last_line(r.stderr.decode("utf-8", "replace")) or f"it stopped (code {r.returncode})")
            with open(out, encoding="utf-8") as f:
                return f.read()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def make(self, job):
        cmd, found = tool(), self.find().get(job["audio"])
        if cmd is None:
            return {"ok": False, "why": "its parts aren't set up on this computer", "setup": True}
        if found is None:
            return {"ok": False, "why": "it isn't in the songs folder any more, or has notes already"}
        audio, lrc = found
        # everything it leaves behind when it's stopped half way (Demucs' separated voice) is in here
        env = own_folders()
        tmp = tempfile.mkdtemp(prefix="n_", dir=env["TEMP"])
        try:
            out = os.path.join(tmp, "chart.txt")
            cmd = cmd + [audio, "-o", out, "--artist=" + job["artist"], "--title=" + job["title"], f"--shift={job['shift']}"] + (["--lyrics", lrc] if lrc else [])

            def seen(log):
                at = log.rfind("Tracking pitch")
                pct = re.findall(r"(\d+)%\|", log)
                self.step("finding the notes" if at >= 0 else "separating the voice" + (f", {pct[-1]}%" if pct else ""))

            code, log = self.run(cmd, {**env, "TMPDIR": tmp, "TEMP": tmp, "TMP": tmp}, seen)
            if code or not os.path.isfile(out):
                if not os.environ.get("SH_CHART_TOOL") and set_up() and not works(own_python()):
                    os.remove(os.path.join(notes_dir(), "ready"))  # say the Python it was made with is gone: set it up again
                    return {"ok": False, "why": "its parts need setting up again", "setup": True}
                return {"ok": False, "why": last_line(log) or f"it stopped (code {code})"}
            to = free_name(audio)
            part = to + ".part"  # (the list only reads .txt: never half a file)
            shutil.copyfile(out, part)
            os.replace(part, to)
            return {"ok": True}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def install(self):
        d = notes_dir()
        os.makedirs(d, exist_ok=True)
        if shutil.disk_usage(d).free < ROOM:
            return {"ok": False, "why": f"it needs {ROOM >> 30} GB free on this disk"}
        mark = os.path.join(d, "ready")
        if os.path.exists(mark):
            os.remove(mark)

        def seen(log):
            m = re.findall(r"(?:Collecting|Downloading|Installing collected packages:?) ?([\w.-]*)", log)
            word = re.split(r"[-=<>]", m[-1])[0] if m and m[-1] else ""
            self.step("installing" if "Installing collected" in log else "downloading" + (f" ({word})" if word else ""))

        self.step("getting ready")
        cpu = [] if WINDOWS or sys.platform == "darwin" else ["--extra-index-url", "https://download.pytorch.org/whl/cpu"]  # (elsewhere that's the usual one)
        for cmd in ([sys.executable, "-m", "venv", "--clear", os.path.join(d, "venv")],
                    [own_python(), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check", "--progress-bar", "off", *cpu,
                     "-r", os.path.join(HERE, "requirements.txt"), "imageio-ffmpeg"]):
            code, log = self.run(cmd, own_folders(), seen)
            if code:
                net = re.search(r"NewConnectionError|getaddrinfo|Max retries|Name or service|ReadTimeout|ConnectionReset", log)
                return {"ok": False, "why": "the download didn't get through: is the laptop online?" if net else last_line(log) or f"code {code}"}
        self.step("trying it")
        shutil.rmtree(os.path.join(d, "tmp"), ignore_errors=True)
        if self.run([own_python(), "-c", TRY], {}, lambda log: None)[0]:
            return {"ok": False, "why": "the parts were installed but don't start on this computer"}
        with open(mark, "w", encoding="utf-8") as f:
            f.write("ok\n")
        return {"ok": True}


def works(python):
    try:
        return subprocess.run([python, "-c", TRY], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=300).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def end(p):
    """Ends a program and what it started (make_chart.py runs Demucs)."""
    try:
        if WINDOWS:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(p.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        p.kill()
