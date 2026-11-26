// Writes the computed fingering, string changes, position changes and bow marks back into
// the MusicXML, so OpenSheetMusicDisplay shows them and MuseScore can open the export.

import type { PerformanceTimeline } from '../engines/types';

const kids = (el: Element, tag?: string) => [...el.children].filter((c) => !tag || c.nodeName === tag);
const AUTO_COLOR = '#1a6fd6';

export interface AnnotateOptions {
  bowMarks: 'all' | 'none';
  /** Write string numbers where the string changes (export only: on screen OSMD draws them like position numerals). */
  strings: boolean;
  /** Colour auto-written marks blue (on screen); plain black for export. */
  color: boolean;
}

/** Map written note ids ("m3n2") to their <note> elements (first one, then chord notes). */
export function noteElements(doc: Document, partId?: string): Map<string, Element[]> {
  const parts = [...doc.getElementsByTagName('part')];
  const part = parts.find((p) => p.getAttribute('id') === partId) ?? parts[0];
  const out = new Map<string, Element[]>();
  let voice: string | null = null;
  kids(part, 'measure').forEach((m, idx) => {
    let k = 0;
    let last: Element[] | null = null;
    for (const el of kids(m, 'note')) {
      const isChord = kids(el, 'chord').length > 0;
      const isGrace = kids(el, 'grace').length > 0;
      const isRest = kids(el, 'rest').length > 0;
      const v = kids(el, 'voice')[0]?.textContent?.trim() || '1';
      if (voice === null && !isRest) voice = v;
      const mine = v === (voice ?? v);
      if (isChord) { if (mine && last && !isGrace) last.push(el); continue; }
      if (isGrace) continue;
      if (!mine || isRest || !kids(el, 'pitch').length) { if (mine) last = null; continue; }
      last = [el];
      out.set(`m${idx}n${k++}`, last);
    }
  });
  return out;
}

function child(doc: Document, parent: Element, tag: string): Element {
  let c = kids(parent, tag)[0];
  if (!c) { c = doc.createElement(tag); parent.appendChild(c); }
  return c;
}

/** Insert an element into <note> respecting the MusicXML element order before <notations>. */
function notations(doc: Document, note: Element): Element {
  let n = kids(note, 'notations')[0];
  if (!n) {
    n = doc.createElement('notations');
    const after = kids(note, 'lyric')[0] ?? kids(note, 'play')[0] ?? null;
    note.insertBefore(n, after);
  }
  return n;
}

export function annotateMusicXml(xml: string, partId: string | undefined, tl: PerformanceTimeline, opts: AnnotateOptions): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const els = noteElements(doc, partId);
  const firstPass = new Map<string, (typeof tl.notes)[number]>();
  for (const n of tl.notes) if (!firstPass.has(n.baseId)) firstPass.set(n.baseId, n);
  const strokeStart = new Map(tl.strokes.map((s) => [s.notes[0], s]));
  let prevPos = -1, prevString = -1;
  for (const n of tl.notes) {
    if (!n.id.endsWith('@1') && firstPass.get(n.baseId) !== n) continue;
    const nodes = els.get(n.baseId);
    if (!nodes) continue;
    const color = opts.color && n.fingerSource === 'auto' ? AUTO_COLOR : null;
    // Position change: a Roman numeral above the note.
    const fingered = n.fingers.some((f) => f > 0) && !n.unsolved;
    if (fingered && n.position !== prevPos) {
      if (prevPos !== -1 || n.position !== 1) {
        const dir = doc.createElement('direction');
        dir.setAttribute('placement', 'above');
        const dt = doc.createElement('direction-type');
        const w = doc.createElement('words');
        w.setAttribute('font-size', '8');
        if (color) w.setAttribute('color', color);
        w.textContent = n.positionLabel;
        dt.appendChild(w); dir.appendChild(dt);
        nodes[0].parentElement!.insertBefore(dir, nodes[0]);
      }
      prevPos = n.position;
    }
    // Fingering and string number per note of the chord (chord order = pitch order in the file).
    nodes.forEach((el, i) => {
      if (n.unsolved || i >= n.fingers.length) return;
      const nt = notations(doc, el);
      const tech = child(doc, nt, 'technical');
      if (!kids(tech, 'fingering').length) {
        const f = doc.createElement('fingering');
        f.setAttribute('placement', 'above');
        if (color) f.setAttribute('color', color);
        f.textContent = String(n.fingers[i]);
        tech.appendChild(f);
      }
      const s = n.strings[i];
      if (opts.strings && i === n.fingers.length - 1 && s !== prevString && !kids(tech, 'string').length && n.pitches.length === 1) {
        const st = doc.createElement('string');
        st.setAttribute('placement', 'below');
        if (color) st.setAttribute('color', color);
        st.textContent = String(4 - s);
        tech.appendChild(st);
      }
    });
    if (!n.unsolved) prevString = n.strings[n.strings.length - 1];
    // Bow marks at the start of each stroke.
    const stroke = strokeStart.get(n.id);
    if (stroke && opts.bowMarks === 'all') {
      const tech = child(doc, notations(doc, nodes[0]), 'technical');
      if (!kids(tech, 'up-bow').length && !kids(tech, 'down-bow').length) {
        const b = doc.createElement(stroke.dir === 'down' ? 'down-bow' : 'up-bow');
        if (opts.color && stroke.dirSource === 'auto') b.setAttribute('color', AUTO_COLOR);
        tech.insertBefore(b, tech.firstChild);
      }
      if (stroke.flags.length) {
        const dir = doc.createElement('direction');
        dir.setAttribute('placement', 'below');
        const dt = doc.createElement('direction-type');
        const w = doc.createElement('words');
        w.setAttribute('font-size', '7');
        w.setAttribute('font-style', 'italic');
        w.setAttribute('color', '#c2410c');
        w.textContent = stroke.flags.includes('outOfBow') ? 'save bow' : 'retake?';
        dt.appendChild(w); dir.appendChild(dt);
        nodes[0].parentElement!.insertBefore(dir, nodes[0]);
      }
    }
  }
  return new XMLSerializer().serializeToString(doc);
}
