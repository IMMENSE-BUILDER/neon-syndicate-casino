import * as THREE from 'three';
import { Builder, Layer, surf, type Surface } from './geo';
import { model } from './models';
import { panelWall } from './shell';
import { S } from './surfaces';

/**
 * A furnished room set back behind the wall line. Every cell inside the plan can
 * be built on, so fixed furniture lives out here where it can never be in the way.
 */
export interface Bay {
  a: number; c: number; depth: number;
  floor: Surface;
  /** Local x runs along the opening, z runs from the back wall to the opening, y = 0 is the raised floor. */
  dress(b: Builder, w: number, depth: number): void;
  /** Curtains at the sides of the opening. */
  drapes?: Surface;
}

const CARPET = surf('#ffffff', 0.93, 0, { layer: Layer.carpet, scale: 0.46 });
const CARPET_VIP = surf('#ffffff', 0.93, 0, { layer: Layer.carpetVip, scale: 0.46 });
const FELT_WINE = surf('#7a1430', 0.95, 0, { layer: Layer.felt, scale: 1.2 });
/** Section through the building fabric. */
const MASS = surf('#33343c', 0.95, 0, { layer: Layer.concrete, scale: 0.3 });
const CASH = surf('#e4ead0', 0.8, 0, { layer: Layer.cash, scale: 1.4 });

/** Wall of the given span broken by bays. Coordinates run along the wall. */
export function wallWithBays(b: Builder, from: number, to: number, H: number, raise: number, bays: Bay[], opt: { bay?: number; skip?: [number, number][] } = {}): void {
  let at = from;
  // Solid masonry between the rooms gives the building one clean outline.
  const back = Math.max(0, ...bays.map((o) => o.depth)) + 0.48;
  const run = (end: number): void => {
    const start = at;
    if (bays.length && end - start > 0.2) b.box(MASS, end - start, H + 0.05, back - 0.4, (start + end) / 2, 0, -(back + 0.4) / 2);
    if (end - start > 0.2) b.at(start, 0, 0, () => panelWall(b, end - start, H, { bay: opt.bay, skip: opt.skip?.map(([p, q]): [number, number] => [p - start, q - start]) }));
  };
  for (const o of bays) {
    run(o.a);
    at = o.c;
    const w = o.c - o.a;
    b.at(o.a, 0, 0, () => {
      b.box(o.floor, w, raise + 0.45, o.depth, w / 2, -0.45, -o.depth / 2);
      b.box(S.blackMarble, w, 0.07, 0.3, w / 2, raise - 0.05, -0.13, 0.02).box(S.gold, w, 0.03, 0.03, w / 2, raise - 0.07, 0.03);
      b.at(0, 0, 0, () => panelWall(b, o.depth, H, { bay: o.depth / 2 }), Math.PI / 2);
      b.at(w, 0, -o.depth, () => panelWall(b, o.depth, H, { bay: o.depth / 2 }), -Math.PI / 2);
      b.at(0, 0, -o.depth, () => panelWall(b, w, H, { bay: w / Math.max(1, Math.round(w / 3.4)) }));
      portal(b, w, H, raise, o.drapes);
      b.at(0, raise, -o.depth, () => o.dress(b, w, o.depth));
    });
  }
  run(to);
}

