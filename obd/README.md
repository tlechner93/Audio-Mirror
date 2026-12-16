# OBD Mirror

A phone app for ELM327 Bluetooth OBD2 adapters, in the Audio Mirror style:
a full report for every drive, a deep diagnostic scan, and automatic copying of
every drive to your PC when you get home.

It comes two ways from the same code:

- **Android app (APK)**: install it like any app. Records in the background
  with the screen off (a notification shows while the adapter is connected),
  and reconnects to your adapter by itself when you open it.
- **Web app**: open it in Chrome on Android and *Add to Home screen*. No
  install, but the screen must stay on while driving.

## Installing the APK

1. Download `OBD-Mirror-1.0.apk` on the phone and tap it.
2. Android asks to allow installing from that app (Files, Chrome or Claude):
   allow it once. Play Protect may warn that it doesn't recognise the
   developer: tap *More details → Install anyway*. That's expected for an
   app that isn't from the Play Store.
3. Open **OBD Mirror**, plug in the adapter, ignition on, tap **Connect
   Bluetooth adapter**, allow *Nearby devices* and *Notifications*.
4. Optional, for long drives: Android Settings → Apps → OBD Mirror →
   Battery → **Unrestricted**, so the phone never pauses it mid-drive.

Updates must be signed with the same key as the installed app, or Android
refuses them and you'd have to uninstall, which deletes drives not yet sent to
the PC. Keep the signing key file you were given somewhere safe.

### Building the APK

Needs Node 24, JDK 21 and the Android SDK (platform 37). Put a
`keystore.properties` (storeFile, storePassword, keyAlias, keyPassword) in
`android/`, then:

```
npm install
npm run build:apk        # → android/app/build/outputs/apk/release/app-release.apk
```

Without `keystore.properties` the release APK is unsigned.

## What it does

**Every drive, automatically.** When the adapter is connected and the engine
starts, recording begins. It's saved to the phone every 15 seconds (an app that
gets closed loses at most 15 s, and the drive is recovered next time). When the
engine has been off for 20 seconds the trip ends and a report is built:

- distance, time, idle time, fuel used and economy (from the airflow sensor or
  the car's own fuel-rate sensor), cost if you set a fuel price
- **fuel trims** at idle vs. at cruise, which tells a vacuum leak apart from a
  fuel delivery or MAF problem
- **charging system**: battery voltage before start, charging voltage while driving
- **cooling**: warm-up time (catches a stuck-open thermostat), overheating
- **O2 sensors and catalytic converter**: how actively the upstream sensor
  switches, and whether the downstream one has started copying it (a dying cat)
- **misfires per cylinder**, counted by the engine computer itself
- trouble codes that appeared during the drive
- **trends**: fuel trim drift, economy and charging voltage compared with your recent drives
- driving score (hard acceleration/braking, high revs, idling)
- charts of speed, RPM, coolant, trims, voltage, O2 sensors and load, touch to read them together
- export CSV / JSON, print to PDF

**Deep scan (Diagnose tab).** Stored, pending and permanent codes from every
module that answers, each with plain-English meaning, likely causes and what to
check; freeze-frame data; readiness monitors (will it pass an emissions test?);
the ECU's own self-test results (mode 06) with pass/fail; VIN, modules,
calibration IDs; distance driven with the check engine light on. Clear codes
(with a warning first).

**Adapter log & terminal** (Live tab): every command and reply, plus a box to
send your own (`ATI`, `0100`, `03`…).

## Setting it up

### 1. Put it on an https address (one time, ~2 minutes)

Chrome only allows Bluetooth on https pages. This repository is public, so
GitHub Pages hosts it for free:

1. On GitHub: **Settings → Pages**.
2. *Source*: **Deploy from a branch**. *Branch*: the branch this folder is on
   (`main` once merged), folder **/ (root)**. Save.
3. After a minute the app is at
   **`https://tlechner93.github.io/Audio-Mirror/obd/`**
   (the Audio Mirror website also goes live at the root address).

Any other static https host works too (Netlify Drop: drag the `obd` folder onto
app.netlify.com/drop).

### 2. On your phone

1. Open that address in **Chrome**. Menu → **Add to Home screen**.
2. Make sure Bluetooth and Location are on (Android requires Location for
   Bluetooth scanning).
3. Plug the adapter in, ignition ON, tap **Connect Bluetooth adapter** and
   pick it from the list. **Don't** pair it in Android's Bluetooth settings first.
4. Try **Settings → Units**, fuel price, and the PC sync below.

Tip: try **Try the demo car** first: a simulated car with a lean fuel trim, a
cylinder 2 misfire and a tired catalytic converter, so you can see every part
of the reports.

### 3. Send drives to your PC

See [`pc-sync/README.md`](pc-sync/README.md). In short: run
`obd_mirror_sync.py` on the PC, type its address and pairing code into the
app's Settings, and whenever the phone is on home Wi-Fi with the app open,
every new drive is copied to `OBD Mirror` in your home folder.

## About your adapter (UMEIJA, Bluetooth 5.4)

Bluetooth 5.x adapters connect over BLE, which is what this app speaks. It
tries all the common BLE serial layouts automatically. Adapters sold with an
"exclusive app" are usually still standard ELM327 inside, but some are locked.
If yours connects but nothing works:

1. Open **Live → Adapter log & terminal**, tap **Copy log**. The log lists
   every Bluetooth service the adapter offers and what it replied to `ATZ`.
2. If the adapter wasn't even in the device list, or no serial channel was
   found, paste the service UUID from the log into **Settings → Extra BLE
   service UUID** and reconnect.

## Limits worth knowing

- **Web version only:** the app must stay open with the screen on while you
  drive; browsers don't allow Bluetooth in the background. The APK doesn't
  have this limit.
- Reconnect without the picker works when Chrome remembers the adapter;
  otherwise tap Connect once per drive.
- Generic OBD2 covers the engine and emissions systems. ABS, airbag and
  transmission-specific codes need manufacturer protocols that cheap ELM327
  adapters can't speak. A generic **P0700** tells you the transmission has its own code.
- Fuel economy is calculated from airflow (accurate to a few percent on most
  gasoline cars). Diesels need the car's fuel-rate PID, which many don't report.

## For developers

No build step and no dependencies: plain ES modules.

```
index.html, styles.css     the app shell (Audio Mirror styling)
js/elm327.js               adapter command queue and reply parser (multi-frame, multi-ECU)
js/transports.js           BLE (Web Bluetooth), classic SPP (Web Serial)
js/pids.js                 mode 01 PID decoders, readiness monitors
js/diagnostics.js          codes (03/07/0A), freeze frame (02), mode 06, VIN (09), clear (04)
js/dtc-db.js, mode06.js    code descriptions/causes, mode 06 names and units
js/recorder.js             polling loop, trip start/end, autosave
js/analysis.js             the report: summary numbers and findings
js/charts.js, units.js     charts, unit conversion
js/store.js, sync.js       IndexedDB, phone → PC sync
js/simulator.js            a fake car behind a fake ELM327 (demo + tests)
js/native.js               Android: background service, keep-awake, share sheet
android/                   the Android app project (Capacitor)
fonts/                     bundled Saira / Source Sans 3 / JetBrains Mono
pc-sync/                   the PC receiver
```

Run the tests with `npm test` (Node 20+). They drive the simulator through a
full session and a 15-minute trip and check the report finds the planted faults.
Serve locally with `python3 -m http.server` and open `http://localhost:8000`
(localhost counts as secure, so Bluetooth works from a desktop Chrome too).
