// Procedural canvas textures: spruce top, flamed maple, pernambuco, floor and backdrop.
// Drawn once at start-up so the app ships with no image files.

import * as THREE from 'three';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Deterministic pseudo-random numbers, so every load looks the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function tex(c: HTMLCanvasElement, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

/** Spruce top under amber varnish: fine straight grain along the length, darker towards
 *  the edges (the shaded "burst" makers give a violin). u runs along the body, v across. */
export function spruceTop() {
  const { c, g } = canvas(1024, 512);
  const r = rng(7);
  g.fillStyle = '#b0601f';
  g.fillRect(0, 0, 1024, 512);
  for (let y = 0; y < 512; y += 1 + r() * 3.2) {
    const a = 0.08 + r() * 0.22;
    g.fillStyle = `rgba(92, 38, 8, ${a})`;
    g.fillRect(0, y, 1024, 0.6 + r() * 1.4);
  }
  // faint cross figure (medullary rays)
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(255, 214, 150, ${0.03 + r() * 0.05})`;
    g.fillRect(r() * 1024, r() * 512, 8 + r() * 40, 1);
  }
  const burst = g.createRadialGradient(560, 256, 60, 512, 256, 560);
  burst.addColorStop(0, 'rgba(255, 180, 80, 0.16)');
  burst.addColorStop(0.5, 'rgba(0,0,0,0)');
  burst.addColorStop(1, 'rgba(45, 10, 2, 0.7)');
  g.fillStyle = burst;
  g.fillRect(0, 0, 1024, 512);
  return tex(c);
}

/** Flamed maple (back, ribs, neck, scroll): bold stripes across the grain. */
export function flamedMaple(seed = 3, base = '#a24c18', light = 'rgba(255, 196, 120, ', scale = 1) {
  const { c, g } = canvas(512, 512);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70 * scale; i++) {
    const x = r() * 560 - 24;
    const w = 3 + r() * 9;
    const tilt = 0.25 + r() * 0.2;
    g.save();
    g.translate(x, 0);
    g.transform(1, 0, tilt, 1, 0, 0);
    const grad = g.createLinearGradient(-w, 0, w, 0);
    grad.addColorStop(0, `${light}0)`);
    grad.addColorStop(0.5, `${light}${0.12 + r() * 0.22})`);
    grad.addColorStop(1, `${light}0)`);
    g.fillStyle = grad;
    g.fillRect(-w - 200, 0, 2 * w, 512);
    g.restore();
  }
  for (let y = 0; y < 512; y += 4 + r() * 6) {
    g.fillStyle = `rgba(60, 20, 4, ${0.05 + r() * 0.07})`;
    g.fillRect(0, y, 512, 1);
  }
  return tex(c, true);
}

/** Plain lengthwise grain for the bow stick and bridge. */
export function straightGrain(base: string, line: string, seed = 11) {
  const { c, g } = canvas(256, 64);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 64);
  for (let y = 0; y < 64; y += 1 + r() * 2.5) {
    g.fillStyle = line.replace('A', (0.08 + r() * 0.18).toFixed(2));
    g.fillRect(0, y, 256, 0.7);
  }
  return tex(c, true);
}

/** Stage floor: a soft pool of light on dark boards. */
export function floorTexture() {
  const { c, g } = canvas(1024, 1024);
  const r = rng(5);
  g.fillStyle = '#1b1d22';
  g.fillRect(0, 0, 1024, 1024);
  for (let x = 0; x < 1024; x += 64) {
    g.fillStyle = `rgba(255,255,255,${0.012 + r() * 0.02})`;
    g.fillRect(x, 0, 62, 1024);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(x + 62, 0, 2, 1024);
  }
  const pool = g.createRadialGradient(512, 512, 40, 512, 512, 512);
  pool.addColorStop(0, 'rgba(255, 228, 190, 0.32)');
  pool.addColorStop(0.45, 'rgba(255, 228, 190, 0.08)');
  pool.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
  g.fillStyle = pool;
  g.fillRect(0, 0, 1024, 1024);
  return tex(c);
}

/** Background: a deep blue-grey wash with a lighter band behind the player. */
export function backdrop() {
  const { c, g } = canvas(16, 512);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#0d1016');
  grad.addColorStop(0.55, '#20252f');
  grad.addColorStop(1, '#12141a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 512);
  return tex(c);
}
