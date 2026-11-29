// App controller: loads a score, runs the engines in a worker, and drives audio, score
// cursor, 3D stage and the inspector from one clock.

import { AudioEngine } from './audio/engine';
import { renderOffline } from './audio/instrument';
import { alternatives as altsDirect, buildTimeline } from './engines/timeline';
import type { Alternative, AnalysisOptions, Level, NoteEvent, Override, PerformanceTimeline } from './engines/types';
import { STRING_NAMES } from './engines/types';
import { PoseSolver } from './pose/solve';
import { Stage, VIEWS, type ViewName } from './render/stage';
import { annotateMusicXml } from './score/annotate';
import { guessViolinPart, listParts, loadMusicXmlText, parseMusicXml } from './score/musicxml';
import type { Score } from './score/types';
import { ScoreView } from './ui/score';
import { Hud } from './ui/hud';
import { FINGER_COLORS } from './render/models';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const noteName = (m: number, spellFlat = false) => {
  const pc = m % 12;
  const sharpNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  return (spellFlat ? NAMES : sharpNames)[pc] + (Math.floor(m / 12) - 1);
};
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- Engine calls (worker, with a main-thread fallback) ----------
class Engines {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  constructor() {
    try {
      this.worker = new Worker(new URL('./engines/worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        if (e.data.ok) p.resolve(e.data.result); else p.reject(new Error(e.data.error));
      };
      this.worker.onerror = () => { this.worker = null; for (const p of this.pending.values()) p.reject(new Error('worker failed')); this.pending.clear(); };
    } catch { this.worker = null; }
  }
  private call<T>(msg: Record<string, unknown>, fallback: () => T): Promise<T> {
    if (!this.worker) return Promise.resolve().then(fallback);
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ ...msg, id });
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error('timeout')); }, 15000);
    }).catch(() => fallback());
  }
  analyse(score: Score, opts: AnalysisOptions) {
    return this.call<PerformanceTimeline>({ type: 'analyse', score, opts }, () => buildTimeline(score, opts));
  }
  alternatives(score: Score, opts: AnalysisOptions, index: number, tl: PerformanceTimeline) {
    return this.call<Alternative[]>({ type: 'alternatives', score, opts, index }, () => altsDirect(score, opts, index, tl));
  }
}

// ---------- State ----------
const engines = new Engines();
const audio = new AudioEngine();
const stage = new Stage($('stage'));
const scoreView = new ScoreView($('osmd'));
const hud = new Hud();
// Wide screens: the fingering map and bow meter sit in the side panel, so nothing covers the
// 3D view. Narrow screens: they float, compact, at the top left of the stage.
const narrow = window.matchMedia('(max-width: 900px)');
function placeHud() {
  const inPanel = !narrow.matches;
  hud.meterWidth = inPanel ? 266 : 210;
  (inPanel ? $('mapSlot') : $('hud')).appendChild(hud.mapEl);
  (inPanel ? $('meterSlot') : $('hud')).appendChild(hud.meterEl);
  hud.invalidate();
}
placeHud();
narrow.addEventListener('change', placeHud);
let xml = '';
let partId: string | undefined;
let score: Score | null = null;
let tl: PerformanceTimeline | null = null;
let solver: PoseSolver | null = null;
let level: Level = 'advanced';
let overrides: Record<string, Override> = {};
let pieceKey = '';
let currentIdx = -1;
let shownIdx = -2;
let auto = false;
let loopA: number | null = null, loopB: number | null = null;

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// ---------- Loading ----------
async function loadPiece(text: string, name: string) {
  audio.pause();
  xml = text;
  const parts = listParts(xml);
  partId = guessViolinPart(parts);
  const partSel = $<HTMLSelectElement>('part');
  partSel.hidden = parts.length < 2;
  partSel.innerHTML = parts.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  if (partId) partSel.value = partId;
  pieceKey = `vv:${hash(xml)}`;
  const saved = store.get<{ level?: Level; overrides?: Record<string, Override> }>(pieceKey, {});
  overrides = saved.overrides ?? {};
  if (saved.level) { level = saved.level; $<HTMLSelectElement>('level').value = level; }
  await loadPart();
  document.title = `${score?.title ?? name} · Violin Virtuoso`;
}

async function loadPart() {
  try {
    score = parseMusicXml(xml, partId);
  } catch (e) {
    showError((e as Error).message);
    return;
  }
  if (!score.notes.length) { showError('This part has no notes to play.'); return; }
  audio.seek(0);
  await analyse(true);
}

