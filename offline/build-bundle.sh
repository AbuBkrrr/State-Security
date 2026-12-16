#!/usr/bin/env bash
# Build the AIR-GAPPED Kano appliance bundle.
#
# RUN THIS ON A MACHINE WITH DOCKER *AND* INTERNET (your laptop / a build box) — not on the
# offline server. It produces one file, statesecurity-kano-airgap-<date>.tar.gz, that you copy
# to the offline server (USB stick, one-way transfer, etc.) and unpack there.
#
#   cd <repo root>              # the folder that contains Dockerfile and offline/
#   ./offline/build-bundle.sh
#
set -euo pipefail

APP_TAG="statesecurity-app:kano-airgap"
# Third-party images — keep these pinned to the exact tags docker-compose.airgap.yml references.
THIRD_PARTY=(
  "postgres:16.15-alpine"
  "redis:7.4-alpine"
  "livekit/livekit-server:v1.13.9"
  "caddy:2.11.9"
)

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
cd "$root"
[ -f Dockerfile ] || { echo "ERROR: run from the repo root (no Dockerfile here)"; exit 1; }
command -v docker >/dev/null || { echo "ERROR: docker is required on this build machine"; exit 1; }

stamp="$(date +%Y%m%d)"
work="$(mktemp -d)"
bundle="$work/statesecurity-kano-airgap-$stamp"
mkdir -p "$bundle"

echo "==> [1/4] Building the app image ($APP_TAG) ..."
docker build -t "$APP_TAG" .

echo "==> [2/4] Pulling pinned third-party images ..."
for img in "${THIRD_PARTY[@]}"; do
  echo "    - $img"
  docker pull "$img"
done

echo "==> [3/4] Saving all images into images.tar (this is the big step) ..."
docker save -o "$bundle/images.tar" "$APP_TAG" "${THIRD_PARTY[@]}"

echo "==> [4/4] Assembling the bundle ..."
cp "$here/docker-compose.airgap.yml" "$bundle/docker-compose.airgap.yml"
cp "$here/Caddyfile"                 "$bundle/Caddyfile"
cp "$here/.env.airgap.example"       "$bundle/.env.airgap.example"
cp "$here/load-and-run.sh"           "$bundle/load-and-run.sh"
cp "$here/README.md"                 "$bundle/README.md"
chmod +x "$bundle/load-and-run.sh"

# Manifest: exact image list + checksums, so the offline operator can verify the transfer.
{
  echo "State Security — Kano appliance (air-gapped)"
  echo "built: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "app image: $APP_TAG"
  printf 'third-party: %s\n' "${THIRD_PARTY[@]}"
} > "$bundle/MANIFEST.txt"
( cd "$bundle" && sha256sum images.tar > images.tar.sha256 )

out="$root/statesecurity-kano-airgap-$stamp.tar.gz"
tar -C "$work" -czf "$out" "statesecurity-kano-airgap-$stamp"
rm -rf "$work"

size="$(du -h "$out" | cut -f1)"
echo
echo "==> DONE. Bundle: $out ($size)"
echo "    Copy it to the OFFLINE server, then:"
echo "      tar xzf $(basename "$out")"
echo "      cd statesecurity-kano-airgap-$stamp"
echo "      ./load-and-run.sh"
