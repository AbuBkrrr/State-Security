# Command Center Manual — State Security

This guide is for **you, the Command Center administrator**: the person who runs the Command Center for
your organisation during an election. It walks you through the whole job, step by step — signing in,
setting up your Situation Rooms, your collation officers and your observers, watching the field live,
collating and defending results, and exporting your evidence.

> **Your operation is private.** No other Command Center can see your rooms, observers, map, video,
> audio, photos, messages or audit trail. The one thing that may be combined is **vote counts**, on the
> Global Collation screen (section 8).

---

## The structure you will build

```
Your Command Center  (you)
   └── Situation Rooms   (one per LGA or area — each run by a supervisor)
          ├── Officers   (ward, LGA and state level)
          └── Observers            (field agents, two per post)
```

| You do | Others do |
|---|---|
| Create Situation Rooms and name their LGA officers | Supervisors create observer codes in their room |
| Watch the whole operation live | Observers report from the post |
| Review results and settle disputes | Collation officers confirm figures up the chain |
| Broadcast, export and audit | |

---

## 1. Signing in

![Command Center sign-in](img/01-signin.png)

1. Open the link on your invite — `https://statesecurity.ng/command/`.
2. Enter your **operator name** and **passcode**, or scan the **QR code** on your invite (with the phone
   camera or the **Scan QR code instead** button) to sign in at once.
3. First thing: open **App Settings** and change your passcode to one only you know.

### Turn on two-step login (do this)
In **App Settings**, enable **two-step login** and scan the QR code with Google Authenticator or Authy.
From then on each sign-in also needs the 6-digit code, which protects your command even if the passcode leaks.

### Add more operators
In **App Settings** you can add colleagues as operators of *your* Command Center. Each gets their own name
and passcode and can switch on their own two-step login. You can disable or reset any of them; if someone
loses their authenticator phone, clear their two-step login so they can enrol again.

### Dark / light mode
The round button at the bottom-right switches mode. It is remembered on that device.

---

## 2. The screen at a glance

The tabs along the top are your whole toolkit:

| Tab | What it is for |
|---|---|
| **Situation Rooms** | Create and manage your rooms, officers and passcodes (section 3–4) |
| **Observers & Map** | See every observer on the map, request live video, talk back (section 6) |
| **Multi-screen** | A wall of live tiles for every post (section 7) |
| **Global Collation** | The running tally, by LGA, ward and post (section 8) |
| **Results Review** | Check figures, resolve disputes, see EC8A photos (section 9) |
| **Broadcast** | Message rooms or observers, send alerts (section 11) |
| **Export & Archive** | Download your data (section 13) |
| **Contacts** | Your directory of people (section 12) |
| **Radio** | Monitor radio from listening posts (section 10) |
| **Share Live View** | Give outsiders a read-only live view (section 6a) |
| **Audit Log** | Your accountability trail (section 14) |
| **App Settings** | Passcode, two-step login, operators |
| **Help** | This manual, with a **Download PDF** button |

---

## 3. Create your Situation Rooms

A Situation Room is one area of responsibility — usually one LGA — run by a supervisor.

![Create Situation Room form](img/02-rooms.png)

### One room at a time — choose the election

**Situation Rooms** tab → **Create Situation Room**. The first drop-down is the election the room is for:

| Type of election | Choose | Covers | You pick |
|---|---|---|---|
| LGA | **LGA Chairman** | exactly one LGA | the LGA |
| State | **Governor** | the whole state | nothing |
| Federal | **Presidential** | the whole state | nothing |
| Federal | **Senator** (senatorial district) | several LGAs | tick each LGA in the district |
| Federal | **House of Reps** (federal constituency) | several LGAs | tick each LGA in the constituency |
| Other | **Custom zone** | any LGAs | tick the ones you want |

The state is fixed if your Command Center belongs to one state. If the LGA list is not loaded, type the LGA
names separated by commas. Name the room (or leave it blank for an automatic name such as "Governorship — Kano"),
type the operator, and press **Create Room**.

