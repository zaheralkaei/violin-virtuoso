// pose = solve(timeline, t). A pure function of time: scrubbing, looping and stepping are exact.
// Left hand: palm from the hand position, fingers by FABRIK to points on the strings,
// arm by analytic two-bone IK. Bow: rigid, placed from stroke, contact point and string level.

import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { BowStroke, NoteEvent, PerformanceTimeline } from '../engines/types';
import {
  CHINREST_TOP, FINGER_OFFSETS, HAIR_LENGTH, L, OPEN_PITCH, anchorForPosition, contactX, pressedTip, stopDistance,
  stringAngle, stringPoint,
} from './geometry';

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

// ---- Player rig (world, metres). Y up; the player faces +Z; their left is +X. ----
export const UPPER_ARM = 0.322;
export const FOREARM = 0.272;
export const RIG = (() => {
  // Relaxed shoulders, level and down (not raised towards the ears).
  // The left shoulder comes a little forward to carry the instrument.
  const leftShoulder = v(0.165, 1.4, 0.03);
  const rightShoulder = v(-0.175, 1.395, -0.005);
  // Violin placement, as teachers describe it and photos of players show: the tail end rests
  // on the left collarbone under the jaw, the scroll points out to the left, about 45 degrees
  // from straight ahead and roughly level, and the instrument is tilted with the E side lower.
  const SPREAD = (47 * Math.PI) / 180; // angle of the strings from straight ahead, to the left
  const ex = v(-Math.sin(SPREAD), -0.06, -Math.cos(SPREAD)).normalize(); // nut -> bridge
  const tilt = (26 * Math.PI) / 180;
  const right = v(-Math.cos(SPREAD), 0, Math.sin(SPREAD)).normalize(); // the player's right, seen along the strings
  const ey0 = right.clone().multiplyScalar(Math.cos(tilt)).add(v(0, -Math.sin(tilt), 0)); // E side lower
  const ez = v().crossVectors(ex, ey0).normalize();
  const ey = v().crossVectors(ez, ex).normalize();
  const violin = new Matrix4().makeBasis(ex, ey, ez);
  const tail = v(0.5, 0, -0.035); // violin-frame point under the chin
  const tailWorld = v(0.035, 1.45, 0.075); // end button towards the middle of the throat
  const origin = tailWorld.clone().sub(tail.clone().applyMatrix4(new Matrix4().makeBasis(ex, ey, ez)));
  violin.setPosition(origin);
  // Head: turned left, looking down the strings, tilted so the jaw rests on the chin rest.
  const headQuat = new Quaternion().setFromEuler(new Euler(0.32, 0.66, -0.16, 'YXZ'));
  const chinWorld = CHINREST_TOP.clone().applyMatrix4(violin).add(v(0, 0.006, 0));
  const head = chinWorld.clone().sub(v(0.018, -0.108, 0.046).applyQuaternion(headQuat));
  const eye = head.clone().add(v(0, 0.022, 0.08).applyQuaternion(headQuat));
  return { leftShoulder, rightShoulder, head, headQuat, eye, violin, violinRot: new Quaternion().setFromRotationMatrix(violin) };
})();

// Adult hand: proximal, middle and distal phalanx lengths per finger (index to little).
export const FINGER_SEGMENTS = [
  [0.045, 0.026, 0.02],
  [0.05, 0.031, 0.022],
  [0.047, 0.029, 0.021],
  [0.036, 0.022, 0.019],
];
export const THUMB_SEGMENTS = [0.035, 0.03];
/** Wrist to the middle of the knuckle row. */
export const PALM_LENGTH = 0.088;
/** Right wrist in the bow frame: behind the frog, above the stick, on the player's side. */
export const GRIP = v(-0.045, 0.085, -0.1);

export interface HandPose {
  wrist: Vector3; palm: Vector3; knuckles: Vector3[]; fingers: Vector3[][];
  /** Root inside the ball of the thumb, base joint, middle joint, tip. */
  thumb: Vector3[]; pressed: boolean[];
}
export interface ArmPose { shoulder: Vector3; elbow: Vector3; wrist: Vector3 }
export interface Pose {
  t: number;
  current: NoteEvent | null;
  next: NoteEvent | null;
  stroke: BowStroke | null;
  left: HandPose;
  leftArm: ArmPose;
  rightArm: ArmPose;
  /** Bow frame -> world. Origin at the frog end of the hair; +X along the hair to the tip,
   *  +Y from hair to stick, -Z towards the player. */
  bowMatrix: Matrix4;
  bowPoint: number;
  bowDir: 'down' | 'up' | null;
  bowLifted: boolean;
  contactWorld: Vector3;
  /** Hand position along the neck (violin frame x of the first finger), for cameras. */
  handX: number;
  activeStrings: number[];
  labels: { text: string; at: Vector3 }[];
  ghost: Vector3 | null;
}