/** Columns, carved arch and brass railing across the front of a bay. */
function portal(b: Builder, w: number, H: number, raise: number, drapes?: Surface): void {
  const z = -0.16;
  for (const x of [0.24, w - 0.24]) {
    b.box(S.blackMarble, 0.5, raise + 0.32, 0.5, x, 0, z, 0.03).box(S.goldLeaf, 0.46, 0.06, 0.46, x, raise + 0.32, z, 0.02);
    b.lathe(S.marble, [[0.2, raise + 0.38], [0.165, raise + 0.48], [0.15, H - 0.95], [0.17, H - 0.86]], x, 0, z, 20);
    b.lathe(S.gold, [[0.165, H - 0.88], [0.2, H - 0.82], [0.17, H - 0.74], [0.27, H - 0.52], [0.29, H - 0.48]], x, 0, z, 20).box(S.goldLeaf, 0.58, 0.09, 0.52, x, H - 0.5, z, 0.02);
  }
  // Shallow arch cut out of a carved beam.
  const half = w / 2 - 0.5, rise = 0.55, top = H - 0.02, foot = H - 0.92;
  const s = new THREE.Shape();
  s.moveTo(-half, foot); s.lineTo(-half, top); s.lineTo(half, top); s.lineTo(half, foot);
  for (let i = 0; i <= 28; i++) { const a = (i / 28) * Math.PI; s.lineTo(Math.cos(a) * half, foot + Math.sin(a) * rise); }
  b.add(new THREE.ExtrudeGeometry(s, { depth: 0.24, bevelEnabled: false }).translate(w / 2, 0, z - 0.12), S.mahogany);
  b.tube(S.gold, Array.from({ length: 21 }, (_, i): [number, number, number] => { const a = (i / 20) * Math.PI; return [w / 2 + Math.cos(a) * half, foot + Math.sin(a) * rise, z + 0.13]; }), 0.035, 40, 6);
  b.box(S.goldLeaf, w, 0.06, 0.4, w / 2, H - 0.04, z, 0.02).box(S.goldLeaf, w - 1, 0.03, 0.04, w / 2, H - 0.16, z + 0.13);
  b.lathe(S.gold, [[0.05, -0.3], [0.17, -0.12], [0.2, 0.05], [0.1, 0.16], [0.02, 0.2]], w / 2, H - 0.2, z + 0.12, 12);
  // Railing with turned balusters.
  const n = Math.max(2, Math.round((w - 1) / 1.5));
  for (let i = 1; i < n; i++) { const x = 0.5 + (i / n) * (w - 1); b.box(S.brass, 0.1, 0.8, 0.1, x, raise, z, 0.02).sphere(S.gold, 0.075, x, raise + 0.9, z, 1, 10); }
  b.box(S.mahogany, w - 0.9, 0.06, 0.12, w / 2, raise + 0.74, z, 0.02).box(S.brass, w - 0.9, 0.035, 0.07, w / 2, raise + 0.1, z).box(S.brass, w - 0.9, 0.03, 0.07, w / 2, raise + 0.62, z);
  const m = Math.round((w - 1) / 0.19);
  for (let i = 0; i < m; i++) b.rod(S.brass, [0.55 + (i / (m - 1)) * (w - 1.1), raise + 0.12, z], [0.55 + (i / (m - 1)) * (w - 1.1), raise + 0.63, z], 0.013, 4);
  if (drapes) for (const side of [0, 1]) for (let k = 0; k < 5; k++) {
    const x = side ? w - 0.52 - k * 0.12 : 0.52 + k * 0.12;
    b.cyl(drapes, 0.085, 0.055, 1.1, x, raise, z - 0.3, 7).cyl(drapes, 0.055, 0.09, H - raise - 1.75, x + (side ? -1 : 1) * 0.02 * k, raise + 1.1, z - 0.3, 7);
    if (k === 2) b.torus(S.gold, 0.3, 0.03, x, raise + 1.1, z - 0.3, 14);
  }
}