async function analyse(first = false) {
  if (!score) return;
  $('busy').hidden = false;
  const opts: AnalysisOptions = { level, overrides };
  const t = currentTime();
  try {
    tl = await engines.analyse(score, opts);
  } catch (e) {
    $('busy').hidden = true;
    showError(`Could not analyse this score: ${(e as Error).message}`);
    return;
  }
  $('busy').hidden = true;
  solver = new PoseSolver(tl);
  stage.setTimeline(tl);
  audio.setTimeline(tl);
  store.set(pieceKey, { level, overrides });
  $('tEnd').textContent = fmt(tl.duration);
  renderWarnings();
  shownIdx = -2;
  await scoreView.load(annotateMusicXml(xml, partId, tl, { bowMarks: 'all', color: true, strings: false })).catch((e) => console.warn('score render', e));
  if (first) seekTo(tl.notes[0] ? Math.max(0, tl.notes[0].t0) : 0);
  else seekTo(t);
}

function showError(msg: string) {
  const ul = $('warnings');
  ul.innerHTML = `<li>${msg}</li>`;
  $('noteTitle').textContent = 'No score loaded';
}

function renderWarnings() {
  const ul = $('warnings');
  const w = tl?.warnings ?? [];
  ul.innerHTML = w.length ? w.map((x) => `<li>${x}</li>`).join('') : '<li class="ok">Nothing to flag: every note has a fingering and enough bow.</li>';
}

// ---------- Time ----------
function currentTime() { return audio.now(); }
function seekTo(t: number) {
  if (!tl) return;
  t = Math.max(0, Math.min(tl.duration, t));
  audio.seek(t);
}
function noteFocusTime(n: NoteEvent) { return n.t0 + Math.min(0.12, (n.t1 - n.t0) / 2); }
function step(dir: 1 | -1) {
  if (!tl || !solver) return;
  audio.pause();
  updatePlayButton();
  const i = solver.noteIndexAt(currentTime());
  const j = Math.max(0, Math.min(tl.notes.length - 1, i < 0 ? 0 : i + dir));
  seekTo(noteFocusTime(tl.notes[j]));
}

// ---------- UI wiring ----------
async function initSamples() {
  const sel = $<HTMLSelectElement>('sample');
  try {
    const list = (await (await fetch('samples/index.json')).json()) as { file: string; title: string }[];
    sel.innerHTML = `<option value="" disabled>Sample pieces…</option>` + list.map((s) => `<option value="${s.file}">${s.title}</option>`).join('');
    const want = new URLSearchParams(location.search).get('sample');
    const first = list.find((s) => s.file.startsWith(want ?? '___')) ?? list.find((s) => s.file.startsWith('minuet')) ?? list[0];
    sel.value = first.file;
    sel.onchange = async () => loadPiece(await (await fetch(`samples/${sel.value}`)).text(), sel.value);
    await loadPiece(await (await fetch(`samples/${first.file}`)).text(), first.file);
  } catch (e) {
    showError(`Could not load the sample pieces: ${(e as Error).message}`);
  }
}

