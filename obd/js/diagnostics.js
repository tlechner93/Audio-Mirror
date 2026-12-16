// Deeper diagnostic services: trouble codes (modes 03/07/0A), freeze frame (02),
// on-board monitor test results (06), vehicle info (09), clearing codes (04).

import { fmt } from './elm327.js';
import { PIDS, decodePid, parseSupportBitmap } from './pids.js';
import { describeUas, MID_NAMES, TID_NAMES } from './mode06.js';

const LETTERS = ['P', 'C', 'B', 'U'];

export function decodeDtc(hi, lo) {
  return LETTERS[hi >> 6] + ((hi >> 4) & 3) + (hi & 0xf).toString(16).toUpperCase() + lo.toString(16).padStart(2, '0').toUpperCase();
}

// Mode 03/07/0A replies. On CAN the byte after the service id is a count;
// on older protocols each message holds up to three codes padded with 0000.
export function parseDtcMessages(messages, responseId, isCan) {
  const codes = new Set();
  for (const m of messages) {
    if (m[0] !== responseId) continue;
    const start = isCan ? 2 : 1;
    const count = isCan ? m[1] : Infinity;
    let n = 0;
    for (let i = start; i + 1 < m.length && n < count; i += 2) {
      if (m[i] === 0 && m[i + 1] === 0) continue;
      codes.add(decodeDtc(m[i], m[i + 1]));
      n++;
    }
  }
  return [...codes];
}

export async function readDtcs(elm) {
  const read = async (mode) => {
    try {
      return parseDtcMessages(await elm.query(fmt(mode), 8000), mode + 0x40, elm.isCan);
    } catch (e) {
      if (e.code === 'NO DATA') return [];
      if (mode === 0x0a) return null; // permanent codes are not supported on pre-2010 cars
      throw e;
    }
  };
  return { stored: await read(0x03), pending: await read(0x07), permanent: await read(0x0a) };
}

export function parseVin(messages) {
  const bytes = [];
  for (const m of messages) {
    if (m[0] !== 0x49 || m[1] !== 0x02) continue;
    bytes.push(...m.slice(3));
  }
  const text = String.fromCharCode(...bytes).replace(/[^A-HJ-NPR-Z0-9]/g, '');
  return text.length >= 17 ? text.slice(-17) : text || null;
}

export async function readVehicleInfo(elm) {
  const info = {};
  try { info.vin = parseVin(await elm.query('0902', 8000)); } catch { info.vin = null; }
  try {
    const msgs = await elm.query('090A', 8000);
    const names = msgs.filter((m) => m[0] === 0x49 && m[1] === 0x0a).map((m) => String.fromCharCode(...m.slice(3)).replace(/[^\x20-\x7e]/g, '').trim());
    info.ecuNames = names.filter(Boolean);
  } catch { info.ecuNames = []; }
  try {
    const msgs = await elm.query('0904', 8000);
    info.calibrationIds = msgs.filter((m) => m[0] === 0x49 && m[1] === 0x04).map((m) => String.fromCharCode(...m.slice(3)).replace(/[^\x20-\x7e]/g, '').trim()).filter(Boolean);
  } catch { info.calibrationIds = []; }
  return info;
}

// Freeze frame: a snapshot the ECU stored when a code set the check engine light.
export async function readFreezeFrame(elm) {
  let dtc = null;
  try {
    const msgs = await elm.query('020200');
    const m = msgs.find((x) => x[0] === 0x42 && x[1] === 0x02);
    if (m && (m[3] || m[4])) dtc = decodeDtc(m[3], m[4]);
  } catch { return null; }
  if (!dtc) return null;

  let supported = [];
  try {
    const msgs = await elm.query('020000');
    const m = msgs.find((x) => x[0] === 0x42 && x[1] === 0x00);
    if (m) supported = parseSupportBitmap(0, m.slice(3, 7));
  } catch { /* fall back to a fixed list */ }
  if (!supported.length) supported = [0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0f, 0x11];

  const values = [];
  for (const pid of supported) {
    if (!PIDS[pid] || pid === 0x01 || pid === 0x02) continue;
    try {
      const msgs = await elm.query(fmt(2, pid, 0));
      const m = msgs.find((x) => x[0] === 0x42 && x[1] === pid);
      if (!m) continue;
      const value = decodePid(pid, m.slice(3));
      if (value !== undefined) values.push({ key: PIDS[pid].key, name: PIDS[pid].name, unit: PIDS[pid].unit, value });
    } catch { /* skip */ }
  }
  return { dtc, values };
}

// Mode 06: the ECU's own self-test results, including per-cylinder misfire counts.
// Only CAN cars report these in the standard format.
export function parseMode06(messages) {
  const tests = [];
  for (const m of messages) {
    if (m[0] !== 0x46) continue;
    for (let i = 1; i + 8 < m.length; i += 9) {
      const [mid, tid, uas, vh, vl, nh, nl, xh, xl] = m.slice(i, i + 9);
      const raw = { value: vh * 256 + vl, min: nh * 256 + nl, max: xh * 256 + xl };
      const scale = describeUas(uas);
      const signed = uas >= 0x80;
      const conv = (r) => scale.convert(signed && r > 32767 ? r - 65536 : r);
      const v = signed && raw.value > 32767 ? raw.value - 65536 : raw.value;
      const lo = signed && raw.min > 32767 ? raw.min - 65536 : raw.min;
      const hi = signed && raw.max > 32767 ? raw.max - 65536 : raw.max;
      tests.push({
        mid, tid, uas,
        monitor: MID_NAMES[mid] ?? `Monitor 0x${hex(mid)}`,
        test: TID_NAMES[tid] ?? (tid >= 0x80 ? `Manufacturer test 0x${hex(tid)}` : `Test 0x${hex(tid)}`),
        unit: scale.unit,
        value: conv(raw.value), min: conv(raw.min), max: conv(raw.max),
        pass: v >= lo && v <= hi,
      });
    }
  }
  return tests;
}

export async function readMode06(elm) {
  if (!elm.isCan) return { supported: false, tests: [] };
  const mids = [];
  try {
    for (let base = 0; base <= 0xe0; base += 0x20) {
      if (base && !mids.includes(base)) break;
      const msgs = await elm.query(fmt(6, base), 8000);
      for (const m of msgs) if (m[0] === 0x46 && m[1] === base) mids.push(...parseSupportBitmap(base, m.slice(2, 6)));
    }
  } catch { return { supported: false, tests: [] }; }

  const tests = [];
  for (const mid of [...new Set(mids)]) {
    if (mid % 0x20 === 0) continue; // support bitmaps, not tests
    try { tests.push(...parseMode06(await elm.query(fmt(6, mid), 8000))); } catch { /* skip */ }
  }
  return { supported: true, tests };
}

// Per-cylinder misfire counts from mode 06 (monitors A2-AD).
export function misfireSummary(tests) {
  const cyl = new Map();
  for (const t of tests) {
    if (t.mid < 0xa2 || t.mid > 0xad) continue;
    const n = t.mid - 0xa1;
    const entry = cyl.get(n) ?? { cylinder: n };
    if (t.tid === 0x0b) entry.average = t.value;
    if (t.tid === 0x0c) entry.recent = t.value;
    cyl.set(n, entry);
  }
  return [...cyl.values()].sort((a, b) => a.cylinder - b.cylinder);
}

export async function clearCodes(elm) {
  const r = await elm.send('04', 10000);
  return /44/.test(r.replace(/\s/g, ''));
}

function hex(n) { return n.toString(16).toUpperCase().padStart(2, '0'); }
