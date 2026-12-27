import { Rng } from '../core/rng';

/** Edge of each generated tile, pixels. */
export const TILE = 1024;
const S = TILE;

type Px = [number, number, number];
/** Per-pixel surface: colour 0..255, roughness multiplier (1 neutral, up to 2) and height in metres-ish units. */
interface Tile { rgb: Uint8ClampedArray; rough: Float32Array; height: Float32Array; bump: number }

function lattice(seed: number, n: number): Float32Array {
  const r = new Rng(seed);
  return Float32Array.from({ length: n * n }, () => r.next());
}

/** Tileable fractal value noise in 0..1. */
function fbm(seed: number, freq: number, octaves: number, stretchX = 1): Float32Array {
  const out = new Float32Array(S * S);
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const fy = freq << o;
    const fx = Math.max(1, Math.round(fy * stretchX));
    const n = Math.max(fx, fy);
    if (n > S) break;
    const g = lattice(seed + o * 101, n);
    const ix0 = new Int32Array(S), ix1 = new Int32Array(S), tx = new Float32Array(S);
    for (let x = 0; x < S; x++) {
      const u = (x / S) * fx; const i = Math.floor(u); const t = u - i;
      ix0[x] = i % fx; ix1[x] = (i + 1) % fx; tx[x] = t * t * (3 - 2 * t);
    }
    // Each lattice row is stretched to full width once, then rows are blended.
    const blend = (row: number): Float32Array => {
      const r = new Float32Array(S);
      const a = row * n;
      for (let x = 0; x < S; x++) r[x] = g[a + ix0[x]] + (g[a + ix1[x]] - g[a + ix0[x]]) * tx[x];
      return r;
    };
    let at = 0, p = blend(0), q = blend(1 % fy);
    for (let y = 0; y < S; y++) {
      const v = (y / S) * fy; const j = Math.floor(v); const t = v - j; const ty = t * t * (3 - 2 * t);
      if (j !== at) { p = j === at + 1 ? q : blend(j % fy); q = blend((j + 1) % fy); at = j; }
      for (let x = 0, k = y * S; x < S; x++, k++) out[k] += (p[x] + (q[x] - p[x]) * ty) * amp;
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const step = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a: Px, b: Px, t: number): Px => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

function make(bump: number, at: (x: number, y: number, i: number) => { c: Px; r: number; h: number }): Tile {
  const rgb = new Uint8ClampedArray(S * S * 3);
  const rough = new Float32Array(S * S);
  const height = new Float32Array(S * S);
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
    const p = at(x, y, i);
    rgb[i * 3] = p.c[0]; rgb[i * 3 + 1] = p.c[1]; rgb[i * 3 + 2] = p.c[2];
    rough[i] = p.r; height[i] = p.h;
  }
  return { rgb, rough, height, bump };
}

/** Domain-warped ridges read as mineral veins. */
function veins(seed: number): { vein: Float32Array; cloud: Float32Array } {
  const wx = fbm(seed, 3, 5);
  const wy = fbm(seed + 7, 3, 5);
  const base = fbm(seed + 13, 3, 4);
  const fine = fbm(seed + 29, 7, 4);
  const vein = new Float32Array(S * S);
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
    const sx = ((x + (wx[i] - 0.5) * 420) % S + S) % S | 0;
    const sy = ((y + (wy[i] - 0.5) * 420) % S + S) % S | 0;
    const j = sy * S + sx;
    const a = 1 - Math.min(1, Math.abs(base[j] - 0.5) * 24);
    const b = 1 - Math.min(1, Math.abs(fine[j] - 0.52) * 30);
    vein[i] = Math.max(a * a * step(0.35, 0.62, wx[i]), b * b * 0.55 * step(0.4, 0.65, wy[i]));
  }
  return { vein, cloud: fbm(seed + 41, 2, 5) };
}

const wood = (): Tile => {
  const warp = fbm(11, 2, 4);
  const grain = fbm(12, 4, 6, 24);
  const fine = fbm(13, 8, 5, 40);
  return make(2.2, (x, _y, i) => {
    const ring = 0.5 + 0.5 * Math.sin((x / S) * Math.PI * 2 * 7 + warp[i] * 16);
    const t = ring * 0.4 + grain[i] * 0.45 + fine[i] * 0.25;
    const pore = step(0.66, 0.78, fine[i]);
    return { c: mix3(mix3([58, 22, 11], [132, 62, 30], t), [32, 12, 7], pore * 0.6), r: 0.9 + pore * 0.5 + grain[i] * 0.2, h: -pore * 0.5 + grain[i] * 0.2 };
  });
};

