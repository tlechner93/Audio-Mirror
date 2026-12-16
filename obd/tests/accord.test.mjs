// The 2008 Honda Accord profile, the other-module scan and the wideband O2 analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Elm327 } from '../js/elm327.js';
import { readVehicleInfo } from '../js/diagnostics.js';
import { describeDtc } from '../js/dtc-db.js';
import { SimulatorTransport } from '../js/simulator.js';
import { Recorder } from '../js/recorder.js';
import { analyzeTrip } from '../js/analysis.js';
import { profileFor, profileLabel } from '../js/cars.js';
import { scanModules, deepProbe, parseUdsDtcs, parseKwpDtcs } from '../js/modules.js';

async function connectAccord(opts = {}) {
  let clock = 0;
  const transport = new SimulatorTransport({ latency: 0, now: () => clock, model: 'accord2008', ...opts });
  const elm = new Elm327(transport);
  await transport.connect();
  await elm.init();
  return { elm, transport, tick: (ms) => { clock += ms; }, now: () => clock };
}

test('detects a 2008 Accord 2.4 from the VIN, and only that', () => {
  assert.equal(profileLabel(profileFor({ vin: '1HGCP26388A012345' })), '2008 Honda Accord sedan, 2.4 L');
  assert.equal(profileFor({ vin: '1HGCS12348A000000' }).detected.body, 'coupe');
  assert.equal(profileFor({ vin: '1HGCP36858A000000' }), null, 'V6 is a different engine');
  assert.equal(profileFor({ vin: '1HGCM82633A004352' }), null, '2003 Accord');
  assert.equal(profileFor({ vin: '1HGCP26388A012345' }, 'none'), null);
  assert.equal(profileFor({ vin: null }, 'honda-accord-2008-24').displacement, 2.4);
});

test('Honda codes and model-specific advice', () => {
  const p = profileFor({ vin: '1HGCP26388A012345' });
  assert.match(describeDtc('P1457', p).description, /canister/);
  assert.match(describeDtc('P1457', p).details.causes[0], /vent shut valve/);
  assert.match(describeDtc('P1457').description, /Manufacturer-specific/);
  assert.match(describeDtc('P2646', p).details.summary, /oil/);
});

test('scans the other modules and leaves live data working', async () => {
  const { elm, transport } = await connectAccord();
  const vin = (await readVehicleInfo(elm)).vin;
  const p = profileFor({ vin });
  const scan = await scanModules(elm, p.modules);
  const by = Object.fromEntries(scan.results.map((r) => [r.id, r]));
  assert.ok(by.vsa.present);
  assert.deepEqual(by.vsa.dtcs.map((d) => d.code), ['C0035']);
  assert.equal(by.vsa.ident[0].value, '57114-TA0-A030');
  assert.ok(by.srs.present);
  assert.equal(by.srs.dtcProtocol, 'KWP2000');
  assert.deepEqual(by.srs.dtcs, []);
  assert.ok(by.meter.present);
  assert.ok(!by.eps.present);
  assert.equal(transport.proto, 6);
  assert.equal(transport.header, '7DF');
  assert.ok((await elm.readPid(0x0d)) !== undefined, 'normal OBD reads work after the module scan');
});

test('module scan waits for other commands and they wait for it', async () => {
  const { elm, transport } = await connectAccord();
  const p = profileFor({ vin: '1HGCP26388A012345' });
  const scanning = scanModules(elm, p.modules);
  const during = elm.readPid(0x0c); // queued behind the scan, must not hit a module address
  await scanning;
  assert.ok((await during) !== undefined);
  assert.equal(transport.header, '7DF');
});

test('deep probe finds modules by address and copies their records', async () => {
  const { elm } = await connectAccord();
  const probe = await deepProbe(elm, { addresses: [0x10, 0x28, 0x53, 0x60, 0x99] });
  assert.deepEqual(probe.found, ['28', '53', '60']);
  assert.ok(probe.records.some((r) => r.request === '220101' && r.reply === '62010100480049'));
  assert.ok(probe.records.some((r) => r.request === '2101'));
});

test('module requests are read-only', async () => {
  const sent = [];
  const fake = { protocol: 6, exclusive: (fn) => fn({ send: async (c) => { sent.push(c); return 'OK'; }, query: async (c) => { sent.push(c); return []; } }) };
  const p = profileFor({ vin: '1HGCP26388A012345' });
  await scanModules(fake, p.modules);
  await deepProbe(fake, { addresses: [0x28] });
  const services = new Set(sent.filter((c) => !c.startsWith('AT')).map((c) => c.slice(0, 2)));
  for (const s of services) assert.ok(['3E', '19', '18', '22', '21', '1A'].includes(s), `sent service ${s}`);
});

test('decodes module trouble code formats', () => {
  assert.deepEqual(parseUdsDtcs([0x59, 0x02, 0xff, 0x40, 0x35, 0x00, 0x09, 0x81, 0x00, 0x13, 0x50]).map((d) => [d.code, d.state]), [['C0035', 'active now']]);
  assert.deepEqual(parseKwpDtcs([0x58, 0x01, 0x81, 0x23, 0x60]).map((d) => d.code), ['B0123']);
});

test('drive report on the Accord judges the converter from the rear O2 sensor', async () => {
  const { elm, tick, now } = await connectAccord({ driveSeconds: 600 });
  assert.ok(elm.supported.has(0x34));
  assert.ok(!elm.supported.has(0x14));
  const origSend = elm.send.bind(elm);
  elm.send = (cmd, t) => { tick(60); return origSend(cmd, t); };
  const rec = new Recorder(elm, { now });
  const samples = await rec.start();
  assert.ok(samples.some((s) => s.afLambda1 > 0.9 && s.afLambda1 < 1.1));
  const { summary, findings } = analyzeTrip(samples, { settings: { units: 'imperial', displacement: 2.4 } });
  assert.ok(Math.abs(summary.o2.upLambda - 1) < 0.03, `lambda ${summary.o2.upLambda}`);
  assert.ok(findings.some((f) => f.title === 'Air-fuel sensor on target'));
  assert.ok(findings.some((f) => /Catalytic converter may be wearing out/.test(f.title)), findings.map((f) => f.title).join(' | '));
});
