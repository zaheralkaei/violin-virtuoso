// Teaching overlays drawn in 2D over the stage: a fingering map (the fingerboard seen from
// above, nut at the top, G to E from left to right) and a bow meter (frog to tip).

import type { NoteEvent } from '../engines/types';
import { STRING_NAMES } from '../engines/types';
import { FINGER_OFFSETS, OPEN_PITCH, anchorForPosition, stopDistance } from '../pose/geometry';
import type { Pose } from '../pose/solve';
import { FINGER_COLORS } from '../render/models';

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const pitchName = (m: number) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const MAX_D = stopDistance(17); // the map shows the string down to 17 semitones
const ORD = ['open', '1st', '2nd', '3rd', '4th'];

function hiDpi(c: HTMLCanvasElement, w: number, h: number) {
  const r = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.round(w * r); c.height = Math.round(h * r);
  c.style.width = `${w}px`; c.style.height = `${h}px`;
  const g = c.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  return g;
}

export class Hud {
  /** The two panels; main.ts puts them in the side panel (wide screens) or over the stage. */
  readonly mapEl: HTMLElement;
  readonly meterEl: HTMLElement;
  private map: HTMLCanvasElement;
  private meter: HTMLCanvasElement;
  private caption: HTMLElement;
  private lastKey = '';
  showMap = true;
  showMeter = true;
  /** Bow meter width in CSS pixels (wider in the side panel). */
  meterWidth = 210;

  constructor() {
    this.mapEl = document.createElement('div');
    this.mapEl.className = 'hud-map';
    this.mapEl.innerHTML = `<div class="hud-cap"></div><canvas aria-label="Fingering map"></canvas>`;
    this.meterEl = document.createElement('div');
    this.meterEl.className = 'hud-meter';
    this.meterEl.innerHTML = `<canvas aria-label="Bow meter"></canvas>`;
    this.map = this.mapEl.querySelector('canvas')!;
    this.meter = this.meterEl.querySelector('canvas')!;
    this.caption = this.mapEl.querySelector('.hud-cap')!;
  }

  update(p: Pose) {
    this.mapEl.hidden = !this.showMap;
    this.meterEl.hidden = !this.showMeter;
    if (this.showMap) {
      const key = `${p.current?.id}|${p.next?.id}|${p.current?.fingers}|${p.current?.strings}`;
      if (key !== this.lastKey) { this.lastKey = key; this.drawMap(p.current, p.next); }
    }
    if (this.showMeter) this.drawMeter(p);
  }

  invalidate() { this.lastKey = ''; }

