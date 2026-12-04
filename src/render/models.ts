// Procedural models: violin and bow (in their own frames, see pose/geometry.ts) and a
// player whose limbs and hands are drawn between joint positions from the pose solver.
// Everything is built from code (no third-party assets).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  BODY_CX, BODY_HALF, CHINREST_TOP, FINGERBOARD_END, HAIR_LENGTH, L, STICK_OFFSET, TOP_EDGE,
  archAt, stringAngle, stringPoint, topZ,
} from '../pose/geometry';
import type { ArmPose, HandPose } from '../pose/solve';
import { RIG, curlChain, FINGER_SEGMENTS, LEFT_POLE, THUMB_SEGMENTS } from '../pose/solve';
import { flamedMaple, spruceTop, straightGrain } from './textures';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Colours used for finger numbers everywhere (labels, fingertips, map, inspector). */
export const FINGER_COLORS = ['#f4f1ea', '#2f9bff', '#22c55e', '#f59e0b', '#f0506e'];

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
export const MATS = {
  top: new THREE.MeshPhysicalMaterial({ map: spruceTop(), roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
  maple: new THREE.MeshPhysicalMaterial({ map: flamedMaple(3), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
  mapleRibs: new THREE.MeshPhysicalMaterial({ map: flamedMaple(9), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
  edge: std({ color: 0x5a2309, roughness: 0.45 }),
  bridge: std({ map: straightGrain('#e6c48f', 'rgba(140,90,40,A)', 4), roughness: 0.7 }),
  ebony: std({ color: 0x15120f, roughness: 0.5 }),
  hole: new THREE.MeshBasicMaterial({ color: 0x0a0604, side: THREE.DoubleSide }),
  inside: std({ color: 0x2a1205, roughness: 0.9 }),
  purfling: std({ color: 0x120a06, roughness: 0.6 }),
  strings: [
    std({ color: 0xd6d9dc, roughness: 0.28, metalness: 0.9 }), // G: silver wound
    std({ color: 0xbec5cb, roughness: 0.3, metalness: 0.85 }), // D: aluminium
    std({ color: 0xc9bfa6, roughness: 0.32, metalness: 0.7 }), // A
    std({ color: 0xe3c06a, roughness: 0.22, metalness: 0.95 }), // E: gold-plated steel
  ],
  silk: [0xb3262e, 0x1f6f43, 0x8a6b1d, 0x5b3a8c].map((c) => std({ color: c, roughness: 0.8 })),
  stringActive: std({ color: 0x39b8ff, emissive: 0x1a86e0, emissiveIntensity: 1.6, roughness: 0.3 }),
  hair: std({ color: 0xf2ede0, roughness: 0.95 }),
  stick: new THREE.MeshPhysicalMaterial({ map: straightGrain('#6a2a10', 'rgba(30,8,2,A)', 8), roughness: 0.35, clearcoat: 0.5 }),
  pearl: std({ color: 0xeef4f2, roughness: 0.15, metalness: 0.25, emissive: 0x223333, emissiveIntensity: 0.2 }),
  silver: std({ color: 0xd4d8dc, roughness: 0.2, metalness: 1 }),
  leather: std({ color: 0x3a2414, roughness: 0.85 }),
  bone: std({ color: 0xf3ead6, roughness: 0.5 }),
  rest: std({ color: 0x2b2d31, roughness: 0.6 }),
  restPad: std({ color: 0x3a3d43, roughness: 0.95 }),
  // Skin: a warm tone with a soft reddish sheen at grazing angles (light scattered under
  // the skin), so hands read as hands rather than as pale plastic under the studio lights.
  skin: new THREE.MeshPhysicalMaterial({ color: 0xcf9676, roughness: 0.52, sheen: 0.6, sheenColor: new THREE.Color(0xff8a66), sheenRoughness: 0.55 }),
  skinShade: new THREE.MeshPhysicalMaterial({ color: 0xbd8364, roughness: 0.58, sheen: 0.4, sheenColor: new THREE.Color(0xff8a66), sheenRoughness: 0.6 }),
  lips: std({ color: 0xa65f58, roughness: 0.55 }),
  nail: new THREE.MeshPhysicalMaterial({ color: 0xe8b5a4, roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
  eyeWhite: std({ color: 0xf3f1ec, roughness: 0.3 }),
  iris: std({ color: 0x3b2a1e, roughness: 0.3 }),
  hairMat: std({ color: 0x2b1d15, roughness: 0.75 }),
  shirt: std({ color: 0x24324a, roughness: 0.82 }),
  shirtDark: std({ color: 0x1c2739, roughness: 0.85 }),
  collar: std({ color: 0xe9e6df, roughness: 0.8 }),
  trousers: std({ color: 0x202228, roughness: 0.9 }),
  shoes: std({ color: 0x0f0f10, roughness: 0.4 }),
  ghost: new THREE.MeshBasicMaterial({ color: 0x39b8ff, transparent: true, opacity: 0.35, depthWrite: false }),
  contact: new THREE.MeshBasicMaterial({ color: 0xffb020 }),
  fingerRing: FINGER_COLORS.map((c) => new THREE.MeshBasicMaterial({ color: c })),
};

/** A capsule drawn between two points; call set(a, b) each frame. */
export class Limb extends THREE.Mesh {
  caps: THREE.Mesh[];
  private static up = V3(0, 1, 0);
  constructor(radius: number, material: THREE.Material, radius2 = radius, segs = 16) {
    const g = new THREE.CylinderGeometry(radius2, radius, 1, segs, 1, true);
    g.translate(0, 0.5, 0);
    super(g, material);
    const capA = new THREE.Mesh(new THREE.SphereGeometry(radius, segs, 10), material);
    const capB = new THREE.Mesh(new THREE.SphereGeometry(radius2, segs, 10), material);
    capB.position.y = 1;
    this.add(capA, capB);
    this.caps = [capA, capB];
    this.castShadow = true;
    capA.castShadow = capB.castShadow = true;
  }
  set(a: THREE.Vector3, b: THREE.Vector3) {
    const d = b.clone().sub(a);
    const len = Math.max(1e-5, d.length());
    this.position.copy(a);
    this.quaternion.setFromUnitVectors(Limb.up, d.divideScalar(len));
    this.scale.set(1, len, 1);
    for (const c of this.caps) c.scale.set(1, 1 / len, 1);
  }
  setMaterial(m: THREE.Material) {
    this.material = m;
    for (const c of this.caps) c.material = m;
  }
}

/** Sweeps a rounded section along points (for the scroll and bow stick). */
function sweep(points: THREE.Vector3[], frames: { n: THREE.Vector3; b: THREE.Vector3 }[], radius: (t: number) => [number, number], sides = 10) {
  const pos: number[] = [], idx: number[] = [], uv: number[] = [];
  points.forEach((p, i) => {
    const t = i / (points.length - 1);
    const [rn, rb] = radius(t);
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const q = p.clone().addScaledVector(frames[i].n, Math.cos(a) * rn).addScaledVector(frames[i].b, Math.sin(a) * rb);
      pos.push(q.x, q.y, q.z);
      uv.push(t * 6, k / sides);
    }
  });
  for (let i = 0; i < points.length - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const a = i * (sides + 1) + k, b = a + sides + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------- Violin ----------------
function outline(scale = 1): THREE.Vector2[] {
  const half = BODY_HALF;
  const pts = [...half.map(([x, y]) => new THREE.Vector2(x, y)), ...half.slice(1, -1).reverse().map(([x, y]) => new THREE.Vector2(x, -y))];
  const curve = new THREE.SplineCurve([...pts, pts[0]]);
  return curve.getPoints(200).slice(0, -1).map((p) => new THREE.Vector2(BODY_CX + (p.x - BODY_CX) * scale, p.y * scale));
}

/** A carved plate: rings of the outline shrinking to the centre, lifted by the arching. */
function archedPlate(ring: THREE.Vector2[], z0: number, sign: 1 | -1, height: number) {
  const R = 22, N = ring.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let r = 0; r <= R; r++) {
    const k = 1 - r / R;
    for (let i = 0; i < N; i++) {
      const x = BODY_CX + (ring[i].x - BODY_CX) * k, y = ring[i].y * k;
      pos.push(x, y, z0 + sign * archAt(x, y, height));
      uv.push((x - 0.13) / 0.37, (y + 0.11) / 0.22);
    }
  }
  let area = 0;
  for (let i = 0; i < N; i++) { const p = ring[i], q = ring[(i + 1) % N]; area += p.x * q.y - q.x * p.y; }
  const facesUp = (sign > 0) === (area > 0);
  for (let r = 0; r < R; r++) {
    for (let i = 0; i < N; i++) {
      const a = r * N + i, b = r * N + ((i + 1) % N), c = a + N, d = b + N;
      if (facesUp) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Lays a flat shape onto the arched top (each vertex lifted to the surface). */
function onTop(shapeGeo: THREE.BufferGeometry, lift = 0.0004) {
  const p = shapeGeo.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, topZ(p.getX(i), p.getY(i)) + lift);
  shapeGeo.computeVertexNormals();
  return shapeGeo;
}

/** An f-hole: a thin S-shaped stem with round eyes and small notches, in plate coordinates. */
function fHole(side: 1 | -1) {
  const g = new THREE.Group();
  const P = (t: number) => {
    // from the upper eye (towards the neck, nearer the centre) to the lower eye
    const x = 0.303 + 0.058 * t;
    const y = side * (0.029 + 0.016 * t + 0.0045 * Math.sin(Math.PI * 2 * t));
    return new THREE.Vector2(x, y);
  };
  const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
  const S = 40;
  for (let i = 0; i <= S; i++) {
    const t = i / S;
    const p = P(t), q = P(Math.min(1, t + 0.01)), o = P(Math.max(0, t - 0.01));
    const d = q.clone().sub(o).normalize();
    const n = new THREE.Vector2(-d.y, d.x);
    const w = 0.0006 + 0.0011 * Math.sin(Math.PI * t) ** 0.6;
    left.push(p.clone().addScaledVector(n, w));
    right.push(p.clone().addScaledVector(n, -w));
  }
  const stem = new THREE.Shape([...left, ...right.reverse()]);
  g.add(new THREE.Mesh(onTop(new THREE.ShapeGeometry(stem, 2)), MATS.hole));
  for (const [t, r] of [[0, 0.0033], [1, 0.0042]] as const) {
    const c = P(t);
    const eye = new THREE.Shape().absarc(c.x + (t ? 0.0025 : -0.0022), c.y, r, 0, Math.PI * 2, false);
    g.add(new THREE.Mesh(onTop(new THREE.ShapeGeometry(eye, 20)), MATS.hole));
  }
  for (const t of [0.48, 0.52]) {
    const c = P(t);
    const nx = (t < 0.5 ? -1 : 1) * 0.0022;
    const notch = new THREE.Shape([new THREE.Vector2(c.x, c.y), new THREE.Vector2(c.x, c.y + side * nx * 0.4 + nx), new THREE.Vector2(c.x + 0.0006, c.y + nx * 0.3)]);
    g.add(new THREE.Mesh(onTop(new THREE.ShapeGeometry(notch)), MATS.hole));
  }
  return g;
}

// Tailpiece: floats a few millimetres over the top, lower towards the saddle.
const TAIL_TILT = 0.035;
const TAIL_BASE = topZ(0.42, 0) + 0.004 + 0.42 * Math.sin(TAIL_TILT);
const tailTop = (x: number) => TAIL_BASE + 0.0053 - x * Math.sin(TAIL_TILT);

function bridgeShape() {
  const zf = topZ(L, 0.017);
  const top: THREE.Vector2[] = [];
  for (let i = 0; i <= 20; i++) {
    const a = stringAngle(-0.35) + (i / 20) * (stringAngle(3.35) - stringAngle(-0.35));
    const p = stringPoint(a, L);
    top.push(new THREE.Vector2(p.y, p.z - 0.0006));
  }
  const s = new THREE.Shape();
  s.moveTo(-0.0205, zf);
  s.lineTo(-0.0095, zf);
  s.quadraticCurveTo(0, zf + 0.0075, 0.0095, zf);
  s.lineTo(0.0205, zf);
  s.lineTo(0.0195, zf + 0.004);
  s.quadraticCurveTo(0.0148, zf + 0.012, 0.0195, top[top.length - 1].y - 0.004);
  for (let i = top.length - 1; i >= 0; i--) s.lineTo(top[i].x, top[i].y);
  s.quadraticCurveTo(-0.0148, zf + 0.012, -0.0195, zf + 0.004);
  s.closePath();
  // kidneys and heart
  for (const x of [-0.0075, 0.0075]) {
    const h = new THREE.Path();
    h.absellipse(x, zf + 0.0105, 0.0032, 0.0018, 0, Math.PI * 2, false, x < 0 ? -0.5 : 0.5);
    s.holes.push(h);
  }
  const heart = new THREE.Path();
  heart.absarc(0, zf + 0.017, 0.0021, 0, Math.PI * 2, false);
  s.holes.push(heart);
  return s;
}

export function buildViolin() {
  const g = new THREE.Group();
  g.name = 'violin';
  const add = <T extends THREE.Object3D>(o: T, shadow = true) => { o.traverse((m) => { if ((m as THREE.Mesh).isMesh) m.castShadow = shadow; }); g.add(o); return o; };

  // ---- Body: carved top and back, ribs, edge, purfling ----
  const rib = outline(1);
  const plate = outline(1.012);
  const RIB_LOW = TOP_EDGE - 0.031;
  const ribsGeo = new THREE.ExtrudeGeometry(new THREE.Shape(rib), { depth: 0.031 - 0.004, bevelEnabled: false, curveSegments: 1 });
  const ribs = new THREE.Mesh(ribsGeo, MATS.mapleRibs);
  ribs.position.z = RIB_LOW + 0.002;
  add(ribs);
  for (const z of [TOP_EDGE - 0.0045, RIB_LOW + 0.0004]) {
    const edge = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(plate), { depth: 0.0035, bevelEnabled: false }), MATS.edge);
    edge.position.z = z;
    add(edge);
  }
  add(new THREE.Mesh(archedPlate(plate, TOP_EDGE + 0.0002, 1, 0.0115), MATS.top));
  add(new THREE.Mesh(archedPlate(plate, RIB_LOW - 0.0005, -1, 0.009), MATS.maple));
  // Purfling: a thin dark line just inside the edge.
  const inset = rib.map((p, i) => {
    const a = rib[(i + rib.length - 1) % rib.length], b = rib[(i + 1) % rib.length];
    const d = b.clone().sub(a).normalize();
    return p.clone().add(new THREE.Vector2(d.y, -d.x).multiplyScalar(-0.0035));
  });
  const purf = new THREE.CatmullRomCurve3(inset.map((p) => V3(p.x, p.y, topZ(p.x, p.y) + 0.0002)), true);
  add(new THREE.Mesh(new THREE.TubeGeometry(purf, 300, 0.0006, 4, true), MATS.purfling), false);
  add(fHole(1), false);
  add(fHole(-1), false);

  // ---- Neck, heel, fingerboard, nut ----
  const neckGeo = new THREE.CylinderGeometry(0.0128, 0.0106, 0.14, 24, 1, false, Math.PI / 2, Math.PI);
  neckGeo.scale(1, 1, 1.45);
  const neck = new THREE.Mesh(neckGeo, MATS.maple);
  neck.rotation.z = -Math.PI / 2;
  neck.position.set(0.068, 0, -0.0068);
  add(neck);
  const heel = new THREE.Mesh(new THREE.SphereGeometry(0.018, 20, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), MATS.maple);
  heel.scale.set(0.8, 0.75, 1.2);
  heel.position.set(0.138, 0, TOP_EDGE + 0.004);
  add(heel);
  const fb = new THREE.Shape();
  fb.moveTo(-0.002, -0.0122); fb.lineTo(FINGERBOARD_END, -0.0215);
  fb.quadraticCurveTo(FINGERBOARD_END + 0.003, 0, FINGERBOARD_END, 0.0215);
  fb.lineTo(-0.002, 0.0122); fb.closePath();
  const fbGeo = new THREE.ExtrudeGeometry(fb, { depth: 0.0055, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 3, curveSegments: 8 });
  const fbMesh = new THREE.Mesh(fbGeo, MATS.ebony);
  fbMesh.position.z = -0.0058;
  fbMesh.rotation.y = -Math.atan2(0.0044, FINGERBOARD_END);
  add(fbMesh);
  const nut = new THREE.Mesh(new RoundedBoxGeometry(0.0045, 0.0262, 0.0062, 2, 0.001), MATS.ebony);
  nut.position.set(-0.0024, 0, -0.0013);
  add(nut);

  // ---- Pegbox, pegs, scroll (tilted back from the nut) ----
  const head = new THREE.Group();
  head.rotation.y = -0.2;
  g.add(head);
  for (const y of [-0.0099, 0.0099]) {
    const cheek = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.0042, 0.026, 2, 0.0015), MATS.maple);
    cheek.position.set(-0.044, y, -0.0115);
    head.add(cheek);
  }
  const floor = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.024, 0.004, 2, 0.0015), MATS.maple);
  floor.position.set(-0.044, 0, -0.0245);
  head.add(floor);
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.0157, 0.02), MATS.inside);
  inner.position.set(-0.044, 0, -0.013);
  head.add(inner);
  // Scroll: a volute swept along a tightening spiral.
  const C = V3(-0.1, 0, -0.008);
  const pts: THREE.Vector3[] = [], frames: { n: THREE.Vector3; b: THREE.Vector3 }[] = [];
  const turns = 2.25 * Math.PI;
  for (let i = 0; i <= 90; i++) {
    const a = (i / 90) * turns;
    const r = 0.0185 * Math.exp(-0.17 * a);
    const ang = -0.35 + a;
    pts.push(V3(C.x + r * Math.cos(ang), 0, C.z + r * Math.sin(ang)));
    frames.push({ n: V3(Math.cos(ang), 0, Math.sin(ang)), b: V3(0, 1, 0) });
  }
  head.add(new THREE.Mesh(sweep(pts, frames, (t) => [0.0042 * (1 - 0.5 * t), 0.0155 * (1 - 0.45 * t)], 14), MATS.maple));
  for (const y of [-1, 1]) {
    const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0046, 0.005, 16), MATS.maple);
    boss.position.set(C.x - 0.0008, y * 0.0065, C.z + 0.0012);
    head.add(boss);
  }
  const pegX = [-0.072, -0.057, -0.042, -0.027];
  pegX.forEach((x, i) => {
    const side = i % 2 ? 1 : -1;
    const z = -0.012;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0026, 0.0038, 0.044, 12), MATS.ebony);
    shaft.position.set(x, side * 0.008, z);
    head.add(shaft);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.0046, 0.0013, 8, 16), MATS.ebony);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(x, side * 0.0245, z);
    head.add(collar);
    const thumb = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), MATS.ebony);
    thumb.scale.set(0.003, 0.0068, 0.0102);
    thumb.position.set(x, side * 0.0325, z);
    head.add(thumb);
    const pip = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 10, 8), MATS.bone);
    pip.position.set(x, side * 0.0395, z);
    head.add(pip);
  });

  // ---- Bridge, tailpiece, fine tuner, chin rest, saddle, end button ----
  const bridgeGeo = new THREE.ExtrudeGeometry(bridgeShape(), { depth: 0.0036, bevelEnabled: true, bevelThickness: 0.0004, bevelSize: 0.0003, bevelSegments: 1, curveSegments: 10 });
  bridgeGeo.applyMatrix4(new THREE.Matrix4().makeBasis(V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0)));
  const bridge = new THREE.Mesh(bridgeGeo, MATS.bridge);
  bridge.position.x = L - 0.0018;
  add(bridge);
  const tp = new THREE.Shape();
  tp.moveTo(0.37, -0.019);
  tp.quadraticCurveTo(0.366, 0, 0.37, 0.019);
  tp.quadraticCurveTo(0.43, 0.017, 0.478, 0.0095);
  tp.quadraticCurveTo(0.484, 0, 0.478, -0.0095);
  tp.quadraticCurveTo(0.43, -0.017, 0.37, -0.019);
  const tailGeo = new THREE.ExtrudeGeometry(tp, { depth: 0.0035, bevelEnabled: true, bevelThickness: 0.0018, bevelSize: 0.0016, bevelSegments: 3, curveSegments: 16 });
  const tail = new THREE.Mesh(tailGeo, MATS.ebony);
  tail.position.z = TAIL_BASE;
  tail.rotation.y = TAIL_TILT;
  add(tail);
  const tuner = new THREE.Group();
  const tb = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.006, 0.006, 2, 0.0015), MATS.silver);
  const ts = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.009, 10), MATS.silver);
  ts.rotation.x = Math.PI / 2; ts.position.set(0.005, 0, 0.006);
  const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.0018, 14), MATS.silver);
  tk.rotation.x = Math.PI / 2; tk.position.set(0.005, 0, 0.0105);
  tuner.add(tb, ts, tk);
  tuner.position.set(0.379, (3 - 1.5) * 0.0066, tailTop(0.379) + 0.003);
  add(tuner);
  // Chin rest: a dished ebony cup over the left of the tailpiece.
  const chin = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 16), MATS.ebony);
  cup.scale.set(0.034, 0.042, 0.0065);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.16, 10, 36), MATS.ebony);
  rim.scale.set(0.031, 0.038, 0.03);
  rim.position.z = 0.004;
  chin.add(cup, rim);
  chin.position.set(CHINREST_TOP.x, CHINREST_TOP.y, CHINREST_TOP.z - 0.006);
  chin.rotation.z = 0.25;
  add(chin);
  const clamp = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.03, 10), MATS.silver);
  clamp.rotation.x = Math.PI / 2;
  clamp.position.set(0.488, -0.012, TOP_EDGE - 0.016);
  add(clamp);
  const saddle = new THREE.Mesh(new RoundedBoxGeometry(0.004, 0.022, 0.005, 2, 0.001), MATS.ebony);
  saddle.position.set(0.491, 0, TOP_EDGE + 0.001);
  add(saddle);
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 14, 10), MATS.ebony);
  button.position.set(0.497, 0, TOP_EDGE - 0.017);
  add(button);
  // Shoulder rest under the back.
  const restCurve = new THREE.QuadraticBezierCurve3(V3(0.44, -0.085, RIB_LOW - 0.03), V3(0.425, 0, RIB_LOW - 0.006), V3(0.4, 0.09, RIB_LOW - 0.028));
  add(new THREE.Mesh(new THREE.TubeGeometry(restCurve, 30, 0.0075, 10, false), MATS.rest));
  const pad = new THREE.Mesh(new THREE.TubeGeometry(restCurve, 30, 0.0105, 10, false), MATS.restPad);
  pad.scale.set(1, 1, 1);
  pad.position.z = -0.004;
  add(pad);

  // ---- Strings: tuning peg -> nut -> bridge -> tailpiece, each its own colour ----
  const strings: Limb[] = [];
  for (let s = 0; s < 4; s++) {
    const a = stringAngle(s);
    const p0 = stringPoint(a, -0.003), p1 = stringPoint(a, L);
    const p2 = V3(0.373, (s - 1.5) * 0.0066, tailTop(0.373) + 0.0004);
    const r = [0.00043, 0.00037, 0.00031, 0.00022][s];
    const peg = V3(pegX[[1, 2, 0, 3][s]], 0, -0.004).applyEuler(head.rotation);
    const m = MATS.strings[s];
    const seg0 = new Limb(r, m, r, 8); seg0.set(peg, p0);
    const seg1 = new Limb(r, m, r, 8); seg1.set(p0, p1);
    const seg2 = new Limb(r, m, r, 8); seg2.set(p1, p2);
    for (const sg of [seg0, seg1, seg2]) { sg.castShadow = false; g.add(sg); }
    const silk = new Limb(r * 1.6, MATS.silk[s], r * 1.6, 8);
    silk.set(p2.clone().lerp(p1, 0.12), p2);
    g.add(silk);
    strings.push(seg1);
  }
  return { group: g, strings };
}

