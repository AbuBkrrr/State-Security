package ng.com.mysituationroom.observer;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

// Phone-to-phone relay with no internet: Google Nearby Connections (Bluetooth + Wi-Fi). Observer phones advertise all the time and,
// when they have lost their own connection, look for neighbours. Every connection is accepted: what travels is already sealed by the
// web app (only the server can read it), so a neighbour can carry an update but never read or change it.
@CapacitorPlugin(name = "Mesh")
public class MeshPlugin extends Plugin {
    private static final String SERVICE = "ng.com.mysituationroom.mesh";
    private ConnectionsClient client;
    private String name = "obs";
    private boolean advertising = false, discovering = false;
    private final List<String> peers = new CopyOnWriteArrayList<>();
    private final Set<String> pending = new HashSet<>();

    private final PayloadCallback payloads = new PayloadCallback() {
        @Override
        public void onPayloadReceived(String id, Payload p) {
            if (p.getType() != Payload.Type.BYTES || p.asBytes() == null) return;
            JSObject o = new JSObject();
            o.put("from", id);
            o.put("data", Base64.encodeToString(p.asBytes(), Base64.NO_WRAP));
            notifyListeners("data", o);
        }

        @Override
        public void onPayloadTransferUpdate(String id, PayloadTransferUpdate u) {}
    };

    private final ConnectionLifecycleCallback lifecycle = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(String id, ConnectionInfo info) {
            client.acceptConnection(id, payloads);
        }

        @Override
        public void onConnectionResult(String id, ConnectionResolution r) {
            synchronized (pending) { pending.remove(id); }
            if (r.getStatus().isSuccess()) {
                if (!peers.contains(id)) peers.add(id);
                peerEvent(id);
            }
        }

        @Override
        public void onDisconnected(String id) {
            peers.remove(id);
            peerEvent(null);
        }
    };

    private final EndpointDiscoveryCallback found = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(final String id, DiscoveredEndpointInfo info) {
            if (peers.contains(id)) return;
            synchronized (pending) { if (!pending.add(id)) return; }
            // a short random pause so two phones that see each other at the same moment do not both ask at once
            getBridge().getWebView().postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (client == null || peers.contains(id)) { synchronized (pending) { pending.remove(id); } return; }
                    client.requestConnection(name, id, lifecycle).addOnFailureListener(e -> { synchronized (pending) { pending.remove(id); } });
                }
            }, (long) (Math.random() * 1500));
        }

        @Override
        public void onEndpointLost(String id) {
            synchronized (pending) { pending.remove(id); }
        }
    };

    private void peerEvent(String joined) {
        JSObject o = new JSObject();
        o.put("n", peers.size());
        if (joined != null) o.put("joined", joined);
        notifyListeners("peer", o);
    }

    private void advertise() {
        if (advertising || client == null) return;
        advertising = true;
        client.startAdvertising(name, SERVICE, lifecycle, new AdvertisingOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build())
            .addOnFailureListener(e -> { advertising = false; });
    }

    private void discoverOn(boolean on) {
        if (client == null) return;
        if (on && !discovering) {
            discovering = true;
            client.startDiscovery(SERVICE, found, new DiscoveryOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build())
                .addOnFailureListener(e -> { discovering = false; });
        } else if (!on && discovering) {
            discovering = false;
            client.stopDiscovery();
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        try {
            String n = call.getString("name", "obs");
            name = n.length() > 40 ? n.substring(0, 40) : n;
            if (client == null) client = Nearby.getConnectionsClient(getContext());
            advertise();
            JSObject r = new JSObject();
            r.put("ok", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Nearby is not available on this phone: " + e.getMessage());
        }
    }

    // called every few seconds by the app: look for neighbours only while this phone has no internet (saves battery)
    @PluginMethod
    public void discover(PluginCall call) {
        try {
            advertise();
            discoverOn(Boolean.TRUE.equals(call.getBoolean("on", false)));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        try {
            String data = call.getString("data", ""), to = call.getString("to", "");
            if (client == null || data.isEmpty() || peers.isEmpty()) { call.resolve(); return; }
            Payload p = Payload.fromBytes(Base64.decode(data, Base64.NO_WRAP));
            if (to != null && !to.isEmpty()) {
                if (peers.contains(to)) client.sendPayload(to, p);
            } else {
                client.sendPayload(new ArrayList<>(peers), p);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (client != null) {
            client.stopAllEndpoints();
            client.stopAdvertising();
            client.stopDiscovery();
        }
        advertising = false;
        discovering = false;
        peers.clear();
        call.resolve();
    }
}
