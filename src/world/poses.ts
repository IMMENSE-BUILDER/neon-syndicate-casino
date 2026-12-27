import type { Pose } from '../core/types';
import { Bone } from './body';

/** Pose vector: root offset (x, y, z), root tilt (x, y, z), then Euler angles for bones 0-15. */
export const POSE_SIZE = 6 + 16 * 3;
export type PoseVec = Float32Array;

export interface PoseInput {
  pose: Pose;
  /** Seconds, already offset per person. */
  t: number;
  /** Gait phase in radians, advanced by distance walked. */
  gait: number;
  /** Rendered ground speed, m/s of simulated time. */
  speed: number;
  /** Seat cushion height, or 0 when standing. */
  seat: number;
  female: boolean;
  gown: boolean;
  /** What the player's hands reach for. */
  activity: 'cards' | 'slots' | 'drink' | 'none';
  /** 0..1, livelier gestures at higher values. */
  energy: number;
  armed: boolean;
  pistol: boolean;
}

const LEAN = 6;
const set = (o: PoseVec, bone: number, x: number, y = 0, z = 0): void => { const i = LEAN + bone * 3; o[i] = x; o[i + 1] = y; o[i + 2] = z; };
const add = (o: PoseVec, bone: number, x: number, y = 0, z = 0): void => { const i = LEAN + bone * 3; o[i] += x; o[i + 1] += y; o[i + 2] += z; };
/** One smooth beat of length `len` every `every` seconds. */
const beat = (t: number, every: number, len: number): number => { const k = (((t % every) + every) % every) / len; return k < 1 ? Math.sin(k * Math.PI) : 0; };
const arm = (o: PoseVec, side: 'L' | 'R', x: number, out: number, elbow: number, twist = 0, hand = 0): void => {
  const s = side === 'L' ? 1 : -1;
  const b = side === 'L' ? Bone.armL : Bone.armR;
  set(o, b, x, twist * s, out * s); set(o, b + 1, elbow); set(o, b + 2, hand);
};

function gait(o: PoseVec, i: PoseInput, run: number): void {
  const k = Math.min(1, i.speed / 0.5);
  const amp = (0.42 + run * 0.34) * (i.gown ? 0.62 : i.female ? 0.9 : 1) * k;
  const p = i.gait;
  for (const [s, ph] of [[Bone.thighL, p], [Bone.thighR, p + Math.PI]] as const) {
    const sw = Math.sin(ph), lift = Math.max(0, Math.cos(ph)) ** 1.4;
    set(o, s, -sw * amp - (0.05 + run * 0.18) * k, 0, 0);
    set(o, s + 1, (0.08 + lift * (0.82 + run * 0.75) * (i.gown ? 0.6 : 1)) * k + run * 0.2);
    set(o, s + 2, (Math.max(0, -sw) * 0.45 - Math.max(0, sw) * 0.18 - lift * 0.1) * k);
  }
  o[1] = (-0.018 - run * 0.02 + Math.cos(p * 2) * (0.016 + run * 0.03)) * k;
  const yaw = Math.sin(p) * (0.07 + run * 0.08) * k;
  set(o, Bone.pelvis, 0, -yaw, Math.cos(p) * (i.female ? 0.05 : 0.022) * k);
  set(o, Bone.spine, 0.02 + run * 0.16, yaw * 0.9, -Math.cos(p) * (i.female ? 0.05 : 0.022) * k);
  set(o, Bone.chest, 0.02 + run * 0.08, yaw * 1.1, 0);
  set(o, Bone.head, -0.03 - run * 0.16, -yaw, 0);
  const swing = Math.sin(p) * (0.36 + run * 0.5) * k * (i.gown ? 0.6 : 1);
  arm(o, 'L', swing, 0.07, -0.22 - run * 1.25 - Math.max(0, -swing) * 0.5);
  arm(o, 'R', -swing, 0.07, -0.22 - run * 1.25 - Math.max(0, swing) * 0.5);
}