// ---------------- Bow ----------------
export function buildBow() {
  const g = new THREE.Group();
  g.name = 'bow';
  const add = (m: THREE.Mesh) => { m.castShadow = true; g.add(m); return m; };
  // Hair: a flat ribbon from the frog to the head.
  const hair = new THREE.Mesh(new THREE.BoxGeometry(HAIR_LENGTH, 0.0009, 0.0095), MATS.hair);
  hair.position.set(HAIR_LENGTH / 2, 0.00045, 0);
  add(hair);
  // Stick: tapering, slightly cambered towards the hair, octagonal near the frog.
  const camber = (x: number) => STICK_OFFSET - 0.0032 * Math.sin(Math.PI * Math.min(1, Math.max(0, (x + 0.07) / (HAIR_LENGTH + 0.08))));
  const pts: THREE.Vector3[] = [], frames: { n: THREE.Vector3; b: THREE.Vector3 }[] = [];
  for (let i = 0; i <= 80; i++) {
    const x = -0.078 + (i / 80) * (HAIR_LENGTH + 0.082);
    pts.push(V3(x, camber(x), 0));
    frames.push({ n: V3(0, 1, 0), b: V3(0, 0, 1) });
  }
  add(new THREE.Mesh(sweep(pts, frames, (t) => { const r = 0.0043 - 0.0016 * t; return [r, r]; }, 8), MATS.stick));
  // Head (tip): a hatchet head with a bone face plate.
  const hs = new THREE.Shape();
  hs.moveTo(-0.012, STICK_OFFSET + 0.002);
  hs.quadraticCurveTo(0.003, STICK_OFFSET + 0.012, 0.0085, STICK_OFFSET + 0.008);
  hs.lineTo(0.004, -0.0004); hs.lineTo(-0.006, -0.0004); hs.lineTo(-0.012, STICK_OFFSET - 0.003); hs.closePath();
  const headGeo = new THREE.ExtrudeGeometry(hs, { depth: 0.0068, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0006, bevelSegments: 2 });
  headGeo.translate(HAIR_LENGTH, 0, -0.0034);
  add(new THREE.Mesh(headGeo, MATS.stick));
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.0012, STICK_OFFSET + 0.006, 0.0076), MATS.bone);
  plate.position.set(HAIR_LENGTH + 0.0083, (STICK_OFFSET + 0.006) / 2, 0);
  plate.rotation.z = -0.35;
  add(plate);
  // Frog: ebony with a pearl eye, silver ferrule and back plate.
  const fs = new THREE.Shape();
  fs.moveTo(-0.046, STICK_OFFSET - 0.002);
  fs.lineTo(0.0, STICK_OFFSET - 0.002);
  fs.lineTo(0.0, -0.0004);
  fs.quadraticCurveTo(-0.012, -0.0042, -0.03, -0.0034);
  fs.quadraticCurveTo(-0.044, -0.0022, -0.046, STICK_OFFSET - 0.002);
  const frogGeo = new THREE.ExtrudeGeometry(fs, { depth: 0.0098, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 2 });
  frogGeo.translate(0, 0, -0.0049);
  add(new THREE.Mesh(frogGeo, MATS.ebony));
  for (const z of [-0.0058, 0.0058]) {
    const eye = new THREE.Mesh(new THREE.CircleGeometry(0.0024, 18), MATS.pearl);
    eye.position.set(-0.024, 0.0035, z);
    if (z < 0) eye.rotation.y = Math.PI;
    g.add(eye);
  }
  const ferrule = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.0045, 0.0112), MATS.silver);
  ferrule.position.set(-0.0005, 0.0015, 0);
  add(ferrule);
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.0008, 0.0104), MATS.pearl);
  slide.position.set(-0.016, -0.0032, 0);
  g.add(slide);
  // Winding and thumb leather in front of the frog; screw button behind it.
  const wind = new THREE.Mesh(new THREE.CylinderGeometry(0.0046, 0.0046, 0.045, 12), MATS.silver);
  wind.rotation.z = Math.PI / 2;
  wind.position.set(0.026, camber(0.026), 0);
  add(wind);
  const leather = new THREE.Mesh(new THREE.CylinderGeometry(0.0052, 0.0052, 0.016, 12), MATS.leather);
  leather.rotation.z = Math.PI / 2;
  leather.position.set(0.006, camber(0.006), 0);
  add(leather);
  const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.0043, 0.0043, 0.018, 8), MATS.ebony);
  btn.rotation.z = Math.PI / 2;
  btn.position.set(-0.088, camber(-0.088), 0);
  add(btn);
  for (const x of [-0.0975, -0.079]) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.0022, 10), MATS.silver);
    ring.rotation.z = Math.PI / 2;
    ring.position.set(x, camber(x), 0);
    g.add(ring);
  }
  // Moving marker: where the hair touches the string.
  const marker = new THREE.Mesh(new THREE.TorusGeometry(0.0066, 0.0015, 8, 24), MATS.contact);
  marker.rotation.y = Math.PI / 2;
  g.add(marker);
  return { group: g, marker };
}

