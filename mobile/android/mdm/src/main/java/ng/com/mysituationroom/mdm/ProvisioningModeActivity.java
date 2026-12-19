package ng.com.mysituationroom.mdm;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.PersistableBundle;

// Android 12+: during QR enrolment the setup wizard asks which mode the admin app wants. Always fully managed.
public class ProvisioningModeActivity extends Activity {
    @Override
    protected void onCreate(Bundle s) {
        super.onCreate(s);
        PersistableBundle b = getIntent().getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        Prefs.save(this, b);
        Intent r = new Intent();
        r.putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE);
        setResult(RESULT_OK, r);
        finish();
    }
}
