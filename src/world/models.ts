import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import type { BuildingKind } from '../core/types';
import { Rng } from '../core/rng';
import { Builder, chamferBox, ellipseShape, halfMoon, Layer, roundRect, surf, type Surface } from './geo';
import type { Splat } from './lightfield';
import { ropeLine } from './shell';
import { S } from './surfaces';

export type Level = 1 | 2 | 3;
export interface Model { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; light: Splat[] }

/** Table-top heights, shared with the card and chip animator. */
export const TABLE_Y = 0.94;
/** Stool cushion height for each kind patrons sit at. Kinds not listed are played standing. */
export const SEAT_Y: Partial<Record<BuildingKind, number>> = { slots: 0.6, blackjack: 0.62, poker: 0.55, baccarat: 0.55, bar: 0.78, lounge: 0.44 };
/** Rotor centre of the roulette wheel in table space. */
export const WHEEL = { x: -1.12, y: 0.98, z: 0, r: 0.36 };
export const REEL = { y: 1.215, z: -0.16, w: 0.64, h: 0.44, tilt: -0.24 };
export const FOUNTAIN_TIERS = (l: Level): { r: number; y: number; fall: number }[] =>
  l === 1 ? [{ r: 0.78, y: 1.22, fall: 0.8 }, { r: 0.42, y: 1.78, fall: 0.56 }]
    : [{ r: 0.92, y: 1.2, fall: 0.78 }, { r: 0.6, y: 1.8, fall: 0.6 }, { r: 0.32, y: 2.28, fall: 0.48 }];

const TIER_FELT: Record<Level, string> = { 1: '#0c6a3a', 2: '#0b4a72', 3: '#6e0f2c' };
const pick = <T>(l: Level, a: T, b: T, c: T): T => (l === 1 ? a : l === 2 ? b : c);
const light = (r: number, col: [number, number, number], k = 1, x = 0, z = 0): Splat => ({ x, z, rx: r, rz: r, r: col[0] * k * 0.55, g: col[1] * k * 0.55, b: col[2] * k * 0.55 });
const shade = (w: number, d: number, ao = 1.1): Splat => ({ x: 0, z: 0, rx: w / 2 + 0.25, rz: d / 2 + 0.25, ao, shape: 1 });
const AMBER: [number, number, number] = [1.5, 0.95, 0.42];
const PINK: [number, number, number] = [1.5, 0.3, 1.0];
const TEAL: [number, number, number] = [0.2, 0.9, 1.25];

/** Flat shape carrying artwork stretched over a w x d rectangle. */
function printed(b: Builder, s: Surface, shape: THREE.Shape, y: number, w: number, d: number, oz = 0): void {
  const g = new THREE.ShapeGeometry(shape, 32);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, THREE.MathUtils.clamp(p.getX(i) / w + 0.5, 0, 1), THREE.MathUtils.clamp((p.getY(i) - oz) / d + 0.5, 0, 1));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  b.add(g, s);
}

const outline = (shape: THREE.Shape, n: number, grow = 0): [number, number, number][] =>
  shape.getSpacedPoints(n).slice(0, -1).map((p) => { const l = Math.hypot(p.x, p.y) || 1; return [p.x + (p.x / l) * grow, 0, -(p.y + (p.y / l) * grow)]; });

/** Upholstered dining-height or bar-height chair, sitter faces +z. */
function chair(b: Builder, h: number, l: Level, style: 'wood' | 'stool' = 'wood'): void {
  const hide = pick(l, S.leatherPlain, S.leatherRed, S.leatherRed);
  const metal = pick(l, S.chrome, S.brass, S.gold);
  if (style === 'stool') {
    b.lathe(metal, [[0.2, 0], [0.2, 0.02], [0.05, 0.05], [0.03, 0.09], [0.03, h - 0.08]], 0, 0, 0, 14).torus(metal, 0.15, 0.012, 0, 0.24, 0, 16);
    b.lathe(hide, [[0, h - 0.09], [0.18, h - 0.09], [0.205, h - 0.05], [0.19, h - 0.005], [0, h + 0.005]], 0, 0, 0, 16);
    b.add(new THREE.CylinderGeometry(0.21, 0.2, 0.24, 14, 1, true, Math.PI * 0.62, Math.PI * 0.76).translate(0, h + 0.2, 0), hide);
    b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.24, 14, 1, true, Math.PI * 0.62, Math.PI * 0.76).scale(-1, 1, 1).translate(0, h + 0.2, 0), S.leatherBlack);
    b.add(new THREE.TorusGeometry(0.208, 0.016, 6, 14, Math.PI * 0.76).rotateX(-Math.PI / 2).rotateY(Math.PI * 0.12).translate(0, h + 0.32, 0), metal);
    return;
  }
  const leg = pick(l, S.ebony, S.ebony, S.gold);
  for (const x of [-1, 1]) for (const z of [-1, 1]) b.rod(leg, [x * 0.2, 0, z * 0.19 - (z < 0 ? 0.05 : 0)], [x * 0.17, h - 0.08, z * 0.16], 0.018, 6);
  if (h > 0.5) b.rod(leg, [-0.18, h * 0.36, 0.17], [0.18, h * 0.36, 0.17], 0.012, 6).rod(leg, [-0.18, h * 0.36, -0.2], [0.18, h * 0.36, -0.2], 0.012, 6);
  b.box(leg, 0.42, 0.05, 0.4, 0, h - 0.11, 0, 0.015).box(hide, 0.42, 0.09, 0.4, 0, h - 0.07, 0, 0.035);
  b.at(0, h, -0.19, () => {
    b.box(hide, 0.42, 0.42, 0.07, 0, 0.06, 0, 0.03).box(leg, 0.44, 0.035, 0.05, 0, 0.47, 0, 0.012);
    b.box(leg, 0.03, 0.5, 0.045, -0.215, -0.02, 0, 0.01).box(leg, 0.03, 0.5, 0.045, 0.215, -0.02, 0, 0.01);
    if (l === 3) b.sphere(S.gold, 0.03, 0, 0.53, 0, 1, 8);
  }, 0, -0.1);
}

function chairsAtSeats(b: Builder, kind: BuildingKind, l: Level, style: 'wood' | 'stool' = 'wood'): void {
  for (const s of CATALOG[kind].seats) b.at(s.x, 0, s.z, () => chair(b, SEAT_Y[kind]!, l, style), s.face);
}

