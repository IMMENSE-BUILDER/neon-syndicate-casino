import * as THREE from 'three';
import { Builder, surf, type Surface } from './geo';
import { S } from './surfaces';

/** Joint order in the rig texture. Characters face +z, so left is +x. */
export const Bone = { pelvis: 0, spine: 1, chest: 2, head: 3, armL: 4, foreL: 5, handL: 6, armR: 7, foreR: 8, handR: 9, thighL: 10, shinL: 11, footL: 12, thighR: 13, shinR: 14, footR: 15, prop: 16 } as const;
export const PARENT = [-1, 0, 1, 2, 2, 4, 5, 2, 7, 8, 0, 10, 11, 0, 13, 14, -1];
/** Bind-pose joint positions, metres. */
export const JOINT: [number, number, number][] = [
  [0, 0.95, 0], [0, 1.06, -0.005], [0, 1.24, -0.01], [0, 1.5, -0.005],
  [0.185, 1.42, -0.01], [0.2, 1.14, -0.01], [0.2, 0.89, 0], [-0.185, 1.42, -0.01], [-0.2, 1.14, -0.01], [-0.2, 0.89, 0],
  [0.088, 0.92, 0], [0.092, 0.5, 0.005], [0.092, 0.085, -0.01], [-0.088, 0.92, 0], [-0.092, 0.5, 0.005], [-0.092, 0.085, -0.01],
  [0, 0, 0],
];

/** Palette slots written per agent. */
export const Slot = { skin: 1, hair: 2, main: 3, second: 4, shirt: 5, accent: 6 } as const;
const cloth = (slot: number, rough = 0.78, color = '#ffffff'): Surface => surf(color, rough, 0, { slot });
const skin = cloth(Slot.skin, 0.55);
const hair = cloth(Slot.hair, 0.5);
const main = cloth(Slot.main, 0.74);
const second = cloth(Slot.second, 0.82);
const shirt = cloth(Slot.shirt, 0.7);
const accent = cloth(Slot.accent, 0.42);
const shoe = surf('#0d0c0e', 0.24);

/** y, half width, half depth, centre z, centre x. */
type Ring = [number, number, number, number?, number?];
type Skin = (p: THREE.Vector3) => [number, number, number];
const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Smooth tube through elliptical cross-sections, bottom to top, with rounded ends. */
function loft(b: Builder, s: Surface, rings: Ring[], sk: Skin, seg = 12, open = false): void {
  const pos: number[] = [];
  const idx: number[] = [];
  rings.forEach(([y, rx, rz, cz = 0, cx = 0]) => { for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2; pos.push(cx + Math.sin(a) * rx, y, cz + Math.cos(a) * rz); } });
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < seg; i++) {
    const a = r * seg + i, c = r * seg + ((i + 1) % seg);
    idx.push(a, c, a + seg, a + seg, c, c + seg);
  }
  if (!open) for (const [r, dir] of [[0, -1], [rings.length - 1, 1]] as const) {
    const [y, rx, , cz = 0, cx = 0] = rings[r];
    const k = pos.length / 3;
    pos.push(cx, y + dir * rx * 0.25, cz);
    for (let i = 0; i < seg; i++) { const a = r * seg + i, c = r * seg + ((i + 1) % seg); if (dir > 0) idx.push(a, c, k); else idx.push(c, a, k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, s, sk);
}

const at = (rings: Ring[], y: number): [number, number, number] => {
  for (let i = 1; i < rings.length; i++) if (y <= rings[i][0]) {
    const a = rings[i - 1], c = rings[i], t = clamp((y - a[0]) / (c[0] - a[0]));
    return [a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t, (a[3] ?? 0) + ((c[3] ?? 0) - (a[3] ?? 0)) * t];
  }
  const e = rings[rings.length - 1];
  return [e[1], e[2], e[3] ?? 0];
};

/** Panel laid over the front of a torso: per height, left and right x limits. */
function front(b: Builder, s: Surface, torso: Ring[], rows: [number, number, number][], off: number): void {
  const n = 5;
  const pos: number[] = [];
  const idx: number[] = [];
  rows.forEach(([y, x0, x1]) => {
    const [rx, rz, cz] = at(torso, y);
    for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n; pos.push(x, y, cz + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) + off); }
  });
  for (let r = 0; r < rows.length - 1; r++) for (let i = 0; i < n; i++) { const a = r * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + n + 1, a + 1, a + n + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, s, torsoSkin);
}

