#!/usr/bin/env bash
# Load and start the Kano appliance on the AIR-GAPPED server. Run inside the unpacked bundle folder.
#   ./load-and-run.sh
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "ERROR: Docker is not installed on this server."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "ERROR: Docker Compose v2 is required."; exit 1; }

if [ -f images.tar.sha256 ]; then
  echo "==> Verifying images.tar ..."; sha256sum -c images.tar.sha256
fi
echo "==> Loading images (docker load) ..."
docker load -i images.tar

if [ ! -f .env ]; then
  echo "==> First run: generating .env with random secrets."
  r(){ head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
  printf 'Hostname or LAN IP room PCs/phones will use (e.g. 10.0.0.10): '; read -r D
  printf 'Server LAN IP (LiveKit advertises it; usually same as above): '; read -r P
  cat > .env <<EOF
DOMAIN=$D
PUBLIC_IP=$P
LOCK_STATE=Kano
APP_NAME=State Security — Kano
DB_PASSWORD=$(r 24)
JWT_SECRET=$(r 48)
TURN_SECRET=$(r 32)
LK_KEY=API$(r 10)
LK_SECRET=$(r 40)
COMMAND_PASSCODE=$(r 12)
BACKUP_MINS=30
BACKUP_KEEP=96
EOF
fi
mkdir -p data/app data/recordings

echo "==> Starting the stack ..."
docker compose -f docker-compose.airgap.yml up -d

D="$(grep ^DOMAIN= .env | cut -d= -f2)"
echo
echo "==> Up. Command Center:  https://$D/command/"
echo "    Command passcode:    $(grep ^COMMAND_PASSCODE= .env | cut -d= -f2)"
echo "    (First browser visit will warn about the self-signed certificate — accept it or install Caddy's local CA root.)"
echo "    This appliance is Kano-only and has NO platform superadmin."
