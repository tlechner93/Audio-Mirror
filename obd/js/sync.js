// Sends trips to the OBD Mirror Sync program on your PC over home Wi-Fi.
//
// The app is served over HTTPS and the PC listens on plain HTTP on your local
// network. Chrome allows that one combination only when the request declares it
// is going to the local network (targetAddressSpace), and asks you once for
// permission to "access devices on your local network".

import { isNative } from './native.js';

const TIMEOUT_MS = 5000;

// In the installed app, requests go through Android's own HTTP stack, which may
// talk plain http on the home network (the app allows that in its manifest).
async function nativeRequest(url, { method, headers, body }, timeout) {
  const http = window.Capacitor.registerPlugin('CapacitorHttp');
  const call = http.request({ url, method, headers, data: body ? JSON.parse(body) : undefined, connectTimeout: timeout, readTimeout: timeout });
  const timer = new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'AbortError' })), timeout + 2000));
  const r = await Promise.race([call, timer]);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => (typeof r.data === 'string' ? JSON.parse(r.data) : r.data) };
}

function request(base, path, { token, method = 'GET', body } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), method === 'GET' ? TIMEOUT_MS : 60000);
  const url = new URL(path, normalise(base)).toString();
  const opts = {
    method,
    signal: ctrl.signal,
    headers: { 'X-Sync-Token': token ?? '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    // This PC (for testing) is "loopback"; any other address on the home network is "local".
    targetAddressSpace: /^(127\.|localhost$|\[::1\]$)/.test(new URL(url).hostname) ? 'loopback' : 'local',
  };
  if (isNative) { clearTimeout(timer); return nativeRequest(url, opts, method === 'GET' ? TIMEOUT_MS : 60000); }
  return fetch(url, opts).finally(() => clearTimeout(timer));
}

export function normalise(base) {
  let b = String(base || '').trim();
  if (!b) throw new Error('No PC address set');
  if (!/^https?:\/\//i.test(b)) b = `http://${b}`;
  const u = new URL(b);
  if (!u.port && u.protocol === 'http:') u.port = '8765';
  return u.origin + '/';
}

export async function pingPc(base, token) {
  try {
    const r = await request(base, 'ping', { token });
    if (r.status === 401) return { ok: false, reason: 'Pairing code is wrong' };
    if (!r.ok) return { ok: false, reason: `PC answered ${r.status}` };
    return { ok: true, ...(await r.json()) };
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, reason: 'PC not reachable: not on home Wi-Fi, or the sync program is not running.' };
    return { ok: false, reason: 'Could not reach the PC. Check that the phone is on the same Wi-Fi, the sync program is running, the address is right, and that Chrome is allowed to access devices on your local network (tap the icon left of the address bar → Permissions).' };
  }
}

export async function sendToPc(base, token, kind, payload) {
  const r = await request(base, kind, { token, method: 'POST', body: payload });
  if (!r.ok) throw new Error(`PC answered ${r.status}`);
  return r.json();
}

// Sends everything not yet on the PC. Returns how many items were sent.
export async function syncAll({ base, token, store, log = () => {} }) {
  const ping = await pingPc(base, token);
  if (!ping.ok) return { ok: false, reason: ping.reason, sent: 0 };
  let sent = 0;
  const trips = (await store.all('trips')).filter((t) => t.status === 'complete' && !t.syncedAt);
  for (const trip of trips.reverse()) {
    const rec = await store.get('samples', trip.id);
    await sendToPc(base, token, 'trip', { trip, samples: rec?.samples ?? [] });
    trip.syncedAt = Date.now();
    await store.put('trips', trip);
    sent++;
    log('info', `Sent trip ${new Date(trip.id).toLocaleString()} to ${ping.name ?? 'PC'}`);
  }
  const scans = (await store.all('scans')).filter((s) => !s.syncedAt);
  for (const scan of scans.reverse()) {
    await sendToPc(base, token, 'scan', { scan });
    scan.syncedAt = Date.now();
    await store.put('scans', scan);
    sent++;
  }
  return { ok: true, sent, name: ping.name };
}
