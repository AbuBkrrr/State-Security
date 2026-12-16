# State Security — Kano appliance (air-gapped install)

A single, self-contained image bundle of the **entire** State Security stack, built to run on a
server with **no internet access**. It is deliberately constrained:

- **No platform superadmin.** The hosted product has a platform administrator with control of *all*
  states. This image has none at all — the superadmin surface (tenant management, cross-tenant
  archive/delete/vault, platform analytics) is disabled in code (`APPLIANCE=1`).
- **Kano State only.** Every state dropdown, every validation, and the bundled locations dataset are
  limited to Kano (`LOCK_STATE=Kano`). One state-scoped Command Center, nothing else.
- **Offline TLS.** Caddy serves HTTPS with a self-signed internal certificate (no Let's Encrypt).

## What's in the bundle

| File | Purpose |
|---|---|
| `images.tar` | All Docker images (app + Postgres 16 + Redis + LiveKit + Caddy) |
| `images.tar.sha256` | Checksum to verify the transfer |
| `docker-compose.airgap.yml` | Runtime stack (load-only, no build, no pull) |
| `Caddyfile` | Reverse proxy, internal TLS |
| `.env.airgap.example` | Settings template |
| `load-and-run.sh` | Loads images, writes `.env`, starts everything |
| `MANIFEST.txt` | Build metadata + exact image tags |

## Build it (on a machine WITH Docker + internet)

```bash
cd <repo root>            # folder containing Dockerfile and offline/
./offline/build-bundle.sh
```

Produces `statesecurity-kano-airgap-<date>.tar.gz`. Copy that one file to the offline server.

## Install it (on the AIR-GAPPED server, Docker + Compose v2 installed)

```bash
tar xzf statesecurity-kano-airgap-<date>.tar.gz
cd statesecurity-kano-airgap-<date>
./load-and-run.sh
```

It prints the Command Center URL (`https://<ip>/command/`) and the one-time passcode.

## Requirements on the offline server

- Linux with Docker Engine + Docker Compose v2 (install these from your own offline Docker packages).
- 8 vCPU / 16 GB RAM / 160 GB SSD recommended (4/8 for a small pilot).
- Open LAN ports: 80, 443 (web), 7881/tcp + 7882/udp (intra-site video).

## Offline notes

- **Maps** need map tiles, which normally come from the internet. On a pure air-gap the map panels
  stay blank unless you run a LAN tile server and set its URL. Everything else (incidents, radio,
  reports, broadcast, watchlist, multi-screen, audit) works fully offline.
- **Cloud backup** (Google Drive / OneDrive / Dropbox) is off — backups are written to
  `./data/app/backups` on the server. Copy that folder out on your own schedule.
- **Updates**: rebuild the bundle on your online machine and re-run `load-and-run.sh` on the server;
  the Postgres data volume (`pgdata`) and `./data` persist across updates.