**Every LGA room needs its LGA Officer.** Type the officer's name (and phone) in the same form; the
room cannot be created without one (section 4).

New rooms start **inactive**: press **Activate** on the room's row before the supervisor can sign in.

**Elections are kept apart.** The same post votes in several elections, so each room's observers report
*that election only*. On **Global Collation** and **Results Review** pick the **CONTEST** to see one election at a
time; if you leave it on *All* and more than one election exists, the screen warns you that the totals mix elections.

### All LGAs at once (fast setup)

Under **One room per LGA**, press **Create a room for every LGA** to stand up a whole state in one click. The
button asks for each LGA's officer (LGA, name, phone — one per line). You then download a CSV of room IDs and
passcodes and a **QR sheet** with one sign-in card per room, ready to print.

### The room list

![Situation Room list](img/02b-room-list.png)

Every row has buttons:

- **Sign-in** — shows the room's sign-in card and QR again, to print or copy.
- **Officer** — the room's LGA Officer (section 4).
- **Rename**, **New passcode** (the old one stops working; the new one shows once).
- **Suspend / Activate** — pause a room, or bring it online.
- **Deactivate** — take the room offline at the end of the day.
- **Drill** — a read-only view *inside* that room (its map, observers, collation, radio) without leaving your Command Center.
- **Delete** — remove a room created by mistake or twice (see "Fixing mistakes", section 5).

**Reset & download all passcodes** (top of the list) issues a fresh passcode for every room and downloads the CSV
and the QR sheet. It resets everything, so use it once, when you are ready to distribute.

### What your supervisors do (share this with them)

Supervisors sign in at `https://statesecurity.ng/room/` (or the Situation Room Android app) with the
**Room ID and passcode**, or by scanning their QR card. In their room they:

1. **Generate observer codes** for their LGAs — in **Observer Manager**, tick the LGAs, wards and posts,
   choose observers per post (2 recommended) and press **Generate**. Each ward in the batch needs a named
   **Ward Officer**, typed in the same step.
2. Print the observer **QR cards** (or download the list) and hand them out.
3. Watch their observers on the map, request live video, and see their own collation, results and radio.

A supervisor only ever sees their own room.

---

## 4. Officers — the reporting chain

Information flows up a clear chain:

| Level | Who | What they do |
|---|---|---|
| 1 | **Command Center** (you) | Overall monitoring, supervision and coordination |
| 2 | **LGA** — Situation Room + **LGA Officer** | Supervises all the wards of the LGA |
| 3 | **Ward** — **Ward Officer** | Coordinates the posts of the ward |
| 4 | **Observers** | Gather and submit verified tallies, EC8A, video, GPS |

A **State Officer** (STATE tag) oversees all LGAs. A Command Center with no state chosen — for example
a presidential contest — also has a **Federal Officer** (FEDERAL tag). Every officer carries a coloured
tag — **WARD, LGA, STATE or FEDERAL** — on lists, sign-in cards and in the officer app.

**Nothing is created without its supervisor:** an LGA room needs its LGA officer, and a ward cannot have observer
codes until it has its Ward Officer.

### Finding and managing officers

- **Officer sign-ins** (top of the Situation Rooms list) lists every officer with their code and passcode, and prints
  or copies every QR card at once.
- The **Officer** button on a room or observer row opens that officer's page: name, phone, area, status, how many
  figures they have confirmed, and their sign-in card with QR.
- From there you can **Reset passcode**, **Archive** (they can no longer sign in; nothing is deleted, and they can
  be restored) or **Delete** (permanent; you type DELETE to confirm).

Officers sign in at `/officer/` or in the **Officer** Android app, with the code and passcode (or QR).

### What an officer does

Each officer sees only their own ward, LGA or state:

- **Report A — Reported tallies.** The figures coming up from below. For each unit the officer presses
  **Confirm as reported**, or **Correct once** and types the right figures. Either can be done only once per unit.
