import { Elm327, PROTOCOLS } from './elm327.js';
import { BleTransport, SerialTransport, NativeBleTransport, support, rememberedBleDevices } from './transports.js';
import { isNative, startBackgroundService, stopBackgroundService, keepScreenOn, shareFile } from './native.js';
import { SimulatorTransport } from './simulator.js';
import { PID_BY_KEY, PIDS, decodePid, formatValue } from './pids.js';
import { readDtcs, readVehicleInfo, readFreezeFrame, readMode06, misfireSummary, clearCodes } from './diagnostics.js';
import { describeDtc } from './dtc-db.js';
import { Recorder } from './recorder.js';
import { analyzeTrip } from './analysis.js';
import { lineChart, createChartGroup, barList, downsample } from './charts.js';
import * as store from './store.js';
import { setUnits, convert, convertUnit, show, num, duration, clock, unitLabel, isImperial } from './units.js';
import { syncAll, pingPc } from './sync.js';
import { profileFor, profileLabel } from './cars.js';
import { scanModules, deepProbe } from './modules.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// Small DOM builder. Strings become text nodes, so car or file data is never parsed as HTML.
function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v; // only ever used with constant icon markup below
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}

const state = {
  settings: store.loadSettings(),
  elm: null, transport: null, recorder: null,
  trip: null, vehicle: null, watching: false, wakeLock: null,
};