const marble = (): Tile => {
  const { vein, cloud } = veins(21);
  return make(0.35, (_x, _y, i) => {
    const c = mix3([246, 239, 226], [206, 196, 182], step(0.35, 0.75, cloud[i]));
    return { c: mix3(c, [146, 124, 98], Math.min(1, vein[i] * 0.85)), r: 0.9 + vein[i] * 0.5 + cloud[i] * 0.15, h: -vein[i] * 0.15 };
  });
};

const blackMarble = (): Tile => {
  const { vein, cloud } = veins(33);
  return make(0.3, (_x, _y, i) => ({ c: mix3(mix3([14, 13, 16], [38, 36, 40], cloud[i] * cloud[i]), [206, 176, 122], vein[i] * 0.8), r: 0.95 + vein[i] * 0.3, h: -vein[i] * 0.1 }));
};

/** Deep-buttoned diamond tufting, 4 diamonds per tile. */
const leather = (): Tile => {
  const g = fbm(44, 48, 3);
  const N = 4;
  return make(20, (x, y, i) => {
    const u = (x / S) * N, v = (y / S) * N;
    const a = Math.abs(((u + v) % 1) - 0.5) * 2, b = Math.abs((((u - v) % 1) + 1) % 1 - 0.5) * 2;
    // a and b reach 1 along the seams.
    const seam = Math.max(a, b);
    const puff = Math.sqrt(Math.max(0, (1 - a ** 3) * (1 - b ** 3)));
    const fu = Math.abs(((u * 1) % 1) - 0.5) * 2, fv = Math.abs(((v * 1) % 1) - 0.5) * 2;
    const btn = Math.min(Math.hypot(1 - fu, fv), Math.hypot(fu, 1 - fv));
    const button = 1 - step(0.09, 0.13, btn);
    const shade = 150 + 105 * puff;
    const k = shade * (1 - 0.5 * step(0.93, 1, seam)) * (1 - 0.25 * button);
    return { c: [k, k, k], r: 0.85 + (1 - puff) * 0.5 + g[i] * 0.15, h: puff * 0.9 + button * 0.25 + g[i] * 0.02 };
  });
};

const felt = (): Tile => {
  const g = fbm(55, 128, 3);
  const c = fbm(56, 4, 4);
  return make(1.2, (_x, _y, i) => { const k = 205 + 50 * g[i] * 0.7 + c[i] * 22; return { c: [k, k, k], r: 1, h: g[i] * 0.4 }; });
};

const brushed = (): Tile => {
  const g = fbm(66, 256, 2, 0.015);
  const c = fbm(67, 3, 4);
  return make(0.5, (_x, _y, i) => { const k = 205 + 50 * g[i]; return { c: [k, k, k], r: 0.7 + g[i] * 0.5 + c[i] * 0.3, h: g[i] * 0.3 }; });
};

const concrete = (): Tile => {
  const big = fbm(77, 2, 6);
  const fine = fbm(78, 40, 4);
  const stain = fbm(79, 3, 5);
  const crack = veins(80).vein;
  return make(3, (x, y, i) => {
    const pit = step(0.68, 0.8, fine[i]);
    const seam = Math.max(1 - step(0, 5, Math.min(x % 512, 512 - (x % 512))), 1 - step(0, 5, Math.min(y % 512, 512 - (y % 512))));
    const k = 118 + big[i] * 60 + fine[i] * 26 - pit * 30 - step(0.52, 0.75, stain[i]) * 13 - seam * 30 - step(0.55, 0.8, crack[i]) * 12;
    return { c: [k * 0.98, k, k * 1.01], r: 1.05 - step(0.52, 0.7, stain[i]) * 0.45, h: big[i] * 0.3 + fine[i] * 0.2 - pit * 0.4 - seam * 0.8 - step(0.55, 0.8, crack[i]) * 0.2 };
  });
};

const fabric = (): Tile => {
  const g = fbm(88, 64, 3);
  return make(3, (x, y, i) => { const w = 0.5 + 0.25 * (Math.sin((x / S) * Math.PI * 256) + Math.sin((y / S) * Math.PI * 256)); const k = 195 + 42 * w + 18 * g[i]; return { c: [k, k, k], r: 1, h: w * 0.35 + g[i] * 0.2 }; });
};

const rock = (): Tile => {
  const a = fbm(99, 3, 8);
  const b = fbm(100, 8, 6);
  const c = fbm(101, 2, 5);
  return make(16, (_x, y, i) => {
    const ridge = 1 - Math.abs(a[i] * 2 - 1);
    const strata = 0.5 + 0.5 * Math.sin((y / S) * Math.PI * 12 + c[i] * 14);
    return { c: mix3(mix3([42, 34, 28], [104, 86, 68], b[i] * 0.7 + ridge * 0.3), [66, 58, 54], strata * 0.5), r: 1.1, h: ridge * 0.9 + b[i] * 0.7 + strata * 0.15 };
  });
};

