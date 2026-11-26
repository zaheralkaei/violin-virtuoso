// Score display with OpenSheetMusicDisplay (BSD-3). The cursor follows our clock: each
// timeline note is matched to the OSMD cursor step with the same measure, beat and pass.

import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import type { NoteEvent } from '../engines/types';

interface Step { measure: number; beat: number; pass: number }

export class ScoreView {
  private osmd: OpenSheetMusicDisplay;
  private steps: Step[] = [];
  private stepIndex = new Map<string, number>();
  private current = -1;
  private ready = false;

  constructor(private el: HTMLElement) {
    this.osmd = new OpenSheetMusicDisplay(el, {
      autoResize: true,
      backend: 'svg',
      drawTitle: true,
      drawSubtitle: false,
      drawComposer: true,
      drawCredits: false,
      drawPartNames: false,
      drawFingerings: true,
      fingeringPosition: 'above',
      followCursor: true,
      cursorsOptions: [{ type: 0, color: '#39b8ff', alpha: 0.45, follow: true }],
    } as ConstructorParameters<typeof OpenSheetMusicDisplay>[1]);
  }

  async load(xml: string) {
    this.ready = false;
    await this.osmd.load(xml);
    this.osmd.zoom = this.el.clientWidth < 640 ? 0.55 : 0.75;
    this.osmd.render();
    this.indexSteps();
    this.osmd.cursor.show();
    this.osmd.cursor.reset();
    this.current = 0;
    this.ready = true;
  }

  private indexSteps() {
    const cursor = this.osmd.cursor;
    cursor.reset();
    const it = cursor.Iterator;
    const measures = this.osmd.Sheet.SourceMeasures;
    const seen = new Map<string, number>();
    this.steps = [];
    let guard = 0;
    while (!it.EndReached && guard++ < 20000) {
      const m = it.CurrentMeasureIndex;
      const beat = (it.CurrentSourceTimestamp.RealValue - measures[m].AbsoluteTimestamp.RealValue) * 4;
      const key = `${m}:${beat.toFixed(4)}`;
      const pass = (seen.get(key) ?? 0) + 1;
      seen.set(key, pass);
      this.steps.push({ measure: m, beat, pass });
      it.moveToNext();
    }
    this.stepIndex = new Map(this.steps.map((s, i) => [`${s.measure}:${s.beat.toFixed(4)}:${s.pass}`, i]));
    cursor.reset();
  }

  /** Move the cursor to a timeline note. */
  show(n: NoteEvent | null) {
    if (!this.ready || !n) return;
    const pass = Number(n.id.split('@')[1] ?? 1);
    const key = (p: number) => `${n.measure}:${n.beatInMeasure.toFixed(4)}:${p}`;
    const target = this.stepIndex.get(key(pass)) ?? this.stepIndex.get(key(1));
    if (target === undefined || target === this.current) return;
    const cursor = this.osmd.cursor;
    if (target < this.current) { cursor.reset(); this.current = 0; }
    while (this.current < target) { cursor.Iterator.moveToNext(); this.current++; }
    cursor.update();
  }

  /** Bounding box of the cursor, for scrolling the panel. */
  cursorElement(): HTMLElement | null {
    return (this.osmd.cursor as unknown as { cursorElement?: HTMLElement }).cursorElement ?? null;
  }
}