function wire() {
  $('open').onclick = () => $<HTMLInputElement>('fileInput').click();
  $<HTMLInputElement>('fileInput').onchange = async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const text = await loadMusicXmlText(await f.arrayBuffer(), f.name);
      $<HTMLSelectElement>('sample').value = '';
      await loadPiece(text, f.name);
    } catch (err) { showError((err as Error).message); }
  };
  $<HTMLSelectElement>('part').onchange = (e) => { partId = (e.target as HTMLSelectElement).value; loadPart(); };
  $<HTMLSelectElement>('level').title = 'Beginner: 1st position and open strings · Intermediate: up to 3rd position · Advanced: full range';
  $<HTMLSelectElement>('level').onchange = (e) => { level = (e.target as HTMLSelectElement).value as Level; analyse(); };
  $('toggleScore').onclick = () => {
    const l = document.querySelector('.layout')!;
    const off = l.classList.toggle('no-score');
    $('toggleScore').setAttribute('aria-pressed', String(!off));
  };
  const exported = () => (tl ? annotateMusicXml(xml, partId, tl, { bowMarks: 'all', color: false, strings: true }) : '');
  $('export').onclick = () => { if (tl) { $('exMsg').textContent = ''; $<HTMLDialogElement>('exportDlg').showModal(); } };
  $('exDownload').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([exported()], { type: 'application/vnd.recordare.musicxml+xml' }));
    a.download = `${(score?.title ?? 'score').replace(/[^\w\- ]+/g, '').trim() || 'score'} (fingered).musicxml`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('exCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(exported()); $('exMsg').textContent = 'Copied.'; }
    catch { $('exMsg').textContent = 'Copying was blocked here; use Download instead.'; }
  };
  $('about').onclick = () => $<HTMLDialogElement>('aboutDlg').showModal();
  // First visit: the learning-aid notice and safety disclaimer, until acknowledged.
  const NOTICE_KEY = 'vv:notice:v1';
  if (!store.get(NOTICE_KEY, false)) $('notice').hidden = false;
  $('noticeOk').onclick = () => { $('notice').hidden = true; store.set(NOTICE_KEY, true); };
  $('noticeMore').onclick = () => { $<HTMLDialogElement>('aboutDlg').showModal(); document.getElementById('ab-disclaimer')?.scrollIntoView({ block: 'start' }); };
  document.querySelectorAll<HTMLButtonElement>('.about-nav button, .about button.link').forEach((b) => {
    b.onclick = () => document.getElementById(b.dataset.go!)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // Close open menus and panels with a click or tap anywhere outside them.
  const closeNote = () => { $('inspector').classList.remove('open'); $('noteToggle').setAttribute('aria-expanded', 'false'); };
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    document.querySelectorAll<HTMLDetailsElement>('details.overlays[open]').forEach((d) => { if (!d.contains(t)) d.open = false; });
    if ($('inspector').classList.contains('open') && !$('inspector').contains(t) && !$('noteToggle').contains(t)) closeNote();
  });
  document.querySelectorAll<HTMLDialogElement>('dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      const r = dlg.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (e.target === dlg && !inside) dlg.close();
    });
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeNote(); document.querySelectorAll<HTMLDetailsElement>('details.overlays[open]').forEach((d) => (d.open = false)); } });
  $('noteToggle').onclick = () => {
    const open = $('inspector').classList.toggle('open');
    $('noteToggle').setAttribute('aria-expanded', String(open));
  };

  $('play').onclick = togglePlay;
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  audio.onEnd = updatePlayButton;
  const seek = $('seek');
  const seekFrom = (e: PointerEvent) => {
    if (!tl) return;
    const r = seek.getBoundingClientRect();
    seekTo(((e.clientX - r.left) / r.width) * tl.duration);
  };
  seek.onpointerdown = (e) => { seekFrom(e); seek.setPointerCapture(e.pointerId); seek.onpointermove = seekFrom; };
  seek.onpointerup = () => { seek.onpointermove = null; };
  $<HTMLInputElement>('tempo').oninput = (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    $('tempoVal').textContent = `${v}%`;
    audio.setRate(v / 100);
  };
  $('metro').onclick = () => { audio.metronome = !audio.metronome; $('metro').setAttribute('aria-pressed', String(audio.metronome)); };
  $('mute').onclick = () => { audio.muted = !audio.muted; $('mute').setAttribute('aria-pressed', String(!audio.muted)); $('mute').textContent = audio.muted ? 'Muted' : 'Sound'; };
  $('mute').setAttribute('aria-pressed', 'true');
  $('loopA').onclick = () => { const n = tl?.notes[currentIdx]; if (n) { loopA = n.t0; if (loopB !== null && loopB <= loopA) loopB = null; updateLoop(true); } };
  $('loopB').onclick = () => { const n = tl?.notes[currentIdx]; if (n) { loopB = n.t1 + 0.02; if (loopA === null || loopA >= loopB) loopA = tl!.notes[Math.max(0, currentIdx - 3)].t0; updateLoop(true); } };
  $('loopToggle').onclick = () => updateLoop(!audio.loop);

  // Views
  const vb = $('viewButtons');
  const SHORT: Record<ViewName, string> = { fingerboard: 'Fingers', bow: 'Bow', full: 'Full', eye: 'Eye', free: 'Free' };
  vb.innerHTML = VIEWS.map((v) => `<button data-view="${v.name}" title="${v.label} (${v.key})"><span class="long">${v.label}</span><span class="short">${SHORT[v.name]}</span></button>`).join('');
  vb.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) setSingleView(b.dataset.view as ViewName);
  };
  $('split').onclick = toggleSplit;
  $('auto').onclick = toggleAuto;
  $('zoomIn').onclick = () => stage.views.forEach((v) => stage.zoomBy(v, 0.85));
  $('zoomOut').onclick = () => stage.views.forEach((v) => stage.zoomBy(v, 1.18));
  const small = window.innerWidth < 700;
  document.querySelectorAll<HTMLInputElement>('[data-hud]').forEach((cb) => {
    const key = cb.dataset.hud === 'map' ? 'showMap' : 'showMeter';
    if (small && cb.dataset.hud === 'map') cb.checked = false;
    hud[key] = cb.checked;
    cb.onchange = () => { hud[key] = cb.checked; hud.invalidate(); };
  });
  document.querySelectorAll<HTMLInputElement>('[data-ov]').forEach((cb) => {
    cb.onchange = () => { (stage.overlays as unknown as Record<string, boolean>)[cb.dataset.ov!] = cb.checked; };
  });

  // Inspector
  const edit = (patch: Partial<Override>) => {
    const n = tl?.notes[currentIdx];
    if (!n) return;
    const o = { ...overrides[n.baseId], ...patch };
    for (const k of Object.keys(o) as (keyof Override)[]) if (o[k] === undefined) delete o[k];
    if (Object.keys(o).length) overrides[n.baseId] = o; else delete overrides[n.baseId];
    analyse();
  };
  $<HTMLSelectElement>('inString').onchange = (e) => { const v = (e.target as HTMLSelectElement).value; edit({ string: v === '' ? undefined : (Number(v) as 0) }); };
  $<HTMLSelectElement>('inFinger').onchange = (e) => { const v = (e.target as HTMLSelectElement).value; edit({ finger: v === '' ? undefined : Number(v) }); };
  $<HTMLSelectElement>('inBow').onchange = (e) => { const v = (e.target as HTMLSelectElement).value; edit({ dir: v === '' ? undefined : (v as 'up') }); };
  $('resetNote').onclick = () => { const n = tl?.notes[currentIdx]; if (n && overrides[n.baseId]) { delete overrides[n.baseId]; analyse(); } };
  $('resetAll').onclick = () => { overrides = {}; analyse(); };

  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (/^[1-5]$/.test(e.key)) setSingleView(VIEWS[Number(e.key) - 1].name);
    else if (e.key === 's' || e.key === 'S') toggleSplit();
    else if (e.key === 'a' || e.key === 'A') toggleAuto();
    else if (e.key === 'l' || e.key === 'L') updateLoop(!audio.loop);
  });
}