// ------------------------------------------------------------------ log
const logLines = [];
function log(kind, msg) {
  const line = `${new Date().toLocaleTimeString()} ${kind === 'tx' ? '→' : kind === 'rx' ? '←' : kind === 'error' ? '!' : '·'} ${msg}`;
  logLines.push({ kind, line });
  if (logLines.length > 800) logLines.shift();
  const pre = $('#log');
  if (!pre || !pre.closest('details')?.open) return;
  renderLog();
}
function renderLog() {
  const pre = $('#log');
  pre.replaceChildren(...logLines.slice(-400).map((l) => h('div', { class: l.kind === 'tx' ? 'tx' : l.kind === 'error' || l.kind === 'timeout' ? 'err' : '' }, l.line)));
  pre.scrollTop = pre.scrollHeight;
}

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function confirmBox(title, text, okLabel = 'OK') {
  const d = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = okLabel;
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

function setLink(s, text) {
  const pill = $('#link');
  pill.dataset.state = s;
  $('#link-text').textContent = text;
}

// ------------------------------------------------------------------ tabs
function showTab(name) {
  for (const v of $$('.view')) v.hidden = v.dataset.view !== name;
  $$('.tabs button').forEach((b) => (b.dataset.tab === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  if (name === 'trips') renderTripList();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ connect
async function connect(kind, device) {
  if (state.connecting || state.elm) return;
  state.connecting = true;
  try { await connectInner(kind, device); } finally { state.connecting = false; }
}

async function connectInner(kind, device) {
  const steps = $('#connect-steps');
  steps.hidden = false;
  steps.replaceChildren();
  const step = (text) => {
    steps.querySelector('li:not(.done):not(.fail)')?.classList.add('done');
    steps.append(h('li', {}, text));
  };
  setLink('busy', 'CONNECTING');
  try {
    const transport = kind === 'demo' ? new SimulatorTransport({ latency: 30, model: new URLSearchParams(location.search).get('demo-car') ?? 'accord2008', driveSeconds: Number(new URLSearchParams(location.search).get('demo-seconds')) || 420 })
      : kind === 'serial' ? new SerialTransport({ log })
        : isNative ? new NativeBleTransport({ log, deviceId: device?.id, name: device?.name })
          : new BleTransport({ log, device, extraServices: [state.settings.customService.trim().toLowerCase()] });
    step(kind === 'demo' ? 'Starting the demo car' : 'Opening Bluetooth');
    await transport.connect();
    step(`Connected to ${transport.label}`);
    const elm = new Elm327(transport, { log });
    const info = await elm.init(step);
    step(`Talking to the car: ${info.protocolName}`);
    state.transport = transport;
    state.elm = elm;
    transport.onDisconnect(() => onDisconnected());

    state.vehicle = { adapter: transport.label, elmVersion: info.version, protocol: info.protocolName, supported: info.supported };
    try { Object.assign(state.vehicle, await readVehicleInfo(elm)); } catch { /* optional */ }
    if (elm.supported.has(0x51)) state.vehicle.fuelType = await elm.readPid(0x51).catch(() => undefined);
    state.profile = profileFor(state.vehicle, state.settings.car);
    if (state.profile) { state.vehicle.profile = state.profile.id; state.vehicle.model = profileLabel(state.profile); }
    steps.querySelector('li:not(.done)')?.classList.add('done');
    log('info', `Adapter ${info.version}; protocol ${info.protocolName}; ${info.supported.length} PIDs supported`);
    if (kind === 'ble' && transport.device) localStorage.setItem('obd-last-ble', JSON.stringify({ id: transport.device.id, name: transport.device.name ?? transport.label }));
    onConnected();
  } catch (e) {
    steps.querySelector('li:not(.done)')?.classList.add('fail');
    steps.append(h('li', { class: 'fail' }, explain(e)));
    log('error', e.message || e.code);
    setLink('off', 'NO LINK');
    try { await state.transport?.disconnect(); } catch { /* ignore */ }
  }
}

function explain(e) {
  if (/cancel|no device/i.test(e.message ?? '')) return 'No adapter chosen. If yours wasn\'t in the list: make sure it\'s plugged in, its light is on, and it isn\'t connected to another app.';
  if (/permission|not authori[sz]ed/i.test(e.message ?? '')) return 'Bluetooth permission was refused. Allow "Nearby devices" for OBD Mirror in Android Settings → Apps.';
  if (e.name === 'NotFoundError') return 'No adapter chosen. If yours wasn\'t in the list: make sure it\'s plugged in, its light is on, and it isn\'t connected to another app.';
  if (e.name === 'SecurityError') return 'Bluetooth was blocked. Open this app over https (not a file) and allow Bluetooth and Location for Chrome.';
  if (e.code === 'UNABLE TO CONNECT') return 'The adapter answered but the car did not. Turn the ignition to ON (or start the engine) and try again.';
  if (e.code === 'TIMEOUT') return 'The adapter stopped answering. Unplug it for 5 seconds, plug it back in and retry. If it keeps happening, open the log below.';
  return e.message || String(e.code || e);
}

function onConnected() {
  $('#connect-panel').hidden = true;
  $('#live-panel').hidden = false;
  const v = state.vehicle;
  $('#vehicle-id').textContent = v.model ? `${v.model}${v.vin ? ` · VIN ${v.vin}` : ''}` : v.vin ? `VIN ${v.vin}` : v.adapter;
  $('#vehicle-proto').textContent = `${v.protocol} · ${v.supported.length} sensors`;
  $('#btn-probe').disabled = false;
  $('#btn-scan').disabled = false;
  $('#btn-clear').disabled = false;
  $('#scan-note').textContent = 'Takes 20–60 seconds. Leave the ignition on.';
  setLink('on', 'LINKED');
  buildGauges();
  requestWakeLock();
  if (state.settings.autoRecord) watchForEngine();
  else updateTripPanel();
}

async function onDisconnected() {
  if (!state.elm) return;
  log('info', 'Adapter disconnected');
  state.watching = false;
  if (state.recorder?.running) state.recorder.stop('adapter disconnected');
  state.elm = null;
  $('#btn-scan').disabled = true;
  $('#btn-clear').disabled = true;
  $('#scan-note').textContent = 'Connect to the car first.';
  setLink('off', 'NO LINK');
  releaseWakeLock();
  // Wait for the trip to be saved before resetting the screen.
  await state.finishing;
  $('#connect-panel').hidden = false;
  $('#live-panel').hidden = true;
  $('#connect-steps').hidden = true;
  if (state.transport instanceof BleTransport) tryAutoReconnect(state.transport.device);
}

async function disconnect() {
  state.watching = false;
  if (state.recorder?.running) {
    state.recorder.stop('ended by you');
    await state.finishing;
  }
  const t = state.transport;
  await t?.disconnect();
  // BLE fires its own event; the others may not.
  if (state.elm) onDisconnected();
  state.transport = null;
}

// Reconnect to an adapter Chrome already knows, without the device picker.
function lastDevice() {
  const raw = localStorage.getItem('obd-last-ble');
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return { id: raw }; }
}

let reconnecting = false;
async function tryAutoReconnect(device) {
  if (reconnecting) return;
  if (!device) {
    const last = lastDevice();
    if (!last?.id) return;
    device = isNative ? last : (await rememberedBleDevices()).find((d) => d.id === last.id);
    if (!device) return;
  }
  reconnecting = true;
  try {
    for (let i = 0; i < 40 && !state.elm; i++) {
      if (document.visibilityState === 'hidden' && i > 4) { await sleep(15000); continue; }
      try {
        if (device.watchAdvertisements) {
          await device.watchAdvertisements().catch(() => {});
        }
        log('info', `Trying to reconnect to ${device.name ?? 'adapter'}…`);
        await connect('ble', device);
        if (state.elm) return;
      } catch { /* keep trying */ }
      await sleep(15000);
    }
  } finally { reconnecting = false; }
}

// ------------------------------------------------------------------ live
const GAUGES = [
  { key: 'speed', label: 'Speed', kind: 'speed', big: true, max: 160 },
  { key: 'rpm', label: 'RPM', big: true, max: 7000 },
  { key: 'coolant', label: 'Coolant', kind: 'temp', max: 120 },
  { key: 'ecuVolt', label: 'Battery', unit: 'V', digits: 1 },
  { key: 'load', label: 'Load', unit: '%', max: 100 },
  { key: 'throttle', label: 'Throttle', unit: '%', max: 100 },
  { key: 'stft1', label: 'Short trim B1', unit: '%', digits: 1, signed: true },
  { key: 'ltft1', label: 'Long trim B1', unit: '%', digits: 1, signed: true },
  { key: 'maf', label: 'Air flow', unit: 'g/s', digits: 1 },
  { key: 'map', label: 'Manifold', kind: 'pressure' },
  { key: 'iat', label: 'Intake air', kind: 'temp' },
  { key: 'fuelLevel', label: 'Fuel level', unit: '%', max: 100 },
  { key: 'timing', label: 'Timing', unit: '°', digits: 1 },
  { key: 'o2b1s1', label: 'O2 up B1', unit: 'V', digits: 2 },
  { key: 'afLambda1', label: 'Air-fuel (λ)', digits: 3 },
  { key: 'o2b1s2', label: 'O2 down B1', unit: 'V', digits: 2 },
  { key: 'oilTemp', label: 'Oil', kind: 'temp' },
];

function buildGauges() {
  const box = $('#gauges');
  box.replaceChildren();
  const sup = state.elm.supported;
  for (const g of GAUGES) {
    const def = PID_BY_KEY[g.key];
    if (g.key !== 'ecuVolt' && (!def || !sup.has(def.pid))) continue;
    box.append(h('div', { class: `gauge${g.big ? ' big' : ''} stale`, 'data-key': g.key },
      h('div', { class: 'g-label' }, g.label),
      h('div', { class: 'g-value' }, '—', h('span', { class: 'g-unit' }, g.kind ? unitLabel(g.kind) : g.unit ?? '')),
      g.max ? h('span', { class: 'g-meter', style: 'width:0' }) : null));
  }
}

function updateGauges(latest) {
  for (const g of GAUGES) {
    const cell = document.querySelector(`.gauge[data-key="${g.key}"]`);
    if (!cell || latest[g.key] == null) continue;
    const raw = latest[g.key];
    const v = g.kind ? convert(g.kind, raw).value : raw;
    const value = cell.querySelector('.g-value');
    value.firstChild.textContent = `${g.signed && v > 0 ? '+' : ''}${num(v, g.digits ?? 0)}`;
    cell.classList.remove('stale');
    const meter = cell.querySelector('.g-meter');
    if (meter) meter.style.width = `${Math.max(0, Math.min(100, (raw / g.max) * 100))}%`;
  }
}

// Light polling while no trip is recording; starts a trip when the engine runs.
async function watchForEngine() {
  if (state.watching || !state.elm) return;
  state.watching = true;
  updateTripPanel();
  const keys = ['rpm', 'speed', 'coolant'].filter((k) => state.elm.supported.has(PID_BY_KEY[k].pid));
  const latest = {};
  while (state.watching && state.elm && !state.recorder?.running) {
    for (const k of keys) {
      try { const v = await state.elm.readPid(PID_BY_KEY[k].pid); if (v !== undefined) latest[k] = v; } catch { /* ignition may be off */ }
    }
    latest.ecuVolt = await state.elm?.readVoltage();
    updateGauges(latest);
    if (latest.rpm > 0 && state.settings.autoRecord && state.watching) {
      state.watching = false;
      startTrip();
      return;
    }
    await sleep(1500);
  }
  state.watching = false;
}

async function startTrip() {
  if (!state.elm || state.recorder?.running) return;
  state.watching = false;
  const id = Date.now();
  let dtcStart = null;
  try { dtcStart = await readDtcs(state.elm); } catch { /* not fatal */ }
  const trip = { id, start: id, status: 'recording', vehicle: state.vehicle, dtcStart };
  state.trip = trip;
  const rec = new Recorder(state.elm, {
    log,
    onSample: (s, latest) => { updateGauges(latest); updateTripPanel(s); },
    onCheckpoint: async (samples) => {
      trip.end = Date.now();
      await store.saveTrip({ ...trip }, samples);
    },
  });
  state.recorder = rec;
  setLink('rec', 'REC');
  updateNotice('Started · saved every 15 s', true, true);
  updateTripPanel();
  let done;
  state.finishing = new Promise((r) => { done = r; });
  const samples = await rec.start();
  try { await finishTrip(trip, samples, rec.stopReason); } finally { done(); }
}

async function finishTrip(trip, samples, reason) {
  trip.end = Date.now();
  trip.reason = reason;
  const elm = state.elm;
  setLink(elm ? 'on' : 'off', elm ? 'LINKED' : 'NO LINK');
  if (elm) {
    $('#trip-state').textContent = 'Saving';
    $('#trip-sub').textContent = 'Reading trouble codes and misfire counts…';
    try { trip.dtcEnd = await readDtcs(elm); } catch { /* adapter gone */ }
    try {
      const m6 = await readMode06(elm);
      trip.misfires = misfireSummary(m6.tests);
    } catch { /* optional */ }
  }
  await analyseAndSave(trip, samples);
  state.recorder = null;
  const s = trip.summary;
  toast(`Trip saved: ${show('distance', s.distanceKm, 1)}, ${duration(s.durationS)}. Health ${s.health}/100.`, 6000);
  if (state.elm) updateNotice(`Last drive saved: ${show('distance', s.distanceKm, 1)}, health ${s.health}/100`, true, false);
  renderTripList();
  syncSoon();
  if (state.elm && state.settings.autoRecord) watchForEngine();
  else updateTripPanel();
}

async function analyseAndSave(trip, samples) {
  const history = (await store.all('trips')).filter((t) => t.status === 'complete' && t.id !== trip.id);
  const { summary, findings } = analyzeTrip(samples, {
    vehicle: trip.vehicle, dtcStart: trip.dtcStart, dtcEnd: trip.dtcEnd, misfires: trip.misfires,
    history, settings: { ...state.settings, displacement: profileFor(trip.vehicle, state.settings.car)?.displacement ?? state.settings.displacement, fuel: state.settings.fuel === 'auto' ? undefined : state.settings.fuel },
  });
  trip.summary = summary;
  trip.findings = findings;
  trip.status = 'complete';
  delete trip.syncedAt;
  await store.saveTrip(trip, samples);
}

// A trip that was still recording when the app closed: finish it from what was saved.
async function recoverUnfinished() {
  const trips = await store.all('trips');
  for (const t of trips.filter((x) => x.status === 'recording')) {
    const rec = await store.get('samples', t.id);
    t.recovered = true;
    t.reason = t.reason ?? 'app was closed while recording';
    await analyseAndSave(t, rec?.samples ?? []);
    log('info', `Recovered an unfinished trip from ${new Date(t.id).toLocaleString()}`);
  }
}

function updateTripPanel(sample) {
  const rec = state.recorder;
  const btn = $('#btn-trip');
  if (rec?.running) {
    $('#trip-state').textContent = 'Recording';
    btn.textContent = 'End trip';
    if (sample) {
      $('#trip-clock').textContent = clock(sample.t);
      let km = 0;
      const xs = rec.samples;
      for (let i = 1; i < xs.length; i++) km += (((xs[i].speed ?? 0) + (xs[i - 1].speed ?? 0)) / 2) * ((xs[i].t - xs[i - 1].t) / 3600000);
      $('#trip-sub').textContent = `${show('distance', km, 1)} · autosaved every 15 s`;
      updateNotice(`${clock(sample.t)} · ${show('distance', km, 1)}`);
    }
  } else {
    $('#trip-state').textContent = state.watching ? 'Waiting for engine' : 'Ready';
    $('#trip-clock').textContent = '0:00';
    $('#trip-sub').textContent = state.settings.autoRecord ? 'Recording starts by itself when the engine runs, and ends 20 s after it stops.' : 'Tap Start trip to record.';
    btn.textContent = 'Start trip';
  }
}

// ------------------------------------------------------------------ trips & reports
async function renderTripList() {
  const list = $('#trip-list');
  const trips = (await store.all('trips')).filter((t) => t.status === 'complete');
  list.replaceChildren();
  if (!trips.length) {
    list.append(h('div', { class: 'empty' }, 'No drives yet. Connect to your car and drive: the report appears here when you park.'));
    return;
  }
  for (const t of trips) {
    const s = t.summary ?? {};
    const worst = levelOf(t.findings);
    const econ = s.lPer100km ? show('economy', s.lPer100km, 1) : null;
    list.append(h('button', { class: 'trip-row', type: 'button', onclick: () => openReport(t.id) },
      h('span', { class: 't-date' }, new Date(t.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
      h('span', { class: 't-stats' }, [show('distance', s.distanceKm, 1), duration(s.durationS), econ, t.syncedAt ? 'on PC' : null].filter(Boolean).join(' · ')),
      h('span', { class: `badge lv-${worst}` }, icon(worst, 14), `${s.health ?? '—'}`)));
  }
}

function levelOf(findings = []) {
  for (const l of ['critical', 'warn', 'info']) if (findings.some((f) => f.level === l && f.system !== 'Driving')) return l;
  return 'ok';
}

const ICONS = {
  ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  warn: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.2h.01"/>',
  critical: '<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z"/><path d="M9 9l6 6M15 9l-6 6"/>',
};
const LEVEL_WORD = { ok: 'Good', info: 'Note', warn: 'Attention', critical: 'Urgent' };
function icon(level, size = 22) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('class', 'f-icon');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('style', 'fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round');
  s.innerHTML = ICONS[level];
  return s;
}

function kpi(label, value, sub) {
  return h('div', { class: 'kpi' }, h('div', { class: 'k-label' }, label), h('div', { class: 'k-value' }, value), sub ? h('div', { class: 'k-sub' }, sub) : null);
}

function findingList(findings) {
  return h('div', { class: 'findings' }, findings.map((f) => h('div', { class: `finding` },
    h('span', { class: `lv-${f.level}` }, icon(f.level)),
    h('div', { class: 'f-head' }, h('span', { class: `f-level lv-${f.level}` }, LEVEL_WORD[f.level]), h('span', { class: 'f-sys' }, f.system)),
    h('h3', {}, f.title),
    h('p', {}, f.detail))));
}

async function openReport(id) {
  const trip = await store.get('trips', id);
  const rec = await store.get('samples', id);
  const samples = rec?.samples ?? [];
  const s = trip.summary;
  const box = $('#report');
  $('#trip-list-wrap').hidden = true;
  box.hidden = false;
  box.replaceChildren();
  const start = new Date(trip.start);

  box.append(
    h('button', { class: 'back', type: 'button', onclick: () => { box.hidden = true; $('#trip-list-wrap').hidden = false; } }, '← All drives'),
    h('div', { class: 'report-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Drive report'),
        h('h1', {}, start.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })),
        h('p', { class: 'muted' }, `${start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${new Date(trip.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ended: ${trip.reason ?? 'n/a'}${trip.recovered ? ' (recovered)' : ''}${trip.vehicle?.vin ? ` · VIN ${trip.vehicle.vin}` : ''}`)),
      h('span', { class: `badge lv-${levelOf(trip.findings)}` }, icon(levelOf(trip.findings), 14), `Health ${s.health}/100`)),
  );

  const econ = s.lPer100km ? show('economy', s.lPer100km, 1) : '—';
  const fuel = s.fuelL ? show('volume', s.fuelL, 2) : '—';
  const cost = s.fuelL && state.settings.fuelPrice ? (convert('volume', s.fuelL).value * state.settings.fuelPrice) : null;
  box.append(h('div', { class: 'kpis' },
    kpi('Distance', show('distance', s.distanceKm, 1)),
    kpi('Drive time', duration(s.durationS), `${duration(s.idleS)} idling`),
    kpi('Economy', econ, s.fuelEstimated ? 'estimated' : null),
    kpi('Fuel used', fuel, cost != null ? `≈ ${cost.toFixed(2)} cost` : null),
    kpi('Avg speed', show('speed', s.avgMovingSpeed), 'while moving'),
    kpi('Top speed', show('speed', s.maxSpeed)),
    kpi('Max RPM', num(s.maxRpm), `avg ${num(s.avgRpm)}`),
    kpi('Charging', s.chargeVolt ? `${s.chargeVolt.toFixed(2)} V` : '—', s.restingVolt ? `${s.restingVolt.toFixed(2)} V engine off` : null),
    kpi('Warm-up', s.warmupS != null ? duration(s.warmupS) : '—', s.maxCoolant != null ? `peak ${show('temp', s.maxCoolant)}` : null),
    kpi('Driving score', `${s.ecoScore}/100`, `${s.hardAccel} hard accel · ${s.hardBrake} hard brake`),
  ));

  box.append(h('h2', { class: 'section-title' }, 'Findings'), findingList(trip.findings));

  // Codes in this drive, with full explanations.
  const end = trip.dtcEnd;
  const codes = end ? [...new Set([...(end.stored ?? []), ...(end.pending ?? [])])] : [];
  if (codes.length) {
    box.append(h('h2', { class: 'section-title' }, 'Trouble codes'));
    for (const c of codes) box.append(codeCard(c, end.stored?.includes(c) ? 'stored' : 'pending'));
  }

  if (trip.misfires?.length) {
    box.append(h('h2', { class: 'section-title' }, 'Misfires per cylinder', h('span', { class: 'muted small' }, 'counted by the engine computer, latest drive')));
    box.append(h('div', { class: 'panel' }, barList(trip.misfires.map((m) => ({ label: `Cylinder ${m.cylinder}`, value: m.recent ?? 0 })))));
  }

  const group = createChartGroup();
  const pts = (key, fn = (v) => v) => samples.filter((x) => x[key] != null).map((x) => [x.t, fn(x[key])]);
  const charts = [
    lineChart({ title: 'Speed', unit: unitLabel('speed'), series: [{ name: 'Speed', color: '--series-1', points: pts('speed', (v) => convert('speed', v).value) }], group }),
    lineChart({ title: 'Engine speed', unit: 'rpm', series: [{ name: 'RPM', color: '--series-1', points: pts('rpm') }], group }),
    lineChart({ title: 'Coolant temperature', unit: unitLabel('temp'), series: [{ name: 'Coolant', color: '--series-1', points: pts('coolant', (v) => convert('temp', v).value) }], group }),
    lineChart({ title: 'Fuel trim, bank 1', unit: '%', digits: 1, series: [{ name: 'Long term', color: '--series-1', points: pts('ltft1') }, { name: 'Short term', color: '--series-2', points: pts('stft1') }], group }),
    lineChart({ title: 'Fuel trim, bank 2', unit: '%', digits: 1, series: [{ name: 'Long term', color: '--series-1', points: pts('ltft2') }, { name: 'Short term', color: '--series-2', points: pts('stft2') }], group }),
    lineChart({ title: 'Battery / charging', unit: 'V', digits: 2, series: [{ name: 'Voltage', color: '--series-1', points: pts('ecuVolt') }], group }),
    lineChart({ title: 'O2 sensors, bank 1', unit: 'V', digits: 2, series: [{ name: 'Upstream', color: '--series-1', points: pts('o2b1s1') }, { name: 'Downstream', color: '--series-2', points: pts('o2b1s2') }], group }),
    lineChart({ title: 'Engine load', unit: '%', series: [{ name: 'Load', color: '--series-1', points: pts('load') }], group }),
  ].filter(Boolean);
  if (charts.length) box.append(h('h2', { class: 'section-title' }, 'Over the drive', h('span', { class: 'muted small' }, 'touch a chart to read all of them at that moment')), h('div', { class: 'charts' }, charts));

  box.append(dataTable(samples));
  box.append(h('div', { class: 'cta no-print' },
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => download(`drive-${fileStamp(trip.start)}.csv`, toCsv(samples), 'text/csv') }, 'Export CSV'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => download(`drive-${fileStamp(trip.start)}.json`, JSON.stringify({ trip, samples }, null, 1), 'application/json') }, 'Export JSON'),
    isNative ? null : h('button', { class: 'btn ghost small', type: 'button', onclick: () => window.print() }, 'Print / PDF'),
    h('button', { class: 'btn ghost small danger', type: 'button', onclick: async () => {
      if (!await confirmBox('Delete this drive?', 'The report and its data will be removed from this phone.', 'Delete')) return;
      await store.deleteTrip(trip.id); box.hidden = true; $('#trip-list-wrap').hidden = false; renderTripList();
    } }, 'Delete')));
  window.scrollTo(0, 0);
}