  private drawMap(cur: NoteEvent | null, next: NoteEvent | null) {
    const W = 150, H = 232;
    const g = hiDpi(this.map, W, H);
    const top = 14, bottom = H - 8, left = 30;
    const yOf = (d: number) => top + (d / MAX_D) * (bottom - top);
    const xOf = (s: number, y: number) => {
      const spread = 13 + 6 * ((y - top) / (bottom - top));
      return left + 58 + (s - 1.5) * spread;
    };
    g.clearRect(0, 0, W, H);
    // Fingerboard: tapered ebony.
    g.fillStyle = '#1d1a17';
    g.beginPath();
    g.moveTo(xOf(-0.6, top), top - 6); g.lineTo(xOf(3.6, top), top - 6);
    g.lineTo(xOf(3.6, bottom), bottom); g.lineTo(xOf(-0.6, bottom), bottom); g.closePath();
    g.fill();
    g.fillStyle = '#efe6d2';
    g.fillRect(xOf(-0.6, top) - 1, top - 8, xOf(3.6, top) - xOf(-0.6, top) + 2, 3); // nut
    // Position guide lines: where the first finger goes in each position.
    g.font = '600 10px system-ui, sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let pos = 1; pos <= 7; pos++) {
      const y = yOf(stopDistance(anchorForPosition(pos)));
      const active = cur && !cur.unsolved && cur.position === pos;
      g.strokeStyle = active ? 'rgba(57,184,255,0.75)' : 'rgba(255,255,255,0.09)';
      g.lineWidth = active ? 1.5 : 1;
      g.beginPath(); g.moveTo(xOf(-0.6, y), y); g.lineTo(xOf(3.6, y), y); g.stroke();
      g.fillStyle = active ? '#39b8ff' : 'rgba(255,255,255,0.35)';
      g.fillText(ROMAN[pos], left - 6, y);
    }
    // Strings.
    for (let s = 0; s < 4; s++) {
      const active = !!cur && !cur.unsolved && cur.strings.includes(s as 0);
      g.strokeStyle = active ? '#7fd0ff' : ['#d6d9dc', '#bec5cb', '#c9bfa6', '#e3c06a'][s];
      g.lineWidth = active ? 2.2 : 1.1 + (3 - s) * 0.35;
      g.beginPath(); g.moveTo(xOf(s, top), top - 4); g.lineTo(xOf(s, bottom), bottom); g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.75)';
      g.textAlign = 'center';
      g.fillText(STRING_NAMES[s], xOf(s, top), 5);
    }
    const dot = (s: number, d: number, f: number, mode: 'play' | 'held' | 'next') => {
      const y = d === 0 ? top - 1 : yOf(d);
      const x = xOf(s, y);
      const r = 7.5;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      if (mode === 'next') {
        g.setLineDash([3, 2]); g.strokeStyle = FINGER_COLORS[f]; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]);
        return;
      }
      g.globalAlpha = mode === 'held' ? 0.45 : 1;
      if (f === 0) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      else { g.fillStyle = FINGER_COLORS[f]; g.fill(); }
      g.fillStyle = f === 0 ? '#fff' : f === 3 ? '#0b0f16' : '#fff';
      g.font = '800 10px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(String(f), x, y + 0.5);
      g.globalAlpha = 1;
    };
    // The next note (dashed), then fingers held down, then the note being played.
    if (next && !next.unsolved && next.id !== cur?.id) {
      next.pitches.forEach((pt, i) => { if (next.fingers[i] > 0) dot(next.strings[i], stopDistance(pt - OPEN_PITCH[next.strings[i]]), next.fingers[i], 'next'); });
    }
    if (cur && !cur.unsolved) {
      const top_ = cur.pitches.length - 1;
      const f = cur.fingers[top_], s = cur.strings[top_];
      if (f > 1) {
        const anchor = cur.pitches[top_] - OPEN_PITCH[s] - FINGER_OFFSETS[f - 1];
        for (let k = 1; k < f; k++) if (!cur.fingers.includes(k)) dot(s, stopDistance(anchor + FINGER_OFFSETS[k - 1]), k, 'held');
      }
      cur.pitches.forEach((pt, i) => dot(cur.strings[i], cur.fingers[i] === 0 ? 0 : stopDistance(pt - OPEN_PITCH[cur.strings[i]]), cur.fingers[i], 'play'));
      const parts = cur.pitches.map((pt, i) => `${pitchName(pt)}: <b style="color:${FINGER_COLORS[cur.fingers[i]]}">${cur.fingers[i] === 0 ? 'open' : `${ORD[cur.fingers[i]]} finger`}</b> on ${STRING_NAMES[cur.strings[i]]}`);
      this.caption.innerHTML = `${parts.join('<br>')}<br><span class="muted">Position ${cur.positionLabel}</span>`;
    } else {
      this.caption.innerHTML = cur?.unsolved ? 'Out of the violin’s range' : '';
    }
  }

  private drawMeter(p: Pose) {
    const W = this.meterWidth, H = 62;
    const g = hiDpi(this.meter, W, H);
    g.clearRect(0, 0, W, H);
    const x0 = 34, x1 = W - 30, y = 20;
    const X = (b: number) => x0 + b * (x1 - x0);
    g.font = '600 10px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.textAlign = 'right'; g.fillText('Frog', x0 - 5, y);
    g.textAlign = 'left'; g.fillText('Tip', x1 + 5, y);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath(); g.roundRect(x0, y - 4, x1 - x0, 8, 4); g.fill();
    const s = p.stroke;
    const col = p.bowDir === 'up' ? '#39b8ff' : '#ffb020';
    if (s) {
      const a = Math.min(s.bowFrom, s.bowTo), b = Math.max(s.bowFrom, s.bowTo);
      g.fillStyle = p.bowDir === 'up' ? 'rgba(57,184,255,0.45)' : 'rgba(255,176,32,0.45)';
      g.beginPath(); g.roundRect(X(a), y - 4, Math.max(2, X(b) - X(a)), 8, 4); g.fill();
      // arrow showing which way the bow travels
      const dir = s.bowTo >= s.bowFrom ? 1 : -1;
      const ax = X(s.bowTo);
      g.fillStyle = col;
      g.beginPath(); g.moveTo(ax + dir * 5, y); g.lineTo(ax - dir * 2, y - 6); g.lineTo(ax - dir * 2, y + 6); g.closePath(); g.fill();
    }
    g.fillStyle = p.bowLifted ? 'rgba(255,255,255,0.4)' : '#ffffff';
    g.beginPath(); g.arc(X(p.bowPoint), y, 5.5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = col; g.lineWidth = 2; g.stroke();
    // Text line: direction, amount of bow, where on the string.
    g.textAlign = 'left';
    g.font = '600 11px system-ui, sans-serif';
    let text = 'Bow lifted';
    if (p.current?.pizz) text = 'Pizzicato: bow off the string';
    else if (s && !p.bowLifted) {
      const amount = Math.round(Math.abs(s.bowTo - s.bowFrom) * 100);
      const where = s.contact > 0.62 ? 'near the bridge' : s.contact < 0.36 ? 'towards the fingerboard' : 'midway';
      text = `${s.dir === 'down' ? 'Down' : 'Up'}-bow · ${amount}% of the bow · ${where}`;
    }
    g.fillStyle = '#e8eaee';
    g.fillText(text, 8, 44);
  }
}