function slots(l: Level): Model {
  const b = new Builder();
  const glow = [[S.neonPink, S.neonTeal, S.neonPink, S.neonViolet], [S.neonAmber, S.neonPink, S.neonTeal, S.neonPink], [S.neonPink, S.neonAmber, S.neonViolet, S.neonTeal]][l - 1];
  const trim = pick(l, S.chrome, S.brass, S.gold);
  const shell = pick(l, S.blackGloss, surf('#1c0b26', 0.16, 0.3), surf('#3a0610', 0.14, 0.35));
  b.box(S.ebony, 3.9, 0.1, 0.92, 0, 0, -0.42, 0.02).box(trim, 3.92, 0.02, 0.94, 0, 0.1, -0.42);
  [-1.5, -0.5, 0.5, 1.5].forEach((x, i) => {
    const neon = glow[i];
    b.at(x, 0.11, 0, () => {
      b.box(shell, 0.84, 0.74, 0.66, 0, 0, -0.42, 0.04);
      b.quad(surf('#fff', 0.2, 0, { art: `belly${((i + l) % 4) as 0}`, emis: 0.95 }), 0.62, 0.5, 0, 0.37, -0.085);
      for (const s of [-1, 1]) b.box(trim, 0.03, 0.6, 0.03, s * 0.34, 0.07, -0.085).box(neon, 0.022, 1.62, 0.022, s * 0.418, 0.06, -0.1);
      b.at(0, 0.76, -0.03, () => {
        b.box(shell, 0.82, 0.07, 0.38, 0, 0, 0, 0.025).box(trim, 0.84, 0.025, 0.03, 0, 0.02, 0.19, 0.01);
        b.quad(surf('#fff', 0.3, 0, { art: 'buttons', emis: 1.1 }), 0.6, 0.15, 0, 0.073, 0.09, true);
        b.cyl(trim, 0.045, 0.045, 0.02, 0.33, 0.07, 0.08, 12).cyl(S.neonRed, 0.034, 0.034, 0.03, 0.33, 0.08, 0.08, 12);
      }, 0, 0.12);
      // Screen housing, tilted back to match the animated reels.
      b.at(0, REEL.y - 0.11, REEL.z - 0.03, () => {
        b.box(shell, 0.84, 0.66, 0.42, 0, -0.33, -0.2, 0.05);
        b.box(trim, 0.74, 0.03, 0.03, 0, 0.235, 0.012, 0.01).box(trim, 0.74, 0.03, 0.03, 0, -0.265, 0.012, 0.01).box(trim, 0.03, 0.5, 0.03, -0.355, -0.25, 0.012, 0.01).box(trim, 0.03, 0.5, 0.03, 0.355, -0.25, 0.012, 0.01);
      }, 0, REEL.tilt);
      b.box(shell, 0.84, 0.42, 0.4, 0, 1.42, -0.5, 0.05).box(trim, 0.86, 0.025, 0.42, 0, 1.42, -0.5, 0.01);
      b.quad(surf('#fff', 0.2, 0, { art: `marquee${((i * 3 + l) % 4) as 0}`, emis: 1.55 }), 0.72, 0.3, 0, 1.63, -0.295);
      // Rounded crown with a candle light on top.
      b.add(new THREE.CylinderGeometry(0.42, 0.42, 0.38, 20, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).scale(1, 0.42, 1).translate(0, 1.84, -0.5), shell);
      b.add(new THREE.TorusGeometry(0.415, 0.018, 6, 20, Math.PI).scale(1, 0.42, 1).translate(0, 1.84, -0.3), neon);
      b.cyl(trim, 0.035, 0.035, 0.05, 0, 2.0, -0.5, 10).cyl(S.lampShade, 0.03, 0.03, 0.08, 0, 2.05, -0.5, 10);
      b.box(S.blackMetal, 0.7, 1.7, 0.02, 0, 0.1, -0.76);
      if (l > 1) for (const s of [-1, 1]) b.box(trim, 0.05, 1.78, 0.05, s * 0.44, 0, -0.11, 0.015);
    });
    b.at(x, 0, 0.62, () => chair(b, SEAT_Y.slots!, l, 'stool'), Math.PI);
  });
  if (l === 2) {
    b.box(S.brass, 0.06, 0.4, 0.06, -1.2, 2.05, -0.5).box(S.brass, 0.06, 0.4, 0.06, 1.2, 2.05, -0.5);
    sign(b, 'neonJackpot', 0, 2.72, -0.5, 2.7, 0.9, S.neonPink);
  }
  if (l === 3) {
    for (const s of [-1, 1]) {
      b.box(S.gold, 0.14, 2.7, 0.3, s * 1.97, 0, -0.45, 0.04);
      for (let k = 0; k < 9; k++) b.sphere(S.bulb, 0.03, s * 1.97, 0.3 + k * 0.27, -0.28, 1, 6);
    }
    const arch = (r: number, t: number, m: Surface, z: number): void => { b.add(new THREE.TorusGeometry(r, t, 8, 40, Math.PI).scale(1, 0.42, 1).translate(0, 2.55, z), m); };
    arch(1.95, 0.09, S.gold, -0.5); arch(1.76, 0.03, S.neonPink, -0.38); arch(1.66, 0.025, S.neonAmber, -0.38);
    b.box(S.gold, 4.0, 0.1, 0.34, 0, 2.5, -0.5, 0.03);
    sign(b, 'neonRoyal', 0, 2.93, -0.5, 2.5, 0.83, S.neonAmber);
    for (let k = 0; k < 13; k++) { const a = (k / 12) * Math.PI; b.sphere(S.bulb, 0.032, Math.cos(a) * 1.95, 2.55 + Math.sin(a) * 0.82, -0.4, 1, 6); }
  }
  return { solid: b.build(), glass: null, light: [shade(4, 1.2), light(3.2, PINK, 0.55 + l * 0.2, -0.8, 0.8), light(3.2, l === 2 ? AMBER : TEAL, 0.5 + l * 0.18, 1, 0.8)] };
}

/** Double-sided neon lettering on a dark panel. */
function sign(b: Builder, art: 'neonJackpot' | 'neonRoyal' | 'neonBar' | 'neonBlackjack' | 'neonVip', x: number, y: number, z: number, w: number, h: number, edge: Surface): void {
  b.box(S.blackGloss, w * 0.94, h * 0.78, 0.07, x, y - h * 0.39, z, 0.03);
  const s = surf('#fff', 0.4, 0, { art, layer: Layer.neon, emis: 2.5 });
  b.quad(s, w, h, x, y, z + 0.055);
  b.at(x, y, z - 0.055, () => b.quad(s, w, h), Math.PI);
  b.box(edge, w * 0.94, 0.02, 0.02, x, y - h * 0.4, z).box(edge, w * 0.94, 0.02, 0.02, x, y + h * 0.4, z);
}

/** Padded rail, wood apron and printed felt for any table outline. */
function tableTop(b: Builder, l: Level, shape: THREE.Shape, art: Surface['art'], w: number, d: number, oz: number, rail: boolean): void {
  const wood = pick(l, S.mahogany, S.mahogany, S.ebony);
  const trim = pick(l, S.brass, S.brass, S.gold);
  b.slab(wood, shape, TABLE_Y - 0.14, 0.12, 0.03);
  printed(b, surf(TIER_FELT[l], 0.95, 0, { art }), shape, TABLE_Y + 0.004, w, d, oz);
  if (rail) {
    b.tube(pick(l, S.leatherBlack, S.leatherPlain, S.leatherPlain), outline(shape, 56, 0.015).map(([x, , z]) => [x, TABLE_Y + 0.005, z]), 0.055, 112, 8, true);
    b.tube(trim, outline(shape, 56, 0.035).map(([x, , z]) => [x, TABLE_Y - 0.075, z]), 0.014, 112, 6, true);
  }
  if (l > 1) for (let i = 0; i < 6; i++) { const [x, , z] = outline(shape, 6, -0.13)[i] ?? [0, 0, 0]; b.cyl(trim, 0.036, 0.036, 0.012, x, TABLE_Y + 0.002, z, 12).cyl(S.blackGloss, 0.028, 0.028, 0.013, x, TABLE_Y + 0.003, z, 12); }
  if (l === 3) b.tube(S.neonAmber, outline(shape, 48, -0.05).map(([x, , z]) => [x, TABLE_Y - 0.16, z]), 0.012, 96, 5, true);
}

function pedestal(b: Builder, l: Level, x: number, sx: number, sz: number): void {
  const wood = pick(l, S.mahogany, S.mahogany, S.ebony);
  const trim = pick(l, S.brass, S.brass, S.gold);
  const g = (pts: [number, number][], s: Surface): void => { b.add(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 28).scale(sx, 1, sz).translate(x, 0, 0), s); };
  g([[1.0, 0], [1.0, 0.07], [0.94, 0.1]], trim);
  g([[0.92, 0.09], [0.86, 0.16], [0.7, 0.3], [0.68, 0.56], [0.86, 0.76], [1.05, TABLE_Y - 0.13]], wood);
  g([[0.71, 0.42], [0.73, 0.44], [0.71, 0.46]], trim);
}

const CHIP_COLORS = ['#c41e34', '#1d56b8', '#1a1a1e', '#1d8a48', '#e6dfd0', '#7a2aa8'];

/** Dealer's chip float: rows of racked chips in a brass tray. */
function chipTray(b: Builder, x: number, z: number, w: number, l: Level): void {
  b.box(pick(l, S.chrome, S.brass, S.gold), w, 0.025, 0.17, x, TABLE_Y, z, 0.008).box(S.blackMetal, w - 0.02, 0.012, 0.15, x, TABLE_Y + 0.018, z);
  const n = Math.floor((w - 0.04) / 0.05);
  for (let i = 0; i < n; i++) b.at(x - w / 2 + 0.045 + i * 0.05, TABLE_Y + 0.04, z, () => b.cyl(surf(CHIP_COLORS[i % 6], 0.45), 0.021, 0.021, 0.13, 0, -0.065, 0, 8), 0, Math.PI / 2);
}

function shoe(b: Builder, x: number, z: number, ry: number): void {
  b.at(x, TABLE_Y, z, () => b.box(S.blackGloss, 0.13, 0.12, 0.24, 0, 0, 0, 0.02).box(S.white, 0.1, 0.08, 0.02, 0, 0.02, 0.12).box(S.neonRed, 0.02, 0.01, 0.02, 0, 0.12, -0.06), ry);
}

function placard(b: Builder, x: number, z: number): void {
  b.at(x, TABLE_Y, z, () => b.box(S.gold, 0.16, 0.11, 0.012, 0, 0.01, 0).box(S.blackGloss, 0.14, 0.09, 0.014, 0, 0.02, 0).box(S.lampShade, 0.09, 0.025, 0.016, 0, 0.055, 0), 0, -0.3);
}

const BJ = halfMoon(0.98, 1.1, 0.52);

function blackjack(l: Level): Model {
  const b = new Builder();
  // Print is centred on the table's bounding box.
  tableTop(b, l, BJ, 'feltBlackjack', 1.98, 1.24, -0.09, true);
  b.at(0, 0, 0.02, () => pedestal(b, l, 0, 0.62, 0.4));
  b.box(pick(l, S.mahogany, S.mahogany, S.ebony), 1.86, 0.1, 0.09, 0, TABLE_Y - 0.05, -0.49, 0.03);
  chipTray(b, 0, -0.38, 0.62, l);
  shoe(b, 0.66, -0.3, -0.5);
  b.box(S.blackGloss, 0.14, 0.05, 0.18, -0.68, TABLE_Y, -0.3, 0.012).box(surf('#7a1022', 0.6), 0.1, 0.06, 0.14, -0.68, TABLE_Y + 0.01, -0.3);
  placard(b, -0.42, -0.16);
  chairsAtSeats(b, 'blackjack', l);
  if (l > 1) b.at(0, 0, -1.3, () => {
    b.cyl(S.brass, 0.13, 0.13, 0.03, 0, 0, 0, 16).cyl(S.brass, 0.02, 0.02, 2.0, 0.0, 0, 0, 8);
    if (l === 2) sign(b, 'neonBlackjack', 0, 2.15, 0, 1.1, 0.37, S.neonTeal); else sign(b, 'neonVip', 0, 2.2, 0, 1.1, 0.55, S.neonAmber);
  });
  return { solid: b.build(), glass: null, light: [shade(2.1, 1.5), light(2.7, AMBER, 0.45 + l * 0.15)] };
}