function updateLoop(on: boolean) {
  const band = $('loopBand');
  if (on && loopA !== null && loopB !== null && tl) {
    audio.loop = { a: loopA, b: loopB };
    band.hidden = false;
    band.style.left = `${(loopA / tl.duration) * 100}%`;
    band.style.width = `${((loopB - loopA) / tl.duration) * 100}%`;
  } else {
    audio.loop = null;
    band.hidden = true;
  }
  $('loopToggle').setAttribute('aria-pressed', String(!!audio.loop));
}

async function togglePlay() {
  if (!tl) return;
  if (audio.playing) audio.pause();
  else await audio.play(currentTime());
  updatePlayButton();
}
function updatePlayButton() {
  $('play').textContent = audio.playing ? '❚❚' : '▶';
  $('play').setAttribute('aria-label', audio.playing ? 'Pause' : 'Play');
}

function setSingleView(v: ViewName) {
  auto = false;
  $('auto').setAttribute('aria-pressed', 'false');
  stage.setViews([v]);
  syncViewUi();
}
function toggleSplit() {
  auto = false;
  $('auto').setAttribute('aria-pressed', 'false');
  stage.setViews(stage.views.length === 2 ? [stage.views[0]] : ['fingerboard', 'bow']);
  syncViewUi();
}
function toggleAuto() {
  auto = !auto;
  $('auto').setAttribute('aria-pressed', String(auto));
  if (auto) { stage.resetAuto(); stage.setViews([stage.autoView(currentTime())]); }
  syncViewUi();
}
function syncViewUi() {
  const views = stage.views;
  document.querySelectorAll<HTMLButtonElement>('#viewButtons button').forEach((b) => b.setAttribute('aria-pressed', String(views.length === 1 && views[0] === b.dataset.view)));
  $('split').setAttribute('aria-pressed', String(views.length === 2));
  const labels = $('paneLabels');
  if (views.length < 2) { labels.innerHTML = ''; return; }
  // Side by side: each menu at the top of its pane. Stacked: both menus meet at the divider,
  // away from the overlays in the corners.
  const rects = stage.paneRects;
  const stacked = rects.length === 2 && rects[1].y > 0;
  labels.innerHTML = rects.map((r, i) => `<div class="pane-label" style="left:${r.x + r.w / 2}px;top:${stacked && i === 0 ? r.y + r.h - 46 : r.y}px"><select data-pane="${i}" aria-label="View for pane ${i + 1}">${VIEWS.map((v) => `<option value="${v.name}"${v.name === r.view ? ' selected' : ''}>${v.label}</option>`).join('')}</select></div>`).join('');
  labels.querySelectorAll<HTMLSelectElement>('select').forEach((s) => { s.onchange = () => { stage.setView(Number(s.dataset.pane), s.value as ViewName); syncViewUi(); }; });
}
new ResizeObserver(() => syncViewUi()).observe($('stage'));

