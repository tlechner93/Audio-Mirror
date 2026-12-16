// Turns a trip's raw samples into a summary and a list of findings.
// Every number is metric; thresholds come from common service-manual guidance
// and are deliberately conservative: a finding says what was seen and why it matters.

const GAS = { afr: 14.7, density: 745 }; // g/L
const DIESEL = { afr: 14.5, density: 832 };

export function analyzeTrip(rawSamples, ctx = {}) {
  const settings = ctx.settings ?? {};
  IMPERIAL = settings.units !== 'metric';
  // Drop the engine-off tail the recorder waits through before ending a trip.
  let last = rawSamples.length - 1;
  while (last > 0 && !(rawSamples[last].rpm > 0)) last--;
  const samples = rawSamples.slice(0, Math.min(rawSamples.length, last + 2));
  const findings = [];
  const add = (level, system, title, detail) => findings.push({ level, system, title, detail });

  const s = { samples: samples.length };
  if (samples.length < 2) {
    return { summary: s, findings: [{ level: 'info', system: 'Trip', title: 'Too short to analyse', detail: 'Fewer than two readings were recorded.' }] };
  }

  // Fill slow-sampled values forward so every row has the latest reading.
  const rows = [];
  const carry = {};
  for (const x of samples) { Object.assign(carry, x); rows.push({ ...carry }); }

  const diesel = ctx.vehicle?.fuelType === 4 || ctx.vehicle?.fuelType === 19 || settings.fuel === 'diesel';
  const fuelK = diesel ? DIESEL : GAS;

  let distance = 0; let fuel = 0; let fuelEstimated = false;
  let moving = 0; let idle = 0; let engineOn = 0;
  let rpmSum = 0; let highRpm = 0;
  let maxSpeed = 0; let maxRpm = 0; let maxCoolant = -Infinity; let maxLoad = 0;
  let hardAccel = 0; let hardBrake = 0;
  const accelEvents = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1]; const b = rows[i];
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > 30) continue;
    const v = ((a.speed ?? 0) + (b.speed ?? 0)) / 2;
    distance += (v * dt) / 3600;
    const on = b.rpm > 0;
    if (on) {
      engineOn += dt;
      rpmSum += b.rpm * dt;
      if (b.rpm > (diesel ? 3200 : 4000)) highRpm += dt;
      if (v < 2) idle += dt; else moving += dt;
      const lph = fuelFlow(b, fuelK, diesel, settings);
      if (lph != null) { fuel += (lph.value * dt) / 3600; fuelEstimated ||= lph.estimated; }
    }
    maxSpeed = Math.max(maxSpeed, b.speed ?? 0);
    maxRpm = Math.max(maxRpm, b.rpm ?? 0);
    maxLoad = Math.max(maxLoad, b.load ?? 0);
    if (b.coolant != null) maxCoolant = Math.max(maxCoolant, b.coolant);
    // Acceleration over at least half a second to keep sensor noise out.
    if (dt >= 0.4 && a.speed != null && b.speed != null) {
      const acc = (b.speed - a.speed) / 3.6 / dt;
      if (acc > 3.0 && (!accelEvents.length || b.t - accelEvents.at(-1).t > 4000)) { hardAccel++; accelEvents.push({ t: b.t, kind: 'accel', value: acc }); }
      if (acc < -3.5 && (!accelEvents.length || b.t - accelEvents.at(-1).t > 4000)) { hardBrake++; accelEvents.push({ t: b.t, kind: 'brake', value: acc }); }
    }
  }

  Object.assign(s, {
    durationS: (rows.at(-1).t - rows[0].t) / 1000,
    engineOnS: engineOn, movingS: moving, idleS: idle,
    distanceKm: distance, maxSpeed, maxRpm,
    avgSpeed: moving > 0 ? (distance / (moving + idle)) * 3600 : 0,
    avgMovingSpeed: moving > 0 ? (distance / moving) * 3600 : 0,
    avgRpm: engineOn ? rpmSum / engineOn : 0,
    maxLoad, highRpmS: highRpm, hardAccel, hardBrake,
    fuelL: fuel || null, fuelEstimated,
    lPer100km: fuel && distance > 0.5 ? (fuel / distance) * 100 : null,
    maxCoolant: Number.isFinite(maxCoolant) ? maxCoolant : null,
  });
  s.events = accelEvents;
  if (s.fuelL && settings.fuelPrice) s.fuelCost = s.fuelL * settings.fuelPrice;

  thermal(rows, s, add, ctx);
  trims(rows, s, add);
  electrical(rows, s, add);
  oxygen(rows, s, add);
  driving(s, add, diesel);
  codes(ctx, s, add);
  history(ctx, s, add);

  // Most serious first.
  const order = { critical: 0, warn: 1, info: 2, ok: 3 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  s.health = healthScore(findings);
  return { summary: s, findings };
}

