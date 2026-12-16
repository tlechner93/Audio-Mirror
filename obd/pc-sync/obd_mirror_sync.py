#!/usr/bin/env python3
"""OBD Mirror Sync: receives drive reports from the OBD Mirror phone app over
your home Wi-Fi and saves them on this PC.

Run it with:   python obd_mirror_sync.py
Then type the address and pairing code it prints into the app's Settings.

Needs only Python 3.8+; no packages to install. Everything is saved under
"OBD Mirror" in your home folder (change with --dir):

    OBD Mirror/
      index.html                    every drive, newest first (open in a browser)
      all_drives.csv                one row per drive (open in Excel)
      drives/2026-12-16_0842/
        report.html                 the full report, readable offline
        samples.csv                 every reading from the drive
        trip.json                   everything, machine-readable
      scans/2026-12-16_0901.json    diagnostic scans
"""

import argparse
import csv
import html
import io
import json
import os
import secrets
import socket
import string
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.0"
MAX_BODY = 64 * 1024 * 1024


def local_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no packet is sent; this picks the LAN interface
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


def load_token(folder: Path) -> str:
    f = folder / ".pairing-code"
    if f.exists():
        return f.read_text().strip()
    code = "".join(secrets.choice(string.ascii_uppercase.replace("O", "").replace("I", "")) for _ in range(6))
    f.write_text(code)
    return code


def stamp(ms):
    return datetime.fromtimestamp(ms / 1000).strftime("%Y-%m-%d_%H%M")


# --------------------------------------------------------------------- units
class Units:
    def __init__(self, imperial):
        self.imperial = imperial

    def dist(self, km):
        return "—" if km is None else (f"{km * 0.621371:.1f} mi" if self.imperial else f"{km:.1f} km")

    def speed(self, kmh):
        return "—" if kmh is None else (f"{kmh * 0.621371:.0f} mph" if self.imperial else f"{kmh:.0f} km/h")

    def temp(self, c):
        return "—" if c is None else (f"{c * 9 / 5 + 32:.0f} °F" if self.imperial else f"{c:.0f} °C")

    def econ(self, l100):
        if not l100:
            return "—"
        return f"{235.215 / l100:.1f} mpg" if self.imperial else f"{l100:.1f} L/100 km"

    def vol(self, l):
        return "—" if not l else (f"{l * 0.264172:.2f} gal" if self.imperial else f"{l:.2f} L")


def dur(seconds):
    if seconds is None:
        return "—"
    s = int(round(seconds))
    h, m = divmod(s, 3600)
    m, s = divmod(m, 60)
    return f"{h} h {m} min" if h else f"{m} min {s} s" if m else f"{s} s"


# --------------------------------------------------------------------- report
CSS = """
:root{--ink:#0E0F11;--panel:#16181C;--line:#2A2E35;--text:#E8EAED;--muted:#939AA4;--accent:#E03A3A;
--s1:#338ced;--s2:#e76624;--good:#0aac23;--warn:#fbb315;--crit:#dc3c3d;color-scheme:dark}
@media (prefers-color-scheme:light){:root{--ink:#F7F7F9;--panel:#fff;--line:#E0E2E8;--text:#15171B;--muted:#5C636E;--accent:#C42E2E;--s1:#257de0;--s2:#f47230;--warn:#c98a00;color-scheme:light}}
*{box-sizing:border-box}body{margin:0;background:var(--ink);color:var(--text);font:17px/1.55 "Source Sans 3","Segoe UI",system-ui,sans-serif}
.wrap{width:min(1000px,calc(100% - 32px));margin:0 auto;padding:32px 0 60px}
h1,h2{font-family:Saira,"Segoe UI",system-ui,sans-serif;letter-spacing:-.015em;margin:0}h1{font-size:2.4rem;font-weight:800}h2{font-size:1.3rem;margin:32px 0 12px}
.eyebrow,.lbl,th{font-family:"JetBrains Mono",Consolas,monospace;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}.eyebrow{color:var(--accent)}
.muted{color:var(--muted)}.mono,td.n{font-family:"JetBrains Mono",Consolas,monospace}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-top:20px}
.grid>div{background:var(--panel);padding:14px 16px}.val{font-family:"JetBrains Mono",Consolas,monospace;font-size:1.4rem;font-weight:700}
.f{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin-top:8px}.f p{margin:4px 0 0;color:var(--muted)}
.ok{color:var(--good)}.info{color:var(--s1)}.warn{color:var(--warn)}.critical{color:var(--crit)}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);font-size:.9rem}td.n{text-align:right}
a{color:var(--accent)}figure{margin:0;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px}
.charts{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}figcaption{font-family:Saira,system-ui;font-weight:600}
svg{width:100%;height:auto}svg .g{stroke:var(--line)}svg .a{fill:var(--muted);font:11px Consolas,monospace}svg .l{fill:none;stroke-width:2;stroke-linejoin:round}
"""

