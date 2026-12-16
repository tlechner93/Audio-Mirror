// Mode 01 (current data) PID definitions and decoders, per SAE J1979.
// Every value is decoded to metric units; the UI converts for display.

const pct = (a) => (a * 100) / 255;
const trim = (a) => (a - 128) * (100 / 128);
const temp = (a) => a - 40;
const u16 = (a, b) => a * 256 + b;

const FUEL_SYSTEM_STATUS = {
  0: 'Off',
  1: 'Open loop (warming up)',
  2: 'Closed loop',
  4: 'Open loop (load or decel)',
  8: 'Open loop (system fault)',
  16: 'Closed loop (feedback fault)',
};

const FUEL_TYPES = {
  1: 'Gasoline', 2: 'Methanol', 3: 'Ethanol', 4: 'Diesel', 5: 'LPG', 6: 'CNG',
  7: 'Propane', 8: 'Electric', 9: 'Bifuel gasoline', 10: 'Bifuel methanol',
  11: 'Bifuel ethanol', 12: 'Bifuel LPG', 13: 'Bifuel CNG', 14: 'Bifuel propane',
  15: 'Bifuel electric', 16: 'Bifuel electric/combustion', 17: 'Hybrid gasoline',
  18: 'Hybrid ethanol', 19: 'Hybrid diesel', 20: 'Hybrid electric',
  21: 'Hybrid electric/combustion', 22: 'Hybrid regenerative', 23: 'Bifuel diesel',
};

const OBD_STANDARDS = {
  1: 'OBD-II (CARB)', 2: 'OBD (EPA)', 3: 'OBD and OBD-II', 4: 'OBD-I', 5: 'Not OBD compliant',
  6: 'EOBD (Europe)', 7: 'EOBD and OBD-II', 8: 'EOBD and OBD', 9: 'EOBD, OBD and OBD-II',
  10: 'JOBD (Japan)', 11: 'JOBD and OBD-II', 12: 'JOBD and EOBD', 13: 'JOBD, EOBD and OBD-II',
  17: 'EMD', 18: 'EMD+', 19: 'HD OBD-C', 20: 'HD OBD', 21: 'WWH OBD', 23: 'HD EOBD-I',
  24: 'HD EOBD-I N', 25: 'HD EOBD-II', 26: 'HD EOBD-II N', 28: 'OBDBr-1', 29: 'OBDBr-2',
  30: 'KOBD', 31: 'IOBD I', 32: 'IOBD II', 33: 'HD EOBD-VI',
};

