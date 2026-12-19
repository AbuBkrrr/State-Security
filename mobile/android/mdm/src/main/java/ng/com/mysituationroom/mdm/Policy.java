package ng.com.mysituationroom.mdm;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.UserManager;
import android.util.Log;

// What the device owner enforces on a state-issued handset. Every call is wrapped: one policy an older Android
// does not support must never stop the rest from being applied.
final class Policy {
    private static final String TAG = "MDM";
    private Policy() {}

    static DevicePolicyManager dpm(Context c) { return (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE); }

    static boolean isOwner(Context c) { return dpm(c).isDeviceOwnerApp(c.getPackageName()); }

    // permissions the State Security apps need, granted up front so a field officer never sees a prompt
    static final String[] APP_PERMS = {
        Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO, Manifest.permission.ACCESS_FINE_LOCATION,
        Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION,
        "android.permission.POST_NOTIFICATIONS", "android.permission.BLUETOOTH_SCAN", "android.permission.BLUETOOTH_ADVERTISE",
        "android.permission.BLUETOOTH_CONNECT", "android.permission.NEARBY_WIFI_DEVICES",
    };
    static final String[] SELF_PERMS = {
        Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION,
        Manifest.permission.ACCESS_BACKGROUND_LOCATION, "android.permission.POST_NOTIFICATIONS",
    };

    // applied once at enrolment (and again at every start, so a policy reset by an update comes back)
    static void baseline(Context c) {
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = AdminReceiver.name(c);
        run(() -> d.setPermissionPolicy(a, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT));
        for (String p : SELF_PERMS) run(() -> d.setPermissionGrantState(a, c.getPackageName(), p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED));
        run(() -> d.setUninstallBlocked(a, c.getPackageName(), true));
        // the phone cannot be reset, have users added, booted to safe mode or have its date/time changed by the holder
        String[] restrict = {
            UserManager.DISALLOW_FACTORY_RESET, UserManager.DISALLOW_SAFE_BOOT, UserManager.DISALLOW_ADD_USER,
            UserManager.DISALLOW_REMOVE_USER, UserManager.DISALLOW_CONFIG_DATE_TIME, UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA,
            UserManager.DISALLOW_USB_FILE_TRANSFER, UserManager.DISALLOW_DEBUGGING_FEATURES,
        };
        for (String r : restrict) run(() -> d.addUserRestriction(a, r));
        // location stays on: the Situation Room must always see where the handset is
        if (Build.VERSION.SDK_INT >= 30) run(() -> d.setLocationEnabled(a, true));
        run(() -> d.addUserRestriction(a, UserManager.DISALLOW_CONFIG_LOCATION));
        if (Build.VERSION.SDK_INT >= 28) run(() -> d.setKeyguardDisabledFeatures(a, DevicePolicyManager.KEYGUARD_DISABLE_FEATURES_NONE));
        lockTaskList(c, Prefs.kiosk(c));
    }

    // the assigned State Security app: every permission granted, and it cannot be uninstalled or disabled
    static void protectApp(Context c, String pkg) {
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = AdminReceiver.name(c);
        for (String p : APP_PERMS) run(() -> d.setPermissionGrantState(a, pkg, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED));
        run(() -> d.setUninstallBlocked(a, pkg, true));
        run(() -> d.setApplicationHidden(a, pkg, false));
        lockTaskList(c, Prefs.kiosk(c));
    }

    // Kiosk: the phone runs only the State Security app (and this manager). Turning it off releases the phone at once.
    static void kiosk(Context c, boolean on) {
        Prefs.setKiosk(c, on);
        if (!isOwner(c)) return;
        DevicePolicyManager d = dpm(c);
        ComponentName a = AdminReceiver.name(c);
        lockTaskList(c, on);
        ComponentName home = new ComponentName(c, MainActivity.class);
        if (on) {
            IntentFilter f = new IntentFilter(Intent.ACTION_MAIN);
            f.addCategory(Intent.CATEGORY_HOME);
            f.addCategory(Intent.CATEGORY_DEFAULT);
            run(() -> d.addPersistentPreferredActivity(a, f, home));
            if (Build.VERSION.SDK_INT >= 28) {
                // keep the clock/battery and the global actions (power menu) visible; no notifications shade, no recents
                run(() -> d.setLockTaskFeatures(a, DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO | DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS));
            }
            Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            run(() -> c.startActivity(i));
        } else {
            run(() -> d.clearPackagePersistentPreferredActivities(a, c.getPackageName()));
        }
    }

    // removing an app from the lock-task list makes Android leave lock-task mode immediately
    private static void lockTaskList(Context c, boolean on) {
        if (!isOwner(c)) return;
        String[] list = on ? new String[] { c.getPackageName(), Prefs.pkg(Prefs.app(c)) } : new String[0];
        run(() -> dpm(c).setLockTaskPackages(AdminReceiver.name(c), list));
    }

    static void camera(Context c, boolean disabled) {
        if (isOwner(c)) run(() -> dpm(c).setCameraDisabled(AdminReceiver.name(c), disabled));
    }

    static void run(Runnable r) {
        try { r.run(); } catch (Throwable t) { Log.w(TAG, "policy not applied: " + t); }
    }
}