LEVEL_WORD = {"ok": "Good", "info": "Note", "warn": "Attention", "critical": "Urgent"}


def svg_chart(title, unit, series):
    """series: list of (name, css var, [(t_ms, value)])"""
    series = [(n, c, [p for p in pts if p[1] is not None]) for n, c, pts in series]
    series = [s for s in series if len(s[2]) > 1]
    if not series:
        return ""
    W, H, L, R, T, B = 380, 160, 40, 8, 8, 20
    ts = [p[0] for s in series for p in s[2]]
    vs = [p[1] for s in series for p in s[2]]
    t0, t1, v0, v1 = min(ts), max(ts), min(vs), max(vs)
    if v0 == v1:
        v0, v1 = v0 - 1, v1 + 1
    x = lambda t: L + (t - t0) / ((t1 - t0) or 1) * (W - L - R)
    y = lambda v: H - B - (v - v0) / (v1 - v0) * (H - T - B)
    parts = []
    for v in (v0, (v0 + v1) / 2, v1):
        parts.append(f'<line class="g" x1="{L}" x2="{W - R}" y1="{y(v):.1f}" y2="{y(v):.1f}"/>'
                     f'<text class="a" x="{L - 6}" y="{y(v) + 4:.1f}" text-anchor="end">{v:.0f}</text>')
    for t in (t0, (t0 + t1) / 2, t1):
        m = int(t / 60000)
        parts.append(f'<text class="a" x="{x(t):.1f}" y="{H - 5}" text-anchor="middle">{m}:{int(t / 1000) % 60:02d}</text>')
    legend = []
    for name, color, pts in series:
        step = max(1, len(pts) // 400)
        d = "".join(f'{"L" if i else "M"}{x(p[0]):.1f},{y(p[1]):.1f}' for i, p in enumerate(pts[::step]))
        parts.append(f'<path class="l" style="stroke:var({color})" d="{d}"/>')
        legend.append(f'<span style="margin-right:12px"><span style="display:inline-block;width:12px;height:2px;background:var({color});vertical-align:middle;margin-right:5px"></span>{html.escape(name)}</span>')
    leg = f'<div class="muted" style="font-size:.85rem">{"".join(legend)}</div>' if len(series) > 1 else ""
    return (f'<figure><figcaption>{html.escape(title)} <span class="muted mono" style="font-size:.75rem">{html.escape(unit)}</span></figcaption>{leg}'
            f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{html.escape(title)}">{"".join(parts)}</svg></figure>')


def report_html(trip, samples, u):
    s = trip.get("summary") or {}
    e = html.escape
    start = datetime.fromtimestamp(trip["start"] / 1000)
    end = datetime.fromtimestamp((trip.get("end") or trip["start"]) / 1000)
    kpis = [
        ("Distance", u.dist(s.get("distanceKm"))), ("Drive time", dur(s.get("durationS"))),
        ("Economy", u.econ(s.get("lPer100km"))), ("Fuel used", u.vol(s.get("fuelL"))),
        ("Avg speed", u.speed(s.get("avgMovingSpeed"))), ("Top speed", u.speed(s.get("maxSpeed"))),
        ("Max RPM", f'{s.get("maxRpm", 0):.0f}'), ("Charging", f'{s["chargeVolt"]:.2f} V' if s.get("chargeVolt") else "—"),
        ("Peak coolant", u.temp(s.get("maxCoolant"))), ("Health", f'{s.get("health", "—")}/100'),
        ("Driving score", f'{s.get("ecoScore", "—")}/100'),
    ]
    findings = "".join(
        f'<div class="f"><span class="lbl {e(f["level"])}">{LEVEL_WORD.get(f["level"], f["level"])}</span> '
        f'<span class="lbl">{e(f["system"])}</span><div><b>{e(f["title"])}</b></div><p>{e(f["detail"])}</p></div>'
        for f in trip.get("findings", []))
    mis = trip.get("misfires") or []
    mis_rows = "".join(f'<tr><td>Cylinder {m["cylinder"]}</td><td class="n">{m.get("recent", 0)}</td><td class="n">{m.get("average", 0)}</td></tr>' for m in mis)
    conv_speed = (lambda v: v * 0.621371) if u.imperial else (lambda v: v)
    conv_temp = (lambda v: v * 9 / 5 + 32) if u.imperial else (lambda v: v)
    pts = lambda k, f=lambda v: v: [(x["t"], f(x[k])) for x in samples if x.get(k) is not None]
    charts = "".join([
        svg_chart("Speed", "mph" if u.imperial else "km/h", [("Speed", "--s1", pts("speed", conv_speed))]),
        svg_chart("Engine speed", "rpm", [("RPM", "--s1", pts("rpm"))]),
        svg_chart("Coolant", "°F" if u.imperial else "°C", [("Coolant", "--s1", pts("coolant", conv_temp))]),
        svg_chart("Fuel trim, bank 1", "%", [("Long term", "--s1", pts("ltft1")), ("Short term", "--s2", pts("stft1"))]),
        svg_chart("Battery / charging", "V", [("Voltage", "--s1", pts("ecuVolt"))]),
        svg_chart("O2 sensors, bank 1", "V", [("Upstream", "--s1", pts("o2b1s1")), ("Downstream", "--s2", pts("o2b1s2"))]),
    ])
    codes = sorted(set((trip.get("dtcEnd") or {}).get("stored", []) + (trip.get("dtcEnd") or {}).get("pending", [])))
    vin = (trip.get("vehicle") or {}).get("vin")
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Drive {start:%b %d %Y %H:%M}</title><style>{CSS}</style></head><body><div class="wrap">
<p><a href="../../index.html">← All drives</a></p>
<p class="eyebrow">Drive report</p><h1>{start:%A, %B %d}</h1>
<p class="muted">{start:%H:%M} – {end:%H:%M} · ended: {e(trip.get("reason") or "n/a")}{f" · VIN {e(vin)}" if vin else ""}</p>
<div class="grid">{"".join(f'<div><div class="lbl">{k}</div><div class="val">{e(v)}</div></div>' for k, v in kpis)}</div>
<h2>Findings</h2>{findings}
{f"<h2>Trouble codes</h2><p class='mono'>{e(', '.join(codes))}</p>" if codes else ""}
{f"<h2>Misfires per cylinder</h2><table><tr><th>Cylinder</th><th>Latest drive</th><th>10-drive average</th></tr>{mis_rows}</table>" if mis else ""}
<h2>Over the drive</h2><div class="charts">{charts}</div>
<p class="muted">Every reading is in <a href="samples.csv">samples.csv</a>; everything else in <a href="trip.json">trip.json</a>.</p>
</div></body></html>"""


def samples_csv(samples):
    keys = []
    for s in samples:
        for k in s:
            if k != "t" and k not in keys:
                keys.append(k)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["time_s"] + keys)
    for s in samples:
        w.writerow([f'{s["t"] / 1000:.2f}'] + ["" if s.get(k) is None else (round(s[k], 4) if isinstance(s[k], float) else s[k]) for k in keys])
    return out.getvalue()


SUMMARY_COLS = [
    ("start", "Start"), ("distance_km", "Distance km"), ("duration_min", "Duration min"), ("fuel_l", "Fuel L"),
    ("l_per_100km", "L/100km"), ("mpg_us", "MPG (US)"), ("avg_speed_kmh", "Avg moving km/h"), ("max_speed_kmh", "Max km/h"),
    ("max_rpm", "Max RPM"), ("charge_v", "Charging V"), ("max_coolant_c", "Max coolant C"), ("warmup_min", "Warm-up min"),
    ("ltft1", "LTFT B1 %"), ("total_trim1", "Total trim B1 %"), ("health", "Health"), ("eco", "Driving score"),
    ("hard_accel", "Hard accel"), ("hard_brake", "Hard brake"), ("codes", "Codes"), ("issues", "Issues"), ("folder", "Folder"),
]


def summary_row(trip, folder):
    s = trip.get("summary") or {}
    t1 = (s.get("trims") or [{}])[0]
    rnd = lambda v, n=2: "" if v is None else round(v, n)
    codes = (trip.get("dtcEnd") or {}).get("stored", []) + (trip.get("dtcEnd") or {}).get("pending", [])
    return {
        "start": datetime.fromtimestamp(trip["start"] / 1000).strftime("%Y-%m-%d %H:%M"),
        "distance_km": rnd(s.get("distanceKm")), "duration_min": rnd((s.get("durationS") or 0) / 60, 1),
        "fuel_l": rnd(s.get("fuelL")), "l_per_100km": rnd(s.get("lPer100km")),
        "mpg_us": rnd(235.215 / s["lPer100km"], 1) if s.get("lPer100km") else "",
        "avg_speed_kmh": rnd(s.get("avgMovingSpeed"), 1), "max_speed_kmh": rnd(s.get("maxSpeed"), 0),
        "max_rpm": rnd(s.get("maxRpm"), 0), "charge_v": rnd(s.get("chargeVolt")), "max_coolant_c": rnd(s.get("maxCoolant"), 0),
        "warmup_min": rnd((s.get("warmupS") or 0) / 60, 1) if s.get("warmupS") else "",
        "ltft1": rnd(t1.get("ltft"), 1), "total_trim1": rnd(t1.get("total"), 1),
        "health": s.get("health", ""), "eco": s.get("ecoScore", ""),
        "hard_accel": s.get("hardAccel", ""), "hard_brake": s.get("hardBrake", ""),
        "codes": " ".join(sorted(set(codes))),
        "issues": " | ".join(f["title"] for f in trip.get("findings", []) if f["level"] in ("warn", "critical")),
        "folder": folder,
    }


class Store:
    def __init__(self, root: Path, imperial: bool):
        self.root = root
        self.u = Units(imperial)
        (root / "drives").mkdir(parents=True, exist_ok=True)
        (root / "scans").mkdir(exist_ok=True)

    def save_trip(self, trip, samples):
        name = f'{stamp(trip["start"])}_{str(trip["id"])[-4:]}'
        folder = self.root / "drives" / name
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "trip.json").write_text(json.dumps({"trip": trip, "samples": samples}), encoding="utf-8")
        (folder / "samples.csv").write_text(samples_csv(samples), encoding="utf-8", newline="")
        (folder / "report.html").write_text(report_html(trip, samples, self.u), encoding="utf-8")
        self.rebuild_index()
        return name

    def save_scan(self, scan):
        f = self.root / "scans" / f'{stamp(scan["id"])}.json'
        f.write_text(json.dumps(scan, indent=1), encoding="utf-8")
        return f.name

    def rebuild_index(self):
        rows = []
        for folder in sorted((self.root / "drives").iterdir(), reverse=True):
            f = folder / "trip.json"
            if not f.exists():
                continue
            try:
                trip = json.loads(f.read_text(encoding="utf-8"))["trip"]
            except (ValueError, KeyError):
                continue
            rows.append((folder.name, trip))
        with open(self.root / "all_drives.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=[k for k, _ in SUMMARY_COLS])
            fh.write(",".join(label for _, label in SUMMARY_COLS) + "\n")
            for name, trip in reversed(rows):
                w.writerow(summary_row(trip, name))
        e = html.escape
        items = []
        for name, trip in rows:
            s = trip.get("summary") or {}
            levels = [f["level"] for f in trip.get("findings", []) if f.get("system") != "Driving"]
            worst = next((l for l in ("critical", "warn", "info") if l in levels), "ok")
            items.append(
                f'<tr><td><a href="drives/{e(name)}/report.html">{datetime.fromtimestamp(trip["start"] / 1000):%a %b %d %Y, %H:%M}</a></td>'
                f'<td class="n">{self.u.dist(s.get("distanceKm"))}</td><td class="n">{dur(s.get("durationS"))}</td>'
                f'<td class="n">{self.u.econ(s.get("lPer100km"))}</td><td class="n {worst}">{s.get("health", "—")}</td></tr>')
        page = f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OBD Mirror: all drives</title><style>{CSS}</style></head><body><div class="wrap">
<p class="eyebrow">OBD Mirror</p><h1>All drives</h1><p class="muted">{len(rows)} drives. Spreadsheet: <a href="all_drives.csv">all_drives.csv</a></p>
<table><tr><th>Drive</th><th>Distance</th><th>Time</th><th>Economy</th><th>Health</th></tr>{"".join(items)}</table>
</div></body></html>"""
        (self.root / "index.html").write_text(page, encoding="utf-8")


def make_handler(store: Store, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"OBDMirrorSync/{VERSION}"

        def cors(self):
            # The app runs on an https page; Chrome checks these before letting it reach this PC.
            self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin") or "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Sync-Token")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Vary", "Origin")

        def reply(self, code, obj):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def authorised(self):
            if secrets.compare_digest((self.headers.get("X-Sync-Token") or "").strip().upper(), token):
                return True
            self.reply(401, {"error": "wrong pairing code"})
            return False

        def do_OPTIONS(self):
            self.send_response(204)
            self.cors()
            self.end_headers()

        def do_GET(self):
            if self.path.rstrip("/") == "/ping":
                if self.authorised():
                    self.reply(200, {"name": socket.gethostname(), "folder": str(store.root), "version": VERSION})
                return
            self.reply(404, {"error": "not found"})

        def do_POST(self):
            if not self.authorised():
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                self.reply(413, {"error": "bad size"})
                return
            try:
                data = json.loads(self.rfile.read(length))
            except ValueError:
                self.reply(400, {"error": "bad json"})
                return
            try:
                if self.path.rstrip("/") == "/trip":
                    name = store.save_trip(data["trip"], data.get("samples") or [])
                    log(f"Saved drive {name}")
                    self.reply(200, {"saved": name})
                elif self.path.rstrip("/") == "/scan":
                    name = store.save_scan(data["scan"])
                    log(f"Saved scan {name}")
                    self.reply(200, {"saved": name})
                else:
                    self.reply(404, {"error": "not found"})
            except (KeyError, TypeError, OSError) as exc:
                log(f"Could not save: {exc}")
                self.reply(500, {"error": str(exc)})

        def log_message(self, fmt, *args):
            pass  # quiet; we print our own lines

    return Handler


def log(msg):
    print(f"{datetime.now():%H:%M:%S}  {msg}", flush=True)


def main():
    p = argparse.ArgumentParser(description="Receive drive reports from the OBD Mirror phone app.")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--dir", default=str(Path.home() / "OBD Mirror"), help="where to save drives")
    p.add_argument("--metric", action="store_true", help="metric units in the PC reports")
    p.add_argument("--rebuild", action="store_true", help="rebuild index and reports from saved trip.json files, then exit")
    a = p.parse_args()

    root = Path(a.dir).expanduser()
    root.mkdir(parents=True, exist_ok=True)
    store = Store(root, imperial=not a.metric)
    if a.rebuild:
        for f in (root / "drives").glob("*/trip.json"):
            d = json.loads(f.read_text(encoding="utf-8"))
            (f.parent / "report.html").write_text(report_html(d["trip"], d["samples"], store.u), encoding="utf-8")
        store.rebuild_index()
        print("Rebuilt.")
        return
    token = load_token(root)
    try:
        server = ThreadingHTTPServer(("0.0.0.0", a.port), make_handler(store, token))
    except OSError as exc:
        sys.exit(f"Could not listen on port {a.port}: {exc}. Is OBD Mirror Sync already running?")

    ips = local_ips() or ["<this PC's IP address>"]
    print("\n  OBD Mirror Sync is running.\n")
    print("  In the phone app, open Settings → Send drives to your PC and enter:\n")
    print(f"    PC address:    {ips[0]}:{a.port}")
    for ip in ips[1:]:
        print(f"                   (or {ip}:{a.port})")
    print(f"    Pairing code:  {token}\n")
    print(f"  Drives are saved in: {root}")
    print("  Leave this window open (or set it to start with Windows: see README).")
    print("  If Windows asks about the firewall, allow access on Private networks.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
