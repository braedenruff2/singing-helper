#!/usr/bin/env python3
"""Tests for tools/update.py (which folder the start files serve), with local git repos and a local zip for GitHub.

    python tools/test_update.py
"""
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer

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
    # no git: GitHub's zip
    class Zip(BaseHTTPRequestHandler):
        body, tag, sent, cut = b"", "", 0, False

        def do_GET(self):
            if self.path == "/api/songs":  # (for "already running" below)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"folder": "x"}')
            elif not Zip.body:
                self.send_error(500)
            elif self.headers.get("If-None-Match") == Zip.tag:
                self.send_response(304)
                self.end_headers()
            elif Zip.cut:  # chunked, as GitHub sends it, and the connection drops
                self.protocol_version = "HTTP/1.1"
                self.send_response(200)
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                self.wfile.write(b"400\r\n" + Zip.body[:100])
                self.close_connection = True
            else:
                Zip.sent += 1
                self.send_response(200)
                self.send_header("ETag", Zip.tag)
                self.end_headers()
                self.wfile.write(Zip.body)

        def log_message(self, *a):
            pass

    def main_zip(text, app=True):
        p = os.path.join(tmp, "m.zip")
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("singing-helper-main/index.html" if app else "readme/x.txt", text)
            z.writestr("singing-helper-main/tools/server.py", "# server")
        return open(p, "rb").read()

    web = HTTPServer(("127.0.0.1", 0), Zip)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    app4 = os.path.join(tmp, "cache é 4", "app")
    nogit = {"SH_APP_DIR": app4, "SH_GIT": "git-that-isnt-there", "SH_ZIP_URL": f"http://127.0.0.1:{web.server_port}/main.zip", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1", "PYTHONIOENCODING": "utf-8"}
    page = lambda: open(os.path.join(app4 + "-zip", "index.html")).read()  # noqa: E731
    out, err, code = run(nogit)
    check("no git, no copy, GitHub down: this folder", code == 0 and out == HERE, out + " | " + err)
    Zip.body, Zip.tag = main_zip("z1"), '"1"'
    out, err, code = run(nogit)
    check("no git: the app from GitHub's zip", code == 0 and page() == "z1", out + " | " + err)
    out, err, code = run(nogit)
    check("... not fetched again while it's the same", Zip.sent == 1 and "up to date" in err, err)
    Zip.body, Zip.tag = main_zip("z2"), '"2"'
    out, err, code = run(nogit)
    check("... a new version replaces it, nothing left lying about", page() == "z2" and os.listdir(os.path.dirname(app4)) == ["app-zip"], os.listdir(os.path.dirname(app4)))
    Zip.body, Zip.tag = main_zip("z3", app=False), '"3"'
    run(nogit)
    check("... a wrong download is not used", page() == "z2")
    Zip.body, Zip.tag, Zip.cut = main_zip("z4"), '"4"', True
    out, err, code = run(nogit)
    check("... nor one cut off half way: last time's copy", code == 0 and page() == "z2" and "last time" in err, err)
    Zip.cut = False
    # Windows: a virus scanner still has the new files open, so they can't be moved into place
    code = ("import sys, os; sys.path.insert(0, sys.argv[1]); import update; r = os.rename\n"
            "def f(a, b):\n    if b.endswith('app-zip') and 'singing-helper-main' in a: raise PermissionError('in use')\n    r(a, b)\n"
            "os.rename = f; print(update.from_zip())")
    r = subprocess.run([sys.executable, "-c", code, TOOLS], capture_output=True, text=True, env=dict(os.environ, **nogit), timeout=60)
    check("... the new one can't be put in place: last time's copy is back", r.stdout.strip().endswith("app-zip") and page() == "z2", r.stdout + r.stderr)
    Zip.body = b"not a zip"
    run(nogit)
    check("... nor a broken one", page() == "z2")
    Zip.body = b""
    out, err, code = run(nogit)
    check("... GitHub down: last time's copy", code == 0 and page() == "z2" and "last time" in err, err)

    # started twice: the page of the one that runs, no second server
    out, err, code = run(dict(nogit, SH_NO_BROWSER="1"), "serve", str(web.server_port), "karaoke")
    check("already running: no second one", code == 0 and "already running" in err, err)

    # something else that isn't a web server has the port: that isn't "already running", and no crash
    import socket
    odd = socket.create_server(("127.0.0.1", 0))

    def hello():
        while True:
            try:
                c, _ = odd.accept()
                c.recv(1000)
                c.sendall(b"220 hello\r\n")
                c.close()
            except OSError:
                return
    threading.Thread(target=hello, daemon=True).start()
    r = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import update; print(update.running(sys.argv[2]))", TOOLS, str(odd.getsockname()[1])], capture_output=True, text=True, timeout=30)
    check("another program on the port: not taken for Singing Helper", r.stdout.strip() == "False", r.stdout + r.stderr[-300:])

    # the one-file starter on a laptop that has nothing yet and no internet: update.py alone in a folder
    alone = os.path.join(tmp, "start", "tools")
    os.makedirs(alone)
    shutil.copy(os.path.join(TOOLS, "update.py"), alone)
    r = subprocess.run([sys.executable, os.path.join(alone, "update.py"), "serve", "8124", "karaoke"], capture_output=True, text=True, timeout=60,
                       env=dict(os.environ, **dict(nogit, SH_NO_BROWSER="1", SH_APP_DIR=os.path.join(tmp, "none", "app"))))
    check("nothing to run: it says to connect, and doesn't serve that folder", r.returncode == 1 and "needs the internet" in r.stderr, r.stderr)
    kb = open(os.path.join(HERE, "Start Karaoke on TV.bat"), "rb").read()
    check("Start Karaoke on TV.bat: Windows line ends, plain ASCII, opens the karaoke screen", kb.count(b"\n") == kb.count(b"\r\n") and max(kb) < 128 and b"serve %PORT% karaoke" in kb)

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
