// ELM327 command session and response parsing.
// The adapter speaks text: we send "010C\r", it answers lines of hex and ends with '>'.

import { parseSupportBitmap, decodePid } from './pids.js';

const ERROR_TOKENS = [
  'NO DATA', 'UNABLE TO CONNECT', 'CAN ERROR', 'BUS ERROR', 'BUS BUSY', 'STOPPED',
  'BUFFER FULL', 'DATA ERROR', 'FB ERROR', 'LV RESET', 'ACT ALERT', 'ERR', '?',
];

export class ObdError extends Error {
  constructor(code, raw) {
    super(code);
    this.code = code;
    this.raw = raw;
  }
}

// Turn the adapter's text reply into one byte array per ECU message.
// Handles spaces on or off, "SEARCHING...", and ISO-TP multi-frame replies:
//   014            <- total byte count (hex)
//   0: 49 02 01 31 47 31
//   1: 4A 43 35 34 34 34 52
export function parseResponse(raw) {
  const lines = raw
    .replace(/>/g, '')
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l && !/^SEARCHING/i.test(l) && !/BUS INIT/i.test(l));

  const messages = [];
  let multi = null;
  let error = null;

  for (const line of lines) {
    const upper = line.toUpperCase();
    const err = ERROR_TOKENS.find((t) => upper === t || upper.startsWith(t + ' ') || upper.includes(t + ':') || (t.length > 3 && upper.includes(t)));
    if (err) { error = error ?? err; continue; }

    const compact = upper.replace(/\s+/g, '');
    if (/^[0-9A-F]{3}$/.test(compact)) {
      multi = { length: parseInt(compact, 16), bytes: [] };
      messages.push(multi);
      continue;
    }
    const frame = /^([0-9A-F]):(.*)$/.exec(compact);
    if (frame && multi) {
      multi.bytes.push(...hexToBytes(frame[2]));
      continue;
    }
    if (!/^[0-9A-F]+$/.test(compact) || compact.length % 2) continue;
    multi = null;
    messages.push({ bytes: hexToBytes(compact) });
  }

  const out = messages.map((m) => (m.length ? m.bytes.slice(0, m.length) : m.bytes)).filter((b) => b.length);
  if (!out.length && error) throw new ObdError(error, raw);
  return out;
}

