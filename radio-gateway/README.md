# Radio gateway (SDR → Situation Room)

A phone cannot receive VHF/UHF radio. A small **listening post** near the area does: an RTL-SDR dongle, an antenna for the band, and a mini PC or Raspberry Pi. It records each transmission and sends it to the Situation Room, where it appears in the Radio panel with a play button.

Nigerian bands this covers:
- **VHF** 138–174 MHz (police, civil defence)
- **UHF** 403–470 MHz (NEMA, inter-agency)

Encrypted channels (TETRA and others) can be detected but **not** decoded. Check that monitoring your target channels is authorised.

## Get the gateway key

In the Situation Room app: **Radio → Gateway key**. It is shown once; copy it to the listening-post PC. Each room has its own key.

## Option 0 — one program with on/off and tuning from the dashboard (simplest, one RTL-SDR)

Run `tuner.js` on the listening-post PC. The **Radio receiver** panel in the Situation Room (and the Command Center's Radio tab) then switches the radio **on or off** and **tunes** it — frequency, mode (narrow FM / AM / wide FM) and squelch — by remote control. The post asks the server every few seconds what it should do, runs `rtl_fm` + `sox` on that channel, saves each transmission and uploads it (it starts `forward.js` for you).

```bash
SERVER=https://YOUR-DOMAIN \
GATEWAY_KEY=GW.SR-KN-XXX.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx \
DIR=./recordings DEV=0 \
node tuner.js
```

Needs Node 18+, `rtl-sdr` (`rtl_fm`) and `sox`. One dongle listens to one channel at a time; changing the frequency in the dashboard retunes it within about 5 seconds. Leave it running; with the radio switched off in the dashboard it simply waits. For many channels at once use Option A.

## Option A — trunk-recorder posting straight to the server (recommended for many channels)

[trunk-recorder](https://github.com/robotastic/trunk-recorder) is the open-source recorder behind OpenMHz and Broadcastify Calls — a proven, widely used setup. It records conventional (analog) channels and digital trunked systems (P25, DMR) and has a built-in uploader that this server accepts directly, with no extra script.

In `config.json`, add the Rdio Scanner uploader to each system and point it at your server:

```json
{
  "shortName": "kano-vhf",
  "control_channels": [],
  "channels": [154350000, 154400000],
  "type": "conventional",
  "modulation": "fm",
  "squelch": -50,
  "uploadScript": "",
  "plugins": [
    {
      "name": "rdioscanner_uploader",
      "library": "librdioscanner_uploader.so",
      "systems": [
        {
          "shortName": "kano-vhf",
          "server": "https://YOUR-DOMAIN/api/call-upload",
          "apiKey": "GW.SR-KN-XXX.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
        }
      ]
    }
  ]
}
```

Use your Command Center address for `server` (keep the `/api/call-upload` path) and the room's gateway key for `apiKey`. SDRTrunk's "Rdio Scanner" streaming uses the same fields and endpoint.

## Option B — watch a folder of recordings

For any decoder that writes call files to a folder (trunk-recorder, SDRTrunk, GopherTrunk), run the included watcher next to it:

```bash
SERVER=https://YOUR-DOMAIN \
GATEWAY_KEY=GW.SR-KN-XXX.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx \
WATCH_DIR=/path/to/recordings \
node forward.js
```

It uploads each finished `.wav/.mp3/.ogg` (with its sidecar `.json` metadata when present) and remembers what it has sent.

## Option C — plain analog voice, one dongle per channel

No digital decoder needed. `analog-record.sh` records one squelched FM channel to a folder, which Option B then uploads:

```bash
./analog-record.sh 154.3500 ./recordings 40 0    # freq MHz, out dir, squelch, dongle index
```

For many analog channels on one dongle, use trunk-recorder's conventional mode (Option A) with several `channels` within about 2 MHz.

## Hardware for one listening post

| Item | Notes |
|---|---|
| RTL-SDR Blog v3 dongle | one per channel with `analog-record.sh`; one covers ~2 MHz of channels with trunk-recorder |
| Antenna for the band | VHF 136–174 MHz or UHF 400–470 MHz; a wideband discone works until the exact band is known |
| Low-loss coax (LMR-400) + SMA adapters | keep the run short |
| Mini PC (Intel N100) or Raspberry Pi 4/5 | runs the recorder and uploader |
| Powered USB hub + UPS | survives power cuts |
| Wired network | to reach the server |

---

## P25 / TETRA / DMR / analog radio gateway (two-way): `ptt-bridge.js`

Connects your existing radio network to the State Security push-to-talk channel, **both ways**:

- **Radio → system:** a call heard on the radio is recorded and posted to the Situation Room's channel. The Command Center, the room and the officer apps hear it, and it is kept in the radio log.
- **System → radio:** when anyone talks on the channel (dashboard, officer app, informant app), the gateway keys the radio and plays it on air, so every handset on the talkgroup hears it.

It works with any radio system because it uses a **donor radio**: an ordinary P25, TETRA, DMR or analog radio (handset or mobile) that is registered on your network and set to the talkgroup you want to bridge. Encryption, trunking and registration stay inside the radio, exactly as for any user. (For a console-level link without a donor radio, P25 ISSI / DFSI or a TETRA ISI / PEI gateway from your radio vendor can post calls to the same channel through the same interface this program uses: `POST /api/ptt/clip` with the `X-Gateway-Key` header, and the `/ws?gk=` socket for outgoing calls. Ask the vendor for that interface.)

### What you need

| Part | Example | Approx. |
|---|---|---|
| Donor radio on the talkgroup | Motorola APX / XTS (P25), Sepura / Hytera / Motorola MTP (TETRA), any DMR or analog radio | you have it |
| Radio interface with a USB sound card and PTT | CM108/CM119 board ("AllStar / RIM-Lite" type), or a USB sound card + PTT cable | ₦25,000–₦90,000 |
| Accessory cable for that radio model | speaker out, mic in, PTT, ground (and COS if the radio has it) | ₦10,000–₦30,000 |
| Small Linux PC | Raspberry Pi 4/5 or any mini PC, with internet | ₦60,000–₦150,000 |
| Power | radio charger / 12 V supply and UPS | |

### Install (on the gateway PC)

```bash
sudo apt install -y nodejs alsa-utils ffmpeg python3-serial
```

Copy the `radio-gateway` folder to the PC. In the Situation Room dashboard open **Radio → Gateway key** and copy the key (`GW.SR-…`).

### Set up

1. Plug in the interface and find the sound card: `arecord -l` (e.g. card 1 → `plughw:1,0`).
2. Set the receive level: `AUDIO_IN=plughw:1,0 node ptt-bridge.js --levels`, talk on another radio, and note the level shown during speech. Use a value a little below it as `VOX_LEVEL`. If the radio has a squelch/COS output wired to a GPIO, use `COS=gpio COS_GPIO=<n>` instead.
3. Check transmit: `AUDIO_OUT=plughw:1,0 KEYING=cm108 node ptt-bridge.js --test` — the radio must key up and another radio must hear a tone. Adjust the interface's output level so the tone is clear but not distorted.
4. Run it:

```bash
SERVER=https://command.statesecurity.com.ng \
GATEWAY_KEY=GW.SR-KN-ABC.xxxxxxxx \
AUDIO_IN=plughw:1,0 AUDIO_OUT=plughw:1,0 \
KEYING=cm108 VOX_LEVEL=900 \
SYSTEM=TETRA NAME="Kano TETRA" TALKGROUP=101 FREQ="380.1125 MHz" \
node ptt-bridge.js
```

Keying options: `cm108` (most interface boards), `gpio` (`PTT_GPIO=17` on a Raspberry Pi through a transistor/relay), `serial` (`SERIAL=/dev/ttyUSB0`, RTS/DTR cables), `vox` (the radio keys itself on audio), `cmd` (`KEY_ON` / `KEY_OFF` shell commands for anything else).

5. Keep it running after a reboot (systemd):

```ini
# /etc/systemd/system/ss-radio.service
[Unit]
Description=State Security radio gateway
After=network-online.target
[Service]
WorkingDirectory=/opt/radio-gateway
EnvironmentFile=/opt/radio-gateway/gateway.env
ExecStart=/usr/bin/node ptt-bridge.js
Restart=always
[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now ss-radio
```

The gateway reports every 20 seconds; the Command Center's **Overview → Radio** panel and **Platform → System health** show it as online with its system, talkgroup and keying. It is half duplex like a radio (it never transmits while receiving), it never sends a call back to where it came from, and calls recorded while the internet is down are kept in `pending/` and sent when it returns.

**Legal:** transmit only on networks and talkgroups your organization is licensed to use, with the network operator's approval for the donor radio.