- **Report B — Physical results.** When the result sheets physically arrive at the collation centre, the officer
  enters the figures and number of boxes. The app shows at once whether Report B **matches** Report A or which
  parties **differ**.

---

## 5. Observers — what you manage

Observer codes are created by the room's supervisor (section 3). You can manage any of them from the room list or
the Observers screen:

- **Reset device** — unlocks the code so it can be enrolled on a new phone (lost or replaced phone).
- **Revoke / disable** — instantly ends that observer's access.
- **Request live** — asks the phone to start streaming (section 6).
- **Sign-in / QR** — shows the observer's card again.

The observer's app: they install it, **scan the QR card** (or type the code and the site address once), choose a
**PIN**, and the code locks to that phone. On election day they type or speak party figures (each figure is added
to that party's running total; they can fix a mistake by setting the right total), upload the **EC8A photo**,
stream when asked, and can send an incident or a silent SOS.

**EC8A scanner.** After the photo is taken the app finds the sheet, straightens it, removes shadows and sharpens
the figures before sending. The observer can adjust the corners, switch between **Clear / Black & white / Original
colour**, or use the original. Tell them: lay the sheet flat on a darker surface, whole page in view, good light.

### Fixing mistakes and doubles

Anything created by mistake, or twice, can be deleted as long as it holds no results yet:

- **Situation Room** — **Delete** on its row. A room that already holds results, sheets or media cannot be deleted
  by you; contact your platform provider.
- **Observer codes** — **Delete** on an observer row, or **Remove unused codes** in a room (removes every code no
  phone has signed in with). A code that has already sent figures is kept — **Revoke** it instead.
- **Collation officers** — **Delete** on the officer's page (or **Archive** if they already confirmed figures).

---

## 6. Watch the field live (video, GPS, talk-back)

![Observers and map](img/03-observers-map.png)

**Observers & Map** tab:

- Every observer is a dot at their **GPS** position, with a **live / streaming** tag.
- Click an observer → **Request live** to have their phone start the camera.
- **Several people can watch the same feed at once** — you, the supervisor and your other operators; the phone
  uploads only once.
- **Hold to talk** — push-to-talk audio to the observer while watching. Only one dashboard can talk at a time; if
  another is speaking you are told to wait. Use **Sound on / off** (or headphones) when testing in the same room as
  another device, to avoid echo.
- **Restream** — paste an `rtmp://` or `rtmps://` address and stream key to push the observer's feed to an
  external screen or public stream. **Stop restream** ends it.

> Observers only stream **when asked**, to save their data and battery. GPS keeps updating in the background.

### 6b. Everything that is streamed is recorded

Nothing is lost when a stream ends. While an observer streams, the phone records **without a gap**, in 30-second
pieces that go up as they are cut (and wait on the phone if there is no signal). Their **tally entries** and
**location trail** are saved too, as CSV files you can open in Excel.

Each **Situation Room chooses where its recordings are kept**, in its own **Recording & Storage** tab:

- **Server / local drive** — a folder on the server, or an external drive that your platform provider has mounted.
- **S3-compatible cloud** — Amazon S3, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces or MinIO. The secret
  key is stored encrypted and never shown again.
- **Google Cloud Storage** — enter the bucket name and paste the JSON key of a service account that has the role
  *Storage Object Admin* on it.
- **Google Drive, OneDrive, Dropbox** — press **Sign in**, allow access on the provider's own page, and recordings go
  into a folder called *State Security* in that account. Your password is never seen; only a long-lasting
  permission is kept (encrypted) and you can **Disconnect** at any time. These three work only after your platform
  provider has switched them on for the server (see the deployment guide); otherwise the button says so.
- **What to keep** (video, tallies, locations) and **video quality** (Low / Standard / High). Plan your space: 100
  observers streaming 8 hours at Standard is about 180 GB.
- **Save & test connection** proves it works before election day. If the cloud is unreachable, nothing is lost:
  recordings wait on the server and are sent again by themselves.

Tell each supervisor to set this up and run the test during your pre-election checks (section 17). Recordings
appear in **Export & Archive** and in the room's data download, and can be downloaded from there, whether they are
on the server or in the cloud.

### 6c. When an observer loses internet

Observers do not disappear when the network drops.

- **The phone keeps working.** It keeps recording the GPS trail, tallies, corrections and incident reports, each with the
  **real time it happened**. The moment signal returns, everything is sent and the route is filled in. Nothing counts twice.
- **You see it.** The observer's marker turns grey and reads *"Offline since 14:02 · last position 14:02"*. When the
  trail arrives it appears on the map as if it had been live.
- **Phone-to-phone relay (Android app).** If the observer has no signal but another observer's phone is within Bluetooth /
  Wi-Fi range (roughly 20–100 m, less through walls), the phones **pass each other's updates along**, like a mesh. Whichever phone has
  signal first sends the bundle in. The observer's position, tallies and SOS then appear on your dashboard marked
  *"📡 position relayed by neighbouring phones"*. Updates are sealed: the phones that carry them cannot read or change them.
- **Limits, honestly.** This needs the Android app (not the browser version), a phone with Google Play Services, Bluetooth and
  location switched on, and at least one phone in range that has signal. A post with no signal and no neighbour
  keeps everything on the phone until it gets signal. Video cannot be relayed this way.

### 6a. Share a live view with people outside the system

![Share Live View](img/09-share.png)

For party leadership, partners or a media desk — people who must **see** but not change anything.
**Share Live View** tab:

1. Give the view a **name**.
2. Choose what it shows: *all* your observers, or only those you tick.
3. Set a **passcode** (or auto-generate), how long it **stays open**, and whether viewers may **talk to observers**.
4. Press **Create shared view**. You get the **link**, **passcode** and a **QR**, shown once. Send the link and
   passcode through different channels.

Viewers see live collation, the map and live video, and can move between LGAs, wards, posts and feeds. They
have no control buttons. **Revoke** a view to cut off everyone using it at once.

---

## 7. The Multi-screen wall

![Multi-screen wall](img/04-wall.png)

**Multi-screen** shows **every post at once**. Streaming units play live in small tiles (red **LIVE**
badge, shown first); the others show why they are quiet — **Offline**, **Requested** or **No phone**.

- Choose the **LGA**, **ward** and tiles per page at the top. Only the tiles on the page connect, so a big LGA
  stays light.
- **If two or more observers at one post are streaming, each gets its own tile** (named under the unit).
- **All sound is off.** Click 🔇 on a tile to listen to that one; **Mute all** turns everything off.
- **Click a tile to expand it:** a large picture with **Sound**, **Hold to talk**, **Request / End live video**,
  the unit's latest figures, and buttons for the other observers at that unit. **Esc** closes it.
- **Request live from offline units** asks every offline phone in the current view to start its camera.
- **No tap needed on the phone.** The instant you request live video, the observer's camera starts by itself — the
  observer doesn't touch anything. The phone still shows **"● LIVE Streaming"** on screen the whole time; that notice,
  and Android's own camera/microphone indicator dot, cannot be turned off, by this app or any other — that is enforced
  by the phone itself, to protect both the observer and anyone they are filmed near.
- **If the observer has switched to another app or locked the screen, the phone rings like an incoming call** —
  loud, vibrating, breaking through the lock screen — until they look at it. The moment they do, the camera starts
  with no further tap. This is the limit of what Android allows: no app, including this one, can open a camera or
  microphone without the phone being looked at first — that is a safeguard Android enforces for every app, on
  purpose, and nothing here tries to get around it. The app never takes over the phone or stops the observer using
  it for anything else; it only asks, as insistently as a phone call does.

If the tiles say live video is not set up, ask your platform provider to enable the video server.

---

## 8. Global Collation — the running tally

![Global Collation](img/05-collation.png)

**Global Collation** shows figures as observers report them, highest first, re-ordering live. Drill
**LGA → Ward → Post**. Use **PARTY** (or type a party name in the search box) to show one party, and
**CONTEST** to pick the election.

**Whole state, or this Command Center only**

- **Whole state** (default) adds the vote counts of every Command Center in your state, by LGA, ward and polling
  unit. A blue note says how many posts and votes come from **external observers**. Each post is
  counted once: your own figure always stands; where you have none, the best-evidenced figure from another centre
  is used.
- **This Command Center only** shows just your own figures.

Only vote counts are combined. You never see another centre's map, video, audio, photos or observer details, and
they never see yours.

---

## 9. Results Review — defend your numbers

![Results Review](img/06-results.png)

**Results Review** shows each post with its status, **every observer's figures side by side**, registered
and accredited voters, warnings (more votes than accredited, differing voter counts) and the **EC8A photos**.

| Status | Meaning |
|---|---|
| **pending** | no figures yet |
| **single** | only one observer has reported |
| **partial** | both reported but some parties differ |
| **matched** | both observers' figures agree |
| **disputed** | the two observers disagree |
| **resolved** | a supervisor settled the dispute |
| **verified** | matched *or* resolved **and** an EC8A photo is on file |

### Resolve a dispute
1. Filter to **Disputed**.
2. Open the unit and compare the observers' figures with the **EC8A photo**.
3. Enter the correct figures and press **Resolve**. Use **Reopen** if you need to change it.

**Verified** means two independent witnesses agree (or a dispute was resolved) *and* a photo of the EC8A proves it.
Each photo carries a SHA-256 fingerprint recorded at upload, as tamper evidence.

---

## 10. Radio monitor

![Radio](img/08-radio.png)

The **Radio** tab plays radio transmissions captured by a **listening post** (an SDR receiver and antenna near each
area — phones cannot receive VHF/UHF). Pick a room to see its **Radio receiver** panel:

- **ON / OFF**, **Frequency** (in MHz, then **Tune**, or nudge with the 25k / 12.5k buttons), **Narrow FM / AM /
  Wide FM**, and **Squelch**.
- **☆ Save this channel** keeps a named channel for one-tap tuning.
- The status badge shows **Receiving…**, **Retuning…**, **Online · radio off** or **Listening post offline**.
- **Listen live: ON** plays each new transmission as it arrives (tap it once so the browser allows sound).

Until a listening post is connected the monitor shows an empty state — never fake audio.

### Push-to-talk channel (walkie-talkie)

Every Situation Room has its own voice channel. Its observers' phones, the Situation Room itself and its Command Center
are on it. The **Push-to-talk** panel sits at the bottom-left of the Observer app and of both dashboards.

- **Join** turns the channel on (the phone or PC asks once for the microphone). **Leave** turns it off. **▾** shrinks
  the panel to a small button.
- **Hold HOLD TO TALK** (or the **space bar** on a PC) while you speak, and release to finish. Everyone on the channel
  hears you live. A transmission stops by itself after 60 seconds.
- Only one person talks at a time. While someone else is talking, the panel shows their name and the button reads
  **CHANNEL BUSY**.
- In the Command Center, first choose which Situation Room's channel to join.
- Every transmission is saved to the room's radio log (🎙 with the speaker's name) with a ▶ play button.
- Anyone who was not connected at that moment, or everyone when live video (LiveKit) is not set up on the server,
  hears each transmission automatically as soon as it is uploaded, like a voice note.