// ---------- Per-note UI ----------
function describe(n: NoteEvent) {
  const names = n.pitches.map((p, i) => noteName(p, (score?.notes[n.index]?.spell[i] ?? 0) < 0)).join(' + ');
  const fingers = n.unsolved ? 'out of range' : n.pitches.map((_, i) => `<b style="color:${FINGER_COLORS[n.fingers[i]]}">${n.fingers[i] === 0 ? 'open' : `finger ${n.fingers[i]}`}</b> on ${STRING_NAMES[n.strings[i]]}`).join(', ');
  return { names, fingers };
}

async function onNoteChange(n: NoteEvent | null) {
  const card = $('noteCard');
  if (!n || !tl) { card.innerHTML = ''; return; }
  const d = describe(n);
  const stroke = n.stroke ? tl.strokes.find((s) => s.id === n.stroke) : null;
  const bowText = n.pizz ? '<b>pizz.</b>' : stroke ? `<b class="bow-${stroke.dir}">${stroke.dir === 'down' ? '<span class="sym">⊓</span> down-bow' : '<span class="sym">V</span> up-bow'}</b>` : '';
  card.innerHTML = `<div class="big">${d.names}</div><div class="row">${d.fingers}</div><div class="row">Position <b>${n.unsolved ? '–' : n.positionLabel}</b> · ${bowText}</div><div class="row">Bar ${n.measureNumber}</div>`;
  const source = n.fingerSource === 'user' ? ' · your choice' : n.fingerSource === 'score' ? ' · from the score' : '';
  $('noteTitle').innerHTML = `<div class="nt-name">${d.names}</div><div class="nt-row">${d.fingers}</div>`
    + `<div class="nt-row">Position <b>${n.unsolved ? '–' : n.positionLabel}</b></div>${bowText ? `<div class="nt-row">${bowText}</div>` : ''}`
    + `<div class="nt-row muted">Bar ${n.measureNumber}${source}</div>`;
  const ov = overrides[n.baseId] ?? {};
  $<HTMLSelectElement>('inString').value = ov.string !== undefined ? String(ov.string) : '';
  $<HTMLSelectElement>('inFinger').value = ov.finger !== undefined ? String(ov.finger) : '';
  $<HTMLSelectElement>('inBow').value = ov.dir ?? '';
  const alts = $('alts');
  alts.innerHTML = '';
  if (!audio.playing && score && n.pitches.length === 1) {
    const want = n.id;
    const list = await engines.alternatives(score, { level, overrides }, n.index, tl);
    if (tl.notes[currentIdx]?.id !== want) return;
    alts.innerHTML = list.length ? '<div class="lbl">Other ways to play it</div>' + list.map((a, i) =>
      `<button class="alt" data-i="${i}">Finger ${a.finger === 0 ? '0 (open)' : a.finger} on ${STRING_NAMES[a.string]} · position ${a.positionLabel}</button>`).join('') : '';
    alts.querySelectorAll<HTMLButtonElement>('.alt').forEach((b) => {
      b.onclick = () => { const a = list[Number(b.dataset.i)]; overrides[n.baseId] = { ...overrides[n.baseId], string: a.string, finger: a.finger }; analyse(); };
    });
  }
}

// ---------- Frame loop ----------
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (tl && solver) {
    const t = currentTime();
    const pose = solver.solve(t);
    if (auto) {
      const v = stage.autoView(t);
      if (stage.views.length !== 1 || stage.views[0] !== v) { stage.setViews([v]); syncViewUi(); }
    }
    stage.update(pose, dt);
    hud.update(pose);
    currentIdx = Math.max(0, solver.noteIndexAt(t));
    if (currentIdx !== shownIdx) {
      shownIdx = currentIdx;
      const n = tl.notes[currentIdx] ?? null;
      scoreView.show(n);
      onNoteChange(n);
    }
    $('tNow').textContent = fmt(t);
    $('seekFill').style.width = `${(t / Math.max(0.01, tl.duration)) * 100}%`;
    if ((audio.playing ? '❚❚' : '▶') !== $('play').textContent) updatePlayButton();
  }
  stage.render();
  requestAnimationFrame(frame);
}

wire();
syncViewUi();
initSamples();
requestAnimationFrame(frame);
(window as unknown as { vv: unknown }).vv = { audio, stage, get tl() { return tl; }, seekTo, step, setSingleView, toggleSplit, renderOffline };
