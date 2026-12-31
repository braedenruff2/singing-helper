package app.singinghelper;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * What a browser on the home network gets from the TV app at http://<TV>:47322/ (TvActivity listens and hands each
 * connection over): the page for adding songs and for backing up / restoring this TV's best scores and charts, and the
 * requests that page makes. Everything but the page itself needs the code shown on the TV. No Android classes, so
 * tests/e2e/tv-backup.cjs runs the real thing on the JVM.
 */
final class TvServer {
    /** The app around it: this TV's address, and a way to run a line of script in the TV's page. */
    interface Host { String ip(); void page(String js); }
    static final int MAX_PROGRESS = 1024 * 1024;
    private final File songs;
    private final String code;
    private final Host host;
    private int wrongCodes;
    private long lockedUntil;
    /** Best scores, timing per song and settings, as the page last gave them (karaoke.js tvProgress); null until it has. */
    volatile String progress;

    TvServer(File songs, String code, Host host) { this.songs = songs; this.code = code; this.host = host; }

    void handle(Socket c) {
        try (Socket sock = c; InputStream in = sock.getInputStream(); OutputStream out = new BufferedOutputStream(sock.getOutputStream())) {
            sock.setSoTimeout(30000);
            String head = readHead(in);
            if (head == null) return;
            String[] lines = head.split("\r\n");
            String[] req = lines[0].split(" ");
            if (req.length < 2) return;
            String method = req[0], target = req[1], route = TvFiles.route(target);
            long len = -1;
            String to = null;
            for (String l : lines) {
                String low = l.toLowerCase(Locale.ROOT);
                if (low.startsWith("content-length:")) try { len = Long.parseLong(l.substring(15).trim()); } catch (Exception ignored) { }
                if (low.startsWith("host:")) to = l.substring(5).trim();
            }
            if (!TvFiles.hostOk(to, host.ip())) { refuse(sock, in, out, len, 403, "{\"error\":\"Open this page by the TV's address\"}"); return; }
            if ("GET".equals(method) && "/".equals(route)) { reply(out, 200, "text/html; charset=utf-8", UPLOAD_PAGE); return; }
            synchronized (this) {
                long wait = lockedUntil - System.currentTimeMillis();
                if (wait > 0) { refuse(sock, in, out, len, 429, "{\"error\":\"Too many wrong codes: try again in " + (wait / 1000 + 1) + " s\"}"); return; }
                String given = TvFiles.query(target, "code");
                if (!TvFiles.isGuess(given)) { refuse(sock, in, out, len, 403, "{\"error\":\"Type the code shown on the TV\"}"); return; }
                if (!TvFiles.codeOk(given, code)) {
                    wrongCodes++;
                    lockedUntil = System.currentTimeMillis() + TvFiles.lockoutMs(wrongCodes);
                    refuse(sock, in, out, len, 403, "{\"error\":\"Wrong code: use the one on the TV\"}");
                    return;
                }
                wrongCodes = 0;
            }
            if ("GET".equals(method) && "/list".equals(route)) { reply(out, 200, "application/json", TvFiles.index(songs.list())); return; }
            if ("GET".equals(method) && "/files".equals(route)) { reply(out, 200, "application/json", TvFiles.names(songs.list())); return; }
            if ("GET".equals(method) && "/chart".equals(route)) {
                String name = TvFiles.query(target, "name");
                File f = TvFiles.isChart(name) ? new File(songs, name) : null;
                if (f == null || !f.isFile()) { reply(out, 404, "application/json", "{\"error\":\"No such chart\"}"); return; }
                if (f.length() > MAX_PROGRESS) { reply(out, 400, "application/json", "{\"error\":\"too big for a chart\"}"); return; }
                byte[] b;
                try (InputStream fi = new FileInputStream(f)) { b = readAll(fi, f.length()); }
                reply(out, 200, "application/octet-stream", b); // as it is in the file: charts come in several encodings
                return;
            }
            if ("GET".equals(method) && "/progress".equals(route)) {
                String p = progress;
                if (p == null) reply(out, 503, "application/json", "{\"error\":\"The TV app is still starting: try again in a moment\"}");
                else reply(out, 200, "application/json", p);
                return;
            }
            if ("PUT".equals(method) && "/progress".equals(route)) {
                if (len < 0 || len > MAX_PROGRESS) { refuse(sock, in, out, len, 400, "{\"error\":\"That isn't a backup of this app\"}"); return; }
                String p = new String(readAll(in, len), StandardCharsets.UTF_8);
                host.page("window.SHTV&&SHTV.restore&&SHTV.restore(" + Assets.quote(p) + ")"); // the page checks and merges it
                reply(out, 200, "application/json", "{\"ok\":true}");
                return;
            }
            if ("PUT".equals(method) && "/upload".equals(route)) {
                String name = TvFiles.safeName(TvFiles.query(target, "name"));
                if (name == null) { refuse(sock, in, out, len, 400, "{\"error\":\"Only UltraStar .txt, audio (.mp3 .m4a .ogg .opus .wav .flac .webm) and pictures\"}"); return; }
                if (len < 0 || len > TvFiles.MAX_UPLOAD) { refuse(sock, in, out, len, 400, "{\"error\":\"Too big (200 MB at most)\"}"); return; }
                File part = new File(songs, ".part-" + Thread.currentThread().getId());
                boolean saved = false;
                try {
                    try (OutputStream f = new FileOutputStream(part)) {
                        byte[] b = new byte[65536];
                        long left = len;
                        while (left > 0) {
                            int n = in.read(b, 0, (int) Math.min(b.length, left));
                            if (n < 0) throw new java.io.IOException("cut off");
                            f.write(b, 0, n); left -= n;
                        }
                    }
                    File dest = new File(songs, name);
                    if (!part.renameTo(dest)) {
                        if (dest.exists() && !dest.delete()) { reply(out, 500, "application/json", "{\"error\":\"Couldn't replace the old file\"}"); return; }
                        if (!part.renameTo(dest)) { reply(out, 500, "application/json", "{\"error\":\"Couldn't save\"}"); return; }
                    }
                    saved = true;
                } finally {
                    if (!saved) part.delete(); // a cut-off upload leaves nothing behind
                }
                reply(out, 200, "application/json", "{\"ok\":true,\"name\":" + Assets.quote(name) + "}");
                host.page("window.SHTV&&SHTV.songsChanged&&SHTV.songsChanged()");
                return;
            }
            reply(out, 404, "text/plain", "Not found");
        } catch (Exception ignored) { }
    }

