package app.singinghelper;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Singing Helper on the TV: tv.html (bundled in assets/www) full screen, served from https://appassets.androidplatform.net/
 * like the phone app. While it's on screen it
 *  - listens on UDP 47321 for the phone's pitch messages and hands each one to the page (SHTV.message), answering
 *    the phone's "hello" with the TV's name so the phone can find it;
 *  - takes songs from a browser on the home network at http://<TV>:47322/ (UltraStar .txt + audio), with the code
 *    shown on the TV, into the app's songs folder, which the page reads as songs/; the same address backs up and
 *    restores the TV's scores and charts (TvServer).
 * Both stop when the app leaves the screen.
 */
public class TvActivity extends Activity {
    private WebView web;
    private File songs;
    private final Object sockLock = new Object();
    private boolean running;
    /** Which onStart the listener threads belong to: a thread from an earlier start that binds late (after onStop and
     *  a new onStart) closes instead of listening next to the new one (every pitch message twice, a busy port). */
    private int generation;
    private boolean alive(int g) { synchronized (sockLock) { return running && g == generation; } }
    private DatagramSocket udp;
    private long lastAck; // when the phone's pitch was last answered (TvFiles.ackDue)
    private ServerSocket http;
    private TvServer server;
    private WifiManager.MulticastLock multicast;
    private final String code = String.format(Locale.ROOT, "%04d", new SecureRandom().nextInt(10000));

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        File ext = getExternalFilesDir("songs");
        songs = ext != null ? ext : new File(getFilesDir(), "songs");
        songs.mkdirs();
        server = new TvServer(songs, code, new TvServer.Host() {
            @Override public String ip() { return TvActivity.ip(); }
            @Override public void page(String js) { toPage(js); }
        });
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0B1020"));
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "SHTVAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!Assets.HOST.equalsIgnoreCase(u.getHost())) return null;
                return serve(u.getPath(), r.getRequestHeaders());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !Assets.HOST.equalsIgnoreCase(r.getUrl().getHost()); // nothing else opens on the TV
            }
        });
        web.setFocusable(true);
        web.requestFocus();
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(Assets.ORIGIN + "tv.html");
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); if (web != null) web.saveState(out); }

    @Override protected void onStart() {
        super.onStart();
        final int g;
        synchronized (sockLock) { g = ++generation; running = true; }
        if (web != null) web.onResume();
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) { multicast = wm.createMulticastLock("singing-helper"); multicast.setReferenceCounted(false); multicast.acquire(); }
        } catch (Exception ignored) { }
        new Thread(() -> listen(g), "pitch").start();
        new Thread(() -> uploads(g), "uploads").start();
    }

    @Override protected void onStop() {
        DatagramSocket u;
        ServerSocket h;
        synchronized (sockLock) { running = false; generation++; u = udp; udp = null; h = http; http = null; }
        if (web != null) { web.evaluateJavascript("window.SHTV&&SHTV.hide&&SHTV.hide()", null); web.onPause(); }
        if (u != null) u.close();
        try { if (h != null) h.close(); } catch (Exception ignored) { }
        if (multicast != null && multicast.isHeld()) multicast.release();
        super.onStop();
    }

    /** Back on the song list ends the Activity on Fire OS: free the WebView (a whole one per launch otherwise). */
    @Override protected void onDestroy() {
        if (web != null) { try { web.destroy(); } catch (Exception ignored) { } web = null; }
        super.onDestroy();
    }

    /** The remote's play/pause keys go to the page once per press (WebView may not pass media keys on, or pass them
     *  twice through the media session). */
    @Override public boolean dispatchKeyEvent(android.view.KeyEvent e) {
        String act = TvFiles.mediaAction(e.getKeyCode());
        if (act == null || web == null) return super.dispatchKeyEvent(e);
        if (e.getAction() == android.view.KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0)
            web.evaluateJavascript("window.SHTV&&SHTV.media&&SHTV.media(" + Assets.quote(act) + ")", null);
        return true;
    }

    @Override public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("!!(window.SHTV&&SHTV.back())", v -> { if (!"true".equals(v)) TvActivity.super.onBackPressed(); });
    }

    private void toPage(String js) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript(js, null); }); }

    // ------------------------------------------------------------ the phone's pitch (UDP)
    private void listen(int g) {
        DatagramSocket s = null;
        try {
            s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(TvFiles.PITCH_PORT));
            synchronized (sockLock) {
                if (!running || g != generation) { s.close(); return; } // the app left the screen (or started again) while this was starting
                udp = s;
            }
            byte[] buf = new byte[600];
            while (alive(g)) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                s.receive(p);
                if (p.getLength() > 512) continue;
                String msg = new String(p.getData(), p.getOffset(), p.getLength(), StandardCharsets.UTF_8);
                if (TvFiles.isHello(msg)) {
                    byte[] r = TvFiles.helloReply(Build.MODEL, ip()).getBytes(StandardCharsets.UTF_8);
                    try { s.send(new DatagramPacket(r, r.length, p.getAddress(), p.getPort())); } catch (Exception ignored) { }
                }
                long now = System.currentTimeMillis();
                if (TvFiles.ackDue(msg, lastAck, now)) {
                    lastAck = now;
                    byte[] r = TvFiles.ackReply().getBytes(StandardCharsets.UTF_8);
                    try { s.send(new DatagramPacket(r, r.length, p.getAddress(), p.getPort())); } catch (Exception ignored) { }
                }
                toPage("window.SHTV&&SHTV.message(" + Assets.quote(msg) + ")");
            }
        } catch (Exception e) {
            if (alive(g)) toPage("window.SHTV&&SHTV.problem&&SHTV.problem(" + Assets.quote("The TV couldn't listen for the phone: " + e.getMessage()) + ")");
        } finally {
            synchronized (sockLock) { if (udp == s) udp = null; }
            if (s != null) s.close(); // this start's socket never outlives its thread (onStop may have closed another)
        }
    }

    /** This TV's address on the home network (the phone and the PC need it). */
    static String ip() {
        try {
            java.util.List<String[]> found = new java.util.ArrayList<>();
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) if (a instanceof Inet4Address && a.isSiteLocalAddress()) found.add(new String[]{ni.getName(), a.getHostAddress()});
            }
            return TvFiles.pickIp(found); // Wi-Fi / Ethernet, never a Wi-Fi Direct address the phone can't reach
        } catch (Exception ignored) { }
        return "";
    }

    // ------------------------------------------------------------ the page's files and the songs folder
    private WebResourceResponse serve(String urlPath, Map<String, String> req) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        String p = urlPath == null ? "" : urlPath;
        if (p.equals("/songs/index.json")) {
            byte[] b = TvFiles.index(songs.list()).getBytes(StandardCharsets.UTF_8);
            return new WebResourceResponse("application/json", "UTF-8", 200, "OK", h, new ByteArrayInputStream(b));
        }
        if (p.startsWith("/songs/")) {
            String name = p.substring(7); // WebView has already decoded the path
            if (TvFiles.safeName(name) != null && TvFiles.safeName(name).equals(name)) {
                File f = new File(songs, name);
                try {
                    if (f.isFile()) {
                        String mime = TvFiles.mime(name);
                        long size = f.length();
                        h.put("Accept-Ranges", "bytes");
                        String rh = null;
                        if (req != null) for (Map.Entry<String, String> e : req.entrySet()) if ("range".equalsIgnoreCase(e.getKey())) rh = e.getValue();
                        long[] rg = TvFiles.range(rh, size);
                        FileInputStream in = new FileInputStream(f);
                        try {
                            if (rg == null) {
                                h.put("Content-Length", String.valueOf(size));
                                return new WebResourceResponse(mime, Assets.isText(mime) ? "UTF-8" : null, 200, "OK", h, in);
                            }
                            h.put("Content-Range", "bytes " + rg[0] + "-" + rg[1] + "/" + size);
                            h.put("Content-Length", String.valueOf(rg[1] - rg[0] + 1));
                            return new WebResourceResponse(mime, Assets.isText(mime) ? "UTF-8" : null, 206, "Partial Content", h, new TvFiles.RangeStream(in, rg[0], rg[1]));
                        } catch (Exception e) {
                            try { in.close(); } catch (Exception ignored) { }
                            throw e;
                        }
                    }
                } catch (Exception ignored) { }
            }
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
        }
        String a = Assets.path(p);
        if (a != null) {
            try {
                InputStream in = getAssets().open(a);
                String mime = Assets.mime(a);
                return new WebResourceResponse(mime, Assets.isText(mime) ? "UTF-8" : null, 200, "OK", h, in);
            } catch (Exception ignored) { }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
    }

    // ------------------------------------------------------------ adding songs from a PC browser (HTTP, port 47322)
    private void uploads(int g) {
        ServerSocket ss = null;
        try {
            // the port can still be held for a moment by the previous start's thread (it closes itself): try again briefly
            // (a ServerSocket whose bind failed is closed, so each try makes a new one)
            for (int i = 0; ; i++) {
                ss = new ServerSocket();
                ss.setReuseAddress(true);
                try { ss.bind(new InetSocketAddress(TvFiles.UPLOAD_PORT)); break; }
                catch (java.io.IOException e) { ss.close(); if (i >= 9 || !alive(g)) throw e; Thread.sleep(300); }
            }
            synchronized (sockLock) {
                if (!running || g != generation) { ss.close(); return; }
                http = ss;
            }
            while (alive(g)) {
                final Socket c = ss.accept();
                new Thread(() -> server.handle(c), "upload").start();
            }
        } catch (Exception ignored) {
        } finally {
            synchronized (sockLock) { if (http == ss) http = null; }
            try { if (ss != null) ss.close(); } catch (Exception ignored) { } // never left listening on 47322 after its start ended
        }
    }

    class Bridge {
        /** For the page: where the phone and the PC find this TV, and the code for adding songs. */
        @JavascriptInterface public String info() {
            String ip = ip();
            return "{\"ip\":" + Assets.quote(ip) + ",\"port\":" + TvFiles.PITCH_PORT + ",\"upload\":" + Assets.quote(ip.isEmpty() ? "" : "http://" + ip + ":" + TvFiles.UPLOAD_PORT + "/") + ",\"code\":" + Assets.quote(code) + ",\"name\":" + Assets.quote(Build.MODEL) + ",\"app\":" + version() + "}";
        }
        /** This app's version code: the page compares it with GitHub's (dist/tv-version.json), as nothing updates this app by itself. */
        private long version() {
            try {
                android.content.pm.PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
                return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
            } catch (Exception e) { return 0; }
        }
            /** The page's best scores, timing per song and settings (each time they change), for the backup page. */
        @JavascriptInterface public void keep(String json) {
            if (json != null && json.length() <= TvServer.MAX_PROGRESS / 4) server.progress = json;
        }
    }
}
