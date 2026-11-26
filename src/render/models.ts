// Procedural models: violin and bow (in their own frames, see pose/geometry.ts) and a
// stylised player whose limbs are drawn between joint positions from the pose solver.
// Built from primitives so the app ships with no third-party assets.

import * as THREE from 'three';
import { BRIDGE_R, FINGERBOARD_END, HAIR_LENGTH, L, STICK_OFFSET, stringAngle, stringPoint } from '../pose/geometry';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const MATS = {
  varnish: new THREE.MeshStandardMaterial({ color: 0xa4521c, roughness: 0.32, metalness: 0.05 }),
  varnishDark: new THREE.MeshStandardMaterial({ color: 0x6e3412, roughness: 0.4 }),
  maple: new THREE.MeshStandardMaterial({ color: 0xd9b27c, roughness: 0.6 }),
  ebony: new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 0.62 }),
  hole: new THREE.MeshBasicMaterial({ color: 0x0b0705 }),
  string: new THREE.MeshStandardMaterial({ color: 0xc9c4b8, roughness: 0.25, metalness: 0.8 }),
  stringActive: new THREE.MeshStandardMaterial({ color: 0x39b8ff, emissive: 0x1a7fd0, emissiveIntensity: 1.2, roughness: 0.3 }),
  hair: new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.9 }),
  stick: new THREE.MeshStandardMaterial({ color: 0x5a2a12, roughness: 0.35 }),
  pearl: new THREE.MeshStandardMaterial({ color: 0xe8f0f0, roughness: 0.2, metalness: 0.3 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xcfd3d6, roughness: 0.25, metalness: 0.9 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xe0b393, roughness: 0.7 }),
  skinDark: new THREE.MeshStandardMaterial({ color: 0xcf9f7f, roughness: 0.7 }),
  shirt: new THREE.MeshStandardMaterial({ color: 0x2f3a4a, roughness: 0.85 }),
  trousers: new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.9 }),
  hairCap: new THREE.MeshStandardMaterial({ color: 0x2a1d16, roughness: 0.8 }),
  ghost: new THREE.MeshBasicMaterial({ color: 0x39b8ff, transparent: true, opacity: 0.35, depthWrite: false }),
  contact: new THREE.MeshBasicMaterial({ color: 0xffb020 }),
};

/** A capsule drawn between two points; call set(a, b) each frame. */
export class Limb extends THREE.Mesh {
  constructor(radius: number, material: THREE.Material, radius2 = radius) {
    const g = new THREE.CylinderGeometry(radius2, radius, 1, 14, 1, true);
    g.translate(0, 0.5, 0);
    super(g, material);
    const capA = new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 10), material);
    const capB = new THREE.Mesh(new THREE.SphereGeometry(radius2, 14, 10), material);
    capB.position.y = 1;
    this.add(capA, capB);
    this.caps = [capA, capB];
    this.castShadow = true;
  }
  caps: THREE.Mesh[];
  private static up = V3(0, 1, 0);
  set(a: THREE.Vector3, b: THREE.Vector3) {
    const d = b.clone().sub(a);
    const len = Math.max(1e-5, d.length());
    this.position.copy(a);
    this.quaternion.setFromUnitVectors(Limb.up, d.divideScalar(len));
    this.scale.set(1, len, 1);
    // keep the end caps round
    for (const c of this.caps) c.scale.set(1, 1 / len, 1);
  }
}

// ---------------- Violin ----------------
function bodyShape(): THREE.Shape {
  // Half outline (x along the body, half width), then mirrored.
  const half: [number, number][] = [
    [0.137, 0], [0.141, 0.04], [0.153, 0.066], [0.175, 0.081], [0.205, 0.085], [0.235, 0.078],
    [0.258, 0.064], [0.272, 0.056], [0.29, 0.053], [0.308, 0.056], [0.322, 0.066], [0.342, 0.088],
    [0.37, 0.1], [0.405, 0.104], [0.44, 0.099], [0.468, 0.08], [0.484, 0.05], [0.491, 0.02], [0.492, 0],
  ];
  const pts = [...half.map(([x, y]) => new THREE.Vector2(x, y)), ...half.slice(1, -1).reverse().map(([x, y]) => new THREE.Vector2(x, -y))];
  const curve = new THREE.SplineCurve([...pts, pts[0]]);
  return new THREE.Shape(curve.getPoints(160));
}

