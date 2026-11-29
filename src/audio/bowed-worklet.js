// Bowed-string physical model, one waveguide per violin string (G, D, A, E).
//
// Each string is two delay lines meeting at the bow: one from the bow to the nut (or the
// stopping finger) and one from the bow to the bridge. The bow drives the string through
// a friction curve (stick-slip), which produces the Helmholtz motion that makes a bowed
// string sound bowed. After J. O. Smith's waveguide bowed string and the Bowed instrument
// of the Synthesis ToolKit (Cook & Scavone). Pizzicato excites the same string with a
// pluck and lets it ring with less loss.
//
// Messages (all times are AudioContext seconds):
//   { type: 'bow', time, string, freq, vel, force, beta, attack, glide, vib }
//   { type: 'release', time, string, release }
//   { type: 'pluck', time, string, freq, amp }
//   { type: 'clear' }  drop queued events and damp every string now

class Delay {
  constructor(size) { this.buf = new Float32Array(size); this.w = 0; this.d = 10; }
  read() {
    const n = this.buf.length;
    let r = this.w - this.d;
    while (r < 0) r += n;
    const i = Math.floor(r), f = r - i;
    return this.buf[i % n] * (1 - f) + this.buf[(i + 1) % n] * f;
  }
  write(x) { this.buf[this.w] = x; this.w = (this.w + 1) % this.buf.length; }
  clear() { this.buf.fill(0); }
}

class BowedString {
  constructor(fs, open) {
    this.fs = fs;
    const size = Math.ceil(fs / (open * 0.95)) + 16;
    this.neck = new Delay(size);
    this.bridge = new Delay(size);
    this.pole = 0.75 - (0.2 * 22050) / fs;
    this.base = this.delayFor(open);
    this.target = this.base;
    this.glide = 0.004;
    this.beta = 0.127;
    this.y1 = 0; // loss filter state
    this.gain = 0.95;
    this.env = 0; this.envTarget = 0; this.envRate = 0.001;
    this.maxVel = 0.1;
    this.slope = 3;
    this.bowing = false;
    this.vibDepth = 0; this.vibTarget = 0; this.vibPhase = Math.random() * 6.28; this.vibRate = 5.6;
    this.pluck = 0; this.pluckAmp = 0;
    this.noise = 0;
    this.hp = 0; this.hpIn = 0;
    this.level = 1;
    this.bite = 0; this.biteDecay = 0.9995;
  }
  /** Loop delay for a pitch: the period minus the loss filter's phase delay at that pitch. */
  delayFor(freq) {
    const w = (2 * Math.PI * freq) / this.fs, p = this.pole;
    const tau = Math.atan2(p * Math.sin(w), 1 - p * Math.cos(w)) / w;
    return this.fs / freq - tau + TUNE;
  }
  setDelays() {
    const vib = 1 + this.vibDepth * Math.sin(this.vibPhase);
    const total = Math.max(4, this.base * vib);
    this.bridge.d = Math.max(1, total * this.beta);
    this.neck.d = Math.max(1, total * (1 - this.beta));
  }
  tick() {
    // Pitch glides towards its target (a short slide when the finger moves).
    this.base += (this.target - this.base) * this.glide;
    this.vibPhase += (2 * Math.PI * this.vibRate) / this.fs;
    this.vibDepth += (this.vibTarget - this.vibDepth) * 0.00012;
    this.setDelays();
    this.env += (this.envTarget - this.env) * this.envRate;
    this.bite *= this.biteDecay;

    const bridgeOut = this.bridge.read();
    const neckOut = this.neck.read();
    this.y1 = this.gain * (1 - this.pole) * bridgeOut + this.pole * this.y1;
    const bridgeRefl = -this.y1;
    const nutRefl = -neckOut;
    let newVel = 0;
    if (this.env > 1e-4) {
      // Rosin: a little noise on the bow speed.
      this.noise = 0.9 * this.noise + 0.1 * (Math.random() * 2 - 1);
      // The bite: more speed and weight for a moment at the start of a stroke, so the
      // string catches quickly (the Helmholtz motion takes longer to start on low strings).
      const bowVel = this.maxVel * this.env * (1 + 0.035 * this.noise) * (1 + 0.9 * this.bite);
      const diff = bowVel - (bridgeRefl + nutRefl);
      let f = Math.pow(Math.abs(diff * this.slope * (1 - 0.35 * this.bite)) + 0.75, -4);
      if (f < 0.01) f = 0.01; else if (f > 0.98) f = 0.98;
      newVel = diff * f;
    }
    if (this.pluck > 0) {
      // Pluck: a short smooth pulse injected at the finger-plucked point.
      const k = this.pluck / 24;
      newVel += this.pluckAmp * Math.sin(Math.PI * k);
      this.pluck--;
    }
    this.neck.write(bridgeRefl + newVel);
    this.bridge.write(nutRefl + newVel);
    // Bridge force, with the DC removed, levelled across the range (high notes come out
    // of the model much quieter than low ones).
    const out = bridgeOut - this.hpIn + 0.995 * this.hp;
    this.hpIn = bridgeOut; this.hp = out;
    this.level += (Math.pow(this.fs / this.base / 196, LEVEL_EXP) - this.level) * 0.001;
    return out * this.level;
  }
}

