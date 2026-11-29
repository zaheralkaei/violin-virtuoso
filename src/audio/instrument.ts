// The violin voice. Each timeline note becomes bow (or pluck) events for the physical
// string model in bowed-worklet.js, on the string the fingering chose, so double stops,
// slurs, string crossings and shifts sound the way they are played. The string signal
// then goes through a violin-body resonance and a small room. If AudioWorklet is not
// available, a simpler oscillator voice is used instead.

import type { NoteEvent } from '../engines/types';
import workletUrl from './bowed-worklet.js?url';

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const OPEN = [55, 62, 69, 76];

/** Deterministic noise, so the body and room sound the same on every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}

/** Impulse response of a violin body from its main resonances: the air mode near 275 Hz,
 *  the two main wood modes near 460 and 540 Hz, and the "bridge hill" around 2.5 kHz,
 *  plus many weaker modes, each a decaying sine. */
function bodyImpulse(ctx: BaseAudioContext): AudioBuffer {
  const fs = ctx.sampleRate;
  const len = Math.floor(fs * 0.3);
  const buf = ctx.createBuffer(1, len, fs);
  const d = buf.getChannelData(0);
  const r = rng(17);
  const modes: [number, number, number][] = [
    [196, 18, 0.55], [275, 20, 1.8], [405, 26, 0.55], [460, 28, 1.25], [540, 28, 1.25], [700, 32, 0.5], [880, 36, 0.4],
    [1050, 38, 0.45], [1300, 40, 0.35], [1600, 42, 0.3], [2000, 40, 0.35], [2350, 34, 0.6], [2600, 34, 0.65],
    [2900, 36, 0.5], [3300, 40, 0.35], [3900, 46, 0.22], [4600, 50, 0.14], [5400, 55, 0.08],
  ];
  for (let i = 0; i < 46; i++) modes.push([500 + Math.pow(Math.abs(r()), 1.3) * 5500, 30 + Math.abs(r()) * 30, 0.05 + Math.abs(r()) * 0.16]);
  for (const [f, q, g] of modes) {
    const w = (2 * Math.PI * f) / fs, decay = Math.PI * f / (q * fs), ph = r() * Math.PI;
    for (let n = 0; n < len; n++) d[n] += g * Math.exp(-decay * n) * Math.sin(w * n + ph);
  }
  let peak = 0;
  for (let n = 0; n < len; n++) peak = Math.max(peak, Math.abs(d[n]));
  for (let n = 0; n < len; n++) d[n] /= peak * 6;
  d[0] += 0.45; // some direct string sound
  return buf;
}

function roomImpulse(ctx: BaseAudioContext): AudioBuffer {
  const fs = ctx.sampleRate;
  const len = Math.floor(fs * 1.6);
  const ir = ctx.createBuffer(2, len, fs);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    const r = rng(31 + ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp = lp * 0.55 + r() * 0.45; // darker tail
      const pre = i < fs * 0.012 ? 0 : 1;
      d[i] = pre * lp * Math.pow(1 - i / len, 2.6) * Math.exp(-i / (fs * 0.55));
    }
  }
  return ir;
}

