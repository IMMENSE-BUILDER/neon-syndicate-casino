import type { Agent, BuildingKind } from '../core/types';
import { surface } from './dom';

/** Tiny isometric painter: x to the lower right, z to the lower left, y up. */
class Iso {
  constructor(readonly c: CanvasRenderingContext2D, private ox: number, private oy: number, private k: number) {}
  p(x: number, y: number, z: number): [number, number] { return [this.ox + (x - z) * 0.866 * this.k, this.oy + ((x + z) * 0.5 - y) * this.k]; }
  poly(color: string, ...pts: [number, number, number][]): void {
    const { c } = this;
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(...this.p(...q)) : c.moveTo(...this.p(...q))));
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }
  /** Box with its minimum corner at x, y, z. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, top: string, left: string, right: string): void {
    this.poly(left, [x, y, z + d], [x + w, y, z + d], [x + w, y + h, z + d], [x, y + h, z + d]);
    this.poly(right, [x + w, y, z], [x + w, y, z + d], [x + w, y + h, z + d], [x + w, y + h, z]);
    this.poly(top, [x, y + h, z], [x + w, y + h, z], [x + w, y + h, z + d], [x, y + h, z + d]);
  }
  disc(x: number, y: number, z: number, r: number, color: string | CanvasGradient): void {
    const [px, py] = this.p(x, y, z);
    this.c.beginPath();
    this.c.ellipse(px, py, r * 1.22 * this.k, r * 0.71 * this.k, 0, 0, 7);
    this.c.fillStyle = color;
    this.c.fill();
  }
  /** Tapered drum from y0 to y1. */
  drum(x: number, y0: number, y1: number, z: number, r0: number, r1: number, side: [string, string], top: string): void {
    const { c, k } = this;
    const [ax, ay] = this.p(x, y0, z);
    const [, by] = this.p(x, y1, z);
    const g = c.createLinearGradient(ax - r0 * 1.22 * k, 0, ax + r0 * 1.22 * k, 0);
    g.addColorStop(0, side[0]); g.addColorStop(0.38, side[1]); g.addColorStop(1, side[0]);
    c.beginPath();
    c.ellipse(ax, ay, r0 * 1.22 * k, r0 * 0.71 * k, 0, 0, Math.PI);
    c.lineTo(ax - r1 * 1.22 * k, by);
    c.lineTo(ax + r1 * 1.22 * k, by);
    c.closePath();
    c.fillStyle = g;
    c.fill();
    this.disc(x, y1, z, r1, top);
  }
  glow(x: number, y: number, z: number, r: number, color: string): void {
    const { c, k } = this;
    const [px, py] = this.p(x, y, z);
    const g = c.createRadialGradient(px, py, 0, px, py, r * k);
    g.addColorStop(0, color); g.addColorStop(1, 'transparent');
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = g;
    c.fillRect(px - r * k, py - r * k, r * 2 * k, r * 2 * k);
    c.globalCompositeOperation = 'source-over';
  }
}

const WOOD = ['#7a4526', '#4a2614', '#331a0e'] as const;
const GOLD = ['#f0cf7e', '#a87a2c', '#7a551b'] as const;
const STEEL = ['#8d98a4', '#4b545e', '#353d46'] as const;

const table = (i: Iso, felt: string, rx = 1, extra?: () => void): void => {
  i.drum(0, 0, 0.5, 0, 0.45, 0.45, ['#24120a', '#5a3019'], '#5a3019');
  i.drum(0, 0.5, 0.72, 0, 1.12 * rx, 1.2 * rx, ['#2e160b', '#8a5230'], '#8a5230');
  i.disc(0, 0.75, 0, 1.03 * rx, felt);
  for (let k = 0; k < 5; k++) { const a = -0.55 + k * 0.62; i.drum(Math.sin(a) * 1.55 * rx, 0, 0.42, Math.cos(a) * 1.55 * rx, 0.16, 0.2, ['#3a0d15', '#8e2434'], '#a83244'); }
  extra?.();
};
const card = (i: Iso, x: number, z: number, red = false): void => { i.box(x, 0.76, z, 0.18, 0.02, 0.26, '#fbf6e8', '#c9c2b0', '#c9c2b0'); if (red) i.disc(x + 0.09, 0.79, z + 0.13, 0.05, '#c0283a'); };
const stack = (i: Iso, x: number, z: number, color: string, n = 3): void => i.drum(x, 0.76, 0.76 + n * 0.06, z, 0.09, 0.09, ['#222', color], color);