function fuelFlow(r, k, diesel, settings) {
  if (r.fuelRate != null) return { value: r.fuelRate, estimated: false };
  if (diesel) return null; // diesels run lean; air flow does not give fuel flow
  const lambda = r.lambdaCmd > 0.5 && r.lambdaCmd < 1.5 ? r.lambdaCmd : 1;
  let maf = r.maf;
  if (maf == null && r.map != null && r.iat != null && r.rpm != null) {
    // Speed-density estimate: air mass from manifold pressure, temperature and engine size.
    const disp = settings.displacement || 2.0;
    maf = (r.rpm / 120) * (r.map * 1000 / (287.05 * (r.iat + 273.15))) * (disp / 1000) * 0.85 * 1000;
    return { value: (maf / (k.afr * lambda) / k.density) * 3600, estimated: true };
  }
  if (maf == null) return null;
  return { value: (maf / (k.afr * lambda) / k.density) * 3600, estimated: false };
}

function thermal(rows, s, add, ctx) {
  const withTemp = rows.filter((r) => r.coolant != null);
  if (!withTemp.length) return;
  const startTemp = withTemp[0].coolant;
  s.startCoolant = startTemp;
  const warm = withTemp.find((r) => r.coolant >= 75);
  s.warmupS = warm && startTemp < 50 ? (warm.t - withTemp[0].t) / 1000 : null;
  const over = withTemp.filter((r) => r.coolant >= 108).length;
  const ambient = rows.find((r) => r.ambient != null)?.ambient;

  if (s.maxCoolant >= 112) {
    add('critical', 'Cooling', 'Engine overheated', `Coolant reached ${T(s.maxCoolant)}. Normal is about ${TR(85, 105)}. Check the coolant level (with the engine cold) and the radiator fans before driving again.`);
  } else if (over > 2) {
    add('warn', 'Cooling', 'Engine ran hot', `Coolant reached ${T(s.maxCoolant)}. Normal is about ${TR(85, 105)}. Watch this in the next few drives; check the coolant level.`);
  }
  if (startTemp < 50 && s.engineOnS > 900 && s.maxCoolant < 75) {
    add('warn', 'Cooling', 'Engine never warmed up', `After ${Math.round(s.engineOnS / 60)} minutes the coolant only reached ${T(s.maxCoolant)}${ambient != null ? ` (outside: ${T(ambient)})` : ''}. A thermostat stuck open is the usual cause; it hurts fuel economy and heater output and can set P0128.`);
  } else if (s.warmupS != null) {
    const slow = s.warmupS > 900 && (ambient == null || ambient > 0);
    add(slow ? 'info' : 'ok', 'Cooling', slow ? 'Slow warm-up' : 'Warm-up normal',
      `Coolant went from ${T(startTemp)} to ${T(75)} in ${Math.floor(s.warmupS / 60)} min ${Math.round(s.warmupS % 60)} s.${slow ? ' More than 15 minutes can mean the thermostat is opening early.' : ''}`);
  } else if (s.maxCoolant != null && s.maxCoolant < 108) {
    add('ok', 'Cooling', 'Temperature normal', `Coolant peaked at ${T(s.maxCoolant)}.`);
  }
}

