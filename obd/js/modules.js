// Talks to the car's other control modules (ABS/stability, airbags, gauges...)
// at their own diagnostic addresses, beyond the engine-only OBD2 standard.
//
// Safety: this file only ever sends READ services. Every request goes through
// request(), which refuses anything not on the allowlist below, so a typo can
// never send a write, reset, actuator test, security unlock or "clear codes".

import { ObdError } from './elm327.js';
import { decodeDtc } from './diagnostics.js';

const READ_ONLY_SERVICES = new Set([
  0x3e, // TesterPresent: "are you there?"
  0x19, // UDS ReadDTCInformation
  0x18, // KWP2000 ReadDiagnosticTroubleCodesByStatus
  0x22, // ReadDataByIdentifier
  0x21, // KWP2000 ReadDataByLocalIdentifier
  0x1a, // KWP2000 ReadEcuIdentification
]);

const NRC = {
  0x10: 'general reject', 0x11: 'service not supported', 0x12: 'sub-function not supported', 0x13: 'wrong message length',
  0x22: 'conditions not correct', 0x31: 'request out of range', 0x33: 'security access denied', 0x78: 'response pending',
  0x7e: 'not supported in this session', 0x7f: 'service not supported in this session',
};

const hex = (bytes) => bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
const fromHex = (s) => s.match(/../g).map((x) => parseInt(x, 16));
const ascii = (bytes) => String.fromCharCode(...bytes).replace(/[^\x20-\x7e]/g, '').trim();

// Standard identification records (ISO 14229 and KWP2000) worth showing.
const IDENT = [
  ['22F190', 'VIN'], ['22F187', 'Part number'], ['22F18C', 'Serial number'], ['22F181', 'Software'], ['22F112', 'Version'],
  ['22F191', 'Hardware number'], ['22F195', 'Software version'], ['1A90', 'VIN'], ['1A87', 'Part number'], ['1A80', 'Identification'],
];

// One request; returns the module's positive reply bytes, or a rejection, or null (no answer).
async function request(io, hexReq, timeoutMs = 2000) {
  const req = fromHex(hexReq);
  if (!READ_ONLY_SERVICES.has(req[0])) throw new Error(`Refusing to send service 0x${hexReq.slice(0, 2)}: not a read-only request`);
  let messages;
  try {
    messages = await io.query(hexReq, timeoutMs);
  } catch (e) {
    if (e instanceof ObdError && (e.code === 'NO DATA' || e.code === 'TIMEOUT')) return null;
    throw e;
  }
  const positive = messages.find((m) => m[0] === req[0] + 0x40);
  if (positive) return { ok: true, bytes: positive };
  const neg = messages.filter((m) => m[0] === 0x7f && m[1] === req[0] && m[2] !== 0x78).pop();
  if (neg) return { ok: false, nrc: neg[2], reason: NRC[neg[2]] ?? `code 0x${hex([neg[2]])}` };
  return messages.length ? { ok: false, reason: 'unexpected reply', bytes: messages[0] } : null;
}

// Point the adapter at one module, run fn, and always put it back on the standard
// OBD address afterwards so live data keeps working.
async function withAddress(elm, io, module, fn) {
  if (module.can29 != null) {
    await io.send('ATSP7').catch(() => {});
    await io.send('ATCP18').catch(() => {}); // default priority anyway; old clones may not know ATCP
    await io.send(`ATSHDA${hex([module.can29])}F1`);
  } else {
    await io.send(`ATSP${(elm.protocol ?? 6).toString(16).toUpperCase()}`).catch(() => {});
    await io.send(`ATSH${module.can11.toString(16).toUpperCase()}`);
  }
  return fn();
}

async function restore(elm, io) {
  const p = elm.protocol ?? 6;
  await io.send(`ATSP${p.toString(16).toUpperCase()}`).catch(() => {});
  if (p === 7 || p === 9) { await io.send('ATCP18').catch(() => {}); await io.send('ATSHDB33F1').catch(() => {}); }
  else await io.send('ATSH7DF').catch(() => {});
}

// UDS: 59 02 <availability mask> then 4 bytes per code (2 code bytes, failure type, status).
export function parseUdsDtcs(bytes) {
  const out = [];
  for (let i = 3; i + 3 < bytes.length; i += 4) {
    const [hi, lo, type, status] = bytes.slice(i, i + 4);
    if (!(status & 0x8d)) continue; // not failed, pending, confirmed or lighting a lamp
    if (!hi && !lo && !type) continue;
    out.push({
      code: decodeDtc(hi, lo),
      failure: type ? hex([type]) : null,
      state: status & 0x01 ? 'active now' : status & 0x08 ? 'stored' : 'pending',
      lamp: !!(status & 0x80),
    });
  }
  return out;
}

// KWP2000: 58 <count> then 3 bytes per code (2 code bytes, status).
export function parseKwpDtcs(bytes) {
  const out = [];
  for (let i = 2; i + 2 < bytes.length && out.length < bytes[1]; i += 3) {
    const [hi, lo, status] = bytes.slice(i, i + 3);
    if (!hi && !lo) continue;
    out.push({ code: decodeDtc(hi, lo), failure: null, state: status & 0x40 ? 'active now' : 'stored', lamp: !!(status & 0x80) });
  }
  return out;
}

