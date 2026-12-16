// Generic (SAE-defined) trouble code descriptions, plus likely causes and
// checks for the codes drivers see most. Manufacturer codes (P1xxx, P3xxx, etc.)
// fall back to a description of the code's structure.

const D = `
P0010 Intake camshaft position actuator circuit (bank 1)
P0011 Intake camshaft timing over-advanced or system performance (bank 1)
P0012 Intake camshaft timing over-retarded (bank 1)
P0013 Exhaust camshaft position actuator circuit (bank 1)
P0014 Exhaust camshaft timing over-advanced or system performance (bank 1)
P0015 Exhaust camshaft timing over-retarded (bank 1)
P0016 Crankshaft/camshaft position correlation (bank 1 sensor A)
P0017 Crankshaft/camshaft position correlation (bank 1 sensor B)
P0018 Crankshaft/camshaft position correlation (bank 2 sensor A)
P0019 Crankshaft/camshaft position correlation (bank 2 sensor B)
P0020 Intake camshaft position actuator circuit (bank 2)
P0021 Intake camshaft timing over-advanced or system performance (bank 2)
P0022 Intake camshaft timing over-retarded (bank 2)
P0030 O2 sensor heater control circuit (bank 1 sensor 1)
P0031 O2 sensor heater circuit low (bank 1 sensor 1)
P0032 O2 sensor heater circuit high (bank 1 sensor 1)
P0036 O2 sensor heater control circuit (bank 1 sensor 2)
P0037 O2 sensor heater circuit low (bank 1 sensor 2)
P0038 O2 sensor heater circuit high (bank 1 sensor 2)
P0050 O2 sensor heater control circuit (bank 2 sensor 1)
P0051 O2 sensor heater circuit low (bank 2 sensor 1)
P0052 O2 sensor heater circuit high (bank 2 sensor 1)
P0056 O2 sensor heater control circuit (bank 2 sensor 2)
P0057 O2 sensor heater circuit low (bank 2 sensor 2)
P0058 O2 sensor heater circuit high (bank 2 sensor 2)
P0068 MAP/MAF to throttle position correlation
P0069 Manifold absolute pressure to barometric pressure correlation
P0087 Fuel rail/system pressure too low
P0088 Fuel rail/system pressure too high
P0089 Fuel pressure regulator performance
P0090 Fuel pressure regulator control circuit
P0093 Fuel system leak detected, large leak
P0096 Intake air temperature sensor 2 circuit range/performance
P0097 Intake air temperature sensor 2 circuit low
P0098 Intake air temperature sensor 2 circuit high
P0100 Mass or volume air flow circuit
P0101 Mass or volume air flow circuit range/performance
P0102 Mass or volume air flow circuit low input
P0103 Mass or volume air flow circuit high input
P0104 Mass or volume air flow circuit intermittent
P0105 Manifold absolute pressure/barometric pressure circuit
P0106 Manifold absolute pressure/barometric pressure circuit range/performance
P0107 Manifold absolute pressure/barometric pressure circuit low input
P0108 Manifold absolute pressure/barometric pressure circuit high input
P0110 Intake air temperature circuit
P0111 Intake air temperature circuit range/performance
P0112 Intake air temperature circuit low input
P0113 Intake air temperature circuit high input
P0115 Engine coolant temperature circuit
P0116 Engine coolant temperature circuit range/performance
P0117 Engine coolant temperature circuit low input
P0118 Engine coolant temperature circuit high input
P0119 Engine coolant temperature circuit intermittent
P0120 Throttle/pedal position sensor A circuit
P0121 Throttle/pedal position sensor A circuit range/performance
P0122 Throttle/pedal position sensor A circuit low input
P0123 Throttle/pedal position sensor A circuit high input
P0125 Insufficient coolant temperature for closed loop fuel control
P0128 Coolant thermostat (coolant temperature below thermostat regulating temperature)
P0130 O2 sensor circuit (bank 1 sensor 1)
P0131 O2 sensor circuit low voltage (bank 1 sensor 1)
P0132 O2 sensor circuit high voltage (bank 1 sensor 1)
P0133 O2 sensor circuit slow response (bank 1 sensor 1)
P0134 O2 sensor circuit no activity detected (bank 1 sensor 1)
P0135 O2 sensor heater circuit (bank 1 sensor 1)
P0136 O2 sensor circuit (bank 1 sensor 2)
P0137 O2 sensor circuit low voltage (bank 1 sensor 2)
P0138 O2 sensor circuit high voltage (bank 1 sensor 2)
P0139 O2 sensor circuit slow response (bank 1 sensor 2)
P0140 O2 sensor circuit no activity detected (bank 1 sensor 2)
P0141 O2 sensor heater circuit (bank 1 sensor 2)
P0150 O2 sensor circuit (bank 2 sensor 1)
P0151 O2 sensor circuit low voltage (bank 2 sensor 1)
P0152 O2 sensor circuit high voltage (bank 2 sensor 1)
P0153 O2 sensor circuit slow response (bank 2 sensor 1)
P0154 O2 sensor circuit no activity detected (bank 2 sensor 1)
P0155 O2 sensor heater circuit (bank 2 sensor 1)
P0156 O2 sensor circuit (bank 2 sensor 2)
P0157 O2 sensor circuit low voltage (bank 2 sensor 2)
P0158 O2 sensor circuit high voltage (bank 2 sensor 2)
P0159 O2 sensor circuit slow response (bank 2 sensor 2)
P0160 O2 sensor circuit no activity detected (bank 2 sensor 2)
P0161 O2 sensor heater circuit (bank 2 sensor 2)
P0170 Fuel trim (bank 1)
P0171 System too lean (bank 1)
P0172 System too rich (bank 1)
P0173 Fuel trim (bank 2)
P0174 System too lean (bank 2)
P0175 System too rich (bank 2)
P0180 Fuel temperature sensor A circuit
P0190 Fuel rail pressure sensor circuit
P0191 Fuel rail pressure sensor circuit range/performance
P0192 Fuel rail pressure sensor circuit low input
P0193 Fuel rail pressure sensor circuit high input
P0200 Injector circuit
P0201 Injector circuit, cylinder 1
P0202 Injector circuit, cylinder 2
P0203 Injector circuit, cylinder 3
P0204 Injector circuit, cylinder 4
P0205 Injector circuit, cylinder 5
P0206 Injector circuit, cylinder 6
P0207 Injector circuit, cylinder 7
P0208 Injector circuit, cylinder 8
P0217 Engine overtemperature condition
P0218 Transmission fluid overtemperature condition
P0219 Engine overspeed condition
P0220 Throttle/pedal position sensor B circuit
P0221 Throttle/pedal position sensor B circuit range/performance
P0222 Throttle/pedal position sensor B circuit low input
P0223 Throttle/pedal position sensor B circuit high input
P0230 Fuel pump primary circuit
P0234 Turbocharger/supercharger overboost condition
P0235 Turbocharger boost sensor A circuit
P0236 Turbocharger boost sensor A circuit range/performance
P0237 Turbocharger boost sensor A circuit low
P0238 Turbocharger boost sensor A circuit high
P0243 Turbocharger wastegate solenoid A
P0261 Cylinder 1 injector circuit low
P0262 Cylinder 1 injector circuit high
P0264 Cylinder 2 injector circuit low
P0265 Cylinder 2 injector circuit high
P0267 Cylinder 3 injector circuit low
P0268 Cylinder 3 injector circuit high
P0270 Cylinder 4 injector circuit low
P0271 Cylinder 4 injector circuit high
P0299 Turbocharger/supercharger underboost condition
P0300 Random/multiple cylinder misfire detected
P0301 Cylinder 1 misfire detected
P0302 Cylinder 2 misfire detected
P0303 Cylinder 3 misfire detected
P0304 Cylinder 4 misfire detected
P0305 Cylinder 5 misfire detected
P0306 Cylinder 6 misfire detected
P0307 Cylinder 7 misfire detected
P0308 Cylinder 8 misfire detected
P0309 Cylinder 9 misfire detected
P0310 Cylinder 10 misfire detected
P0311 Cylinder 11 misfire detected
P0312 Cylinder 12 misfire detected
P0313 Misfire detected with low fuel
P0314 Single cylinder misfire (cylinder not specified)
P0316 Misfire detected on startup (first 1000 revolutions)
P0320 Ignition/distributor engine speed input circuit
P0325 Knock sensor 1 circuit (bank 1)
P0326 Knock sensor 1 circuit range/performance (bank 1)
P0327 Knock sensor 1 circuit low input (bank 1)
P0328 Knock sensor 1 circuit high input (bank 1)
P0330 Knock sensor 2 circuit (bank 2)
P0332 Knock sensor 2 circuit low input (bank 2)
P0335 Crankshaft position sensor A circuit
P0336 Crankshaft position sensor A circuit range/performance
P0337 Crankshaft position sensor A circuit low input
P0338 Crankshaft position sensor A circuit high input
P0339 Crankshaft position sensor A circuit intermittent
P0340 Camshaft position sensor A circuit (bank 1 or single sensor)
P0341 Camshaft position sensor A circuit range/performance (bank 1)
P0342 Camshaft position sensor A circuit low input (bank 1)
P0343 Camshaft position sensor A circuit high input (bank 1)
P0345 Camshaft position sensor A circuit (bank 2)
P0351 Ignition coil A primary/secondary circuit (cylinder 1)
P0352 Ignition coil B primary/secondary circuit (cylinder 2)
P0353 Ignition coil C primary/secondary circuit (cylinder 3)
P0354 Ignition coil D primary/secondary circuit (cylinder 4)
P0355 Ignition coil E primary/secondary circuit (cylinder 5)
P0356 Ignition coil F primary/secondary circuit (cylinder 6)
P0357 Ignition coil G primary/secondary circuit (cylinder 7)
P0358 Ignition coil H primary/secondary circuit (cylinder 8)
P0365 Camshaft position sensor B circuit (bank 1)
P0366 Camshaft position sensor B circuit range/performance (bank 1)
P0380 Glow plug/heater circuit A
P0390 Camshaft position sensor B circuit (bank 2)
P0400 Exhaust gas recirculation (EGR) flow
P0401 Exhaust gas recirculation (EGR) flow insufficient detected
P0402 Exhaust gas recirculation (EGR) flow excessive detected
P0403 Exhaust gas recirculation (EGR) control circuit
P0404 Exhaust gas recirculation (EGR) control circuit range/performance
P0405 EGR sensor A circuit low
P0406 EGR sensor A circuit high
P0410 Secondary air injection system
P0411 Secondary air injection system incorrect flow detected
P0420 Catalyst system efficiency below threshold (bank 1)
P0421 Warm up catalyst efficiency below threshold (bank 1)
P0430 Catalyst system efficiency below threshold (bank 2)
P0440 Evaporative emission system
P0441 Evaporative emission system incorrect purge flow
P0442 Evaporative emission system leak detected (small leak)
P0443 Evaporative emission system purge control valve circuit
P0446 Evaporative emission system vent control circuit
P0449 Evaporative emission system vent valve/solenoid circuit
P0451 Evaporative emission system pressure sensor/switch range/performance
P0452 Evaporative emission system pressure sensor/switch low
P0453 Evaporative emission system pressure sensor/switch high
P0455 Evaporative emission system leak detected (large leak / no flow)
P0456 Evaporative emission system leak detected (very small leak)
P0457 Evaporative emission system leak detected (fuel cap loose/off)
P0460 Fuel level sensor A circuit
P0461 Fuel level sensor A circuit range/performance
P0462 Fuel level sensor A circuit low
P0463 Fuel level sensor A circuit high
P0480 Fan 1 control circuit
P0491 Secondary air injection system insufficient flow (bank 1)
P0496 Evaporative emission system high purge flow
P0497 Evaporative emission system low purge flow
P0500 Vehicle speed sensor A
P0501 Vehicle speed sensor A range/performance
P0502 Vehicle speed sensor A circuit low input
P0503 Vehicle speed sensor A intermittent/erratic/high
P0505 Idle air control system
P0506 Idle air control system RPM lower than expected
P0507 Idle air control system RPM higher than expected
P0520 Engine oil pressure sensor/switch circuit
P0521 Engine oil pressure sensor/switch range/performance
P0522 Engine oil pressure sensor/switch low voltage
P0523 Engine oil pressure sensor/switch high voltage
P0530 A/C refrigerant pressure sensor A circuit
P0532 A/C refrigerant pressure sensor A circuit low
P0533 A/C refrigerant pressure sensor A circuit high
P0555 Brake booster pressure sensor circuit
P0560 System voltage
P0562 System voltage low
P0563 System voltage high
P0571 Brake switch A circuit
P0600 Serial communication link
P0601 Internal control module memory checksum error
P0602 Control module programming error
P0603 Internal control module keep alive memory (KAM) error
P0604 Internal control module random access memory (RAM) error
P0605 Internal control module read only memory (ROM) error
P0606 Control module processor fault
P0607 Control module performance
P0615 Starter relay circuit
P0620 Generator control circuit
P0621 Generator lamp/L terminal circuit
P0622 Generator field/F terminal circuit
P0627 Fuel pump A control circuit/open
P0641 Sensor reference voltage A circuit/open
P0651 Sensor reference voltage B circuit/open
P0700 Transmission control system (MIL request)
P0705 Transmission range sensor circuit (PRNDL input)
P0706 Transmission range sensor circuit range/performance
P0710 Transmission fluid temperature sensor A circuit
P0711 Transmission fluid temperature sensor A circuit range/performance
P0715 Input/turbine speed sensor A circuit
P0717 Input/turbine speed sensor A circuit no signal
P0720 Output speed sensor circuit
P0725 Engine speed input circuit
P0730 Incorrect gear ratio
P0731 Gear 1 incorrect ratio
P0732 Gear 2 incorrect ratio
P0733 Gear 3 incorrect ratio
P0734 Gear 4 incorrect ratio
P0735 Gear 5 incorrect ratio
P0740 Torque converter clutch solenoid circuit/open
P0741 Torque converter clutch solenoid circuit performance/stuck off
P0742 Torque converter clutch circuit stuck on
P0743 Torque converter clutch circuit electrical
P0750 Shift solenoid A
P0751 Shift solenoid A performance/stuck off
P0755 Shift solenoid B
P0756 Shift solenoid B performance/stuck off
P0760 Shift solenoid C
P0765 Shift solenoid D
P0770 Shift solenoid E
P0780 Shift error
P0841 Transmission fluid pressure sensor/switch A circuit range/performance
P0868 Transmission fluid pressure low
P0871 Transmission fluid pressure sensor/switch C circuit range/performance
P0882 TCM power input signal low
P2096 Post catalyst fuel trim system too lean (bank 1)
P2097 Post catalyst fuel trim system too rich (bank 1)
P2098 Post catalyst fuel trim system too lean (bank 2)
P2099 Post catalyst fuel trim system too rich (bank 2)
P2101 Throttle actuator control motor circuit range/performance
P2111 Throttle actuator control system stuck open
P2112 Throttle actuator control system stuck closed
P2119 Throttle actuator control throttle body range/performance
P2122 Throttle/pedal position sensor D circuit low input
P2123 Throttle/pedal position sensor D circuit high input
P2127 Throttle/pedal position sensor E circuit low input
P2128 Throttle/pedal position sensor E circuit high input
P2135 Throttle/pedal position sensor A/B voltage correlation
P2138 Throttle/pedal position sensor D/E voltage correlation
P2177 System too lean off idle (bank 1)
P2178 System too rich off idle (bank 1)
P2179 System too lean off idle (bank 2)
P2187 System too lean at idle (bank 1)
P2188 System too rich at idle (bank 1)
P2189 System too lean at idle (bank 2)
P2195 O2 sensor signal stuck lean (bank 1 sensor 1)
P2196 O2 sensor signal stuck rich (bank 1 sensor 1)
P2197 O2 sensor signal stuck lean (bank 2 sensor 1)
P2198 O2 sensor signal stuck rich (bank 2 sensor 1)
P2270 O2 sensor signal stuck lean (bank 1 sensor 2)
P2271 O2 sensor signal stuck rich (bank 1 sensor 2)
P2272 O2 sensor signal stuck lean (bank 2 sensor 2)
P2273 O2 sensor signal stuck rich (bank 2 sensor 2)
P2279 Intake air system leak
P2400 Evaporative emission system leak detection pump control circuit
P2401 Evaporative emission system leak detection pump control circuit low
P2402 Evaporative emission system leak detection pump control circuit high
P2402 Evaporative emission system leak detection pump control circuit high
P2419 Evaporative emission system switching valve control circuit low
P2431 Secondary air injection system air flow/pressure sensor circuit range/performance
P2440 Secondary air injection system switching valve stuck open
P2459 Diesel particulate filter regeneration frequency
P2463 Diesel particulate filter restriction, soot accumulation
P2610 ECM/PCM internal engine off timer performance
P2646 Rocker arm actuator system performance or stuck off (bank 1)
U0001 High speed CAN communication bus
U0100 Lost communication with ECM/PCM A
U0101 Lost communication with TCM
U0121 Lost communication with anti-lock brake system (ABS) control module
U0140 Lost communication with body control module
U0151 Lost communication with restraints control module
U0155 Lost communication with instrument panel cluster (IPC) control module
U0401 Invalid data received from ECM/PCM A
`;

