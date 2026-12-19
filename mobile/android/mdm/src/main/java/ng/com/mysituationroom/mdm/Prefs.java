package ng.com.mysituationroom.mdm;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.PersistableBundle;

// Enrolment settings handed over by the QR code (server address, one-time enrolment token, which app to run),
// plus the device token the server gives back. Stored in this app's private storage only.
final class Prefs {
    private Prefs() {}

    static SharedPreferences p(Context c) { return c.getSharedPreferences("mdm", Context.MODE_PRIVATE); }

    static String server(Context c) { return p(c).getString("server", ""); }
    static String enrollToken(Context c) { return p(c).getString("enroll", ""); }
    static String deviceToken(Context c) { return p(c).getString("device", ""); }
    static String app(Context c) { return p(c).getString("app", "officer"); }
    static boolean kiosk(Context c) { return p(c).getBoolean("kiosk", false); }

    static void setDeviceToken(Context c, String t) { p(c).edit().putString("device", t).remove("enroll").apply(); }
    static void setKiosk(Context c, boolean on) { p(c).edit().putBoolean("kiosk", on).apply(); }
    static void setApp(Context c, String a) { p(c).edit().putString("app", a).apply(); }

    // the QR code's admin-extras bundle: {server, token, app}
    static void save(Context c, PersistableBundle b) {
        if (b == null) return;
        SharedPreferences.Editor e = p(c).edit();
        String s = b.getString("server", "");
        if (!s.isEmpty()) e.putString("server", s.replaceAll("/+$", ""));
        String t = b.getString("token", "");
        if (!t.isEmpty() && deviceToken(c).isEmpty()) e.putString("enroll", t);
        String a = b.getString("app", "");
        if (!a.isEmpty()) e.putString("app", a);
        e.apply();
    }

    // Android package of each State Security app the manager can install and lock to
    static String pkg(String app) {
        switch (app) {
            case "observer": return "ng.com.mysituationroom.observer";
            case "room": return "ng.com.mysituationroom.room";
            default: return "ng.com.mysituationroom.officer";
        }
    }
}
