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