function stand(o: PoseVec, i: PoseInput): void {
  const t = i.t;
  const shift = Math.sin(t * 0.37) * 0.8 + Math.sin(t * 0.21 + 2) * 0.4;
  o[0] = shift * 0.022;
  set(o, Bone.pelvis, 0, shift * 0.05, -shift * 0.035);
  set(o, Bone.spine, 0.01, 0, shift * 0.035);
  set(o, Bone.chest, Math.sin(t * 1.5) * 0.012, 0, 0);
  set(o, Bone.head, Math.sin(t * 0.5) * 0.05, Math.sin(t * 0.31) * 0.42 + Math.sin(t * 0.83) * 0.12, 0);
  set(o, Bone.thighL, -0.03 - Math.max(0, -shift) * 0.1, 0.12, 0.05); set(o, Bone.shinL, 0.05 + Math.max(0, -shift) * 0.2); set(o, Bone.footL, -Math.max(0, -shift) * 0.1);
  set(o, Bone.thighR, -0.03 - Math.max(0, shift) * 0.1, -0.12, -0.05); set(o, Bone.shinR, 0.05 + Math.max(0, shift) * 0.2); set(o, Bone.footR, -Math.max(0, shift) * 0.1);
  arm(o, 'L', 0.04 + Math.sin(t * 0.9) * 0.02, 0.09, -0.2);
  arm(o, 'R', 0.04 + Math.sin(t * 0.8 + 1) * 0.02, 0.09, -0.24);
}

function sit(o: PoseVec, i: PoseInput): void {
  const t = i.t;
  o[1] = i.seat + 0.105 - 0.95;
  // Taller stools let the shins hang; low sofas push the knees up.
  const low = Math.max(-0.3, Math.min(0.5, 0.52 - i.seat));
  for (const [b, s] of [[Bone.thighL, 1], [Bone.thighR, -1]] as const) { set(o, b, -1.46 - low * 0.3, s * (i.female ? 0.02 : 0.16), 0); set(o, b + 1, 1.32 + low * 0.5 + s * Math.sin(t * 0.2) * 0.06); set(o, b + 2, -0.02); }
  set(o, Bone.pelvis, -0.05); set(o, Bone.spine, 0.06 + Math.sin(t * 0.4) * 0.03); set(o, Bone.chest, 0.03 + Math.sin(t * 1.4) * 0.012, Math.sin(t * 0.23) * 0.09);
  set(o, Bone.head, 0.1, Math.sin(t * 0.33) * 0.4 + Math.sin(t * 0.9) * 0.1);
  arm(o, 'L', -0.35, 0.1, -0.85, -0.25); arm(o, 'R', -0.35, 0.1, -0.85, -0.25);
}