export function hexToBytes(hex) {
  const out = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

export const PROTOCOLS = {
  1: 'SAE J1850 PWM', 2: 'SAE J1850 VPW', 3: 'ISO 9141-2', 4: 'ISO 14230-4 KWP (5 baud init)',
  5: 'ISO 14230-4 KWP (fast init)', 6: 'ISO 15765-4 CAN (11 bit, 500 kbaud)',
  7: 'ISO 15765-4 CAN (29 bit, 500 kbaud)', 8: 'ISO 15765-4 CAN (11 bit, 250 kbaud)',
  9: 'ISO 15765-4 CAN (29 bit, 250 kbaud)', 10: 'SAE J1939 CAN', 11: 'User1 CAN', 12: 'User2 CAN',
};

// Wraps a transport with a command queue: one command in flight at a time.
export class Elm327 {
  constructor(transport, { log = () => {}, timeoutMs = 6000 } = {}) {
    this.transport = transport;
    this.log = log;
    this.timeoutMs = timeoutMs;
    this.buffer = '';
    this.pending = null;
    this.queue = Promise.resolve();
    this.protocol = null;
    this.isCan = false;
    this.version = '';
    this.supported = new Set();
    transport.onData((text) => this.#onData(text));
  }

  #onData(text) {
    this.buffer += text;
    const end = this.buffer.indexOf('>');
    if (end === -1 || !this.pending) return;
    const reply = this.buffer.slice(0, end);
    this.buffer = this.buffer.slice(end + 1);
    const { resolve, timer } = this.pending;
    this.pending = null;
    clearTimeout(timer);
    resolve(reply);
  }

  // Send a raw command and return the raw text reply (without the prompt).
  send(cmd, timeoutMs = this.timeoutMs) {
    return this.#enqueue(() => this.#transact(cmd, timeoutMs));
  }

  // Run several commands with nothing else in between (e.g. while the adapter is
  // switched to another module's address). Other callers wait until fn finishes.
  exclusive(fn) {
    const io = {
      send: (cmd, timeoutMs = this.timeoutMs) => this.#transact(cmd, timeoutMs),
      query: async (cmd, timeoutMs = this.timeoutMs) => parseResponse(await this.#transact(cmd, timeoutMs)),
    };
    return this.#enqueue(() => fn(io));
  }

  #enqueue(run) {
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  #transact(cmd, timeoutMs) {
    return new Promise((resolve, reject) => {
      this.buffer = '';
      const timer = setTimeout(() => {
        this.pending = null;
        this.log('timeout', cmd);
        reject(new ObdError('TIMEOUT', ''));
      }, timeoutMs);
      this.pending = { resolve: (r) => { this.log('rx', `${cmd} → ${r.replace(/[\r\n]+/g, ' | ').trim()}`); resolve(stripEcho(r, cmd)); }, timer };
      this.log('tx', cmd);
      this.transport.write(cmd + '\r').catch((e) => { clearTimeout(timer); this.pending = null; reject(e); });
    });
  }

  async query(cmd, timeoutMs) {
    return parseResponse(await this.send(cmd, timeoutMs));
  }

  async init(onStep = () => {}) {
    onStep('Resetting adapter');
    const reset = await this.send('ATZ', 8000).catch(() => '');
    this.version = (reset.match(/ELM327\s*v?[\d.]+\w*/i) || [reset.trim()])[0];
    for (const cmd of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) {
      await this.send(cmd).catch(() => {});
    }
    // Ask the adapter for its identity; clones often answer with only part of this.
    this.deviceId = (await this.send('AT@1').catch(() => '')).trim();
    onStep('Searching for car protocol (can take ~15 s)');
    await this.send('ATSP0');
    const first = await this.query('0100', 20000);
    const dpn = (await this.send('ATDPN')).trim().replace(/^A/, '');
    this.protocol = parseInt(dpn, 16) || null;
    this.isCan = this.protocol >= 6;
    onStep('Reading supported sensors');
    await this.#loadSupported(first);
    return { version: this.version, protocol: this.protocol, protocolName: PROTOCOLS[this.protocol] ?? 'Unknown', supported: [...this.supported] };
  }

  async #loadSupported(first) {
    let messages = first;
    for (let base = 0x00; base <= 0xc0; base += 0x20) {
      if (base > 0) {
        if (!this.supported.has(base)) break;
        messages = await this.query(fmt(1, base)).catch(() => []);
      }
      for (const m of messages) {
        if (m[0] === 0x41 && m[1] === base) parseSupportBitmap(base, m.slice(2, 6)).forEach((p) => this.supported.add(p));
      }
    }
  }

  // Read a mode 01 PID. Returns the decoded value or undefined.
  async readPid(pid) {
    // On CAN, the trailing "1" tells the adapter to stop after one reply: much faster.
    const cmd = fmt(1, pid) + (this.isCan ? '1' : '');
    const messages = await this.query(cmd);
    const m = messages.find((x) => x[0] === 0x41 && x[1] === pid);
    return m ? decodePid(pid, m.slice(2)) : undefined;
  }

  async readVoltage() {
    const r = await this.send('ATRV').catch(() => '');
    const v = parseFloat(r.replace(/[^\d.]/g, ''));
    return Number.isFinite(v) ? v : undefined;
  }
}

function stripEcho(reply, cmd) {
  const trimmed = reply.replace(/^\s+/, '');
  return trimmed.toUpperCase().startsWith(cmd.toUpperCase()) ? trimmed.slice(cmd.length) : trimmed;
}

export function fmt(mode, ...bytes) {
  return [mode, ...bytes].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}
