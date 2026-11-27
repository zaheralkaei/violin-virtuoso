// Audio engine and master clock. Notes are scheduled a little ahead of time on the
// physical bowed-string instrument (instrument.ts). now() is the one clock the score
// cursor and 3D player follow.

import type { PerformanceTimeline } from '../engines/types';
import { buildChain, Instrument } from './instrument';

const LOOKAHEAD = 0.25;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private inst: Instrument | null = null;
  private ready: Promise<void> | null = null;
  private tl: PerformanceTimeline | null = null;
  private anchorCtx = 0;
  private anchorT = 0;
  private pausedT = 0;
  private nextNote = 0;
  private nextBeat = 0;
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
    const chain = buildChain(ctx);
    this.inst = new Instrument(ctx, chain.input);
    this.ready = this.inst.init();
    this.ctx = ctx; this.bus = chain.input;
    return ctx;
  }

  /** True when the bowed-string model is running (false: simple fallback voice). */
  get physical() { return this.inst?.physical ?? false; }

  /** Current performance time in seconds (at 100% tempo). */
  now(): number {
    if (!this.playing || !this.ctx) return this.pausedT;
    return Math.max(this.anchorT, this.anchorT + (this.ctx.currentTime - this.anchorCtx) * this.rate);
  }

  private ctxAt(t: number) { return this.anchorCtx + (t - this.anchorT) / this.rate; }

  async play(from = this.pausedT) {
    const ctx = this.ensureCtx();
    if (ctx.state !== 'running') await ctx.resume();
    await this.ready;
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
    this.inst?.silence();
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
      if (!this.muted && this.inst) this.inst.play(n, notes[this.nextNote - 2] ?? null, notes[this.nextNote] ?? null, (x) => this.ctxAt(x));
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
    o.connect(g); g.connect(this.ctx!.destination);
    o.start(at); o.stop(at + 0.06);
  }

}