// ---------- Left hand ----------
interface HandState {
  wrist: Vector3; palm: Vector3; knuckles: Vector3[]; tips: Vector3[]; pressed: boolean[]; thumb: Vector3; handX: number; refString: number;
}

function handState(note: NoteEvent | null): HandState {
  const top = note ? note.pitches.length - 1 : 0;
  const s = note ? note.strings[top] : 2;
  const f = note ? note.fingers[top] : 0;
  const pos = note?.position ?? 1;
  const anchor = note && f > 0 && !note.unsolved
    ? note.pitches[top] - OPEN_PITCH[s] - FINGER_OFFSETS[f - 1]
    : anchorForPosition(pos);
  const x1 = stopDistance(anchor);
  // Knuckles about 1.65 cm apart along the neck, beside the E-string edge of the fingerboard.
  // The hand leans so the little finger's knuckle is higher, nearer the strings.
  const knuckles = [0, 1, 2, 3].map((k) => v(x1 - 0.031 + k * 0.0165, 0.029 + 0.002 * k, -0.004 + 0.003 * k));
  const tips: Vector3[] = [];
  const pressed: boolean[] = [];
  for (let k = 1; k <= 4; k++) {
    const i = note ? note.fingers.findIndex((fi) => fi === k) : -1;
    if (note && i >= 0 && !note.unsolved) {
      tips.push(pressedTip(note.strings[i], stopDistance(note.pitches[i] - OPEN_PITCH[note.strings[i]])));
      pressed.push(true);
    } else if (f > 0 && k < f) {
      // Lower fingers stay down on the string, as teachers ask.
      tips.push(pressedTip(s, stopDistance(anchor + FINGER_OFFSETS[k - 1])));
      pressed.push(true);
    } else {
      const hover = stringPoint(stringAngle(Math.min(3, s + (k > 2 ? 0.3 : 0))), stopDistance(anchor + FINGER_OFFSETS[k - 1]));
      hover.z += 0.008 + 0.002 * k; // curved, close over the string, ready to drop
      hover.y += 0.004;
      tips.push(hover);
      pressed.push(false);
    }
  }
  // Wrist about 9 cm below the knuckles (palm length), kept straight under the neck.
  const wrist = v(x1 - 0.05, 0.036 + 0.004 * (3 - s), -0.084);
  const palm = v(x1 - 0.03, 0.034, -0.042);
  // Thumb tip on the G side of the neck, about level with the fingerboard, a little behind
  // the first finger: the neck rests between the thumb and the base of the first finger.
  const thumb = v(x1 - 0.008, -0.0195, -0.005);
  return { wrist, palm, knuckles, tips, pressed, thumb, handX: x1, refString: s };
}

function lerpV(a: Vector3, b: Vector3, w: number) { return a.clone().lerp(b, w); }

function blendHands(a: HandState, b: HandState, w: number, wf: number): HandState {
  return {
    wrist: lerpV(a.wrist, b.wrist, w), palm: lerpV(a.palm, b.palm, w), thumb: lerpV(a.thumb, b.thumb, w),
    knuckles: a.knuckles.map((k, i) => lerpV(k, b.knuckles[i], w)),
    tips: a.tips.map((tp, i) => {
      const changes = a.tips[i].distanceToSquared(b.tips[i]) > 1e-8;
      const p = lerpV(tp, b.tips[i], wf);
      if (changes) p.z += 0.008 * Math.sin(Math.PI * wf); // lift while moving
      return p;
    }),
    pressed: wf < 0.5 ? a.pressed : b.pressed,
    handX: a.handX + (b.handX - a.handX) * w,
    refString: wf < 0.5 ? a.refString : b.refString,
  };
}

/** A finger reaching from its knuckle to a tip point, curling the way real fingers do: the
 *  middle and end joints bend together (the end joint about three quarters as much as the
 *  middle one), the knuckle joint takes up the rest. The finger bows out towards `pole`
 *  (the back of the hand). Returns knuckle, middle joint, end joint and tip. */
