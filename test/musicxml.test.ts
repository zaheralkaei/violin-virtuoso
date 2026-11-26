// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/score/musicxml';

const load = (f: string) => parseMusicXml(readFileSync(`public/samples/${f}`, 'utf8'));

describe('MusicXML import', () => {
  it('reads pitches, tempo and dynamics', () => {
    const s = load('twinkle.musicxml');
    expect(s.title).toBe('Twinkle, Twinkle, Little Star');
    expect(s.notes[0].pitches).toEqual([69]);
    expect(s.notes[0].bow).toBe('down');
    expect(s.tempos[0].bpm).toBe(96);
    expect(s.notes[0].dynamic).toBeCloseTo(0.6);
    expect(s.length).toBe(48);
  });
  it('expands repeats so every note plays twice', () => {
    const s = load('minuet-in-g.musicxml');
    expect(s.length).toBe(16 * 3 * 2);
    const first = s.notes.filter((n) => n.baseId === s.notes[0].baseId);
    expect(first.map((n) => n.id)).toEqual(['m0n0@1', 'm0n0@2']);
    expect(first[1].onset).toBe(48);
  });
  it('reads slurs, ties, double stops and articulations', () => {
    const s = load('shifting-study.musicxml');
    expect(s.notes[0].slurStart).toBe(1);
    expect(s.notes[3].slurStop).toBe(1);
    const tied = s.notes.find((n) => n.measure === 5)!;
    expect(tied.duration).toBe(1.5);
    const ds = s.notes.filter((n) => n.pitches.length === 2);
    expect(ds.map((n) => n.pitches)).toEqual([[62, 69], [69, 78]]);
    expect(s.notes.some((n) => n.articulations.includes('staccato'))).toBe(true);
  });
});
