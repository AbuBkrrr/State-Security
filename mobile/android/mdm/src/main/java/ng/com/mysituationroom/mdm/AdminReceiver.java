package ng.com.mysituationroom.mdm;

import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.PersistableBundle;

// The device-admin component. Android calls onProfileProvisioningComplete once the QR enrolment has made this app
// the device owner (Android 8-11 path; Android 12+ also goes through PolicyComplianceActivity).
public class AdminReceiver extends DeviceAdminReceiver {
    static ComponentName name(Context c) { return new ComponentName(c, AdminReceiver.class); }

    @Override
    public void onProfileProvisioningComplete(Context c, Intent i) {
        PersistableBundle b = i.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        Prefs.save(c, b);
        Policy.baseline(c);
        AgentService.start(c);
    }

    @Override
    public void onEnabled(Context c, Intent i) {
        AgentService.start(c);
    }
}
