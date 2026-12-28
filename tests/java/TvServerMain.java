package app.singinghelper;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;

/**
 * The TV app's real web server (TvServer) on this computer, for tests/e2e/tv-backup.cjs: the songs folder and the code
 * are given; each script it would run in the TV's page is printed as "JS ..." and "KEEP <json>" on the input is the page
 * handing over its scores.
 */
public class TvServerMain {
    public static void main(String[] a) throws Exception {
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        TvServer server = new TvServer(new File(a[0]), a[1], new TvServer.Host() {
            @Override public String ip() { return "127.0.0.1"; }
            @Override public void page(String js) { synchronized (out) { out.println("JS " + js); } }
        });
        ServerSocket ss = new ServerSocket(TvFiles.UPLOAD_PORT, 50, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> {
            try { while (true) { Socket c = ss.accept(); new Thread(() -> server.handle(c)).start(); } } catch (Exception e) { System.exit(1); }
        });
        t.setDaemon(true); t.start();
        out.println("READY");
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        for (String l; (l = in.readLine()) != null; ) if (l.startsWith("KEEP ")) server.progress = l.substring(5);
    }
}