// ---------------- Player ----------------
interface HandParts { palm: PalmMesh; fingers: Limb[][]; knuckles: THREE.Mesh[]; nails: THREE.Mesh[]; rings: THREE.Mesh[]; thumb: Limb[]; thumbMeta: Limb; thumbNail: THREE.Mesh; wrist: Limb }

/** The palm, lofted each frame from an oval at the wrist to the actual row of knuckles.
 *  Adult proportions: about 8 cm across the knuckles, 5.5 cm across the wrist, 10 cm long;
 *  the back of the hand nearly flat, the palm side fuller, most of all at the ball of the
 *  thumb (thenar) on the index side, a little at the heel of the hand on the other side. */
class PalmMesh extends THREE.Mesh {
  private static RINGS = 7;
  private static SIDES = 28;
  private mirrored: boolean | null = null;
  constructor(material: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((PalmMesh.RINGS * PalmMesh.SIDES + 1) * 3), 3));
    super(g, material);
    this.castShadow = true;
    this.frustumCulled = false;
  }
  /** Triangles facing outwards; a right hand is the mirror image of a left one. */
  private buildIndex(mirrored: boolean) {
    const R = PalmMesh.RINGS, N = PalmMesh.SIDES;
    const idx: number[] = [];
    const tri = (a: number, b: number, c: number) => (mirrored ? idx.push(a, c, b) : idx.push(a, b, c));
    for (let r = 0; r < R - 1; r++) {
      for (let i = 0; i < N; i++) {
        const a = r * N + i, b = r * N + ((i + 1) % N), c = a + N, d = b + N;
        tri(a, b, c); tri(b, d, c);
      }
    }
    for (let i = 0; i < N; i++) tri((R - 1) * N + i, (R - 1) * N + ((i + 1) % N), R * N);
    this.geometry.setIndex(idx);
    this.mirrored = mirrored;
  }
  /** Knuckles index to little finger; `dorsal` points roughly to the back of the hand. */
  update(wrist: THREE.Vector3, knuckles: THREE.Vector3[], dorsal: THREE.Vector3) {
    const R = PalmMesh.RINGS, N = PalmMesh.SIDES;
    const kMid = knuckles[1].clone().lerp(knuckles[2], 0.5);
    const fwd = kMid.clone().sub(wrist).normalize();
    const across = knuckles[3].clone().sub(knuckles[0]);
    let normal = V3().crossVectors(fwd, across).normalize();
    if (normal.dot(dorsal) < 0) normal.negate();
    const side = V3().crossVectors(normal, fwd).normalize();
    if (side.dot(across) < 0) side.negate();
    const mirrored = V3().crossVectors(side, normal).dot(fwd) < 0;
    if (mirrored !== this.mirrored) this.buildIndex(mirrored);
    // Points along the knuckle row for s in [-1 (index side), 1 (little-finger side)].
    const row = (s: number) => {
      const u = ((s + 1) / 2) * 3;
      const i = Math.min(2, Math.floor(u));
      const p = knuckles[i].clone().lerp(knuckles[i + 1], u - i);
      return p.addScaledVector(side, s * 0.011).addScaledVector(normal, -0.003);
    };
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const P = 2.25; // superellipse: a softly rounded section
    for (let r = 0; r < R; r++) {
      const t = r / (R - 1);
      const halfW = 0.025; // at the wrist; the knuckle row sets the far end
      const halfT = 0.0165 + (0.0115 - 0.0165) * t;
      for (let i = 0; i < N; i++) {
        const th = (i / N) * Math.PI * 2;
        const c = Math.cos(th), sn = Math.sin(th);
        const s = Math.sign(c) * Math.pow(Math.abs(c), 2 / P);
        const d = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / P);
        const w = smoothstep(t);
        const base = wrist.clone().addScaledVector(side, s * halfW).lerp(row(s), w);
        let thick = halfT * d;
        if (d < 0) {
          // Palm side: the ball of the thumb (index side, nearer the wrist) and the heel.
          const thenar = 0.0085 * Math.sin(Math.PI * Math.min(1, t * 1.25)) * Math.max(0, -s * 0.9 + 0.35);
          const heel = 0.004 * Math.sin(Math.PI * t) * Math.max(0, s);
          thick -= (thenar + heel) * -d;
        } else {
          thick *= 0.8; // the back of the hand is flatter
        }
        const q = base.addScaledVector(normal, thick);
        pos.setXYZ(r * N + i, q.x, q.y, q.z);
      }
    }
    const capC = row(0).addScaledVector(normal, 0.001);
    pos.setXYZ(R * N, capC.x, capC.y, capC.z);
    pos.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }
}
const smoothstep = (x: number) => x * x * (3 - 2 * x);