const TABLE_COLS = [
  ['speed', 'Speed', 'speed'], ['rpm', 'RPM'], ['coolant', 'Coolant', 'temp'], ['load', 'Load %'],
  ['throttle', 'Throttle %'], ['stft1', 'STFT1 %', null, 1], ['ltft1', 'LTFT1 %', null, 1], ['ecuVolt', 'Volts', null, 2],
];
function dataTable(samples) {
  const rows = [];
  const carry = {};
  for (const x of samples) { Object.assign(carry, x); rows.push({ ...carry }); }
  const step = Math.max(1, Math.ceil(rows.length / 150));
  const shown = rows.filter((_, i) => i % step === 0);
  const cols = TABLE_COLS.filter(([k]) => rows.some((r) => r[k] != null));
  return h('details', { class: 'data no-print' },
    h('summary', {}, `Data table (${shown.length} of ${samples.length} readings; export CSV for all)`),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Time'), cols.map(([, l, kind]) => h('th', {}, kind ? `${l} (${unitLabel(kind)})` : l)))),
      h('tbody', {}, shown.map((r) => h('tr', {}, h('td', { class: 'num' }, clock(r.t)),
        cols.map(([k, , kind, d = 0]) => h('td', { class: 'num' }, r[k] == null ? '—' : num(kind ? convert(kind, r[k]).value : r[k], d)))))))));
}

