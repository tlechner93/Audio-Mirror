import { BluetoothLe, isNative } from './native.js';

// Ways to reach an ELM327 adapter. Each transport exposes the same small interface:
//   connect(), write(text), onData(cb), onDisconnect(cb), disconnect(), label

// GATT services that cheap BLE OBD adapters use for their serial bridge.
// A browser may only open services listed up front, so this list is generous.
export const BLE_SERVICES = [
  0xfff0, 0xffe0, 0x18f0, 0xffb0, 0xfee7, 0xae00, 0xae30, 0xfff1, 0xffe5, 0xbeef,
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Vgate iCar Pro
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip transparent UART
];

const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

export const support = {
  native: isNative,
  ble: isNative || (typeof navigator !== 'undefined' && !!navigator.bluetooth),
  serial: !isNative && typeof navigator !== 'undefined' && !!navigator.serial,
};

class Base {
  constructor() { this.dataCbs = []; this.dcCbs = []; this.decoder = new TextDecoder(); }
  onData(cb) { this.dataCbs.push(cb); }
  onDisconnect(cb) { this.dcCbs.push(cb); }
  emit(text) { for (const cb of this.dataCbs) cb(text); }
  emitDisconnect() { for (const cb of this.dcCbs) cb(); }
}

export class BleTransport extends Base {
  constructor({ log = () => {}, extraServices = [], device = null } = {}) {
    super();
    this.log = log;
    this.extraServices = extraServices.filter(Boolean);
    this.device = device;
    this.label = 'Bluetooth LE';
  }

  async connect() {
    if (!this.device) {
      this.device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [...BLE_SERVICES, ...this.extraServices],
      });
    }
    this.label = this.device.name || 'Bluetooth LE adapter';
    this.device.addEventListener('gattserverdisconnected', () => this.emitDisconnect());
    const server = await this.device.gatt.connect();
    const services = await server.getPrimaryServices();
    this.log('info', `Found ${services.length} service(s) on ${this.label}`);

    // Find a service with both a notify characteristic (adapter → phone)
    // and a write characteristic (phone → adapter).
    for (const service of services) {
      let chars = [];
      try { chars = await service.getCharacteristics(); } catch { continue; }
      for (const c of chars) {
        const p = c.properties;
        const flags = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((k) => p[k]).join(', ');
        this.log('info', `  service ${service.uuid} · characteristic ${c.uuid} [${flags}]`);
      }
      const rx = chars.find((c) => c.properties.notify || c.properties.indicate);
      const tx = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (rx && tx) {
        this.rx = rx;
        this.tx = tx;
        this.serviceUuid = service.uuid;
        break;
      }
    }
    if (!this.rx) {
      throw new Error('This adapter does not expose a serial channel the app recognises. Open the log and share the service list so support can be added.');
    }
    this.log('info', `Using ${this.serviceUuid}: notify ${this.rx.uuid}, write ${this.tx.uuid}`);
    this.rx.addEventListener('characteristicvaluechanged', (e) => {
      this.emit(this.decoder.decode(e.target.value, { stream: true }));
    });
    await this.rx.startNotifications();
  }

  async write(text) {
    const data = new TextEncoder().encode(text);
    // Small adapters accept 20 bytes per BLE packet.
    for (let i = 0; i < data.length; i += 20) {
      const chunk = data.slice(i, i + 20);
      if (this.tx.properties.writeWithoutResponse && this.tx.writeValueWithoutResponse) await this.tx.writeValueWithoutResponse(chunk);
      else if (this.tx.writeValueWithResponse) await this.tx.writeValueWithResponse(chunk);
      else await this.tx.writeValue(chunk);
    }
  }

  async disconnect() {
    try { this.device?.gatt?.disconnect(); } catch { /* already gone */ }
  }
}

// Classic Bluetooth (SPP) adapters, through Chrome's Web Serial API where available.
export class SerialTransport extends Base {
  constructor({ log = () => {} } = {}) { super(); this.log = log; this.label = 'Bluetooth serial'; }

  async connect() {
    this.port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID], filters: [{ bluetoothServiceClassId: SPP_UUID }] });
    await this.port.open({ baudRate: 38400 });
    this.writer = this.port.writable.getWriter();
    this.reading = this.#readLoop();
  }

  async #readLoop() {
    try {
      this.reader = this.port.readable.getReader();
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.emit(this.decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      this.log('error', `Serial read stopped: ${e.message}`);
    } finally {
      this.emitDisconnect();
    }
  }

  async write(text) { await this.writer.write(new TextEncoder().encode(text)); }

  async disconnect() {
    try { await this.reader?.cancel(); } catch { /* ignore */ }
    try { this.writer?.releaseLock(); await this.port?.close(); } catch { /* ignore */ }
  }
}

