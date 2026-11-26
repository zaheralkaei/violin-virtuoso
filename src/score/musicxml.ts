// MusicXML -> Score. Runs on the main thread (DOMParser is not available in workers).
// Reads one part, one voice (plus chords), expands repeats and voltas into a single
// performance order, and merges tied notes.

import JSZip from 'jszip';
import type { Articulation, Score, ScoreNote, TempoChange } from './types';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DYNAMIC: Record<string, number> = {
  ppp: 0.12, pp: 0.22, p: 0.35, mp: 0.48, mf: 0.6, f: 0.74, ff: 0.86, fff: 0.95,
  sf: 0.8, sfz: 0.8, fp: 0.7, fz: 0.8,
};

export interface PartInfo { id: string; name: string }

interface RawNote {
  offset: number; duration: number; pitches: number[]; spell: number[];
  tieStart: boolean[]; tieStop: boolean[];
  slurStart: number; slurStop: number; bow?: 'down' | 'up';
  writtenFinger: (number | null)[]; writtenString: (number | null)[];
  harmonic: boolean; articulations: Articulation[]; order: number;
}
interface RawMeasure {
  number: string; length: number; notes: RawNote[];
  events: { offset: number; dynamic?: number; pizz?: boolean; bpm?: number }[];
  key: number; repeatForward: boolean; repeatBackward: boolean; times: number;
  endingStart?: number[]; endingStop: boolean; implicit: boolean;
}

/** Read a .musicxml/.xml string or the bytes of a compressed .mxl file. */
export async function loadMusicXmlText(file: ArrayBuffer | string, name = ''): Promise<string> {
  if (typeof file === 'string') return file;
  const bytes = new Uint8Array(file);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip && !name.toLowerCase().endsWith('.mxl')) return new TextDecoder().decode(bytes);
  const zip = await JSZip.loadAsync(file);
  let path: string | undefined;
  const container = zip.file('META-INF/container.xml');
  if (container) {
    const m = /full-path="([^"]+)"/.exec(await container.async('string'));
    if (m) path = m[1];
  }
  if (!path) path = Object.keys(zip.files).find((f) => !f.startsWith('META-INF') && /\.(musicxml|xml)$/i.test(f));
  if (!path) throw new Error('No MusicXML file found inside the .mxl archive');
  return zip.file(path)!.async('string');
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is not valid MusicXML');
  if (doc.documentElement.nodeName === 'score-timewise')
    throw new Error('Timewise MusicXML is not supported yet; export as partwise (the usual default)');
  return doc;
}

export function listParts(xml: string): PartInfo[] {
  const doc = parseXml(xml);
  return [...doc.getElementsByTagName('score-part')].map((sp) => ({
    id: sp.getAttribute('id') ?? '',
    name: text(sp, 'part-name') || sp.getAttribute('id') || 'Part',
  }));
}

/** Pick the part that looks most like a violin part. */
export function guessViolinPart(parts: PartInfo[]): string | undefined {
  return (parts.find((p) => /viol(in|ino)|vl\.?\b|geige/i.test(p.name)) ?? parts[0])?.id;
}

function text(el: Element, tag: string): string {
  return el.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';
}
function kids(el: Element, tag?: string): Element[] {
  return [...el.children].filter((c) => !tag || c.nodeName === tag);
}

export function parseMusicXml(xml: string, partId?: string): Score {
  const doc = parseXml(xml);
  const title = text(doc.documentElement, 'work-title') || text(doc.documentElement, 'movement-title') || 'Untitled';
  const parts = [...doc.getElementsByTagName('part')];
  if (!parts.length) throw new Error('The file has no parts');
  const part = parts.find((p) => p.getAttribute('id') === partId) ?? parts[0];
  const pid = part.getAttribute('id') ?? '';
  const partName = listParts(xml).find((p) => p.id === pid)?.name ?? 'Violin';
  const measures = readMeasures(part);
  return expand(measures, title, partName);
}