export function curlChain(base: Vector3, tip: Vector3, lens: number[], pole: Vector3): Vector3[] {
  const total = lens.reduce((a, b) => a + b, 0);
  const d = tip.clone().sub(base);
  const dist = Math.max(1e-6, d.length());
  const a = d.divideScalar(dist);
  const b = pole.clone().addScaledVector(a, -pole.dot(a));
  if (b.lengthSq() < 1e-8) b.set(0, 0, 1).addScaledVector(a, -a.z);
  b.normalize();
  const reach = Math.min(total * 0.998, Math.max(total * 0.3, dist));
  // Finger shape in its own plane for a curl p: first bone along +x, bending towards -y.
  const shape = (p: number) => {
    const pts: [number, number][] = [[0, 0]];
    let x = 0, y = 0, ang = 0;
    const bends = [0, p, 0.75 * p];
    lens.forEach((l, i) => { ang -= bends[i]; x += l * Math.cos(ang); y += l * Math.sin(ang); pts.push([x, y]); });
    return pts;
  };
  let lo = 0, hi = 2.1;
  for (let it = 0; it < 28; it++) {
    const mid = (lo + hi) / 2;
    const e = shape(mid)[lens.length];
    if (Math.hypot(e[0], e[1]) > reach) lo = mid; else hi = mid;
  }
  const pts = shape((lo + hi) / 2);
  const e = pts[lens.length];
  const rot = -Math.atan2(e[1], e[0]); // turn the shape so the tip lies along a
  const c = Math.cos(rot), sn = Math.sin(rot);
  return pts.map(([x, y]) => base.clone().addScaledVector(a, x * c - y * sn).addScaledVector(b, x * sn + y * c));
}

/** The back of the left hand faces up and out over the fingerboard (violin frame). */
export const LEFT_POLE = v(0.12, 0.55, 1).normalize();
/** The fingers arch up and over the fingerboard (the middle joints above the strings), not
 *  straight up beside it and then hooked down. */
const LEFT_CURL_POLE = v(0.15, -0.15, 1).normalize();
/** Left thumb: metacarpal, first and end bone; it curves round under the neck. */
const THUMB_BONES = [0.045, THUMB_SEGMENTS[0], THUMB_SEGMENTS[1]];
const THUMB_POLE = v(0.2, -0.3, -1).normalize();

/** Analytic two-bone IK. Returns the elbow, and clamps the wrist to reach. */
export function twoBone(shoulder: Vector3, target: Vector3, a: number, b: number, pole: Vector3): ArmPose {
  const d = target.clone().sub(shoulder);
  let len = d.length();
  const maxLen = a + b - 1e-4, minLen = Math.abs(a - b) + 1e-4;
  const dirN = d.clone().normalize();
  len = Math.min(maxLen, Math.max(minLen, len));
  const wrist = shoulder.clone().addScaledVector(dirN, len);
  const cosA = (a * a + len * len - b * b) / (2 * a * len);
  const ang = Math.acos(Math.min(1, Math.max(-1, cosA)));
  const side = pole.clone().sub(dirN.clone().multiplyScalar(pole.dot(dirN))).normalize();
  const elbow = shoulder.clone()
    .addScaledVector(dirN, Math.cos(ang) * a)
    .addScaledVector(side, Math.sin(ang) * a);
  return { shoulder: shoulder.clone(), elbow, wrist };
}

// ---------- Solver ----------
export class PoseSolver {
  private notes: NoteEvent[];
  private strokes: BowStroke[];
  private strokeById: Map<string, BowStroke>;
  private shiftInto: Map<string, { tStart: number; tEnd: number }>;
  private states = new Map<string, HandState>();

  constructor(public tl: PerformanceTimeline) {
    this.notes = tl.notes;
    this.strokes = tl.strokes;
    this.strokeById = new Map(tl.strokes.map((s) => [s.id, s]));
    this.shiftInto = new Map(tl.shifts.map((s) => [s.toNote, s]));
  }

  private state(n: NoteEvent | null): HandState {
    const key = n?.id ?? '-';
    let s = this.states.get(key);
    if (!s) { s = handState(n); this.states.set(key, s); }
    return s;
  }