const torsoSkin: Skin = (p) => (p.y < 1.12 ? [Bone.pelvis, Bone.spine, smooth(0.94, 1.1, p.y)] : [Bone.spine, Bone.chest, smooth(1.12, 1.28, p.y)]);
const armSkin = (side: 1 | -1): Skin => {
  const a = side > 0 ? Bone.armL : Bone.armR;
  return (p) => (p.y > 1.3 ? [a, Bone.chest, smooth(1.37, 1.47, p.y) * 0.5] : [a + 1, a, smooth(1.09, 1.19, p.y)]);
};
const legSkin = (side: 1 | -1): Skin => {
  const t = side > 0 ? Bone.thighL : Bone.thighR;
  return (p) => (p.y > 0.7 ? [t, Bone.pelvis, smooth(0.84, 0.97, p.y) * 0.8] : p.y > 0.3 ? [t + 1, t, smooth(0.44, 0.56, p.y)] : [t + 1, t + 2, 1 - smooth(0.05, 0.12, p.y)]);
};
/** Skirts follow both legs and fold at the knee. */
const skirtSkin: Skin = (p) => {
  const t = p.x >= 0 ? Bone.thighL : Bone.thighR;
  return p.y > 0.6 ? [Bone.pelvis, t, 1 - smooth(0.72, 0.96, p.y)] : [t, t + 1, 1 - smooth(0.42, 0.56, p.y)];
};
const rigid = (bone: number): Skin => () => [bone, bone, 0];

const MALE: Ring[] = [[0.86, 0.15, 0.108], [0.95, 0.152, 0.112], [1.06, 0.143, 0.104], [1.16, 0.158, 0.11, 0.004], [1.29, 0.183, 0.122, 0.006], [1.38, 0.18, 0.112], [1.435, 0.14, 0.09, -0.008], [1.475, 0.07, 0.068, -0.01]];
const FEMALE: Ring[] = [[0.86, 0.152, 0.115], [0.94, 0.156, 0.118, -0.006], [1.02, 0.132, 0.098], [1.1, 0.112, 0.084], [1.2, 0.134, 0.106, 0.012], [1.28, 0.15, 0.122, 0.02], [1.37, 0.15, 0.092, 0.002], [1.43, 0.115, 0.078, -0.008], [1.475, 0.055, 0.056, -0.01]];
const grow = (r: Ring[], k: number): Ring[] => r.map(([y, x, z, c = 0]) => [y, x + k, z + k, c]);

function arms(b: Builder, sleeve: Surface, len: 'long' | 'short' | 'none', k = 1, cuff?: Surface): void {
  for (const s of [-1, 1] as const) {
    const x = 0.2 * s;
    const sk = armSkin(s);
    if (len !== 'long') loft(b, skin, [[0.88, 0.024, 0.024, 0, x], [0.95, 0.031, 0.033, 0, x], [1.07, 0.036, 0.038, -0.004, x], [1.14, 0.034, 0.036, -0.008, x], [1.26, 0.041, 0.044, -0.01, x], [1.38, 0.047, 0.05, -0.01, x * 0.97], [1.43, 0.036, 0.042, -0.01, x * 0.88]], sk, 10);
    if (len === 'long') loft(b, sleeve, [[0.895, 0.034 * k, 0.036 * k, 0, x], [0.98, 0.039 * k, 0.042 * k, 0, x], [1.08, 0.043 * k, 0.047 * k, -0.004, x], [1.15, 0.045 * k, 0.049 * k, -0.008, x], [1.28, 0.051 * k, 0.056 * k, -0.01, x], [1.38, 0.056 * k, 0.062 * k, -0.01, x * 0.97], [1.435, 0.04 * k, 0.05 * k, -0.01, x * 0.86]], sk, 10);
    if (len === 'short') loft(b, sleeve, [[1.24, 0.053, 0.056, -0.01, x], [1.32, 0.054, 0.058, -0.01, x], [1.39, 0.054, 0.06, -0.01, x * 0.97], [1.44, 0.038, 0.048, -0.01, x * 0.86]], sk, 10);
    if (cuff) loft(b, cuff, [[0.878, 0.032, 0.034, 0, x], [0.905, 0.033, 0.035, 0, x]], sk, 10);
    const hand = rigid(s > 0 ? Bone.handL : Bone.handR);
    loft(b, skin, [[0.775, 0.012, 0.028, 0.014, x], [0.8, 0.017, 0.038, 0.01, x], [0.835, 0.019, 0.041, 0.006, x], [0.87, 0.02, 0.028, 0, x], [0.895, 0.022, 0.024, 0, x]], hand, 8);
    loft(b, skin, [[0.805, 0.009, 0.01, 0.052, x - s * 0.012], [0.85, 0.011, 0.013, 0.034, x - s * 0.008]], hand, 6);
  }
}