/** Curved tufted banquette open towards +z, with a table inside it. */
function booth(b: Builder, r: number, hide: Surface, table: 'dine' | 'felt' | Surface): void {
  const from = Math.PI * 0.44, arc = Math.PI * 1.12, seg = 30;
  // Profiles run from the outer face over the top to the inner face.
  const ring = (s: Surface, pts: [number, number][]): void => { b.lathe(s, pts, 0, 0, 0, seg, from, arc); };
  ring(S.mahoganyDark, [[r + 0.16, 0], [r + 0.16, 0.16], [r - 0.62, 0.16], [r - 0.62, 0]]);
  ring(hide, [[r - 0.12, 0.45], [r - 0.64, 0.45], [r - 0.7, 0.3], [r - 0.66, 0.14]]);
  ring(hide, [[r + 0.18, 0.1], [r + 0.16, 0.98], [r + 0.1, 1.06], [r - 0.04, 1.06], [r - 0.12, 0.96], [r - 0.14, 0.42]]);
  ring(S.gold, [[r + 0.12, 1.06], [r + 0.12, 1.1], [r - 0.02, 1.1], [r - 0.02, 1.06]]);
  // Buttoned channels.
  for (let i = 0; i <= 12; i++) {
    const a = from + (i / 12) * arc;
    b.rod(S.leatherPlain, [Math.sin(a) * (r - 0.125), 0.48, Math.cos(a) * (r - 0.125)], [Math.sin(a) * (r - 0.115), 0.98, Math.cos(a) * (r - 0.115)], 0.012, 4);
    if (i < 12) { const k = a + arc / 24; b.sphere(S.gold, 0.02, Math.sin(k) * (r - 0.125), 0.78, Math.cos(k) * (r - 0.125), 1, 6); }
  }
  for (const a of [from, from + arc]) b.at(Math.sin(a) * (r - 0.24), 0, Math.cos(a) * (r - 0.24), () => b.box(hide, 0.86, 0.62, 0.16, 0, 0.12, 0, 0.06).box(S.mahogany, 0.88, 0.05, 0.2, 0, 0.74, 0, 0.02), a + Math.PI / 2);
  const t = r * 0.42;
  b.lathe(S.brass, [[t * 0.7, 0], [t * 0.7, 0.03], [0.07, 0.09], [0.05, 0.6], [0.14, 0.66]], 0, 0, 0.12, 18);
  b.lathe(S.mahogany, [[0, 0.66], [t, 0.66], [t + 0.03, 0.7], [t, 0.74], [0, 0.74]], 0, 0, 0.12, 28);
  if (table !== 'dine') b.cyl(table === 'felt' ? S.feltGreen : table, t - 0.06, t - 0.06, 0.008, 0, 0.74, 0.12, 28);
  b.cyl(S.gold, 0.04, 0.05, 0.05, 0, 0.75, 0.12, 10).cyl(S.gold, 0.01, 0.01, 0.2, 0, 0.78, 0.12, 6).lathe(S.lampShade, [[0.13, 0.95], [0.07, 1.1]], 0, 0, 0.12, 14);
  for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.5; b.lathe(S.crystal, [[0.03, 0.75], [0.006, 0.76], [0.006, 0.82], [0.032, 0.86], [0.03, 0.92]], Math.sin(a) * t * 0.7, 0, 0.12 + Math.cos(a) * t * 0.7, 8); }
  b.mark('sconce', 0, 1, 0.3);
}

const hang = (b: Builder, x: number, z: number, s = 1): void => { b.at(x, 0.1, z, () => b.put(model('chandelier', 2).solid).mark('sconce', 0, 2, 0).mark('sconce', 0, 2, 0.8), 0, 0, 0, s); };
const plant = (b: Builder, x: number, z: number, s = 1.15): void => { b.at(x, 0, z, () => b.put(model('palm', 2).solid), x * 3, 0, 0, s); };

/** Raised card lounge: two booths around a chandelier. */
export const lounge = (a: number, c: number, depth = 4.4): Bay => ({ a, c, depth, floor: CARPET, dress(b, w, d) {
  b.at(1.95, 0, 1.75, () => booth(b, 1.45, S.leatherRed, 'felt'), 0.25);
  b.at(w - 1.95, 0, 1.75, () => booth(b, 1.45, S.leatherRed, 'dine'), -0.25);
  plant(b, w / 2, 0.55); plant(b, 0.6, d - 0.75, 0.9); plant(b, w - 0.6, d - 0.75, 0.9);
  hang(b, w / 2, d * 0.55);
} });

/** Private suite for the mezzanine. */
export const suite = (a: number, c: number, cream: boolean, depth = 4.8): Bay => ({ a, c, depth, floor: CARPET_VIP, drapes: cream ? S.velvetPurple : S.velvetRed, dress(b, w, d) {
  b.at(w / 2, 0, 2, () => booth(b, Math.min(1.75, w / 2 - 0.9), cream ? S.leatherCream : S.leatherRed, FELT_WINE));
  for (const x of [0.55, w - 0.55]) {
    plant(b, x, 0.6, 1);
    b.cyl(S.gold, 0.15, 0.13, 0.03, x, 0, d - 1.2, 14).cyl(S.gold, 0.016, 0.016, 1.45, x, 0, d - 1.2, 6).lathe(S.lampShade, [[0.2, 1.42], [0.12, 1.75]], x, 0, d - 1.2, 16).mark('sconce', x, 1.4, d - 1);
  }
  hang(b, w / 2, 2.4, 0.95);
} });