export function buildViolin() {
  const g = new THREE.Group();
  g.name = 'violin';
  // Body: back, ribs and an arched top.
  const shape = bodyShape();
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: 0.03, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.004, bevelSegments: 4, curveSegments: 64,
  }), MATS.varnish);
  body.position.z = -0.022 - 0.03 - 0.007;
  body.castShadow = true;
  g.add(body);
  // Purfling-like darker edge on the top.
  const edge = new THREE.Mesh(new THREE.ShapeGeometry(shape, 64), MATS.varnishDark);
  edge.position.z = -0.0216;
  edge.scale.set(1, 1, 1);
  g.add(edge);
  const topInner = new THREE.Mesh(new THREE.ShapeGeometry(shape, 64), MATS.varnish);
  topInner.position.set(0.0175, 0, -0.0214);
  topInner.scale.set(0.95, 0.94, 1);
  g.add(topInner);
  // f-holes
  for (const side of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.CircleGeometry(1, 20), MATS.hole);
    f.scale.set(0.034, 0.0028, 1);
    f.position.set(0.335, side * 0.036, -0.0211);
    f.rotation.z = side * 0.18;
    g.add(f);
    for (const end of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.CircleGeometry(0.0034, 14), MATS.hole);
      eye.position.set(0.335 + end * 0.032, side * (0.036 + end * 0.0058), -0.021);
      g.add(eye);
    }
  }
  // Neck and heel.
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.022, 0.018), MATS.maple);
  neck.position.set(0.064, 0, -0.0135);
  g.add(neck);
  const heel = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), MATS.varnish);
  heel.scale.set(1.2, 0.9, 1.1);
  heel.position.set(0.135, 0, -0.024);
  g.add(heel);
  // Fingerboard: tapered, rising slightly towards its end.
  const fb = new THREE.Shape();
  fb.moveTo(-0.002, -0.0122); fb.lineTo(FINGERBOARD_END, -0.021); fb.lineTo(FINGERBOARD_END, 0.021); fb.lineTo(-0.002, 0.0122); fb.closePath();
  const fbMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(fb, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.0012, bevelSegments: 2 }), MATS.ebony);
  fbMesh.position.z = -0.0058;
  fbMesh.rotation.y = -Math.atan2(0.0044, FINGERBOARD_END);
  fbMesh.castShadow = true;
  g.add(fbMesh);
  // Nut.
  const nut = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.026, 0.006), MATS.ebony);
  nut.position.set(-0.0025, 0, -0.0012);
  g.add(nut);
  // Pegbox, pegs and scroll.
  const pegbox = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.021, 0.026), MATS.varnish);
  pegbox.position.set(-0.047, 0, -0.012);
  pegbox.rotation.y = 0.18;
  g.add(pegbox);
  const scroll = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0085, 12, 28), MATS.varnish);
  scroll.rotation.x = Math.PI / 2;
  scroll.position.set(-0.1, 0, -0.0);
  g.add(scroll);
  const scrollCore = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 20), MATS.varnishDark);
  scrollCore.position.copy(scroll.position);
  g.add(scrollCore);
  [-0.07, -0.055, -0.04, -0.025].forEach((x, i) => {
    const side = i % 2 ? 1 : -1;
    const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0045, 0.05, 10), MATS.ebony);
    peg.position.set(x, side * 0.02, -0.014 + (x + 0.05) * 0.18);
    g.add(peg);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.01, 12, 8), MATS.ebony);
    head.scale.set(0.5, 0.35, 1);
    head.position.set(x, side * 0.047, peg.position.z);
    g.add(head);
  });
  // Bridge: an arched maple plate under the strings.
  const br = new THREE.Shape();
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = stringAngle(-0.25) + (i / 16) * (stringAngle(3.25) - stringAngle(-0.25));
    const p = stringPoint(a, L);
    pts.push(new THREE.Vector2(p.y, p.z - 0.0007));
  }
  br.moveTo(-0.021, -0.022);
  br.lineTo(pts[0].x, pts[0].y - 0.002);
  pts.forEach((p) => br.lineTo(p.x, p.y));
  br.lineTo(0.021, -0.022);
  br.closePath();
  const bridgeGeo = new THREE.ExtrudeGeometry(br, { depth: 0.0035, bevelEnabled: false, curveSegments: 4 });
  bridgeGeo.applyMatrix4(new THREE.Matrix4().makeBasis(V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0)));
  const bridge = new THREE.Mesh(bridgeGeo, MATS.maple);
  bridge.position.x = L - 0.0018;
  g.add(bridge);
  // Tailpiece, fine tuner, chinrest, end button.
  const tp = new THREE.Shape();
  tp.moveTo(0.365, -0.0135); tp.lineTo(0.478, -0.0085); tp.lineTo(0.478, 0.0085); tp.lineTo(0.365, 0.0135); tp.closePath();
  const tail = new THREE.Mesh(new THREE.ExtrudeGeometry(tp, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 }), MATS.ebony);
  tail.position.z = -0.006;
  tail.rotation.y = 0.04;
  g.add(tail);
  const tuner = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.008, 8), MATS.silver);
  tuner.rotation.x = Math.PI / 2;
  tuner.position.set(0.38, stringPoint(stringAngle(3), 0.38).y * 0.5, 0.001);
  g.add(tuner);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.04, 24, 12), MATS.ebony);
  chin.scale.set(0.75, 1, 0.22);
  chin.position.set(0.462, -0.042, -0.009);
  g.add(chin);
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.005, 10, 8), MATS.ebony);
  button.position.set(0.495, 0, -0.038);
  g.add(button);

  // Strings: nut -> bridge -> tailpiece.
  const strings: Limb[] = [];
  for (let s = 0; s < 4; s++) {
    const a = stringAngle(s);
    const p0 = stringPoint(a, -0.003), p1 = stringPoint(a, L);
    const p2 = V3(0.372, (s - 1.5) * 0.0062, -0.0005);
    const r = [0.00042, 0.00036, 0.0003, 0.00022][s];
    const seg1 = new Limb(r, MATS.string); seg1.set(p0, p1);
    const seg2 = new Limb(r, MATS.string); seg2.set(p1, p2);
    seg1.castShadow = false;
    g.add(seg1, seg2);
    strings.push(seg1);
  }
  void BRIDGE_R;
  return { group: g, strings };
}

