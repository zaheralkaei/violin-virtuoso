// Adapter around the vendored fingering engine (knoguchi/violin-fingering, GPL-3.0).
// Adds: level limits, user pins, alternatives per note, and shift data for animation.

import {
  candidatesForPitch, chordLocalCost, chordTransCost, positionLabel, resolveInst, solveChords,
  type CoreEvent, type Entry,
} from 'virtual:fingering-core';
import type { ScoreNote } from '../score/types';
import type { Alternative, Level, Override, Source, StringIdx } from './types';

export const MAX_POSITION: Record<Level, number | undefined> = {
  beginner: 1,
  intermediate: 3,
  advanced: undefined, // the engine's own limit (XV)
};

export interface FingeredNote {
  strings: StringIdx[];
  fingers: number[];
  position: number;
  positionLabel: string;
  source: Source;
  unsolved: boolean;
}

const INST = 'violin';

// Beginner profile: the same engine and hand model, with open strings free and the 4th
// finger slightly dearer, as beginner method books finger. Built from the engine's own
// violin config, so upstream changes still flow through.
type InstConfig = { cost: Record<string, unknown> } & Record<string, unknown>;
let beginnerInst: InstConfig | null = null;
function instFor(level: Level): string | InstConfig {
  if (level !== 'beginner') return INST;
  if (!beginnerInst) {
    const base = resolveInst(INST) as InstConfig;
    beginnerInst = { ...base, cost: { ...base.cost, open: [0, 0, 0, 0], fingerCost: [0, 0, 0, 0.35] } };
  }
  return beginnerInst;
}

function toCoreEvent(n: ScoreNote, ov?: Override): CoreEvent {
  return {
    key: n.key,
    pitches: n.pitches.map((pitch, i) => {
      // User overrides apply to the top (melody) note of a chord.
      const isTop = i === n.pitches.length - 1;
      const userString = isTop && ov?.string !== undefined ? 4 - ov.string : null;
      const userFinger = isTop && ov?.finger !== undefined ? ov.finger : null;
      return {
        pitch,
        spell: n.spell[i] ?? 0,
        string: userString ?? n.writtenString[i] ?? null,
        finger: userFinger ?? n.writtenFinger[i] ?? null,
      };
    }),
  };
}

function sourceOf(n: ScoreNote, ov?: Override): Source {
  if (ov && (ov.string !== undefined || ov.finger !== undefined)) return 'user';
  if (n.writtenFinger.some((f) => f !== null) || n.writtenString.some((s) => s !== null)) return 'score';
  return 'auto';
}

function solve(events: CoreEvent[], key: number, maxPos: number | undefined, level: Level = 'advanced') {
  try {
    return solveChords(events, key, maxPos, instFor(level) as string);
  } catch {
    return null;
  }
}

/** Fingering for every note. Notes the level cannot reach are solved with the full range. */
export function fingerNotes(notes: ScoreNote[], level: Level, overrides: Record<string, Override>) {
  const warnings: string[] = [];
  const key = notes[0]?.key ?? 0;
  const events = notes.map((n) => toCoreEvent(n, overrides[n.baseId]));
  let result = solve(events, key, MAX_POSITION[level], level);
  const needFull = !result || result.some((r) => !r || 'unsolved' in r);
  if (needFull && MAX_POSITION[level] !== undefined) {
    const full = solve(events, key, undefined, level);
    if (full) {
      const n = result ? result.filter((r) => !r || 'unsolved' in r).length : notes.length;
      result = result ? result.map((r, i) => (!r || 'unsolved' in r ? full[i] : r)) : full;
      warnings.push(`${n} note${n === 1 ? '' : 's'} need a higher position than the ${level} level allows; those use higher positions.`);
    }
  }
  if (!result) {
    // A pin the engine cannot satisfy makes the whole solve fail: retry without user pins.
    result = solve(notes.map((n) => toCoreEvent(n)), key, undefined) ?? [];
    warnings.push('One of your changes could not be played as asked, so it was ignored.');
  }

  let lastPos = 1;
  const out: FingeredNote[] = notes.map((n, i) => {
    const r = result![i] as Entry | { unsolved: true } | undefined;
    if (!r || 'unsolved' in r) {
      return { strings: n.pitches.map(() => 3 as StringIdx), fingers: n.pitches.map(() => 0), position: lastPos,
        positionLabel: positionLabel(lastPos, INST), source: 'auto', unsolved: true };
    }
    lastPos = r.pos;
    return {
      strings: r.combo.map((c) => c[0] as StringIdx),
      fingers: r.combo.map((c) => c[1]),
      position: r.pos,
      positionLabel: positionLabel(r.pos, INST),
      source: sourceOf(n, overrides[n.baseId]),
      unsolved: false,
    };
  });
  const unsolved = out.filter((f) => f.unsolved).length;
  if (unsolved) warnings.push(`${unsolved} note${unsolved === 1 ? ' is' : 's are'} outside the violin's range and will not be fingered.`);
  return { fingered: out, warnings };
}

/** The cheapest other ways to play one single-pitch note, given its neighbours. */
export function alternativesFor(notes: ScoreNote[], index: number, level: Level,
  overrides: Record<string, Override>, current: FingeredNote): Alternative[] {
  const n = notes[index];
  if (!n || n.pitches.length !== 1) return [];
  const lo = Math.max(0, index - 8), hi = Math.min(notes.length, index + 9);
  const window = notes.slice(lo, hi);
  const key = n.key;
  const maxPos = MAX_POSITION[level];
  const inst = resolveInst(instFor(level) as string);
  const cost = (path: Entry[]) => path.reduce((s, e, i) => s + chordLocalCost(e, inst) + (i ? chordTransCost(path[i - 1], e, inst) : 0), 0);
  const withPin = (pin?: Override) => window.map((m) =>
    toCoreEvent(m, m === n ? { ...overrides[m.baseId], ...pin } : overrides[m.baseId]));
  const basePath = solve(withPin(), key, maxPos ?? 15, level);
  if (!basePath || basePath.some((e) => !e || 'unsolved' in e)) return [];
  const base = cost(basePath as Entry[]);

  const seen = new Set<string>();
  const alts: Alternative[] = [];
  for (const c of candidatesForPitch(n.pitches[0], key, maxPos ?? 7, INST)) {
    const s = c[0] as StringIdx, f = c[1];
    const k = `${s}/${f}`;
    if (seen.has(k) || (s === current.strings[0] && f === current.fingers[0])) continue;
    seen.add(k);
    const path = solve(withPin({ string: s, finger: f }), key, maxPos ?? 15, level);
    if (!path || path.some((e) => !e || 'unsolved' in e)) continue;
    const e = path[index - lo] as Entry;
    alts.push({ string: s, finger: f, position: e.pos, positionLabel: positionLabel(e.pos, INST), extraCost: cost(path as Entry[]) - base });
  }
  return alts.sort((a, b) => a.extraCost - b.extraCost).slice(0, 3);
}