/** Marble bar in front of a backlit wall of bottles, with a coupe tower. */
export const champagne = (a: number, c: number, depth = 4.6): Bay => ({ a, c, depth, floor: S.blackMarble, drapes: S.velvetPurple, dress(b, w, d) {
  const W = w - 1.5;
  b.box(S.ebony, W, 2.75, 0.3, w / 2, 0, 0.3, 0.03).box(S.goldLeaf, W + 0.1, 0.08, 0.38, w / 2, 2.75, 0.3, 0.02);
  b.box(surf('#ffbe62', 0.6, 0, { emis: 1.15 }), W - 0.3, 1.75, 0.02, w / 2, 0.85, 0.46);
  for (let y = 0; y < 4; y++) {
    b.box(S.crystal, W - 0.25, 0.025, 0.3, w / 2, 0.86 + y * 0.44, 0.6);
    for (let k = 0; k < W * 5.5; k++) {
      const x = w / 2 - W / 2 + 0.28 + k / 5.7;
      if (x > w / 2 + W / 2 - 0.25) break;
      const g = surf(['#1c4a22', '#143a1a', '#d8a63c', '#1c4a22', '#e6b8b0'][(k * 3 + y) % 5], 0.15, 0.1, { emis: 0.2 });
      b.cyl(g, 0.05, 0.05, 0.18, x, 0.89 + y * 0.44, 0.6, 7).cyl(g, 0.046, 0.017, 0.08, x, 1.07 + y * 0.44, 0.6, 7).cyl(S.gold, 0.02, 0.02, 0.09, x, 1.14 + y * 0.44, 0.6, 6);
    }
  }
  const z = 1.95;
  b.box(S.blackMarble, W - 0.6, 1.0, 0.5, w / 2, 0, z, 0.04).box(S.marble, W - 0.4, 0.07, 0.72, w / 2, 1.0, z + 0.03, 0.03).box(S.neonAmber, W - 0.6, 0.025, 0.025, w / 2, 0.96, z + 0.29);
  for (let k = 0; k < 7; k++) b.box(S.gold, 0.03, 0.86, 0.03, w / 2 + (k / 6 - 0.5) * (W - 0.9), 0.06, z + 0.26);
  for (let k = 0; k < 5; k++) b.at(w / 2 + (k / 4 - 0.5) * (W - 1.4), 0, z + 0.85, () => b.lathe(S.gold, [[0.2, 0], [0.2, 0.03], [0.035, 0.07], [0.03, 0.68], [0.12, 0.72]], 0, 0, 0, 14).torus(S.gold, 0.15, 0.012, 0, 0.3, 0, 16).lathe(S.leatherCream, [[0, 0.72], [0.19, 0.72], [0.21, 0.78], [0.18, 0.83], [0, 0.84]], 0, 0, 0, 16));
  // Coupe tower.
  for (let y = 0; y < 5; y++) { const n = 5 - y; for (let i = 0; i < n; i++) for (let j = 0; j < Math.min(n, 3); j++) b.lathe(S.crystal, [[0.03, 0], [0.006, 0.01], [0.006, 0.07], [0.055, 0.1], [0.06, 0.125]], w / 2 + 1.1 + (i - (n - 1) / 2) * 0.125, 1.07 + y * 0.125, z + (j - (Math.min(n, 3) - 1) / 2) * 0.125, 7); }
  b.lathe(S.chrome, [[0.12, 1.07], [0.17, 1.3], [0.18, 1.33]], w / 2 - 1.2, 0, z, 16);
  for (const o of [-0.05, 0.05]) b.at(w / 2 - 1.2 + o, 1.2, z, () => b.cyl(surf('#143a1a', 0.15), 0.04, 0.04, 0.2, 0, 0, 0, 8).cyl(S.gold, 0.025, 0.02, 0.12, 0, 0.2, 0, 8), 0, 0, -o * 7);
  plant(b, 0.6, d - 1, 1); plant(b, w - 0.6, d - 1, 1);
  for (let i = -1; i <= 1; i++) b.mark('sconce', w / 2 + i * 1.7, 1, 1.4).mark('sconce', w / 2 + i * 1.7, 1, 2.9);
  hang(b, w / 2, d * 0.72, 0.9);
} });

