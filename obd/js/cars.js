// Car profiles: what the app knows about a specific model beyond the OBD2 standard.
// A profile is picked from the VIN (or chosen in Settings).

const ACCORD_YEARS = { 8: 2008, 9: 2009, A: 2010, B: 2011, C: 2012 };

// Codes Honda defines itself (P1xxx), and extra advice for generic codes as they
// show up on this engine. Shown in place of the generic text when this car is detected.
const C = (severity, summary, causes, checks) => ({ severity, summary, causes, checks });

const HONDA_CODES = {
  P1456: 'EVAP system leak, fuel tank side (Honda)',
  P1457: 'EVAP system leak, canister side (Honda)',
  P1259: 'VTEC system malfunction (Honda)',
  P1009: 'Variable valve timing (VTC) advance malfunction (Honda)',
  P1297: 'Electrical load detector circuit low voltage (Honda)',
  P1298: 'Electrical load detector circuit high voltage (Honda)',
};

const ACCORD_DETAILS = {
  P1456: C('info', 'The evaporative system on the fuel-tank side failed its leak test. No effect on how the car drives.',
    ['Gas cap loose, worn seal or not clicked tight', 'Cracked fuel filler neck', 'Fuel tank pressure sensor or EVAP two-way valve'],
    ['Tighten the cap until it clicks; replace it if the seal is cracked (cheap, fixes this most often)', 'The light goes out by itself after a few drives once the leak is gone']),
  P1457: C('info', 'The evaporative system on the charcoal-canister side failed its leak test. Very common on Hondas of this era. No effect on how the car drives.',
    ['EVAP canister vent shut valve sticking (the usual culprit)', 'Cracked canister or hose near the rear of the car', 'Gas cap'],
    ['Check the gas cap first', 'Inspect the canister and vent shut valve near the fuel tank for cracks, dirt or corrosion', 'A shop smoke test finds the leak quickly']),
  P2646: C('warn', 'The VTEC rocker arm system did not switch as commanded. On this engine it is almost always about oil.',
    ['Engine oil low or overdue for a change', 'Clogged screen in the rocker arm oil control solenoid', 'Rocker arm oil pressure switch failing', 'Faulty rocker arm oil control solenoid'],
    ['Check the dipstick right away; these engines can burn oil between changes', 'Change oil and filter with the grade on the oil cap', 'Clean or replace the screen/gasket under the VTEC solenoid', 'Replace the oil pressure switch if the code returns']),
  P2647: C('warn', 'The VTEC rocker arm system appears stuck on. Usually oil level, oil condition or the oil pressure switch.',
    ['Engine oil low or dirty', 'Rocker arm oil pressure switch', 'Rocker arm oil control solenoid stuck'],
    ['Check oil level and condition', 'Change oil, then clear the code and drive', 'Test the oil pressure switch and solenoid if it returns']),
  P0011: C('warn', 'The intake cam timing (VTC) is not following the engine computer. On this engine, oil and the VTC actuator are the usual suspects.',
    ['Low or old oil', 'VTC oil control solenoid screen clogged', 'Worn VTC actuator (often rattles for a second on cold starts)', 'Stretched timing chain (high mileage)'],
    ['Check oil level and change the oil', 'Listen for a brief rattle at cold start', 'Clean or replace the VTC oil control solenoid']),
  P0128: C('info', 'The engine is warming up too slowly. On Hondas this is very often a thermostat stuck partly open.',
    ['Thermostat stuck open', 'Coolant temperature sensor', 'Low coolant'],
    ['Watch the warm-up curve in the trip report: it should reach 80 °C (176 °F) within about 10 minutes', 'Replace the thermostat with a Honda one and refill with Honda Type 2 coolant']),
  P0420: C('warn', 'The catalytic converter is not cleaning the exhaust as well as it should.',
    ['Worn catalytic converter (common past 150,000 miles)', 'Exhaust leak before the rear O2 sensor', 'Failing rear O2 sensor', 'Engine burning oil, which poisons the converter'],
    ['Fix any misfire or oil burning first', 'Check for exhaust leaks at the flex pipe and manifold', 'Compare the rear O2 sensor reading: on a healthy converter it stays steady']),
};

