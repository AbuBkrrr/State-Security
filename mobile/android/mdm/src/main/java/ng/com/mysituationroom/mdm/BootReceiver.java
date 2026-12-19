package ng.com.mysituationroom.mdm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Restart the agent after a reboot or an update of this app.
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Policy.isOwner(c)) AgentService.start(c);
    }
}