function roulette(l: Level): Model {
  const b = new Builder();
  const wood = pick(l, S.mahogany, S.mahogany, S.ebony);
  const trim = pick(l, S.brass, S.brass, S.gold);
  const top = roundRect(3.3, 1.42, 0.28);
  b.slab(wood, top, TABLE_Y - 0.14, 0.12, 0.03);
  b.tube(pick(l, S.leatherBlack, S.leatherPlain, S.leatherPlain), outline(top, 64, 0.01).map(([x, , z]) => [x, TABLE_Y, z]), 0.05, 128, 8, true);
  b.tube(trim, outline(top, 64, 0.03).map(([x, , z]) => [x, TABLE_Y - 0.075, z]), 0.014, 128, 6, true);
  const g = new THREE.PlaneGeometry(2.1, 1.05).rotateX(-Math.PI / 2).translate(0.46, TABLE_Y + 0.004, 0.02);
  b.add(new THREE.PlaneGeometry(3.12, 1.24).rotateX(-Math.PI / 2).translate(0, TABLE_Y, 0), { ...S.feltGreen, color: TIER_FELT[l] });
  b.add(g, surf(TIER_FELT[l], 0.95, 0, { art: 'feltRoulette' }));
  // Bowl. The rotor and ball are animated separately.
  b.lathe(wood, [[0.36, TABLE_Y], [0.5, TABLE_Y], [0.53, TABLE_Y + 0.05], [0.53, TABLE_Y + 0.12], [0.5, TABLE_Y + 0.135], [0.42, TABLE_Y + 0.07], [0.37, TABLE_Y + 0.035]], WHEEL.x, 0, WHEEL.z, 44);
  b.torus(trim, 0.515, 0.014, WHEEL.x, TABLE_Y + 0.13, WHEEL.z, 44);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; b.at(WHEEL.x + Math.sin(a) * 0.45, TABLE_Y + 0.1, WHEEL.z + Math.cos(a) * 0.45, () => b.box(trim, 0.02, 0.012, 0.05), a, 0.5); }
  b.at(0, 0, 0, () => { pedestal(b, l, -0.85, 0.42, 0.42); pedestal(b, l, 0.85, 0.42, 0.42); });
  chipTray(b, -0.35, -0.55, 0.5, l);
  placard(b, 1.42, -0.45);
  // Result tower by the croupier.
  b.at(-1.55, 0, -0.62, () => {
    b.cyl(trim, 0.025, 0.025, 0.75, 0, TABLE_Y, 0, 10).box(S.blackGloss, 0.36, pick(l, 0.5, 0.62, 0.8), 0.06, 0, TABLE_Y + 0.7, 0, 0.02);
    const n = pick(l, 5, 7, 9);
    for (let i = 0; i < n; i++) b.box(i % 3 === 0 ? S.neonRed : i % 3 === 1 ? S.lampShade : S.neonTeal, 0.12, 0.04, 0.012, i % 2 ? 0.07 : -0.07, TABLE_Y + 0.76 + i * 0.075, 0.033);
  }, 0.5);
  if (l === 3) {
    b.tube(S.neonAmber, outline(top, 48, -0.05).map(([x, , z]) => [x, TABLE_Y - 0.16, z]), 0.012, 96, 5, true);
    for (const x of [-1.7, 1.7]) b.lathe(S.gold, [[0.12, 0], [0.12, 0.05], [0.04, 0.1], [0.05, 0.5], [0.03, TABLE_Y - 0.1]], x * 0.88, 0, 0.5, 12);
  }
  return { solid: b.build(), glass: null, light: [shade(3.3, 1.4), light(3.1, AMBER, 0.5 + l * 0.15)] };
}

function ovalGame(l: Level, kind: 'poker' | 'baccarat'): Model {
  const b = new Builder();
  const shape = ellipseShape(1.34, 0.76);
  tableTop(b, l, shape, kind === 'poker' ? 'feltPoker' : 'feltBaccarat', 2.68, 1.52, 0, true);
  if (kind === 'poker') { pedestal(b, l, -0.55, 0.34, 0.36); pedestal(b, l, 0.55, 0.34, 0.36); b.box(S.mahoganyDark, 1.1, 0.12, 0.1, 0, 0.16, 0, 0.03); } else {
    for (const a of [-0.8, 0.8]) for (const z of [-0.36, 0.36]) b.lathe(pick(l, S.goldLeaf, S.goldLeaf, S.gold), [[0.1, 0], [0.11, 0.05], [0.05, 0.12], [0.09, 0.3], [0.05, 0.55], [0.12, TABLE_Y - 0.12]], a, 0, z, 14);
    b.box(S.goldLeaf, 1.7, 0.05, 0.05, 0, 0.18, 0, 0.015).box(S.blackMarble, 1.2, 0.04, 0.5, 0, 0.02, 0, 0.01);
  }
  chipTray(b, 0, -0.55, 0.7, l);
  shoe(b, 0.6, -0.42, -0.6);
  if (kind === 'baccarat') b.box(S.gold, 0.32, 0.03, 0.2, -0.6, TABLE_Y, -0.42, 0.01).box(S.blackGloss, 0.28, 0.034, 0.16, -0.6, TABLE_Y, -0.42);
  chairsAtSeats(b, kind, kind === 'baccarat' ? (Math.max(2, l) as Level) : l);
  if (l > 1) for (const s of [-1, 1]) b.at(s * 1.72, 0, -1.2, () => {
    b.cyl(S.brass, 0.13, 0.13, 0.03, 0, 0, 0, 14).cyl(S.brass, 0.018, 0.018, 1.5, 0, 0, 0, 8).lathe(S.lampShade, [[0.17, 1.42], [0.1, 1.68]], 0, 0, 0, 16);
  });
  if (l === 3) { b.at(0, 0, -1.38, () => { b.cyl(S.gold, 0.02, 0.02, 2.0, -0.4, 0, 0, 8).cyl(S.gold, 0.02, 0.02, 2.0, 0.4, 0, 0, 8); sign(b, 'neonVip', 0, 2.2, 0, 1.1, 0.55, S.neonAmber); }); }
  return { solid: b.build(), glass: null, light: [shade(2.7, 1.5), light(3.1, AMBER, 0.55 + l * 0.17)] };
}

