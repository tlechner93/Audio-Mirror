// A pretend car behind a pretend ELM327, speaking the same text protocol as the
// real adapter. Used for the demo mode and the automated tests.
//
// The simulated car has a few realistic faults so every part of the report has
// something to show: a slightly lean bank 1 (stored P0171), an occasional
// cylinder 2 misfire (pending P0302), and a tired catalytic converter.

const ACCORD_SUPPORTED = [
  0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x15,
  0x1c, 0x1f, 0x21, 0x2e, 0x2f, 0x30, 0x31, 0x33, 0x34, 0x3c, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4c,
];

const SUPPORTED = [
  0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x14, 0x15,
  0x1c, 0x1f, 0x21, 0x2f, 0x30, 0x31, 0x33, 0x3c, 0x42, 0x44, 0x46, 0x49, 0x4c, 0x4d, 0x4e, 0x51,
];

// Speed targets in km/h, each held for [seconds]; the loop repeats.
const PROFILE = [
  [0, 25], [45, 30], [45, 25], [0, 15], [70, 30], [95, 60], [100, 40], [60, 20], [0, 20], [50, 30], [30, 20], [0, 30],
];

export class SimulatedCar {
  constructor({ now = () => Date.now(), driveSeconds = 360, warmupScale = 1, seed = 1, model = 'demo' } = {}) {
    // model 'accord2008': a 2008 Honda Accord 2.4 with a wideband upstream sensor and
    // other modules (stability control with a stored code, airbags, gauges) to scan.
    this.model = model;
    this.supported = model === 'accord2008' ? ACCORD_SUPPORTED : SUPPORTED;
    this.vin = model === 'accord2008' ? '1HGCP26388A012345' : '1HGCM82633A004352';
    this.now = now;
    this.start = now();
    this.driveSeconds = driveSeconds;
    this.warmupScale = warmupScale;
    this.rand = mulberry32(seed);
    this.lastT = 0;
    this.speed = 0;
    this.coolant = 18;
    this.cleared = false;
  }

  // Advance physics to the current time.
  step() {
    const t = (this.now() - this.start) / 1000;
    const dt = Math.max(0, Math.min(2, t - this.lastT));
    this.lastT = t;
    this.t = t;
    this.engineOn = t >= 3 && t < this.driveSeconds;
    let target = 0;
    if (this.engineOn) {
      const loop = PROFILE.reduce((s, [, d]) => s + d, 0);
      let x = (t - 3) % loop;
      for (const [v, d] of PROFILE) { if (x < d) { target = v; break; } x -= d; }
    }
    const minAccel = target === 0 && this.speed > 50 ? -4.5 : -3.2; // one hard stop per loop
    const accel = Math.max(minAccel, Math.min(2.4, (target - this.speed) / 3.6 / 2)); // m/s²
    this.accel = accel;
    this.speed = Math.max(0, this.speed + accel * 3.6 * dt);
    if (this.engineOn) this.coolant = Math.min(91 + Math.sin(t / 40) * 2, this.coolant + dt * 0.25 * this.warmupScale);
    else this.coolant = Math.max(18, this.coolant - dt * 0.02);
    const gear = this.speed < 18 ? 1 : this.speed < 35 ? 2 : this.speed < 55 ? 3 : this.speed < 75 ? 4 : 5;
    const ratios = [0, 110, 66, 46, 33, 25];
    this.rpm = !this.engineOn ? 0 : this.speed < 3 ? 760 + this.rand() * 30 : Math.max(900, this.speed * ratios[gear] + accel * 250);
    this.throttle = !this.engineOn ? 0 : this.speed < 3 ? 14 : Math.max(12, 18 + accel * 14 + this.speed / 8);
    this.load = !this.engineOn ? 0 : Math.max(18, Math.min(95, 20 + accel * 18 + this.speed / 4));
    // 2.0 L engine: air mass = displacement × revs × air density × load.
    this.maf = !this.engineOn ? 0 : 2.0 * (this.rpm / 120) * 1.18 * (this.load / 100);
    this.map = !this.engineOn ? 101 : Math.min(100, 28 + this.load * 0.75);
    this.closedLoop = this.engineOn && this.coolant > 45;
    // Lean bank: long-term trim creeps up, more at idle (vacuum-leak signature).
    this.ltft = this.closedLoop ? (this.speed < 3 ? 14 : 8) : 0;
    this.stft = this.closedLoop ? Math.sin(t * 5) * 4 + (this.rand() - 0.5) * 3 + 2 : 0;
    this.o2up = this.closedLoop ? (Math.sin(t * Math.PI * 0.6) > 0 ? 0.78 : 0.14) + (this.rand() - 0.5) * 0.06 : 0.45;
    // A worn catalyst lets the downstream sensor follow the upstream one.
    this.o2down = this.closedLoop ? 0.6 + (this.o2up - 0.45) * 0.55 + (this.rand() - 0.5) * 0.03 : 0.45;
    this.voltage = this.engineOn ? 14.15 + (this.rand() - 0.5) * 0.12 : 12.45;
    return this;
  }

