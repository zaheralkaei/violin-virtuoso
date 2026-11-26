// Bowing engine. Direction rules follow the MuseScore "Down and Up Bow Tracker" plugin by
// yonah_ag (reimplemented here; its code is unpublished and unlicensed), plus repeats,
// portato, a downbeat check, and bow distribution, contact point and speed for animation.

import type { ScoreNote } from '../score/types';
import type { BowStroke, Override } from './types';

export interface BowingInput {
  notes: ScoreNote[];
  /** Start and end of each note in seconds (same order as notes). */
  times: { t0: number; t1: number }[];
  overrides: Record<string, Override>;
  pickup: boolean;
}

export interface BowingResult {
  strokes: BowStroke[];
  /** Stroke id per note, or null for pizzicato. */
  noteStroke: (string | null)[];
}

const FROG = 0.06, TIP = 0.94;
const RETAKE_GAP = 0.25; // seconds of silence that allow lifting the bow back

/** Rule 2: notes under one slur share one stroke. Pizzicato notes have no stroke. */
export function groupStrokes(notes: ScoreNote[]): number[][] {
  const groups: number[][] = [];
  let depth = 0;
  notes.forEach((n, i) => {
    if (n.pizz) { depth = 0; return; }
    if (depth === 0 || !groups.length) groups.push([i]);
    else groups[groups.length - 1].push(i);
    depth = Math.max(0, depth + n.slurStart - n.slurStop);
  });
  return groups;
}

function isDownbeat(n: ScoreNote) {
  return n.beatInMeasure < 1e-6;
}

export function bowNotes({ notes, times, overrides, pickup }: BowingInput): BowingResult {
  const groups = groupStrokes(notes);
  const strokes: BowStroke[] = [];
  const noteStroke: (string | null)[] = notes.map(() => null);
  let prev: BowStroke | null = null;
  let prevEndNote = -1;

  groups.forEach((g, gi) => {
    const first = notes[g[0]];
    const user = overrides[first.baseId]?.dir;
    const written = first.bow;
    let dir: 'down' | 'up';
    let dirSource: BowStroke['dirSource'] = 'auto';
    if (user) { dir = user; dirSource = 'user'; } // rule 1 (user marks win)
    else if (written) { dir = written; dirSource = 'score'; } // rule 1
    else if (!prev) dir = (pickup && first.measure === 0) || !isDownbeat(first) ? 'up' : 'down'; // rule 4
    else if (prevEndNote >= 0 && notes.slice(prevEndNote + 1, g[0]).some((n) => n.pizz)) dir = 'down'; // rule 5
    else dir = prev.dir === 'down' ? 'up' : 'down'; // rule 3

    const id = `s${gi}`;
    const last = g[g.length - 1];
    const flags: BowStroke['flags'] = [];
    if (dirSource === 'auto' && dir === 'up' && isDownbeat(first) && first.duration >= first.measureLength / 2 && first.measure !== 0)
      flags.push('upBowDownbeat');
    const stroke: BowStroke = {
      id, dir, dirSource, t0: times[g[0]].t0, t1: times[last].t1, bowFrom: 0, bowTo: 0, contact: 0.5,
      notes: g.map((i) => notes[i].id),
      separated: g.length > 1 && g.some((i) => notes[i].articulations.some((a) => a === 'staccato' || a === 'tenuto')),
      flags,
    };
    g.forEach((i) => (noteStroke[i] = id));
    strokes.push(stroke);
    prev = stroke;
    prevEndNote = last;
  });

  distributeBow(strokes, notes, groups);
  return { strokes, noteStroke };
}

/** How much bow a stroke wants: more for long and loud strokes. */
function wantedAmount(seconds: number, dynamic: number, short: boolean) {
  const a = 0.16 + 0.3 * seconds * (0.55 + dynamic);
  return Math.min(0.88, Math.max(short ? 0.1 : 0.16, short ? a * 0.6 : a));
}

/** Rule: bow distribution. Tracks the bow point through the piece, retakes in rests,
 *  saves bow on the strokes before one that would run out, and flags what still does. */
export function distributeBow(strokes: BowStroke[], notes: ScoreNote[], groups: number[][]) {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const wanted = strokes.map((s, i) => {
    const ns = groups[i].map((k) => notes[k]);
    const dyn = ns.reduce((a, n) => a + n.dynamic, 0) / ns.length;
    const short = ns.length === 1 && ns[0].articulations.some((a) => a === 'staccato' || a === 'staccatissimo');
    return wantedAmount(s.t1 - s.t0, dyn, short);
  });
  const scale = strokes.map(() => 1);

  const simulate = () => {
    let b = strokes[0]?.dir === 'up' ? TIP : FROG;
    const out: number[] = [];
    strokes.forEach((s, i) => {
      const gap = i ? s.t0 - strokes[i - 1].t1 : Infinity;
      const amount = wanted[i] * scale[i];
      const sign = s.dir === 'down' ? 1 : -1;
      // Retake: in a rest, or for two strokes in a row in the same direction, lift and reset.
      const sameDir = i > 0 && strokes[i - 1].dir === s.dir;
      if (gap >= RETAKE_GAP || i === 0 || (sameDir && gap > 0.05)) {
        const room = sign > 0 ? TIP - b : b - FROG;
        if (room < amount) b = sign > 0 ? FROG : TIP;
      }
      let to = b + sign * amount;
      s.flags = s.flags.filter((f) => f !== 'outOfBow');
      if (to > TIP || to < FROG) {
        to = Math.min(TIP, Math.max(FROG, to));
        if (Math.abs(to - b) < amount * 0.6) { s.flags.push('outOfBow'); out.push(i); }
      }
      s.bowFrom = b;
      s.bowTo = to;
      b = to;
    });
    return out;
  };

  let short = simulate();
  for (let pass = 0; pass < 3 && short.length; pass++) {
    for (const i of short) {
      // Make room: earlier strokes in the same direction use less bow, earlier strokes
      // in the other direction bring the bow back further.
      for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
        if (strokes[k].dir === strokes[i].dir) scale[k] *= 0.7;
        else scale[k] = Math.min(scale[k] * 1.3, 0.88 / wanted[k]);
      }
    }
    short = simulate();
  }

  // Contact point and speed: louder = nearer the bridge, faster bow = nearer the fingerboard.
  strokes.forEach((s, i) => {
    const ns = s.notes.map((id) => byId.get(id)!);
    const dyn = ns.reduce((a, n) => a + n.dynamic, 0) / ns.length;
    const speed = Math.abs(s.bowTo - s.bowFrom) / Math.max(0.05, s.t1 - s.t0);
    s.contact = Math.min(0.92, Math.max(0.08, 0.2 + 0.65 * dyn - 0.12 * Math.max(0, speed - 0.8)));
    void i;
  });
}
