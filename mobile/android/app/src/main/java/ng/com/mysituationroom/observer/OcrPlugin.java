package ng.com.mysituationroom.observer;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

// On-device text recognition (Google ML Kit, Latin-script model bundled in the app): reads plates, ID cards and
// documents from a photo without any network. The web code (shared/ocr.js) sends the upright photo as a data URL.
@CapacitorPlugin(name = "Ocr")
public class OcrPlugin extends Plugin {
    private TextRecognizer rec;

    @PluginMethod
    public void recognize(PluginCall call) {
        String img = call.getString("image");
        if (img == null || img.isEmpty()) { call.reject("No image"); return; }
        int comma = img.indexOf(',');
        if (img.startsWith("data:") && comma > 0) img = img.substring(comma + 1);
        Bitmap bmp;
        try {
            byte[] b = Base64.decode(img, Base64.DEFAULT);
            bmp = BitmapFactory.decodeByteArray(b, 0, b.length);
        } catch (Exception e) { call.reject("Unreadable image"); return; }
        if (bmp == null) { call.reject("Unreadable image"); return; }
        if (rec == null) rec = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        rec.process(InputImage.fromBitmap(bmp, 0))
            .addOnSuccessListener(t -> {
                JSObject o = new JSObject();
                o.put("text", t.getText());
                call.resolve(o);
            })
            .addOnFailureListener(e -> call.reject("Text recognition is not ready on this phone yet (it downloads once over the internet with Google Play services). Connect to the internet for a minute and try again. " + e.getMessage()));
    }

    @Override
    protected void handleOnDestroy() {
        if (rec != null) rec.close();
    }
}