function legs(b: Builder, s: Surface, k = 1, bare = false, heel = false): void {
  for (const q of [-1, 1] as const) {
    const x = 0.091 * q;
    const sk = legSkin(q);
    if (bare) loft(b, s, [[0.075, 0.028, 0.032, -0.012, x], [0.14, 0.03, 0.034, -0.012, x], [0.3, 0.044, 0.05, -0.016, x], [0.42, 0.041, 0.045, -0.006, x], [0.52, 0.049, 0.052, 0.002, x], [0.72, 0.066, 0.07, 0, x], [0.9, 0.074, 0.085, 0, x * 0.95]], sk, 10);
    else loft(b, s, [[0.045, 0.058 * k, 0.07 * k, 0.004, x], [0.13, 0.054 * k, 0.062 * k, 0, x], [0.3, 0.058 * k, 0.064 * k, -0.006, x], [0.5, 0.061 * k, 0.066 * k, 0.002, x], [0.72, 0.076 * k, 0.083 * k, 0, x], [0.9, 0.083 * k, 0.1 * k, 0, x * 0.93]], sk, 12);
    const foot = rigid(q > 0 ? Bone.footL : Bone.footR);
    const g = new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62);
    g.scale(heel ? 0.034 : 0.046, heel ? 0.05 : 0.062, heel ? 0.105 : 0.135);
    g.rotateX(heel ? 0.28 : 0);
    g.translate(x, heel ? 0.04 : 0.024, 0.045);
    g.computeVertexNormals();
    b.add(g, heel ? accent : shoe, foot);
    if (heel) loft(b, accent, [[0, 0.006, 0.006, -0.05, x], [0.06, 0.014, 0.018, -0.042, x]], foot, 6);
    else { const sole = new THREE.CylinderGeometry(1, 1, 0.02, 14).scale(0.047, 1, 0.136).translate(x, 0.01, 0.045); b.add(sole, surf('#1a1210', 0.6), foot); }
  }
}

/** Shirt front, lapels, tie or bow, and pocket square over a jacket torso. */
function tailoring(b: Builder, t: Ring[], bow: boolean): void {
  front(b, shirt, t, [[1.13, -0.006, 0.006], [1.22, -0.03, 0.03], [1.33, -0.056, 0.056], [1.42, -0.052, 0.052], [1.468, -0.045, 0.045]], 0.004);
  for (const s of [-1, 1]) {
    const row = (y: number, a: number, c: number): [number, number, number] => (s > 0 ? [y, a, c] : [y, -c, -a]);
    front(b, cloth(Slot.main, bow ? 0.22 : 0.6, bow ? '#e8e8f0' : '#c8c8c8'), t, [row(1.12, 0.002, 0.012), row(1.24, 0.03, 0.068), row(1.34, 0.05, 0.096), row(1.38, 0.053, 0.082), row(1.45, 0.046, 0.066)], 0.009);
  }
  if (bow) for (const s of [-1, 1]) loft(b, accent, [[1.438, 0.024, 0.008, 0.085, s * 0.024], [1.462, 0.024, 0.008, 0.085, s * 0.024]], rigid(Bone.chest), 6);
  else front(b, accent, t, [[1.14, -0.004, 0.004], [1.17, -0.02, 0.02], [1.38, -0.012, 0.012], [1.42, -0.018, 0.018], [1.45, -0.015, 0.015]], 0.012);
  front(b, shirt, t, [[1.3, 0.1, 0.13], [1.318, 0.1, 0.132]], 0.011);
}

export type Outfit = 'suit' | 'tux' | 'casual' | 'blouse' | 'gown' | 'cocktail' | 'waistcoat' | 'waitress' | 'coverall' | 'trench' | 'tactical';