/** Marble grotto around a tiered fountain. The water itself is animated by the shell. */
export const grotto = (a: number, c: number, depth = 5): Bay => ({ a, c, depth, floor: S.blackMarble, dress(b, w, d) {
  const x = w / 2, H = 3.1;
  b.box(S.marble, w - 0.7, H, 0.22, x, 0, 0.3, 0.03).box(S.goldLeaf, w - 0.6, 0.08, 0.32, x, H, 0.3, 0.02).box(S.goldLeaf, w - 0.7, 0.05, 0.28, x, 0.5, 0.3);
  b.add(new THREE.CircleGeometry(1.15, 28, 0, Math.PI).translate(x, 1.6, 0.425), S.blackMarble).box(S.blackMarble, 2.3, 1.6, 0.02, x, 0, 0.415);
  b.add(new THREE.TorusGeometry(1.2, 0.08, 8, 30, Math.PI).translate(x, 1.6, 0.44), S.goldLeaf);
  for (const s of [-1, 1]) b.box(S.goldLeaf, 0.15, 1.6, 0.12, x + s * 1.2, 0, 0.44, 0.02);
  b.quad(surf('#fff', 0.4, 0.4, { art: 'crest', layer: Layer.neon, emis: 1.5 }), 0.9, 0.9, x, 2.1, 0.45);
  for (const s of [-1, 1]) for (const o of [1.75, 2.45]) {
    const cx = x + s * o;
    b.box(S.marble, 0.42, 0.22, 0.42, cx, 0, 0.72, 0.03).lathe(S.marble, [[0.17, 0.22], [0.14, 0.32], [0.125, H - 0.5]], cx, 0, 0.72, 18).lathe(S.gold, [[0.13, H - 0.52], [0.16, H - 0.46], [0.13, H - 0.4], [0.23, H - 0.18]], cx, 0, 0.72, 18).box(S.goldLeaf, 0.5, 0.12, 0.5, cx, H - 0.18, 0.72, 0.02);
  }
  b.at(x, 0, d / 2 + 0.25, () => b.put(model('fountain', 3).solid));
  plant(b, 0.75, d - 1.1, 1.3); plant(b, w - 0.75, d - 1.1, 1.3); plant(b, 0.7, 1.8, 1.2); plant(b, w - 0.7, 1.8, 1.2);
  for (const s of [-1, 1]) b.mark('sconce', x + s * 1.6, 1, 1.4).mark('sconce', x + s * 1.6, 1, 3.6).mark('screen', x + s, 1, 2.8);
} });