function cashier(l: Level): Model {
  const b = new Builder();
  const glass = new Builder();
  const trim = pick(l, S.brass, S.brass, S.gold);
  b.box(S.mahogany, 5.9, 0.06, 2.8, 0, 0, -0.05, 0.02).box(S.blackMarble, 5.94, 0.14, 0.12, 0, 0, 0.94, 0.02);
  // Counter with panels.
  b.box(S.mahogany, 5.9, 0.98, 0.42, 0, 0.06, 0.7, 0.02).box(l === 3 ? S.blackMarble : S.counter, 6.0, 0.07, 0.62, 0, 1.03, 0.7, 0.025);
  for (let i = 0; i < 6; i++) {
    const x = -2.45 + i * 0.98;
    b.box(S.mahoganyDark, 0.8, 0.66, 0.03, x, 0.2, 0.915, 0.02);
    for (const [w, h, dx, dy] of [[0.7, 0.025, 0, 0.27], [0.7, 0.025, 0, 0.78], [0.025, 0.53, -0.34, 0.27], [0.025, 0.53, 0.34, 0.27]]) b.box(trim, w, h, 0.02, x + dx, dy, 0.935);
  }
  // Side and back walls of the booth.
  for (const s of [-1, 1]) {
    b.box(S.mahogany, 0.1, 1.05, 1.9, s * 2.9, 0.06, -0.4, 0.02);
    for (let k = 0; k < 13; k++) b.rod(trim, [s * 2.9, 1.1, -1.25 + k * 0.15], [s * 2.9, pick(l, 2.47, 2.67, 2.82), -1.25 + k * 0.15], 0.015, 5);
  }
  b.box(S.mahogany, 5.9, 1.9, 0.1, 0, 0.06, -1.4, 0.02).box(trim, 5.96, 0.05, 0.14, 0, 1.95, -1.4, 0.015);
  // Cage front: heavy posts, arched grilles and a scrolled crown.
  const top = pick(l, 2.75, 2.95, 3.1);
  for (const x of [-2.9, -0.9, 0.9, 2.9]) {
    b.box(trim, 0.17, 0.2, 0.17, x, 1.1, 0.7, 0.03).lathe(trim, [[0.075, 1.3], [0.06, 1.4], [0.06, top - 0.2], [0.11, top - 0.1], [0.12, top]], x, 0, 0.7, 16);
    b.box(trim, 0.26, 0.08, 0.26, x, top, 0.7, 0.02).lathe(trim, [[0.09, 0], [0.04, 0.06], [0.11, 0.18], [0.09, 0.26], [0.02, 0.34], [0.02, 0.42], [0, 0.44]], x, top + 0.08, 0.7, 14);
  }
  b.box(S.mahogany, 5.9, 0.16, 0.2, 0, top - 0.28, 0.7, 0.03).box(trim, 5.9, 0.05, 0.26, 0, top - 0.12, 0.7, 0.02).box(trim, 5.9, 0.03, 0.24, 0, top - 0.32, 0.7, 0.01);
  for (const s of [-1, 1]) {
    b.box(S.mahogany, 0.2, 0.16, 2.1, s * 2.9, top - 0.28, -0.4, 0.03).box(trim, 0.26, 0.05, 2.1, s * 2.9, top - 0.12, -0.4, 0.02);
    b.box(trim, 0.17, top - 0.2, 0.17, s * 2.9, 0.06, -1.35, 0.03);
  }
  const scroll = (x: number, y: number, r: number, s: number): void => {
    b.tube(trim, Array.from({ length: 15 }, (_, i): [number, number, number] => { const a = i * 0.62, k = r * (1 - i / 17); return [x + s * (Math.cos(a) * k), y + Math.sin(a) * k, 0.7]; }), 0.016, 34, 5);
  };
  for (const x of [-1.9, 0, 1.9]) {
    const w = 0.86, spring = 1.62;
    for (let k = 0; k < 13; k++) {
      const o = -w + (k / 12) * w * 2;
      const open = Math.abs(o) < 0.42;
      b.rod(trim, [x + o, open ? spring + Math.sqrt(0.1764 - o * o) * 0.8 : 1.1, 0.7], [x + o, top - 0.3, 0.7], 0.017, 6);
    }
    b.add(new THREE.TorusGeometry(0.42, 0.034, 8, 22, Math.PI).scale(1, 0.8, 1).translate(x, spring, 0.7), trim);
    for (const s of [-1, 1]) { b.box(trim, 0.055, spring - 1.1, 0.055, x + s * 0.42, 1.1, 0.7, 0.01); scroll(x + s * 0.24, top + 0.13, 0.13, s); scroll(x + s * 0.55, top + 0.1, 0.1, -s); }
    b.box(trim, w * 2, 0.035, 0.05, x, 1.36, 0.69).box(S.blackGloss, 0.34, 0.26, 0.05, x + 0.62, 1.12, 0.35, 0.015).box(S.neonTeal, 0.28, 0.18, 0.01, x + 0.62, 1.16, 0.322).box(trim, 0.5, 0.025, 0.26, x, 1.1, 0.74, 0.01);
    for (let k = 0; k < 4; k++) b.cyl(surf(CHIP_COLORS[k], 0.4), 0.03, 0.03, 0.05 + (k % 3) * 0.03, x - 0.66 + k * 0.07, 1.1, 0.55, 10);
    b.box(S.lampShade, 0.7, 0.035, 0.09, x, top - 0.36, 0.58);
    if (l > 1) glass.quad(surf('#bfe4ff', 0.05, 0.1), 1.6, 1.2, x, 1.75, 0.75);
  }
  // Velvet ropes between the queues.
  for (const x of [-1, 1]) {
    for (const z of [1.1, 1.92]) b.lathe(S.gold, [[0.17, 0], [0.17, 0.025], [0.05, 0.05], [0.028, 0.08], [0.028, 0.86], [0.045, 0.88], [0.05, 0.93], [0, 0.99]], x, 0, z, 14);
    b.tube(S.velvetRed, Array.from({ length: 7 }, (_, k): [number, number, number] => [x, 0.84 - Math.sin((k / 6) * Math.PI) * 0.22, 1.1 + (k / 6) * 0.82]), 0.03, 14, 7);
  }
  // Pediment sign.
  const crown = new THREE.Shape();
  crown.moveTo(-1.45, 0); crown.lineTo(1.45, 0); crown.lineTo(1.45, 0.34); crown.quadraticCurveTo(0.8, 0.42, 0, 0.78); crown.quadraticCurveTo(-0.8, 0.42, -1.45, 0.34); crown.closePath();
  b.add(new THREE.ExtrudeGeometry(crown, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }).translate(0, top, 0.72), trim);
  b.box(S.blackGloss, 2.6, 0.38, 0.05, 0, top + 0.02, 0.86, 0.02).quad(surf('#fff', 0.4, 0, { art: 'signCashier', emis: 1.6 }), 2.5, 0.34, 0, top + 0.21, 0.892);
  // Back office: safes, pigeonholes and cash.
  for (const [x, h] of [[-2.35, 1.1], [-1.65, 0.8], [2.3, 1.15]]) b.box(S.gunmetal, 0.62, h, 0.5, x, 0.06, -1.05, 0.03).cyl(S.chrome, 0.02, 0.02, 0.01, x, 0.5, -0.8, 6).at(x, h * 0.6, -0.79, () => b.torus(S.chrome, 0.08, 0.012, 0, 0, 0, 14, false).box(S.brass, 0.05, 0.05, 0.03), 0);
  b.box(S.mahoganyDark, 2.6, 1.25, 0.36, 0.35, 0.06, -1.14, 0.02);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
    b.box(S.blackMetal, 0.28, 0.24, 0.02, -0.78 + x * 0.32, 0.14 + y * 0.29, -0.955);
    if ((x * 5 + y * 3) % 7 < 4) b.box((x + y) % 3 ? S.white : surf('#cfd8b4', 0.8, 0, { layer: Layer.cash, scale: 1.6 }), 0.22, 0.1 + (x % 3) * 0.03, 0.04, -0.78 + x * 0.32, 0.15 + y * 0.29, -0.945);
  }
  if (l > 1) for (const s of [-1, 1]) b.box(S.neonAmber, 0.03, 1.1, 0.03, s * 2.97, 1.15, 0.77);
  if (l === 3) {
    b.quad(surf('#fff', 0.4, 0, { art: 'crest', layer: Layer.neon, emis: 1.8 }), 0.5, 0.5, 0, top + 0.98, 0.8).box(S.neonPink, 5.9, 0.03, 0.03, 0, top - 0.2, 0.83);
  }
  return { solid: b.build(), glass: l > 1 ? glass.build() : null, light: [shade(6, 2.9), light(3.4, AMBER, 0.55 + l * 0.1, -1.5, 0.5), light(3.4, AMBER, 0.55 + l * 0.1, 1.5, 0.5)] };
}

const BOTTLES = ['#6a2a08', '#a85810', '#1a5a2a', '#d08a24', '#3a1408', '#a01c28', '#e8dcb8', '#24427a'];

function bottle(b: Builder, x: number, y: number, z: number, i: number, k = 1): void {
  const s = surf(BOTTLES[i % 8], 0.12, 0.1, { emis: 0.35 });
  b.cyl(s, 0.032 * k, 0.032 * k, 0.15 * k, x, y, z, 6).cyl(s, 0.03 * k, 0.012 * k, 0.05 * k, x, y + 0.15 * k, z, 6).cyl(s, 0.012 * k, 0.012 * k, 0.07 * k, x, y + 0.2 * k, z, 5);
}

