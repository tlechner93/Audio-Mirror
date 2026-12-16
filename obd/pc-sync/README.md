# OBD Mirror Sync (PC)

Receives drives from the OBD Mirror phone app over your home Wi-Fi.

## Run it

1. Install Python 3 if you don't have it: from python.org (tick *Add to PATH*)
   or the Microsoft Store.
2. Double-click **`start-sync.bat`** (or run `python obd_mirror_sync.py`).
3. The window shows something like:

   ```
   PC address:    192.168.1.20:8765
   Pairing code:  KXTRWM
   ```

4. On the phone: **OBD Mirror → Settings → Send drives to your PC**, enter both,
   tap **Test & sync now**. When Chrome asks to *access other devices on your
   local network*, tap **Allow**.
5. If Windows Firewall asks, allow it on **Private networks**.

From then on, whenever the phone is on home Wi-Fi with the app open, new drives
and scans are copied over within a minute. Each is sent once; the Trips list
marks it "on PC". Drives stay on the phone too.

## What you get

```
C:\Users\<you>\OBD Mirror\
  index.html                    every drive, newest first: open in a browser
  all_drives.csv                one row per drive: open in Excel for trends
  drives\2026-12-16_0842_1234\
    report.html                 the full report, works offline
    samples.csv                 every reading from the drive
    trip.json                   everything, machine-readable
  scans\2026-12-16_0901.json    diagnostic scans
```

Options: `--dir "D:\Car"` to save elsewhere, `--port 9000`, `--metric` for
metric reports, `--rebuild` to regenerate the pages from saved data.

## Start it with Windows

Press **Win+R**, type `shell:startup`, Enter. Right-click in that folder →
*New → Shortcut*, and point it at:

```
pythonw "C:\path\to\obd_mirror_sync.py"
```

`pythonw` runs it without a window. (The pairing code is saved in the
`OBD Mirror` folder, so it stays the same across restarts.)

## Tips

- Give the PC a fixed IP in your router (DHCP reservation) so the address in
  the app never goes stale.
- The pairing code keeps other devices on your network from writing to the
  folder. Delete `OBD Mirror\.pairing-code` to make a new one.
- Works on macOS and Linux too: `python3 obd_mirror_sync.py`.
