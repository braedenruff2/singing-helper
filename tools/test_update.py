#!/usr/bin/env python3
"""Tests for tools/update.py (which folder "Start Singing Helper.bat" serves), with local git repos for GitHub.

    python tools/test_update.py
"""
import os
import shutil
import subprocess
import sys
import tempfile

TOOLS = os.path.dirname(os.path.abspath(__file__))
HERE = os.path.dirname(TOOLS)
fails = 0


def check(label, ok, detail=""):
    global fails
    print(("ok   " if ok else "FAIL ") + label + (f"  ({detail})" if detail != "" else ""))
    if not ok:
        fails += 1


def sh(args, cwd):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


def run(env, *args):
    e = dict(os.environ, **env)
    r = subprocess.run([sys.executable, os.path.join(TOOLS, "update.py")] + list(args), capture_output=True, text=True, env=e, timeout=120)
    return r.stdout.strip(), r.stderr, r.returncode


tmp = tempfile.mkdtemp(prefix="sh-update-")
try:
    # "GitHub": a repo with the app's shape, served from a bare clone
    src = os.path.join(tmp, "src")
    os.makedirs(os.path.join(src, "tools"))
    for f, body in (("index.html", "v1"), ("tools/server.py", "# server")):
        with open(os.path.join(src, f), "w") as fh:
            fh.write(body)
    sh(["git", "init", "-q", "-b", "main"], src)
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"], src)
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one"], src)
    bare = os.path.join(tmp, "gh.git")
    sh(["git", "clone", "-q", "--bare", src, bare], tmp)
    app = os.path.join(tmp, "cache", "app")
    env = {"SH_APP_DIR": app, "SH_REPO_URL": "file://" + bare}

    out, err, code = run(env)
    check("first start: a copy of GitHub's main is made and served", code == 0 and out == app and open(os.path.join(app, "index.html")).read() == "v1", out + " | " + err)
    check("... and says which version", "version" in err and "(" in err, err)

    # a new version on GitHub
    with open(os.path.join(src, "index.html"), "w") as fh:
        fh.write("v2")
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "two"], src)
    sh(["git", "push", "-q", bare, "main"], src)
    out, err, code = run(env)
    check("next start: the copy is brought up to date", out == app and open(os.path.join(app, "index.html")).read() == "v2", err)
    check("... says up to date", "up to date" in err, err)

    # offline with a copy: the copy as it is
    sh(["git", "remote", "set-url", "origin", "file:///nowhere/gh.git"], app)
    out, err, code = run(env)
    check("offline with a copy: serves the copy it has", code == 0 and out == app and open(os.path.join(app, "index.html")).read() == "v2", err)
    check("... and says so", "couldn't reach GitHub" in err, err)
    sh(["git", "remote", "set-url", "origin", "file://" + bare], app)

    # offline, no copy yet: this folder
    app2 = os.path.join(tmp, "cache2", "app")
    out, err, code = run({"SH_APP_DIR": app2, "SH_REPO_URL": "file:///nowhere/gh.git"})
    check("offline with no copy: this folder", code == 0 and out == HERE, out + " | " + err)

    # a clone cut off part way earlier: set aside (not deleted), a fresh copy made
    app3 = os.path.join(tmp, "cache3", "app")
    os.makedirs(app3)
    with open(os.path.join(app3, "half.pack"), "w") as fh:
        fh.write("x")
    out, err, code = run({"SH_APP_DIR": app3, "SH_REPO_URL": "file://" + bare})
    check("a half-made copy is set aside, not deleted", out == app3 and os.path.isfile(os.path.join(app3 + "-old", "half.pack")), os.listdir(os.path.dirname(app3)))

    # "local", or no git: this folder, untouched
    out, err, code = run(env, "local")
    check("local: this folder", out == HERE, out)
    out, err, code = run(dict(env, SH_GIT="git-that-isnt-there"))
    check("no git: this folder", code == 0 and out == HERE and "git isn't installed" in err, out + " | " + err)

    # the .bat uses it
    bat = open(os.path.join(HERE, "Start Singing Helper.bat"), encoding="utf-8").read()
    check("Start Singing Helper.bat lets update.py start the server (no path through cmd)", "tools\\update.py serve %PORT% %1" in bat and "for /f" not in bat)

    # serve: runs the chosen copy's tools/server.py with the port (a stand-in server that records its arguments)
    with open(os.path.join(app, "tools", "server.py"), "w") as fh:
        fh.write("import sys, os\nopen(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ran.txt'), 'w').write(' '.join(sys.argv[1:]))\n")
    sh(["git", "remote", "set-url", "origin", "file:///nowhere/gh.git"], app)  # offline: keep the stand-in
    out, err, code = run(dict(env, SH_NO_BROWSER="1"), "serve", "8123")
    ran = os.path.join(app, "tools", "ran.txt")
    check("serve: the copy's server.py runs with the port", code == 0 and os.path.isfile(ran) and open(ran).read() == "--port 8123", err)
    upd_src = open(os.path.join(TOOLS, "update.py")).read()
    check("network git calls give up on a stalled download", "http.lowSpeedTime" in upd_src)
    check("serve cancels daemon browser timer on exit", "daemon = True" in upd_src and ".cancel()" in upd_src)
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("update: " + ("passed" if not fails else f"{fails} FAILED"))
sys.exit(1 if fails else 0)