// Fuel trims: how much fuel the computer adds (+) or removes (−) to keep the mixture right.
function trims(rows, s, add) {
  const closed = rows.filter((r) => r.rpm > 0 && (r.coolant == null || r.coolant > 70) && (r.fuelSys == null || r.fuelSys === 2));
  const banks = [];
  for (const b of [1, 2]) {
    const pts = closed.filter((r) => r[`ltft${b}`] != null);
    if (pts.length < 5) continue;
    const total = (r) => r[`ltft${b}`] + (r[`stft${b}`] ?? 0);
    const idlePts = pts.filter((r) => (r.speed ?? 0) < 2 && r.rpm < 1100);
    const cruisePts = pts.filter((r) => (r.speed ?? 0) > 40);
    const bank = {
      bank: b,
      total: avg(pts.map(total)),
      ltft: avg(pts.map((r) => r[`ltft${b}`])),
      stft: avg(pts.map((r) => r[`stft${b}`] ?? 0)),
      idle: idlePts.length >= 3 ? avg(idlePts.map(total)) : null,
      cruise: cruisePts.length >= 3 ? avg(cruisePts.map(total)) : null,
    };
    banks.push(bank);
  }
  s.trims = banks;
  if (!banks.length) return;

  for (const b of banks) {
    const name = banks.length > 1 ? ` (bank ${b.bank})` : '';
    const mag = Math.abs(b.total);
    const dir = b.total > 0 ? 'lean' : 'rich';
    const detail = [`Average total fuel trim ${sign(b.total)}% (long-term ${sign(b.ltft)}%, short-term ${sign(b.stft)}%). Healthy is within ±10%.`];
    if (b.idle != null && b.cruise != null) detail.push(`At idle ${sign(b.idle)}%, at cruise ${sign(b.cruise)}%.`);
    if (dir === 'lean' && mag > 8 && b.idle != null && b.cruise != null) {
      if (b.idle - b.cruise > 4) detail.push('Leaner at idle than at speed: the classic sign of a vacuum leak (cracked hose, intake gasket, PCV valve), because a fixed leak matters most when little air is flowing.');
      else if (b.cruise - b.idle > 4) detail.push('Leaner at speed than at idle: points to fuel delivery (weak pump, clogged filter or injectors) or a MAF sensor reading low at high flow.');
      else detail.push('About the same at idle and speed: a dirty MAF sensor or an exhaust leak before the O2 sensor are common causes.');
    }
    if (dir === 'rich' && mag > 8) detail.push('The computer is removing fuel: look for a leaking injector, high fuel pressure, a clogged air filter or a MAF reading high.');
    if (mag > 20) add('critical', 'Fuel', `Fuel mixture far too ${dir}${name}`, detail.join(' '));
    else if (mag > 10) add('warn', 'Fuel', `Fuel mixture running ${dir}${name}`, detail.join(' '));
    else if (mag > 7) add('info', 'Fuel', `Fuel trim slightly ${dir}${name}`, detail.join(' '));
    else add('ok', 'Fuel', `Fuel mixture healthy${name}`, detail[0]);
  }
  if (banks.length === 2 && Math.abs(banks[0].total - banks[1].total) > 10) {
    add('warn', 'Fuel', 'Banks disagree', `Bank 1 is at ${sign(banks[0].total)}% and bank 2 at ${sign(banks[1].total)}%. When only one side is off, the cause is on that side: an intake gasket, injector or exhaust leak there.`);
  }
}

function electrical(rows, s, add) {
  const running = rows.filter((r) => r.rpm > 500 && r.ecuVolt != null && r.t > 5000);
  const off = rows.filter((r) => !(r.rpm > 0) && r.ecuVolt != null);
  if (off.length) s.restingVolt = off[0].ecuVolt;
  if (!running.length) return;
  const v = running.map((r) => r.ecuVolt);
  s.chargeVolt = avg(v);
  s.minVolt = Math.min(...v);
  s.maxVolt = Math.max(...v);
  if (s.chargeVolt < 13.0) add('critical', 'Electrical', 'Battery is not being charged', `Voltage averaged ${s.chargeVolt.toFixed(2)} V with the engine running. A working alternator gives about 13.5–14.8 V. The battery is draining while you drive; have the alternator and belt checked soon.`);
  else if (s.chargeVolt < 13.4) add('warn', 'Electrical', 'Weak charging', `Voltage averaged ${s.chargeVolt.toFixed(2)} V with the engine running (normal 13.5–14.8 V). Check the battery terminals and have the alternator tested.`);
  else if (s.maxVolt > 15.2) add('warn', 'Electrical', 'Overcharging', `Voltage reached ${s.maxVolt.toFixed(2)} V. Above about 15 V the regulator is failing and can boil the battery or damage electronics.`);
  else add('ok', 'Electrical', 'Charging system normal', `${s.chargeVolt.toFixed(2)} V average with the engine running (normal 13.5–14.8 V).`);
  if (s.restingVolt != null && s.restingVolt < 12.2) {
    add('warn', 'Electrical', 'Battery low before starting', `Battery read ${s.restingVolt.toFixed(2)} V with the engine off. A healthy, charged battery rests at 12.4–12.7 V. Expect slow cranking in cold weather.`);
  }
}