function readMeasures(part: Element): RawMeasure[] {
  let divisions = 1, key = 0, beats = 4, beatType = 4;
  let voice: string | null = null;
  const out: RawMeasure[] = [];
  let order = 0;
  for (const m of kids(part, 'measure')) {
    const meas: RawMeasure = {
      number: m.getAttribute('number') ?? String(out.length + 1), length: 0, notes: [], events: [],
      key, repeatForward: false, repeatBackward: false, times: 2, endingStop: false,
      implicit: m.getAttribute('implicit') === 'yes',
    };
    let cursor = 0, maxPos = 0;
    let last: RawNote | null = null;
    for (const el of kids(m)) {
      switch (el.nodeName) {
        case 'attributes': {
          const d = text(el, 'divisions'); if (d) divisions = Number(d);
          const f = el.getElementsByTagName('fifths')[0]; if (f) { key = Number(f.textContent); meas.key = key; }
          const b = text(el, 'beats'); if (b) beats = Number(b.split('+').reduce((a, x) => a + Number(x), 0));
          const bt = text(el, 'beat-type'); if (bt) beatType = Number(bt);
          break;
        }
        case 'backup': cursor -= Number(text(el, 'duration')) / divisions; break;
        case 'forward': cursor += Number(text(el, 'duration')) / divisions; maxPos = Math.max(maxPos, cursor); break;
        case 'direction': readDirection(el, meas, cursor + offsetOf(el, divisions)); break;
        case 'sound': readSound(el, meas, cursor); break;
        case 'barline': {
          const rep = el.getElementsByTagName('repeat')[0];
          if (rep?.getAttribute('direction') === 'forward') meas.repeatForward = true;
          if (rep?.getAttribute('direction') === 'backward') {
            meas.repeatBackward = true;
            meas.times = Number(rep.getAttribute('times') ?? 2) || 2;
          }
          const end = el.getElementsByTagName('ending')[0];
          if (end) {
            const type = end.getAttribute('type');
            const nums = (end.getAttribute('number') ?? '1').split(/[,\s]+/).map(Number).filter((x) => x > 0);
            if (type === 'start') meas.endingStart = nums;
            else meas.endingStop = true;
          }
          break;
        }
        case 'note': {
          const isChord = kids(el, 'chord').length > 0;
          const dur = Number(text(el, 'duration') || 0) / divisions;
          const isGrace = kids(el, 'grace').length > 0;
          const v = text(el, 'voice') || '1';
          if (voice === null && !kids(el, 'rest').length) voice = v;
          const mine = v === (voice ?? v);
          if (isChord) {
            if (mine && last && !isGrace) addPitch(last, el);
            continue;
          }
          if (isGrace) continue; // grace notes are not animated yet
          const start = cursor;
          cursor += dur; maxPos = Math.max(maxPos, cursor);
          if (!mine || kids(el, 'rest').length || !kids(el, 'pitch').length) { if (mine) last = null; continue; }
          const n: RawNote = {
            offset: start, duration: dur, pitches: [], spell: [], tieStart: [], tieStop: [],
            slurStart: 0, slurStop: 0, writtenFinger: [], writtenString: [], harmonic: false,
            articulations: [], order: order++,
          };
          addPitch(n, el);
          meas.notes.push(n);
          last = n;
          break;
        }
      }
    }
    const nominal = (beats * 4) / beatType;
    meas.length = meas.implicit || (out.length === 0 && maxPos > 0 && maxPos < nominal) ? maxPos || nominal : Math.max(nominal, maxPos);
    if (out.length === 0 && maxPos > 0 && maxPos < nominal) meas.implicit = true;
    out.push(meas);
  }
  // Propagate ending numbers across the measures an ending spans.
  let active: number[] | undefined;
  for (const m of out) {
    if (m.endingStart) active = m.endingStart;
    if (active) m.endingStart = active;
    if (m.endingStop) active = undefined;
  }
  return out;
}