export const DTC_DESCRIPTIONS = Object.fromEntries(
  D.trim().split('\n').map((l) => [l.slice(0, 5), l.slice(6)]),
);

const C = (severity, summary, causes, checks) => ({ severity, summary, causes, checks });

// severity: 'critical' = stop driving soon, 'warn' = fix soon, 'info' = fix when convenient.
const MISFIRE = C('critical',
  'The engine is not burning fuel properly in one or more cylinders. A flashing check engine light means unburned fuel is reaching the catalytic converter and can overheat and destroy it.',
  ['Worn or fouled spark plug', 'Failing ignition coil or plug wire', 'Clogged or leaking fuel injector', 'Vacuum leak near that cylinder', 'Low compression (valves, rings, head gasket)'],
  ['Check the per-cylinder misfire counts on the Diagnose tab to see which cylinder is worst', 'Swap the coil from the misfiring cylinder with a neighbour, clear codes, drive: if the misfire moves, the coil is bad', 'Inspect the spark plug in that cylinder', 'If the misfire stays put with a new plug and coil, have a compression test done']);

const LEAN = C('warn',
  'The engine computer is adding a lot of extra fuel because it sees more air than expected. Left alone it causes hesitation, misfires and higher engine temperatures.',
  ['Vacuum leak (cracked hose, intake gasket, PCV valve)', 'Dirty or failing mass air flow (MAF) sensor', 'Weak fuel pump or clogged fuel filter', 'Clogged fuel injectors', 'Exhaust leak ahead of the upstream O2 sensor'],
  ['Compare fuel trims at idle and at cruise in your drive reports: lean mostly at idle points to a vacuum leak; lean that grows with speed and load points to fuel delivery or the MAF', 'Listen for hissing around the intake with the engine idling', 'Clean the MAF sensor with MAF-specific cleaner', 'Have fuel pressure tested']);