  /** Index of the last note starting at or before t (-1 if none). */
  noteIndexAt(t: number): number {
    let lo = 0, hi = this.notes.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.notes[mid].t0 <= t + 1e-9) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  solve(t: number): Pose {
    const idx = this.noteIndexAt(t);
    const cur = idx >= 0 ? this.notes[idx] : null;
    const next = this.notes[idx + 1] ?? null;
    const curFingered = cur && !cur.pizz ? cur : cur;
    const A = this.state(curFingered ?? next);
    const B = next ? this.state(next) : A;

    // Hand blend window: the shift into the next note, or a short anticipation.
    let w = 0, wf = 0;
    if (next) {
      const sh = this.shiftInto.get(next.id);
      const fStart = next.t0 - 0.075;
      wf = smooth((t - fStart) / (next.t0 - fStart));
      if (sh) w = smooth((t - sh.tStart) / Math.max(1e-3, sh.tEnd - sh.tStart));
      else w = wf;
      if (sh) wf = Math.max(wf, w);
    }
    const H = blendHands(A, B, w, wf);

    const V = RIG.violin;
    const toW = (p: Vector3) => p.clone().applyMatrix4(V);
    const fingersV = H.knuckles.map((k, i) => curlChain(k, H.tips[i], FINGER_SEGMENTS[i], LEFT_CURL_POLE));
    const gLeft = (3 - H.refString) / 3; // 1 on the G string
    // The left elbow hangs under the violin, towards the middle of the body, and swings
    // further to the right (under the instrument) for the lower strings.
    const leftPole = v(-0.2 - 0.35 * gLeft, -1, 0.12).normalize();
    // Straight wrist, as teachers insist: the forearm, the wrist and the back of the hand
    // form one line from the elbow to the knuckles. The wrist is placed on the line from the
    // elbow to the knuckles, a palm's length below them (a few passes settle the elbow).
    const knuckleMid = toW(H.knuckles.reduce((a, k) => a.add(k), v()).multiplyScalar(0.25));
    let wristW = toW(H.wrist);
    let leftArm = twoBone(RIG.leftShoulder, wristW, UPPER_ARM, FOREARM, leftPole);
    for (let it = 0; it < 4; it++) {
      wristW = knuckleMid.clone().addScaledVector(knuckleMid.clone().sub(leftArm.elbow).normalize(), -PALM_LENGTH);
      leftArm = twoBone(RIG.leftShoulder, wristW, UPPER_ARM, FOREARM, leftPole);
    }
    const Vinv = V.clone().invert();
    const wristV = wristW.clone().applyMatrix4(Vinv);
    const palmV = lerpV(wristV, knuckleMid.clone().applyMatrix4(Vinv), 0.45);
    // Thumb: one smooth curve from the ball of the thumb (low on the index side of the palm),
    // round under the neck and up its G side, the pad against the neck and the tip about
    // level with the fingerboard. Metacarpal, first bone and end bone bend gently together.
    const thumbRoot = lerpV(wristV, H.knuckles[0], 0.25).add(v(0, -0.012, 0));
    const thumbChain = curlChain(thumbRoot, H.thumb, THUMB_BONES, THUMB_POLE);
    const left: HandPose = {
      wrist: leftArm.wrist, palm: toW(palmV), knuckles: H.knuckles.map(toW),
      fingers: fingersV.map((ch) => ch.map(toW)), thumb: thumbChain.map(toW), pressed: H.pressed,
    };

    // ---- Bow ----
    const bow = this.bowAt(t, idx);
    const phi = bow.phi;
    const n = v(0, Math.sin(phi), Math.cos(phi));
    const u = v(0, -Math.cos(phi), Math.sin(phi)); // frog -> tip, towards the G side
    const C = stringPoint(phi, contactX(bow.contact)).addScaledVector(n, 0.0008 + bow.lift);
    const frog = C.clone().addScaledVector(u, -bow.b * HAIR_LENGTH);
    const zAxis = v().crossVectors(u, n);
    const bowLocal = new Matrix4().makeBasis(u, n, zAxis).setPosition(frog);
    const bowMatrix = V.clone().multiply(bowLocal);
    const grip = GRIP.clone().applyMatrix4(bowMatrix);
    const gRight = Math.max(0, Math.min(1, (-phi / (1.5 * 0.25) + 1) / 2)); // 1 on G
    // The right elbow stays low and near the body on the E string and rises, moving out, as
    // the bow levels change towards the G string (the arm follows the string plane).
    const rightPole = v(-0.8 - 0.3 * gRight, -1.6 + 0.8 * gRight, -0.25).normalize();
    // Towards the tip the shoulder follows the arm forward a little instead of overreaching.
    const reach = grip.distanceTo(RIG.rightShoulder), full = (UPPER_ARM + FOREARM) * 0.97;
    const rShoulder = reach > full
      ? RIG.rightShoulder.clone().addScaledVector(grip.clone().sub(RIG.rightShoulder).normalize(), Math.min(0.07, reach - full))
      : RIG.rightShoulder;
    const rightArm = twoBone(rShoulder, grip, UPPER_ARM, FOREARM, rightPole);

    // ---- Overlays ----
    const labels: { text: string; at: Vector3 }[] = [];
    const sounding = cur && t <= cur.t1 + 0.06 ? cur : null;
    if (sounding && !sounding.unsolved) {
      sounding.fingers.forEach((f, i) => {
        if (f === 0) {
          const p = stringPoint(stringAngle(sounding.strings[i]), 0.018); p.z += 0.012;
          labels.push({ text: '0', at: toW(p) });
        }
      });
    }
    H.pressed.forEach((pr, i) => {
      if (pr && wf < 0.5 && sounding?.fingers.includes(i + 1)) labels.push({ text: String(i + 1), at: toW(H.tips[i].clone().add(v(0, 0, 0.016))) });
    });
    let ghost: Vector3 | null = null;
    if (next && !next.unsolved) {
      const top = next.pitches.length - 1;
      const f = next.fingers[top];
      if (f > 0 && (!cur || cur.fingers[cur.pitches.length - 1] !== f || cur.strings[cur.pitches.length - 1] !== next.strings[top] || cur.pitches[cur.pitches.length - 1] !== next.pitches[top]))
        ghost = toW(pressedTip(next.strings[top], stopDistance(next.pitches[top] - OPEN_PITCH[next.strings[top]])));
    }

    return {
      t, current: cur, next, stroke: bow.stroke, left, leftArm, rightArm, bowMatrix, bowPoint: bow.b,
      bowDir: bow.stroke?.dir ?? null, bowLifted: bow.lift > 0.004, contactWorld: toW(C), handX: H.handX,
      activeStrings: sounding && !sounding.unsolved ? sounding.strings : [], labels, ghost,
    };
  }