/** Counting room behind the cage: safes, a strongroom door, deposit boxes and banded cash. */
export const treasury = (a: number, c: number, depth = 3): Bay => ({ a, c, depth, floor: surf('#9a9a9a', 0.4, 0, { layer: Layer.tiles, scale: 0.8 }), dress(b, w) {
  b.at(w / 2, 1.28, 0.34, () => {
    b.box(S.gunmetal, 2.7, 2.6, 0.24, 0, -1.28, -0.08, 0.04);
    const disc = (r: number, h: number, s: Surface, z: number): void => { b.at(0, 0, z, () => b.cyl(s, r, r, h, 0, 0, 0, 40), 0, Math.PI / 2); };
    disc(1.12, 0.12, S.steel, 0.04); disc(0.98, 0.1, S.gunmetal, 0.14); disc(0.45, 0.08, S.brass, 0.23);
    for (let i = 0; i < 16; i++) b.at(0, 0, 0.24, () => b.cyl(S.chrome, 0.045, 0.045, 0.05, 0, 0.82, 0, 8), 0, 0, (i / 16) * Math.PI * 2);
    for (let i = 0; i < 5; i++) b.at(0, 0, 0.36, () => b.rod(S.gold, [0, 0, 0], [0, 0.5, 0], 0.028, 8).sphere(S.gold, 0.055, 0, 0.52, 0, 1, 8), 0, 0, (i / 5) * Math.PI * 2);
  });
  for (const s of [-1, 1]) {
    const x = w / 2 + s * 2.2;
    b.box(S.ebony, 1.35, 2.5, 0.4, x, 0, 0.3, 0.03).box(S.goldLeaf, 1.42, 0.08, 0.46, x, 2.5, 0.3, 0.02);
    for (let y = 0; y < 6; y++) for (let k = 0; k < 4; k++) b.box(S.bronze, 0.29, 0.33, 0.03, x - 0.47 + k * 0.315, 0.15 + y * 0.38, 0.51, 0.012).sphere(S.gold, 0.022, x - 0.47 + k * 0.315, 0.31 + y * 0.38, 0.54, 1, 6);
    b.box(S.steel, 1, 0.05, 0.55, x, 0.75, 1.35, 0.01).box(S.gunmetal, 0.9, 0.75, 0.45, x, 0, 1.35, 0.02);
    for (let i = 0; i < 8; i++) b.box(CASH, 0.2, 0.09 + (i % 3) * 0.08, 0.14, x - 0.36 + (i % 4) * 0.24, 0.8, 1.25 + Math.floor(i / 4) * 0.2, 0.01);
    b.mark('sconce', x, 1, 1.4);
  }
  b.mark('sconce', w / 2, 1, 1.4);
} });

/** Black marble panel with the house crest between gilt fins. */
export function feature(b: Builder, x: number, w: number, H: number): void {
  b.box(S.blackMarble, w, H - 0.5, 0.12, x, 0.02, 0.14, 0.02);
  for (const s of [-1, 1]) { b.box(S.goldLeaf, 0.08, H - 0.5, 0.17, x + (s * w) / 2, 0.02, 0.14, 0.02).box(S.neonAmber, 0.03, H - 0.8, 0.03, x + s * (w / 2 - 0.14), 0.15, 0.22).mark('sconce', x + s * (w / 2 - 0.14), 1.6, 0.7); }
  b.quad(surf('#fff', 0.4, 0, { art: 'crest', layer: Layer.neon, emis: 2.1 }), 1.05, 1.05, x, 2.72, 0.23);
  b.quad(surf('#fff', 0.4, 0, { art: 'neonSyndicate', layer: Layer.neon, emis: 2.2 }), Math.min(3, w * 0.62), Math.min(1.5, w * 0.31), x, 1.5, 0.23);
  b.mark('pink', x, 1.6, 1.4);
}

/** Barred double doors to a wing that has not been bought. */
export function wingDoors(b: Builder, x: number): void {
  b.box(S.goldLeaf, 2.5, 2.75, 0.12, x, 0, 0.1, 0.03).box(S.ebony, 2.2, 2.55, 0.1, x, 0, 0.14, 0.02);
  for (const s of [-1, 1]) {
    b.box(S.mahogany, 1.04, 2.45, 0.08, x + s * 0.54, 0.03, 0.18, 0.02);
    for (const [y, h] of [[0.2, 0.75], [1.15, 1.1]]) b.box(S.goldLeaf, 0.76, h, 0.02, x + s * 0.54, y, 0.22, 0.01).box(S.mahoganyDark, 0.7, h - 0.06, 0.03, x + s * 0.54, y + 0.03, 0.22, 0.01);
    b.rod(S.gold, [x + s * 0.1, 0.85, 0.28], [x + s * 0.1, 1.45, 0.28], 0.022);
  }
  b.box(S.gold, 1.9, 0.07, 0.05, x, 1.02, 0.31, 0.02).box(S.blackGloss, 0.3, 0.34, 0.08, x, 0.88, 0.32, 0.02).quad(surf('#fff', 0.5, 0, { art: 'hoarding', emis: 0.4 }), 1.75, 1.2, x, 3.35, 0.2);
  b.box(S.goldLeaf, 1.9, 1.32, 0.05, x, 2.69, 0.16, 0.02);
}