function bar(l: Level): Model {
  const b = new Builder();
  const glass = new Builder();
  const trim = pick(l, S.brass, S.brass, S.gold);
  const top = pick(l, S.ebony, S.counter, S.blackMarble);
  // A staff gate stays open at the back.
  const from = Math.PI + 0.24, len = Math.PI * 2 - 0.48;
  const ring = (s: Surface, pts: [number, number][]): void => { b.lathe(s, pts, 0, 0, 0, 64, from, len); };
  b.cyl(S.ebony, 2.24, 2.24, 0.03, 0, 0, 0, 64);
  ring(trim, [[2.22, 0], [2.22, 0.12], [2.16, 0.14]]);
  ring(S.mahogany, [[2.14, 0.1], [2.1, 0.2], [2.1, 0.86], [2.2, 0.98], [2.24, 1.03]]);
  ring(top, [[2.28, 1.03], [2.31, 1.055], [2.28, 1.085], [1.6, 1.085], [1.58, 1.03]]);
  ring(S.mahoganyDark, [[1.62, 1.03], [1.62, 0.03]]);
  ring(trim, [[2.105, 0.24], [2.13, 0.26], [2.105, 0.28]]); ring(trim, [[2.105, 0.8], [2.13, 0.82], [2.105, 0.84]]);
  b.torus(trim, 2.38, 0.022, 0, 0.26, 0, 72);
  for (let i = 0; i < 30; i++) { const a = from + 0.1 + (i / 29) * (len - 0.2); b.at(Math.sin(a) * 2.11, 0, Math.cos(a) * 2.11, () => b.box(trim, 0.03, 0.52, 0.02, 0, 0.28, 0).box(S.mahoganyDark, 0.32, 0.42, 0.03, 0.22, 0.33, -0.01, 0.015), a); }
  ring(S.neonAmber, [[2.2, 0.985], [2.215, 0.975], [2.2, 0.965]]);
  for (const s of CATALOG.bar.seats) b.at(s.x, 0, s.z, () => chair(b, SEAT_Y.bar!, l, 'stool'), s.face);
  // Bar furniture: taps, glasses and coasters.
  const rng = new Rng(17);
  for (let i = 0; i < 26; i++) {
    const a = from + 0.25 + (i / 25) * (len - 0.5), r = rng.range(1.75, 2.12);
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (i % 4 === 0) b.cyl(trim, 0.03, 0.02, 0.24, x, 1.085, z, 8).box(S.blackGloss, 0.05, 0.1, 0.03, x, 1.32, z, 0.01);
    else if (i % 4 === 2) bottle(b, x, 1.085, z, i);
    else b.cyl(surf(i % 3 ? '#e89a2c' : '#d84a5a', 0.1, 0, { emis: 0.4 }), 0.02, 0.03, 0.06, x, 1.12, z, 8).cyl(S.crystal, 0.022, 0.022, 0.008, x, 1.086, z, 8);
  }
  // Illuminated bottle tower.
  const tiers = pick(l, 4, 5, 6);
  const R = pick(l, 0.62, 0.7, 0.78);
  b.lathe(S.mahogany, [[R + 0.32, 0.03], [R + 0.32, 0.72], [R + 0.36, 0.78]], 0, 0, 0, 40).lathe(top, [[R + 0.4, 0.78], [R + 0.4, 0.84], [0.2, 0.84]], 0, 0, 0, 40).torus(trim, R + 0.33, 0.02, 0, 0.2, 0, 40);
  const step = 0.4;
  for (let t = 0; t < tiers; t++) {
    const y = 0.86 + t * step;
    const r = R - t * 0.025;
    b.cyl(surf('#ffb04a', 0.5, 0, { emis: 1.5 }), r - 0.16, r - 0.16, step - 0.03, 0, y, 0, 24);
    b.cyl(trim, r + 0.02, r + 0.02, 0.028, 0, y - 0.028, 0, 40).torus(trim, r + 0.015, 0.01, 0, y + 0.07, 0, 40, true, Math.PI * 2, 5);
    const n = Math.floor((r * Math.PI * 2) / 0.115);
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + t * 0.2; bottle(b, Math.sin(a) * (r - 0.06), y, Math.cos(a) * (r - 0.06), i * 3 + t * 5 + (i % 5), 1.05); }
  }
  const yT = 0.86 + tiers * step;
  b.lathe(trim, [[R - 0.05, yT - 0.03], [R + 0.16, yT + 0.08], [R + 0.2, yT + 0.2], [R + 0.12, yT + 0.24], [0, yT + 0.25]], 0, 0, 0, 44).torus(S.bulb, R + 0.14, 0.018, 0, yT + 0.03, 0, 44);
  if (l > 1) {
    for (let k = 0; k < 3; k++) b.at(0, yT + 0.52, 0, () => b.quad(surf('#fff', 0.4, 0, { art: 'neonBar', layer: Layer.neon, emis: 2.4 }), 0.9, 0.45, 0, 0, 0.5), (k / 3) * Math.PI * 2 + Math.PI / 4);
    b.cyl(S.blackGloss, 0.44, 0.44, 0.44, 0, yT + 0.28, 0, 24);
  }
  if (l === 3) {
    // Suspended glass canopy with rim light.
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.39; b.rod(S.gold, [Math.sin(a) * 1.6, 1.08, Math.cos(a) * 1.6], [Math.sin(a) * 1.6, 2.5, Math.cos(a) * 1.6], 0.02).sphere(S.bulb, 0.05, Math.sin(a) * 1.6, 2.36, Math.cos(a) * 1.6, 1, 8); }
    b.torus(S.gold, 1.6, 0.035, 0, 2.5, 0, 56).torus(S.neonPink, 1.66, 0.016, 0, 2.5, 0, 56);
    glass.add(new THREE.RingGeometry(1.05, 1.6, 48).rotateX(-Math.PI / 2).translate(0, 2.5, 0), surf('#ffd9a0', 0.05, 0.2));
  }
  return { solid: b.build(), glass: l === 3 ? glass.build() : null, light: [{ x: 0, z: 0, rx: 2.9, rz: 2.9, ao: 1.3 }, light(5.6, AMBER, 0.7 + l * 0.12)] };
}

function lounge(l: Level): Model {
  const b = new Builder();
  const hide = pick(l, S.leatherRed, S.leatherRed, S.leatherCream);
  const trim = pick(l, S.brass, S.brass, S.gold);
  b.slab({ ...S.velvetPurple, color: pick(l, '#4a1424', '#321040', '#1c1a40') }, roundRect(3.7, 2.7, 0.3), 0, 0.015);
  b.tube(trim, outline(roundRect(3.6, 2.6, 0.28), 60).map(([x, , z]) => [x, 0.018, z]), 0.012, 120, 4, true);
  // Horseshoe booth: straight back run and two wings.
  b.box(S.mahogany, 3.5, 0.14, 0.72, 0, 0.02, -0.88, 0.02).box(hide, 3.4, 0.26, 0.7, 0, 0.18, -0.85, 0.07);
  b.box(hide, 3.5, 0.66, 0.2, 0, 0.42, -1.24, 0.08).box(S.mahogany, 3.6, 0.07, 0.24, 0, 1.06, -1.26, 0.025).box(trim, 3.62, 0.02, 0.26, 0, 1.13, -1.26);
  for (const s of [-1, 1]) {
    b.box(S.mahogany, 0.62, 0.14, 1.3, s * 1.5, 0.02, 0.05, 0.02).box(hide, 0.58, 0.26, 1.3, s * 1.48, 0.18, 0.05, 0.07).box(hide, 0.18, 0.5, 1.35, s * 1.76, 0.42, 0.0, 0.07).box(S.mahogany, 0.22, 0.06, 1.45, s * 1.77, 0.9, 0, 0.02);
    b.box(surf(pick(l, '#c79a3a', '#c79a3a', '#7c1220'), 0.7, 0, { layer: Layer.fabric, scale: 2 }), 0.32, 0.3, 0.1, s * 1.22, 0.46, -1.0, 0.045);
  }
  const table = (x: number): void => {
    b.lathe(trim, [[0.26, 0], [0.26, 0.03], [0.05, 0.07], [0.04, 0.5], [0.12, 0.55]], x, 0, 0.35, 18).lathe(pick(l, S.ebony, S.counter, S.blackMarble), [[0, 0.55], [0.4, 0.55], [0.42, 0.575], [0.4, 0.6], [0, 0.6]], x, 0, 0.35, 28);
    b.cyl(S.crystal, 0.04, 0.05, 0.08, x + 0.16, 0.6, 0.28, 10).sphere(S.bulb, 0.025, x + 0.16, 0.7, 0.28, 1.6, 6);
    b.lathe(S.chrome, [[0.06, 0.6], [0.09, 0.78], [0.1, 0.8]], x - 0.12, 0, 0.36, 14);
    b.at(x - 0.12, 0.66, 0.36, () => b.cyl(surf('#16401e', 0.15), 0.035, 0.035, 0.18, 0, 0, 0, 8).cyl(surf('#16401e', 0.15), 0.033, 0.013, 0.07, 0, 0.18, 0, 8).cyl(S.gold, 0.015, 0.015, 0.06, 0, 0.25, 0, 8), 0, 0, 0.3);
    for (const [dx, dz] of [[0.05, 0.52], [0.2, 0.46], [-0.24, 0.2]]) b.cyl(S.crystal, 0.022, 0.022, 0.005, x + dx, 0.6, dz, 8).cyl(S.crystal, 0.004, 0.004, 0.07, x + dx, 0.6, dz, 5).cyl(surf('#f4cf7a', 0.1, 0, { emis: 0.5 }), 0.012, 0.022, 0.08, x + dx, 0.67, dz, 8);
  };
  table(-0.55); table(0.55);
  if (l > 1) for (const s of [-1, 1]) b.cyl(trim, 0.1, 0.1, 0.02, s * 1.62, 1.12, -1.24, 12).cyl(trim, 0.015, 0.015, 0.3, s * 1.62, 1.12, -1.24, 6).lathe(S.lampShade, [[0.15, 1.36], [0.09, 1.58]], s * 1.62, 0, -1.24, 14);
  if (l === 3) {
    b.box(S.neonAmber, 3.5, 0.02, 0.02, 0, 0.17, -0.5).box(S.neonAmber, 0.02, 0.02, 1.2, -1.18, 0.17, 0.1).box(S.neonAmber, 0.02, 0.02, 1.2, 1.18, 0.17, 0.1);
    ropeLine(b, [[-1.85, 1.3], [-0.7, 1.35]]); ropeLine(b, [[1.85, 1.3], [0.7, 1.35]]);
  }
  return { solid: b.build(), glass: null, light: [shade(3.6, 1.2, 0.8), light(2.9, AMBER, 0.9 + l * 0.15, 0, -0.1)] };
}