const OUTFITS: Record<Outfit, (b: Builder) => void> = {
  suit: (b) => { const t: Ring[] = [[0.8, 0.168, 0.128], ...grow(MALE.slice(1), 0.012)]; legs(b, second); loft(b, main, t, torsoSkin, 16); arms(b, main, 'long', 1, shirt); tailoring(b, t, false); },
  tux: (b) => { const t: Ring[] = [[0.8, 0.166, 0.126], ...grow(MALE.slice(1), 0.011)]; legs(b, second); loft(b, main, t, torsoSkin, 16); arms(b, main, 'long', 1, shirt); tailoring(b, t, true); },
  casual: (b) => {
    const t: Ring[] = [[0.87, 0.165, 0.126], ...grow(MALE.slice(1), 0.01)];
    legs(b, second, 1.02); loft(b, main, t, torsoSkin, 14); arms(b, main, 'short');
    front(b, shirt, t, [[1.38, -0.012, 0.012], [1.44, -0.034, 0.034], [1.47, -0.036, 0.036]], 0.005);
    front(b, accent, t, [[1.1, -0.15, 0.15], [1.15, -0.155, 0.155]], 0.004);
  },
  blouse: (b) => { const t = [[0.88, 0.162, 0.124] as Ring, ...grow(FEMALE.slice(1), 0.009)]; legs(b, second, 0.9); loft(b, main, t, torsoSkin, 14); arms(b, main, 'long', 0.86); front(b, skin, t, [[1.32, -0.01, 0.01], [1.4, -0.034, 0.034], [1.47, -0.042, 0.042]], 0.004); front(b, accent, t, [[0.98, -0.13, 0.13], [1.01, -0.128, 0.128]], 0.005); },
  gown: (b) => {
    loft(b, skin, grow(FEMALE.slice(4), -0.004), torsoSkin, 14); arms(b, main, 'none'); legs(b, skin, 1, true, true);
    loft(b, main, [[0.02, 0.25, 0.26, -0.05], [0.12, 0.225, 0.225, -0.03], [0.32, 0.19, 0.18, -0.01], [0.52, 0.172, 0.15], [0.72, 0.168, 0.138], [0.88, 0.166, 0.13, -0.004], [0.96, 0.158, 0.12, -0.004], [1.06, 0.126, 0.094]], skirtSkin, 22, true);
    loft(b, main, [[1.02, 0.138, 0.104], [1.1, 0.118, 0.09], [1.2, 0.14, 0.112, 0.012], [1.28, 0.156, 0.128, 0.02], [1.325, 0.152, 0.112, 0.012]], torsoSkin, 16, true);
    loft(b, accent, [[1.055, 0.13, 0.098], [1.09, 0.124, 0.095]], torsoSkin, 16, true);
    b.at(0, 1.45, -0.006, () => b.add(new THREE.TorusGeometry(0.056, 0.006, 5, 18).rotateX(Math.PI / 2 - 0.25), surf('#fff4d8', 0.08, 0.6, { emis: 0.4 }), rigid(Bone.chest)));
  },
  cocktail: (b) => {
    loft(b, skin, grow(FEMALE.slice(4), -0.004), torsoSkin, 14); arms(b, main, 'none'); legs(b, skin, 1, true, true);
    loft(b, main, [[0.53, 0.19, 0.16], [0.68, 0.178, 0.146], [0.86, 0.166, 0.13], [0.96, 0.158, 0.122, -0.004], [1.06, 0.126, 0.094]], skirtSkin, 18, true);
    loft(b, main, [[1.02, 0.138, 0.104], [1.1, 0.118, 0.09], [1.2, 0.14, 0.112, 0.012], [1.28, 0.156, 0.128, 0.02], [1.34, 0.152, 0.108, 0.01]], torsoSkin, 16, true);
  },
  waistcoat: (b) => {
    const t = [[0.88, 0.158, 0.12] as Ring, ...grow(MALE.slice(1), 0.004)];
    legs(b, second); loft(b, shirt, t, torsoSkin, 14); arms(b, shirt, 'long', 0.96);
    const v: Ring[] = [[0.92, 0.166, 0.128], [1.06, 0.153, 0.114], [1.16, 0.168, 0.12, 0.004], [1.29, 0.19, 0.13, 0.006], [1.36, 0.182, 0.122, 0.002], [1.42, 0.14, 0.098, -0.006]];
    loft(b, main, v, torsoSkin, 16, true);
    front(b, shirt, v, [[1.2, -0.006, 0.006], [1.3, -0.045, 0.045], [1.4, -0.06, 0.06], [1.45, -0.05, 0.05]], 0.006);
    for (const s of [-1, 1]) loft(b, accent, [[1.435, 0.022, 0.008, 0.088, s * 0.022], [1.458, 0.022, 0.008, 0.088, s * 0.022]], rigid(Bone.chest), 6);
    for (let i = 0; i < 4; i++) front(b, S.gold, v, [[0.99 + i * 0.055, -0.006, 0.006], [1.0 + i * 0.055, -0.006, 0.006]], 0.008);
  },
  waitress: (b) => {
    legs(b, skin, 1, true, true); loft(b, shirt, grow(FEMALE.slice(1), 0.004), torsoSkin, 14); arms(b, shirt, 'short');
    loft(b, second, [[0.55, 0.165, 0.138], [0.72, 0.17, 0.138], [0.88, 0.166, 0.13], [0.96, 0.16, 0.124, -0.004], [1.05, 0.128, 0.096]], skirtSkin, 18, true);
    const v: Ring[] = [[1.0, 0.146, 0.11], [1.1, 0.12, 0.092], [1.2, 0.142, 0.114, 0.012], [1.28, 0.158, 0.13, 0.02], [1.35, 0.154, 0.11, 0.008]];
    loft(b, main, v, torsoSkin, 16, true);
    front(b, shirt, v, [[1.2, -0.004, 0.004], [1.29, -0.04, 0.04], [1.36, -0.052, 0.052]], 0.006);
    for (const s of [-1, 1]) loft(b, accent, [[1.42, 0.019, 0.008, 0.078, s * 0.019], [1.44, 0.019, 0.008, 0.078, s * 0.019]], rigid(Bone.chest), 6);
  },
  coverall: (b) => {
    const t = [[0.84, 0.17, 0.132] as Ring, ...grow(MALE.slice(1), 0.014)];
    legs(b, main, 1.08); loft(b, main, t, torsoSkin, 14); arms(b, main, 'long', 1.05);
    front(b, cloth(Slot.main, 0.6, '#9a9a9a'), t, [[0.9, -0.005, 0.005], [1.42, -0.005, 0.005]], 0.006);
    front(b, accent, t, [[1.26, -0.17, 0.17], [1.29, -0.17, 0.17]], 0.006);
    front(b, S.white, t, [[1.31, 0.06, 0.12], [1.34, 0.06, 0.12]], 0.008);
    loft(b, surf('#4a2f18', 0.6), [[0.98, 0.17, 0.13], [1.03, 0.166, 0.127]], torsoSkin, 14, true);
    for (const s of [-1, 1]) b.at(s * 0.17, 0.9, 0.02, () => b.add(new THREE.BoxGeometry(0.06, 0.12, 0.1), surf('#4a2f18', 0.6), rigid(Bone.pelvis)));
  },
  trench: (b) => {
    const t: Ring[] = [[1.0, 0.17, 0.132], [1.08, 0.158, 0.12], ...grow(MALE.slice(3), 0.02)];
    legs(b, second);
    loft(b, main, [[0.4, 0.215, 0.18], [0.6, 0.198, 0.164], [0.8, 0.184, 0.148], [0.95, 0.172, 0.134], [1.05, 0.162, 0.124]], skirtSkin, 18, true);
    loft(b, main, t, torsoSkin, 16); arms(b, main, 'long', 1.14);
    front(b, shirt, t, [[1.26, -0.004, 0.004], [1.36, -0.032, 0.032], [1.45, -0.046, 0.046]], 0.004); front(b, accent, t, [[1.27, -0.006, 0.006], [1.44, -0.014, 0.014]], 0.009);
    for (const s of [-1, 1]) { const r = (y: number, a: number, c: number): [number, number, number] => (s > 0 ? [y, a, c] : [y, -c, -a]); front(b, cloth(Slot.main, 0.7, '#c4c4c4'), t, [r(1.2, 0.004, 0.03), r(1.33, 0.03, 0.11), r(1.4, 0.04, 0.1), r(1.46, 0.045, 0.075)], 0.014); }
    loft(b, surf('#3a2a1a', 0.5), [[1.03, 0.172, 0.134], [1.075, 0.166, 0.128]], torsoSkin, 16, true);
    loft(b, main, [[1.43, 0.105, 0.09, -0.012], [1.49, 0.085, 0.08, -0.012]], rigid(Bone.chest), 12, true);
  },
  tactical: (b) => {
    legs(b, second, 1.08); loft(b, main, grow(MALE.slice(1), 0.01), torsoSkin, 14); arms(b, main, 'long', 1.1);
    const v: Ring[] = [[1.02, 0.168, 0.138], [1.1, 0.172, 0.142], [1.24, 0.188, 0.152, 0.004], [1.36, 0.18, 0.14], [1.41, 0.14, 0.11]];
    const plate = surf('#1b2026', 0.7);
    loft(b, plate, v, torsoSkin, 14, true);
    for (const [x, y] of [[-0.09, 1.1], [0, 1.1], [0.09, 1.1]]) b.at(x, y, 0.158, () => b.add(new THREE.BoxGeometry(0.07, 0.11, 0.045), surf('#262c33', 0.75), rigid(Bone.spine)));
    b.at(0.1, 1.33, 0.13, () => b.add(new THREE.BoxGeometry(0.04, 0.09, 0.03), S.blackMetal, rigid(Bone.chest)));
    front(b, accent, v, [[1.27, -0.09, 0.05], [1.31, -0.09, 0.05]], 0.006);
    loft(b, surf('#101316', 0.6), [[0.96, 0.17, 0.13], [1.01, 0.167, 0.128]], torsoSkin, 14, true);
    for (const s of [-1, 1] as const) loft(b, plate, [[0.44, 0.07, 0.078, 0.008, 0.092 * s], [0.56, 0.074, 0.082, 0.01, 0.092 * s]], legSkin(s), 10);
    b.at(-0.19, 0.84, 0, () => b.add(new THREE.BoxGeometry(0.05, 0.16, 0.09), S.blackMetal, rigid(Bone.thighR)));
  },
};

