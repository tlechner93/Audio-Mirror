// Bridges to Android when running as the installed app (Capacitor).
// In a browser none of this is used and the web APIs are used instead.

// Capacitor's core library (MIT), copied from @capacitor/core so the app needs no
// bundler. On a phone it talks to the native layer; in a browser it does nothing here.
import { Capacitor, registerPlugin, CapacitorHttp } from './vendor/capacitor-core.js';

export const isNative = Capacitor.isNativePlatform();
export const NativeHttp = isNative ? CapacitorHttp : null;

const plugin = (name) => (isNative ? registerPlugin(name) : null);
export const BluetoothLe = plugin('BluetoothLe');
const KeepAwake = plugin('KeepAwake');
const ForegroundService = plugin('ForegroundService');
const Filesystem = plugin('Filesystem');
const Share = plugin('Share');

// Android's "connected device" foreground service type (ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE).
const SERVICE_TYPE_CONNECTED_DEVICE = 16;
const NOTIFICATION_ID = 1001;
let serviceOn = false;

// Keeps the app alive with the screen off while the adapter is connected,
// shown as an ongoing notification (like a navigation app).
export async function startBackgroundService(title, body) {
  if (!ForegroundService) return;
  try {
    const perm = await ForegroundService.checkPermissions();
    if (perm.display !== 'granted') await ForegroundService.requestPermissions();
    const opts = { id: NOTIFICATION_ID, title, body, smallIcon: 'ic_stat_obd', silent: true, serviceType: SERVICE_TYPE_CONNECTED_DEVICE };
    if (serviceOn) await ForegroundService.updateForegroundService(opts);
    else await ForegroundService.startForegroundService(opts);
    serviceOn = true;
  } catch (e) {
    console.warn('Foreground service failed', e);
  }
}

export async function stopBackgroundService() {
  if (!ForegroundService || !serviceOn) return;
  serviceOn = false;
  try { await ForegroundService.stopForegroundService(); } catch { /* already stopped */ }
}

export async function keepScreenOn(on) {
  if (!KeepAwake) return false;
  try { await (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep()); return true; } catch { return false; }
}

// Exports: write to the app's cache and open Android's share sheet
// (save to Files or Drive, send by email, etc.).
export async function shareFile(name, text, mime) {
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
  await Share.share({ title: name, files: [uri], dialogTitle: 'Save or send' }).catch((e) => {
    if (!/cancel/i.test(e?.message ?? '')) throw e;
  });
  return mime;
}