const OPEN = [196.0, 293.66, 440.0, 659.26];
const TUNE = 0.3; // measured residual, in samples
const LEVEL_EXP = 0.85;

class BowedProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.strings = OPEN.map((f) => new BowedString(sampleRate, f));
    // Offline renders pass the whole schedule up front (messages may arrive too late there).
    this.queue = ((options && options.processorOptions && options.processorOptions.events) || []).slice().sort((a, b) => a.time - b.time);
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'clear') {
        this.queue = [];
        for (const s of this.strings) { s.envTarget = 0; s.envRate = 0.01; s.bowing = false; s.gain = 0.9; }
        return;
      }
      this.queue.push(m);
      this.queue.sort((a, b) => a.time - b.time);
    };
  }
  apply(m) {
    const s = this.strings[m.string];
    if (!s) return;
    const fs = sampleRate;
    const rateFor = (sec) => 1 - Math.exp(-1 / Math.max(1, sec * fs));
    if (m.type === 'bow') {
      s.pole = 0.75 - (0.2 * 22050) / fs;
      s.target = s.delayFor(m.freq);
      if (m.glide <= 0) s.base = s.target;
      s.glide = rateFor(Math.max(0.002, m.glide || 0.004) / 3);
      s.beta = m.beta;
      s.maxVel = 0.03 + 0.2 * m.vel;
      s.slope = 5 - 4 * m.force;
      s.pole = 0.75 - (0.2 * 22050) / fs;
      s.gain = 0.95;
      s.envTarget = 1;
      s.envRate = rateFor(m.attack / 3);
      if (m.attack >= 0.02) { s.bite = 1; s.biteDecay = Math.exp(-1 / (0.07 * fs)); }
      s.vibTarget = m.vib;
      if (m.vib === 0) s.vibDepth = 0;
      s.bowing = true;
    } else if (m.type === 'release') {
      s.envTarget = 0;
      s.envRate = rateFor((m.release || 0.05) / 3);
      s.vibTarget = 0;
      s.bowing = false;
    } else if (m.type === 'pluck') {
      s.envTarget = 0; s.env = 0; s.bowing = false;
      s.beta = 0.22;
      s.pole = 0.35;
      s.target = s.base = s.delayFor(m.freq);
      s.gain = 0.996;
      s.vibTarget = 0; s.vibDepth = 0;
      s.pluck = 24;
      s.pluckAmp = 0.5 * m.amp;
    }
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    const n = out.length;
    const t0 = currentTime;
    for (let i = 0; i < n; i++) {
      const t = t0 + i / sampleRate;
      while (this.queue.length && this.queue[0].time <= t) this.apply(this.queue.shift());
      let y = 0;
      for (let k = 0; k < 4; k++) y += this.strings[k].tick();
      out[i] = y * 0.085;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor('bowed-violin', BowedProcessor);