// Narrowband O2 sensors swing between ~0.1 V (lean) and ~0.9 V (rich).
// Upstream should switch briskly; downstream (after the catalyst) should stay steady.
function oxygen(rows, s, add) {
  const wideKey = ['afLambda1', 'lambda1'].find((k) => rows.some((r) => r[k] != null));
  if (wideKey && !rows.some((r) => r.o2b1s1 != null)) { widebandOxygen(rows, s, add, wideKey); return; }
  const cruise = rows.filter((r) => r.rpm > 1200 && (r.coolant == null || r.coolant > 70) && (r.fuelSys == null || r.fuelSys === 2) && r.o2b1s1 != null);
  if (cruise.length < 30) return;
  // Count crossings of 0.45 V only within continuous stretches of cruising.
  let span = 0; let up = 0; let down = 0; let hasDown = false;
  const prev = {};
  for (let i = 0; i < cruise.length; i++) {
    const r = cruise[i];
    const gap = i ? r.t - cruise[i - 1].t : Infinity;
    if (gap > 3000) { prev.up = prev.down = undefined; } else span += gap / 1000;
    const u = r.o2b1s1 > 0.45;
    if (prev.up !== undefined && u !== prev.up) up++;
    prev.up = u;
    if (r.o2b1s2 != null) {
      hasDown = true;
      const d = r.o2b1s2 > 0.45;
      if (prev.down !== undefined && d !== prev.down) down++;
      prev.down = d;
    }
  }
  if (span < 30) return;
  const sampleRate = cruise.length / span;
  s.o2 = { upSwitchesPerMin: (up / span) * 60, sampleRate };
  if (hasDown) s.o2.downSwitchesPerMin = (down / span) * 60;
  if (!hasDown) down = null;
  const upMax = Math.max(...cruise.map((r) => r.o2b1s1));
  const upMin = Math.min(...cruise.map((r) => r.o2b1s1));
  // A wideband sensor reports through other PIDs; a flat 0.45 V here is not a fault.
  if (upMax - upMin < 0.2) return;

  // Slow polling cannot see fast switching, so only judge speed with enough samples.
  if (sampleRate >= 2.5) {
    if (s.o2.upSwitchesPerMin < 10) add('info', 'Emissions', 'Upstream O2 sensor is slow', `It switched ${s.o2.upSwitchesPerMin.toFixed(0)} times a minute while cruising warm. A healthy sensor usually switches 20+ times. A lazy sensor wastes fuel; it often precedes P0133.`);
    else add('ok', 'Emissions', 'Upstream O2 sensor active', `Switching about ${s.o2.upSwitchesPerMin.toFixed(0)} times a minute while cruising.`);
  }
  if (down != null && up > 10) {
    const ratio = down / up;
    s.o2.ratio = ratio;
    if (ratio > 0.6) add('warn', 'Emissions', 'Catalytic converter may be wearing out', `The downstream O2 sensor switched ${ratio >= 0.95 ? 'about as often as' : `${Math.round(ratio * 100)}% as often as`} the upstream one. A healthy converter stores oxygen and keeps the downstream sensor steady; when it starts copying the upstream sensor, efficiency is dropping (the road to P0420).`);
    else if (ratio > 0.35) add('info', 'Emissions', 'Catalytic converter: keep an eye on it', `Downstream sensor activity is ${Math.round(ratio * 100)}% of upstream. Healthy converters are usually well under 30%.`);
    else add('ok', 'Emissions', 'Catalytic converter looks healthy', `Downstream O2 sensor stayed steady (${Math.round(ratio * 100)}% of upstream activity).`);
  }
}