/** Output chain shared by live playback and offline rendering. Returns the node to feed. */
export function buildChain(ctx: BaseAudioContext) {
  const input = ctx.createGain();
  const body = ctx.createConvolver();
  body.normalize = false;
  body.buffer = bodyImpulse(ctx);
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 55;
  // Warmth: lift the body's low register, ease the nasal middle a little.
  const warm = ctx.createBiquadFilter(); warm.type = 'lowshelf'; warm.frequency.value = 380; warm.gain.value = 3.5;
  const nasal = ctx.createBiquadFilter(); nasal.type = 'peaking'; nasal.frequency.value = 1500; nasal.Q.value = 1.1; nasal.gain.value = -1.5;
  // The "bridge hill": the lift around 2.5 kHz that gives a violin its brilliance.
  const hill = ctx.createBiquadFilter(); hill.type = 'peaking'; hill.frequency.value = 2600; hill.Q.value = 0.8; hill.gain.value = 7;
  // A touch more air on top: the model's string is darker than a real one above 5 kHz.
  const air = ctx.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 11000; air.Q.value = 0.5;
  const sheen = ctx.createBiquadFilter(); sheen.type = 'highshelf'; sheen.frequency.value = 5000; sheen.gain.value = 3;
  const dry = ctx.createGain(); dry.gain.value = 0.85;
  const room = ctx.createConvolver(); room.buffer = roomImpulse(ctx);
  const wet = ctx.createGain(); wet.gain.value = 0.2;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20; comp.ratio.value = 3.5; comp.attack.value = 0.006; comp.release.value = 0.25;
  const master = ctx.createGain(); master.gain.value = 0.7;
  // Soft limiter: rounds off the rare peak instead of clipping it.
  const limit = ctx.createWaveShaper();
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = 0.92 * Math.tanh(1.25 * x) / Math.tanh(1.25); }
  limit.curve = curve;
  input.connect(body); body.connect(hp); hp.connect(warm); warm.connect(nasal); nasal.connect(hill); hill.connect(sheen); sheen.connect(air);
  air.connect(dry); dry.connect(comp);
  air.connect(room); room.connect(wet); wet.connect(comp);
  comp.connect(master); master.connect(limit); limit.connect(ctx.destination);
  return { input, master };
}

interface Voice { stopAt(t: number): void }

export class Instrument {
  private node: AudioWorkletNode | null = null;
  private voices = new Set<Voice>();
  private pending: Record<string, unknown>[] | null = null;
  physical = false;

  constructor(private ctx: BaseAudioContext, private out: AudioNode, private offline = false) {}

  async init() {
    try {
      await this.ctx.audioWorklet.addModule(workletUrl);
      this.physical = true;
      if (this.offline) this.pending = [];
      else this.makeNode([]);
    } catch (e) {
      console.warn('Bowed-string model unavailable, using the simple voice', e);
      this.physical = false;
    }
  }

