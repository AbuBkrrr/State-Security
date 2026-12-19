package ng.com.mysituationroom.mdm;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.os.Bundle;
import android.os.PersistableBundle;

// Android 12+: the last enrolment step. Apply the baseline policy and start the agent before the phone is handed over.
public class PolicyComplianceActivity extends Activity {
    @Override
    protected void onCreate(Bundle s) {
        super.onCreate(s);
        PersistableBundle b = getIntent().getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        Prefs.save(this, b);
        Policy.baseline(this);
        AgentService.start(this);
        setResult(RESULT_OK);
        finish();
    }
}