function fountain(l: Level): Model {
  const b = new Builder();
  const stone = S.marble;
  const accent = pick(l, S.goldLeaf, S.goldLeaf, S.gold);
  // Shallow plinth, basin wall and pool floor.
  b.lathe(S.blackMarble, [[1.95, 0], [1.95, 0.1], [1.84, 0.12], [1.84, 0.2], [0, 0.2]], 0, 0, 0, 8 * 8);
  b.lathe(stone, [[1.72, 0.18], [1.76, 0.24], [1.66, 0.34], [1.64, 0.5], [1.76, 0.6], [1.78, 0.68], [1.7, 0.72], [1.56, 0.72], [1.52, 0.68], [1.5, 0.3]], 0, 0, 0, 64);
  b.torus(accent, 1.655, 0.022, 0, 0.42, 0, 64);
  b.cyl(surf('#1d6f80', 0.3, 0, { emis: 0.55 }), 1.5, 1.5, 0.02, 0, 0.28, 0, 48);
  b.lathe(stone, [[0.5, 0.28], [0.52, 0.5], [0.3, 0.6], [0.2, 0.78], [0.26, 0.9], [0.18, 1.0], [0.2, 1.1]], 0, 0, 0, 28);
  const tiers = FOUNTAIN_TIERS(l);
  tiers.forEach((t, i) => {
    b.lathe(stone, [[0.14, t.y - 0.16], [t.r * 0.55, t.y - 0.12], [t.r * 0.9, t.y - 0.03], [t.r, t.y + 0.02], [t.r - 0.02, t.y + 0.05], [t.r - 0.08, t.y + 0.03], [t.r * 0.5, t.y - 0.05], [0, t.y - 0.06]], 0, 0, 0, 44);
    b.torus(accent, t.r * 0.93, 0.014, 0, t.y - 0.03, 0, 40);
    const next = tiers[i + 1];
    if (next) b.lathe(stone, [[0.16, t.y - 0.05], [0.12, t.y + 0.14], [0.17, t.y + 0.24], [0.1, t.y + 0.36], [0.13, next.y - 0.14]], 0, 0, 0, 20);
  });
  const t = tiers[tiers.length - 1];
  b.lathe(accent, [[0.1, t.y - 0.05], [0.06, t.y + 0.1], [0.1, t.y + 0.18], [0.04, t.y + 0.3], [0, t.y + 0.34]], 0, 0, 0, 16);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; b.sphere(surf('#8ff0ff', 0.3, 0, { emis: 2.4 }), 0.05, Math.sin(a) * 1.3, 0.32, Math.cos(a) * 1.3, 0.6, 8); }
  if (l > 1) for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; b.at(Math.sin(a) * 1.68, 0.7, Math.cos(a) * 1.68, () => {
    b.lathe(accent, [[0.13, 0], [0.1, 0.05], [0.05, 0.1], [0.15, 0.24], [0.17, 0.32]], 0, 0, 0, 14).sphere(S.leaf, 0.16, 0, 0.4, 0, 0.8, 10).sphere(surf('#c4243c', 0.7), 0.06, 0.08, 0.47, 0.06, 1, 6).sphere(surf('#e8dcc8', 0.7), 0.055, -0.07, 0.48, 0.03, 1, 6);
  }, a); }
  if (l === 3) for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; b.at(Math.sin(a) * 1.02, 0.28, Math.cos(a) * 1.02, () => {
    // Leaping gilded fish.
    b.tube(S.gold, [[0, 0, 0.12], [0, 0.22, 0.1], [0, 0.36, -0.02], [0, 0.34, -0.18]], 0.06, 14, 8).sphere(S.gold, 0.075, 0, 0.33, -0.18, 0.9, 10).add(new THREE.ConeGeometry(0.1, 0.16, 4).scale(1, 1, 0.3).translate(0, -0.02, 0.14), S.gold);
  }, a + Math.PI); }
  return { solid: b.build(), glass: null, light: [{ x: 0, z: 0, rx: 2.1, rz: 2.1, ao: 1 }, light(3.8, [0.5, 1.05, 1.15], 0.9 + l * 0.15), light(3, AMBER, 0.5)] };
}

function statue(l: Level): Model {
  const b = new Builder();
  const g = S.gold;
  const h = pick(l, 0.75, 0.85, 0.95);
  b.box(S.blackMarble, 1.5, 0.12, 1.5, 0, 0, 0, 0.03).box(S.marble, 1.25, 0.1, 1.25, 0, 0.12, 0, 0.03).box(S.marble, 0.95, h - 0.32, 0.95, 0, 0.22, 0, 0.03).box(S.marble, 1.15, 0.1, 1.15, 0, h - 0.1, 0, 0.03).box(g, 1.0, 0.03, 1.0, 0, 0.24, 0).box(g, 1.0, 0.03, 1.0, 0, h - 0.14, 0);
  for (let i = 0; i < 4; i++) b.at(0, h * 0.55, 0, () => b.quad(surf('#fff', 0.4, 0.8, { art: 'crest', layer: Layer.neon, emis: 0.7 }), 0.34, 0.34, 0, 0, 0.485), (i * Math.PI) / 2);
  b.at(0, h, 0, () => {
    // Draped figure of Fortune holding a golden chip aloft.
    const folds = new THREE.LatheGeometry([[0.34, 0], [0.33, 0.05], [0.24, 0.3], [0.2, 0.55], [0.17, 0.78], [0.115, 0.98], [0.15, 1.14], [0.17, 1.22], [0.12, 1.34], [0.05, 1.4], [0.045, 1.46]].map(([r, y]) => new THREE.Vector2(r, y)), 40);
    const p = folds.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(x, z);
      const k = 1 + Math.sin(a * 9 + y * 3) * 0.09 * Math.max(0, 1 - y / 0.95);
      p.setXYZ(i, x * k + Math.sin(y * 2.2) * 0.04, y, z * k * (y > 0.9 ? 0.74 : 1));
    }
    folds.computeVertexNormals();
    b.add(folds, g);
    b.sphere(g, 0.095, 0.03, 1.56, 0.01, 1.22, 14).sphere(g, 0.06, 0.03, 1.62, -0.09, 1, 10);
    b.tube(g, [[-0.15, 1.28, 0], [-0.27, 1.42, 0.04], [-0.25, 1.68, 0.08], [-0.2, 1.86, 0.1]], 0.036, 16, 8);
    b.tube(g, [[0.17, 1.28, 0], [0.27, 1.08, 0.04], [0.2, 0.92, 0.16]], 0.036, 14, 8);
    b.at(-0.2, 1.98, 0.1, () => b.cyl(g, 0.13, 0.13, 0.03, 0, 0, 0, 24).torus(S.crystal, 0.1, 0.014, 0, 0.03, 0, 24), 0, Math.PI / 2);
    if (l > 1) for (const s of [-1, 1]) for (let k = 0; k < 9; k++) {
      const t = k / 8;
      b.at(s * 0.08, 1.22 - t * 0.18, -0.12, () => b.add(chamferBox(0.1, 0.62 - t * 0.25, 0.025, 0.01).translate(0, 0.32 - t * 0.12, 0), g), 0, -0.25 - t * 0.12, -s * (0.35 + t * 1.25));
    }
    if (l === 3) { b.torus(g, 0.16, 0.014, 0.03, 1.78, 0, 28); for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; b.sphere(S.bulb, 0.014, 0.03 + Math.sin(a) * 0.16, 1.78, Math.cos(a) * 0.16, 1, 6); } }
  });
  if (l === 3) for (const x of [-0.66, 0.66]) for (const z of [-0.66, 0.66]) b.sphere(S.bulb, 0.05, x, 0.16, z, 0.6, 8);
  return { solid: b.build(), glass: null, light: [shade(1.5, 1.5), light(2.6, AMBER, 0.8 + l * 0.35)] };
}

function chandelier(l: Level): Model {
  const b = new Builder();
  const metal = pick(l, S.brass, S.gold, S.gold);
  const tiers = pick(l, [[0.52, 3.0], [0.3, 3.24]], [[0.72, 2.95], [0.5, 3.2], [0.28, 3.42]], [[0.92, 2.9], [0.7, 3.15], [0.48, 3.38], [0.26, 3.58]]) as [number, number][];
  const topY = tiers[tiers.length - 1][1] + 0.3;
  const drop = (x: number, y: number, z: number, s: number): void => { b.add(new THREE.OctahedronGeometry(s, 0).scale(0.55, 1.5, 0.55).translate(x, y, z), S.crystal); };
  for (const [r, y] of tiers) {
    b.torus(metal, r, 0.018, 0, y, 0, 36, true, Math.PI * 2, 6).torus(metal, r * 0.96, 0.01, 0, y - 0.07, 0, 36, true, Math.PI * 2, 5);
    const n = Math.round(r * 44);
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; drop(Math.sin(a) * r, y - 0.09, Math.cos(a) * r, 0.035); drop(Math.sin(a) * r * 0.97, y - 0.19 - (i % 2) * 0.03, Math.cos(a) * r * 0.97, 0.03); }
    const m = Math.round(r * 16);
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI * 2, x = Math.sin(a) * r, z = Math.cos(a) * r;
      b.cyl(S.white, 0.013, 0.013, 0.07, x, y + 0.02, z, 6).sphere(S.bulb, 0.024, x, y + 0.115, z, 1.5, 6);
      b.rod(metal, [x, y, z], [x * 0.1, y + 0.17, z * 0.1], 0.008, 4);
    }
    // Swagged crystal chains from the stem.
    for (let i = 0; i < m; i++) { const a = ((i + 0.5) / m) * Math.PI * 2; for (let k = 1; k < 6; k++) { const t = k / 6; drop(Math.sin(a) * r * t, y + 0.26 - t * 0.26 - Math.sin(t * Math.PI) * 0.06, Math.cos(a) * r * t, 0.02); } }
  }
  const r0 = tiers[0][0], y0 = tiers[0][1];
  for (let k = 0; k < 5; k++) { const r = r0 * (0.8 - k * 0.18); const n = Math.max(1, Math.round(r * 30)); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; drop(Math.sin(a) * r, y0 - 0.2 - k * 0.075, Math.cos(a) * r, 0.034); } }
  b.sphere(S.crystal, 0.055, 0, y0 - 0.58, 0, 1.2, 10).cyl(metal, 0.028, 0.028, topY - y0, 0, y0, 0, 10).lathe(metal, [[0.02, topY - 0.05], [0.08, topY], [0.03, topY + 0.07]], 0, 0, 0, 14);
  for (let k = 0; k < 9; k++) b.add(new THREE.TorusGeometry(0.022, 0.006, 5, 8).scale(1, 1.4, 1).rotateY(k % 2 ? Math.PI / 2 : 0).translate(0, topY + 0.1 + k * 0.05, 0), metal);
  return { solid: b.build(), glass: null, light: [light(pick(l, 5, 6, 7), [2.1, 1.32, 0.62], pick(l, 0.95, 1.2, 1.5))] };
}