// Cars like the Honda Accord use a wideband air-fuel sensor upstream: it reports the
// mixture directly (lambda 1.00 = ideal) instead of switching. The catalyst is then
// judged from the downstream sensor alone, which should stay steady.
function widebandOxygen(rows, s, add, key) {
  const cruise = rows.filter((r) => r.rpm > 1200 && (r.coolant == null || r.coolant > 70) && (r.fuelSys == null || r.fuelSys === 2) && r[key] > 0.5 && r[key] < 1.6);
  if (cruise.length < 30) return;
  const lam = cruise.reduce((a, r) => a + r[key], 0) / cruise.length;
  s.o2 = { upLambda: lam };
  if (lam < 0.96) add('warn', 'Emissions', 'Mixture rich while cruising', `The air-fuel sensor averaged λ ${lam.toFixed(3)} with a warm engine (ideal is 1.00). Rich running wastes fuel and can damage the catalytic converter: look for leaking injectors, high fuel pressure or a faulty air-fuel sensor.`);
  else if (lam > 1.04) add('warn', 'Emissions', 'Mixture lean while cruising', `The air-fuel sensor averaged λ ${lam.toFixed(3)} with a warm engine (ideal is 1.00). Check the fuel trims finding above; vacuum leaks and weak fuel delivery are the usual causes.`);
  else add('ok', 'Emissions', 'Air-fuel sensor on target', `Averaged λ ${lam.toFixed(3)} while cruising warm (ideal 1.00).`);

  const down = cruise.filter((r) => r.o2b1s2 != null);
  if (down.length < 30) return;
  let span = 0; let flips = 0; let prev;
  for (let i = 0; i < down.length; i++) {
    const gap = i ? down[i].t - down[i - 1].t : Infinity;
    if (gap > 3000) prev = undefined; else span += gap / 1000;
    const hi = down[i].o2b1s2 > 0.45;
    if (prev !== undefined && hi !== prev) flips++;
    prev = hi;
  }
  if (span < 60 || down.length / span < 1) return; // too few readings to see switching
  const perMin = (flips / span) * 60;
  const avg = down.reduce((a, r) => a + r.o2b1s2, 0) / down.length;
  s.o2.downSwitchesPerMin = perMin;
  s.o2.downAvg = avg;
  if (perMin > 10) add('warn', 'Emissions', 'Catalytic converter may be wearing out', `The O2 sensor after the converter switched ${perMin.toFixed(0)} times a minute while cruising. A healthy converter keeps it steady (around 0.6–0.8 V). Check the catalyst self-test in a full scan; this is the road to P0420.`);
  else if (perMin > 5) add('info', 'Emissions', 'Catalytic converter: keep an eye on it', `The sensor after the converter switched ${perMin.toFixed(0)} times a minute. Healthy converters are usually steadier than that.`);
  else add('ok', 'Emissions', 'Catalytic converter looks healthy', `The sensor after the converter stayed steady (average ${avg.toFixed(2)} V, ${perMin.toFixed(1)} switches a minute).`);
}

function driving(s, add, diesel) {
  const idlePct = s.engineOnS ? (s.idleS / s.engineOnS) * 100 : 0;
  s.idlePct = idlePct;
  let score = 100;
  const hours = Math.max(s.engineOnS / 3600, 0.1);
  score -= Math.min(30, (s.hardAccel / hours) * 2);
  score -= Math.min(30, (s.hardBrake / hours) * 3);
  score -= Math.min(15, (s.highRpmS / Math.max(s.engineOnS, 1)) * 150);
  score -= Math.min(15, Math.max(0, idlePct - 25) * 0.5);
  s.ecoScore = Math.max(0, Math.round(score));
  const bits = [];
  if (s.hardAccel) bits.push(`${s.hardAccel} hard acceleration${s.hardAccel > 1 ? 's' : ''}`);
  if (s.hardBrake) bits.push(`${s.hardBrake} hard braking event${s.hardBrake > 1 ? 's' : ''}`);
  if (s.highRpmS > 10) bits.push(`${Math.round(s.highRpmS)} s above ${diesel ? 3200 : 4000} rpm`);
  if (idlePct > 30 && s.engineOnS > 300) bits.push(`${Math.round(idlePct)}% of the time idling`);
  add(s.ecoScore >= 70 ? 'ok' : 'info', 'Driving', `Driving score ${s.ecoScore}/100`, bits.length ? `${bits.join(', ')}.` : 'Smooth driving: no hard acceleration or braking detected.');
}