function toCsv(samples) {
  const keys = [...new Set(samples.flatMap((s) => Object.keys(s)))].filter((k) => k !== 't');
  const head = ['time_s', ...keys.map((k) => { const d = PID_BY_KEY[k]; return d?.unit ? `${k}_${d.unit.replace(/[^\w%]/g, '')}` : k; })];
  const lines = [head.join(',')];
  for (const s of samples) lines.push([(s.t / 1000).toFixed(2), ...keys.map((k) => (s[k] == null ? '' : typeof s[k] === 'number' ? +s[k].toFixed(4) : JSON.stringify(s[k])))].join(','));
  return lines.join('\n');
}

function download(name, text, type) {
  if (isNative) { shareFile(name, text, type).catch((e) => toast(`Could not export: ${e.message}`)); return; }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const fileStamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[:T]/g, '-');

// ------------------------------------------------------------------ diagnose
function codeCard(code, kind, profile = state.profile) {
  const d = describeDtc(code, profile);
  const det = d.details;
  return h('div', { class: 'code-card' },
    h('div', {}, h('span', { class: 'code' }, code), h('span', { class: 'tag' }, kind), det ? h('span', { class: `tag lv-${det.severity}` }, LEVEL_WORD[det.severity]) : null),
    h('h3', {}, d.description),
    det ? h('p', {}, det.summary) : null,
    det ? h('div', { class: 'cols' },
      h('div', {}, h('div', { class: 'label' }, 'Likely causes, most common first'), h('ul', {}, det.causes.map((c) => h('li', {}, c)))),
      h('div', {}, h('div', { class: 'label' }, 'What to check'), h('ul', {}, det.checks.map((c) => h('li', {}, c))))) : null);
}