function palm(l: Level): Model {
  const b = new Builder();
  const pot = pick(l, S.marble, S.blackMarble, S.gold);
  b.lathe(pot, [[0.2, 0], [0.22, 0.03], [0.19, 0.07], [0.25, 0.3], [0.3, 0.44], [0.31, 0.48], [0.27, 0.48], [0.25, 0.42]], 0, 0, 0, 22).cyl(S.soil, 0.25, 0.25, 0.02, 0, 0.42, 0, 16);
  if (l > 1) b.torus(S.gold, 0.295, 0.014, 0, 0.42, 0, 24);
  const rng = new Rng(30 + l);
  const frond = (len: number, yaw: number, lift: number, y: number, x: number, z: number): void => {
    b.at(x, y, z, () => {
      // Arching rib with paired leaflets, built two-sided.
      const pt = (t: number): [number, number] => [Math.sin(lift) * len * t * (1 + t * 0.25), Math.cos(lift) * len * t - t * t * len * 0.62];
      const n = 11;
      const pos: number[] = [];
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const [r, h] = pt(t), [r0, h0] = pt(t - 0.5 / n);
        const w = Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.86 + 0.25) * len * 0.3;
        for (const s of [-1, 1]) {
          const tip = [s * w, h - w * 0.34, r + w * 0.45], a = [0, h0, r0 - 0.012], c = [0, h, r + 0.012];
          for (const v of s > 0 ? [a, c, tip, a, tip, c] : [a, tip, c, a, c, tip]) pos.push(...v);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
      g.computeVertexNormals();
      b.add(g, rng.chance(0.4) ? S.leafDark : S.leaf);
      b.tube(S.leafDark, [0, 0.35, 0.7, 1].map((t): [number, number, number] => { const [r, h] = pt(t); return [0, h, r]; }), 0.007, 8, 4);
    }, yaw);
  };
  const stems = pick(l, [[0, 0, 0.62]], [[-0.06, 0.03, 0.62], [0.08, -0.04, 0.95]], [[-0.08, 0.05, 0.7], [0.09, 0.02, 1.05], [0, -0.09, 0.9]]) as [number, number, number][];
  for (const [x, z, h] of stems) {
    for (let k = 0; k < 7; k++) b.cyl(S.bark, 0.036 - k * 0.002, 0.044 - k * 0.002, h / 7, x, 0.42 + (k * h) / 7, z, 8);
    const n = pick(l, 13, 11, 12);
    for (let i = 0; i < n; i++) frond(rng.range(0.6, 0.82), (i / n) * Math.PI * 2 + rng.range(-0.2, 0.2), rng.range(0.25, 1.0), 0.42 + h, x, z);
  }
  if (l === 3) for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; b.sphere(S.bulb, 0.022, Math.sin(a) * 0.23, 0.47, Math.cos(a) * 0.23, 1, 6); }
  return { solid: b.build(), glass: null, light: [{ x: 0, z: 0, rx: 0.62, rz: 0.62, ao: 1 }, ...(l === 3 ? [light(1.6, AMBER, 0.6)] : [])] };
}

function neonSign(l: Level): Model {
  const b = new Builder();
  const trim = pick(l, S.chrome, S.brass, S.gold);
  b.lathe(S.mahogany, [[0.92, 0], [0.92, 0.04], [0.84, 0.1], [0.84, 0.5], [0.92, 0.6]], 0, 0, 0, 36).lathe(S.blackMarble, [[0.96, 0.6], [0.97, 0.64], [0.94, 0.67], [0.25, 0.67]], 0, 0, 0, 36).torus(trim, 0.9, 0.015, 0, 0.14, 0, 36).torus(S.neonTeal, 0.87, 0.014, 0, 0.56, 0, 36);
  b.cyl(S.blackGloss, 0.2, 0.2, 3, 0, 0.6, 0, 20);
  const top = pick(l, 2.4, 2.5, 2.6);
  const n = pick(l, 10, 14, 18);
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; b.cyl(i % 2 ? S.neonPink : pick(l, S.neonViolet, S.neonTeal, S.neonAmber), 0.018, 0.018, top - 0.8, Math.sin(a) * 0.27, 0.74, Math.cos(a) * 0.27, 6); }
  const drum = (r: number, y: number, h: number, edge: Surface): void => {
    b.cyl(S.blackGloss, r, r, h, 0, y, 0, 36).torus(trim, r, 0.028, 0, y, 0, 40).torus(trim, r, 0.028, 0, y + h, 0, 40).torus(edge, r + 0.02, 0.014, 0, y + 0.06, 0, 40).torus(edge, r + 0.02, 0.014, 0, y + h - 0.06, 0, 40);
    for (let k = 0; k < 3; k++) {
      const g = new THREE.CylinderGeometry(r + 0.025, r + 0.025, h * 0.84, 14, 1, true, (k / 3) * Math.PI * 2 - 0.9, 1.8).translate(0, y + h / 2, 0);
      b.add(g, surf('#fff', 0.4, 0, { art: 'neonSyndicate', layer: Layer.neon, emis: 2.3 }));
    }
  };
  drum(pick(l, 0.62, 0.7, 0.78), top, pick(l, 0.6, 0.66, 0.72), S.neonTeal);
  let y = top + pick(l, 0.6, 0.66, 0.72);
  if (l > 1) { b.lathe(trim, [[0.6, y], [0.4, y + 0.16], [0.3, y + 0.2]], 0, 0, 0, 30); y += 0.2; }
  if (l === 3) { b.torus(S.neonPink, 0.92, 0.018, 0, top + 0.36, 0, 48); for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; b.sphere(S.bulb, 0.03, Math.sin(a) * 0.8, top - 0.05, Math.cos(a) * 0.8, 1, 6); } }
  // Flame of neon rods on top.
  for (let i = 0; i < pick(l, 7, 9, 13); i++) { const a = i * 2.4, r = Math.sqrt(i) * 0.09; b.cyl(i % 3 ? S.neonAmber : S.neonPink, 0.02, 0.02, 0.6 - r * 1.1, Math.sin(a) * r, y, Math.cos(a) * r, 6); }
  return { solid: b.build(), glass: null, light: [{ x: 0, z: 0, rx: 1.15, rz: 1.15, ao: 1.1 }, light(5, PINK, 1.0 + l * 0.25), light(3.4, TEAL, 0.5 + l * 0.1, 0.4, 0.6)] };
}

