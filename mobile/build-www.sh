#!/bin/sh
# Assembles mobile/www from one of the web apps so Capacitor can bundle it. The Android app ships the
# UI and talks to the Command Center server (chosen on first launch) for API, WebSocket, LiveKit video,
# and maps.
#
# Usage:  sh build-www.sh [observer|room|officer]      (default: observer)
set -e
cd "$(dirname "$0")"
APP="${1:-observer}"
case "$APP" in
  observer) LABEL="Informant" ;;
  room)     LABEL="Situation Room" ;;
  officer)  LABEL="Officer" ;;
  *) echo "unknown app '$APP' (use observer, room or officer)"; exit 1 ;;
esac
ROOT=..
rm -rf www && mkdir -p www/shared www/vendor www/vendor/fa/css www/vendor/fa/webfonts www/vendor/leaflet www/vendor/fonts/inter/files www/vendor/fonts/jetbrains-mono/files
cp "$ROOT/public/$APP/index.html" www/app.html
python3 inject.py www/app.html                          # set MCC_BASE early + add change-server gear
cp www-src-index.html www/index.html                    # first-run launcher
python3 - "$LABEL" "$APP" <<'PY'                                # brand the launcher for this app
import sys
lbl = sys.argv[1]; p = "www/index.html"
s = open(p).read().replace("__LABEL__", lbl).replace("__APP__", sys.argv[2])   # read first, then truncate+write
open(p, "w").write(s)
PY
cp "$ROOT/public/shared/ui.js" "$ROOT/public/shared/wall.js" "$ROOT/public/shared/a11y.js" "$ROOT/public/shared/dictate.js" "$ROOT/public/shared/cam.js" "$ROOT/public/shared/face.js" "$ROOT/public/shared/mdm-ui.js" "$ROOT/public/shared/ocr.js" "$ROOT/public/shared/cmd-extra.js" "$ROOT/public/shared/style.css" "$ROOT/public/shared/fonts.css" "$ROOT/public/shared/fa-lite.css" "$ROOT/public/shared/fa-lite.woff2" "$ROOT/public/shared/fa-brands-lite.woff2" www/shared/
cp "$ROOT/node_modules/livekit-client/dist/livekit-client.umd.js" www/vendor/livekit-client.umd.js
cp "$ROOT/node_modules/read-excel-file/bundle/read-excel-file.min.js" www/vendor/read-excel-file.min.js
cp "$ROOT/node_modules/qrcode-generator/qrcode.js" www/vendor/qrcode.js
cp "$ROOT/node_modules/jsqr/dist/jsQR.js" www/vendor/jsqr.js
cp -r "$ROOT/node_modules/leaflet/dist/." www/vendor/leaflet/     # leaflet.js + leaflet.css + marker images
cp "$ROOT/node_modules/@fortawesome/fontawesome-free/css/all.min.css" www/vendor/fa/css/
cp "$ROOT/node_modules/@fortawesome/fontawesome-free/webfonts/fa-solid-900."* www/vendor/fa/webfonts/
cp "$ROOT/node_modules/@fortawesome/fontawesome-free/webfonts/fa-brands-400."* www/vendor/fa/webfonts/ 2>/dev/null || true
cp "$ROOT/node_modules/@fontsource/inter/files/"inter-latin-*-normal.woff2 www/vendor/fonts/inter/files/
cp "$ROOT/node_modules/@fontsource/jetbrains-mono/files/"jetbrains-mono-latin-*-normal.woff2 www/vendor/fonts/jetbrains-mono/files/
for w in 300 400 500 600 700; do cp "$ROOT/node_modules/@fontsource/inter/$w.css" "www/vendor/fonts/inter/$w.css"; done
for w in 400 500; do cp "$ROOT/node_modules/@fontsource/jetbrains-mono/$w.css" "www/vendor/fonts/jetbrains-mono/$w.css"; done
echo "www assembled for $APP ($LABEL)"