const RICH = C('warn',
  'The engine computer is pulling fuel out because it sees too much fuel for the air coming in. This wastes fuel and can foul plugs and damage the catalytic converter.',
  ['Leaking fuel injector', 'Fuel pressure regulator stuck or leaking', 'Dirty or failing MAF sensor reading too low', 'Clogged air filter', 'Faulty coolant temperature sensor (engine thinks it is cold)', 'Contaminated engine oil (fuel in oil)'],
  ['Check the air filter', 'Check that coolant temperature reaches 80–105 °C (176–221 °F) in your drive reports', 'Smell the oil dipstick for fuel', 'Have fuel pressure and injector leak-down tested']);

const CAT = C('warn',
  'The downstream O2 sensor shows the catalytic converter is no longer cleaning the exhaust as well as it should. Usually not urgent, but the car will fail an emissions test.',
  ['Worn out catalytic converter', 'Faulty downstream (or upstream) O2 sensor', 'Exhaust leak near the O2 sensors', 'Engine problem damaging the converter (misfire, oil burning, running rich)'],
  ['Fix any misfire or fuel trim codes first: they kill converters', 'Look at the O2 sensor analysis in your drive reports: a healthy converter keeps the downstream sensor steady while the upstream one switches', 'Check for exhaust leaks before replacing the converter']);