It needs mobile data. Keep a few radios as backup where there is no mobile coverage.

---

## 11. Broadcast messages and incidents

![Broadcast](img/07-broadcast.png)

**Broadcast** sends a message to all your Situation Rooms, chosen rooms, **everyone in an area**, or an emergency
alert to **every observer**. Choose **By state / LGA / ward…**, then who should receive it (rooms covering the area,
or every observer in it). Leave LGA or ward on "All" to widen it. Recipients acknowledge receipt, and the list
shows how many have.

**Incidents** reported by observers (violence, irregularities, SOS) surface in your Command Center so you can act;
each is time-stamped in the audit trail.

---

## 12. Contacts

![Contacts](img/10-contacts.png)

Keep a directory of your people — supervisors, observers, officials. Add them one by one or **bulk import** a
spreadsheet.

---

## 13. Export & Archive

![Export & Archive](img/11-export.png)

"Your data, exportable any time." Download results and data as **CSV / JSON**, and the automatic database
snapshots. Export at the end of the day, and periodically, so you always hold your own copy of the evidence.

---

## 14. Audit Log

![Audit Log](img/12-audit.png)

A time-stamped record of actions in *your* Command Center — sign-ins, room and observer changes, resolutions. This is
your accountability trail.

---

## 15. App Settings and Help

