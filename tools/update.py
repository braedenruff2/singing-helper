#!/usr/bin/env python3
"""Find the newest Singing Helper for "Start Singing Helper.bat" to serve.

GitHub (braedenruff2/singing-helper, main) is where new versions are made, so the PC page should run that, not
whatever this folder last got. This keeps a separate copy of GitHub's main in a folder of its own
(%LOCALAPPDATA%\\SingingHelper\\app on Windows, ~/.singing-helper/app elsewhere), brings it up to date (a few
seconds; quietly skipped when offline) and prints that folder's path on stdout; messages go to stderr. With
"serve PORT" it then runs that folder's tools/server.py itself (so the path never passes through cmd.exe, which reads
a piped path in another code page and breaks accented user names).

Nothing in this folder is changed, and his practice data isn't in either folder: the browser keeps it for
http://127.0.0.1:8000/, which stays the same address whichever folder is served.

Without git it downloads GitHub's zip of main instead (into the same place + "-zip"), only when it changed.
Falls back to this folder (prints its path) when: "local" is given, or GitHub can't be reached and there is no copy
yet. With a copy and no internet it serves the copy it has.

    python tools/update.py [serve PORT] [local] [karaoke]     (karaoke: opens the karaoke screen, tv.html)
Env (tests): SH_APP_DIR (the copy's folder), SH_REPO_URL and SH_ZIP_URL (where to get it), SH_GIT (the git command).
"""
import http.client
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
import zlib

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_URL = "https://github.com/braedenruff2/singing-helper.git"
DEFAULT_ZIP = "https://codeload.github.com/braedenruff2/singing-helper/zip/refs/heads/main"


def say(msg):
    print(msg, file=sys.stderr, flush=True)


# a stalled download gives up by itself (git cleans up its own lock files then); a timeout kill on Windows may not
# end git's helper process, and would leave stale .lock files behind
NET = ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20"]


def git(args, cwd=None, timeout=60, net=False):
    """Runs git; returns (ok, output). Never raises (no git, a hang, a bad folder). Network commands get no pipes:
    on Windows a child (git-remote-https) holding a pipe open would make a timed-out call wait for it forever."""
    try:
        cmd = [os.environ.get("SH_GIT", "git")] + (NET if net else []) + args
        if net:
            r = subprocess.run(cmd, cwd=cwd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout, stdin=subprocess.DEVNULL)
            return r.returncode == 0, ""
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        return r.returncode == 0, (r.stdout or "") + (r.stderr or "")
    except (OSError, subprocess.SubprocessError) as e:
        return False, str(e)


def app_dir():
    if os.environ.get("SH_APP_DIR"):
        return os.environ["SH_APP_DIR"]
    base = os.environ.get("LOCALAPPDATA")
    return os.path.join(base, "SingingHelper", "app") if base else os.path.join(os.path.expanduser("~"), ".singing-helper", "app")


def version(d):
    ok, out = git(["log", "-1", "--date=format:%Y-%m-%d %H:%M", "--format=%cd (%h)"], cwd=d, timeout=15)
    return out.strip() if ok and out.strip() else "unknown version"


def has_app(d):
    return os.path.isfile(os.path.join(d, "index.html")) and os.path.isfile(os.path.join(d, "tools", "server.py"))


def from_zip():
    """No git on this computer: GitHub's zip of main, kept in a folder of its own. Returns that folder, or None."""
    d = app_dir().rstrip("\\/") + "-zip"
    mark = os.path.join(d, ".etag")
    have = has_app(d)
    req = urllib.request.Request(os.environ.get("SH_ZIP_URL", DEFAULT_ZIP), headers={"User-Agent": "singing-helper"})
    if have and os.path.isfile(mark):
        with open(mark, encoding="utf-8") as f:
            req.add_header("If-None-Match", f.read().strip())
    os.makedirs(os.path.dirname(d), exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="new-", dir=os.path.dirname(d))
    try:
        if not have:
            say("Singing Helper: getting it from GitHub (once)...")
        with urllib.request.urlopen(req, timeout=20) as r:
            z = os.path.join(tmp, "main.zip")
            with open(z, "wb") as f:
                shutil.copyfileobj(r, f)
            etag = r.headers.get("ETag", "")
        with zipfile.ZipFile(z) as zf:
            zf.extractall(os.path.join(tmp, "x"))
        inner = os.path.join(tmp, "x", os.listdir(os.path.join(tmp, "x"))[0])
        if not has_app(inner):
            raise OSError("the download isn't the app")
        with open(os.path.join(inner, ".etag"), "w", encoding="utf-8") as f:
            f.write(etag)
        old = os.path.join(tmp, "old")
        if os.path.exists(d):
            os.rename(d, old)  # this script's own copy, replaced as a whole
        try:
            os.rename(inner, d)
        except OSError:  # Windows: something (a virus scanner) still has the new files open
            if os.path.exists(old):
                os.rename(old, d)  # the copy from last time stays, or the next start without internet has nothing
            raise
        say("Singing Helper: updated from GitHub.")
        return d
    except urllib.error.HTTPError as e:
        if e.code == 304 and have:
            say("Singing Helper: up to date with GitHub.")
            return d
        say("Singing Helper: GitHub answered " + str(e.code) + (", running the copy from last time." if have else "."))
        return d if have else None
    except (OSError, zipfile.BadZipFile, zlib.error, http.client.HTTPException, IndexError) as e:  # (a download cut off is an HTTPException)
        say("Singing Helper: couldn't get the newest version (" + str(e) + ")" + (", running the copy from last time." if has_app(d) else "."))
        return d if has_app(d) else None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def is_copy(d):
    """A finished checkout of the app (a clone cut off half way has no index.html yet)."""
    return os.path.isdir(os.path.join(d, ".git")) and os.path.isfile(os.path.join(d, "index.html")) \
        and os.path.isfile(os.path.join(d, "tools", "server.py"))