// key: short id used in samples and reports.
export const PIDS = {
  0x01: { key: 'monitor', name: 'Monitor status since codes cleared', bytes: 4, decode: (a, b, c, d) => decodeMonitorStatus(a, b, c, d) },
  0x03: { key: 'fuelSys', name: 'Fuel system status', bytes: 2, decode: (a) => a, format: (v) => FUEL_SYSTEM_STATUS[v] ?? `Code ${v}` },
  0x04: { key: 'load', name: 'Calculated engine load', unit: '%', bytes: 1, decode: pct },
  0x05: { key: 'coolant', name: 'Coolant temperature', unit: '°C', bytes: 1, decode: temp },
  0x06: { key: 'stft1', name: 'Short term fuel trim, bank 1', unit: '%', bytes: 1, decode: trim },
  0x07: { key: 'ltft1', name: 'Long term fuel trim, bank 1', unit: '%', bytes: 1, decode: trim },
  0x08: { key: 'stft2', name: 'Short term fuel trim, bank 2', unit: '%', bytes: 1, decode: trim },
  0x09: { key: 'ltft2', name: 'Long term fuel trim, bank 2', unit: '%', bytes: 1, decode: trim },
  0x0a: { key: 'fuelPress', name: 'Fuel pressure (gauge)', unit: 'kPa', bytes: 1, decode: (a) => a * 3 },
  0x0b: { key: 'map', name: 'Intake manifold pressure', unit: 'kPa', bytes: 1, decode: (a) => a },
  0x0c: { key: 'rpm', name: 'Engine speed', unit: 'rpm', bytes: 2, decode: (a, b) => u16(a, b) / 4 },
  0x0d: { key: 'speed', name: 'Vehicle speed', unit: 'km/h', bytes: 1, decode: (a) => a },
  0x0e: { key: 'timing', name: 'Timing advance', unit: '° BTDC', bytes: 1, decode: (a) => a / 2 - 64 },
  0x0f: { key: 'iat', name: 'Intake air temperature', unit: '°C', bytes: 1, decode: temp },
  0x10: { key: 'maf', name: 'Mass air flow', unit: 'g/s', bytes: 2, decode: (a, b) => u16(a, b) / 100 },
  0x11: { key: 'throttle', name: 'Throttle position', unit: '%', bytes: 1, decode: pct },
  0x12: { key: 'secAir', name: 'Secondary air status', bytes: 1, decode: (a) => a, format: (v) => ({ 1: 'Upstream', 2: 'Downstream of catalyst', 4: 'Outside air / off', 8: 'Pump on for diagnosis' }[v] ?? `Code ${v}`) },
  0x13: { key: 'o2Present', name: 'Oxygen sensors present', bytes: 1, decode: (a) => a, format: (v) => o2List(v, 2) },
  0x14: { key: 'o2b1s1', name: 'O2 sensor voltage, bank 1 sensor 1', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x15: { key: 'o2b1s2', name: 'O2 sensor voltage, bank 1 sensor 2', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x16: { key: 'o2b1s3', name: 'O2 sensor voltage, bank 1 sensor 3', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x17: { key: 'o2b1s4', name: 'O2 sensor voltage, bank 1 sensor 4', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x18: { key: 'o2b2s1', name: 'O2 sensor voltage, bank 2 sensor 1', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x19: { key: 'o2b2s2', name: 'O2 sensor voltage, bank 2 sensor 2', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x1a: { key: 'o2b2s3', name: 'O2 sensor voltage, bank 2 sensor 3', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x1b: { key: 'o2b2s4', name: 'O2 sensor voltage, bank 2 sensor 4', unit: 'V', bytes: 2, decode: (a) => a / 200 },
  0x1c: { key: 'obdStd', name: 'OBD standard', bytes: 1, decode: (a) => a, format: (v) => OBD_STANDARDS[v] ?? `Code ${v}` },
  0x1d: { key: 'o2Present4', name: 'Oxygen sensors present (4 banks)', bytes: 1, decode: (a) => a, format: (v) => o2List(v, 4) },
  0x1e: { key: 'pto', name: 'Power take-off status', bytes: 1, decode: (a) => a & 1, format: (v) => (v ? 'Active' : 'Off') },
  0x1f: { key: 'runTime', name: 'Run time since engine start', unit: 's', bytes: 2, decode: u16 },
  0x21: { key: 'distMil', name: 'Distance driven with check engine light on', unit: 'km', bytes: 2, decode: u16 },
  0x22: { key: 'fuelRailRel', name: 'Fuel rail pressure (relative to vacuum)', unit: 'kPa', bytes: 2, decode: (a, b) => u16(a, b) * 0.079 },
  0x23: { key: 'fuelRail', name: 'Fuel rail pressure (direct injection)', unit: 'kPa', bytes: 2, decode: (a, b) => u16(a, b) * 10 },
  0x24: { key: 'lambda1', name: 'Wideband O2 sensor 1 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x25: { key: 'lambda2', name: 'Wideband O2 sensor 2 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x26: { key: 'lambda3', name: 'Wideband O2 sensor 3 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x27: { key: 'lambda4', name: 'Wideband O2 sensor 4 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x28: { key: 'lambda5', name: 'Wideband O2 sensor 5 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x29: { key: 'lambda6', name: 'Wideband O2 sensor 6 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x2a: { key: 'lambda7', name: 'Wideband O2 sensor 7 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x2b: { key: 'lambda8', name: 'Wideband O2 sensor 8 (voltage type), lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x2c: { key: 'egrCmd', name: 'Commanded EGR', unit: '%', bytes: 1, decode: pct },
  0x2d: { key: 'egrErr', name: 'EGR error', unit: '%', bytes: 1, decode: trim },
  0x2e: { key: 'evapPurge', name: 'Commanded evaporative purge', unit: '%', bytes: 1, decode: pct },
  0x2f: { key: 'fuelLevel', name: 'Fuel tank level', unit: '%', bytes: 1, decode: pct },
  0x30: { key: 'warmups', name: 'Warm-ups since codes cleared', bytes: 1, decode: (a) => a },
  0x31: { key: 'distClr', name: 'Distance since codes cleared', unit: 'km', bytes: 2, decode: u16 },
  0x32: { key: 'evapVp', name: 'Evap system vapor pressure', unit: 'Pa', bytes: 2, decode: (a, b) => ((a << 24) >> 16 | b) / 4 },
  0x33: { key: 'baro', name: 'Barometric pressure', unit: 'kPa', bytes: 1, decode: (a) => a },
  0x34: { key: 'afLambda1', name: 'Wideband air-fuel sensor 1, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x35: { key: 'afLambda2', name: 'Wideband air-fuel sensor 2, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x36: { key: 'afLambda3', name: 'Wideband air-fuel sensor 3, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x37: { key: 'afLambda4', name: 'Wideband air-fuel sensor 4, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x38: { key: 'afLambda5', name: 'Wideband air-fuel sensor 5, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x39: { key: 'afLambda6', name: 'Wideband air-fuel sensor 6, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x3a: { key: 'afLambda7', name: 'Wideband air-fuel sensor 7, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x3b: { key: 'afLambda8', name: 'Wideband air-fuel sensor 8, lambda', unit: 'λ', bytes: 4, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x3c: { key: 'catB1S1', name: 'Catalyst temperature, bank 1 sensor 1', unit: '°C', bytes: 2, decode: (a, b) => u16(a, b) / 10 - 40 },
  0x3d: { key: 'catB2S1', name: 'Catalyst temperature, bank 2 sensor 1', unit: '°C', bytes: 2, decode: (a, b) => u16(a, b) / 10 - 40 },
  0x3e: { key: 'catB1S2', name: 'Catalyst temperature, bank 1 sensor 2', unit: '°C', bytes: 2, decode: (a, b) => u16(a, b) / 10 - 40 },
  0x3f: { key: 'catB2S2', name: 'Catalyst temperature, bank 2 sensor 2', unit: '°C', bytes: 2, decode: (a, b) => u16(a, b) / 10 - 40 },
  0x41: { key: 'monitorCycle', name: 'Monitor status this drive cycle', bytes: 4, decode: (a, b, c, d) => decodeMonitorStatus(0, b, c, d) },
  0x42: { key: 'ecuVolt', name: 'Control module voltage', unit: 'V', bytes: 2, decode: (a, b) => u16(a, b) / 1000 },
  0x43: { key: 'absLoad', name: 'Absolute load', unit: '%', bytes: 2, decode: (a, b) => (u16(a, b) * 100) / 255 },
  0x44: { key: 'lambdaCmd', name: 'Commanded air-fuel equivalence ratio', unit: 'λ', bytes: 2, decode: (a, b) => (u16(a, b) * 2) / 65536 },
  0x45: { key: 'relThrottle', name: 'Relative throttle position', unit: '%', bytes: 1, decode: pct },
  0x46: { key: 'ambient', name: 'Ambient air temperature', unit: '°C', bytes: 1, decode: temp },
  0x47: { key: 'throttleB', name: 'Absolute throttle position B', unit: '%', bytes: 1, decode: pct },
  0x48: { key: 'throttleC', name: 'Absolute throttle position C', unit: '%', bytes: 1, decode: pct },
  0x49: { key: 'pedalD', name: 'Accelerator pedal position D', unit: '%', bytes: 1, decode: pct },
  0x4a: { key: 'pedalE', name: 'Accelerator pedal position E', unit: '%', bytes: 1, decode: pct },
  0x4b: { key: 'pedalF', name: 'Accelerator pedal position F', unit: '%', bytes: 1, decode: pct },
  0x4c: { key: 'throttleCmd', name: 'Commanded throttle actuator', unit: '%', bytes: 1, decode: pct },
  0x4d: { key: 'timeMil', name: 'Time run with check engine light on', unit: 'min', bytes: 2, decode: u16 },
  0x4e: { key: 'timeClr', name: 'Time since codes cleared', unit: 'min', bytes: 2, decode: u16 },
  0x50: { key: 'mafMax', name: 'Maximum air flow the sensor can report', unit: 'g/s', bytes: 1, decode: (a) => a * 10 },
  0x51: { key: 'fuelType', name: 'Fuel type', bytes: 1, decode: (a) => a, format: (v) => FUEL_TYPES[v] ?? `Code ${v}` },
  0x52: { key: 'ethanol', name: 'Ethanol fuel percentage', unit: '%', bytes: 1, decode: pct },
  0x53: { key: 'evapAbs', name: 'Evap system vapor pressure (absolute)', unit: 'kPa', bytes: 2, decode: (a, b) => u16(a, b) / 200 },
  0x54: { key: 'evapVp2', name: 'Evap system vapor pressure (wide range)', unit: 'Pa', bytes: 2, decode: (a, b) => (u16(a, b) << 16) >> 16 },
  0x55: { key: 'o2TrimS1', name: 'Short term secondary O2 trim, bank 1', unit: '%', bytes: 1, decode: trim },
  0x56: { key: 'o2TrimL1', name: 'Long term secondary O2 trim, bank 1', unit: '%', bytes: 1, decode: trim },
  0x57: { key: 'o2TrimS2', name: 'Short term secondary O2 trim, bank 2', unit: '%', bytes: 1, decode: trim },
  0x58: { key: 'o2TrimL2', name: 'Long term secondary O2 trim, bank 2', unit: '%', bytes: 1, decode: trim },
  0x59: { key: 'fuelRailAbs', name: 'Fuel rail absolute pressure', unit: 'kPa', bytes: 2, decode: (a, b) => u16(a, b) * 10 },
  0x5a: { key: 'pedalRel', name: 'Relative accelerator pedal position', unit: '%', bytes: 1, decode: pct },
  0x5b: { key: 'hybridBatt', name: 'Hybrid battery pack remaining life', unit: '%', bytes: 1, decode: pct },
  0x5c: { key: 'oilTemp', name: 'Engine oil temperature', unit: '°C', bytes: 1, decode: temp },
  0x5d: { key: 'injTiming', name: 'Fuel injection timing', unit: '°', bytes: 2, decode: (a, b) => u16(a, b) / 128 - 210 },
  0x5e: { key: 'fuelRate', name: 'Engine fuel rate', unit: 'L/h', bytes: 2, decode: (a, b) => u16(a, b) / 20 },
  0x61: { key: 'torqueDemand', name: 'Driver demand torque', unit: '%', bytes: 1, decode: (a) => a - 125 },
  0x62: { key: 'torqueActual', name: 'Actual engine torque', unit: '%', bytes: 1, decode: (a) => a - 125 },
  0x63: { key: 'torqueRef', name: 'Reference engine torque', unit: 'Nm', bytes: 2, decode: u16 },
  0x66: { key: 'mafA', name: 'Mass air flow sensor A', unit: 'g/s', bytes: 5, decode: (a, b, c) => u16(b, c) / 32 },
  0x67: { key: 'coolantA', name: 'Coolant temperature sensor 1', unit: '°C', bytes: 3, decode: (a, b) => b - 40 },
  0x68: { key: 'iatA', name: 'Intake air temperature sensor 1', unit: '°C', bytes: 3, decode: (a, b) => b - 40 },
  0x8e: { key: 'torqueFriction', name: 'Engine friction torque', unit: '%', bytes: 1, decode: (a) => a - 125 },
  0xa6: { key: 'odometer', name: 'Odometer', unit: 'km', bytes: 4, decode: (a, b, c, d) => ((a * 2 ** 24) + (b << 16) + (c << 8) + d) / 10 },
};

export const PID_BY_KEY = Object.fromEntries(
  Object.entries(PIDS).map(([pid, def]) => [def.key, { pid: Number(pid), ...def }]),
);

// Which O2 sensors exist, from PID 13 (2 banks × 4) or PID 1D (4 banks × 2).
function o2List(v, banks) {
  const per = 8 / banks;
  const out = [];
  for (let i = 0; i < 8; i++) if (v & (1 << i)) out.push(`B${Math.floor(i / per) + 1}S${(i % per) + 1}`);
  return out.join(', ') || 'none';
}

// Monitors are listed in the order J1979 gives their bits.
const SPARK_MONITORS = [
  'Catalyst', 'Heated catalyst', 'Evaporative system', 'Secondary air system',
  'A/C refrigerant', 'Oxygen sensor', 'Oxygen sensor heater', 'EGR / VVT system',
];
const DIESEL_MONITORS = [
  'NMHC catalyst', 'NOx/SCR aftertreatment', null, 'Boost pressure',
  null, 'Exhaust gas sensor', 'PM filter', 'EGR / VVT system',
];

export function decodeMonitorStatus(a, b, c, d) {
  const compression = (b & 0x08) !== 0;
  const monitors = [];
  const continuous = [['Misfire', 0], ['Fuel system', 1], ['Components', 2]];
  for (const [name, bit] of continuous) {
    if (b & (1 << bit)) monitors.push({ name, complete: (b & (1 << (bit + 4))) === 0, continuous: true });
  }
  const names = compression ? DIESEL_MONITORS : SPARK_MONITORS;
  names.forEach((name, bit) => {
    if (!name) return;
    if (c & (1 << bit)) monitors.push({ name, complete: (d & (1 << bit)) === 0, continuous: false });
  });
  return { mil: (a & 0x80) !== 0, dtcCount: a & 0x7f, ignition: compression ? 'Compression (diesel)' : 'Spark (gasoline)', monitors };
}

export function decodePid(pid, bytes) {
  const def = PIDS[pid];
  if (!def || bytes.length < def.bytes) return undefined;
  const [a = 0, b = 0, c = 0, d = 0] = bytes;
  return def.decode(a, b, c, d);
}

export function formatValue(key, value) {
  const def = PID_BY_KEY[key];
  if (def?.format) return def.format(value);
  return value;
}

// "PIDs supported" bitmaps: response to 01 00 / 01 20 / ... gives 32 bits each.
export function parseSupportBitmap(base, bytes) {
  const out = [];
  for (let i = 0; i < 32; i++) {
    const byte = bytes[i >> 3];
    if (byte & (0x80 >> (i & 7))) out.push(base + i + 1);
  }
  return out;
}