const tiles = (): Tile => {
  const g = fbm(121, 60, 3);
  const c = fbm(122, 3, 4);
  const q = S / 4;
  return make(3, (x, y, i) => {
    const e = Math.min(x % q, q - (x % q), y % q, q - (y % q));
    const gap = 1 - step(1, 5, e);
    const id = ((Math.floor(x / q) * 7 + Math.floor(y / q) * 13) % 5) * 4;
    const k = 120 + id + g[i] * 20 + c[i] * 24 - gap * 70;
    return { c: [k * 0.96, k, k * 1.05], r: 0.8 + c[i] * 0.4, h: -gap + g[i] * 0.06 };
  });
};

const cash = (): Tile => {
  const g = fbm(131, 8, 5, 0.2);
  return make(5, (x, y, i) => {
    // Bundles 1/4 tile wide and 1/8 tall with paper bands.
    const row = Math.floor(y / 128);
    const bx = (x + (row % 2) * 64) % 256;
    const by = y % 128;
    const edge = Math.min(bx, 256 - bx, by, 128 - by);
    const gap = 1 - step(1, 7, edge);
    const leaf = 0.5 + 0.5 * Math.sin(y * 1.3 + g[i] * 9);
    const band = bx > 108 && bx < 150 ? 1 : 0;
    const c = mix3(mix3([150, 164, 128], [206, 212, 178], leaf * 0.7 + g[i] * 0.3), [232, 214, 160], band);
    return { c: mix3(c, [46, 52, 38], gap * 0.9), r: 1, h: -gap + leaf * 0.15 + band * 0.2 };
  });
};

const steel = (): Tile => {
  const g = fbm(141, 128, 3, 0.05);
  const c = fbm(142, 3, 6);
  const s = fbm(143, 20, 4);
  return make(1, (_x, _y, i) => { const wear = step(0.55, 0.72, c[i]); const k = 188 + g[i] * 34 - wear * 34 - step(0.66, 0.74, s[i]) * 26; return { c: [k, k * 1.005, k * 1.01], r: 0.75 + wear * 0.6 + g[i] * 0.3, h: g[i] * 0.15 - wear * 0.05 }; });
};

/** The page always has a normal canvas; only workers depend on OffscreenCanvas, which older browsers lack. */
function canvas2d(): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  if (typeof document === 'undefined') return new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true })!;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  return canvas.getContext('2d', { willReadFrequently: true })!;
}

