// IndexedDB storage: trips (summary + findings), their raw samples, and scans.
// Everything stays on the phone.

const DB = 'obd-mirror';
let dbp;

function open() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('trips', { keyPath: 'id' });
      db.createObjectStore('samples', { keyPath: 'id' });
      db.createObjectStore('scans', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

export const put = (store, value) => tx(store, 'readwrite', (s) => s.put(value));
export const get = (store, id) => tx(store, 'readonly', (s) => s.get(id));
export const del = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));
export const all = async (store) => ((await tx(store, 'readonly', (s) => s.getAll())) ?? []).sort((a, b) => b.id - a.id);
export const clear = (store) => tx(store, 'readwrite', (s) => s.clear());

export async function saveTrip(trip, samples) {
  await put('samples', { id: trip.id, samples });
  await put('trips', trip);
}

export async function deleteTrip(id) {
  await del('trips', id);
  await del('samples', id);
}

const SETTINGS_KEY = 'obd-mirror-settings';
export const DEFAULT_SETTINGS = {
  units: 'imperial', fuelPrice: null, displacement: 2.0, fuel: 'auto',
  autoRecord: true, wakeLock: true, customService: '', theme: 'dark',
  pcAddress: '', pcToken: '', car: 'auto',
};
export function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(s) { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }
