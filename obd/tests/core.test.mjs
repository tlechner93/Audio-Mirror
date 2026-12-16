import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResponse, Elm327 } from '../js/elm327.js';
import { decodePid, decodeMonitorStatus } from '../js/pids.js';
import { decodeDtc, parseDtcMessages, parseVin, readDtcs, readVehicleInfo, readMode06, misfireSummary, readFreezeFrame, clearCodes } from '../js/diagnostics.js';
import { describeDtc } from '../js/dtc-db.js';
import { SimulatorTransport } from '../js/simulator.js';
import { Recorder } from '../js/recorder.js';
import { analyzeTrip } from '../js/analysis.js';

test('parses single-line replies with and without spaces', () => {
  assert.deepEqual(parseResponse('41 0C 1A F8\r\r'), [[0x41, 0x0c, 0x1a, 0xf8]]);
  assert.deepEqual(parseResponse('SEARCHING...\r410C1AF8\r'), [[0x41, 0x0c, 0x1a, 0xf8]]);
});

test('parses replies from two ECUs as two messages', () => {
  const r = parseResponse('4100BE3EA813\r4100 98180001\r');
  assert.equal(r.length, 2);
});

test('reassembles multi-frame replies and trims padding', () => {
  const raw = '014\r0: 49 02 01 31 47 31\r1: 4A 43 35 34 34 34 52\r2: 37 32 35 32 33 36 37\r';
  const [m] = parseResponse(raw);
  assert.equal(m.length, 0x14);
  assert.equal(parseVin([m]), '1G1JC5444R7252367');
});

test('reports NO DATA as an error', () => {
  assert.throws(() => parseResponse('NO DATA\r'), (e) => e.code === 'NO DATA');
});

test('decodes common PIDs', () => {
  assert.equal(decodePid(0x0c, [0x1a, 0xf8]), 1726);
  assert.equal(decodePid(0x05, [0x7b]), 83);
  assert.equal(decodePid(0x0d, [0x3c]), 60);
  assert.ok(Math.abs(decodePid(0x07, [0x90]) - 12.5) < 0.01);
  assert.equal(decodePid(0x42, [0x37, 0x48]), 14.152);
});

test('decodes monitor status', () => {
  const m = decodeMonitorStatus(0x82, 0x07, 0x65, 0x04);
  assert.equal(m.mil, true);
  assert.equal(m.dtcCount, 2);
  assert.equal(m.monitors.find((x) => x.name === 'Evaporative system').complete, false);
  assert.equal(m.monitors.find((x) => x.name === 'Catalyst').complete, true);
});

test('decodes DTCs on CAN and older protocols', () => {
  assert.equal(decodeDtc(0x01, 0x71), 'P0171');
  assert.equal(decodeDtc(0xc1, 0x00), 'U0100');
  assert.deepEqual(parseDtcMessages([[0x43, 2, 0x01, 0x71, 0x03, 0x02]], 0x43, true), ['P0171', 'P0302']);
  assert.deepEqual(parseDtcMessages([[0x43, 0x01, 0x71, 0x00, 0x00, 0x00, 0x00]], 0x43, false), ['P0171']);
  assert.match(describeDtc('P0420').description, /Catalyst/);
  assert.match(describeDtc('P1234').description, /Manufacturer-specific/);
});

async function connectSim(opts = {}) {
  let clock = 0;
  const transport = new SimulatorTransport({ latency: 0, now: () => clock, ...opts });
  const elm = new Elm327(transport);
  await transport.connect();
  await elm.init();
  return { elm, transport, tick: (ms) => { clock += ms; }, now: () => clock };
}

test('full session against the simulated car', async () => {
  const { elm } = await connectSim();
  assert.equal(elm.protocol, 6);
  assert.ok(elm.isCan);
  assert.ok(elm.supported.has(0x0c));
  assert.ok(elm.supported.has(0x42));
  const codes = await readDtcs(elm);
  assert.deepEqual(codes.stored, ['P0171']);
  assert.deepEqual(codes.pending, ['P0302']);
  const info = await readVehicleInfo(elm);
  assert.equal(info.vin, '1HGCM82633A004352');
  const ff = await readFreezeFrame(elm);
  assert.equal(ff.dtc, 'P0171');
  assert.ok(ff.values.find((v) => v.key === 'rpm').value > 700);
  const m6 = await readMode06(elm);
  assert.ok(m6.supported);
  const mis = misfireSummary(m6.tests);
  assert.equal(mis.find((m) => m.cylinder === 2).recent, 41);
  assert.ok(m6.tests.some((t) => t.monitor === 'Catalyst bank 1'));
  assert.ok(await clearCodes(elm));
  assert.deepEqual((await readDtcs(elm)).stored, []);
});

test('records a drive and produces a report with the planted faults', async () => {
  const { elm, tick, now } = await connectSim({ driveSeconds: 900 });
  // Each adapter round trip costs ~60 ms of simulated time.
  const origSend = elm.send.bind(elm);
  elm.send = (cmd, t) => { tick(60); return origSend(cmd, t); };
  const start = await readDtcs(elm);
  const rec = new Recorder(elm, { now });
  const samples = await rec.start();
  assert.equal(rec.stopReason, 'engine turned off');
  assert.ok(samples.length > 300);
  const { summary, findings } = analyzeTrip(samples, { dtcStart: start, dtcEnd: start, misfires: [{ cylinder: 1, recent: 0 }, { cylinder: 2, recent: 41, average: 34 }], settings: { units: 'metric' } });
  assert.ok(summary.distanceKm > 5, `distance ${summary.distanceKm}`);
  assert.ok(summary.fuelL > 0.2);
  assert.ok(summary.lPer100km > 3 && summary.lPer100km < 20, `economy ${summary.lPer100km}`);
  assert.ok(summary.chargeVolt > 13.9);
  const titles = findings.map((f) => f.title).join(' | ');
  assert.match(titles, /lean/i);
  assert.match(titles, /Catalytic converter/);
  assert.match(titles, /Misfires on cylinder 2/);
  assert.match(titles, /Charging system normal/);
  const lean = findings.find((f) => /lean/i.test(f.title));
  assert.match(lean.detail, /vacuum leak/);
});