/** Writes the full-body target for this instant into `o`. */
export function solvePose(o: PoseVec, i: PoseInput): void {
  o.fill(0);
  const { t } = i;
  const moving = i.speed > 0.12;
  let pose = i.pose;
  if (pose === 'walk' || pose === 'run') { if (!moving) pose = 'idle'; } else if (pose === 'idle' && moving) pose = 'walk';
  const seated = i.seat > 0 && !moving;
  const run = pose === 'run' ? 1 : pose === 'aim' || pose === 'fire' || pose === 'sneak' ? 0 : Math.min(1, Math.max(0, (i.speed - 2.4) / 1.4));

  if (pose === 'downed') {
    o[1] = -0.95 + 0.13; o[2] = 0; o[3] = -Math.PI / 2;
    set(o, Bone.spine, 0.05, 0.1, 0.06); set(o, Bone.head, -0.1, 0.6, 0); set(o, Bone.thighL, -0.35, 0.3, 0.16); set(o, Bone.shinL, 0.75); set(o, Bone.thighR, -0.05, -0.3, -0.14); set(o, Bone.shinR, 0.12);
    arm(o, 'L', -0.1, 1.25, -0.6); arm(o, 'R', 0, 0.55, -0.3);
    return;
  }
  if (seated) sit(o, i); else if (moving) gait(o, i, run); else stand(o, i);

  switch (pose) {
    case 'play': {
      const g = i.activity;
      if (seated) {
        set(o, Bone.pelvis, 0.04); set(o, Bone.spine, 0.1 + beat(t, 11, 4) * 0.12); set(o, Bone.head, 0.2, Math.sin(t * 0.37) * 0.32);
        if (g === 'slots') { const push = beat(t, 3.1, 0.8); arm(o, 'R', -0.42 - push * 0.16, 0.05, -1.12 + push * 0.2, -0.1, -0.25); arm(o, 'L', -0.2, 0.14, -1.05, -0.35); set(o, Bone.head, 0.02, Math.sin(t * 0.5) * 0.1); } else {
          const bet = beat(t, 5.3, 1.2), peek = beat(t + 2, 7.7, 1.8);
          arm(o, 'R', -0.3 - bet * 0.45, 0.08, -1.3 + bet * 0.55, -0.12, -0.2);
          arm(o, 'L', -0.3 - peek * 0.12, 0.08, -1.3 - peek * 0.4, -0.18, -0.2);
        }
      } else { const bet = beat(t, 4.7, 1.5); set(o, Bone.spine, 0.12 + bet * 0.2); set(o, Bone.head, 0.18, Math.sin(t * 0.4) * 0.3); arm(o, 'R', -0.45 - bet * 0.35, 0.08, -0.5 + bet * 0.3); arm(o, 'L', -0.4, 0.1, -0.52); }
      break;
    }
    case 'deal': {
      // Right hand pitches cards from the shoe to each seat in turn.
      const c = (t * 1.25) % 1, seat = Math.floor((t * 1.25) % 5);
      const reach = Math.sin(Math.min(1, c * 1.4) * Math.PI);
      const side = (seat - 2) * 0.22;
      set(o, Bone.spine, 0.12 + reach * 0.04, side * reach * 0.5); set(o, Bone.head, 0.28, side * 0.9);
      arm(o, 'R', -0.42 - reach * 0.34, 0.1, -0.62 + reach * 0.42, 0.25 - side * reach * 1.4, -0.3);
      arm(o, 'L', -0.44, 0.06, -0.62 + Math.sin(t * 2.5) * 0.06, -0.15, -0.3);
      break;
    }
    case 'drink': {
      const sip = beat(t, 6.5, 2.6);
      const k = Math.min(1, sip * 1.5);
      arm(o, 'R', -0.42 - k * 0.42, 0.08 + k * 0.14, -1.05 - k * 1.05, -0.35 * k, -k * 0.2);
      add(o, Bone.head, -k * 0.16, -o[LEAN + Bone.head * 3 + 1] * k);
      break;
    }
    case 'cheer': {
      const h = Math.abs(Math.sin(t * 5.2));
      if (!seated) { o[1] += h * 0.11; add(o, Bone.shinL, (1 - h) * 0.25); add(o, Bone.shinR, (1 - h) * 0.25); add(o, Bone.thighL, -(1 - h) * 0.12); add(o, Bone.thighR, -(1 - h) * 0.12); }
      set(o, Bone.chest, -0.12); set(o, Bone.head, -0.25, Math.sin(t * 3) * 0.2);
      arm(o, 'L', -2.75 + Math.sin(t * 10) * 0.12, 0.28, -0.35); arm(o, 'R', -2.75 - Math.sin(t * 10) * 0.12, 0.28, -0.35);
      break;
    }
    case 'angry': {
      const s = Math.sin(t * 7.5);
      set(o, Bone.spine, 0.12); set(o, Bone.head, 0.05, Math.sin(t * 5) * 0.28);
      arm(o, 'R', -1.05 + s * 0.35, 0.18, -1.15 - s * 0.2); arm(o, 'L', 0.35, 0.5, -1.7, -0.6);
      break;
    }
    case 'carryTray':
      arm(o, 'L', -0.52, 0.2, -1.78, -0.12, 0.6);
      if (!moving && i.energy > 0.5) arm(o, 'R', -0.6 - beat(t, 2.4, 1.2) * 0.4, 0.1, -0.7);
      break;
    case 'serve': { const g = beat(t, 2.6, 1.5); set(o, Bone.spine, 0.1 + g * 0.16); set(o, Bone.head, 0.16, Math.sin(t * 0.6) * 0.2); arm(o, 'R', -0.55 - g * 0.4, 0.06, -0.72 + g * 0.45, 0, -0.2); arm(o, 'L', -0.45, 0.06, -0.75 + Math.sin(t * 3) * 0.12, -0.15, -0.2); break; }
    case 'pushCart': add(o, Bone.spine, 0.14); arm(o, 'L', -0.62, 0.02, -0.42, 0, -0.35); arm(o, 'R', -0.62, 0.02, -0.42, 0, -0.35); break;
    case 'repair': {
      // One knee down, hands working at waist height.
      o[1] = -0.42;
      set(o, Bone.pelvis, 0.1); set(o, Bone.spine, 0.22); set(o, Bone.head, 0.12, Math.sin(t * 0.8) * 0.16);
      set(o, Bone.thighL, -1.5, 0.15); set(o, Bone.shinL, 1.5); set(o, Bone.footL, -0.1); set(o, Bone.thighR, -0.12, -0.1); set(o, Bone.shinR, 1.62); set(o, Bone.footR, 0.7);
      arm(o, 'R', -1.05 + Math.sin(t * 6) * 0.1, 0.05, -0.75 + Math.sin(t * 6) * 0.22, 0, Math.sin(t * 6) * 0.4); arm(o, 'L', -1.0, 0.1, -0.8);
      break;
    }
    case 'sneak': o[1] -= 0.17; add(o, Bone.thighL, -0.5); add(o, Bone.thighR, -0.5); add(o, Bone.shinL, 0.82); add(o, Bone.shinR, 0.82); add(o, Bone.footL, -0.3); add(o, Bone.footR, -0.3); add(o, Bone.spine, 0.34); add(o, Bone.head, -0.3, Math.sin(t * 1.1) * 0.5); arm(o, 'L', -0.55, 0.12, -1.2); arm(o, 'R', -0.45, 0.12, -1.25); break;
    case 'aim': case 'fire': {
      const kick = pose === 'fire' ? Math.max(0, Math.sin(t * 38)) * 0.07 : 0;
      if (i.pistol) {
        // Square stance, both hands out on the grip at eye line.
        o[1] -= 0.05; add(o, Bone.thighL, -0.2); add(o, Bone.shinL, 0.26); add(o, Bone.thighR, 0.08); add(o, Bone.shinR, 0.16);
        set(o, Bone.spine, 0.1 - kick * 0.5); set(o, Bone.head, 0.06);
        arm(o, 'R', -1.4 - kick, -0.05, -0.12 - kick, -0.3); arm(o, 'L', -1.36 - kick, -0.05, -0.2 - kick, -0.42);
        break;
      }
      o[1] -= 0.05; add(o, Bone.thighL, -0.16); add(o, Bone.shinL, 0.24); add(o, Bone.shinR, 0.18); add(o, Bone.pelvis, 0, -0.42); add(o, Bone.head, 0.1, 0.34, 0.06);
      set(o, Bone.spine, 0.1 - kick, 0.05); arm(o, 'R', -1.0 + kick, 0.32, -1.25 - kick, 0.12); arm(o, 'L', -1.3 + kick, -0.18, -0.5, -0.3);
      break;
    }
    case 'hit': { const j = Math.exp(-(t % 1) * 3); set(o, Bone.spine, -0.35 * j, 0.4 * j); set(o, Bone.head, -0.3 * j, -0.3 * j); arm(o, 'L', -0.5, 0.6 * j, -1.2); arm(o, 'R', 0.2, 0.5 * j, -0.9); break; }
    case 'escorted': add(o, Bone.spine, 0.14); set(o, Bone.head, 0.38, Math.sin(t * 0.9) * 0.2); arm(o, 'L', 0.52, -0.12, -0.75, 0.5); arm(o, 'R', 0.52, -0.12, -0.75, 0.5); break;
    default: break;
  }
  if (i.armed && pose !== 'aim' && pose !== 'fire' && pose !== 'sneak' && pose !== 'hit') { arm(o, 'R', -0.12, 0.16, -1.0, -0.3); arm(o, 'L', -0.5, -0.05, -0.85, -0.5); }
}
