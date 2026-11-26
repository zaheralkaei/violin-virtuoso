// Builds the Performance Timeline from a parsed score: fingering, then bowing, then times,
// shifts and strokes in seconds.

import type { Score } from '../score/types';
import { bowNotes } from './bowing';
import { alternativesFor, fingerNotes } from './fingering';
import type { Alternative, AnalysisOptions, NoteEvent, PerformanceTimeline, Shift } from './types';

/** Tempo map: seconds at any quarter-note position. */
export function makeClock(score: Score) {
  const map: { beat: number; t: number; bpm: number }[] = [];
  let t = 0;
  score.tempos.forEach((tc, i) => {
    if (i > 0) t += ((tc.at - map[i - 1].beat) * 60) / map[i - 1].bpm;
    map.push({ beat: tc.at, t, bpm: tc.bpm });
  });
  const toSeconds = (beat: number) => {
    let k = 0;
    while (k + 1 < map.length && map[k + 1].beat <= beat) k++;
    return map[k].t + ((beat - map[k].beat) * 60) / map[k].bpm;
  };
  return { map, toSeconds };
}

export function buildTimeline(score: Score, opts: AnalysisOptions): PerformanceTimeline {
  const { map, toSeconds } = makeClock(score);
  const notes = score.notes;
  const { fingered, warnings } = fingerNotes(notes, opts.level, opts.overrides);

  // Staccato notes sound for part of their written length.
  const times = notes.map((n) => {
    const t0 = toSeconds(n.onset);
    const full = toSeconds(n.onset + n.duration);
    const stacc = n.articulations.includes('staccatissimo') ? 0.35 : n.articulations.includes('staccato') ? 0.55 : 1;
    return { t0, t1: t0 + (full - t0) * stacc };
  });

  const { strokes, noteStroke } = bowNotes({ notes, times, overrides: opts.overrides, pickup: score.pickup });

  const events: NoteEvent[] = notes.map((n, i) => ({
    id: n.id, baseId: n.baseId, index: i, t0: times[i].t0, t1: times[i].t1,
    measure: n.measure, measureNumber: n.measureNumber, beatInMeasure: n.beatInMeasure, beat: n.onset,
    pitches: n.pitches, strings: fingered[i].strings, fingers: fingered[i].fingers,
    position: fingered[i].position, positionLabel: fingered[i].positionLabel, fingerSource: fingered[i].source,
    stroke: noteStroke[i], dynamic: n.dynamic, articulations: [...n.articulations, ...(n.pizz ? ['pizz'] : [])],
    pizz: n.pizz, unsolved: fingered[i].unsolved,
  }));

  const shifts = findShifts(events);
  const upBeats = strokes.filter((s) => s.flags.includes('upBowDownbeat')).length;
  if (upBeats) warnings.push(`${upBeats} strong downbeat${upBeats === 1 ? ' falls' : 's fall'} on an up-bow; consider a retake or hooked bowing (marked on the score).`);
  const outOfBow = strokes.filter((s) => s.flags.includes('outOfBow')).length;
  if (outOfBow) warnings.push(`${outOfBow} stroke${outOfBow === 1 ? ' runs' : 's run'} short of bow at this tempo.`);

  return {
    title: score.title,
    duration: toSeconds(score.length),
    tempoMap: map,
    notes: events, strokes, shifts, warnings,
  };
}

/** A shift is any change of hand position between consecutive fingered notes. The slide
 *  takes the end of the first note: up to 40% of it, at most 0.15 s. */
export function findShifts(events: NoteEvent[]): Shift[] {
  const shifts: Shift[] = [];
  let prev: NoteEvent | null = null;
  for (const e of events) {
    if (e.unsolved) continue;
    const fingered = e.fingers.some((f) => f > 0);
    if (!fingered) continue;
    if (prev && prev.position !== e.position) {
      const top = (x: NoteEvent) => x.fingers.length - 1;
      const pf = prev.fingers[top(prev)], ef = e.fingers[top(e)];
      const sameFingerSlide = pf === ef && prev.strings[top(prev)] === e.strings[top(e)];
      const len = Math.min(0.15, 0.4 * (prev.t1 - prev.t0));
      shifts.push({
        fromNote: prev.id, toNote: e.id, fromPos: prev.position, toPos: e.position,
        guideFinger: pf, sameFingerSlide,
        tStart: Math.max(prev.t0, Math.min(prev.t1, e.t0) - len), tEnd: e.t0,
      });
    }
    prev = e;
  }
  return shifts;
}

export function alternatives(score: Score, opts: AnalysisOptions, index: number, tl: PerformanceTimeline): Alternative[] {
  const e = tl.notes[index];
  if (!e) return [];
  return alternativesFor(score.notes, index, opts.level, opts.overrides, {
    strings: e.strings, fingers: e.fingers, position: e.position, positionLabel: e.positionLabel,
    source: e.fingerSource, unsolved: e.unsolved,
  });
}