  pidBytes(pid) {
    const s = this.step();
    const b1 = (v) => [clamp(Math.round(v))];
    const b2 = (v) => { const n = clamp(Math.round(v), 0, 65535); return [n >> 8, n & 255]; };
    switch (pid) {
      case 0x01: return this.cleared ? [0x00, 0x07, 0x65, 0x65] : [0x82, 0x07, 0x65, 0x04];
      case 0x03: return [s.engineOn ? (s.closedLoop ? 2 : 1) : 0, 0];
      case 0x04: return b1((s.load * 255) / 100);
      case 0x05: return b1(s.coolant + 40);
      case 0x06: return b1(s.stft * 1.28 + 128);
      case 0x07: return b1(s.ltft * 1.28 + 128);
      case 0x0b: return b1(s.map);
      case 0x0c: return b2(s.rpm * 4);
      case 0x0d: return b1(s.speed);
      case 0x0e: return b1((s.engineOn ? 12 + s.speed / 10 : 0) * 2 + 128);
      case 0x0f: return b1(24 + 40);
      case 0x10: return b2(s.maf * 100);
      case 0x11: return b1((s.throttle * 255) / 100);
      case 0x14: return [clamp(Math.round(s.o2up * 200)), 0xff];
      case 0x15: return [clamp(Math.round(s.o2down * 200)), 0xff];
      case 0x13: return [0x03];
      case 0x34: { const lam = s.closedLoop ? 1 + (s.o2up > 0.45 ? -0.012 : 0.012) + (this.rand() - 0.5) * 0.01 : 1.1; const n = Math.round(lam * 32768); return [n >> 8, n & 255, 0x80, 0x00]; }
      case 0x2e: return b1(s.closedLoop ? 30 * 2.55 : 0);
      case 0x41: return [0x00, 0x07, 0x65, 0x21];
      case 0x43: return b2(s.load * 255 / 100);
      case 0x45: return b1((s.throttle - 10) * 2.55);
      case 0x47: return b1((s.throttle + 20) * 2.55);
      case 0x4a: return b1((s.throttle * 0.7 * 255) / 100);
      case 0x1c: return [1];
      case 0x1f: return b2(s.engineOn ? s.t - 3 : 0);
      case 0x21: return b2(this.cleared ? 0 : 37);
      case 0x2f: return b1((61 - s.t / 600) * 2.55);
      case 0x30: return b1(this.cleared ? 0 : 12);
      case 0x31: return b2(this.cleared ? 0 : 412);
      case 0x33: return b1(100);
      case 0x3c: return b2((s.engineOn ? 380 + s.load * 3 : 60) * 10 + 400);
      case 0x42: return b2(s.voltage * 1000);
      case 0x44: return b2(32768);
      case 0x46: return b1(21 + 40);
      case 0x49: return b1((s.throttle * 1.4 * 255) / 100);
      case 0x4c: return b1((s.throttle * 255) / 100);
      case 0x4d: return b2(this.cleared ? 0 : 58);
      case 0x4e: return b2(this.cleared ? 0 : 1440);
      case 0x51: return [1];
      default: return null;
    }
  }
}

export class SimulatorTransport {
  constructor(options = {}) {
    this.car = new SimulatedCar(options);
    this.latency = options.latency ?? 25;
    this.label = 'Demo car (simulated)';
    this.echo = true;
    this.spaces = true;
    this.dataCbs = [];
    this.dcCbs = [];
    this.searched = false;
    this.proto = 6;
    this.header = '7DF';
  }

  onData(cb) { this.dataCbs.push(cb); }
  onDisconnect(cb) { this.dcCbs.push(cb); }
  async connect() {}
  async disconnect() { for (const cb of this.dcCbs) cb(); }

  async write(text) {
    const cmd = text.replace(/\r/g, '').trim().toUpperCase();
    const reply = this.respond(cmd.replace(/\s+/g, ''));
    const out = (this.echo ? cmd + '\r' : '') + reply + '\r\r>';
    const deliver = () => { for (const cb of this.dataCbs) cb(out); };
    if (this.latency) setTimeout(deliver, this.latency); else queueMicrotask(deliver);
  }

  hex(bytes) { return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(this.spaces ? ' ' : ''); }

