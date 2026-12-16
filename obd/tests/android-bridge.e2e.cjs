// End-to-end test of the Android app's JavaScript against Capacitor's REAL
// native bridge (native-bridge.js) with a fake Android side behind it.
// The fake answers plugin calls the way the real plugins do and puts a simulated
// car behind a BLE serial adapter. Run from obd/:
//   node tests/android-bridge.e2e.cjs <http://host:port/index.html> <headers.json> [pc address] [pairing code]
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const [url, headersFile, pcAddress, pcToken] = process.argv.slice(2);
const bridgeJs = fs.readFileSync(path.join(__dirname, '../node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js'), 'utf8');
const headers = JSON.parse(fs.readFileSync(headersFile, 'utf8'));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  await ctx.grantPermissions(['local-network-access']).catch(() => {});
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/401/.test(m.text())) problems.push(`console: ${m.text()}`); });

  // 1. What Android injects before the page loads: the bridge object, then the bridge JS, then plugin headers.
  await page.addInitScript(({ bridgeJs, headers }) => {
    const calls = (window.__calls = []);
    const listeners = {}; // eventName -> callbackId
    let reply;
    const send = (msg) => setTimeout(() => window.androidBridge.onmessage({ data: JSON.stringify(msg) }), 5);
    const emit = (pluginId, eventName, data) => {
      const id = listeners[`${pluginId}:${eventName}`];
      if (id) send({ callbackId: id, pluginId, methodName: 'addListener', success: true, save: true, data });
    };
    let sim = null;
    const hex = (s) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const unhex = (h) => new TextDecoder().decode(new Uint8Array(h.replace(/\s/g, '').match(/../g).map((x) => parseInt(x, 16))));
    const DEV = 'AA:BB:CC:DD:EE:FF';
    const SVC = '0000fff0-0000-1000-8000-00805f9b34fb';
    const RX = '0000fff1-0000-1000-8000-00805f9b34fb';
    const native = {
      BluetoothLe: {
        initialize: () => ({}),
        isEnabled: () => ({ value: true }),
        requestDevice: () => ({ deviceId: DEV, name: 'V011' }),
        connect: async () => {
          const { SimulatorTransport } = await import('./js/simulator.js');
          sim = new SimulatorTransport({ latency: 20, driveSeconds: 40 });
          sim.onData((text) => emit('BluetoothLe', `notification|${DEV}|${SVC}|${RX}`, { value: hex(text) }));
          return {};
        },
        getServices: () => ({ services: [
          { uuid: '00001800-0000-1000-8000-00805f9b34fb', characteristics: [{ uuid: '00002a00-0000-1000-8000-00805f9b34fb', properties: { read: true }, descriptors: [] }] },
          { uuid: SVC, characteristics: [
            { uuid: RX, properties: { notify: true, read: true }, descriptors: [] },
            { uuid: '0000fff2-0000-1000-8000-00805f9b34fb', properties: { write: true, writeWithoutResponse: true }, descriptors: [] }] },
        ] }),
        startNotifications: () => ({}),
        writeWithoutResponse: (o) => { sim.write(unhex(o.value)); return {}; },
        write: (o) => { sim.write(unhex(o.value)); return {}; },
        disconnect: () => { setTimeout(() => emit('BluetoothLe', `disconnected|${DEV}`, null), 10); return {}; },
      },
      KeepAwake: { keepAwake: () => ({}), allowSleep: () => ({}) },
      ForegroundService: {
        checkPermissions: () => ({ display: 'granted' }),
        requestPermissions: () => ({ display: 'granted' }),
        startForegroundService: () => ({}), updateForegroundService: () => ({}), stopForegroundService: () => ({}),
      },
      Filesystem: { writeFile: (o) => ({ uri: `file:///data/cache/${o.path}` }) },
      Share: { share: () => ({}) },
      CapacitorHttp: {
        request: async (o) => {
          const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.data ? JSON.stringify(o.data) : undefined, targetAddressSpace: 'loopback' });
          return { status: r.status, data: await r.json(), headers: {} };
        },
      },
    };
    window.androidBridge = {
      postMessage(raw) {
        const msg = JSON.parse(raw);
        if (msg.type === 'js.error') { calls.push(['js.error', msg.error?.message]); return; }
        const { callbackId, pluginId, methodName, options } = msg;
        if (pluginId === 'Console') return;
        calls.push([pluginId, methodName, options]);
        if (methodName === 'addListener') { listeners[`${pluginId}:${options.eventName}`] = callbackId; return; }
        if (methodName === 'removeListener' || methodName === 'removeAllListeners') return;
        const impl = native[pluginId]?.[methodName];
        Promise.resolve()
          .then(() => { if (!impl) throw new Error(`fake native: ${pluginId}.${methodName} not handled`); return impl(options); })
          .then((data) => send({ callbackId, pluginId, methodName, success: true, data: data ?? {} }))
          .catch((e) => send({ callbackId, pluginId, methodName, success: false, error: { message: e.message } }));
      },
    };
    // eslint-disable-next-line no-eval
    (0, eval)(bridgeJs);
    window.Capacitor.PluginHeaders = headers;
  }, { bridgeJs, headers });

  await page.goto(url);
  await page.waitForTimeout(500);
  const result = { started: await page.evaluate(() => window.__appStarted), platform: await page.evaluate(() => window.Capacitor.getPlatform()) };
  console.log('app started:', result.started, '| platform:', result.platform);

  if (pcAddress) {
    await page.click('[data-tab="settings"]');
    await page.fill('[name="pcAddress"]', pcAddress); await page.dispatchEvent('[name="pcAddress"]', 'change');
    await page.fill('[name="pcToken"]', pcToken); await page.dispatchEvent('[name="pcToken"]', 'change');
    await page.click('#btn-sync-test'); await page.waitForTimeout(1500);
    console.log('PC sync:', await page.textContent('#sync-status'));
    await page.click('[data-tab="live"]');
  }
  await page.click('#btn-ble');
  await page.waitForSelector('#live-panel:not([hidden])', { timeout: 40000 });
  console.log('connected:', await page.textContent('#vehicle-id'));
  await page.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {});
  await page.waitForFunction(() => /Trip saved/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 150000 });
  console.log('trip:', await page.textContent('#toast'));
  await page.waitForTimeout(2500);
  await page.click('[data-tab="trips"]'); await page.click('.trip-row');
  await page.click('button:has-text("Export CSV")'); await page.waitForTimeout(500);
  await page.click('[data-tab="diag"]'); await page.click('#btn-scan');
  await page.waitForFunction(() => !document.querySelector('#scan-result')?.textContent.startsWith('Scanning'), null, { timeout: 60000 });
  console.log('scan codes:', await page.$$eval('.code-card .code', (els) => els.map((e) => e.textContent).join(', ')));
  const calls = await page.evaluate(() => window.__calls.map((c) => `${c[0]}.${c[1]}`));
  const counts = {};
  for (const c of calls) counts[c] = (counts[c] || 0) + 1;
  console.log('native calls:', JSON.stringify(counts));
  console.log('fatal banner:', await page.isVisible('#fatal'));
  console.log('problems:', problems.length ? problems : 'none');
  await browser.close();
  process.exit(problems.length || !result.started ? 1 : 0);
})();
