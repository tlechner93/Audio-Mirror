// Names and unit scaling for mode 06 on-board monitor results (SAE J1979 appendix).

const sensors = (start, label) => {
  const out = {};
  let id = start;
  for (let bank = 1; bank <= 4; bank++) {
    for (let s = 1; s <= 4; s++) out[id++] = `${label} bank ${bank} sensor ${s}`;
  }
  return out;
};

export const MID_NAMES = {
  ...sensors(0x01, 'O2 sensor'),
  0x21: 'Catalyst bank 1', 0x22: 'Catalyst bank 2', 0x23: 'Catalyst bank 3', 0x24: 'Catalyst bank 4',
  0x31: 'EGR bank 1', 0x32: 'EGR bank 2', 0x33: 'EGR bank 3', 0x34: 'EGR bank 4',
  0x35: 'VVT bank 1', 0x36: 'VVT bank 2', 0x37: 'VVT bank 3', 0x38: 'VVT bank 4',
  0x39: 'EVAP leak (cap off / 0.150")', 0x3a: 'EVAP leak (0.090")', 0x3b: 'EVAP leak (0.040")',
  0x3c: 'EVAP leak (0.020")', 0x3d: 'EVAP purge flow',
  ...sensors(0x41, 'O2 heater'),
  0x61: 'Heated catalyst bank 1', 0x62: 'Heated catalyst bank 2',
  0x71: 'Secondary air 1', 0x72: 'Secondary air 2',
  0x81: 'Fuel system bank 1', 0x82: 'Fuel system bank 2', 0x83: 'Fuel system bank 3', 0x84: 'Fuel system bank 4',
  0x85: 'Boost pressure bank 1', 0x86: 'Boost pressure bank 2',
  0x90: 'NOx absorber bank 1', 0x91: 'NOx absorber bank 2',
  0x98: 'NOx catalyst bank 1', 0x99: 'NOx catalyst bank 2',
  0xa1: 'Misfire (general)',
  0xb0: 'Particulate filter bank 1', 0xb1: 'Particulate filter bank 2',
};
for (let c = 1; c <= 12; c++) MID_NAMES[0xa1 + c] = `Misfire cylinder ${c}`;

export const TID_NAMES = {
  0x01: 'Rich-to-lean threshold voltage', 0x02: 'Lean-to-rich threshold voltage',
  0x03: 'Low voltage for switch time', 0x04: 'High voltage for switch time',
  0x05: 'Rich-to-lean switch time', 0x06: 'Lean-to-rich switch time',
  0x07: 'Minimum sensor voltage', 0x08: 'Maximum sensor voltage',
  0x09: 'Time between transitions', 0x0a: 'Sensor period',
  0x0b: 'Misfires, average of last 10 drives', 0x0c: 'Misfires, this/last drive',
};

// [unit, multiplier, offset]. Codes 0x80+ are the signed variants.
const UAS = {
  0x01: ['', 1], 0x02: ['', 0.1], 0x03: ['', 0.01], 0x04: ['', 0.001], 0x05: ['', 0.0000305], 0x06: ['', 0.000305],
  0x07: ['rpm', 0.25], 0x08: ['km/h', 0.01], 0x09: ['km/h', 1], 0x0a: ['mV', 0.122], 0x0b: ['V', 0.001],
  0x0c: ['V', 0.01], 0x0d: ['mA', 0.00390625], 0x0e: ['A', 0.001], 0x0f: ['A', 0.01], 0x10: ['ms', 1],
  0x11: ['ms', 100], 0x12: ['s', 1], 0x13: ['mΩ', 1], 0x14: ['Ω', 1], 0x15: ['kΩ', 1], 0x16: ['°C', 0.1, -40],
  0x17: ['kPa', 0.01], 0x18: ['kPa', 0.0117], 0x19: ['kPa', 0.079], 0x1a: ['kPa', 1], 0x1b: ['kPa', 10],
  0x1c: ['°', 0.01], 0x1d: ['°', 0.5], 0x1e: ['λ', 0.0000305], 0x1f: ['AFR', 0.05], 0x20: ['', 0.0039062],
  0x21: ['mHz', 1], 0x22: ['Hz', 1], 0x23: ['kHz', 1], 0x24: ['counts', 1], 0x25: ['km', 1],
  0x26: ['mV/ms', 0.1], 0x27: ['g/s', 0.01], 0x28: ['g/s', 1], 0x29: ['Pa/s', 0.25], 0x2a: ['kg/h', 0.001],
  0x2b: ['switches', 1], 0x2c: ['g/cyl', 0.01], 0x2d: ['mg/stroke', 0.01], 0x2e: ['', 1], 0x2f: ['%', 0.01],
  0x30: ['%', 0.001526], 0x31: ['L', 0.001], 0x32: ['in', 0.0000305], 0x33: ['', 0.00024414], 0x34: ['min', 1],
  0x35: ['ms', 10], 0x36: ['g', 0.01], 0x37: ['g', 0.1], 0x38: ['g', 1], 0x39: ['%', 0.01, -327.68],
  0x81: ['', 1], 0x82: ['', 0.1], 0x83: ['', 0.01], 0x84: ['', 0.001], 0x85: ['', 0.0000305], 0x86: ['', 0.000305],
  0x8a: ['mV', 0.122], 0x8b: ['V', 0.001], 0x8c: ['V', 0.01], 0x8d: ['mA', 0.00390625], 0x8e: ['A', 0.001],
  0x90: ['ms', 1], 0x96: ['°C', 0.1], 0x9c: ['°', 0.01], 0x9d: ['°', 0.5], 0xa8: ['g/s', 1], 0xa9: ['Pa/s', 0.25],
  0xad: ['mg/stroke', 0.01], 0xaf: ['%', 0.01], 0xb0: ['%', 0.003052], 0xb1: ['mV/s', 2],
  0xfc: ['kPa', 0.01], 0xfd: ['kPa', 0.001], 0xfe: ['Pa', 0.25],
};

export function describeUas(id) {
  const [unit, mult, offset = 0] = UAS[id] ?? ['raw', 1];
  return { unit, convert: (raw) => Math.round((raw * mult + offset) * 10000) / 10000 };
}
