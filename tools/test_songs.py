#!/usr/bin/env python3
"""Tests for the karaoke songs folder in tools/server.py (list, play with Range, add, refuse). Python only.

    python tools/test_songs.py
"""
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import types
import urllib.parse
from functools import partial
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402

fails = 0


def check(label, ok, detail=""):
    global fails
    print(("ok   " if ok else "FAIL ") + label + (f"  ({detail})" if detail != "" else ""))
    fails += 0 if ok else 1


tmp = tempfile.mkdtemp(prefix="songs-")
top = os.path.join(tmp, "Mga kanta é")  # an accent and a space in the path, as in his own user folder
os.environ["SH_SONGS_DIR"] = top
server.Handler.opts = types.SimpleNamespace(no_separate=True, demucs_model="htdemucs", device=None, crepe_model="tiny")
server.Handler.log_message = lambda *a: None
srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.Handler, directory=server.APP_DIR))
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
ME = {"Origin": f"http://127.0.0.1:{port}"}


def ask(method, path, body=None, headers=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    c.request(method, path, body=body, headers=headers if headers is not None else ME)
    r = c.getresponse()
    out = r.read()
    c.close()
    return r.status, out, dict(r.getheaders())


def put(name, body, headers=None):
    return ask("PUT", "/api/songs?name=" + urllib.parse.quote(name), body, headers)


def index():
    return json.loads(ask("GET", "/songs/index.json")[1])


def write(rel, data):
    p = os.path.join(top, *rel.split("/"))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(data)


try:
    check("no folder yet: an empty list, nothing made", index() == [] and not os.path.exists(top))
    check("the page is told where the folder is", json.loads(ask("GET", "/api/songs")[1])["folder"] == top)
    audio = bytes(range(256)) * 400
    check("a chart and its audio are added", put("Beyoncé - Halo #1.txt", "#TITLE:Halo\n#MP3:BEYONCÉ - halo #1.mp3\n".encode())[0] == 200 and put("Beyoncé - Halo #1.mp3", audio)[0] == 200)
    e = index()
    check("listed with its audio, though the chart writes the name in other capitals", len(e) == 1 and urllib.parse.unquote(e[0]["audio"]) == "songs/Beyoncé - Halo #1.mp3", e)
    s, b, h = ask("GET", "/" + e[0]["audio"])
    check("the audio plays whole", s == 200 and b == audio and h.get("Accept-Ranges") == "bytes" and h["Content-Type"] == "audio/mpeg", h)
    s, b, h = ask("GET", "/" + e[0]["audio"], headers={**ME, "Range": "bytes=1000-1999"})
    check("... and in parts", s == 206 and b == audio[1000:2000] and h["Content-Range"] == f"bytes 1000-1999/{len(audio)}", h)
    s, b, _ = ask("GET", "/" + e[0]["audio"], headers={**ME, "Range": "bytes=100000-"})
    check("... from a point to the end", s == 206 and b == audio[100000:])
    s, b, _ = ask("GET", "/" + e[0]["audio"], headers={**ME, "Range": "bytes=-10"})
    check("... the last bytes", s == 206 and b == audio[-10:])
    check("... past the end is refused", ask("GET", "/" + e[0]["audio"], headers={**ME, "Range": "bytes=999999-"})[0] == 416)
    # as downloaded song packs look: a folder per song, the audio under another name
    write("Queen - Song/notes.txt", b"#TITLE:Q\n#MP3:gone.mp3\n")
    write("Queen - Song/track.ogg", b"x")
    write("Two/a.txt", b"#TITLE:A\n")
    write("Two/a.m4a", b"x")
    write("Two/b.mp3", b"x")
    write("Ansi/n.txt", "#TITLE:N\n#MP3:Niño.mp3\n".encode("cp1252"))
    write("Ansi/Niño.mp3", b"x")
    write("Ansi/other.mp3", b"x")
    write(".hidden/x.txt", b"#TITLE:X\n")
    by = {urllib.parse.unquote(x["txt"]): urllib.parse.unquote(x.get("audio", "-")) for x in index() if "txt" in x}
    check("subfolders: the only audio beside a chart is its audio", by.get("songs/Queen - Song/notes.txt") == "songs/Queen - Song/track.ogg", by)
    check("... or the one with the chart's own name", by.get("songs/Two/a.txt") == "songs/Two/a.m4a")
    check("... an older (ANSI) chart's accents are understood", by.get("songs/Ansi/n.txt") == "songs/Ansi/Niño.mp3")
    check("hidden folders are left out", not any(".hidden" in k for k in by))
    write("lonely.txt", b"#TITLE:L\n")
    check("a chart with no audio of its own isn't given another song's", "audio" not in next(x for x in index() if x.get("txt") == "songs/lonely.txt"))
    # audio without a chart: on the list by itself, with the .lrc of the same name; a chart's own folder keeps its extras to itself
    write("Karaoke/Queen - One.mp3", b"x")
    write("Karaoke/queen - one.LRC", b"[00:01.00] la\n")
    write("Karaoke/Two.m4a", b"x")
    write("plain.ogg", b"x")
    free = {urllib.parse.unquote(x["audio"]): urllib.parse.unquote(x.get("lrc", "-")) for x in index() if "txt" not in x}
    check("audio without a chart is listed, with its .lrc", free == {"songs/plain.ogg": "-", "songs/Karaoke/Queen - One.mp3": "songs/Karaoke/queen - one.LRC", "songs/Karaoke/Two.m4a": "-"}, free)
    check("... the .lrc is served", ask("GET", "/songs/Karaoke/queen%20-%20one.LRC")[1].startswith(b"[00:01"))
    # a .txt that is no chart (a readme, the words as plain text) must not take its folder's only song off the list
    write("Bought/info.txt", b"Thank you for your purchase\nSong: One\n")
    write("Bought/Queen - Two.mp3", b"x")
    write("plain.txt", b"just\nthe words\n")
    write("Utf16/n.txt", "\ufeff#TITLE:Wide\n#MP3:w.mp3\n".encode("utf-16-le"))
    write("Utf16/w.mp3", b"x")
    write("Bom/n.txt", "\ufeff#TITLE:Bom\n".encode())
    write("Late/n.txt", b"\n\n  #TITLE:Late\n")
    e = [urllib.parse.unquote(x.get("txt") or x["audio"]) for x in index()]
    check("a readme beside a song doesn't hide it, and isn't a song", "songs/Bought/Queen - Two.mp3" in e and "songs/plain.ogg" in e and "songs/Bought/info.txt" not in e and "songs/plain.txt" not in e, e)
    check("... every way a chart is saved still counts", {"songs/Utf16/n.txt", "songs/Bom/n.txt", "songs/Late/n.txt"} <= set(e))
    # karaoke videos
    write("Karaoke/Abba - Three (Karaoke).MP4", audio)
    write("Two/clip.mp4", b"x")
    e = [urllib.parse.unquote(x["audio"]) for x in index() if "txt" not in x]
    check("a karaoke video is listed; the video beside a chart isn't", "songs/Karaoke/Abba - Three (Karaoke).MP4" in e and not any("clip" in x for x in e), e)
    for f, d in (("Picked.txt", b"#TITLE:P\n#MP3:Picked.mp3\n#VIDEO:Bg of it.MP4\n"), ("Picked.mp3", b"x"), ("picked.mp4", b"x"), ("bg of it.mp4", b"x"), ("Sound.txt", b"#TITLE:S\n#MP3:sound in it.mp4\n"), ("Sound in it.mp4", b"x")):
        write(f, d)
    e = index()
    check("a chart's background video, loose in the songs folder, isn't a song", not any("picked.mp4" in str(x) or "bg%20of" in str(x) for x in e), e)
    check("... a chart whose sound is in a video has it", next(x for x in e if x.get("txt") == "songs/Sound.txt").get("audio") == "songs/Sound%20in%20it.mp4" and not any("txt" not in x and "Sound" in x["audio"] for x in e))
    s, b, h = ask("GET", "/songs/Karaoke/Abba%20-%20Three%20%28Karaoke%29.MP4", headers={**ME, "Range": "bytes=10-19"})
    check("... and plays in parts", s == 206 and b == audio[10:20] and h["Content-Type"] == "video/mp4", h)
    check("... and can be added", put("clip.mp4", b"x")[0] == 200)
    # only charts and audio, only inside the folder, only from this page
    secret = os.path.join(tmp, "secret.txt")
    open(secret, "w").write("private")
    check("nothing outside the folder", all(ask("GET", p)[0] == 404 for p in ("/songs/..%2Fsecret.txt", "/songs/%2e%2e/secret.txt", "/songs/" + urllib.parse.quote(secret, safe=""), "/songs/..%5Csecret.txt")))
    if hasattr(os, "symlink") and os.name != "nt":
        os.symlink(secret, os.path.join(top, "link.txt"))
        check("... not by a link either", ask("GET", "/songs/link.txt")[0] == 404)
        os.remove(os.path.join(top, "link.txt"))
    check("a program isn't taken", put("x.exe", b"MZ")[0] == 400 and put("", b"x")[0] == 400 and put(".txt", b"x")[0] == 400)
    check("a path in the name is dropped", put("..\\..\\up.txt", b"#TITLE:U\n")[0] == 200 and os.path.isfile(os.path.join(top, "up.txt")) and not os.path.exists(os.path.join(tmp, "up.txt")))
    check("a song pack keeps its folder: two charts called notes.txt stay two songs", all(ask("PUT", "/api/songs?name=notes.txt&folder=" + urllib.parse.quote(f), b"#TITLE:P\n")[0] == 200 for f in ("Pack/One", "Pack/Two."))
          and all(os.path.isfile(os.path.join(top, "Pack", f, "notes.txt")) for f in ("One", "Two")) and {"songs/Pack/One/notes.txt", "songs/Pack/Two/notes.txt"} <= {x.get("txt") for x in index()})
    check("... never outside the songs folder", ask("PUT", "/api/songs?name=q.txt&folder=" + urllib.parse.quote("../..\\/C:/.x/aux"), b"x")[0] == 200 and os.path.isfile(os.path.join(top, "C_", "x", "_aux", "q.txt")))
    check("a .zip: told to unpack it", b"unpack" in put("Song.zip", b"PK")[1])
    check("a name Windows can't store is made storable", json.loads(put('a:b?"c".txt', b"x")[1])["name"] == "a_b__c_.txt" and json.loads(put("con.txt", b"x")[1])["name"] == "_con.txt")
    check("another website can't add or read songs", put("evil.txt", b"x", {"Origin": "https://evil.example"})[0] == 403 and put("evil.txt", b"x", {})[0] == 403
          and ask("GET", "/songs/index.json", headers={"Host": "evil.example"})[0] == 403 and ask("POST", "/api/songs/open", headers={"Origin": "https://evil.example"})[0] == 403)
    check("the same file added again replaces it, no half files left", put("up.txt", b"#TITLE:New\n")[0] == 200 and open(os.path.join(top, "up.txt")).read() == "#TITLE:New\n" and not [f for f in os.listdir(top) if f.startswith(".adding")])
    big = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    big.putrequest("PUT", "/api/songs?name=big.mp3")
    big.putheader("Origin", ME["Origin"])
    big.putheader("Content-Length", str(server.MAX_UPLOAD + 1))
    big.endheaders()
    r = big.getresponse()
    check("too big: said so", r.status == 400 and b"200 MB" in r.read())
    big.close()
    check("the app's own pages still come", ask("GET", "/tv.html")[0] == 200 and {k.lower(): v for k, v in ask("GET", "/mic.js")[2].items()}["content-type"].startswith("text/javascript"))
finally:
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
print(f"songs: {fails} FAILED" if fails else "songs: passed")
sys.exit(1 if fails else 0)
