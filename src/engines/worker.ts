// Runs the engines off the main thread.
import type { Score } from '../score/types';
import { alternatives, buildTimeline } from './timeline';
import type { AnalysisOptions } from './types';

type Req =
  | { id: number; type: 'analyse'; score: Score; opts: AnalysisOptions }
  | { id: number; type: 'alternatives'; score: Score; opts: AnalysisOptions; index: number };

self.onmessage = (ev: MessageEvent<Req>) => {
  const req = ev.data;
  try {
    const tl = buildTimeline(req.score, req.opts);
    const result = req.type === 'analyse' ? tl : alternatives(req.score, req.opts, req.index, tl);
    (self as unknown as Worker).postMessage({ id: req.id, ok: true, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: req.id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