function offsetOf(dir: Element, divisions: number): number {
  const o = kids(dir, 'offset')[0];
  return o ? Number(o.textContent) / divisions : 0;
}

function readDirection(el: Element, meas: RawMeasure, at: number) {
  const dyn = el.getElementsByTagName('dynamics')[0];
  if (dyn && dyn.children[0]) {
    const v = DYNAMIC[dyn.children[0].nodeName];
    if (v !== undefined) meas.events.push({ offset: at, dynamic: v });
  }
  for (const w of el.getElementsByTagName('words')) {
    const t = (w.textContent ?? '').toLowerCase();
    if (/\bpizz/.test(t)) meas.events.push({ offset: at, pizz: true });
    if (/\barco\b/.test(t)) meas.events.push({ offset: at, pizz: false });
  }
  const pm = el.getElementsByTagName('per-minute')[0];
  if (pm) {
    const unit = text(el, 'beat-unit');
    const dots = el.getElementsByTagName('beat-unit-dot').length;
    const q = ({ whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 } as Record<string, number>)[unit] ?? 1;
    const bpm = Number(pm.textContent) * q * (dots ? 1.5 : 1);
    if (bpm > 0) meas.events.push({ offset: at, bpm });
  }
  const snd = el.getElementsByTagName('sound')[0];
  if (snd) readSound(snd, meas, at);
}

function readSound(el: Element, meas: RawMeasure, at: number) {
  const t = el.getAttribute('tempo');
  if (t && Number(t) > 0) meas.events.push({ offset: at, bpm: Number(t) });
  const p = el.getAttribute('pizzicato');
  if (p) meas.events.push({ offset: at, pizz: p === 'yes' });
  const d = el.getAttribute('dynamics');
  if (d && Number(d) > 0) meas.events.push({ offset: at, dynamic: Math.min(1, Number(d) / 125) });
}

function addPitch(n: RawNote, el: Element) {
  const p = kids(el, 'pitch')[0];
  if (!p) return;
  const alter = Number(text(p, 'alter') || 0);
  const midi = (Number(text(p, 'octave')) + 1) * 12 + STEP[text(p, 'step')] + Math.round(alter);
  n.pitches.push(midi);
  n.spell.push(alter > 0 ? 1 : alter < 0 ? -1 : 0);
  const ties = kids(el, 'tie').map((t) => t.getAttribute('type'));
  n.tieStart.push(ties.includes('start'));
  n.tieStop.push(ties.includes('stop'));
  let finger: number | null = null, string: number | null = null;
  for (const nt of kids(el, 'notations')) {
    for (const s of kids(nt, 'slur')) {
      if (s.getAttribute('type') === 'start') n.slurStart++;
      if (s.getAttribute('type') === 'stop') n.slurStop++;
    }
    for (const t of kids(nt, 'technical')) {
      if (kids(t, 'up-bow').length) n.bow = 'up';
      if (kids(t, 'down-bow').length) n.bow = 'down';
      if (kids(t, 'harmonic').length) n.harmonic = true;
      const f = kids(t, 'fingering')[0];
      if (f && /^[0-4]$/.test(f.textContent?.trim() ?? '')) finger = Number(f.textContent);
      const s = kids(t, 'string')[0];
      if (s && /^[1-4]$/.test(s.textContent?.trim() ?? '')) string = Number(s.textContent);
    }
    for (const a of kids(nt, 'articulations')) {
      for (const c of kids(a)) {
        const name = c.nodeName === 'strong-accent' ? 'accent' : c.nodeName;
        if (['staccato', 'accent', 'tenuto', 'staccatissimo'].includes(name) && !n.articulations.includes(name as Articulation))
          n.articulations.push(name as Articulation);
      }
    }
  }
  n.writtenFinger.push(finger);
  n.writtenString.push(string);
}

