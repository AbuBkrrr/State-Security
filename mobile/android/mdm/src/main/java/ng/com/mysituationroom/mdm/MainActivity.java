package ng.com.mysituationroom.mdm;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

// Status screen of the device manager, and the kiosk "home" screen: in kiosk mode it pins itself (lock task) and
// opens the assigned State Security app, which then also runs pinned. The holder cannot leave it.
public class MainActivity extends Activity {
    private TextView status;

    @Override
    protected void onCreate(Bundle s) {
        super.onCreate(s);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setPadding(48, 48, 48, 48);
        l.setBackgroundColor(Color.parseColor("#0B2545"));
        TextView t = new TextView(this);
        t.setText("State Security\nDevice Manager");
        t.setTextColor(Color.WHITE);
        t.setTextSize(24);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        status = new TextView(this);
        status.setTextColor(Color.parseColor("#9FC3E6"));
        status.setTextSize(15);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, 32, 0, 32);
        Button open = new Button(this);
        open.setText("Open State Security");
        open.setOnClickListener(v -> openApp());
        l.addView(t);
        l.addView(status);
        l.addView(open);
        setContentView(l);
        if (Policy.isOwner(this)) AgentService.start(this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        boolean owner = Policy.isOwner(this);
        String app = Prefs.app(this);
        status.setText(!owner
            ? "Not enrolled.\nThis app works only on a state-issued phone enrolled from the Command Center (factory-reset the phone, tap the welcome screen 6 times and scan the enrolment QR code)."
            : (Prefs.deviceToken(this).isEmpty() ? "Enrolled · connecting to the Command Center…" : "Managed by the Command Center")
                + "\nAssigned app: " + app + (Prefs.kiosk(this) ? "\nKiosk mode: on" : ""));
        if (owner && Prefs.kiosk(this)) {
            try { startLockTask(); } catch (Exception ignored) {}
            openApp();
        }
    }

    private void openApp() {
        Intent i = getPackageManager().getLaunchIntentForPackage(Prefs.pkg(Prefs.app(this)));
        if (i != null) startActivity(i);
    }
}