const FINGER_R = [0.0079, 0.0077, 0.0073, 0.0064];

function makeHand(parent: THREE.Object3D): HandParts {
  const palm = new PalmMesh(MATS.skin);
  parent.add(palm);
  const fingers = FINGER_R.map((r) => [0, 1, 2].map((i) => {
    const l = new Limb(r * (1 - 0.1 * i), MATS.skin, r * (0.9 - 0.1 * i), 16);
    parent.add(l);
    return l;
  }));
  const knuckles = FINGER_R.map((r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r * 1.15, 16, 12), MATS.skin); parent.add(m); return m; });
  const nails = FINGER_R.map((r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), MATS.nail); m.scale.set(r * 0.6, 0.0011, r * 0.78); parent.add(m); return m; });
  const rings = FINGER_R.map((_, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(0.0071, 0.0016, 8, 20), MATS.fingerRing[i + 1]); parent.add(m); return m; });
  const thumb = [new Limb(0.0102, MATS.skin, 0.0092, 14), new Limb(0.0092, MATS.skin, 0.0082, 14)];
  thumb.forEach((t) => parent.add(t));
  // The ball of the thumb around its metacarpal, from inside the palm to the base joint.
  const thumbMeta = new Limb(0.0158, MATS.skin, 0.0108, 16);
  parent.add(thumbMeta);
  const thumbNail = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), MATS.nail);
  thumbNail.scale.set(0.0055, 0.0017, 0.0068);
  parent.add(thumbNail);
  // Wrist: an adult wrist is about 5.5 by 3.5 cm; drawn as a slim round joint inside the palm.
  const wrist = new Limb(0.0155, MATS.skin, 0.0165, 18);
  parent.add(wrist);
  return { palm, fingers, knuckles, nails, rings, thumb, thumbMeta, thumbNail, wrist };
}

