// Violin geometry in the violin's own frame, in metres.
//   x: along the strings, nut (0) -> bridge (L)
//   y: across the strings, +y towards the E string (the player's right)
//   z: up, away from the fingerboard
import { Vector3 } from 'three';

export const L = 0.328; // vibrating string length of a 4/4 violin
export const FINGERBOARD_END = 0.27;
export const OPEN_PITCH = [55, 62, 69, 76]; // G3 D4 A4 E5
export const BRIDGE_R = 0.042; // radius of the bridge arc
export const STRING_STEP = 0.25; // angle between neighbouring strings on the bridge, radians
const NUT_SPACING = 0.0055;
const NUT_HEIGHT = 0.0015;
const BRIDGE_CREST = 0.012;
export const TIP_RADIUS = 0.0058;

/** Angle of a string (or between strings) on the bridge arc. */
export function stringAngle(s: number): number {
  return (s - 1.5) * STRING_STEP;
}

/** Point on the string surface at angle phi (string = stringAngle(s)), distance x from the nut. */
export function stringPoint(phi: number, x: number, out = new Vector3()): Vector3 {
  const k = phi / STRING_STEP; // in units of string spacing, -1.5 = G, +1.5 = E
  const yN = k * NUT_SPACING;
  const zN = NUT_HEIGHT + BRIDGE_R * (Math.cos(yN / BRIDGE_R) - 1);
  const yB = BRIDGE_R * Math.sin(phi);
  const zB = BRIDGE_CREST + BRIDGE_R * (Math.cos(phi) - 1);
  const f = x / L;
  return out.set(x, yN + (yB - yN) * f, zN + (zB - zN) * f);
}

/** Height of the string above the fingerboard at x. */
export function stringGap(x: number): number {
  return 0.0012 + 0.0038 * Math.min(1, x / FINGERBOARD_END);
}

/** Distance from the nut where a note sounds, n semitones above the open string. */
export function stopDistance(semitones: number): number {
  return L * (1 - Math.pow(2, -semitones / 12));
}

/** Where a fingertip sits (its centre) when it stops a string at x. */
export function pressedTip(s: number, x: number, out = new Vector3()): Vector3 {
  stringPoint(stringAngle(s), x, out);
  out.z += TIP_RADIUS - stringGap(x) * 0.85;
  return out;
}

/** Bow contact distance from the nut for a contact value (0 = fingerboard side, 1 = bridge). */
export function contactX(contact: number): number {
  return L - (0.046 - 0.033 * contact);
}

export const HAIR_LENGTH = 0.64;
export const STICK_OFFSET = 0.011;

/** Semitone of finger k's usual spot when the first finger is at `anchor` semitones. */
export const FINGER_OFFSETS = [0, 2, 3, 5];

/** First-finger semitone above the open string for a hand position (diatonic average). */
export function anchorForPosition(pos: number): number {
  return 2 + (pos - 1) * 1.75;
}

/** Top of the chin rest, on the G side of the tailpiece. */
export const CHINREST_TOP = new Vector3(0.452, -0.046, -0.004);

// ---- Body outline and arching (shared by the model and anything placed on the top) ----
/** Half widths of the body outline at x (from the upper bout to the lower bout). */
export const BODY_HALF: [number, number][] = [
  [0.137, 0], [0.141, 0.04], [0.153, 0.066], [0.175, 0.081], [0.205, 0.085], [0.235, 0.078],
  [0.258, 0.064], [0.272, 0.056], [0.29, 0.053], [0.308, 0.056], [0.322, 0.066], [0.342, 0.088],
  [0.37, 0.1], [0.405, 0.104], [0.44, 0.099], [0.468, 0.08], [0.484, 0.05], [0.491, 0.02], [0.492, 0],
];
export const BODY_CX = 0.3145, BODY_HL = 0.1775, TOP_EDGE = -0.022, ARCH = 0.0115;
export function halfWidthAt(x: number): number {
  const h = BODY_HALF;
  if (x <= h[0][0]) return 0.001;
  for (let i = 1; i < h.length; i++) {
    if (x <= h[i][0]) {
      const f = (x - h[i - 1][0]) / (h[i][0] - h[i - 1][0]);
      return Math.max(0.001, h[i - 1][1] + (h[i][1] - h[i - 1][1]) * f);
    }
  }
  return 0.001;
}
/** Height of the arched top above its edge at (x, y): full in the middle, with a shallow
 *  channel just inside the edge, as on a carved violin. */
export function archAt(x: number, y: number, height = ARCH): number {
  const r = Math.min(1, Math.hypot((x - BODY_CX) / BODY_HL, y / halfWidthAt(x)));
  const dome = Math.pow(Math.max(0, 1 - r * r), 0.75);
  const channel = 0.1 * Math.exp(-(((r - 0.9) / 0.05) ** 2));
  return height * Math.max(0, dome - channel);
}
/** Surface of the top plate. */
export function topZ(x: number, y: number): number {
  return TOP_EDGE + archAt(x, y);
}