  // ISO-TP style multi-frame reply, as an ELM327 prints it with headers off.
  multi(bytes) {
    if (bytes.length <= 7) return this.hex(bytes);
    const lines = [bytes.length.toString(16).toUpperCase().padStart(3, '0')];
    lines.push(`0: ${this.hex(bytes.slice(0, 6))}`);
    for (let i = 6, n = 1; i < bytes.length; i += 7, n++) {
      const chunk = bytes.slice(i, i + 7);
      while (chunk.length < 7) chunk.push(0);
      lines.push(`${(n % 16).toString(16).toUpperCase()}: ${this.hex(chunk)}`);
    }
    return lines.join('\r').replace(/: /g, this.spaces ? ': ' : ':');
  }

  respond(cmd) {
    const car = this.car;
    if (cmd === 'ATZ') { this.echo = true; this.spaces = true; return '\r\rELM327 v1.5'; }
    if (cmd === 'ATE0') { this.echo = false; return 'OK'; }
    if (cmd === 'ATS0') { this.spaces = false; return 'OK'; }
    if (cmd === 'ATS1') { this.spaces = true; return 'OK'; }
    if (cmd === 'ATI') return 'ELM327 v1.5';
    if (cmd === 'AT@1') return 'OBDII to RS232 Interpreter';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd === 'ATDP') return 'AUTO, ISO 15765-4 (CAN 11/500)';
    if (cmd === 'ATRV') { car.step(); return `${car.voltage.toFixed(1)}V`; }
    if (cmd.startsWith('ATSP')) { this.proto = parseInt(cmd.slice(4), 16) || 6; if (this.proto !== 7) this.header = '7DF'; return 'OK'; }
    if (cmd.startsWith('ATSH')) { this.header = cmd.slice(4); return 'OK'; }
    if (this.proto === 7 && !cmd.startsWith('AT')) return this.moduleReply(cmd);
    if (cmd.startsWith('AT')) return 'OK';

    const mode = parseInt(cmd.slice(0, 2), 16);
    const arg = cmd.slice(2).replace(/1$/, (m) => (cmd.length === 5 ? '' : m));
    const search = this.searched ? '' : 'SEARCHING...\r';
    this.searched = true;