async function scanOne(io, module, { onProgress }) {
  const result = { ...module, present: false, ident: [], dtcs: null, dtcProtocol: null, notes: [] };
  // Presence: any answer at all, even "not supported", means something lives at this address.
  const hello = await request(io, '3E00', 1500);
  if (hello) result.present = true;
  for (const [req, label] of IDENT) {
    if (!result.present && req !== '22F190' && req !== '1A90') continue;
    const r = await request(io, req, 1500);
    if (!r) continue;
    result.present = true;
    if (r.ok) {
      const data = r.bytes.slice(req.length / 2);
      const text = ascii(data);
      if (!result.ident.some((x) => x.value === text)) result.ident.push({ label, value: text.length >= 3 ? text : hex(data), raw: hex(data) });
      result.protocol = req.startsWith('22') ? 'UDS' : 'KWP2000';
    }
  }
  if (!result.present) return result;
  onProgress?.(`${module.name}: trouble codes`);
  const uds = await request(io, '1902FF', 3000);
  if (uds?.ok) { result.dtcs = parseUdsDtcs(uds.bytes); result.dtcProtocol = 'UDS'; return result; }
  const kwp = await request(io, '1800FF00', 3000);
  if (kwp?.ok) { result.dtcs = parseKwpDtcs(kwp.bytes); result.dtcProtocol = 'KWP2000'; return result; }
  result.notes.push(`Did not share its trouble codes (${uds?.reason ?? 'no answer'}${kwp?.reason ? ` / ${kwp.reason}` : ''}). This module may need the dealer's own protocol.`);
  return result;
}

// Read identification and trouble codes from every module in the list.
export async function scanModules(elm, modules, { onProgress } = {}) {
  return elm.exclusive(async (io) => {
    const results = [];
    let adapterError = null;
    try {
      for (const module of modules) {
        onProgress?.(module.name);
        try {
          results.push(await withAddress(elm, io, module, () => scanOne(io, module, { onProgress })));
        } catch (e) {
          if (e instanceof ObdError && ['?', 'ERR', 'CAN ERROR', 'BUS ERROR'].includes(e.code)) adapterError = adapterError ?? e.code;
          results.push({ ...module, present: false, ident: [], dtcs: null, notes: [`Error: ${e.code ?? e.message}`] });
        }
      }
    } finally {
      await restore(elm, io);
    }
    return { at: Date.now(), results, adapterError };
  });
}

// Experimental: look for modules at every 29-bit address, then record every data
// record the answering modules will hand out. Read-only. Saved raw so the values
// can be decoded later (e.g. to find transmission fluid temperature).
export async function deepProbe(elm, { onProgress, addresses = range(0x00, 0xff), known = [] } = {}) {
  return elm.exclusive(async (io) => {
    const found = [];
    const records = [];
    try {
      await io.send('ATSP7').catch(() => {});
      await io.send('ATST19').catch(() => {}); // ~100 ms per silent address instead of ~200
      for (const a of addresses) {
        if (a === 0xf1) continue; // that's us
        if (a % 16 === 0) onProgress?.(`Looking for modules: address ${hex([a])} of FF`);
        await io.send(`ATSHDA${hex([a])}F1`);
        const r = await request(io, '3E00', 1000).catch(() => null);
        if (r) found.push(a);
      }
      await io.send('ATST32').catch(() => {});
      const targets = [...new Set([...found])];
      for (const a of targets) {
        const name = known.find((m) => m.can29 === a)?.name ?? `Module ${hex([a])}`;
        await io.send(`ATSHDA${hex([a])}F1`);
        const sweep = [
          ...range(0x00, 0xff).map((x) => `21${hex([x])}`),
          ...range(0xf180, 0xf1a0).map((x) => `22${hex([x >> 8, x & 255])}`),
          ...range(0x0100, 0x01ff).map((x) => `22${hex([x >> 8, x & 255])}`),
        ];
        let misses = 0;
        const unsupported = new Set();
        for (let i = 0; i < sweep.length; i++) {
          const service = sweep[i].slice(0, 2);
          if (unsupported.has(service)) continue;
          if (i % 32 === 0) onProgress?.(`${name}: reading data records ${i}/${sweep.length}`);
          const r = await request(io, sweep[i], 800).catch(() => null);
          if (r?.ok) { records.push({ address: hex([a]), module: name, request: sweep[i], reply: hex(r.bytes) }); misses = 0; }
          else if (r?.nrc === 0x11) unsupported.add(service); // the module doesn't have this service at all
          else if (!r && ++misses > 40) break; // module went quiet; don't wait out the whole list
        }
      }
    } finally {
      await io.send('ATST32').catch(() => {});
      await restore(elm, io);
    }
    return { at: Date.now(), found: found.map((a) => hex([a])), records };
  });
}

function range(a, b) { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; }
