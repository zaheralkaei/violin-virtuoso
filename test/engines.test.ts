// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/score/musicxml';
import { buildTimeline } from '../src/engines/timeline';
import { groupStrokes } from '../src/engines/bowing';
import type { AnalysisOptions } from '../src/engines/types';

const load = (f: string) => parseMusicXml(readFileSync(`public/samples/${f}`, 'utf8'));
const opts = (o: Partial<AnalysisOptions> = {}): AnalysisOptions => ({ level: 'advanced', overrides: {}, ...o });

describe('fingering', () => {
  it('fingers Twinkle in first position with the usual fingers', () => {
    const tl = buildTimeline(load('twinkle.musicxml'), opts({ level: 'beginner' }));
    // A A E E F# F# E: open A, open A, open E, open E, 1 on E, 1 on E, open E
    expect(tl.notes.slice(0, 7).map((n) => `${'GDAE'[n.strings[0]]}${n.fingers[0]}`))
      .toEqual(['A0', 'A0', 'E0', 'E0', 'E1', 'E1', 'E0']);
    expect(tl.notes.every((n) => n.position === 1)).toBe(true);
    expect(tl.shifts).toHaveLength(0);
  });
  it('stays in one position at advanced level and shifts at beginner level', () => {
    const adv = buildTimeline(load('shifting-study.musicxml'), opts());
    expect(new Set(adv.notes.map((n) => n.position)).size).toBe(1);
    const tl = buildTimeline(load('shifting-study.musicxml'), opts({ level: 'beginner' }));
    expect(Math.max(...tl.notes.map((n) => n.position))).toBeGreaterThan(1);
    expect(tl.shifts.length).toBeGreaterThan(0);
    expect(tl.warnings.join()).toMatch(/higher position/);
    for (const s of tl.shifts) expect(s.tEnd).toBeGreaterThan(s.tStart);
  });
  it('keeps the beginner level in first position where it can', () => {
    const tl = buildTimeline(load('g-major-scale.musicxml'), opts({ level: 'beginner' }));
    expect(tl.notes.every((n) => n.position === 1)).toBe(true);
  });
  it('honours a user override and keeps it', () => {
    const s = load('twinkle.musicxml');
    const third = s.notes[2]; // E5, normally open E
    const tl = buildTimeline(s, opts({ overrides: { [third.baseId]: { string: 2, finger: 4 } } }));
    expect(tl.notes[2].strings[0]).toBe(2);
    expect(tl.notes[2].fingers[0]).toBe(4);
    expect(tl.notes[2].fingerSource).toBe('user');
  });
  it('plays double stops on adjacent strings', () => {
    const tl = buildTimeline(load('shifting-study.musicxml'), opts());
    for (const n of tl.notes.filter((x) => x.pitches.length === 2)) {
      expect(Math.abs(n.strings[0] - n.strings[1])).toBe(1);
    }
  });
});

describe('bowing', () => {
  it('puts slurred notes in one stroke', () => {
    const s = load('shifting-study.musicxml');
    const g = groupStrokes(s.notes);
    expect(g[0]).toEqual([0, 1, 2, 3]);
  });
  it('alternates and honours written bow marks', () => {
    const tl = buildTimeline(load('twinkle.musicxml'), opts());
    expect(tl.strokes.slice(0, 4).map((s) => s.dir)).toEqual(['down', 'up', 'down', 'up']);
    expect(tl.strokes[0].dirSource).toBe('score');
  });
  it('gives the repeat its own correct bowing', () => {
    const tl = buildTimeline(load('minuet-in-g.musicxml'), opts());
    const firsts = tl.strokes.filter((s) => s.notes[0].startsWith('m0n0@'));
    expect(firsts).toHaveLength(2);
    expect(firsts.map((s) => s.dir)).toEqual(['down', 'down']); // written down-bow on both passes
  });
  it('keeps the bow on the stick and moves in the stroke direction', () => {
    for (const f of ['twinkle.musicxml', 'minuet-in-g.musicxml', 'shifting-study.musicxml', 'g-major-scale.musicxml']) {
      const tl = buildTimeline(load(f), opts());
      for (const s of tl.strokes) {
        expect(s.bowFrom).toBeGreaterThanOrEqual(0);
        expect(s.bowTo).toBeLessThanOrEqual(1);
        if (s.dir === 'down') expect(s.bowTo).toBeGreaterThanOrEqual(s.bowFrom);
        else expect(s.bowTo).toBeLessThanOrEqual(s.bowFrom);
      }
    }
  });
  it('lets the user flip a bow direction', () => {
    const s = load('twinkle.musicxml');
    const tl = buildTimeline(s, opts({ overrides: { [s.notes[1].baseId]: { dir: 'down' } } }));
    expect(tl.strokes[1].dir).toBe('down');
    expect(tl.strokes[2].dir).toBe('up');
  });
});

describe('timeline', () => {
  it('converts beats to seconds with the tempo', () => {
    const tl = buildTimeline(load('twinkle.musicxml'), opts());
    expect(tl.notes[1].t0).toBeCloseTo(60 / 96);
    expect(tl.duration).toBeCloseTo(48 * 60 / 96);
  });
});
