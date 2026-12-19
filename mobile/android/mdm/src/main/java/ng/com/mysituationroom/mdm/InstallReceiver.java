package ng.com.mysituationroom.mdm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

// Result of a silent install: on success, protect the app (permissions granted, uninstall blocked) and open it.
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String app = i.getStringExtra("app");
        if (app == null) app = Prefs.app(c);
        if (st == PackageInstaller.STATUS_SUCCESS) {
            Policy.protectApp(c, Prefs.pkg(app));
            AgentService.report(c, "installed", app);
            if (Prefs.kiosk(c)) Policy.kiosk(c, true);
        } else if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // not device owner (should not happen on an enrolled phone): let the holder confirm
            Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try { c.startActivity(confirm); } catch (Exception ignored) {}
            }
        } else {
            AgentService.report(c, "install_failed", app + ": " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