// ---------------- Bow ----------------
export function buildBow() {
  const g = new THREE.Group();
  g.name = 'bow';
  const hair = new THREE.Mesh(new THREE.BoxGeometry(HAIR_LENGTH, 0.0012, 0.0085), MATS.hair);
  hair.position.set(HAIR_LENGTH / 2, 0.0006, 0);
  g.add(hair);
  const curve = new THREE.CatmullRomCurve3([
    V3(-0.075, STICK_OFFSET + 0.001, 0), V3(0.1, STICK_OFFSET - 0.001, 0), V3(0.32, STICK_OFFSET - 0.0035, 0),
    V3(0.55, STICK_OFFSET - 0.001, 0), V3(HAIR_LENGTH + 0.006, STICK_OFFSET + 0.006, 0),
  ]);
  const stick = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.0038, 10, false), MATS.stick);
  stick.castShadow = true;
  g.add(stick);
  const frog = new THREE.Mesh(new THREE.BoxGeometry(0.048, STICK_OFFSET + 0.004, 0.011), MATS.ebony);
  frog.position.set(-0.022, (STICK_OFFSET + 0.004) / 2 - 0.001, 0);
  g.add(frog);
  const eye = new THREE.Mesh(new THREE.CircleGeometry(0.0025, 12), MATS.pearl);
  eye.position.set(-0.022, 0.007, 0.0057);
  g.add(eye);
  const button = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.02, 12), MATS.silver);
  button.rotation.z = Math.PI / 2;
  button.position.set(-0.084, STICK_OFFSET + 0.001, 0);
  g.add(button);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.012, STICK_OFFSET + 0.008, 0.0075), MATS.stick);
  head.position.set(HAIR_LENGTH + 0.004, (STICK_OFFSET + 0.008) / 2, 0);
  g.add(head);
  // Moving marker: where the hair touches the string.
  const marker = new THREE.Mesh(new THREE.TorusGeometry(0.0062, 0.0014, 8, 20), MATS.contact);
  marker.rotation.y = Math.PI / 2;
  g.add(marker);
  return { group: g, marker };
}