export type Hair = 'crop' | 'part' | 'bald' | 'long' | 'bun' | 'bob' | 'fedora' | 'cap' | 'mask';

const cap = (b: Builder, s: Surface, k: number, y: number, tilt: number, cut: number): void => {
  const g = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI * cut);
  g.scale(0.089 * k, 0.106 * k, 0.106 * k).rotateX(-tilt).translate(0, y, -0.008);
  g.computeVertexNormals();
  b.add(g, s);
};

function face(b: Builder): void {
  b.bone = Bone.head;
  b.cyl(skin, 0.05, 0.043, 0.12, 0, 1.44, -0.008, 12);
  loft(b, skin, [[1.522, 0.03, 0.034, 0.03], [1.54, 0.05, 0.058, 0.018], [1.57, 0.066, 0.078, 0.006], [1.62, 0.077, 0.092, 0], [1.665, 0.08, 0.096, -0.004], [1.71, 0.072, 0.086, -0.008], [1.74, 0.045, 0.056, -0.008]], rigid(Bone.head), 16);
  loft(b, skin, [[1.598, 0.014, 0.013, 0.097], [1.612, 0.013, 0.014, 0.096], [1.645, 0.007, 0.008, 0.088]], rigid(Bone.head), 6);
  for (const s of [-1, 1]) {
    b.sphere(skin, 0.017, s * 0.079, 1.625, -0.004, 1.5, 8);
    b.sphere(surf('#f2efe8', 0.3), 0.0115, s * 0.03, 1.643, 0.082, 0.75, 8).sphere(surf('#1c120c', 0.2), 0.0075, s * 0.03, 1.643, 0.0905, 0.95, 6);
    b.box(hair, 0.034, 0.007, 0.012, s * 0.031, 1.663, 0.087);
  }
  b.box(surf('#b8706a', 0.5, 0, { slot: Slot.skin }), 0.034, 0.008, 0.01, 0, 1.567, 0.08, 0.003);
}

