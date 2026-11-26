declare module 'virtual:fingering-core' {
  /** One candidate: [stringIdx (0 = lowest), finger (0 = open), position, accidentalOffset, pitch, ...flags] */
  export type Cand = number[];
  export interface Entry { combo: Cand[]; pos: number; openOnly: boolean; unsolved?: boolean }
  export interface CoreEvent {
    pitches: { pitch: number; string?: number | null; finger?: number | null; spell?: number }[];
    key?: number; grace?: boolean;
  }
  export function solveChords(events: CoreEvent[], key: number, maxPosition?: number, instrument?: string): (Entry | { unsolved: true })[] | null;
  export function candidatesForPitch(pitch: number, key: number, maxPosition?: number, instrument?: string): Cand[];
  export function chordLocalCost(entry: Entry, inst: unknown): number;
  export function chordTransCost(prev: Entry, cur: Entry, inst: unknown): number;
  export function positionLabel(pos: number, instrument?: string): string;
  export function resolveInst(x?: string): unknown;
  export const INSTRUMENTS: Record<string, unknown>;
}