  private makeNode(events: Record<string, unknown>[]) {
    this.node = new AudioWorkletNode(this.ctx, 'bowed-violin', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { events } });
    this.node.connect(this.out);
  }

  /** Offline only: start the string model with everything scheduled so far. */
  finish() { if (this.pending) { this.makeNode(this.pending); this.pending = null; } }

  private post(m: Record<string, unknown>) {
    if (this.pending) this.pending.push(m);
    else this.node?.port.postMessage(m);
  }

  /** Stop everything at once (pause, seek). */
  silence() {
    this.post({ type: 'clear' });
    const at = this.ctx.currentTime;
    for (const v of this.voices) v.stopAt(at + 0.02);
    this.voices.clear();
  }

  /** Schedule one note. toCtx maps performance seconds to AudioContext seconds. */
  play(n: NoteEvent, prev: NoteEvent | null, next: NoteEvent | null, toCtx: (t: number) => number) {
    if (!this.physical) return this.fallback(n, prev, toCtx);
    const start = Math.max(this.ctx.currentTime, toCtx(n.t0));
    const end = Math.max(start + 0.03, toCtx(n.t1));
    const accent = n.articulations.includes('accent');
    const stacc = n.articulations.includes('staccato') || n.articulations.includes('staccatissimo');
    const strings = n.pitches.map((p, i) => (n.unsolved ? stringFor(p) : n.strings[i]));
    n.pitches.forEach((p, i) => {
      const s = strings[i];
      const freq = midiHz(p);
      if (n.pizz) {
        this.post({ type: 'pluck', time: start, string: s, freq, amp: 0.45 + 0.55 * n.dynamic });
        return;
      }
      const sameStroke = !!prev && !!n.stroke && prev.stroke === n.stroke && n.t0 - prev.t1 < 0.03;
      const legato = sameStroke && prev!.strings.includes(s as 0) && !prev!.pizz;
      const shifted = legato && prev!.position !== n.position;
      const fingered = (n.fingers[i] ?? 0) > 0;
      const long = n.t1 - n.t0 > 0.28;
      this.post({
        type: 'bow', time: start, string: s, freq,
        // Bow settings chosen by sweeping the model: at about 0.14 of the string from the
        // bridge, with firm weight, every note speaks cleanly from soft to loud. Dynamics
        // change bow speed, as players do. (Too little weight, or a bow point too near the
        // bridge, flips the string into a thin, octave-like double slip.)
        vel: Math.min(1, 0.35 + 0.6 * n.dynamic + (accent ? 0.1 : 0)) * (n.pitches.length > 1 ? 0.8 : 1),
        force: Math.min(1, 0.9 + 0.1 * n.dynamic),
        beta: 0.145 - 0.01 * n.dynamic,
        attack: legato ? 0.012 : sameStroke ? 0.02 : accent ? 0.022 : 0.055,
        glide: legato ? (shifted ? 0.07 : 0.018) : 0,
        vib: fingered && long ? 0.0085 : 0,
        // Long notes in their own bow swell slightly and ease off, as a player shapes them.
        dur: end - start,
        swell: !legato && end - start > 0.6 ? Math.min(0.14, 0.06 + 0.06 * (end - start)) : 0,
      });
      // Release unless the next note carries on in the same bow on this string.
      const carriesOn = !!next && !!next.stroke && next.stroke === n.stroke && next.t0 - n.t1 < 0.03 && next.strings.includes(s as 0) && !next.pizz;
      if (!carriesOn) {
        const sameNext = !!next && next.stroke !== n.stroke && next.t0 - n.t1 < 0.03 && next.strings.includes(s as 0);
        this.post({ type: 'release', time: end, string: s, release: stacc ? 0.03 : sameNext ? 0.035 : 0.07, open: !fingered });
      }
    });
  }

  // ---- Simple oscillator voice (used only when AudioWorklet is unavailable) ----
  private fallback(n: NoteEvent, prev: NoteEvent | null, toCtx: (t: number) => number) {
    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime, toCtx(n.t0));
    const end = Math.max(start + 0.03, toCtx(n.t1));
    const legato = !!prev && !!n.stroke && prev.stroke === n.stroke && n.t0 - prev.t1 < 0.02;
    const per = (0.08 + 0.2 * n.dynamic) / Math.sqrt(n.pitches.length);
    for (const p of n.pitches) {
      const f = midiHz(p);
      const g = ctx.createGain();
      g.gain.value = 0;
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
      o1.type = 'sawtooth'; o2.type = 'sawtooth'; o1.frequency.value = f; o2.frequency.value = f; o2.detune.value = 6;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200 + 3800 * n.dynamic;
      const attack = n.pizz ? 0.004 : legato ? 0.025 : 0.05;
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(per, start + attack);
      if (n.pizz) g.gain.exponentialRampToValueAtTime(0.0005, start + 0.8);
      else { g.gain.setValueAtTime(per * 0.85, end); g.gain.linearRampToValueAtTime(0, end + 0.07); }
      o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(this.out);
      const stop = n.pizz ? start + 0.9 : end + 0.1;
      o1.start(start); o2.start(start); o1.stop(stop); o2.stop(stop);
      const v: Voice = { stopAt: (t) => { try { g.gain.cancelScheduledValues(t - 0.01); g.gain.setTargetAtTime(0, t - 0.01, 0.01); o1.stop(t + 0.05); o2.stop(t + 0.05); } catch { /* stopped */ } } };
      this.voices.add(v);
      o1.onended = () => this.voices.delete(v);
    }
  }
}

function stringFor(pitch: number) {
  let s = 0;
  for (let i = 0; i < 4; i++) if (pitch >= OPEN[i]) s = i;
  return s;
}

/** Render a whole timeline to an AudioBuffer (for checks and audio export). */
export async function renderOffline(notes: NoteEvent[], duration: number, sampleRate = 44100) {
  const ctx = new OfflineAudioContext(2, Math.ceil((duration + 1.5) * sampleRate), sampleRate);
  const chain = buildChain(ctx);
  const inst = new Instrument(ctx, chain.input, true);
  await inst.init();
  notes.forEach((n, i) => inst.play(n, notes[i - 1] ?? null, notes[i + 1] ?? null, (t) => t + 0.1));
  inst.finish();
  return { buffer: await ctx.startRendering(), physical: inst.physical };
}