/** Damask motif drawn with curves, then given pile and relief from its own luminance. */
function carpet(ground: string, deep: string, gold: string, accent: string, seed: number): Tile {
  const c = canvas2d();
  c.fillStyle = ground; c.fillRect(0, 0, S, S);
  const wrap = (x: number, y: number, fn: () => void): void => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { c.save(); c.translate(x + i * S, y + j * S); fn(); c.restore(); }
  };
  const leaf = (len: number, wide: number, bend: number): void => { c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(wide, -len * 0.3, wide * 0.8 + bend, -len * 0.75, bend, -len); c.bezierCurveTo(-wide * 0.5 + bend * 0.4, -len * 0.7, -wide * 0.7, -len * 0.3, 0, 0); };
  const scroll = (dir: number, s: number): void => {
    c.beginPath(); c.moveTo(0, 0);
    c.bezierCurveTo(40 * dir * s, -60 * s, 120 * dir * s, -70 * s, 128 * dir * s, -10 * s);
    c.bezierCurveTo(130 * dir * s, 40 * s, 70 * dir * s, 44 * s, 66 * dir * s, 4 * s);
    c.bezierCurveTo(66 * dir * s, -20 * s, 98 * dir * s, -22 * s, 98 * dir * s, 2 * s);
    c.stroke();
  };
  const half = S / 2;
  // Ogee lattice ribbons.
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const [w, col] of [[40, deep], [15, gold], [5, ground]] as const) {
    c.strokeStyle = col; c.lineWidth = w;
    for (let k = 0; k < 2; k++) for (const m of [1, -1]) {
      wrap(k * half, 0, () => { c.beginPath(); c.moveTo(0, 0); for (let y = 0; y <= S; y += 16) c.lineTo(m * Math.sin((y / S) * Math.PI * 2) * half * 0.46, y); c.stroke(); });
    }
  }
  const medallion = (s: number): void => {
    for (let r = 0; r < 8; r++) { c.save(); c.rotate((r * Math.PI) / 4); c.fillStyle = r % 2 ? accent : deep; leaf(128 * s, 40 * s, 10); c.fill(); c.strokeStyle = gold; c.lineWidth = 6 * s; c.stroke(); c.restore(); }
    for (let r = 0; r < 4; r++) { c.save(); c.rotate((r * Math.PI) / 2 + Math.PI / 4); c.strokeStyle = gold; c.lineWidth = 9 * s; scroll(1, 0.8 * s); scroll(-1, 0.8 * s); c.restore(); }
    for (let r = 0; r < 8; r++) { c.save(); c.rotate((r * Math.PI) / 4 + Math.PI / 8); c.fillStyle = gold; leaf(66 * s, 14 * s, 0); c.fill(); c.restore(); }
    c.fillStyle = gold; c.beginPath(); c.arc(0, 0, 25 * s, 0, 7); c.fill(); c.fillStyle = accent; c.beginPath(); c.arc(0, 0, 15 * s, 0, 7); c.fill();
  };
  for (const [x, y] of [[0, half / 2], [half, half * 1.5], [half, half / 2], [0, half * 1.5]] as const) wrap(x, y, () => medallion(y < half === (x === 0) ? 1.02 : 0.72));
  for (const [x, y] of [[half / 2, 0], [half * 1.5, 0], [half / 2, half], [half * 1.5, half]] as const) wrap(x, y, () => {
    for (let r = 0; r < 4; r++) { c.save(); c.rotate((r * Math.PI) / 2); c.fillStyle = gold; leaf(74, 20, 8); c.fill(); c.fillStyle = deep; leaf(52, 10, 4); c.fill(); c.restore(); }
  });
  // Vine scrolls fill the ground between motifs.
  for (const [x, y] of [[0.25, 0.125], [0.75, 0.125], [0.25, 0.375], [0.75, 0.375], [0.25, 0.625], [0.75, 0.625], [0.25, 0.875], [0.75, 0.875], [0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]] as const) wrap(x * S, y * S, () => {
    c.lineWidth = 7;
    for (let r = 0; r < 4; r++) { c.save(); c.rotate((r * Math.PI) / 2 + 0.4); c.strokeStyle = accent; scroll(1, 0.95); c.strokeStyle = gold; c.lineWidth = 4; scroll(-1, 0.62); c.restore(); }
    c.fillStyle = gold; c.beginPath(); c.arc(0, 0, 9, 0, 7); c.fill();
  });
  const px = c.getImageData(0, 0, S, S).data;
  const pile = fbm(seed, 180, 2);
  const wear = fbm(seed + 3, 3, 5);
  return make(5, (_x, _y, i) => {
    const l = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 765;
    const k = 0.72 + pile[i] * 0.36 + wear[i] * 0.16;
    return { c: [px[i * 4] * k, px[i * 4 + 1] * k, px[i * 4 + 2] * k], r: 1, h: pile[i] * 0.7 + l * 0.5 };
  });
}

/** Order must match `Layer` in geo.ts, starting at 1. */
const RECIPES: (() => Tile)[] = [
  wood, marble, blackMarble, leather, felt, brushed, concrete, fabric, rock,
  () => carpet('#560a1a', '#2c0615', '#94642e', '#42143e', 151), () => carpet('#33153f', '#241030', '#6d5136', '#451a48', 161),
  tiles, cash, steel,
];
export const LAYERS = RECIPES.length;
/** Slowest layers first, so no worker is left finishing one alone. */
export const ORDER = [6, 8, 1, 2, 9, 10, 0, 13, 3, 12, 11, 5, 4, 7];

export interface Layer { albedo: Uint8Array; normal: Uint8Array }

/** One texture-array layer: albedo with roughness in alpha, and tangent-space normals. */
export function paintLayer(l: number): Layer {
  const albedo = new Uint8Array(S * S * 4);
  const normal = new Uint8Array(S * S * 4);
  const t = RECIPES[l]();
  for (let y = 0, i = 0; y < S; y++) {
    const up = ((y + 1) % S) * S, dn = ((y + S - 1) % S) * S;
    for (let x = 0; x < S; x++, i++) {
      const k = i * 4;
      albedo[k] = t.rgb[i * 3]; albedo[k + 1] = t.rgb[i * 3 + 1]; albedo[k + 2] = t.rgb[i * 3 + 2];
      albedo[k + 3] = Math.max(0, Math.min(255, t.rough[i] * 127.5));
      const dx = (t.height[y * S + ((x + S - 1) % S)] - t.height[y * S + ((x + 1) % S)]) * t.bump;
      const dy = (t.height[dn + x] - t.height[up + x]) * t.bump;
      const n = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
      normal[k] = 127.5 + dx * n; normal[k + 1] = 127.5 + dy * n; normal[k + 2] = 127.5 + n; normal[k + 3] = 255;
    }
  }
  return { albedo, normal };
}