const EVAP = C('info',
  'Fuel vapour is escaping from the fuel tank system. Not harmful to the engine, but it is an emissions failure and can cause a fuel smell.',
  ['Loose, damaged or wrong fuel cap', 'Cracked EVAP hose or charcoal canister', 'Faulty purge or vent valve', 'Leaking fuel filler neck'],
  ['Tighten the fuel cap until it clicks (or replace a worn seal), then drive for a few days: the code clears itself if that was it', 'Have a smoke test done to find the leak']);

const O2_HEATER = C('info',
  'The heater inside an oxygen sensor has failed or its circuit is broken, so the sensor takes longer to start working after a cold start.',
  ['Failed O2 sensor heater (most common: replace the sensor)', 'Blown fuse for the O2 heater circuit', 'Damaged wiring or connector near the exhaust'],
  ['Check the O2 heater fuse', 'Inspect the sensor wiring for melted or chafed spots', 'Measure heater resistance (typically 2–15 Ω) at the sensor connector']);

export const DTC_DETAILS = {
  P0011: C('warn', 'The intake camshaft is not where the engine computer commands it. Often caused by oil.', ['Low or dirty engine oil', 'Wrong oil viscosity', 'Sticking VVT oil control solenoid', 'Stretched timing chain'], ['Check the oil level and condition first', 'Change oil with the correct grade', 'Test or clean the oil control valve']),
  P0016: C('critical', 'The crankshaft and camshaft positions no longer line up as expected. Can mean the timing chain/belt has jumped or stretched.', ['Stretched timing chain or worn guides', 'Faulty cam or crank sensor', 'Sticking VVT solenoid', 'Low oil pressure'], ['Check oil level', 'Listen for rattle on cold start (chain)', 'Have timing verified before driving far: a jumped belt can wreck the engine']),
  P0101: C('warn', 'The mass air flow sensor reading does not match what the computer expects for the throttle and RPM.', ['Dirty MAF sensor', 'Air leak between MAF and throttle body', 'Clogged air filter', 'Failing MAF sensor'], ['Inspect the intake duct for cracks and loose clamps', 'Clean the MAF sensor', 'Check the air filter']),
  P0128: C('info', 'The engine takes too long to warm up. Almost always a thermostat stuck open.', ['Thermostat stuck open', 'Faulty coolant temperature sensor', 'Low coolant level', 'Radiator fan running constantly'], ['Look at the warm-up time in your drive reports: a healthy engine reaches about 80 °C (176 °F) within 5–10 minutes of driving', 'Check the coolant level when cold', 'Replace the thermostat']),
  P0133: C('info', 'The upstream O2 sensor reacts too slowly. Fuel economy and emissions suffer.', ['Aging O2 sensor', 'Exhaust leak', 'Oil or coolant contamination of the sensor'], ['Check the O2 switching rate in your drive reports', 'Replace the sensor if it is the original and over about 100,000 miles']),
  P0135: O2_HEATER, P0141: O2_HEATER, P0155: O2_HEATER, P0161: O2_HEATER,
  P0030: O2_HEATER, P0031: O2_HEATER, P0032: O2_HEATER, P0036: O2_HEATER, P0037: O2_HEATER, P0038: O2_HEATER,
  P0171: LEAN, P0174: LEAN, P2177: LEAN, P2179: LEAN, P2187: LEAN, P2189: LEAN,
  P0172: RICH, P0175: RICH, P2178: RICH, P2188: RICH,
  P0217: C('critical', 'The engine is overheating. Pull over and turn the engine off as soon as it is safe.', ['Low coolant (leak)', 'Failed water pump', 'Stuck-closed thermostat', 'Radiator fan not working', 'Head gasket failure'], ['Let the engine cool before opening anything', 'Check coolant level and look for leaks', 'Check that the radiator fans run when hot']),
  P0299: C('warn', 'The turbo is not making the boost pressure it should.', ['Boost leak (split hose, loose clamp)', 'Sticking wastegate', 'Failing turbocharger', 'Faulty boost sensor'], ['Inspect intercooler hoses and clamps', 'Listen for hissing under load']),
  P0300: MISFIRE, P0301: MISFIRE, P0302: MISFIRE, P0303: MISFIRE, P0304: MISFIRE, P0305: MISFIRE,
  P0306: MISFIRE, P0307: MISFIRE, P0308: MISFIRE, P0309: MISFIRE, P0310: MISFIRE, P0311: MISFIRE, P0312: MISFIRE,
  P0325: C('info', 'Knock sensor circuit problem. The engine may retard timing and lose some power and economy.', ['Faulty knock sensor', 'Damaged wiring (often under the intake manifold)'], ['Inspect the wiring and connector', 'Check sensor resistance against the service manual']),
  P0335: C('critical', 'No usable signal from the crankshaft position sensor. The engine can stall and refuse to restart.', ['Failed crank sensor', 'Damaged wiring', 'Damaged reluctor ring'], ['Inspect the sensor and connector', 'Replace the sensor; carry a spare if stalling happens']),
  P0340: C('warn', 'No usable signal from the camshaft position sensor. Hard starting or stalling are possible.', ['Failed cam sensor', 'Damaged wiring', 'Timing chain/belt problem'], ['Inspect the connector', 'Replace the sensor', 'Check timing if the code returns']),
  P0401: C('warn', 'Not enough exhaust gas is being recirculated. Can cause pinging (knock) under load.', ['Carbon-clogged EGR passages', 'Stuck EGR valve', 'Faulty EGR position or DPFE sensor'], ['Clean the EGR valve and passages', 'Test the EGR valve operation']),
  P0420: CAT, P0430: CAT,
  P0440: EVAP, P0442: EVAP, P0455: EVAP, P0456: EVAP, P0457: EVAP,
  P0441: C('info', 'The EVAP purge flow is not what the computer expects.', ['Faulty purge valve', 'Cracked purge hose'], ['Test the purge valve: it should be closed with no power']),
  P0446: C('info', 'The EVAP vent valve circuit is not working.', ['Stuck or failed vent solenoid (often clogged with dirt)', 'Wiring damage near the fuel tank'], ['Inspect the vent valve near the charcoal canister']),
  P0500: C('warn', 'No usable vehicle speed signal. Speedometer, cruise control and shifting can misbehave.', ['Failed speed sensor', 'ABS wheel speed sensor fault on cars that share it', 'Damaged wiring'], ['Check for ABS codes too', 'Inspect the sensor and connector']),
  P0505: C('info', 'The idle speed is not under control.', ['Dirty throttle body or idle air control valve', 'Vacuum leak'], ['Clean the throttle body', 'Check for vacuum leaks']),
  P0506: C('info', 'Idle speed lower than expected.', ['Dirty throttle body', 'Clogged idle air passage'], ['Clean the throttle body and idle air control valve']),
  P0507: C('info', 'Idle speed higher than expected.', ['Vacuum leak', 'Sticking idle air control valve', 'Dirty throttle body'], ['Check for vacuum leaks', 'Clean the throttle body']),
  P0562: C('warn', 'The computer sees low system voltage. The battery or charging system is weak.', ['Weak or failing battery', 'Failing alternator', 'Loose or corroded battery terminals', 'Slipping serpentine belt'], ['Check the charging voltage in your drive reports: it should be about 13.5–14.8 V with the engine running', 'Clean and tighten the battery terminals', 'Have the battery load-tested']),
  P0563: C('warn', 'System voltage is too high. Can damage electronics and boil the battery.', ['Failing voltage regulator / alternator'], ['Check the charging voltage in your drive reports: above ~15 V is too high', 'Have the alternator tested']),
  P0700: C('warn', 'The transmission computer has stored its own fault code. This generic reader can only see that it exists.', ['Any transmission fault'], ['Have the transmission module scanned with a tool that reads manufacturer codes', 'Check the transmission fluid level and condition']),
  P0741: C('warn', 'The torque converter clutch is slipping or not engaging, which hurts highway fuel economy.', ['Worn or low transmission fluid', 'Faulty TCC solenoid', 'Worn torque converter'], ['Check the transmission fluid level and smell (burnt)', 'Consider a fluid service']),
  P2096: C('info', 'Post-catalyst fuel trim is too lean, often an exhaust leak or aging O2 sensor.', ['Exhaust leak', 'Aging upstream O2 sensor', 'Catalytic converter wear'], ['Check for exhaust leaks', 'Look at fuel trims in your drive reports']),
  P2097: C('info', 'Post-catalyst fuel trim is too rich.', ['Aging upstream O2 sensor', 'Fuel injector leak', 'Catalytic converter wear'], ['Look at fuel trims and O2 analysis in your drive reports']),
  P2135: C('critical', 'The two throttle position sensors disagree. The car may go into limp mode with reduced power.', ['Failing throttle body', 'Damaged wiring or connector'], ['Inspect the throttle body connector', 'Replace the throttle body if the code returns']),
};