const DRAW: Record<BuildingKind, (i: Iso) => void> = {
  slots: (i) => {
    const hues = ['#ff4fa3', '#36d6e7', '#ffb03a'];
    [-1.1, 0, 1.1].forEach((x, n) => {
      i.box(x - 0.45, 0, -0.45, 0.9, 0.75, 0.9, '#3a2c47', '#241a30', '#171020');
      i.box(x - 0.45, 0.75, -0.45, 0.9, 1.05, 0.55, '#4b3a5c', '#1a1424', '#120d1a');
      i.poly(hues[n], [x - 0.36, 0.9, 0.11], [x + 0.36, 0.9, 0.11], [x + 0.36, 1.45, 0.11], [x - 0.36, 1.45, 0.11]);
      for (let r = 0; r < 3; r++) i.poly('#fff6da', [x - 0.3 + r * 0.21, 0.98, 0.12], [x - 0.13 + r * 0.21, 0.98, 0.12], [x - 0.13 + r * 0.21, 1.36, 0.12], [x - 0.3 + r * 0.21, 1.36, 0.12]);
      i.box(x - 0.47, 1.8, -0.4, 0.94, 0.26, 0.5, GOLD[0], hues[n], GOLD[2]);
      i.glow(x, 1.3, 0.2, 1, `${hues[n]}66`);
    });
  },
  blackjack: (i) => table(i, '#1c7a50', 1, () => { card(i, -0.35, 0.1); card(i, -0.05, 0.25, true); card(i, 0.3, 0.05); stack(i, -0.5, -0.4, '#d8433e'); stack(i, 0.1, -0.5, '#e7c25a', 5); }),
  roulette: (i) => {
    i.box(-1.5, 0.5, -0.75, 3, 0.24, 1.5, '#1c7a50', WOOD[1], WOOD[2]);
    i.box(-1.2, 0, -0.5, 2.4, 0.5, 1, WOOD[0], WOOD[1], WOOD[2]);
    i.drum(-0.75, 0.74, 0.95, 0, 0.62, 0.68, ['#2e160b', '#a5683c'], GOLD[0]);
    const { c } = i;
    const [px, py] = i.p(-0.75, 0.97, 0);
    for (let n = 0; n < 18; n++) {
      c.beginPath(); c.moveTo(px, py);
      c.ellipse(px, py, 13, 7.6, 0, (n * Math.PI) / 9, ((n + 1) * Math.PI) / 9);
      c.fillStyle = n % 2 ? '#b3202f' : '#15151b'; c.fill();
    }
    i.drum(-0.75, 0.96, 1.2, 0, 0.13, 0.08, ['#7a551b', '#ffe29a'], '#ffe9b0');
    for (let n = 0; n < 5; n++) i.box(0.2 + n * 0.24, 0.75, -0.4, 0.18, 0.01, 0.75, n % 2 ? '#a12633' : '#17171d', '#000', '#000');
    stack(i, 1.2, 0.5, '#36a5e7', 4);
  },
  poker: (i) => table(i, '#7a1f36', 1.05, () => { for (let k = 0; k < 5; k++) card(i, -0.5 + k * 0.22, 0.02, k % 2 === 0); stack(i, 0.1, -0.5, '#e7c25a', 6); stack(i, 0.35, -0.4, '#23232c', 4); stack(i, -0.2, 0.55, '#36a5e7', 3); }),
  baccarat: (i) => table(i, '#184a78', 1.08, () => { card(i, -0.5, 0, true); card(i, -0.25, 0); card(i, 0.2, 0, true); card(i, 0.45, 0); stack(i, 0, -0.55, '#e7c25a', 7); stack(i, 0.28, -0.5, '#e7c25a', 5); }),
  cashier: (i) => {
    i.box(-1.6, 0, -0.6, 3.2, 0.95, 1.2, '#d9cdb6', '#5a3019', '#3a1d0f');
    i.box(-1.6, 0.95, -0.6, 3.2, 0.08, 1.3, '#efe6d2', '#b9ab8e', '#8f836a');
    const { c } = i;
    c.strokeStyle = GOLD[0]; c.lineWidth = 1.2;
    for (let n = 0; n <= 14; n++) { const x = -1.55 + n * 0.22; c.beginPath(); c.moveTo(...i.p(x, 1.03, 0.55)); c.lineTo(...i.p(x, 1.95, 0.55)); c.stroke(); }
    for (let n = 0; n < 5; n++) { const z = 0.5 - n * 0.25; c.beginPath(); c.moveTo(...i.p(1.55, 1.03, z)); c.lineTo(...i.p(1.55, 1.95, z)); c.stroke(); }
    i.box(-1.65, 1.95, -0.6, 3.3, 0.2, 1.25, GOLD[0], GOLD[1], GOLD[2]);
    i.glow(0, 1.4, 0, 1.5, '#ffd48a55');
  },
  bar: (i) => {
    i.drum(0, 0, 0.75, 0, 1.45, 1.5, ['#2b130a', '#8f4c2a'], '#efe2c6');
    i.disc(0, 0.76, 0, 1.15, '#22120c');
    i.drum(0, 0.3, 0.9, 0, 0.7, 0.7, ['#3a1d0f', '#7a4526'], '#c99b45');
    for (let n = 0; n < 4; n++) i.drum(0, 0.9 + n * 0.38, 1.2 + n * 0.38, 0, 0.5, 0.5, ['#a8691a', '#ffe7a6'], '#8a5c1c');
    i.drum(0, 2.42, 2.6, 0, 0.62, 0.68, ['#7a551b', '#f5d88c'], '#caa050');
    i.glow(0, 1.6, 0, 1.7, '#ffbe5a77');
  },
  lounge: (i) => {
    i.box(-1.3, 0, -0.9, 2.6, 0.45, 1.8, '#5c1420', '#4a0f1a', '#2f0810');
    i.box(-1.3, 0.45, -0.9, 2.6, 0.6, 0.4, '#a82c3e', '#8b2133', '#4f0f1b');
    i.box(-1.3, 0.45, -0.5, 0.4, 0.6, 1.4, '#a82c3e', '#7a1b2b', '#8b2133');
    i.box(-0.9, 0.45, -0.5, 2.2, 0.14, 0.5, '#c43c50', '#8b2133', '#5c1420');
    i.drum(0.45, 0.3, 0.75, 0.55, 0.1, 0.1, ['#7a551b', '#f0cf7e'], '#a87a2c');
    i.drum(0.45, 0.75, 0.82, 0.55, 0.5, 0.5, ['#331a0e', '#8a5230'], '#9a5f38');
    i.glow(0.45, 1, 0.55, 0.8, '#ffc05a88');
  },
  fountain: (i) => {
    i.drum(0, 0, 0.4, 0, 1.4, 1.45, ['#8d8578', '#f4eee0'], '#fffaf0');
    i.disc(0, 0.41, 0, 1.2, '#3fa8bf');
    i.drum(0, 0.3, 1, 0, 0.2, 0.16, ['#9a9284', '#fff8ea'], '#fff');
    i.drum(0, 1, 1.18, 0, 0.45, 0.72, ['#8d8578', '#f4eee0'], '#6fd3e4');
    i.drum(0, 1.15, 1.7, 0, 0.12, 0.1, ['#9a9284', '#fff8ea'], '#fff');
    i.drum(0, 1.7, 1.82, 0, 0.2, 0.38, ['#8d8578', '#f4eee0'], '#8fe5f2');
    i.glow(0, 1.2, 0, 1.4, '#9fefff55');
  },
  statue: (i) => {
    i.box(-0.55, 0, -0.55, 1.1, 0.6, 1.1, '#2c2f38', '#1b1d24', '#101218');
    i.drum(0, 0.6, 1.45, 0, 0.34, 0.22, ['#7a551b', '#ffe39a'], '#d6a647');
    i.drum(0, 1.45, 1.95, 0, 0.3, 0.26, ['#7a551b', '#ffe39a'], '#e6bd62');
    i.drum(0, 1.98, 2.3, 0, 0.16, 0.15, ['#8a6222', '#ffedb8'], '#f0cf7e');
    const { c } = i;
    c.strokeStyle = '#ffdd8c'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(...i.p(0.2, 1.85, 0)); c.lineTo(...i.p(0.55, 2.6, 0)); c.stroke();
    i.glow(0.55, 2.7, 0, 0.6, '#ffe9a0aa');
  },
  chandelier: (i) => {
    const { c } = i;
    c.strokeStyle = GOLD[1]; c.lineWidth = 2;
    c.beginPath(); c.moveTo(...i.p(0, 2.7, 0)); c.lineTo(...i.p(0, 2.2, 0)); c.stroke();
    i.drum(0, 0.3, 0.75, 0, 0.12, 0.5, ['#c08a35', '#fff2c8'], '#fff6da');
    i.drum(0, 0.75, 1.25, 0, 0.6, 0.95, ['#c08a35', '#fff2c8'], GOLD[0]);
    i.drum(0, 1.3, 2.1, 0, 0.62, 0.28, ['#c08a35', '#fff6da'], GOLD[0]);
    i.glow(0, 1.1, 0, 2, '#ffd27a88');
  },
  palm: (i) => {
    i.drum(0, 0, 0.7, 0, 0.32, 0.42, ['#8d8578', '#fff8ea'], '#3b2a1c');
    const { c } = i;
    const [x, y] = i.p(0, 1.1, 0);
    c.lineCap = 'round';
    for (let k = 0; k < 13; k++) {
      const a = (k / 13) * Math.PI * 2 + 0.2;
      const r = 24 + (k % 3) * 5;
      c.strokeStyle = ['#2f7a3f', '#4aa055', '#1f5a30'][k % 3]; c.lineWidth = 3.4;
      c.beginPath(); c.moveTo(x, y);
      c.quadraticCurveTo(x + Math.cos(a) * r * 0.5, y - 22 + Math.sin(a) * 6, x + Math.cos(a) * r, y - 6 + Math.sin(a) * r * 0.5); c.stroke();
    }
  },
  neonSign: (i) => {
    i.drum(0, 0, 0.35, 0, 0.75, 0.7, ['#2b130a', '#8f4c2a'], '#caa050');
    i.drum(0, 0.35, 1.6, 0, 0.36, 0.36, ['#a02a86', '#ffc4f3'], '#ff6ad2');
    i.drum(0, 1.6, 2.3, 0, 0.85, 0.85, ['#231534', '#6a3f86'], '#36d6e7');
    i.drum(0, 1.7, 1.8, 0, 0.88, 0.88, ['#ff4fa3', '#ffd0e6'], '#0000');
    i.drum(0, 2.3, 2.75, 0, 0.35, 0.2, ['#c08a35', '#fff2c8'], '#ffb03a');
    i.glow(0, 1.5, 0, 1.9, '#ff5ac888');
  },
  camera: (i) => {
    i.poly('#36d6e733', [0.1, 1.5, 0.3], [-0.7, 0, 1.9], [1.4, 0, 1.4], [1.2, 0, 0.3]);
    i.drum(0, 1.9, 2.3, 0, 0.12, 0.3, ['#2a3038', '#8d98a4'], STEEL[0]);
    i.box(-0.35, 1.4, -0.6, 0.6, 0.5, 1.3, '#e4e9ee', '#aab4be', '#7e8994');
    i.poly('#0c1218', [-0.27, 1.46, 0.71], [0.17, 1.46, 0.71], [0.17, 1.84, 0.71], [-0.27, 1.84, 0.71]);
    i.glow(-0.05, 1.65, 0.72, 0.45, '#ff4a4aaa');
  },
  guardPost: (i) => {
    i.box(-0.9, 0, -0.6, 1.8, 0.95, 1.1, '#2b3a4d', '#1c2836', '#111a25');
    i.box(-1, 0.95, -0.7, 2, 0.1, 1.3, '#c9a24e', '#8a6420', '#6b4c16');
    i.poly('#4bd2e6', [-0.7, 0.25, 0.51], [0.7, 0.25, 0.51], [0.7, 0.32, 0.51], [-0.7, 0.32, 0.51]);
    i.box(-0.6, 1.05, -0.35, 0.8, 0.55, 0.1, '#222', '#46c7dc', '#1a2733');
    i.drum(0.6, 1.05, 1.35, 0, 0.14, 0.12, ['#701018', '#ff6a6a'], '#ff8a80');
    i.glow(0.6, 1.3, 0, 0.7, '#ff4a4a77');
  },
  metalDetector: (i) => {
    i.box(-0.95, 0, -0.35, 0.3, 2.1, 0.7, '#cfd6dd', '#8d98a4', '#5b6570');
    i.box(0.65, 0, -0.35, 0.3, 2.1, 0.7, '#cfd6dd', '#8d98a4', '#5b6570');
    i.box(-0.95, 2.1, -0.35, 1.9, 0.35, 0.7, '#dfe5ea', '#6b7681', '#4b545e');
    i.poly('#53f0a0', [-0.5, 2.2, 0.36], [0.5, 2.2, 0.36], [0.5, 2.32, 0.36], [-0.5, 2.32, 0.36]);
    i.glow(0, 2.25, 0.36, 0.8, '#53f0a066');
  },
};

