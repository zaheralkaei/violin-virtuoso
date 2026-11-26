// Audio engine and master clock. Notes are synthesised with Web Audio (a bowed-string
// approximation: two detuned saws through a body-resonance filter bank), scheduled a
// little ahead of time. now() is the one clock the score cursor and 3D player follow.

import type { NoteEvent, PerformanceTimeline } from '../engines/types';

const LOOKAHEAD = 0.25;
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

interface Voice { stopAt(t: number): void }

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private tl: PerformanceTimeline | null = null;
  private anchorCtx = 0;
  private anchorT = 0;
  private pausedT = 0;
  private nextNote = 0;
  private nextBeat = 0;
  private voices = new Set<Voice>();
  private timer: number | null = null;
  playing = false;
  rate = 1;
  metronome = false;
  muted = false;
  loop: { a: number; b: number } | null = null;
  onEnd: (() => void) | null = null;

  setTimeline(tl: PerformanceTimeline) {
    this.tl = tl;
    if (this.playing) this.seek(this.now());
  }

  private ensureCtx() {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3;
    const bus = ctx.createGain();
    bus.gain.value = 0.7;
    // A short, soft room so the synth sounds less dry.
    const verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.4);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    verb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.16;
    bus.connect(comp); bus.connect(verb); verb.connect(wet); wet.connect(comp);
    comp.connect(ctx.destination);
    this.ctx = ctx; this.bus = bus;
    return ctx;
  }

  /** Current performance time in seconds (at 100% tempo). */
  now(): number {
    if (!this.playing || !this.ctx) return this.pausedT;
    return Math.max(this.anchorT, this.anchorT + (this.ctx.currentTime - this.anchorCtx) * this.rate);
  }

  private ctxAt(t: number) { return this.anchorCtx + (t - this.anchorT) / this.rate; }

  async play(from = this.pausedT) {
    const ctx = this.ensureCtx();
    if (ctx.state !== 'running') await ctx.resume();
    if (this.tl && from >= this.tl.duration - 0.05) from = 0;
    this.playing = true;
    this.anchorCtx = ctx.currentTime + 0.06;
    this.anchorT = from;
    this.resetCursors(from);
    if (this.timer === null) this.timer = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  pause() {
    if (!this.playing) return;
    this.pausedT = this.now();
    this.playing = false;
    this.silence();
  }

  seek(t: number) {
    const was = this.playing;
    if (was) { this.silence(); this.anchorCtx = this.ctx!.currentTime + 0.03; this.anchorT = t; this.resetCursors(t); }
    else this.pausedT = t;
  }

  setRate(r: number) {
    const t = this.now();
    this.rate = r;
    if (this.playing && this.ctx) { this.anchorCtx = this.ctx.currentTime; this.anchorT = t; this.silence(); this.resetCursors(t); }
  }

  private silence() {
    const at = this.ctx?.currentTime ?? 0;
    for (const v of this.voices) v.stopAt(at + 0.02);
    this.voices.clear();
  }

  private resetCursors(t: number) {
    const notes = this.tl?.notes ?? [];
    let i = 0;
    while (i < notes.length && notes[i].t0 < t - 1e-4) i++;
    this.nextNote = i;
    this.nextBeat = Math.ceil(this.beatAt(t) - 1e-6);
  }

  private beatAt(t: number) {
    const map = this.tl?.tempoMap ?? [{ beat: 0, t: 0, bpm: 90 }];
    let k = 0;
    while (k + 1 < map.length && map[k + 1].t <= t) k++;
    return map[k].beat + ((t - map[k].t) * map[k].bpm) / 60;
  }
  private timeOfBeat(b: number) {
    const map = this.tl?.tempoMap ?? [{ beat: 0, t: 0, bpm: 90 }];
    let k = 0;
    while (k + 1 < map.length && map[k + 1].beat <= b) k++;
    return map[k].t + ((b - map[k].beat) * 60) / map[k].bpm;
  }

  private tick() {
    if (!this.playing || !this.ctx || !this.tl) return;
    const t = this.now();
    if (this.loop && t >= this.loop.b) { this.seek(this.loop.a); return; }
    if (t >= this.tl.duration + 0.25) {
      this.pausedT = this.tl.duration;
      this.playing = false;
      this.silence();
      this.onEnd?.();
      return;
    }
    const horizon = t + LOOKAHEAD * this.rate;
    const notes = this.tl.notes;
    while (this.nextNote < notes.length && notes[this.nextNote].t0 <= horizon) {
      const n = notes[this.nextNote++];
      if (this.loop && n.t0 >= this.loop.b) continue;
      if (!this.muted) this.voice(n, notes[this.nextNote - 2] ?? null);
    }
    while (this.metronome && this.timeOfBeat(this.nextBeat) <= horizon) {
      this.click(this.ctxAt(this.timeOfBeat(this.nextBeat)));
      this.nextBeat++;
    }
    if (!this.metronome) this.nextBeat = Math.ceil(this.beatAt(horizon));
  }

  private click(at: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 1800;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.35, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    o.connect(g); g.connect(this.bus!);
    o.start(at); o.stop(at + 0.06);
  }

  private voice(n: NoteEvent, prev: NoteEvent | null) {
    const ctx = this.ctx!;
    const start = Math.max(ctx.currentTime, this.ctxAt(n.t0));
    const end = Math.max(start + 0.03, this.ctxAt(n.t1));
    const legato = !!prev && !!n.stroke && prev.stroke === n.stroke && n.t0 - prev.t1 < 0.02;
    const level = 0.08 + 0.2 * n.dynamic;
    const per = level / Math.sqrt(n.pitches.length);
    for (const p of n.pitches) {
      const f = midiHz(p);
      const out = ctx.createGain();
      out.gain.value = 0;
      if (n.pizz) {
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
        out.gain.setValueAtTime(0, start);
        out.gain.linearRampToValueAtTime(per * 1.6, start + 0.004);
        out.gain.exponentialRampToValueAtTime(0.0005, start + 0.9);
        o.connect(lp); lp.connect(out); out.connect(this.bus!);
        o.start(start); o.stop(start + 1);
        this.track(o, out, start + 1);
        continue;
      }
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
      o1.type = 'sawtooth'; o2.type = 'sawtooth';
      o1.frequency.value = f; o2.frequency.value = f; o2.detune.value = 6;
      // Vibrato, fading in after the attack.
      const lfo = ctx.createOscillator(), depth = ctx.createGain();
      lfo.frequency.value = 5.4;
      depth.gain.setValueAtTime(0, start);
      depth.gain.linearRampToValueAtTime(f * 0.0035, Math.min(end, start + 0.35));
      lfo.connect(depth); depth.connect(o1.frequency); depth.connect(o2.frequency);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.value = 2200 + 3800 * n.dynamic; lp.Q.value = 0.6;
      const b1 = ctx.createBiquadFilter(); b1.type = 'peaking'; b1.frequency.value = 290; b1.gain.value = 6; b1.Q.value = 1.4;
      const b2 = ctx.createBiquadFilter(); b2.type = 'peaking'; b2.frequency.value = 2900; b2.gain.value = 5; b2.Q.value = 1.1;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
      const attack = legato ? 0.025 : n.articulations.includes('accent') ? 0.015 : 0.05;
      out.gain.setValueAtTime(0, start);
      out.gain.linearRampToValueAtTime(per * (n.articulations.includes('accent') ? 1.35 : 1), start + attack);
      out.gain.setTargetAtTime(per * 0.85, start + attack, 0.15);
      out.gain.setValueAtTime(per * 0.85, end);
      out.gain.linearRampToValueAtTime(0, end + 0.07);
      o1.connect(lp); o2.connect(lp); lp.connect(b1); b1.connect(b2); b2.connect(hp); hp.connect(out); out.connect(this.bus!);
      for (const o of [o1, o2, lfo]) { o.start(start); o.stop(end + 0.1); }
      this.track(o1, out, end + 0.1, [o2, lfo]);
    }
  }

  private track(o: OscillatorNode, g: GainNode, until: number, extra: OscillatorNode[] = []) {
    const v: Voice = {
      stopAt: (t: number) => {
        try {
          g.gain.cancelScheduledValues(t - 0.01);
          g.gain.setTargetAtTime(0, t - 0.01, 0.01);
          for (const x of [o, ...extra]) x.stop(t + 0.05);
        } catch { /* already stopped */ }
      },
    };
    this.voices.add(v);
    o.onended = () => this.voices.delete(v);
    void until;
  }
}