async function runScan() {
  const elm = state.elm;
  if (!elm) return;
  const out = $('#scan-result');
  const btn = $('#btn-scan');
  btn.disabled = true;
  out.replaceChildren(h('p', { class: 'note' }, 'Scanning…'));
  const progress = (t) => { out.firstChild.textContent = `Scanning: ${t}…`; };
  const scan = { id: Date.now(), vehicle: state.vehicle };
  try {
    progress('check engine light and monitors');
    const mon = await elm.query('0101').catch(() => []);
    const m = mon.find((x) => x[0] === 0x41 && x[1] === 0x01);
    if (m) scan.monitor = decodePid(0x01, m.slice(2));
    progress('trouble codes');
    scan.dtcs = await readDtcs(elm);
    progress('freeze frame');
    scan.freeze = await readFreezeFrame(elm);
    progress('self-test results (mode 06)');
    scan.mode06 = await readMode06(elm);
    if (state.profile) {
      progress('other modules (ABS, airbags, gauges)');
      scan.modules = await scanModules(elm, state.profile.modules, { onProgress: progress }).catch((e) => ({ error: explain(e), results: [] }));
    }
    progress('battery and counters');
    scan.voltage = await elm.readVoltage();
    scan.counters = {};
    for (const key of ['distMil', 'timeMil', 'distClr', 'timeClr', 'warmups', 'runTime', 'obdStd', 'fuelType', 'odometer']) {
      const def = PID_BY_KEY[key];
      if (elm.supported.has(def.pid)) scan.counters[key] = await elm.readPid(def.pid).catch(() => undefined);
    }
    await store.put('scans', scan);
    state.lastScan = scan;
    renderScan(scan);
    syncSoon();
  } catch (e) {
    out.replaceChildren(h('p', { class: 'note lv-critical' }, `Scan stopped: ${explain(e)}`));
  } finally {
    btn.disabled = !state.elm;
  }
}

