package ng.com.mysituationroom.observer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONObject;

// Keeps one connection to the server open while the observer is on duty but has switched to another app or
// locked the screen, so the Situation Room's "go live" request still reaches the phone. It does only one
// thing when that happens: ring like an incoming call so the observer sees it immediately. It never opens
// the camera itself — only the app's own screen does that, the moment the observer looks at it (MainActivity,
// same code path as tapping the live-video request on screen). There is no way to skip that one glance: Android
// does not allow camera or microphone access to start without the app being on screen, for any app, by design.
public class LiveWatchService extends Service {
    private static final String TAG = "LiveWatch", CH_BG = "watch", CH_CALL = "live-call";
    private static final int NOTE_BG = 9801, NOTE_CALL = 9802;
    static volatile boolean foreground = false;     // set by MainActivity's lifecycle callbacks
    private OkHttpClient client;
    private WebSocket sock;
    private String base, token;
    private int backoff = 2;
    private final android.os.Handler h = new android.os.Handler();
    private Runnable reconnect;

    @Override
    public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channels();
        startForeground(NOTE_BG, bgNotice());
        if (intent != null && intent.hasExtra("base")) {
            base = intent.getStringExtra("base");
            token = intent.getStringExtra("token");
            connect();
        }
        return START_STICKY;
    }

    private void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel bg = new NotificationChannel(CH_BG, "Observer app running", NotificationManager.IMPORTANCE_LOW);
        bg.setDescription("Shown the whole time the observer app is on duty, so you always know it is active.");
        nm.createNotificationChannel(bg);
        NotificationChannel call = new NotificationChannel(CH_CALL, "Situation Room needs live video", NotificationManager.IMPORTANCE_HIGH);
        call.setDescription("Rings like a phone call when the Situation Room requests live video and the app is not open.");
        call.setSound(Uri.parse("content://settings/system/ringtone"), new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
        call.enableVibration(true);
        call.setVibrationPattern(new long[] { 0, 600, 300, 600, 300, 600 });
        nm.createNotificationChannel(call);
    }

    private Notification bgNotice() {
        return new NotificationCompat.Builder(this, CH_BG)
            .setContentTitle("My Situation Room")
            .setContentText("Observer app is on duty — ready for a live video request")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .build();
    }

    private void connect() {
        if (base == null || token == null) return;
        if (client == null) client = new OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build();
        String url = base.replaceFirst("^http", "ws") + "/ws?t=" + token;
        try {
            sock = client.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
                @Override public void onOpen(WebSocket s, Response r) { backoff = 2; }
                @Override public void onMessage(WebSocket s, String text) {
                    try {
                        JSONObject m = new JSONObject(text);
                        if ("live".equals(m.optString("type")) && m.optBoolean("on") && !foreground) ring();
                    } catch (Exception e) { Log.w(TAG, "message: " + e.getMessage()); }
                }
                @Override public void onClosed(WebSocket s, int code, String reason) { scheduleReconnect(); }
                @Override public void onFailure(WebSocket s, Throwable t, Response r) { scheduleReconnect(); }
            });
        } catch (Exception e) { scheduleReconnect(); }
    }

    private void scheduleReconnect() {
        if (reconnect != null) h.removeCallbacks(reconnect);
        backoff = Math.min(backoff * 2, 60);
        reconnect = this::connect;
        h.postDelayed(reconnect, backoff * 1000L);
    }

    // rings like an incoming call: full-screen over the lock screen, sound + vibration, opens the app on tap
    private void ring() {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Notification n = new NotificationCompat.Builder(this, CH_CALL)
            .setContentTitle("Situation Room needs live video")
            .setContentText("Tap to open the app — your camera will not start until you do")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setFullScreenIntent(pi, true)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(NOTE_CALL, n);
    }

    static void start(Context ctx, String base, String token) {
        Intent i = new Intent(ctx, LiveWatchService.class).putExtra("base", base).putExtra("token", token);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
    }

    static void stop(Context ctx) { ctx.stopService(new Intent(ctx, LiveWatchService.class)); }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (sock != null) sock.cancel();
        if (reconnect != null) h.removeCallbacks(reconnect);
    }
}
