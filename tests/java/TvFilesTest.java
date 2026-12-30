package app.singinghelper;

/** Plain-JVM checks of the TV app's TvFiles helpers (run by tests/java.cjs). */
public class TvFilesTest {
    static int fails = 0;
    static void check(String label, boolean ok) { System.out.println((ok ? "ok   " : "FAIL ") + label); if (!ok) fails++; }
    static byte[] readRange(java.io.InputStream in, long start, boolean webView, int step) throws java.io.IOException {
        if (webView) {
            int size = in.available();
            if (size > 0 && start >= size) throw new java.io.IOException("range not satisfiable");
            for (long left = start; left > 0; ) { long n = in.skip(left); if (n <= 0) throw new java.io.IOException("range not satisfiable"); left -= n; }
        }
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        if (step == 1) { for (int c; (c = in.read()) >= 0; ) out.write(c); }
        else { byte[] b = new byte[step]; for (int n; (n = in.read(b, 0, step)) >= 0; ) out.write(b, 0, n); }
        return out.toByteArray();
    }
    public static void main(String[] a) {
        check("song files keep their names", "My Song (Live).txt".equals(TvFiles.safeName("My Song (Live).txt")) && "Beyoncé - Halo.mp3".equals(TvFiles.safeName("Beyoncé - Halo.mp3")));
        check("a decomposed accent (e + U+0301) is the same name as \"é\"", "Beyoncé - Halo.mp3".equals(TvFiles.safeName("Beyonce\u0301 - Halo.mp3")));
        check("folders in a name are dropped", "song.txt".equals(TvFiles.safeName("../../etc/song.txt")) && "song.mp3".equals(TvFiles.safeName("C:\\Users\\x\\song.mp3")));
        check("hidden, empty, no-type and other types refused", TvFiles.safeName(".hidden.txt") == null && TvFiles.safeName("") == null && TvFiles.safeName(null) == null
            && TvFiles.safeName(".txt") == null && TvFiles.safeName("run.apk") == null && TvFiles.safeName("page.html") == null && TvFiles.safeName("noext") == null);
        check("one _ per character, emoji and fractions included (as the page's uploadName)", "Song _.mp3".equals(TvFiles.safeName("Song \uD83C\uDFA4.mp3")) && "Track _.mp3".equals(TvFiles.safeName("Track \u00BD.mp3"))
            && "Ni\u00F1o ng \u00D1.ogg".equals(TvFiles.safeName("Ni\u00F1o ng \u00D1.ogg")));
        check("no code at all (favicon, a reload) is not a wrong guess; a typed code is", !TvFiles.isGuess(TvFiles.query("/favicon.ico", "code")) && !TvFiles.isGuess(TvFiles.query("/list?code=", "code"))
            && TvFiles.isGuess(TvFiles.query("/list?code=1234", "code")));
        check("odd characters become _", "a_b_c.txt".equals(TvFiles.safeName("a:b*c.txt")) && "x_y.ogg".equals(TvFiles.safeName("x\0y.ogg")));
        StringBuilder longName = new StringBuilder(); for (int i = 0; i < 130; i++) longName.append('a');
        check("very long names refused", TvFiles.safeName(longName + ".txt") == null);
        check("audio types", TvFiles.mime("a.mp3").equals("audio/mpeg") && TvFiles.mime("a.M4A").equals("audio/mp4") && TvFiles.mime("a.opus").equals("audio/ogg")
            && TvFiles.mime("a.txt").equals("text/plain") && TvFiles.mime("a.jpg").equals("image/jpeg"));
        check("songs/index.json: charts only, sorted, names encoded",
            "[{\"txt\":\"songs/a%20song.txt\"},{\"txt\":\"songs/B.txt\"}]".equals(TvFiles.index(new String[]{"B.txt", "song.mp3", "a song.txt", ".part-3", "x.apk"})));
        check("index of an empty or missing folder", "[]".equals(TvFiles.index(new String[0])) && "[]".equals(TvFiles.index(null)));
        check("a file stored under an unsafe name isn't listed", "[]".equals(TvFiles.index(new String[]{"a:b.txt"})));
        check("every song file by name for the backup, none of ours or odd ones", "[\"B.txt\",\"a \u00F1.mp3\"]".equals(TvFiles.names(new String[]{"a \u00F1.mp3", ".part-3", "B.txt", "x.apk", "a:b.txt"})) && "[]".equals(TvFiles.names(null)));
        check("only a chart's own name is a chart (no folders, no audio)", TvFiles.isChart("a b.TXT") && !TvFiles.isChart("../a.txt") && !TvFiles.isChart("x/a.txt") && !TvFiles.isChart("a.mp3") && !TvFiles.isChart(null) && !TvFiles.isChart(".part.txt"));
        check("query values decoded", "a b.txt".equals(TvFiles.query("/upload?name=a%20b.txt&code=1234", "name")) && "1234".equals(TvFiles.query("/upload?name=x&code=1234", "code"))
            && TvFiles.query("/upload", "code") == null && TvFiles.query("/upload?x=1", "code") == null && "".equals(TvFiles.query("/u?code", "code")) && TvFiles.query(null, "a") == null);
        check("route without the query", "/upload".equals(TvFiles.route("/upload?x=1")) && "/".equals(TvFiles.route("/")) && "".equals(TvFiles.route(null)));
        check("the code must match exactly", TvFiles.codeOk("0427", "0427") && !TvFiles.codeOk("0428", "0427") && !TvFiles.codeOk("042", "0427") && !TvFiles.codeOk(null, "0427") && !TvFiles.codeOk("04270", "0427"));
        String pitch = "{\"v\":1,\"type\":\"pitch\",\"seq\":5,\"hz\":220}";
        check("pitch answered about once a second (the phone shows the TV hears it)", TvFiles.ackDue(pitch, 0, 5000) && !TvFiles.ackDue(pitch, 5000, 5900) && TvFiles.ackDue(pitch, 5000, 6000)
            && !TvFiles.ackDue("{\"v\":1,\"type\":\"hello\"}", 0, 5000) && !TvFiles.ackDue(null, 0, 5000) && TvFiles.ackDue(pitch, 9000, 100) && TvFiles.ackReply().contains("\"type\":\"ack\""));
        check("hello found and answered", TvFiles.isHello("{\"v\":1,\"type\":\"hello\",\"name\":\"Pixel\"}") && !TvFiles.isHello("{\"v\":1,\"type\":\"pitch\"}") && !TvFiles.isHello(null)
            && TvFiles.helloReply("AFT\"x", "192.168.1.9").equals("{\"v\":1,\"type\":\"tv\",\"name\":\"AFT\\\"x\",\"ip\":\"192.168.1.9\"}"));
        check("upload page only by the TV's own address", TvFiles.hostOk("192.168.1.50:47322", "192.168.1.50") && TvFiles.hostOk("192.168.1.50", "192.168.1.50")
            && !TvFiles.hostOk("evil.example:47322", "192.168.1.50") && !TvFiles.hostOk(null, "192.168.1.50") && !TvFiles.hostOk("192.168.1.50:47322", ""));
        long[] r1 = TvFiles.range("bytes=0-", 1000), r2 = TvFiles.range("bytes=100-199", 1000), r3 = TvFiles.range("bytes=-100", 1000), r4 = TvFiles.range("bytes=900-5000", 1000);
        check("Range requests for seeking in songs", r1[0] == 0 && r1[1] == 999 && r2[0] == 100 && r2[1] == 199 && r3[0] == 900 && r3[1] == 999 && r4[0] == 900 && r4[1] == 999);
        check("ranges outside the file or odd ones: the whole file", TvFiles.range("bytes=1000-", 1000) == null && TvFiles.range("bytes=5-2", 1000) == null
            && TvFiles.range("bytes=0-1,5-6", 1000) == null && TvFiles.range("items=0-1", 1000) == null && TvFiles.range(null, 1000) == null && TvFiles.range("bytes=x-", 1000) == null
            && TvFiles.range("bytes=-0", 1000) == null && TvFiles.range("bytes=0-", 0) == null);
        // song audio from a point on, read as Android's WebView does (it checks the range against available() and skips there
        // itself), and by a reader that doesn't skip: the same bytes, no more than asked for
        byte[] song = new byte[1000]; for (int i = 0; i < song.length; i++) song[i] = (byte) (i * 7 + i / 256);
        String wrong = "";
        for (long[] q : new long[][]{{0, 999}, {100, 199}, {700, 999}, {999, 999}, {0, 0}}) for (boolean webView : new boolean[]{true, false}) for (int step : new int[]{1, 64, 5000}) {
            try {
                byte[] want = java.util.Arrays.copyOfRange(song, (int) q[0], (int) q[1] + 1);
                byte[] got = readRange(new TvFiles.RangeStream(new java.io.ByteArrayInputStream(song) {
                    @Override public synchronized long skip(long n) { return super.skip(Math.min(n, 300)); } // may move less than asked
                }, q[0], q[1]), q[0], webView, step);
                if (!java.util.Arrays.equals(want, got)) wrong += q[0] + "-" + q[1] + (webView ? " WebView" : " plain") + " by " + step + ": " + got.length + " bytes; ";
            } catch (Exception e) { wrong += q[0] + "-" + q[1] + (webView ? " WebView" : " plain") + ": " + e.getMessage() + "; "; }
        }
        check("a song asked for again part way in comes from the right place" + (wrong.isEmpty() ? "" : " (" + wrong + ")"), wrong.isEmpty());
        try {
            TvFiles.RangeStream rs = new TvFiles.RangeStream(new java.io.ByteArrayInputStream(song) {
                @Override public synchronized long skip(long n) { if (n < 0) throw new IllegalArgumentException("neg skip: " + n); return super.skip(n); }
            }, 10, 12);
            long s1 = rs.skip(100), s2 = rs.skip(50);
            int eof = rs.read();
            TvFiles.RangeStream rsNeg = new TvFiles.RangeStream(new java.io.ByteArrayInputStream(song) {
                @Override public synchronized long skip(long n) { return -5; }
            }, 0, 10);
            rsNeg.skip(4);
            int b0 = rsNeg.read();
            check("RangeStream.skip stops cleanly at end and ignores negative skip", s1 == 13 && s2 == 0 && eof == -1 && b0 == (song[0] & 0xff));
        } catch (Exception e) { check("RangeStream.skip stops cleanly at end and ignores negative skip (" + e + ")", false); }
        check("wrong codes: a growing wait after 5", TvFiles.lockoutMs(4) == 0 && TvFiles.lockoutMs(5) == 30_000 && TvFiles.lockoutMs(6) == 60_000 && TvFiles.lockoutMs(100) == 3_600_000);
        java.util.List<String[]> nets = new java.util.ArrayList<>();
        nets.add(new String[]{"p2p-wlan0-0", "192.168.49.1"}); nets.add(new String[]{"wlan0", "192.168.1.23"}); nets.add(new String[]{"tun0", "10.8.0.2"});
        check("the TV's address: Wi-Fi, not Wi-Fi Direct or a VPN, whatever the order", "192.168.1.23".equals(TvFiles.pickIp(nets)));
        nets.add(new String[]{"eth0", "192.168.1.40"});
        check("Ethernet before Wi-Fi", "192.168.1.40".equals(TvFiles.pickIp(nets)));
        java.util.List<String[]> only = new java.util.ArrayList<>(); only.add(new String[]{"p2p0", "192.168.49.1"});
        check("only Wi-Fi Direct: no address", "".equals(TvFiles.pickIp(only)) && "".equals(TvFiles.pickIp(null)) && "".equals(TvFiles.pickIp(new java.util.ArrayList<>())));
        java.util.List<String[]> odd = new java.util.ArrayList<>(); odd.add(new String[]{"br0", "192.168.0.5"});
        check("another home-network interface still counts", "192.168.0.5".equals(TvFiles.pickIp(odd)));
        check("media keys", "playpause".equals(TvFiles.mediaAction(85)) && "playpause".equals(TvFiles.mediaAction(79)) && "play".equals(TvFiles.mediaAction(126))
            && "pause".equals(TvFiles.mediaAction(127)) && TvFiles.mediaAction(66) == null && TvFiles.mediaAction(4) == null);
        System.out.println(fails == 0 ? "java (TV): passed" : "java (TV): " + fails + " FAILED");
        System.exit(fails == 0 ? 0 : 1);
    }
}