![App Settings](img/13-settings.png)

**App Settings:** change your passcode, set up two-step login, and add or manage operators.

![Help](img/14-help.png)

**Help** holds this manual, with a **Download PDF** button.

---

## 16. When the signal is weak or gone

The apps are built for poor networks:

- **Observers can keep working with no internet.** Figures are saved on the phone and sent automatically when the
  signal returns; the app reopens offline and keeps what is queued. EC8A photos wait on the phone and upload later.
- On **2G / EDGE** the screens are light (a few hundred KB the first time, far less after), and photos are
  automatically made smaller.
- **Live video needs a better connection.** On 2G rely on figures and photos; save video and the Multi-screen wall
  for places with 3G or better.
- Officers and dashboards need a connection to act — make sure yours is stable on the day.

---

## 17. Election-day checklist

**The week before**
- [ ] Change your passcode and turn on two-step login (all operators).
- [ ] Create every Situation Room, with its LGA officer; **Activate** them.
- [ ] Have supervisors generate observer codes, with ward officers named.
- [ ] Print the QR cards (rooms, officers, observers) and distribute them privately.
- [ ] Every observer installs the app, signs in once **with signal** and chooses a PIN.
- [ ] Every Situation Room sets **Recording & Storage** and runs **Save & test connection**.
- [ ] Test one observer end-to-end: a figure, an EC8A photo, a live video request, and see the recording appear.

