package app.singinghelper;

import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Plain-Java helpers for the TV app (no Android classes, so they're tested on the JVM): which song files may be stored,
 * the song list the page reads (songs/index.json), their MIME types, and the bits of an HTTP request the upload server
 * needs.
 */
final class TvFiles {
    private TvFiles() { }
    static final int PITCH_PORT = 47321, UPLOAD_PORT = 47322;
    static final long MAX_UPLOAD = 200L * 1024 * 1024;
    static final String[] KINDS = {".txt", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".flac", ".webm", ".jpg", ".jpeg", ".png"};

    /** A file name safe to keep in the songs folder (no folders, no hidden files, a song/audio/picture type), or null. */
    static String safeName(String raw) {
        if (raw == null) return null;
        // NFC first (as the page's uploadName): "e" + a combining accent and "é" are the same name
        String n = java.text.Normalizer.normalize(raw, java.text.Normalizer.Form.NFC);
        int s = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'));
        if (s >= 0) n = n.substring(s + 1);
        n = n.trim();
        if (n.isEmpty() || n.startsWith(".") || n.length() > 120) return null;
        StringBuilder b = new StringBuilder();
        // by code point (an emoji is one character, as in the page's audioName), letters and decimal digits kept
        for (int i = 0; i < n.length(); ) {
            int c = n.codePointAt(i);
            i += Character.charCount(c);
            if (Character.isLetterOrDigit(c) || (c < 128 && " ._()'&,!+-".indexOf(c) >= 0)) b.appendCodePoint(c); else b.append('_');
        }
        String out = b.toString();
        String low = out.toLowerCase(Locale.ROOT);
        for (String k : KINDS) if (low.endsWith(k) && low.length() > k.length()) return out;
        return null;
    }

    static String mime(String name) {
        String p = name.toLowerCase(Locale.ROOT);
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".m4a") || p.endsWith(".aac")) return "audio/mp4";
        if (p.endsWith(".ogg") || p.endsWith(".opus")) return "audio/ogg";
        if (p.endsWith(".flac")) return "audio/flac";
        if (p.endsWith(".webm")) return "audio/webm";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        return Assets.mime(p);
    }

    /** songs/index.json for the page: every chart (.txt) in the folder, by name. */
    static String index(String[] names) {
        List<String> txt = new ArrayList<>();
        if (names != null) for (String n : names) if (n != null && safeName(n) != null && safeName(n).equals(n) && n.toLowerCase(Locale.ROOT).endsWith(".txt")) txt.add(n);
        String[] a = txt.toArray(new String[0]);
        Arrays.sort(a, String.CASE_INSENSITIVE_ORDER);
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) b.append(i > 0 ? "," : "").append("{\"txt\":").append(Assets.quote("songs/" + enc(a[i]))).append('}');
        return b.append(']').toString();
    }

    static boolean isChart(String name) { return name != null && name.equals(safeName(name)) && name.toLowerCase(Locale.ROOT).endsWith(".txt"); }

    /** Every song file in the folder (charts, audio, pictures) by its own name, for the backup page. */
    static String names(String[] names) {
        List<String> a = new ArrayList<>();
        if (names != null) for (String n : names) if (n != null && n.equals(safeName(n))) a.add(n);
        java.util.Collections.sort(a);
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.size(); i++) b.append(i > 0 ? "," : "").append(Assets.quote(a.get(i)));
        return b.append(']').toString();
    }

    static String enc(String s) {
        try { return URLEncoder.encode(s, "UTF-8").replace("+", "%20"); } catch (Exception e) { return s; }
    }
    static String dec(String s) {
        try { return URLDecoder.decode(s, "UTF-8"); } catch (Exception e) { return null; }
    }

    /** The value of ?key= in a request target like "/upload?name=a%20b.txt&code=1234", decoded; null if absent. */
    static String query(String target, String key) {
        if (target == null) return null;
        int q = target.indexOf('?');
        if (q < 0) return null;
        for (String kv : target.substring(q + 1).split("&")) {
            int e = kv.indexOf('=');
            String k = e < 0 ? kv : kv.substring(0, e);
            if (k.equals(key)) return e < 0 ? "" : dec(kv.substring(e + 1));
        }
        return null;
    }
    /** "/upload?x=1" -> "/upload" */
    static String route(String target) {
        if (target == null) return "";
        int q = target.indexOf('?');
        return q < 0 ? target : target.substring(0, q);
    }

    /** The code on the TV screen must match (so only someone who can see the TV adds or removes songs). */
    /* A request with no code at all (the browser's own /favicon.ico, a stray reload) isn't a guess at the code: it
       must not count towards the lock-out, or a few page loads would lock uploads before he typed anything. */
    static boolean isGuess(String given) { return given != null && !given.isEmpty(); }

    static boolean codeOk(String given, String code) {
        if (given == null || code == null || given.length() != code.length()) return false;
        int d = 0;
        for (int i = 0; i < code.length(); i++) d |= given.charAt(i) ^ code.charAt(i);
        return d == 0;
    }

    /** The phone asks "who's there?" ({"v":1,"type":"hello",...}): answered directly, not only passed to the page. */
    static boolean isHello(String msg) { return msg != null && msg.length() < 512 && msg.contains("\"type\":\"hello\""); }
    /** The TV answers the phone's pitch messages about once a second ({"v":1,"type":"ack"}), so the phone can say
     *  whether the TV really hears it (UDP itself never says when nobody is listening). */
    static final long ACK_MS = 1000;
    static boolean ackDue(String msg, long lastAck, long now) {
        return msg != null && msg.length() < 512 && msg.contains("\"type\":\"pitch\"") && (now - lastAck >= ACK_MS || now < lastAck);
    }
    static String ackReply() { return "{\"v\":1,\"type\":\"ack\"}"; }
    static String helloReply(String name, String ip) {
        return "{\"v\":1,\"type\":\"tv\",\"name\":" + Assets.quote(name) + ",\"ip\":" + Assets.quote(ip) + "}";
    }

    /** Which of the TV's addresses the phone and the PC should use: Ethernet first, then Wi-Fi, then anything else on
     *  the home network; never Wi-Fi Direct (p2p*, often 192.168.49.x), VPNs or mobile data. Each entry is
     *  {interface name, IPv4 address}; "" when there is none. */
    static int ipRank(String ifName, String addr) {
        String n = ifName == null ? "" : ifName.toLowerCase(Locale.ROOT);
        if (addr == null || addr.isEmpty() || n.startsWith("p2p") || n.startsWith("tun") || n.startsWith("ppp") || n.startsWith("rmnet")
            || n.startsWith("ccmni") || n.startsWith("dummy") || n.startsWith("veth") || n.startsWith("docker") || n.startsWith("ipsec")) return -1;
        if (n.startsWith("eth")) return 3;
        if (n.startsWith("wlan") || n.startsWith("wifi")) return 2;
        return 1;
    }
    static String pickIp(java.util.List<String[]> found) {
        String best = ""; int bestRank = -1;
        if (found != null) for (String[] f : found) {
            if (f == null || f.length < 2) continue;
            int r = ipRank(f[0], f[1]);
            if (r > bestRank) { bestRank = r; best = f[1]; }
        }
        return bestRank < 0 ? "" : best;
    }

    /** A remote's media key (Android key code) as what the page should do: "playpause", "play", "pause", or null. */
    static String mediaAction(int keyCode) {
        switch (keyCode) {
            case 85: case 79: return "playpause"; // KEYCODE_MEDIA_PLAY_PAUSE, KEYCODE_HEADSETHOOK
            case 126: return "play";              // KEYCODE_MEDIA_PLAY
            case 127: return "pause";             // KEYCODE_MEDIA_PAUSE
            default: return null;
        }
    }

    /** The Host a browser sent must be this TV's own address (a web page can't reach the upload page by a name it
     *  points at the TV: DNS rebinding). */
    static boolean hostOk(String host, String ip) {
        if (host == null || ip == null || ip.isEmpty()) return false;
        String h = host.trim();
        return h.equals(ip) || h.equals(ip + ":" + UPLOAD_PORT);
    }

    /** A song file for a Range request, cut off after the range's last byte. The file is handed over from its first byte:
     *  Android's WebView reads the Range header too, checks it against available() and skips to the range's start itself
     *  (Chromium's input_stream_reader.cc). A stream already moved there was skipped twice, so a song asked for again
     *  part way in (a long pause, Home and back) went on from the wrong place or lost its sound. A reader that doesn't
     *  skip still gets the range: the first read moves to its start. */
    static final class RangeStream extends java.io.FilterInputStream {
        private final long start, end; private long pos;
        RangeStream(java.io.InputStream in, long start, long end) { super(in); this.start = start; this.end = end; }
        private void toStart() throws java.io.IOException {
            while (pos < start) { long n = in.skip(start - pos); if (n <= 0) { if (in.read() < 0) throw new java.io.EOFException(); n = 1; } pos += n; }
        }
        @Override public long skip(long n) throws java.io.IOException {
            if (n <= 0 || pos > end) return 0;
            long k = in.skip(Math.min(n, end + 1 - pos));
            if (k > 0) pos += k;
            return k;
        }
        @Override public int read() throws java.io.IOException { toStart(); if (pos > end) return -1; int c = in.read(); if (c >= 0) pos++; return c; }
        @Override public int read(byte[] b, int off, int len) throws java.io.IOException {
            if (len == 0) return 0;
            toStart();
            if (pos > end) return -1;
            int n = in.read(b, off, (int) Math.min(len, end + 1 - pos));
            if (n > 0) pos += n;
            return n;
        }
        @Override public boolean markSupported() { return false; }
    }

    /** A "Range: bytes=a-b" request for a file of `size` bytes: {start, end} (inclusive), or null for the whole file
     *  (no range, one we don't understand, or one outside the file). */
    static long[] range(String header, long size) {
        if (header == null || size <= 0) return null;
        String h = header.trim();
        if (!h.startsWith("bytes=") || h.indexOf(',') >= 0) return null;
        String r = h.substring(6).trim();
        int d = r.indexOf('-');
        if (d < 0) return null;
        try {
            String a = r.substring(0, d).trim(), b = r.substring(d + 1).trim();
            long start, end;
            if (a.isEmpty()) { if (b.isEmpty()) return null; long n = Long.parseLong(b); if (n <= 0) return null; start = Math.max(0, size - n); end = size - 1; }
            else { start = Long.parseLong(a); end = b.isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(b)); }
            if (start < 0 || start >= size || end < start) return null;
            return new long[]{start, end};
        } catch (NumberFormatException e) { return null; }
    }

    /** Wrong codes: after 5 in a row, the upload page waits (30 s, then twice as long each time). */
    static long lockoutMs(int wrong) {
        if (wrong < 5) return 0;
        return Math.min(3_600_000L, 30_000L << Math.min(7, wrong - 5));
    }
}