def choose(argv):
    if "local" in argv[1:]:
        say("Singing Helper: running this folder as it is (local).")
        return HERE
    ok, _ = git(["--version"], timeout=15)
    if not ok:
        d = from_zip()
        if d is None:
            say("Singing Helper: running this folder.")
        return d or HERE
    d = app_dir()
    url = os.environ.get("SH_REPO_URL", DEFAULT_URL)
    if is_copy(d):
        ok, out = git(["fetch", "-q", "--depth", "1", "origin", "main"], cwd=d, timeout=120, net=True)
        if ok:
            # the copy is this script's own (no files of his in it): it simply becomes GitHub's main
            ok, out = git(["reset", "-q", "--hard", "FETCH_HEAD"], cwd=d)
        if ok:
            say("Singing Helper: up to date with GitHub, version " + version(d) + ".")
        else:
            say("Singing Helper: couldn't reach GitHub, running the copy from " + version(d) + ".")
        return d
    if os.path.exists(d) and os.listdir(d):
        # a clone cut off part way (or something else): set it aside, never delete it
        aside = d.rstrip("\\/") + "-old"
        n = 1
        while os.path.exists(aside):
            n += 1
            aside = d.rstrip("\\/") + "-old" + str(n)
        try:
            os.rename(d, aside)
        except OSError:
            say("Singing Helper: " + d + " is in the way; running this folder.")
            return HERE
    os.makedirs(os.path.dirname(d), exist_ok=True)
    say("Singing Helper: getting the newest version from GitHub (once, about a minute)...")
    ok, out = git(["clone", "-q", "--depth", "1", "--branch", "main", url, d], timeout=600, net=True)
    if ok and is_copy(d):
        say("Singing Helper: version " + version(d) + ".")
        return d
    say("Singing Helper: couldn't get it from GitHub (offline?); running this folder.")
    return HERE


def running(port):
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open("http://127.0.0.1:" + port + "/api/songs", timeout=2) as r:
            return b"folder" in r.read(4096)
    except (OSError, ValueError, http.client.HTTPException):  # nobody there, or something that isn't a web server
        return False


def serve(argv):
    """update.py serve PORT [local] [karaoke]: choose, then run that folder's server.py here (Ctrl+C / closing the window
    stops it)."""
    i = argv.index("serve")
    port = argv[i + 1] if i + 1 < len(argv) and argv[i + 1].isdigit() else "8000"
    page = "http://127.0.0.1:" + port + ("/tv.html" if "karaoke" in argv[1:] else "/")
    if running(port):  # started twice, or the other .bat's window is still open: Windows would let both have the address
        say("Singing Helper is already running in another window: opening its page.")
        if not os.environ.get("SH_NO_BROWSER"):
            import webbrowser
            webbrowser.open(page)
        return 0
    d = choose(argv)
    if not has_app(d):
        say("Singing Helper: the first start needs the internet, to get the app from GitHub. Connect and start this again.")
        return 1
    browser_timer = None
    if not os.environ.get("SH_NO_BROWSER"):
        # opened here, after a first download that can take a minute, not on a fixed timer in the .bat
        import threading
        import webbrowser
        browser_timer = threading.Timer(1.5, lambda: webbrowser.open(page))
        browser_timer.daemon = True
        browser_timer.start()
    try:
        return subprocess.call([sys.executable, os.path.join(d, "tools", "server.py"), "--port", port])
    except KeyboardInterrupt:
        return 0
    finally:
        if browser_timer is not None:
            browser_timer.cancel()


if __name__ == "__main__":
    if "serve" in sys.argv[1:]:
        sys.exit(serve(sys.argv))
    print(choose(sys.argv))
