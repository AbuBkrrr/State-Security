package ng.com.mysituationroom.observer;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;

// Dictation for the web app's text boxes. Android's WebView has no Web Speech API, so the app uses the phone's
// own speech recogniser: words come back as "partial" events while the person speaks and a "final" event per
// phrase, which shared/dictate.js types into the focused box. It keeps listening across pauses until stop().
@CapacitorPlugin(name = "Dictation")
public class DictationPlugin extends Plugin {
    private SpeechRecognizer sr;
    private boolean on = false;
    private String lang = "en-NG";
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void start(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            call.reject("microphone permission not granted");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("no speech recogniser on this phone (install or enable Google speech services)");
            return;
        }
        lang = call.getString("lang", "en-NG");
        on = true;
        main.post(this::listen);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        on = false;
        main.post(() -> {
            if (sr != null) {
                try { sr.stopListening(); sr.destroy(); } catch (Exception ignored) {}
                sr = null;
            }
        });
        call.resolve();
    }

    private void listen() {
        if (!on) return;
        if (sr == null) {
            sr = SpeechRecognizer.createSpeechRecognizer(getContext());
            sr.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onEvent(int t, Bundle b) {}

                @Override public void onPartialResults(Bundle b) {
                    String t = first(b);
                    if (t != null) { JSObject o = new JSObject(); o.put("text", t); notifyListeners("partial", o); }
                }

                @Override public void onResults(Bundle b) {
                    String t = first(b);
                    if (t != null && !t.isEmpty()) { JSObject o = new JSObject(); o.put("text", t); notifyListeners("final", o); }
                    again();
                }

                @Override public void onError(int err) {
                    if (err == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        on = false;
                        JSObject o = new JSObject(); o.put("error", "permission"); notifyListeners("error", o);
                        return;
                    }
                    // silence / no match / busy: just listen again while dictation is on
                    again();
                }
            });
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
        try { sr.startListening(i); } catch (Exception e) { again(); }
    }

    private void again() {
        if (on) main.postDelayed(this::listen, 250);
    }

    private static String first(Bundle b) {
        ArrayList<String> r = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return r == null || r.isEmpty() ? null : r.get(0);
    }
}