// Remembered BLE adapters (Chrome lets a site reconnect without the picker).
export async function rememberedBleDevices() {
  if (!navigator.bluetooth?.getDevices) return [];
  try { return await navigator.bluetooth.getDevices(); } catch { return []; }
}

// The installed Android app: Bluetooth through the native plugin.
// Values cross the bridge as hex strings.
const fullUuid = (u) => (typeof u === 'number' ? `0000${u.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb` : String(u).toLowerCase());
const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => {
  const clean = String(hex ?? '').replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
};

let bleReady = null;
export function initNativeBle() {
  bleReady ??= BluetoothLe.initialize({ androidNeverForLocation: true }).catch((e) => { bleReady = null; throw e; });
  return bleReady;
}

export class NativeBleTransport extends Base {
  constructor({ log = () => {}, deviceId = null, name = null } = {}) {
    super();
    this.log = log;
    this.deviceId = deviceId;
    this.label = name || 'Bluetooth adapter';
    this.listeners = [];
  }

  get device() { return this.deviceId ? { id: this.deviceId, name: this.label } : null; }

  async connect() {
    await initNativeBle();
    const enabled = await BluetoothLe.isEnabled().then((r) => r.value).catch(() => true);
    if (!enabled) {
      await BluetoothLe.requestEnable().catch(() => {});
    }
    if (!this.deviceId) {
      // Native picker that lists nearby Bluetooth LE devices.
      const dev = await BluetoothLe.requestDevice({});
      this.deviceId = dev.deviceId;
      this.label = dev.name || this.label;
    }
    this.listeners.push(await BluetoothLe.addListener(`disconnected|${this.deviceId}`, () => this.emitDisconnect()));
    await BluetoothLe.connect({ deviceId: this.deviceId, timeout: 12000 });
    const { services } = await BluetoothLe.getServices({ deviceId: this.deviceId });
    this.log('info', `Found ${services.length} service(s) on ${this.label}`);
    const known = new Set([...BLE_SERVICES].map(fullUuid));
    // Try the known OBD serial services first, then anything else.
    services.sort((a, b) => Number(known.has(b.uuid.toLowerCase())) - Number(known.has(a.uuid.toLowerCase())));
    for (const svc of services) {
      for (const c of svc.characteristics) {
        const flags = Object.entries(c.properties).filter(([, v]) => v).map(([k]) => k).join(', ');
        this.log('info', `  service ${svc.uuid} · characteristic ${c.uuid} [${flags}]`);
      }
      // Skip the standard GAP/GATT/device-info services.
      if (/^0000(1800|1801|180a)-/.test(svc.uuid)) continue;
      const rx = svc.characteristics.find((c) => c.properties.notify || c.properties.indicate);
      const tx = svc.characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (rx && tx && !this.rx) { this.service = svc.uuid; this.rx = rx; this.tx = tx; }
    }
    if (!this.rx) {
      throw new Error('This adapter does not expose a serial channel the app recognises. Copy the log and send it over so support can be added.');
    }
    this.log('info', `Using ${this.service}: notify ${this.rx.uuid}, write ${this.tx.uuid}`);
    const decoder = new TextDecoder();
    const key = `notification|${this.deviceId}|${this.service}|${this.rx.uuid}`;
    this.listeners.push(await BluetoothLe.addListener(key, (ev) => this.emit(decoder.decode(fromHex(ev?.value), { stream: true }))));
    await BluetoothLe.startNotifications({ deviceId: this.deviceId, service: this.service, characteristic: this.rx.uuid });
  }

  async write(text) {
    const data = new TextEncoder().encode(text);
    const noResponse = this.tx.properties.writeWithoutResponse;
    for (let i = 0; i < data.length; i += 20) {
      const args = { deviceId: this.deviceId, service: this.service, characteristic: this.tx.uuid, value: toHex(data.slice(i, i + 20)) };
      await (noResponse ? BluetoothLe.writeWithoutResponse(args) : BluetoothLe.write(args));
    }
  }

  async disconnect() {
    try { await BluetoothLe.disconnect({ deviceId: this.deviceId }); } catch { /* already gone */ }
    for (const l of this.listeners.splice(0)) l.remove?.();
  }
}