const SYSTEMS = { P: 'Powertrain', C: 'Chassis', B: 'Body', U: 'Network' };
const P_AREAS = {
  0: 'Fuel, air or emissions control', 1: 'Fuel and air metering', 2: 'Fuel and air metering (injector circuit)',
  3: 'Ignition system or misfire', 4: 'Auxiliary emissions controls', 5: 'Vehicle speed, idle control or auxiliary inputs',
  6: 'Computer or output circuit', 7: 'Transmission', 8: 'Transmission', 9: 'Transmission', A: 'Hybrid propulsion',
  B: 'Hybrid propulsion', C: 'Hybrid propulsion',
};

// profile: the car's profile from cars.js, for manufacturer codes and model-specific advice.
export function describeDtc(code, profile = null) {
  const generic = code[1] === '0' || (code[0] === 'P' && code[1] === '2') || (code[0] === 'U' && code[1] === '0');
  const desc = profile?.codes?.[code] ?? DTC_DESCRIPTIONS[code];
  const area = code[0] === 'P' ? P_AREAS[code[2]] : null;
  return {
    code,
    system: SYSTEMS[code[0]],
    generic,
    description: desc ?? (generic
      ? `${SYSTEMS[code[0]]} code${area ? ` — ${area}` : ''} (not in this app's library)`
      : `Manufacturer-specific ${SYSTEMS[code[0]].toLowerCase()} code${area ? ` — ${area}` : ''}. Look this up for your make.`),
    details: profile?.details?.[code] ?? DTC_DETAILS[code] ?? null,
  };
}