    if (mode === 0x01) {
      const pid = parseInt(arg.slice(0, 2), 16);
      if (pid % 0x20 === 0) {
        const bits = bitmap(car.supported, pid);
        return bits ? search + this.hex([0x41, pid, ...bits]) : 'NO DATA';
      }
      const bytes = car.pidBytes(pid);
      return bytes ? this.hex([0x41, pid, ...bytes]) : 'NO DATA';
    }
    if (mode === 0x02) {
      const pid = parseInt(arg.slice(0, 2), 16);
      if (car.cleared) return 'NO DATA';
      if (pid === 0x02) return this.hex([0x42, 0x02, 0x00, 0x01, 0x71]);
      if (pid === 0x00) return this.hex([0x42, 0x00, 0x00, ...bitmap([0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0f, 0x11], 0)]);
      const frozen = { 0x03: [2, 0], 0x04: [92], 0x05: [131], 0x06: [146], 0x07: [150], 0x0b: [34], 0x0c: [0x0b, 0xe0], 0x0d: [0], 0x0f: [66], 0x11: [36] }[pid];
      return frozen ? this.hex([0x42, pid, 0x00, ...frozen]) : 'NO DATA';
    }
    if (mode === 0x03) return car.cleared ? this.hex([0x43, 0]) : this.hex([0x43, 1, 0x01, 0x71]);
    if (mode === 0x07) return car.cleared ? this.hex([0x47, 0]) : this.hex([0x47, 1, 0x03, 0x02]);
    if (mode === 0x0a) return this.hex([0x4a, 0]);
    if (mode === 0x04) { car.cleared = true; return '44'; }
    if (mode === 0x09) {
      const pid = parseInt(arg.slice(0, 2), 16);
      if (pid === 0x02) return this.multi([0x49, 0x02, 0x01, ...ascii(car.vin)]);
      if (pid === 0x0a) return this.multi([0x49, 0x0a, 0x01, ...ascii('ECM-EngineControl'), 0, 0, 0]);
      if (pid === 0x04) return this.multi([0x49, 0x04, 0x01, ...ascii('37805RAAA620'), 0, 0, 0, 0]);
      return 'NO DATA';
    }
    if (mode === 0x06) {
      const mid = parseInt(arg.slice(0, 2), 16);
      const tests = mode06Tests(car);
      if (mid % 0x20 === 0) {
        const bits = bitmap([...new Set(tests.map((t) => t[0]))], mid);
        return bits ? this.hex([0x46, mid, ...bits]) : 'NO DATA';
      }
      const rows = tests.filter((t) => t[0] === mid);
      if (!rows.length) return 'NO DATA';
      const bytes = [0x46];
      for (const [m, tid, uas, v, lo, hi] of rows) bytes.push(m, tid, uas, v >> 8, v & 255, lo >> 8, lo & 255, hi >> 8, hi & 255);
      return this.multi(bytes);
    }
    if (this.header !== '7DF') return 'NO DATA'; // enhanced requests to the engine computer: not simulated
    return '?';
  }

  // Other modules on a simulated 2008 Accord, at Honda's 29-bit addresses 18DAxxF1.
  moduleReply(cmd) {
    if (this.car.model !== 'accord2008') return 'NO DATA';
    const addr = this.header.replace(/^18/, '').slice(2, 4);
    const id = (s) => [...s].map((c) => c.charCodeAt(0));
    const modules = {
      28: { // stability control / ABS: speaks UDS, has a stored wheel-speed-sensor code
        '3E00': [0x7e, 0x00], '22F190': [0x7f, 0x22, 0x31], '22F112': [0x62, 0xf1, 0x12, ...id('57114-TA0-A030')],
        '1902FF': [0x59, 0x02, 0xff, 0x40, 0x35, 0x00, 0x08, 0x00, 0x00, 0x00, 0x50],
        '220101': [0x62, 0x01, 0x01, 0x00, 0x48, 0x00, 0x49],
      },
      53: { // airbags: KWP2000 only, no codes
        '3E00': [0x7e, 0x00], '1902FF': [0x7f, 0x19, 0x11], '1800FF00': [0x58, 0x00], '1A90': [0x5a, 0x90, ...id(this.car.vin)],
        '1A87': [0x5a, 0x87, ...id('77960-TA0-A810')], '2101': [0x61, 0x01, 0x12, 0x34],
      },
      60: { '3E00': [0x7e, 0x00], '22F190': [0x62, 0xf1, 0x90, ...id(this.car.vin)], '1902FF': [0x59, 0x02, 0xff] },
    }[addr];
    if (!modules) return 'NO DATA';
    const reply = modules[cmd];
    if (reply) return this.multi([...reply]);
    return this.hex([0x7f, parseInt(cmd.slice(0, 2), 16), cmd.startsWith('21') || cmd.startsWith('22') ? 0x31 : 0x11]);
  }
}

function mode06Tests(car) {
  const c = car.cleared;
  // [MID, TID, UASID, value, min, max]
  return [
    [0x01, 0x01, 0x0b, 450, 0, 500], [0x01, 0x05, 0x10, 72, 0, 160], [0x01, 0x06, 0x10, 64, 0, 160],
    [0x02, 0x07, 0x0b, 180, 0, 400], [0x02, 0x08, 0x0b, 760, 600, 1275],
    [0x21, 0x80, 0x24, 58, 0, 70], // catalyst: close to its limit
    [0x39, 0x80, 0x24, 12, 0, 40], [0x3c, 0x80, 0x24, 9, 0, 40],
    [0x41, 0x81, 0x14, 6, 2, 15],
    [0x81, 0x80, 0x2f, 1100, 0, 2500],
    [0xa1, 0x80, 0x24, c ? 0 : 17, 0, 65535],
    [0xa2, 0x0b, 0x24, c ? 0 : 1, 0, 65535], [0xa2, 0x0c, 0x24, 0, 0, 65535],
    [0xa3, 0x0b, 0x24, c ? 0 : 34, 0, 65535], [0xa3, 0x0c, 0x24, c ? 0 : 41, 0, 65535],
    [0xa4, 0x0b, 0x24, 0, 0, 65535], [0xa4, 0x0c, 0x24, 0, 0, 65535],
    [0xa5, 0x0b, 0x24, c ? 0 : 2, 0, 65535], [0xa5, 0x0c, 0x24, 0, 0, 65535],
  ];
}

function bitmap(pids, base) {
  const bytes = [0, 0, 0, 0];
  let any = false;
  for (const p of [...pids, ...pids.filter((x) => x > base + 0x20).map(() => base + 0x20)]) {
    const i = p - base - 1;
    if (i < 0 || i >= 32) continue;
    bytes[i >> 3] |= 0x80 >> (i & 7);
    any = true;
  }
  return any || base === 0 ? bytes : null;
}

const ascii = (s) => [...s].map((ch) => ch.charCodeAt(0));
const clamp = (v, lo = 0, hi = 255) => Math.max(lo, Math.min(hi, v));

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
