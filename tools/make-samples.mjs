// Writes the bundled sample scores to public/samples as MusicXML.
// All melodies are public domain or written for this project.
//
// Token grammar per note:  <pitch>[+<pitch>...]<dur>[d][mods]   or  r<dur>[d]
//   pitch  C4, F#5, Bb4      dur  w h q e s   d = dotted
//   mods   ( slur start  ) slur stop  ^ up-bow  v down-bow  ! staccato  > accent  _ tenuto  ~ tie to next
// A measure is a string of tokens, or {notes, dyn, words, tempo, repeat, ending}.

import { writeFileSync, mkdirSync } from 'node:fs';

const DIV = 4; // divisions per quarter
const DUR = { w: 16, h: 8, q: 4, e: 2, s: 1 };
const TYPE = { 16: 'whole', 8: 'half', 4: 'quarter', 2: 'eighth', 1: '16th' };
const SHARPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

function keyAlter(fifths, step) {
  if (fifths > 0 && SHARPS.slice(0, fifths).includes(step)) return 1;
  if (fifths < 0 && [...SHARPS].reverse().slice(0, -fifths).includes(step)) return -1;
  return 0;
}

function pitchXml(p, fifths) {
  const m = /^([A-G])(#|b)?(\d)$/.exec(p);
  if (!m) throw new Error('bad pitch ' + p);
  const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const acc = alter !== keyAlter(fifths, m[1]) ? (alter === 1 ? 'sharp' : alter === -1 ? 'flat' : 'natural') : null;
  return { xml: `<pitch><step>${m[1]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${m[3]}</octave></pitch>`, acc };
}

function noteXml(tok, fifths, tieOpen) {
  const m = /^(r|[A-G][#b]?\d(?:\+[A-G][#b]?\d)*)([whqes])(d?)(.*)$/.exec(tok);
  if (!m) throw new Error('bad token ' + tok);
  let dur = DUR[m[2]];
  const dotted = m[3] === 'd';
  if (dotted) dur = dur * 1.5;
  const mods = m[4];
  const type = TYPE[DUR[m[2]]];
  if (m[1] === 'r') return { xml: `<note><rest/><duration>${dur}</duration><voice>1</voice><type>${type}</type>${dotted ? '<dot/>' : ''}</note>`, dur, ties: [] };
  const pitches = m[1].split('+');
  const out = [];
  const ties = [];
  pitches.forEach((p, i) => {
    const { xml, acc } = pitchXml(p, fifths);
    const tStop = tieOpen.includes(p);
    const tStart = mods.includes('~');
    if (tStart) ties.push(p);
    const notations = [];
    if (tStop) notations.push('<tied type="stop"/>');
    if (tStart) notations.push('<tied type="start"/>');
    if (i === 0) {
      if (mods.includes('(')) notations.push('<slur type="start" number="1"/>');
      if (mods.includes(')')) notations.push('<slur type="stop" number="1"/>');
      const tech = [];
      if (mods.includes('^')) tech.push('<up-bow/>');
      if (mods.includes('v')) tech.push('<down-bow/>');
      if (tech.length) notations.push(`<technical>${tech.join('')}</technical>`);
      const art = [];
      if (mods.includes('!')) art.push('<staccato/>');
      if (mods.includes('>')) art.push('<accent/>');
      if (mods.includes('_')) art.push('<tenuto/>');
      if (art.length) notations.push(`<articulations>${art.join('')}</articulations>`);
    }
    out.push(`<note>${i ? '<chord/>' : ''}${xml}<duration>${dur}</duration>` +
      `${tStop ? '<tie type="stop"/>' : ''}${tStart ? '<tie type="start"/>' : ''}` +
      `<voice>1</voice><type>${type}</type>${dotted ? '<dot/>' : ''}${acc ? `<accidental>${acc}</accidental>` : ''}` +
      `<stem>${p.slice(-1) >= '5' ? 'down' : 'up'}</stem>` +
      `${notations.length ? `<notations>${notations.join('')}</notations>` : ''}</note>`);
  });
  return { xml: out.join(''), dur, ties };
}

function score({ title, composer, fifths, beats, beatType, tempo, measures }) {
  const parts = [];
  let tieOpen = [];
  measures.forEach((meas, i) => {
    const m = typeof meas === 'string' ? { notes: meas } : meas;
    const body = [];
    if (m.repeat === 'start' || m.repeat === 'both') body.push('<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
    if (m.ending) body.push(`<barline location="left"><ending number="${m.ending}" type="start"/></barline>`);
    if (i === 0) {
      body.push(`<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths></key>` +
        `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`);
      body.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`);
    }
    if (m.dyn) body.push(`<direction placement="below"><direction-type><dynamics><${m.dyn}/></dynamics></direction-type></direction>`);
    if (m.words) body.push(`<direction placement="above"><direction-type><words>${m.words}</words></direction-type></direction>`);
    let total = 0;
    for (const tok of m.notes.trim().split(/\s+/)) {
      const n = noteXml(tok, fifths, tieOpen);
      tieOpen = n.ties;
      total += n.dur;
      body.push(n.xml);
    }
    const full = (beats * 4 / beatType) * DIV;
    const implicit = i === 0 && total < full ? ' implicit="yes"' : '';
    if (m.endingStop) body.push(`<barline location="right">${m.repeat === 'end' || m.repeat === 'both' ? '<bar-style>light-heavy</bar-style>' : ''}<ending number="${m.endingStop}" type="${m.endingStopType ?? 'stop'}"/>${m.repeat === 'end' || m.repeat === 'both' ? '<repeat direction="backward"/>' : ''}</barline>`);
    else if (m.repeat === 'end' || m.repeat === 'both') body.push('<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>');
    else if (i === measures.length - 1) body.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    parts.push(`<measure number="${i === 0 && implicit ? 0 : i + (measures[0].pickup ? 0 : 1)}"${implicit}>${body.join('')}</measure>`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
<work><work-title>${title}</work-title></work>
<identification><creator type="composer">${composer}</creator><rights>Public domain</rights></identification>
<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>
<part id="P1">${parts.join('\n')}</part>
</score-partwise>
`;
}

const SAMPLES = {
  'twinkle.musicxml': {
    title: 'Twinkle, Twinkle, Little Star', composer: 'Traditional', fifths: 3, beats: 4, beatType: 4, tempo: 96,
    measures: [
      { notes: 'A4qv A4q E5q E5q', dyn: 'mf' }, 'F#5q F#5q E5h', 'D5q D5q C#5q C#5q', 'B4q B4q A4h',
      'E5q E5q D5q D5q', 'C#5q C#5q B4h', 'E5q E5q D5q D5q', 'C#5q C#5q B4h',
      'A4q A4q E5q E5q', 'F#5q F#5q E5h', 'D5q D5q C#5q C#5q', 'B4q B4q A4h',
    ],
  },
  'minuet-in-g.musicxml': {
    title: 'Minuet in G (BWV Anh. 114)', composer: 'Christian Petzold', fifths: 1, beats: 3, beatType: 4, tempo: 108,
    measures: [
      { notes: 'D5qv G4e( A4e) B4e( C5e)', dyn: 'mf', repeat: 'start' }, 'D5q G4q G4q', 'E5q C5e( D5e) E5e( F#5e)', 'G5q G4q G4q',
      'C5q D5e( C5e) B4e( A4e)', 'B4q C5e( B4e) A4e( G4e)', 'F#4q G4e( A4e) B4e( G4e)', 'A4hd',
      'D5q G4e( A4e) B4e( C5e)', 'D5q G4q G4q', 'E5q C5e( D5e) E5e( F#5e)', 'G5q G4q G4q',
      'C5q D5e( C5e) B4e( A4e)', 'B4q C5e( B4e) A4e( G4e)', 'A4q B4e( A4e) G4e( F#4e)', { notes: 'G4hd', repeat: 'end' },
    ],
  },
  'g-major-scale.musicxml': {
    title: 'G Major Scale, Two Octaves', composer: 'Exercise', fifths: 1, beats: 4, beatType: 4, tempo: 84,
    measures: [
      { notes: 'G3qv A3q B3q C4q', dyn: 'mf' }, 'D4q E4q F#4q G4q', 'A4q B4q C5q D5q', 'E5q F#5q G5q F#5q',
      'E5q D5q C5q B4q', 'A4q G4q F#4q E4q', 'D4q C4q B3q A3q', 'G3w',
    ],
  },
  'shifting-study.musicxml': {
    title: 'Shifting Study in D', composer: 'Violin Virtuoso', fifths: 2, beats: 4, beatType: 4, tempo: 72,
    measures: [
      { notes: 'D4e(v E4e F#4e G4e) A4e( B4e C#5e D5e)', dyn: 'p' },
      'E5e( F#5e G5e A5e) B5q C#6q',
      { notes: 'D6q^ C#6e( B5e) A5q G5e( F#5e)', dyn: 'mf' },
      'E5e( F#5e G5e F#5e) E5q! D5q!',
      'C#5e( D5e E5e D5e) C#5q A4q',
      { notes: 'D5q~ D5e E5e( F#5e G5e) A5q>', dyn: 'f' },
      'D4+A4h A4+F#5h',
      { notes: 'D5w', dyn: 'p' },
    ],
  },
};

mkdirSync('public/samples', { recursive: true });
for (const [file, def] of Object.entries(SAMPLES)) {
  writeFileSync(`public/samples/${file}`, score(def));
  console.log('wrote', file);
}
writeFileSync('public/samples/index.json', JSON.stringify(Object.entries(SAMPLES).map(([file, d]) => ({ file, title: d.title, composer: d.composer })), null, 2));
