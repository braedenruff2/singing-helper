#!/usr/bin/env python3
"""Find the newest Singing Helper for "Start Singing Helper.bat" to serve.

GitHub (braedenruff2/singing-helper, main) is where new versions are made, so the PC page should run that, not
whatever this folder last got. This keeps a separate copy of GitHub's main in a folder of its own
(%LOCALAPPDATA%\\SingingHelper\\app on Windows, ~/.singing-helper/app elsewhere), brings it up to date (a few
seconds; quietly skipped when offline) and prints that folder's path on stdout; messages go to stderr.

Nothing in this folder is changed, and his practice data isn't in either folder: the browser keeps it for
http://127.0.0.1:8000/, which stays the same address whichever folder is served.

Falls back to this folder (prints its path) when: "local" is given, git isn't installed, or GitHub can't be reached
and there is no copy yet. With a copy and no internet it serves the copy it has.

    python tools/update.py [local]
Env (tests): SH_APP_DIR (the copy's folder), SH_REPO_URL (where to get it), SH_GIT (the git command).
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_URL = "https://github.com/braedenruff2/singing-helper.git"


def say(msg):
    print(msg, file=sys.stderr, flush=True)


def git(args, cwd=None, timeout=60):
    """Runs git; returns (ok, output). Never raises (no git, a hang, a bad folder)."""
    try:
        r = subprocess.run([os.environ.get("SH_GIT", "git")] + args, cwd=cwd, capture_output=True, text=True,
                           timeout=timeout, stdin=subprocess.DEVNULL)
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
        ok, out = git(["fetch", "-q", "--depth", "1", "origin", "main"], cwd=d)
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
    ok, out = git(["clone", "-q", "--depth", "1", "--branch", "main", url, d], timeout=600)
    if ok and is_copy(d):
        say("Singing Helper: version " + version(d) + ".")
        return d
    say("Singing Helper: couldn't get it from GitHub (offline?); running this folder.")
    return HERE


if __name__ == "__main__":
    print(choose(sys.argv))