/** Puts a nail on the back of a fingertip. */
function placeNail(nail: THREE.Mesh, tip: THREE.Vector3, prev: THREE.Vector3, dorsal: THREE.Vector3, r: number) {
  const dir = tip.clone().sub(prev).normalize();
  const up = dorsal.clone().sub(dir.clone().multiplyScalar(dorsal.dot(dir))).normalize();
  nail.position.copy(tip).addScaledVector(dir, -0.004).addScaledVector(up, r * 0.93);
  const side = V3().crossVectors(up, dir).normalize();
  nail.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, dir));
}

/** A trunk section: height, half width, depth to the front, depth to the back, squareness. */
type Section = [number, number, number, number, number];
function sectionAt(secs: Section[], y: number): Section {
  if (y <= secs[0][0]) return secs[0];
  for (let i = 1; i < secs.length; i++) {
    if (y <= secs[i][0]) {
      const a = secs[i - 1], b = secs[i], f = (y - a[0]) / (b[0] - a[0]);
      return a.map((v, k) => v + (b[k] - v) * f) as Section;
    }
  }
  return secs[secs.length - 1];
}
/** A body part lofted through horizontal superellipse sections (+Z is the front), smoothed
 *  between them, closed at both ends unless `caps` is false. */
function loftGeometry(secs: Section[], sides: number, caps = true): THREE.BufferGeometry {
  const rings = (secs.length - 1) * 4 + 1;
  const y0 = secs[0][0], y1 = secs[secs.length - 1][0];
  const pos: number[] = [];
  const idx: number[] = [];
  const ys: number[] = [];
  for (let r = 0; r < rings; r++) ys.push(y0 + ((y1 - y0) * r) / (rings - 1));
  // Smooth the widths with a Catmull-Rom spline through the sections.
  const curve = (k: number) => new THREE.SplineCurve(secs.map((sct) => new THREE.Vector2(sct[0], sct[k])));
  const curves = [1, 2, 3, 4].map(curve);
  const valueAt = (k: number, y: number) => {
    // find the curve parameter whose x is y (monotone in x)
    const c = curves[k - 1];
    let lo = 0, hi = 1;
    for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (c.getPoint(m).x < y) lo = m; else hi = m; }
    return c.getPoint((lo + hi) / 2).y;
  };
  for (const y of ys) {
    const w = valueAt(1, y), f = valueAt(2, y), b = valueAt(3, y), q = valueAt(4, y);
    for (let i = 0; i < sides; i++) {
      const th = (i / sides) * Math.PI * 2;
      const c = Math.cos(th), sn = Math.sin(th);
      const x = w * Math.sign(c) * Math.pow(Math.abs(c), 2 / q);
      const z = (sn >= 0 ? f : b) * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / q);
      pos.push(x, y, z);
    }
  }
  for (let r = 0; r < rings - 1; r++) {
    for (let i = 0; i < sides; i++) {
      const a = r * sides + i, bb = r * sides + ((i + 1) % sides), c = a + sides, d = bb + sides;
      idx.push(a, c, bb, bb, c, d);
    }
  }
  if (caps) {
    const bottom = pos.length / 3; pos.push(0, ys[0], 0);
    const top = pos.length / 3; pos.push(0, ys[rings - 1], 0);
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      idx.push(bottom, i, n);
      idx.push(top, (rings - 1) * sides + n, (rings - 1) * sides + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** A round tube along a curve with a radius that changes along it, closed at the far end. */
function sweepGeometry(path: THREE.Curve<THREE.Vector3>, radius: (t: number) => number, segs: number, sides: number) {
  const frames = path.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs, p = path.getPointAt(t), r = radius(t);
    const n = frames.normals[s], bn = frames.binormals[s];
    for (let i = 0; i < sides; i++) {
      const th = (i / sides) * Math.PI * 2;
      pos.push(p.x + r * (Math.cos(th) * n.x + Math.sin(th) * bn.x), p.y + r * (Math.cos(th) * n.y + Math.sin(th) * bn.y), p.z + r * (Math.cos(th) * n.z + Math.sin(th) * bn.z));
    }
  }
  for (let s = 0; s < segs; s++) {
    for (let i = 0; i < sides; i++) {
      const a = s * sides + i, b = s * sides + ((i + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, b, c, b, d, c);
    }
  }
  const end = pos.length / 3, pe = path.getPointAt(1);
  pos.push(pe.x, pe.y, pe.z);
  for (let i = 0; i < sides; i++) idx.push(end, segs * sides + ((i + 1) % sides), segs * sides + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A man's lace-up shoe, about 28 cm long: rounded heel, high instep, a toe that narrows
 *  and drops, a thin sole. Lofted from heel to toe; the origin is under the heel. */
const SHOE = (() => {
  // [along the foot, half width, depth to the sole, height above the sole, squareness]
  const g = loftGeometry([
    [0, 0.022, 0.012, 0.03, 2.2], [0.02, 0.036, 0.012, 0.062, 2.6], [0.07, 0.039, 0.012, 0.078, 2.8],
    [0.13, 0.043, 0.012, 0.068, 2.8], [0.19, 0.047, 0.012, 0.048, 2.8], [0.24, 0.042, 0.012, 0.034, 2.6],
    [0.27, 0.028, 0.012, 0.024, 2.4], [0.285, 0.01, 0.01, 0.015, 2.2],
  ], 32);
  g.rotateX(Math.PI / 2); // length along +Z; the 'front' depth becomes the sole, below
  g.translate(0, 0.012, 0);
  return g;
})();

export function buildPlayer() {
  const g = new THREE.Group();
  g.name = 'player';
  const add = <T extends THREE.Object3D>(m: T) => { m.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; }); g.add(m); return m; };

  // Legs: trouser legs that hang from the hip and taper to the hem, over a slight knee
  // bend. A player's stance: feet about shoulder width apart, the left foot a little
  // forward, toes turned slightly out, knees soft rather than locked.
  for (const x of [-0.092, 0.092]) {
    const fwd = x > 0 ? 0.07 : 0;
    const hip = V3(x, 0.9, -0.005), knee = V3(x * 1.1, 0.49, 0.022 + fwd * 0.5), ankle = V3(x * 1.2, 0.07, fwd);
    const path = new THREE.CatmullRomCurve3([hip, hip.clone().lerp(knee, 0.5).add(V3(0, 0, 0.012)), knee, knee.clone().lerp(ankle, 0.5).add(V3(0, 0, -0.006)), ankle]);
    const leg = new THREE.Mesh(sweepGeometry(path, (t) => {
      // thigh, knee, a fuller calf, and the hem falling over the shoe
      const r = [[0, 0.092], [0.18, 0.085], [0.5, 0.068], [0.62, 0.066], [0.8, 0.063], [1, 0.06]];
      for (let i = 1; i < r.length; i++) if (t <= r[i][0]) return r[i - 1][1] + (r[i][1] - r[i - 1][1]) * (t - r[i - 1][0]) / (r[i][0] - r[i - 1][0]);
      return 0.06;
    }, 40, 24), MATS.trousers);
    add(leg);
    const shoe = new THREE.Mesh(SHOE, MATS.shoes);
    shoe.position.set(x * 1.22, 0, fwd - 0.07);
    shoe.rotation.y = x > 0 ? 0.2 : -0.16;
    add(shoe);
  }
  // Trunk: one lofted surface. Sections (height, half width, depth to the front, depth to
  // the back, squareness) from the seat up through the waist, the chest and the armpits to
  // sloping shoulders and the base of the neck. Adult proportions: about 37 cm across the
  // chest, 30 cm at the waist, 34 cm across the hips; the chest deeper in front, the seat
  // fuller behind.
  const TROUSERS: Section[] = [
    [0.8, 0.05, 0.04, 0.05, 2.2], [0.845, 0.15, 0.08, 0.1, 2.5], [0.9, 0.171, 0.09, 0.108, 2.6],
    [0.95, 0.165, 0.09, 0.098, 2.6], [1.0, 0.152, 0.088, 0.091, 2.5], [1.02, 0.15, 0.088, 0.09, 2.5],
  ];
  const SHIRT: Section[] = [
    [0.995, 0.146, 0.083, 0.086, 2.5], [1.05, 0.148, 0.09, 0.088, 2.5], [1.12, 0.153, 0.098, 0.09, 2.6],
    [1.2, 0.162, 0.106, 0.094, 2.8], [1.27, 0.173, 0.11, 0.098, 3], [1.33, 0.181, 0.106, 0.1, 3.1],
    [1.365, 0.184, 0.095, 0.097, 3], [1.392, 0.172, 0.083, 0.087, 2.8], [1.418, 0.13, 0.068, 0.074, 2.5],
    [1.445, 0.072, 0.054, 0.058, 2.2],
  ];
  add(new THREE.Mesh(loftGeometry(TROUSERS, 48), MATS.trousers));
  add(new THREE.Mesh(loftGeometry(SHIRT, 48), MATS.shirt));
  const belt = new THREE.Mesh(loftGeometry([[0.982, 0.1535, 0.0895, 0.0925, 2.5], [1.012, 0.1525, 0.0895, 0.0915, 2.5]].map(
    ([y, w, f, b, q]) => [y, w + 0.004, f + 0.004, b + 0.004, q] as Section), 48, false), MATS.shoes);
  add(belt);
  const frontAt = (y: number) => sectionAt(SHIRT, y)[2];
  // Shirt front: a placket following the chest, with buttons.
  const placketPts: THREE.Vector3[] = [];
  for (let y = 1.02; y <= 1.4; y += 0.02) placketPts.push(V3(0, y, frontAt(y) + 0.0012));
  const placket = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(placketPts), 24, 0.009, 4, false), MATS.shirtDark);
  add(placket);
  for (let i = 0; i < 5; i++) {
    const y = 1.06 + i * 0.075;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 10), MATS.collar);
    b.rotation.x = Math.PI / 2;
    b.position.set(0, y, frontAt(y) + 0.0105);
    g.add(b);
  }
  for (const s of [RIG.leftShoulder, RIG.rightShoulder]) {
    // Deltoid: rounds the top of the arm over the joint, in line with the shoulder.
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.048, 24, 16), MATS.shirt);
    sh.scale.set(0.96, 0.92, 1.06);
    sh.position.copy(s).add(V3(-Math.sign(s.x) * 0.002, 0.002, 0));
    add(sh);
  }

  // Neck and head (placed so the jaw rests on the chin rest).
  // Neck: about 11 cm across; it leans with the head towards the chin rest.
  const neck = new Limb(0.058, MATS.skin, 0.05, 24);
  const headPos = RIG.head;
  const neckBase = V3(0.008, 1.425, -0.004);
  const neckTop = headPos.clone().add(V3(-0.008, -0.07, -0.022).applyQuaternion(RIG.headQuat));
  neck.set(neckBase, neckTop);
  add(neck);
  // A standing shirt collar round the base of the neck.
  const collar = new Limb(0.066, MATS.shirt, 0.062, 28);
  collar.set(neckBase, neckBase.clone().lerp(neckTop, 0.36));
  collar.caps[1].visible = false;
  add(collar);
  const head = new THREE.Group();
  head.position.copy(headPos);
  head.quaternion.copy(RIG.headQuat);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.093, 40, 30), MATS.skin);
  skull.scale.set(0.9, 1.06, 1.02);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.062, 32, 20), MATS.skin);
  jaw.scale.set(0.86, 0.86, 0.98);
  jaw.position.set(0, -0.043, 0.02);
  const chinM = new THREE.Mesh(new THREE.SphereGeometry(0.021, 18, 12), MATS.skin);
  chinM.scale.set(1.15, 0.9, 1);
  chinM.position.set(0, -0.088, 0.05);

  head.add(skull, jaw, chinM);
  // hair: cap, back volume and a side-swept fringe
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.0975, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.52), MATS.hairMat);
  cap.scale.set(0.95, 1.06, 1.05); cap.position.set(0, 0.01, -0.012); cap.rotation.x = -0.32;
  const back = new THREE.Mesh(new THREE.SphereGeometry(0.09, 28, 18), MATS.hairMat);
  back.scale.set(0.96, 0.95, 0.8); back.position.set(0, 0.0, -0.035);
  const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 24, 14), MATS.hairMat);
  fringe.scale.set(1.35, 0.36, 0.5); fringe.position.set(0.015, 0.068, 0.052); fringe.rotation.set(0.35, 0, -0.22);
  head.add(cap, back, fringe);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.0125, 0.034, 14), MATS.skinShade);
  nose.rotation.x = 1.35; nose.position.set(0, -0.008, 0.096);
  // Closed lips: a fuller lower lip under a thinner upper one.
  const upperLip = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 10), MATS.lips);
  upperLip.scale.set(0.0155, 0.0036, 0.006); upperLip.position.set(0, -0.0425, 0.0885);
  const lowerLip = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 10), MATS.lips);
  lowerLip.scale.set(0.0135, 0.0045, 0.0062); lowerLip.position.set(0, -0.0505, 0.086);
  head.add(nose, upperLip, lowerLip);
  for (const x of [-0.031, 0.031]) {
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.0102, 16, 12), MATS.eyeWhite);
    white.scale.set(1.15, 0.62, 0.5); white.position.set(x, 0.013, 0.081);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0049, 12, 10), MATS.iris);
    iris.position.set(x + 0.0015, 0.0105, 0.0855);
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0112, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), MATS.skinShade);
    lid.scale.set(1.15, 0.62, 0.55); lid.position.set(x, 0.0135, 0.0805); lid.rotation.x = 0.5;
    // Brow: a thin arch following the forehead.
    const brow = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0022, 6, 16, Math.PI * 0.6), MATS.hairMat);
    brow.position.set(x, 0.021, 0.084); brow.rotation.set(-0.2, 0, Math.PI * 0.2 + (x > 0 ? -0.08 : 0.08));
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), MATS.skinShade);
    ear.scale.set(0.35, 1, 0.65); ear.position.set(x * 2.88, -0.004, -0.004);
    head.add(white, iris, lid, brow, ear);
  }
  add(head);

  // Arms: sleeves to the wrist with a white cuff; hands posed per frame.
  const lUpper = new Limb(0.047, MATS.shirt, 0.038, 20), lFore = new Limb(0.038, MATS.shirt, 0.029, 20);
  const rUpper = new Limb(0.047, MATS.shirt, 0.038, 20), rFore = new Limb(0.038, MATS.shirt, 0.029, 20);
  const lCuff = new Limb(0.0312, MATS.collar, 0.0298, 20), rCuff = new Limb(0.0312, MATS.collar, 0.0298, 20);
  for (const c of [lCuff, rCuff]) for (const cap of c.caps) cap.visible = false;
  [lUpper, lFore, rUpper, rFore, lCuff, rCuff].forEach((m) => g.add(m));
  const left = makeHand(g);

  const dorsalLeft = LEFT_POLE.clone().applyQuaternion(RIG.violinRot);
  // The thumbnail faces away from the neck, towards the scroll and the G side.
  const thumbBack = V3(-0.5, -1, 0).normalize().applyQuaternion(RIG.violinRot);
  return {
    group: g,
    head,
    /** Hidden with the head in close-ups where it would block the camera. */
    neck,
    poseArms(l: ArmPose, r: ArmPose, rightWrist: THREE.Vector3) {
      lUpper.set(l.shoulder, l.elbow);
      const lw = l.elbow.clone().lerp(l.wrist, 0.9);
      lFore.set(l.elbow, lw);
      lCuff.set(l.elbow.clone().lerp(l.wrist, 0.86), l.elbow.clone().lerp(l.wrist, 0.95));
      rUpper.set(r.shoulder, r.elbow);
      const rw = r.elbow.clone().lerp(rightWrist, 0.9);
      rFore.set(r.elbow, rw);
      rCuff.set(r.elbow.clone().lerp(rightWrist, 0.86), r.elbow.clone().lerp(rightWrist, 0.95));
    },
    poseLeftHand(h: HandPose, pressedColour: boolean[]) {
      left.wrist.set(h.wrist.clone().lerp(h.palm, -0.35), h.wrist.clone().lerp(h.palm, 0.25));
      left.palm.update(h.wrist, h.knuckles, dorsalLeft);
      h.fingers.forEach((ch, i) => {
        left.knuckles[i].position.copy(h.knuckles[i]);
        left.fingers[i][0].set(h.knuckles[i], ch[1]);
        left.fingers[i][1].set(ch[1], ch[2]);
        left.fingers[i][2].set(ch[2], ch[3]);
        placeNail(left.nails[i], ch[3], ch[2], dorsalLeft, FINGER_R[i] * 0.73);
        const ring = left.rings[i];
        ring.visible = pressedColour[i];
        if (ring.visible) {
          ring.position.copy(ch[2].clone().lerp(ch[3], 0.45));
          ring.quaternion.setFromUnitVectors(V3(0, 0, 1), ch[3].clone().sub(ch[2]).normalize());
        }
      });
      left.thumbMeta.set(h.thumb[0], h.thumb[1]);
      left.thumb[0].set(h.thumb[1], h.thumb[2]);
      left.thumb[1].set(h.thumb[2], h.thumb[3]);
      placeNail(left.thumbNail, h.thumb[3], h.thumb[2], thumbBack, 0.0068);
    },
  };
}