  private bowAt(t: number, idx: number) {
    const cur = idx >= 0 ? this.notes[idx] : null;
    const next = this.notes[idx + 1] ?? null;
    const angleOf = (n: NoteEvent | null) => (n ? n.strings.reduce((a: number, s) => a + stringAngle(s), 0) / n.strings.length : stringAngle(2));
    let phi = angleOf(cur ?? next);
    if (next) {
      const w = smooth((t - (next.t0 - 0.06)) / 0.06);
      phi += (angleOf(next) - phi) * w;
    }
    // Stroke covering t.
    let lo = 0, hi = this.strokes.length - 1, si = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.strokes[mid].t0 <= t) { si = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const s = si >= 0 ? this.strokes[si] : null;
    const ns = this.strokes[si + 1] ?? null;
    let b: number, lift = 0, contact = s?.contact ?? ns?.contact ?? 0.5, stroke: BowStroke | null = null;
    if (s && t <= s.t1) {
      const u = (t - s.t0) / Math.max(1e-3, s.t1 - s.t0);
      const e = 0.75 * u + 0.25 * smooth(u);
      b = s.bowFrom + (s.bowTo - s.bowFrom) * e;
      stroke = s;
    } else {
      const b0 = s ? s.bowTo : ns ? ns.bowFrom : 0.5;
      const b1 = ns ? ns.bowFrom : b0;
      const gStart = s ? s.t1 : 0, gEnd = ns ? ns.t0 : t;
      const w = smooth((t - gStart) / Math.max(1e-3, gEnd - gStart));
      b = b0 + (b1 - b0) * w;
      if (Math.abs(b1 - b0) > 0.02) lift = 0.03 * Math.sin(Math.PI * w);
      if (ns) contact = contact + (ns.contact - contact) * w;
    }
    if (cur?.pizz && t <= cur.t1 + 0.2) lift = Math.max(lift, 0.05);
    if (!this.strokes.length) lift = 0.05;
    void L;
    return { b, lift, contact, phi, stroke: stroke ?? (cur?.stroke ? this.strokeById.get(cur.stroke) ?? null : null) };
  }
}