const ACCORD = {
  id: 'honda-accord-2008-24',
  name: 'Honda Accord 2.4 L (2008–2012)',
  engine: '2.4 L i-VTEC 4-cylinder (K24)',
  displacement: 2.4,
  tankLitres: 70, // 18.5 US gal
  // The upstream sensor is a wideband air-fuel sensor; the downstream is a normal O2 sensor.
  widebandUpstream: true,
  match(vin) {
    if (!vin || vin.length !== 17) return null;
    if (!/^(1HG|JHM)/.test(vin)) return null;
    const body = vin.slice(3, 6);
    if (!['CP2', 'CS1'].includes(body)) return null;
    const year = ACCORD_YEARS[vin[9]];
    if (!year) return null;
    return { year, body: body === 'CP2' ? 'sedan' : 'coupe' };
  },
  label: (m) => `${m.year} Honda Accord ${m.body}, 2.4 L`,
  codes: HONDA_CODES,
  details: ACCORD_DETAILS,
  // Diagnostic addresses Honda uses on CAN (29-bit 18DAxxF1). Not every car has every
  // module; the scan reports which answered.
  modules: [
    { id: 'pcm', name: 'Engine and transmission computer (PCM)', can29: 0x10 },
    { id: 'pcm11', name: 'Engine computer (standard address)', can11: 0x7e0 },
    { id: 'tcm', name: 'Transmission computer', can29: 0x1e },
    { id: 'vsa', name: 'Stability control and ABS (VSA)', can29: 0x28 },
    { id: 'eps', name: 'Electric power steering', can29: 0x30 },
    { id: 'srs', name: 'Airbags (SRS)', can29: 0x53 },
    { id: 'meter', name: 'Gauge cluster', can29: 0x60 },
    { id: 'gateway', name: 'Gateway', can29: 0xef },
  ],
  knownIssues: [
    { system: 'Brakes', title: 'Rear brake pads wear out early', detail: 'Widely reported on 2008–2010 Accords, and the subject of a class-action settlement. Have the rear pad thickness checked at every oil change.' },
    { system: 'Engine oil', title: 'Can burn oil between changes', detail: 'Some 4-cylinder Accords of this generation use oil because of sticking piston rings. The app cannot see the oil level: check the dipstick every few fill-ups. Low oil also triggers VTEC/VTC codes (P2646, P0011).' },
    { system: 'Engine', title: 'Rattle for a second on cold starts', detail: 'Commonly the VTC actuator on the intake cam. Harmless at first; if it gets longer or P0011 appears, have it replaced.' },
    { system: 'A/C', title: 'A/C blows warm on hot days', detail: 'Often the compressor clutch gap or relay rather than a refrigerant leak. Worth checking before replacing the compressor.' },
    { system: 'Mounts', title: 'Vibration at a stop in Drive', detail: 'Worn engine mounts (especially the front and rear torque mounts) are common at this age.' },
    { system: 'Transmission', title: 'Use Honda ATF DW-1 only', detail: 'The automatic is sensitive to fluid type. Drain-and-fill with genuine DW-1; avoid "universal" fluids and power flushes.' },
  ],
};

export const PROFILES = [ACCORD];

// Pick a profile: an explicit choice in Settings wins, then the VIN.
export function profileFor(vehicle, choice = 'auto') {
  if (choice === 'none') return null;
  if (choice && choice !== 'auto') {
    const p = PROFILES.find((x) => x.id === choice);
    return p ? { ...p, detected: null } : null;
  }
  for (const p of PROFILES) {
    const m = p.match(vehicle?.vin);
    if (m) return { ...p, detected: m };
  }
  return null;
}

export function profileLabel(p) {
  if (!p) return null;
  return p.detected && p.label ? p.label(p.detected) : p.name;
}