function renderScan(scan) {
  const out = $('#scan-result');
  out.replaceChildren();
  const profile = profileFor(scan.vehicle, state.settings.car);
  const mon = scan.monitor;
  const stored = scan.dtcs?.stored ?? []; const pending = scan.dtcs?.pending ?? []; const perm = scan.dtcs?.permanent ?? [];
  const lvl = mon?.mil || stored.length ? 'warn' : pending.length ? 'info' : 'ok';
  out.append(h('div', { class: 'kpis' },
    kpi('Check engine light', mon ? (mon.mil ? 'ON' : 'Off') : '—'),
    kpi('Stored codes', String(stored.length)),
    kpi('Pending codes', String(pending.length)),
    kpi('Permanent codes', scan.dtcs?.permanent == null ? 'n/a' : String(perm.length)),
    kpi('Battery', scan.voltage ? `${scan.voltage.toFixed(1)} V` : '—'),
    scan.counters?.distClr != null ? kpi('Since codes cleared', show('distance', scan.counters.distClr), scan.counters.warmups != null ? `${scan.counters.warmups} warm-ups` : null) : null,
    scan.counters?.distMil != null ? kpi('Driven with light on', show('distance', scan.counters.distMil)) : null,
  ));
  out.append(h('p', { class: `note lv-${lvl}` }, `Scanned ${new Date(scan.id).toLocaleString()}`));

  out.append(h('h2', { class: 'section-title' }, 'Trouble codes'));
  const all = [...stored.map((c) => [c, 'stored']), ...pending.filter((c) => !stored.includes(c)).map((c) => [c, 'pending']), ...perm.filter((c) => !stored.includes(c) && !pending.includes(c)).map((c) => [c, 'permanent'])];
  if (!all.length) out.append(findingList([{ level: 'ok', system: 'Codes', title: 'No trouble codes', detail: 'No stored, pending or permanent codes from any module that answered.' }]));
  for (const [c, kind] of all) out.append(codeCard(c, kind, profile));
  if (scan.modules) renderModules(out, scan.modules, profile);

  if (scan.freeze) {
    out.append(h('h2', { class: 'section-title' }, `Freeze frame for ${scan.freeze.dtc}`, h('span', { class: 'muted small' }, 'conditions at the moment the code set')));
    out.append(h('div', { class: 'panel' }, h('dl', { class: 'kv' }, scan.freeze.values.flatMap((v) => {
      const c = convertUnit(v.unit, v.value);
      const text = PIDS[PID_BY_KEY[v.key].pid].format ? formatValue(v.key, v.value) : `${num(c.value, Math.abs(c.value) < 20 ? 1 : 0)} ${c.unit}`;
      return [h('dt', {}, v.name), h('dd', {}, text)];
    }))));
  }

  if (mon) {
    out.append(h('h2', { class: 'section-title' }, 'Readiness monitors', h('span', { class: 'muted small' }, `${mon.ignition}. Emissions tests need these complete.`)));
    out.append(findingList(mon.monitors.map((x) => ({ level: x.complete ? 'ok' : 'info', system: x.continuous ? 'Continuous' : 'Periodic', title: x.name, detail: x.complete ? 'Complete' : 'Not complete yet: needs more driving (a mix of city and highway, after a cold start).' }))));
  }

  const tests = scan.mode06?.tests ?? [];
  const mis = misfireSummary(tests);
  if (mis.length) {
    out.append(h('h2', { class: 'section-title' }, 'Misfires per cylinder', h('span', { class: 'muted small' }, 'current/last drive')));
    out.append(h('div', { class: 'panel' }, barList(mis.map((m) => ({ label: `Cylinder ${m.cylinder}`, value: m.recent ?? 0 }))),
      h('p', { class: 'note' }, `10-drive average: ${mis.map((m) => `#${m.cylinder} ${m.average ?? 0}`).join(' · ')}. One cylinder far above the rest points to its plug, coil or injector.`)));
  }
  if (tests.length) {
    const failed = tests.filter((t) => !t.pass);
    out.append(h('h2', { class: 'section-title' }, 'Self-test results', h('span', { class: `small lv-${failed.length ? 'warn' : 'ok'}` }, failed.length ? `${failed.length} outside limits` : 'all within limits')));
    out.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Test'), h('th', {}, 'Value / limits'), h('th', {}, 'Result'))),
      h('tbody', {}, [...failed, ...tests.filter((t) => t.pass)].map((t) => h('tr', {},
        h('td', {}, t.monitor, h('span', { class: 'sub' }, t.test)),
        h('td', { class: 'num' }, `${t.value} ${t.unit}`, h('span', { class: 'sub' }, `${t.min} – ${t.max}`)),
        h('td', { class: `lv-${t.pass ? 'ok' : 'warn'}` }, t.pass ? 'Pass' : 'Fail')))))));
    out.append(h('p', { class: 'note' }, 'Pass/fail compares the ECU\'s own value with its own limits. Tests marked "manufacturer" use units only the carmaker documents.'));
  } else if (scan.mode06 && !scan.mode06.supported) {
    out.append(h('p', { class: 'note' }, 'This car does not report self-test results in the standard format (pre-2008 or non-CAN).'));
  }

  if (profile) {
    out.append(h('h2', { class: 'section-title' }, `Known issues: ${profileLabel(profile)}`, h('span', { class: 'muted small' }, 'commonly reported by owners; the app cannot test these')));
    out.append(findingList(profile.knownIssues.map((k) => ({ level: 'info', system: k.system, title: k.title, detail: k.detail }))));
  }
  if (scan.probe) renderProbe(out, scan.probe);

  const v = scan.vehicle ?? {};
  out.append(h('h2', { class: 'section-title' }, 'Vehicle'));
  out.append(h('div', { class: 'panel' }, h('dl', { class: 'kv' },
    [['Car', v.model], ['Engine', profile?.engine], ['VIN', v.vin], ['Protocol', v.protocol], ['Adapter', `${v.adapter ?? ''} ${v.elmVersion ?? ''}`], ['Modules', v.ecuNames?.join(', ')],
      ['Calibration', v.calibrationIds?.join(', ')], ['OBD standard', scan.counters?.obdStd != null ? formatValue('obdStd', scan.counters.obdStd) : null],
      ['Fuel', scan.counters?.fuelType != null ? formatValue('fuelType', scan.counters.fuelType) : null], ['Sensors supported', v.supported?.length]]
      .filter(([, x]) => x != null && x !== '').flatMap(([k, x]) => [h('dt', {}, k), h('dd', {}, String(x))]))));
}

