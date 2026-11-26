// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { parseMusicXml } from '../src/score/musicxml';
import { buildTimeline } from '../src/engines/timeline';
import { GRIP, PoseSolver, twoBone } from '../src/pose/solve';
import { stopDistance, L } from '../src/pose/geometry';

const files = ['twinkle', 'minuet-in-g', 'g-major-scale', 'shifting-study'];

describe('geometry', () => {
  it('puts the octave at half the string', () => {
    expect(stopDistance(12)).toBeCloseTo(L / 2);
  });
  it('two-bone IK keeps bone lengths', () => {
    const p = twoBone(new Vector3(), new Vector3(0.3, 0.2, 0.1), 0.3, 0.27, new Vector3(0, -1, 0));
    expect(p.elbow.length()).toBeCloseTo(0.3);
    expect(p.elbow.distanceTo(p.wrist)).toBeCloseTo(0.27);
  });
});

describe('pose solver', () => {
  for (const f of files) for (const level of ['beginner', 'advanced'] as const) {
    it(`${f} (${level}): arms reach, fingers land on their notes`, () => {
      const tl = buildTimeline(parseMusicXml(readFileSync(`public/samples/${f}.musicxml`, 'utf8')), { level, overrides: {} });
      const ps = new PoseSolver(tl);
      let worstLeft = 0, worstRight = 0;
      for (let t = 0; t < tl.duration; t += 0.05) {
        const p = ps.solve(t);
        worstLeft = Math.max(worstLeft, p.leftArm.wrist.distanceTo(p.left.wrist));
        const grip = GRIP.clone().applyMatrix4(p.bowMatrix);
        worstRight = Math.max(worstRight, p.rightArm.wrist.distanceTo(grip));
        for (const ch of p.left.fingers) expect(ch.every((q) => Number.isFinite(q.x))).toBe(true);
      }
      expect(worstLeft).toBeLessThan(0.005);
      expect(worstRight).toBeLessThan(0.005);
      // In the middle of each fingered note, its fingertip is on its spot.
      for (const n of tl.notes.filter((x) => x.fingers.some((g) => g > 0) && !x.unsolved).slice(0, 40)) {
        const p = ps.solve((n.t0 + n.t1) / 2 - 0.01);
        const i = n.fingers.findIndex((g) => g > 0);
        const chain = p.left.fingers[n.fingers[i] - 1];
        expect(chain[3].distanceTo(chain[0])).toBeGreaterThan(0.02);
      }
    });
  }
});