/** Camera hardware only. Lens looks along +z and down; the security views draw the cone. */
/** Security camera on a ceiling mount: rosette, drop pole, yoke and a housing big enough to read from above. */
function camera(l: Level): Model {
  const b = new Builder();
  const shell = pick(l, surf('#dfe2e4', 0.35, 0.05), surf('#eef0f1', 0.3, 0.05), surf('#f2f3f4', 0.25, 0.05));
  const lens = surf('#1c3350', 0.04, 0.5);
  const led = surf('#ff3030', 0.4, 0, { emis: 5 });
  b.lathe(shell, [[0, 4.12], [0.17, 4.12], [0.19, 4.14], [0.19, 4.17], [0, 4.19]], 0, 0, 0, 24).torus(S.brass, 0.188, 0.014, 0, 4.13, 0, 24);
  b.lathe(S.gunmetal, [[0.032, 3.42], [0.032, 4.0], [0.08, 4.12]], 0, 0, 0, 14);
  if (l < 3) {
    const k = l === 1 ? 1 : 1.18;
    for (const s of [-1, 1]) b.box(S.gunmetal, 0.03, 0.26, 0.09, s * 0.17 * k, 3.18, 0, 0.01);
    b.box(S.gunmetal, 0.37 * k, 0.035, 0.1, 0, 3.42, 0, 0.012);
    b.at(0, 3.24, 0, () => {
      b.box(shell, 0.27 * k, 0.25 * k, 0.8 * k, 0, -0.125 * k, 0, 0.04).box(shell, 0.31 * k, 0.03, 0.96 * k, 0, 0.14 * k, 0.05, 0.014).box(S.gunmetal, 0.32 * k, 0.034, 0.12 * k, 0, 0.14 * k, -0.24 * k, 0.01);
      b.box(S.blackGloss, 0.25 * k, 0.21 * k, 0.04, 0, -0.105 * k, 0.4 * k, 0.015).box(l === 1 ? surf('#2b5fae', 0.4) : S.gold, 0.294 * k, 0.03, 0.3 * k, 0, -0.03, -0.06);
      b.at(0, 0, 0.4 * k, () => b.cyl(S.blackMetal, 0.1 * k, 0.1 * k, 0.2, 0, 0, 0, 20).cyl(S.blackMetal, 0.115 * k, 0.13 * k, 0.12, 0, 0.18, 0, 20).torus(S.chrome, 0.12 * k, 0.01, 0, 0.29, 0, 20).cyl(lens, 0.095 * k, 0.095 * k, 0.01, 0, 0.297, 0, 20), 0, Math.PI / 2);
      b.sphere(led, 0.022 * k, 0.1 * k, 0.085 * k, 0.42 * k, 1, 8);
      if (l === 2) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; b.sphere(surf('#ff6a6a', 0.4, 0, { emis: 1.6 }), 0.012, Math.cos(a) * 0.13, Math.sin(a) * 0.12, 0.49, 1, 5); }
    }, 0, 0.42);
  } else {
    b.lathe(shell, [[0.36, 3.12], [0.37, 3.2], [0.34, 3.32], [0.2, 3.42], [0.05, 3.44]], 0, 0, 0, 30).lathe(surf('#0a1420', 0.04, 0.4), [[0, 2.82], [0.14, 2.84], [0.25, 2.92], [0.31, 3.03], [0.33, 3.13]], 0, 0, 0, 30);
    b.torus(S.neonTeal, 0.365, 0.014, 0, 3.17, 0, 36).torus(S.gold, 0.34, 0.012, 0, 3.32, 0, 30);
    b.sphere(led, 0.026, 0.2, 3.24, 0.29, 1, 8).at(0, 2.95, 0.2, () => b.sphere(surf('#5a7fa8', 0.05, 0.6), 0.09, 0, 0, 0, 1, 14));
  }
  return { solid: b.build(), glass: null, light: [] };
}

function guardPost(l: Level): Model {
  const b = new Builder();
  const glass = new Builder();
  const trim = pick(l, S.steel, S.brass, S.gold);
  b.box(S.blackMarble, 1.8, 0.04, 1.8, 0, 0, 0, 0.01);
  b.box(S.mahoganyDark, 1.7, 0.96, 0.36, 0, 0.04, 0.62, 0.02).box(S.blackMarble, 1.8, 0.05, 0.56, 0, 1.0, 0.6, 0.02).box(trim, 1.72, 0.03, 0.38, 0, 0.14, 0.62);
  for (const s of [-1, 1]) b.box(S.mahoganyDark, 0.14, 0.96, 0.9, s * 0.78, 0.04, 0.0, 0.02).box(S.blackMarble, 0.24, 0.05, 1.0, s * 0.78, 1.0, 0.0, 0.02);
  b.quad(surf('#fff', 0.4, 0.3, { art: 'signSecurity', emis: 0.9 }), 1.3, 0.27, 0, 0.62, 0.812).quad(surf('#fff', 0.4, 0, { art: 'shield' }), 0.2, 0.2, 0, 0.34, 0.812);
  for (let i = 0; i < pick(l, 1, 2, 3); i++) b.at(pick(l, [0.35], [-0.35, 0.35], [-0.5, 0, 0.5])[i], 1.05, 0.56, () => {
    b.box(S.blackMetal, 0.16, 0.02, 0.12).box(S.blackMetal, 0.04, 0.12, 0.03, 0, 0, 0).box(S.blackGloss, 0.44, 0.28, 0.035, 0, 0.1, 0, 0.01);
    b.at(0, 0, -0.02, () => b.quad(surf('#fff', 0.3, 0, { art: `monitor${(i * 2 + 1) as 1}`, emis: 1.5 }), 0.4, 0.24, 0, 0.24, 0), Math.PI);
  });
  b.box(S.plastic, 0.4, 0.02, 0.14, -0.2, 1.05, 0.42, 0.005).box(surf('#1a1d22', 0.5), 0.06, 0.16, 0.05, 0.72, 1.05, 0.3, 0.01).cyl(S.blackMetal, 0.006, 0.006, 0.14, 0.74, 1.2, 0.3, 5).cyl(S.white, 0.035, 0.03, 0.09, -0.72, 1.05, 0.34, 10);
  for (const s of [-1, 1]) b.cyl(trim, 0.025, 0.025, pick(l, 0.5, 1.2, 1.35), s * 0.8, 1.05, 0.72, 8).sphere(S.neonTeal, 0.05, s * 0.8, 1.1 + pick(l, 0.5, 1.2, 1.35), 0.72, 1, 10);
  if (l > 1) { b.box(trim, 1.68, 0.05, 0.08, 0, 2.2, 0.72, 0.02).box(S.neonTeal, 1.6, 0.02, 0.02, 0, 2.19, 0.76); glass.quad(surf('#9fd8ff', 0.05, 0.2), 1.54, 0.7, 0, 1.6, 0.74); }
  if (l === 3) b.box(S.gunmetal, 0.7, 1.7, 0.3, -0.5, 0.04, -0.74, 0.02).box(S.gunmetal, 0.7, 1.7, 0.3, 0.3, 0.04, -0.74, 0.02).quad(surf('#fff', 0.4, 0, { art: 'shield' }), 0.24, 0.24, -0.5, 1.2, -0.585).box(S.neonTeal, 0.6, 0.02, 0.02, 0.3, 1.5, -0.585).box(S.neonTeal, 0.6, 0.02, 0.02, -0.5, 1.5, -0.585);
  return { solid: b.build(), glass: l > 1 ? glass.build() : null, light: [shade(1.9, 1.8), light(2.3, TEAL, 0.5 + l * 0.12)] };
}

function metalDetector(l: Level): Model {
  const b = new Builder();
  const body = pick(l, surf('#c4c8cd', 0.4, 0.2), S.gunmetal, S.blackGloss);
  const trim = pick(l, S.steel, S.brass, S.gold);
  for (const s of [-1, 1]) {
    b.box(body, 0.14, 2.15, 0.56, s * 0.72, 0, 0, 0.03).box(trim, 0.2, 0.06, 0.64, s * 0.72, 0, 0, 0.02);
    for (const f of [-1, 1]) for (let k = 0; k < pick(l, 4, 6, 8); k++) b.box(k < 2 ? surf('#3dff9a', 0.4, 0, { emis: 2.6 }) : S.neonTeal, 0.05, 0.09, 0.012, s * 0.72, 0.35 + k * 0.2, f * 0.284);
    b.box(l === 3 ? S.neonAmber : S.neonTeal, 0.012, 1.8, 0.03, s * 0.645, 0.15, 0.2).box(l === 3 ? S.neonAmber : S.neonTeal, 0.012, 1.8, 0.03, s * 0.645, 0.15, -0.2);
  }
  b.box(body, 1.58, 0.26, 0.56, 0, 2.1, 0, 0.03).box(trim, 1.62, 0.03, 0.6, 0, 2.1, 0);
  for (const f of [0, Math.PI]) b.at(0, 2.24, 0, () => b.quad(surf('#fff', 0.4, 0, { art: 'signSecurity', emis: 1.4 }), 0.9, 0.17, 0, 0, 0.285).box(surf('#3dff9a', 0.4, 0, { emis: 3 }), 0.08, 0.08, 0.02, 0.6, -0.04, 0.28), f);
  b.box(surf('#1a1c20', 0.95), 1.3, 0.012, 1.3, 0, 0, 0);
  if (l > 1) for (const s of [-1, 1]) b.at(s * 0.9, 0, 0.1, () => b.box(S.blackMetal, 0.08, 1.1, 0.08).at(0, 1.1, 0, () => b.box(S.blackGloss, 0.26, 0.2, 0.03, 0, 0, 0, 0.008).quad(surf('#fff', 0.3, 0, { art: 'monitor3', emis: 1.5 }), 0.22, 0.16, 0, 0.1, 0.018), 0, -0.3));
  if (l === 3) b.cyl(S.neonRed, 0.06, 0.06, 0.09, 0, 2.36, 0, 14).cyl(S.gold, 0.08, 0.08, 0.02, 0, 2.35, 0, 14);
  return { solid: b.build(), glass: null, light: [light(1.8, TEAL, 0.5 + l * 0.12), { x: -0.72, z: 0, rx: 0.3, rz: 0.5, ao: 1 }, { x: 0.72, z: 0, rx: 0.3, rz: 0.5, ao: 1 }] };
}

const RECIPES: Record<BuildingKind, (l: Level) => Model> = {
  slots, blackjack, roulette, poker: (l) => ovalGame(l, 'poker'), baccarat: (l) => ovalGame(l, 'baccarat'),
  cashier, bar, lounge, fountain, statue, chandelier, palm, neonSign, camera, guardPost, metalDetector,
};

const cache = new Map<string, Model>();

/** Merged furniture model at rot 0, front at +z, centred on its footprint. */
export function model(kind: BuildingKind, level: Level): Model {
  const key = `${kind}${level}`;
  let m = cache.get(key);
  if (!m) cache.set(key, (m = RECIPES[kind](level)));
  return m;
}