function renderModules(out, mods, profile) {
  const found = mods.results.filter((r) => r.present);
  const quiet = mods.results.filter((r) => !r.present);
  const codes = found.reduce((n, r) => n + (r.dtcs?.length ?? 0), 0);
  out.append(h('h2', { class: 'section-title' }, 'Other modules', h('span', { class: `small lv-${codes ? 'warn' : 'ok'}` }, `${found.length} answered · ${codes} code${codes === 1 ? '' : 's'}`)));
  if (mods.error || mods.adapterError) out.append(h('p', { class: 'note lv-warn' }, mods.error ?? `The adapter could not switch to other modules' addresses (${mods.adapterError}). Some cheap adapters only support the engine computer.`));
  for (const r of found) {
    out.append(h('div', { class: 'panel module' },
      h('h3', {}, r.name, h('span', { class: 'tag' }, r.dtcProtocol ?? r.protocol ?? 'answered')),
      r.ident.length ? h('dl', { class: 'kv' }, r.ident.flatMap((x) => [h('dt', {}, x.label), h('dd', { class: 'mono' }, x.value)])) : null,
      r.dtcs == null ? null : r.dtcs.length ? null : h('p', { class: 'note lv-ok' }, 'No trouble codes.'),
      ...r.notes.map((n) => h('p', { class: 'note' }, n))));
    for (const d of r.dtcs ?? []) {
      const card = codeCard(d.code, d.state, profile);
      card.querySelector('h3').textContent = `${r.name}: ${card.querySelector('h3').textContent}`;
      if (d.failure) card.querySelector('.code').append(h('span', { class: 'muted' }, `-${d.failure}`));
      out.append(card);
    }
  }
  if (!found.length && !mods.error) out.append(h('p', { class: 'note' }, 'No other module answered. Either your adapter cannot reach them, or they need the dealer\'s own protocol. The engine scan above is unaffected.'));
  if (quiet.length) out.append(h('p', { class: 'note' }, `No answer from: ${quiet.map((r) => r.name).join(', ')}. Not every car has every module.`));
}

function renderProbe(out, probe) {
  out.append(h('h2', { class: 'section-title' }, 'Deep module probe', h('span', { class: 'muted small' }, new Date(probe.at).toLocaleString())));
  out.append(h('div', { class: 'panel' },
    h('p', {}, `Modules found at addresses: ${probe.found.length ? probe.found.join(', ') : 'none'}. Data records collected: ${probe.records.length}.`),
    h('p', { class: 'note' }, 'These are raw values in Honda\'s own format. Export them (or let them sync to your PC) so they can be decoded into readings such as transmission fluid temperature.'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => download(`obd-probe-${fileStamp(probe.at)}.json`, JSON.stringify(probe, null, 2), 'application/json') }, 'Export probe data')));
}

async function doProbe() {
  if (!state.elm) return;
  const ok = await confirmBox('Deep module probe',
    'Looks for every module on the car and copies out every data record they will share. It only reads: nothing is changed. It takes about 3–10 minutes; ignition on, engine off or idling. Live data pauses meanwhile.', 'Start probe');
  if (!ok) return;
  const btn = $('#btn-probe'); btn.disabled = true;
  const note = $('#scan-note');
  try {
    const probe = await deepProbe(state.elm, { known: state.profile?.modules ?? [], onProgress: (t) => { note.textContent = t; } });
    const scan = state.lastScan ?? (await store.all('scans'))[0] ?? { id: Date.now(), vehicle: state.vehicle };
    scan.probe = probe;
    delete scan.syncedAt;
    await store.put('scans', scan);
    state.lastScan = scan;
    renderScan(scan);
    note.textContent = `Probe finished: ${probe.found.length} modules, ${probe.records.length} records.`;
    syncSoon();
  } catch (e) {
    note.textContent = `Probe stopped: ${explain(e)}`;
  } finally { btn.disabled = !state.elm; }
}

async function doClear() {
  if (!state.elm) return;
  const ok = await confirmBox('Clear trouble codes?', 'This turns off the check engine light and erases freeze-frame data and readiness monitors. The car will need several drives before it can pass an emissions test. Only clear codes after fixing the problem. Engine must be off, ignition on.', 'Clear codes');
  if (!ok) return;
  try {
    const done = await clearCodes(state.elm);
    toast(done ? 'Codes cleared.' : 'The car did not confirm. Try with the engine off and ignition on.');
    if (done) runScan();
  } catch (e) { toast(explain(e)); }
}

// ------------------------------------------------------------------ PC sync
let syncTimer = null;
let syncing = false;
async function syncNow({ quiet = true } = {}) {
  const { pcAddress, pcToken } = state.settings;
  if (!pcAddress || syncing) return;
  syncing = true;
  try {
    const r = await syncAll({ base: pcAddress, token: pcToken, store, log });
    setSyncStatus(r.ok ? `Last checked ${new Date().toLocaleTimeString()}: ${r.sent ? `sent ${r.sent} item${r.sent > 1 ? 's' : ''} to ${r.name}` : `everything is on ${r.name}`}.` : r.reason);
    if (r.ok && r.sent) { toast(`Sent ${r.sent} drive${r.sent > 1 ? 's' : ''} to ${r.name}.`); renderTripList(); }
    else if (!quiet && !r.ok) toast(r.reason);
  } catch (e) {
    setSyncStatus(`Sync failed: ${e.message}`);
  } finally { syncing = false; }
}
function syncSoon() { setTimeout(() => syncNow(), 1500); }
function setSyncStatus(t) { const el = $('#sync-status'); if (el) el.textContent = t; }
function startSyncLoop() {
  clearInterval(syncTimer);
  if (!state.settings.pcAddress) return;
  // While the app is open: try every minute, so arriving home on Wi-Fi is enough.
  syncTimer = setInterval(() => { if (document.visibilityState === 'visible' && !state.recorder?.running) syncNow(); }, 60000);
  syncNow();
}

