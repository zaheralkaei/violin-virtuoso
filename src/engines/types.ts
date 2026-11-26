// The Performance Timeline: the one object the score view, audio, pose solver and
// cameras read. Times are seconds at 100% tempo.

export type StringIdx = 0 | 1 | 2 | 3; // G, D, A, E
export const STRING_NAMES = ['G', 'D', 'A', 'E'] as const;
export type Source = 'auto' | 'score' | 'user';
export type Level = 'beginner' | 'intermediate' | 'advanced';

export interface NoteEvent {
  id: string;
  baseId: string;
  index: number;
  t0: number;
  t1: number;
  /** Written measure index and onset within it (quarter notes), for the score cursor. */
  measure: number;
  measureNumber: string;
  beatInMeasure: number;
  /** Position in quarter notes in the expanded performance. */
  beat: number;
  pitches: number[];
  /** One entry per pitch. */
  strings: StringIdx[];
  fingers: number[];
  position: number;
  positionLabel: string;
  fingerSource: Source;
  /** Id of the bow stroke, or null for pizzicato. */
  stroke: string | null;
  dynamic: number;
  articulations: string[];
  pizz: boolean;
  /** No playable fingering was found (out of range). */
  unsolved: boolean;
}

export interface BowStroke {
  id: string;
  dir: 'down' | 'up';
  dirSource: Source;
  t0: number;
  t1: number;
  /** 0 = frog, 1 = tip. */
  bowFrom: number;
  bowTo: number;
  /** 0 = over the fingerboard, 1 = at the bridge. */
  contact: number;
  notes: string[];
  separated: boolean;
  flags: ('outOfBow' | 'upBowDownbeat')[];
}

export interface Shift {
  fromNote: string;
  toNote: string;
  fromPos: number;
  toPos: number;
  guideFinger: number;
  sameFingerSlide: boolean;
  tStart: number;
  tEnd: number;
}

export interface PerformanceTimeline {
  title: string;
  duration: number;
  /** Seconds at the start of each quarter note are derived from this. */
  tempoMap: { beat: number; t: number; bpm: number }[];
  notes: NoteEvent[];
  strokes: BowStroke[];
  shifts: Shift[];
  warnings: string[];
}

export interface Override {
  string?: StringIdx;
  finger?: number;
  dir?: 'down' | 'up';
}

export interface AnalysisOptions {
  level: Level;
  overrides: Record<string, Override>;
}

export interface Alternative {
  string: StringIdx;
  finger: number;
  position: number;
  positionLabel: string;
  /** Extra cost over the chosen fingering; lower is better. */
  extraCost: number;
}