const HAIR: Record<Hair, (b: Builder) => void> = {
  bald: (b) => { b.sphere(surf('#e8e0d8', 0.3, 0, { slot: Slot.skin }), 0.04, 0, 1.722, -0.01, 0.6, 10); },
  crop: (b) => { cap(b, hair, 1.05, 1.668, 0.42, 0.52); },
  part: (b) => { cap(b, hair, 1.06, 1.668, 0.34, 0.52); b.at(0.02, 1.745, 0.045, () => b.sphere(hair, 0.05, 0, 0, 0, 0.45, 12), 0.5, 0.35, -0.15); },
  long: (b) => { cap(b, hair, 1.08, 1.668, 0.42, 0.55); loft(b, hair, [[1.33, 0.05, 0.02, -0.1], [1.42, 0.082, 0.032, -0.096], [1.54, 0.09, 0.05, -0.07], [1.66, 0.09, 0.07, -0.045]], (p) => [Bone.head, Bone.chest, (1 - smooth(1.4, 1.55, p.y)) * 0.7], 14); },
  bun: (b) => { cap(b, hair, 1.05, 1.668, 0.5, 0.54); b.sphere(hair, 0.045, 0, 1.735, -0.095, 0.9, 12); },
  bob: (b) => { cap(b, hair, 1.09, 1.668, 0.4, 0.54); for (const s of [-1, 1]) loft(b, hair, [[1.53, 0.012, 0.05, -0.02, s * 0.078], [1.6, 0.02, 0.07, -0.028, s * 0.08], [1.68, 0.016, 0.07, -0.02, s * 0.078]], rigid(Bone.head), 10); loft(b, hair, [[1.52, 0.07, 0.022, -0.082], [1.66, 0.082, 0.04, -0.07]], rigid(Bone.head), 12); },
  fedora: (b) => {
    const f = cloth(Slot.accent, 0.8);
    cap(b, hair, 1.03, 1.66, 0.6, 0.5);
    b.add(new THREE.CylinderGeometry(0.158, 0.15, 0.012, 28).scale(1, 1, 1.12).rotateX(0.08).translate(0, 1.7, 0), f);
    loft(b, f, [[1.7, 0.095, 0.112, -0.005], [1.77, 0.086, 0.1, -0.005], [1.81, 0.066, 0.086, -0.002], [1.815, 0.02, 0.05, 0]], rigid(Bone.head), 16);
    loft(b, surf('#15110e', 0.5), [[1.704, 0.098, 0.115, -0.005], [1.735, 0.094, 0.11, -0.005]], rigid(Bone.head), 16, true);
  },
  cap: (b) => { const f = cloth(Slot.accent, 0.75); cap(b, hair, 1.02, 1.655, 0.6, 0.5); cap(b, f, 1.1, 1.678, 0.12, 0.46); b.add(new THREE.CylinderGeometry(0.09, 0.09, 0.01, 16, 1, false, -Math.PI / 2, Math.PI).scale(0.9, 1, 1.0).rotateX(0.18).translate(0, 1.69, 0.07), f); },
  mask: (b) => {
    const k = surf('#101215', 0.8);
    b.sphere(k, 0.1, 0, 1.64, -0.002, 1.2, 16);
    b.box(surf('#c89a78', 0.6, 0, { slot: Slot.skin }), 0.1, 0.026, 0.02, 0, 1.632, 0.088, 0.008).box(surf('#15110e', 0.2), 0.018, 0.012, 0.02, -0.027, 1.64, 0.091).box(surf('#15110e', 0.2), 0.018, 0.012, 0.02, 0.027, 1.64, 0.091);
    cap(b, surf('#22272c', 0.55), 1.24, 1.66, 0.12, 0.5);
    b.box(surf('#22272c', 0.55), 0.03, 0.03, 0.03, 0, 1.73, 0.12, 0.006);
  },
};

