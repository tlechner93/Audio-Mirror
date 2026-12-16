// Display conversion. Everything is stored metric; this only changes what is shown.

let imperial = true;
export const setUnits = (u) => { imperial = u !== 'metric'; };
export const isImperial = () => imperial;

const KINDS = {
  speed: { m: [(v) => v, 'km/h'], i: [(v) => v * 0.621371, 'mph'] },
  distance: { m: [(v) => v, 'km'], i: [(v) => v * 0.621371, 'mi'] },
  temp: { m: [(v) => v, '°C'], i: [(v) => (v * 9) / 5 + 32, '°F'] },
  volume: { m: [(v) => v, 'L'], i: [(v) => v * 0.264172, 'gal'] },
  pressure: { m: [(v) => v, 'kPa'], i: [(v) => v * 0.145038, 'psi'] },
  economy: { m: [(v) => v, 'L/100 km'], i: [(v) => (v > 0 ? 235.215 / v : 0), 'mpg'] },
};

// Map a PID unit to a conversion kind.
const BY_UNIT = { 'km/h': 'speed', km: 'distance', '°C': 'temp', kPa: 'pressure', L: 'volume' };

export function convert(kind, value) {
  const k = KINDS[kind];
  if (!k || value == null) return { value, unit: '' };
  const [fn, unit] = k[imperial ? 'i' : 'm'];
  return { value: fn(value), unit };
}

export function convertUnit(unit, value) {
  const kind = BY_UNIT[unit];
  if (!kind) return { value, unit: unit ?? '' };
  return convert(kind, value);
}

export const unitLabel = (kind) => KINDS[kind][imperial ? 'i' : 'm'][1];

export function num(value, digits = 0) {
  if (value == null || Number.isNaN(value)) return '—';
  return Number(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function show(kind, value, digits = 0) {
  const c = convert(kind, value);
  return `${num(c.value, digits)} ${c.unit}`;
}

export function duration(seconds) {
  if (seconds == null) return '—';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${r ? `${r} s` : ''}`.trim() : `${r} s`;
}

export function clock(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