    /** An error answer before the upload was read: answer, then read (and drop) a little of the rest so the browser
     *  gets the message instead of a reset connection. */
    private static void refuse(Socket sock, InputStream in, OutputStream out, long len, int status, String json) throws java.io.IOException {
        reply(out, status, "application/json", json);
        try {
            sock.shutdownOutput();
            sock.setSoTimeout(2000);
            long left = len < 0 ? 0 : Math.min(len, 8L * 1024 * 1024);
            byte[] b = new byte[65536];
            while (left > 0) { int n = in.read(b, 0, (int) Math.min(b.length, left)); if (n < 0) break; left -= n; }
        } catch (Exception ignored) { }
    }

    private static String readHead(InputStream in) throws java.io.IOException {
        StringBuilder b = new StringBuilder();
        int c, n = 0;
        while ((c = in.read()) >= 0) {
            b.append((char) c);
            if (++n > 16384) return null;
            int L = b.length();
            if (L >= 4 && b.charAt(L - 4) == '\r' && b.charAt(L - 3) == '\n' && b.charAt(L - 2) == '\r' && b.charAt(L - 1) == '\n') return b.substring(0, L - 4);
        }
        return null;
    }

    private static void reply(OutputStream out, int status, String type, String body) throws java.io.IOException {
        reply(out, status, type, body.getBytes(StandardCharsets.UTF_8));
    }

    private static void reply(OutputStream out, int status, String type, byte[] b) throws java.io.IOException {
        String h = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + b.length + "\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.UTF_8)); out.write(b); out.flush();
    }