export type Prop = 'tray' | 'cart' | 'rifle' | 'pistol' | 'flash' | 'glass' | 'wrench' | 'tablet' | 'bag' | 'earpiece' | 'cards';

const PROPS: Record<Prop, (b: Builder) => void> = {
  tray: (b) => {
    b.cyl(S.chrome, 0.17, 0.185, 0.012, 0, 0.02, 0, 24).torus(S.chrome, 0.183, 0.006, 0, 0.035, 0, 24);
    for (let i = 0; i < 5; i++) { const a = i * 1.26, x = Math.sin(a) * 0.1, z = Math.cos(a) * 0.1; b.cyl(S.crystal, 0.02, 0.02, 0.004, x, 0.034, z, 8).cyl(S.crystal, 0.003, 0.003, 0.05, x, 0.036, z, 5).cyl(surf(i % 2 ? '#f6cf72' : '#d8413c', 0.1, 0, { emis: 0.45 }), 0.01, 0.024, 0.06, x, 0.085, z, 8); }
  },
  cart: (b) => {
    // Armoured cash cart with a push bar at the back.
    b.box(S.gunmetal, 0.62, 0.62, 0.86, 0, 0.16, 0, 0.03).box(S.steel, 0.66, 0.05, 0.9, 0, 0.78, 0, 0.015).box(S.steel, 0.66, 0.05, 0.9, 0, 0.13, 0, 0.015);
    for (const s of [-1, 1]) { b.box(S.steel, 0.02, 0.5, 0.36, s * 0.315, 0.22, 0.2, 0.008).box(S.steel, 0.02, 0.5, 0.36, s * 0.315, 0.22, -0.2, 0.008).box(S.brass, 0.03, 0.06, 0.05, s * 0.32, 0.46, 0.02); b.rod(S.chrome, [s * 0.26, 0.78, -0.42], [s * 0.26, 1.02, -0.56], 0.014).box(surf('#fff', 0.7, 0, { art: 'hazard' }), 0.02, 0.05, 0.8, s * 0.316, 0.74, 0); }
    b.rod(S.chrome, [-0.27, 1.02, -0.56], [0.27, 1.02, -0.56], 0.017);
    for (const x of [-0.25, 0.25]) for (const z of [-0.34, 0.34]) b.at(x, 0.065, z, () => b.cyl(S.blackMetal, 0.065, 0.065, 0.04, 0, -0.02, 0, 14), 0, 0, Math.PI / 2);
    for (let i = 0; i < 6; i++) b.box(surf('#cdd6b4', 0.8), 0.17, 0.07, 0.24, -0.19 + (i % 3) * 0.19, 0.83, i < 3 ? -0.15 : 0.15, 0.008).box(surf('#e6d29a', 0.7), 0.04, 0.074, 0.245, -0.19 + (i % 3) * 0.19, 0.83, i < 3 ? -0.15 : 0.15);
  },
  rifle: (b) => { b.box(S.blackMetal, 0.04, 0.075, 0.3, 0, -0.01, 0.06, 0.008).box(S.blackMetal, 0.03, 0.06, 0.2, 0, -0.01, -0.18, 0.01).box(S.blackMetal, 0.028, 0.15, 0.05, 0, -0.14, 0.09, 0.008).box(S.plastic, 0.034, 0.05, 0.2, 0, 0.0, 0.3, 0.008).rod(S.gunmetal, [0, 0.03, 0.38], [0, 0.03, 0.58], 0.011).cyl(S.blackMetal, 0.018, 0.018, 0.09, 0, 0, 0, 8).box(S.blackMetal, 0.026, 0.035, 0.12, 0, 0.075, 0.06, 0.006); },
  pistol: (b) => { b.box(S.blackMetal, 0.026, 0.036, 0.2, 0, 0.02, 0.09, 0.006).box(S.plastic, 0.026, 0.11, 0.045, 0, -0.08, 0.02, 0.008); },
  flash: (b) => { const f = surf('#ffd27a', 0.5, 0, { emis: 9 }); for (let i = 0; i < 3; i++) b.at(0, 0.03, 0.62, () => b.add(new THREE.OctahedronGeometry(0.07).scale(0.5, 0.35, 2.4).translate(0, 0, 0.12), f), 0, 0, i * 1.05); },
  glass: (b) => { b.cyl(S.crystal, 0.026, 0.03, 0.085, 0, -0.03, 0, 10).cyl(surf('#d88a2a', 0.1, 0, { emis: 0.35 }), 0.024, 0.027, 0.055, 0, -0.026, 0, 10); },
  wrench: (b) => { b.box(S.chrome, 0.022, 0.012, 0.22, 0, 0, 0.08, 0.004).add(new THREE.TorusGeometry(0.026, 0.01, 6, 12, Math.PI * 1.5).rotateX(Math.PI / 2).translate(0, 0.006, 0.21), S.chrome); },
  tablet: (b) => { b.at(0, 0.03, 0.06, () => b.box(S.blackGloss, 0.2, 0.012, 0.27, 0, 0, 0, 0.004).quad(surf('#5ad0ff', 0.2, 0, { emis: 1.1 }), 0.17, 0.23, 0, 0.0135, 0, true), 0, 0.5); },
  bag: (b) => { b.bone = Bone.chest; b.at(0, 1.2, -0.24, () => { b.add(new THREE.CapsuleGeometry(0.15, 0.3, 6, 14).rotateZ(Math.PI / 2 - 0.35).scale(1, 1, 0.85), surf('#22262b', 0.85)); b.box(surf('#c9d2ae', 0.8), 0.16, 0.06, 0.12, 0.05, 0.13, 0, 0.008); }); b.tube(surf('#14171a', 0.8), [[0.16, 1.34, -0.14], [0.12, 1.43, 0.02], [0, 1.3, 0.15], [-0.13, 1.1, 0.12]], 0.014, 16, 6); },
  earpiece: (b) => { b.bone = Bone.head; b.sphere(surf('#e8e8e8', 0.4), 0.013, 0.09, 1.622, 0.006, 1, 6).tube(surf('#d8d8d8', 0.4), [[0.09, 1.61, -0.01], [0.075, 1.55, -0.04], [0.06, 1.48, -0.05]], 0.004, 8, 4); },
  cards: (b) => { for (let i = 0; i < 2; i++) b.at((i - 0.5) * 0.03, 0.03, 0.03 + i * 0.003, () => b.box(S.white, 0.062, 0.088, 0.002, 0, 0, 0).box(surf('#7a1022', 0.5), 0.052, 0.078, 0.003, 0, 0.005, 0.0005), 0, -0.4, (0.5 - i) * 0.35); },
};

export const buildOutfit = (o: Outfit): THREE.BufferGeometry => { const b = new Builder(); OUTFITS[o](b); return b.build(); };
export const buildHair = (h: Hair): THREE.BufferGeometry => { const b = new Builder(); b.bone = Bone.head; if (h !== 'mask') face(b); b.bone = Bone.head; HAIR[h](b); return b.build(); };
export const buildProp = (p: Prop): THREE.BufferGeometry => { const b = new Builder(); b.bone = Bone.prop; PROPS[p](b); return b.build(); };

export const OUTFIT_NAMES = Object.keys(OUTFITS) as Outfit[];
export const HAIR_NAMES = Object.keys(HAIR) as Hair[];
export const PROP_NAMES = Object.keys(PROPS) as Prop[];
