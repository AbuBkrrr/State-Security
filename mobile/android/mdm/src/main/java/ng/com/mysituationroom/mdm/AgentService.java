package ng.com.mysituationroom.mdm;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

// The always-on agent. Every 30 seconds (sooner after a command) it checks in with the Command Center server:
// it reports battery, position, kiosk state and the installed app, and receives any pending device commands
// (lock, ring, locate, kiosk on/off, install/update, grant permissions, camera on/off, message, reboot, wipe),
// carries them out and reports each result. Everything it does is logged in the server's audit trail.
public class AgentService extends Service {
    private static final String TAG = "MDM", CH = "mdm";
    private static final int NOTE = 7101;
    private static final long EVERY = 30000;
    private HandlerThread worker;
    private Handler h;
    private Location last;
    private MediaPlayer ringer;

    static void start(Context c) {
        Intent i = new Intent(c, AgentService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception e) { Log.w(TAG, "start: " + e); }
    }

    // events from other components (install results): sent on the next check-in thread
    static void report(Context c, String type, String msg) {
        new Thread(() -> {
            try {
                JSONObject b = new JSONObject().put("type", type).put("msg", msg == null ? "" : msg);
                post(c, "/api/mdm/event", b);
            } catch (Exception e) { Log.w(TAG, "event: " + e); }
        }).start();
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CH, "Device management", NotificationManager.IMPORTANCE_LOW));
        Notification n = note("State-issued device · managed by State Security", false);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTE, n);
        } catch (Exception e) {
            // not yet device owner, so location is not granted: run without the foreground slot until enrolment
            Log.w(TAG, "foreground: " + e);
        }
        worker = new HandlerThread("mdm");
        worker.start();
        h = new Handler(worker.getLooper());
        Policy.baseline(this);
        watchLocation();
        h.post(this::tick);
    }

    @Override
    public int onStartCommand(Intent i, int f, int id) { return START_STICKY; }

    @Override
    public void onDestroy() {
        if (worker != null) worker.quitSafely();
        super.onDestroy();
    }

    private Notification note(String text, boolean alert) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, alert ? "mdm-msg" : CH) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_shield).setContentTitle("State Security").setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text)).setOngoing(!alert).build();
    }

    private void tick() {
        long next = EVERY;
        try {
            if (Prefs.server(this).isEmpty()) { next = 60000; }
            else if (Prefs.deviceToken(this).isEmpty()) register();
            else next = checkin();
        } catch (Exception e) {
            Log.w(TAG, "check-in failed: " + e);
        }
        h.postDelayed(this::tick, next);
    }

    private void register() throws Exception {
        String tok = Prefs.enrollToken(this);
        if (tok.isEmpty()) return;
        JSONObject b = info().put("token", tok);
        JSONObject r = post(this, "/api/mdm/register", b);
        if (r == null || !r.has("device_token")) return;
        Prefs.setDeviceToken(this, r.getString("device_token"));
        if (r.has("app")) Prefs.setApp(this, r.getString("app"));
        // first start on a new handset: install the assigned State Security app straight away
        String app = Prefs.app(this);
        if (!installed(Prefs.pkg(app))) {
            try { Installer.install(this, app); } catch (Exception e) { report(this, "install_failed", app + ": " + e.getMessage()); }
        } else Policy.protectApp(this, Prefs.pkg(app));
        if (r.optBoolean("kiosk", false)) Policy.kiosk(this, true);
    }

    private long checkin() throws Exception {
        JSONObject r = post(this, "/api/mdm/checkin", info());
        if (r == null) return EVERY;
        JSONArray cmds = r.optJSONArray("cmds");
        boolean did = false;
        if (cmds != null) for (int i = 0; i < cmds.length(); i++) {
            JSONObject c = cmds.getJSONObject(i);
            String ok = "done";
            try { ok = run(c.getString("cmd"), c.optJSONObject("args")); }
            catch (Exception e) { ok = "failed: " + e.getMessage(); }
            JSONObject res = new JSONObject().put("id", c.getLong("id")).put("ok", ok.startsWith("done")).put("msg", ok);
            try { post(this, "/api/mdm/result", res); } catch (Exception ignored) {}
            did = true;
        }
        long every = r.optLong("every", EVERY);
        return did ? 3000 : Math.max(10000, every);
    }

    @SuppressLint("MissingPermission")
    private String run(String cmd, JSONObject a) throws Exception {
        String app = Prefs.app(this);
        switch (cmd) {
            case "lock":
                Policy.dpm(this).lockNow();
                return "done";
            case "ring":
                ring(a == null ? 30 : a.optInt("seconds", 30));
                return "done: ringing";
            case "locate":
                Location l = freshest();
                return l == null ? "failed: no position yet" : "done: " + l.getLatitude() + "," + l.getLongitude() + " ±" + Math.round(l.getAccuracy()) + "m";
            case "kiosk_on":
                Policy.kiosk(this, true);
                return "done";
            case "kiosk_off":
                Policy.kiosk(this, false);
                return "done";
            case "install":
                String which = a != null && a.has("app") ? a.getString("app") : app;
                if (a != null && a.has("app")) Prefs.setApp(this, which);
                Installer.install(this, which);
                return "done: installing " + which;
            case "grant":
                Policy.protectApp(this, Prefs.pkg(app));
                return "done";
            case "camera_off":
                Policy.camera(this, true);
                return "done";
            case "camera_on":
                Policy.camera(this, false);
                return "done";
            case "message":
                message(a == null ? "" : a.optString("text", ""));
                return "done";
            case "open_app":
                Intent i = getPackageManager().getLaunchIntentForPackage(Prefs.pkg(app));
                if (i == null) return "failed: app not installed";
                startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return "done";
            case "reboot":
                if (Build.VERSION.SDK_INT >= 24) Policy.dpm(this).reboot(AdminReceiver.name(this));
                return "done";
            case "wipe":
                // report first: after this call the phone erases itself and restarts at the welcome screen
                Policy.dpm(this).wipeData(0);
                return "done";
            case "release":
                // hand the phone back as an ordinary phone: kiosk off, apps removable, then drop device ownership
                Policy.kiosk(this, false);
                Policy.run(() -> Policy.dpm(this).setUninstallBlocked(AdminReceiver.name(this), Prefs.pkg(app), false));
                Policy.run(() -> Policy.dpm(this).setUninstallBlocked(AdminReceiver.name(this), getPackageName(), false));
                Policy.run(() -> Policy.dpm(this).clearDeviceOwnerApp(getPackageName()));
                return "done";
            default:
                return "failed: unknown command " + cmd;
        }
    }

    private void ring(int seconds) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
                if (ringer != null) ringer.release();
                ringer = new MediaPlayer();
                ringer.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                ringer.setDataSource(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
                ringer.setLooping(true);
                ringer.prepare();
                ringer.start();
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mdm:ring");
                wl.acquire(Math.max(5, Math.min(120, seconds)) * 1000L + 1000);
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    try { if (ringer != null) { ringer.stop(); ringer.release(); ringer = null; } } catch (Exception ignored) {}
                }, Math.max(5, Math.min(120, seconds)) * 1000L);
            } catch (Exception e) { Log.w(TAG, "ring: " + e); }
        });
    }

    private void message(String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel("mdm-msg", "Command Center messages", NotificationManager.IMPORTANCE_HIGH));
        nm.notify((int) (System.currentTimeMillis() % 100000) + 8000, note(text, true));
    }

    @SuppressLint("MissingPermission")
    private void watchLocation() {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
                LocationListener ll = loc -> last = loc;
                for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER })
                    if (lm.isProviderEnabled(p)) lm.requestLocationUpdates(p, 60000, 25, ll);
            } catch (Exception e) { Log.w(TAG, "location: " + e); }
        });
    }

    @SuppressLint("MissingPermission")
    private Location freshest() {
        try {
            LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
            Location best = last;
            for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
            return best;
        } catch (Exception e) { return last; }
    }

    private boolean installed(String pkg) {
        try { getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; }
    }

    private JSONObject info() throws Exception {
        JSONObject b = new JSONObject();
        BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
        b.put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
        if (Build.VERSION.SDK_INT >= 23) b.put("charging", bm.isCharging());
        Location l = freshest();
        if (l != null) b.put("lat", l.getLatitude()).put("lng", l.getLongitude()).put("acc", Math.round(l.getAccuracy())).put("pos_ts", l.getTime());
        b.put("model", Build.MANUFACTURER + " " + Build.MODEL).put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT);
        b.put("owner", Policy.isOwner(this)).put("kiosk", Prefs.kiosk(this)).put("app", Prefs.app(this));
        String pkg = Prefs.pkg(Prefs.app(this));
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(pkg, 0);
            b.put("app_installed", true).put("app_version", pi.versionName);
        } catch (Exception e) { b.put("app_installed", false); }
        b.put("agent_version", "1.0");
        return b;
    }

    // small JSON client: Bearer device token once enrolled
    static JSONObject post(Context c, String path, JSONObject body) throws Exception {
        String base = Prefs.server(c);
        if (base.isEmpty()) return null;
        HttpURLConnection h = (HttpURLConnection) new URL(base + path).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(20000);
        h.setRequestMethod("POST");
        h.setDoOutput(true);
        h.setRequestProperty("Content-Type", "application/json");
        String t = Prefs.deviceToken(c);
        if (!t.isEmpty()) h.setRequestProperty("Authorization", "Bearer " + t);
        try (OutputStream o = h.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = h.getResponseCode();
        InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        if (in != null) { byte[] b = new byte[8192]; int n; while ((n = in.read(b)) > 0) buf.write(b, 0, n); in.close(); }
        h.disconnect();
        if (code == 401 && !t.isEmpty()) {
            // the Command Center removed this device: stop using the old token (the phone stays managed until released)
            Prefs.setDeviceToken(c, "");
            return null;
        }
        if (code >= 400) throw new Exception("HTTP " + code + " " + buf.toString("UTF-8"));
        String s = buf.toString("UTF-8");
        return s.isEmpty() ? new JSONObject() : new JSONObject(s);
    }
}