/** Right hand, fixed to the bow frame (+X along the hair to the tip, +Y hair to stick,
 *  -Z towards the player). A classic bow hold: the thumb bent, its tip under the stick
 *  where the frog meets the leather; middle and ring fingers draped over the stick, their
 *  tips on the far side of the frog; the index finger resting on the stick a little further
 *  out, touching it between its first and middle joints; the little finger curved, its tip
 *  standing on top of the stick. The hand leans towards the index finger. */
export function buildBowHand() {
  const g = new THREE.Group();
  const h = makeHand(g);
  // Matches GRIP in pose/solve.ts: the wrist sits a palm's length behind the knuckles.
  const wrist = V3(-0.045, 0.085, -0.1);
  const knuckles = [V3(0.014, 0.05, -0.03), V3(-0.004, 0.054, -0.031), V3(-0.021, 0.053, -0.033), V3(-0.036, 0.049, -0.036)];
  const tips = [V3(0.036, 0.004, 0.012), V3(0.0, 0.002, 0.011), V3(-0.019, 0.001, 0.0105), V3(-0.037, STICK_OFFSET + 0.012, -0.004)];
  const poles = [V3(0.15, 0.75, 0.6), V3(0, 0.8, 0.6), V3(-0.05, 0.8, 0.55), V3(0, 1, -0.15)].map((p) => p.normalize());
  h.palm.update(wrist, knuckles, V3(0, 1, -0.3).normalize());
  const palmMid = wrist.clone().lerp(knuckles[1].clone().lerp(knuckles[2], 0.5), 0.5);
  h.wrist.set(wrist.clone().add(V3(-0.006, 0.01, -0.02)), wrist.clone().lerp(palmMid, 0.3));
  knuckles.forEach((k, i) => {
    const pts = curlChain(k, tips[i], FINGER_SEGMENTS[i], poles[i]);
    h.knuckles[i].position.copy(pts[0]);
    for (let j = 0; j < 3; j++) h.fingers[i][j].set(pts[j], pts[j + 1]);
    placeNail(h.nails[i], pts[3], pts[2], poles[i], FINGER_R[i] * 0.72);
    h.rings[i].visible = false;
  });
  // Thumb: from the base of the palm, bent outwards at its joint, tip under the stick.
  const t0 = V3(-0.03, 0.052, -0.068);
  const t2 = V3(-0.004, 0.003, -0.007);
  const tp = curlChain(t0, t2, [THUMB_SEGMENTS[0], THUMB_SEGMENTS[1] * 0.92], V3(-0.4, -0.2, -1).normalize());
  h.thumb[0].set(tp[0], tp[1]);
  h.thumb[1].set(tp[1], tp[2]);
  h.thumbMeta.visible = false; // inside the ball of the thumb in this grip
  placeNail(h.thumbNail, tp[2], tp[1], V3(-0.3, -0.4, -1).normalize(), 0.0068);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}