function codes(ctx, s, add) {
  const before = new Set([...(ctx.dtcStart?.stored ?? []), ...(ctx.dtcStart?.pending ?? [])]);
  const end = ctx.dtcEnd;
  if (!end) return;
  const all = [...new Set([...(end.stored ?? []), ...(end.pending ?? [])])];
  s.newCodes = all.filter((c) => !before.has(c));
  if (s.newCodes.length) add('critical', 'Codes', `New trouble code${s.newCodes.length > 1 ? 's' : ''} during this drive`, `${s.newCodes.join(', ')} appeared while driving. See the Diagnose tab for what it means and what to check.`);
  if (end.stored?.length) add('warn', 'Codes', 'Check engine codes stored', `${end.stored.join(', ')}.`);
  if (end.pending?.length) add('info', 'Codes', 'Pending codes', `${end.pending.join(', ')}: the car has seen a fault once and will turn on the check engine light if it repeats on the next drive.`);
  if (!all.length) add('ok', 'Codes', 'No trouble codes', 'No stored or pending codes at the end of the drive.');

  const mis = ctx.misfires ?? [];
  const bad = mis.filter((m) => (m.recent ?? 0) > 5 || (m.average ?? 0) > 5);
  if (bad.length) {
    const worst = bad.sort((a, b) => (b.recent ?? 0) - (a.recent ?? 0))[0];
    add('warn', 'Ignition', `Misfires on cylinder ${bad.map((m) => m.cylinder).join(', ')}`,
      `The engine computer counted ${worst.recent ?? 0} misfires on cylinder ${worst.cylinder} in the latest drive (10-drive average ${worst.average ?? 0}). Other cylinders: ${mis.filter((m) => !bad.includes(m)).map((m) => `#${m.cylinder} ${m.recent ?? 0}`).join(', ') || 'n/a'}. One cylinder standing out points at its spark plug, coil or injector.`);
  } else if (mis.length) {
    add('ok', 'Ignition', 'No significant misfires', `Per-cylinder misfire counts are low (${mis.map((m) => `#${m.cylinder}: ${m.recent ?? 0}`).join(', ')}).`);
  }
}

// Compare with recent trips to catch slow drift before it sets a code.
function history(ctx, s, add) {
  const past = (ctx.history ?? []).filter((h) => h.summary);
  if (past.length < 3) return;
  const recent = past.slice(0, 8);
  const trimHist = recent.map((h) => h.summary.trims?.[0]?.total).filter((x) => x != null);
  if (s.trims?.[0] && trimHist.length >= 3) {
    const baseline = avg(trimHist);
    const delta = s.trims[0].total - baseline;
    s.trimDrift = delta;
    if (Math.abs(delta) > 5) add('info', 'Trend', 'Fuel trim drifting', `This drive's fuel trim (${sign(s.trims[0].total)}%) moved ${sign(delta)} points from your recent average (${sign(baseline)}%). Something changed in the air or fuel system.`);
  }
  const econHist = recent.map((h) => h.summary.lPer100km).filter((x) => x != null);
  if (s.lPer100km && econHist.length >= 3) {
    const baseline = avg(econHist);
    s.econVsAvg = (s.lPer100km - baseline) / baseline;
    if (s.econVsAvg > 0.2) add('info', 'Trend', 'Fuel economy worse than usual', `Used ${Math.round(s.econVsAvg * 100)}% more fuel per distance than your recent average. Short trips, traffic and cold weather all do this; if it persists with normal driving, look at tyre pressure, fuel trims and the O2 sensors.`);
  }
  const voltHist = recent.map((h) => h.summary.chargeVolt).filter((x) => x != null);
  if (s.chargeVolt && voltHist.length >= 3 && avg(voltHist) - s.chargeVolt > 0.4) {
    add('info', 'Trend', 'Charging voltage dropping', `${s.chargeVolt.toFixed(2)} V today vs ${avg(voltHist).toFixed(2)} V on recent drives. An early sign of a tired alternator or loose belt.`);
  }
}

function healthScore(findings) {
  const pen = { critical: 30, warn: 12, info: 3, ok: 0 };
  return Math.max(0, 100 - findings.filter((f) => f.system !== 'Driving' && f.system !== 'Trend').reduce((sum, f) => sum + pen[f.level], 0));
}

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sign = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
const fmt = (x) => Math.round(x);
let IMPERIAL = true;
// Temperatures in findings follow the user's unit setting.
const T = (c) => (IMPERIAL ? `${Math.round(c * 9 / 5 + 32)} °F` : `${Math.round(c)} °C`);
const TR = (a, b) => (IMPERIAL ? `${Math.round(a * 9 / 5 + 32)}–${Math.round(b * 9 / 5 + 32)} °F` : `${a}–${b} °C`);
