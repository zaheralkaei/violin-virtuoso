// Score model: what the MusicXML parser produces and every engine reads.
// Times are in quarter notes ("beats") until the timeline converts them to seconds.

export type Articulation = 'staccato' | 'accent' | 'tenuto' | 'staccatissimo';

export interface ScoreNote {
  /** Stable id of the written note, e.g. "m3n2". Repeated passes share it. */
  baseId: string;
  /** Unique id after repeat expansion, e.g. "m3n2@1". */
  id: string;
  /** Index of the written measure (0-based) and its printed number. */
  measure: number;
  measureNumber: string;
  /** Onset and length in quarter notes, from the start of the performance. */
  onset: number;
  duration: number;
  /** Onset within its measure, in quarter notes. */
  beatInMeasure: number;
  measureLength: number;
  /** MIDI pitches; more than one for a double stop or chord. */
  pitches: number[];
  /** +1 sharp, -1 flat, 0 natural or none, per pitch (helps the fingering spell). */
  spell: number[];
  grace: boolean;
  /** Slur ids that start or stop on this note. */
  slurStart: number;
  slurStop: number;
  bow?: 'down' | 'up';
  /** Fingers and string numbers written in the score, per pitch (string 1 = E). */
  writtenFinger: (number | null)[];
  writtenString: (number | null)[];
  harmonic: boolean;
  pizz: boolean;
  articulations: Articulation[];
  /** 0..1, from the last dynamic marking. */
  dynamic: number;
  /** Key signature in fifths (+ sharps, - flats) in effect. */
  key: number;
}

export interface TempoChange {
  /** Quarter-note position in the expanded performance. */
  at: number;
  bpm: number;
}

export interface Score {
  title: string;
  partName: string;
  notes: ScoreNote[];
  tempos: TempoChange[];
  /** Total length in quarter notes after expansion. */
  length: number;
  /** True when the first measure is a pickup bar. */
  pickup: boolean;
  /** Written measures, in written order: their start and length in quarter notes (no repeats). */
  writtenMeasures: { number: string; length: number }[];
}