**On the day**
- [ ] Watch **Multi-screen** and **Observers & Map** for units with no phone or offline.
- [ ] **Broadcast** reminders; use **Request live** where you need eyes.
- [ ] Work **Results Review**: clear *Disputed* units against the EC8A photos.

**After**
- [ ] **Export** everything (section 13) and keep a copy off the system.
- [ ] **Deactivate** rooms and **Revoke** anyone who should no longer have access.

---

## 18. Good security habits

- Change your passcode on day one; turn on **two-step login**.
- Give each Situation Room its **own** passcode; use **New passcode** if one leaks.
- Observer codes are **device-locked** — only **Reset device** when a phone genuinely changed.
- **Revoke** anyone who leaves, immediately.
- **Export** your data regularly.
- Share login links and passcodes only through private channels — never publicly.

---

## 19. Troubleshooting

| Problem | Fix |
|---|---|
| A supervisor can't sign in | Check the room is **Activated** (new rooms start inactive) and not **Suspended**; issue a **New passcode**. |
| The Android app says "Failed to fetch" on its first screen | That screen wants the **web address** (`statesecurity.ng`), not the passcode. Tap **Scan QR code**, or enter the address, then type the passcode on the next screen. |
| An observer's code won't work on a new phone | **Reset device** on that observer. |
| Can't generate observer codes for a ward | The ward has no Ward Officer yet — name one in the same step. |
| An observer's figures are not showing | They may be offline; the figures arrive when signal returns. Check the **Multi-screen** tile status. |
| No live video | Confirm the observer tapped to go live and has signal. On 2G, live video is not expected to work. |
| Tiles say live video is not set up | The video server is not enabled — ask your platform provider. |
| Radio monitor is empty | A listening post has not been connected for that area yet. |
| You can't see another Command Center's data | By design — each Command Center is fully isolated. |

---

For deployment, the server, radio listening posts and the Android apps, contact your platform provider.
