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

Falls back to this folder (prints its path) when: "local" is given, git isn't installed, or GitHub can't be reached
and there is no copy yet. With a copy and no internet it serves the copy it has.

    python tools/update.py [serve PORT] [local]
Env (tests): SH_APP_DIR (the copy's folder), SH_REPO_URL (where to get it), SH_GIT (the git command).
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_URL = "https://github.com/braedenruff2/singing-helper.git"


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
        say("Singing Helper: git isn't installed, so it can't fetch the newest version; running this folder.")
        return HERE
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


def serve(argv):
    """update.py serve PORT [local]: choose, then run that folder's server.py here (Ctrl+C / closing the window stops it)."""
    i = argv.index("serve")
    port = argv[i + 1] if i + 1 < len(argv) and argv[i + 1].isdigit() else "8000"
    d = choose(argv)
    browser_timer = None
    if not os.environ.get("SH_NO_BROWSER"):
        # opened here, after a first download that can take a minute, not on a fixed timer in the .bat
        import threading
        import webbrowser
        browser_timer = threading.Timer(1.5, lambda: webbrowser.open("http://127.0.0.1:" + port + "/"))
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
