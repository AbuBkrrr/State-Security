package ng.com.mysituationroom.mdm;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Silent install / update of a State Security app from the Command Center server (the device owner may install
// without asking the holder). Runs on the agent's worker thread.
final class Installer {
    private Installer() {}

    static void install(Context c, String app) throws Exception {
        String url = Prefs.server(c) + "/apks/" + app + ".apk";
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(Prefs.pkg(app));
        int id = pi.createSession(sp);
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(20000);
        h.setReadTimeout(60000);
        if (h.getResponseCode() != 200) throw new Exception("download failed: HTTP " + h.getResponseCode());
        try (PackageInstaller.Session s = pi.openSession(id);
             InputStream in = h.getInputStream();
             OutputStream out = s.openWrite(app + ".apk", 0, -1)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            s.fsync(out);
            out.close();
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            Intent done = new Intent(c, InstallReceiver.class).putExtra("app", app);
            PendingIntent p = PendingIntent.getBroadcast(c, id, done, flags);
            s.commit(p.getIntentSender());
        } finally {
            h.disconnect();
        }
    }
}