/** Expand repeats and voltas, apply dynamics/pizz/tempo, merge ties. */
function expand(measures: RawMeasure[], title: string, partName: string): Score {
  const order: { idx: number; pass: number }[] = [];
  const jumps = new Map<number, number>();
  const plays = new Map<number, number>();
  let repeatStart = 0, pass = 1, guard = 0;
  for (let i = 0; i < measures.length && guard < 10000; guard++) {
    const m = measures[i];
    if (m.repeatForward && i !== repeatStart) { repeatStart = i; pass = 1; }
    if (m.endingStart && !m.endingStart.includes(pass)) { i++; continue; }
    const n = (plays.get(i) ?? 0) + 1;
    plays.set(i, n);
    order.push({ idx: i, pass: n });
    if (m.repeatBackward) {
      const done = jumps.get(i) ?? 0;
      if (done < m.times - 1) { jumps.set(i, done + 1); pass = done + 2; i = repeatStart; continue; }
      pass = 1; repeatStart = i + 1;
    } else if (m.endingStart && m.endingStop) {
      pass = 1;
    }
    i++;
  }

  const notes: ScoreNote[] = [];
  const tempos: TempoChange[] = [];
  let pos = 0, dynamic = 0.6, pizz = false;
  for (const { idx, pass: p } of order) {
    const m = measures[idx];
    const evs = [...m.events].sort((a, b) => a.offset - b.offset);
    let e = 0;
    const applyEvents = (upTo: number) => {
      while (e < evs.length && evs[e].offset <= upTo + 1e-9) {
        const ev = evs[e++];
        if (ev.dynamic !== undefined) dynamic = ev.dynamic;
        if (ev.pizz !== undefined) pizz = ev.pizz;
        if (ev.bpm !== undefined) {
          const at = pos + ev.offset;
          if (!tempos.length || tempos[tempos.length - 1].bpm !== ev.bpm) tempos.push({ at, bpm: ev.bpm });
        }
      }
    };
    for (const rn of [...m.notes].sort((a, b) => a.offset - b.offset)) {
      applyEvents(rn.offset);
      const baseId = `m${idx}n${m.notes.indexOf(rn)}`;
      notes.push({
        baseId, id: `${baseId}@${p}`, measure: idx, measureNumber: m.number,
        onset: pos + rn.offset, duration: rn.duration, beatInMeasure: rn.offset, measureLength: m.length,
        pitches: rn.pitches, spell: rn.spell, grace: false,
        slurStart: rn.slurStart, slurStop: rn.slurStop, bow: rn.bow,
        writtenFinger: rn.writtenFinger, writtenString: rn.writtenString,
        harmonic: rn.harmonic, pizz, articulations: rn.articulations, dynamic, key: m.key,
        // tie flags are kept on a side table below
      });
      tieTable.set(notes[notes.length - 1], rn);
    }
    applyEvents(m.length);
    pos += m.length;
  }
  if (!tempos.length || tempos[0].at > 0) tempos.unshift({ at: 0, bpm: tempos[0]?.bpm ?? 90 });

  // Merge ties: a note whose pitches all continue a tie from the previous note extends it.
  const merged: ScoreNote[] = [];
  for (const n of notes) {
    const prev = merged[merged.length - 1];
    const raw = tieTable.get(n)!;
    const prevRaw = prev && tieTable.get(prev);
    const tied = prev && prevRaw && raw.tieStop.every(Boolean) && prevRaw.tieStart.every(Boolean)
      && prev.pitches.join() === n.pitches.join() && Math.abs(prev.onset + prev.duration - n.onset) < 1e-6;
    if (tied) {
      prev.duration += n.duration;
      prev.slurStop += n.slurStop;
      tieTable.set(prev, { ...prevRaw, tieStart: raw.tieStart });
    } else merged.push(n);
  }
  tieTable.clear();

  return {
    title, partName, notes: merged, tempos, length: pos,
    pickup: measures[0]?.implicit ?? false,
    writtenMeasures: measures.map((m) => ({ number: m.number, length: m.length })),
  };
}

const tieTable = new Map<ScoreNote, RawNote>();