// ---------------- Player ----------------
export function buildPlayer(rig: { leftShoulder: THREE.Vector3; rightShoulder: THREE.Vector3; head: THREE.Vector3 }) {
  const g = new THREE.Group();
  g.name = 'player';
  const add = (m: THREE.Mesh) => { m.castShadow = true; g.add(m); return m; };
  // Legs and hips.
  for (const x of [-0.1, 0.1]) {
    const leg = new Limb(0.062, MATS.trousers, 0.07); leg.set(V3(x * 1.1, 0.06, 0.0), V3(x, 0.92, 0)); add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.25), MATS.ebony);
    shoe.position.set(x * 1.12, 0.03, 0.05);
    add(shoe);
  }
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), MATS.trousers);
  hips.scale.set(1, 0.55, 0.65); hips.position.set(0, 0.95, 0); add(hips);
  // Torso: a lathe from waist to shoulders.
  const prof = [V3(0.0, 0), V3(0.15, 0), V3(0.165, 0.12), V3(0.18, 0.3), V3(0.19, 0.4), V3(0.13, 0.5), V3(0.06, 0.52), V3(0, 0.52)]
    .map((p) => new THREE.Vector2(p.x, p.y));
  const torso = new THREE.Mesh(new THREE.LatheGeometry(prof, 32), MATS.shirt);
  torso.scale.set(1, 1, 0.62);
  torso.position.set(0, 0.92, 0);
  add(torso);
  for (const s of [rig.leftShoulder, rig.rightShoulder]) {
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.058, 16, 12), MATS.shirt); sh.position.copy(s); add(sh);
  }
  // Neck and head, tilted towards the violin.
  const neck = new Limb(0.045, MATS.skin); neck.set(V3(0, 1.42, 0), rig.head.clone().add(V3(-0.005, -0.06, -0.01))); add(neck);
  const head = new THREE.Group();
  head.position.copy(rig.head);
  head.rotation.set(0.12, 0.25, -0.2);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.095, 32, 24), MATS.skin);
  skull.scale.set(0.92, 1.1, 1); skull.castShadow = true;
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.099, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.55), MATS.hairCap);
  hairCap.scale.set(0.95, 1.08, 1.04); hairCap.position.set(0, 0.012, -0.012); hairCap.rotation.x = -0.35;
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), MATS.skinDark);
  nose.scale.set(0.8, 1.2, 1); nose.position.set(0, -0.01, 0.093);
  head.add(skull, hairCap, nose);
  for (const x of [-0.032, 0.032]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 8), MATS.ebony);
    eye.position.set(x, 0.018, 0.083); head.add(eye);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), MATS.skinDark);
    ear.scale.set(0.4, 1, 0.7); ear.position.set(x * 2.85, 0.0, 0.0); head.add(ear);
  }
  g.add(head);

  // Arms and hands, posed each frame.
  const lUpper = new Limb(0.041, MATS.shirt, 0.036), lFore = new Limb(0.034, MATS.shirt, 0.026);
  const rUpper = new Limb(0.041, MATS.shirt, 0.036), rFore = new Limb(0.034, MATS.shirt, 0.026);
  const lWrist = new Limb(0.024, MATS.skin, 0.026);
  [lUpper, lFore, rUpper, rFore, lWrist].forEach((m) => g.add(m));
  const palmGeo = new THREE.SphereGeometry(1, 18, 12);
  const lPalm = new THREE.Mesh(palmGeo, MATS.skin); g.add(lPalm);
  const fingerR = [0.0078, 0.0074, 0.0071, 0.0064];
  const lFingers = fingerR.map((r) => [0, 1, 2].map((i) => new Limb(r * (1 - i * 0.1), MATS.skin, r * (1 - (i + 1) * 0.1))));
  lFingers.flat().forEach((m) => g.add(m));
  const lThumb = [new Limb(0.0095, MATS.skin, 0.0088), new Limb(0.0088, MATS.skin, 0.0078)];
  lThumb.forEach((m) => g.add(m));
  return { group: g, lUpper, lFore, rUpper, rFore, lWrist, lPalm, lFingers, lThumb };
}

/** Right hand, fixed to the bow frame: thumb under the stick at the frog, fingers over it. */
export function buildBowHand() {
  const g = new THREE.Group();
  const wrist = V3(-0.03, 0.05, -0.065);
  const palmC = V3(-0.024, 0.038, -0.033);
  const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), MATS.skin);
  palm.scale.set(0.04, 0.016, 0.034);
  palm.position.copy(palmC);
  palm.lookAt(V3(-0.012, 0.03, 0.0));
  g.add(palm);
  const wristLimb = new Limb(0.026, MATS.skin, 0.024); wristLimb.set(wrist, palmC); g.add(wristLimb);
  const fingers: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
    [V3(0.002, 0.034, -0.012), V3(0.012, 0.03, 0.004), V3(0.016, 0.017, 0.011), V3(0.017, 0.007, 0.008)],
    [V3(-0.01, 0.034, -0.01), V3(-0.006, 0.03, 0.007), V3(-0.004, 0.016, 0.012), V3(-0.003, 0.006, 0.008)],
    [V3(-0.021, 0.033, -0.011), V3(-0.019, 0.029, 0.005), V3(-0.018, 0.017, 0.01), V3(-0.017, 0.008, 0.007)],
    [V3(-0.031, 0.031, -0.014), V3(-0.031, 0.031, -0.003), V3(-0.031, 0.024, 0.003), V3(-0.03, 0.017, 0.002)],
  ];
  const radii = [0.0078, 0.0074, 0.0071, 0.0064];
  fingers.forEach((pts, i) => {
    for (let k = 0; k < 3; k++) { const l = new Limb(radii[i] * (1 - 0.1 * k), MATS.skin, radii[i] * (0.9 - 0.1 * k)); l.set(pts[k], pts[k + 1]); g.add(l); }
  });
  const t0 = V3(-0.03, 0.026, -0.038), t1 = V3(-0.018, 0.008, -0.022), t2 = V3(-0.01, 0.003, -0.008);
  const th1 = new Limb(0.0095, MATS.skin, 0.0088); th1.set(t0, t1); g.add(th1);
  const th2 = new Limb(0.0088, MATS.skin, 0.0078); th2.set(t1, t2); g.add(th2);
  return g;
}
