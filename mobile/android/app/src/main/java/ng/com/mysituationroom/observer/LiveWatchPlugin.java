package ng.com.mysituationroom.observer;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Lets the web app start/stop the background "ring like a call when live video is requested" watcher. See
// LiveWatchService for exactly what it does (and does not do) while the app is not on screen.
@CapacitorPlugin(name = "LiveWatch")
public class LiveWatchPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String base = call.getString("base", ""), token = call.getString("token", "");
        if (base.isEmpty() || token.isEmpty()) { call.reject("base and token are required"); return; }
        LiveWatchService.start(getContext(), base, token);
        JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        LiveWatchService.stop(getContext());
        call.resolve();
    }
}