// ------------------------------------------------------------------ settings
function applySettings() {
  setUnits(state.settings.units);
  document.documentElement.dataset.theme = state.settings.theme;
  document.querySelector('meta[name="theme-color"]').content = state.settings.theme === 'light' ? '#F7F7F9' : '#0E0F11';
}

function bindSettings() {
  const f = $('#settings');
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = !!state.settings[el.name];
    else el.value = state.settings[el.name] ?? '';
  }
  const onChange = (e) => {
    const el = e.target;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.type === 'number') v = el.value === '' ? null : Number(el.value);
    if (el.name === 'pcToken') v = v.trim().toUpperCase();
    state.settings[el.name] = v;
    store.saveSettings(state.settings);
    applySettings();
    if (el.name === 'pcAddress' || el.name === 'pcToken') startSyncLoop();
    if (el.name === 'autoRecord' && v && state.elm && !state.recorder?.running) watchForEngine();
    if (el.name === 'units' && state.elm) buildGauges();
  };
  // The PC fields live in their own panel but belong to the settings form.
  f.addEventListener('change', onChange);
  $('#sync-form').addEventListener('change', onChange);
  $('#btn-sync-test').addEventListener('click', async () => {
    setSyncStatus('Checking…');
    const r = await pingPc(state.settings.pcAddress, state.settings.pcToken).catch((e) => ({ ok: false, reason: e.message }));
    setSyncStatus(r.ok ? `Connected to ${r.name}. Drives are saved in ${r.folder}.` : r.reason);
    if (r.ok) syncNow({ quiet: false });
  });
}

// ------------------------------------------------------------------ misc
async function requestWakeLock() {
  if (isNative) {
    // The app keeps recording with the screen off; the notification keeps it alive.
    startBackgroundService('OBD Mirror is connected', 'Waiting for the engine to start');
    if (state.settings.wakeLock) state.wakeLock = (await keepScreenOn(true)) ? { native: true } : null;
    return;
  }
  if (!state.settings.wakeLock || !navigator.wakeLock) return;
  try { state.wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not granted */ }
}
function releaseWakeLock() {
  if (isNative) { keepScreenOn(false); stopBackgroundService(); state.wakeLock = null; return; }
  state.wakeLock?.release().catch(() => {}); state.wakeLock = null;
}
let lastNotice = 0;
function updateNotice(text, force = false, recording = !!state.recorder?.running) {
  if (!isNative || (!force && Date.now() - lastNotice < 30000)) return;
  lastNotice = Date.now();
  startBackgroundService(recording ? 'Recording your drive' : 'OBD Mirror is connected', text);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function init() {
  applySettings();
  bindSettings();
  for (const b of $$('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
  $('#link').addEventListener('click', () => showTab('live'));

  const note = $('#support-note');
  if (!support.ble && !support.serial) {
    note.hidden = false;
    note.textContent = window.isSecureContext
      ? 'This browser has no Bluetooth access. Open this page in Chrome on Android.'
      : 'Bluetooth needs a secure page: open this app from its https:// address, not as a file.';
    $('#btn-ble').disabled = true;
  }
  $('#btn-serial').hidden = !support.serial;
  $('#btn-ble').addEventListener('click', () => connect('ble'));
  $('#btn-serial').addEventListener('click', () => connect('serial'));
  $('#btn-demo').addEventListener('click', () => connect('demo'));
  $('#btn-disconnect').addEventListener('click', disconnect);
  $('#btn-trip').addEventListener('click', () => {
    if (state.recorder?.running) state.recorder.stop('ended by you');
    else startTrip();
  });
  $('#btn-scan').addEventListener('click', runScan);
  $('#btn-probe').addEventListener('click', doProbe);
  $('#btn-clear').addEventListener('click', doClear);
  $('.console').addEventListener('toggle', (e) => { if (e.target.open) renderLog(); });
  $('#btn-copy-log').addEventListener('click', async () => {
    await navigator.clipboard?.writeText(logLines.map((l) => l.line).join('\n'));
    toast('Log copied.');
  });
  $('#term').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#term-input');
    const cmd = input.value.trim();
    if (!cmd || !state.elm) return;
    input.value = '';
    try { await state.elm.send(cmd.toUpperCase(), 10000); } catch (err) { log('error', err.code || err.message); }
    renderLog();
  });
  $('#btn-export-all').addEventListener('click', async () => {
    const trips = await store.all('trips');
    const samples = await store.all('samples');
    const scans = await store.all('scans');
    download(`obd-mirror-backup-${fileStamp(Date.now())}.json`, JSON.stringify({ trips, samples, scans }), 'application/json');
  });
  $('#btn-wipe').addEventListener('click', async () => {
    if (!await confirmBox('Delete every drive?', 'All trip reports, data and scans on this phone will be erased. Drives already sent to your PC stay there.', 'Delete all')) return;
    await Promise.all(['trips', 'samples', 'scans'].map(store.clear));
    renderTripList();
    toast('All drives deleted.');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (state.elm && !state.wakeLock) requestWakeLock();
      if (!state.recorder?.running) syncNow();
      if (!state.elm && !state.connecting) tryAutoReconnect();
    }
  });

  recoverUnfinished().then(() => { renderTripList(); startSyncLoop(); });
  if (support.ble) tryAutoReconnect();
  if (isNative) {
    document.body.classList.add('native');
    $('#connect-panel .lede').textContent = 'Turn the key to ON (or start the engine), then pick your adapter from the list. After the first time, the app reconnects by itself whenever you open it near the car.';
  }
  store.all('scans').then((s) => { if (s[0]) { state.lastScan = s[0]; renderScan(s[0]); } });
  if (!isNative && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

init();
window.__appStarted = true;