export function buildingThumb(kind: BuildingKind, w = 84, h = 58): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const k = h / 58;
  const c = surface(canvas, w, h);
  c.scale(k, k);
  const cx = w / k / 2;
  const tall = kind === 'camera' || kind === 'metalDetector' || kind === 'slots' || kind === 'bar' || kind === 'neonSign' || kind === 'statue' || kind === 'chandelier';
  const i = new Iso(c, cx, tall ? 48 : kind === 'palm' ? 47 : 41, tall ? 16 : kind === 'palm' ? 20 : 17.5);
  if (kind !== 'chandelier') i.disc(0, -0.05, 0, 1.6, 'rgba(0,0,0,.35)');
  DRAW[kind](i);
  return canvas;
}

const hash = (n: number, k: number): number => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
const SKIN = ['#f1c9a5', '#dca878', '#b77d50', '#8a5836', '#5f3a24'];
const HAIR = ['#1b1410', '#3a2417', '#6b4423', '#b08a4e', '#8c8c90', '#7a2a1c'];

/** Bust portrait seeded by the agent's look. */
export function portrait(a: Agent, size = 52): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const c = surface(canvas, size, size);
  c.scale(size / 52, size / 52);
  const r = (k: number): number => hash((a.look % 100_003) + 1, k);
  const bg = c.createLinearGradient(0, 0, 0, 52);
  const hostile = a.type === 'intruder' && !a.disguised;
  bg.addColorStop(0, hostile ? '#4a1218' : '#2c3442'); bg.addColorStop(1, '#0c1119');
  c.fillStyle = bg; c.fillRect(0, 0, 52, 52);
  const skin = SKIN[Math.floor(r(1) * SKIN.length)];
  const hair = HAIR[Math.floor(r(2) * HAIR.length)];
  const long = r(3) > 0.5;
  if (long && !hostile) { c.fillStyle = hair; c.beginPath(); c.ellipse(26, 24, 12.500, 15, 0, 0, 7); c.fill(); }
  const suit = a.type === 'staff'
    ? { dealer: '#e9e4d8', waitress: '#16181f', pitBoss: '#20222b', cashier: '#e9e4d8', courier: '#2f4257', technician: '#a2622a', guard: '#141a24' }[a.role]
    : hostile ? '#15181d' : ['#22252f', '#4a2030', '#24424f', '#5a4a2e', '#38304f'][Math.floor(r(4) * 5)];
  c.fillStyle = suit;
  c.beginPath(); c.moveTo(6, 52); c.quadraticCurveTo(7, 37, 20, 35); c.lineTo(32, 35); c.quadraticCurveTo(45, 37, 46, 52); c.closePath(); c.fill();
  if (a.type === 'staff' && (a.role === 'dealer' || a.role === 'cashier')) { c.fillStyle = '#7a1a28'; c.fillRect(12, 40, 9, 12); c.fillRect(31, 40, 9, 12); }
  c.fillStyle = skin; c.fillRect(22, 28, 8, 10);
  c.fillStyle = '#f4f0e6'; c.beginPath(); c.moveTo(20, 35); c.lineTo(26, 45); c.lineTo(32, 35); c.lineTo(26, 38); c.closePath(); c.fill();
  c.fillStyle = '#b8902f'; c.beginPath(); c.moveTo(26, 39.500); c.lineTo(23, 37.500); c.lineTo(23, 41.500); c.lineTo(29, 37.500); c.lineTo(29, 41.500); c.closePath(); c.fill();
  c.fillStyle = skin; c.beginPath(); c.ellipse(26, 21, 8.800, 10.800, 0, 0, 7); c.fill();
  if (hostile) {
    c.fillStyle = '#17191e'; c.beginPath(); c.ellipse(26, 20, 10, 12.500, 0, 0, 7); c.fill();
    c.fillStyle = skin; c.fillRect(18.500, 17, 15, 5);
  } else {
    c.fillStyle = hair; c.beginPath(); c.ellipse(26, 15, 9.800, 7.200, 0, Math.PI, 7); c.quadraticCurveTo(28, 13, 16.200, 17); c.fill();
    c.strokeStyle = '#7a3a34'; c.lineWidth = 1.2; c.beginPath(); c.arc(26, 25, 3, 0.3, 2.800); c.stroke();
  }
  c.fillStyle = '#171310'; c.beginPath(); c.arc(22.500, 20, 1.200, 0, 7); c.arc(29.500, 20, 1.200, 0, 7); c.fill();
  if (a.type === 'patron' && (a.exposed || r(6) > 0.82)) { c.fillStyle = '#4a3a2a'; c.fillRect(13, 11.500, 26, 2.600); c.beginPath(); c.roundRect(18, 4, 16, 8, 3); c.fill(); }
  if (a.type === 'staff' && a.role === 'guard') { c.fillStyle = '#141a24'; c.beginPath(); c.roundRect(16, 6, 20, 7, 3); c.fill(); c.fillRect(15, 12, 22, 2.500); c.fillStyle = '#d8b45a'; c.fillRect(24.500, 8, 3, 3); }
  return canvas;
}
