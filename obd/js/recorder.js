// Polls the car while you drive and decides when a trip starts and ends.

import { PID_BY_KEY } from './pids.js';

// Read every loop (sub-second): what changes quickly.
const FAST = ['rpm', 'speed', 'load', 'throttle', 'maf', 'map', 'fuelRate', 'o2b1s1', 'o2b1s2', 'afLambda1', 'lambda1'];
// Read every few loops: what changes slowly.
const SLOW = ['coolant', 'iat', 'stft1', 'ltft1', 'stft2', 'ltft2', 'fuelSys', 'timing', 'ecuVolt', 'fuelLevel',
  'oilTemp', 'ambient', 'baro', 'catB1S1', 'lambdaCmd', 'fuelRail', 'fuelPress', 'absLoad', 'pedalD', 'runTime',
  'catB1S2', 'evapPurge', 'evapVp', 'relThrottle', 'throttleCmd', 'o2TrimS1', 'o2TrimL1', 'fuelRailAbs', 'torqueActual'];

export class Recorder {
  constructor(elm, { onSample = () => {}, onState = () => {}, onCheckpoint = () => {}, checkpointMs = 15000, log = () => {}, now = () => Date.now(), slowEvery = 4 } = {}) {
    this.onCheckpoint = onCheckpoint;
    this.checkpointMs = checkpointMs;
    this.elm = elm;
    this.onSample = onSample;
    this.onState = onState;
    this.log = log;
    this.now = now;
    this.slowEvery = slowEvery;
    this.running = false;
    this.samples = [];
    this.latest = {};
    const has = (k) => PID_BY_KEY[k] && elm.supported.has(PID_BY_KEY[k].pid);
    this.fast = FAST.filter(has);
    this.slow = SLOW.filter(has);
    // When the adapter cannot read module voltage via PID 42, ATRV still works.
    this.useAtrv = !has('ecuVolt');
  }

  async start() {
    this.running = true;
    this.samples = [];
    this.startedAt = this.now();
    this.engineOffSince = null;
    this.failures = 0;
    this.sawEngine = false;
    this.lastCheckpoint = 0;
    this.onState('recording');
    this.loop = this.#run();
    return this.loop;
  }

  stop(reason = 'stopped') {
    this.stopReason = this.stopReason ?? reason;
    this.running = false;
  }

  async #run() {
    let n = 0;
    while (this.running) {
      const sample = { t: this.now() - this.startedAt };
      const keys = n % this.slowEvery === 0 ? [...this.fast, ...this.slow] : this.fast;
      let ok = 0;
      for (const key of keys) {
        if (!this.running) break;
        try {
          const v = await this.elm.readPid(PID_BY_KEY[key].pid);
          if (v !== undefined) { sample[key] = v; ok++; }
        } catch (e) {
          if (e.code === 'TIMEOUT' || e.name === 'NetworkError') this.failures++;
        }
      }
      if (n % this.slowEvery === 0 && this.useAtrv && this.running) {
        const v = await this.elm.readVoltage();
        if (v !== undefined) sample.ecuVolt = v;
      }
      n++;
      if (!this.running) break;

      if (ok === 0) {
        this.failures++;
        if (this.failures >= 6) { this.stop('car stopped responding'); break; }
        continue;
      }
      this.failures = 0;
      Object.assign(this.latest, sample);
      this.samples.push(sample);
      this.onSample(sample, this.latest);
      // Save progress regularly so a closed app or dead phone loses almost nothing.
      if (sample.t - this.lastCheckpoint >= this.checkpointMs) {
        this.lastCheckpoint = sample.t;
        try { await this.onCheckpoint(this.samples); } catch (e) { this.log('error', `Autosave failed: ${e.message}`); }
      }

      // Engine off (RPM 0) for 20 s, after it has run, ends the trip.
      if (sample.rpm === 0 && this.sawEngine) {
        this.engineOffSince ??= sample.t;
        if (sample.t - this.engineOffSince > 20000) { this.stop('engine turned off'); break; }
      } else if (sample.rpm > 0) {
        this.sawEngine = true;
        this.engineOffSince = null;
      }
    }
    this.endedAt = this.now();
    this.onState('stopped', this.stopReason);
    return this.samples;
  }
}