    /** Exactly n bytes, or an exception when the connection ends early (half a backup is never used). */
    private static byte[] readAll(InputStream in, long n) throws java.io.IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[65536];
        while (n > 0) { int k = in.read(b, 0, (int) Math.min(b.length, n)); if (k < 0) throw new java.io.IOException("cut off"); o.write(b, 0, k); n -= k; }
        return o.toByteArray();
    }

    /** The page a browser gets at http://<TV>:47322/: type the code from the TV, send songs, save or restore a backup
     *  ({app, format, at, progress, charts: {name: base64}, files: [every song file's name]}; audio isn't in it). */
    static final String UPLOAD_PAGE = "<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
        + "<title>Add songs to the TV</title><style>body{font:16px system-ui,sans-serif;max-width:40em;margin:2em auto;padding:0 1em;background:#0b1020;color:#f4f6ff}"
        + "input,button{font:inherit;padding:.4em .7em;margin:.3em 0}button{background:#7c8cff;color:#fff;border:0;border-radius:.4em}li{margin:.2em 0}.no{color:#f87171}.ok{color:#34d399}</style></head><body>"
        + "<h1>Add songs to Singing Helper TV</h1><p>Pick an UltraStar chart (.txt) and its audio file (the name in the chart's #MP3 line), "
        + "only from songs you own. They appear in the TV's song list straight away.</p>"
        + "<p><label>Code on the TV: <input id=code inputmode=numeric size=6 autocomplete=off></label></p>"
        + "<p><input id=files type=file multiple accept='.txt,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac,.webm,.jpg,.jpeg,.png'></p>"
        + "<p><button id=send>Send to the TV</button></p><ul id=log></ul><h2>On the TV</h2><ul id=list><li>Type the code to see them.</li></ul>"
        + "<h2>Back up this TV</h2><p>One file with the best scores, charts, timing and settings. Do it before reinstalling the TV app. "
        + "The songs' audio isn't in it, so keep your own copies.</p>"
        + "<p><button id=save>Save a backup</button> <button id=load>Restore a backup</button><input id=bfile type=file accept='.json,application/json' hidden></p><ul id=blog></ul>"
        + "<script>const $=id=>document.getElementById(id);const log=(t,ok,to='log')=>{const li=document.createElement('li');li.textContent=t;li.className=ok?'ok':'no';$(to).appendChild(li)};"
        + "async function list(){try{const r=await fetch('list?code='+encodeURIComponent($('code').value));if(!r.ok){let m='Wrong code';try{m=(await r.json()).error||m}catch(e){}$('list').innerHTML='';const li=document.createElement('li');li.className='no';li.textContent=m;$('list').appendChild(li);return}const a=await r.json();"
        + "$('list').innerHTML='';for(const s of a){const li=document.createElement('li');li.textContent=decodeURIComponent(s.txt.replace(/^songs\\//,''));$('list').appendChild(li)}}catch(e){$('list').innerHTML='';const li=document.createElement('li');li.className='no';li.textContent=e.message;$('list').appendChild(li)}}"
        + "$('code').oninput=()=>{if($('code').value.length===4)list()};"
        + "$('send').onclick=async()=>{if(!$('files').files.length){log('Pick a chart or audio file first.',false);return}$('send').disabled=true;try{const c=await fetch('list?code='+encodeURIComponent($('code').value));if(!c.ok){let m='Wrong code';try{m=(await c.json()).error||m}catch(e){}log(m,false);return}"
        + "for(const f of $('files').files){try{const r=await fetch('upload?name='+encodeURIComponent(f.name)+'&code='+encodeURIComponent($('code').value),{method:'PUT',body:f});"
        + "let j={};try{j=await r.json()}catch(e){}log(r.ok?'Sent '+(j.name||f.name):f.name+': '+(j.error||'HTTP '+r.status),r.ok)}catch(e){log(f.name+': '+e.message,false)}}await list()}catch(e){log(e.message,false)}finally{$('send').disabled=false}};"
        // backing up and restoring: every answer is checked, and a problem is said in the TV's own words
        + "const ask=async(path,opt)=>{const r=await fetch(path+(path.includes('?')?'&':'?')+'code='+encodeURIComponent($('code').value),opt);"
        + "if(!r.ok){let m='The TV answered '+r.status;try{m=(await r.json()).error||m}catch(e){}throw new Error(m)}return r};"
        + "const plural=(n,w)=>n+' '+w+(n===1?'':'s');const scores=p=>Object.keys(p).filter(k=>k.startsWith('best_')).length;"
        + "const busy=async(f)=>{$('blog').innerHTML='';$('save').disabled=$('load').disabled=true;try{await f()}catch(e){log(e.message,false,'blog')}$('save').disabled=$('load').disabled=false};"
        + "$('save').onclick=()=>busy(async()=>{const progress=await(await ask('progress')).json(),files=await(await ask('files')).json(),charts={};"
        + "for(const n of files.filter(n=>/\\.txt$/i.test(n))){try{const b=new Uint8Array(await(await ask('chart?name='+encodeURIComponent(n))).arrayBuffer());let t='';for(const c of b)t+=String.fromCharCode(c);charts[n]=btoa(t)}"
        + "catch(e){log('Not in the backup: '+n+' ('+e.message+')',false,'blog')}}"
        + "const d=new Date(),z=n=>String(n).padStart(2,'0'),a=document.createElement('a');"
        + "a.href=URL.createObjectURL(new Blob([JSON.stringify({app:'singing-helper-tv',format:1,at:d.toISOString(),progress,charts,files})],{type:'application/json'}));"
        + "a.download='singing-helper-tv-backup-'+d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate())+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);"
        + "log('Saved '+a.download+': '+plural(scores(progress),'best score')+', '+plural(Object.keys(charts).length,'chart')+'.',true,'blog')});"
        + "$('load').onclick=()=>$('bfile').click();"
        + "$('bfile').onchange=()=>{const f=$('bfile').files[0];if(f)busy(async()=>{let o=null;try{o=JSON.parse(await f.text())}catch(e){}$('bfile').value='';"
        + "if(o&&o.app==='singing-helper')throw new Error('That is a backup of the phone or PC app. Restore it there.');"
        + "if(!o||o.app!=='singing-helper-tv'||typeof o.progress!=='object'||!o.progress||Array.isArray(o.progress))throw new Error('That is not a backup of the TV app.');"
        + "if(o.format!==1)throw new Error('That backup was made by a newer version. Update the TV app first.');"
        + "const have=new Set(await(await ask('files')).json());let sent=0;const ch=o.charts&&typeof o.charts==='object'&&!Array.isArray(o.charts)?o.charts:{};"
        + "for(const [n,b] of Object.entries(ch)){if(!/\\.txt$/i.test(n)||typeof b!=='string'||have.has(n))continue;"
        + "try{await ask('upload?name='+encodeURIComponent(n),{method:'PUT',body:Uint8Array.from(atob(b),c=>c.charCodeAt(0))});sent++}catch(e){log(n+': '+e.message,false,'blog')}}"
        // the TV's page merges the scores itself: wait until it shows them all before saying so
        + "await ask('progress',{method:'PUT',body:JSON.stringify(o.progress)});const want=Object.keys(o.progress).filter(k=>k.startsWith('best_')&&k.length<=600&&Number.isInteger(o.progress[k])&&o.progress[k]>=0&&o.progress[k]<=10000);let ok=false;"
        + "for(let i=0;i<20&&!ok;i++){await new Promise(r=>setTimeout(r,150));try{const p=await(await ask('progress')).json();ok=want.every(k=>p[k]>=o.progress[k])}catch(e){if(i===19)throw e}}"
        + "log(ok?'Restored '+plural(want.length,'best score')+' and '+plural(sent,'chart')+'.':'The TV did not take all the scores. Open its song list and try again.',ok,'blog');"
        + "const miss=(Array.isArray(o.files)?o.files:[]).filter(n=>typeof n==='string'&&!/\\.txt$/i.test(n)&&!have.has(n));"
        + "if(miss.length)log('Now send these again from your computer (above): '+miss.join(', '),true,'blog');await list()})};</script></body></html>";
}
