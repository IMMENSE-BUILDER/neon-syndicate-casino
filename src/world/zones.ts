import * as THREE from 'three';
import { cellAt, CHECKPOINTS, LANDMARKS, PLANS } from '../core/floors';
import type { FloorId } from '../core/types';

const PX = 12;

const box = (x: number, z: number, x0: number, z0: number, x1: number, z1: number): number => {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const dx = Math.abs(x - cx) - (x1 - x0) / 2, dz = Math.abs(z - cz) - (z1 - z0) / 2;
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
};
/** Polynomial smooth minimum: rounds the inner corners where two walkways meet. */
const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Metres into the carpet, negative on stone. Coordinates are in cells. */
export function carpetDistance(floor: FloorId, x: number, z: number): number {
  if (floor === '2F') return smin(box(x, z, -9, -9, 45, 4), box(x, z, 13, -9, 16, 40), 2.4);
  let d = Math.hypot(x - 24, z - 19) - 6.7;
  d = smin(d, box(x, z, 22, -9, 26, 50), 2.6);
  d = smin(d, box(x, z, -9, 17, 60, 21), 2.6);
  d = smin(d, box(x, z, -9, -9, 60, 5), 2.4);
  return smin(d, box(x, z, -9, 35, 60, 50), 2.4);
}

/** Bakes the floor zones the floor shader reads. See `Materials.floor` for channel meaning. */
const baked = new Map<FloorId, THREE.DataTexture>();
export function zoneMap(floor: FloorId): THREE.DataTexture {
  const had = baked.get(floor);
  if (had) return had;
  const p = PLANS[floor];
  const w = p.w * PX;
  const h = p.d * PX;
  const data = new Uint16Array(w * h * 4);
  const half = THREE.DataUtils.toHalfFloat;
  const v = LANDMARKS.vaultRoom;
  const o = LANDMARKS.cctvRoom;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = (i + 0.5) / PX;
    const z = (j + 0.5) / PX;
    const k = (j * w + i) * 4;
    if (floor !== 'B1') {
      data[k] = half(carpetDistance(floor, x, z));
      data[k + 1] = half(9);
      continue;
    }
    const so = -box(x, z, o.x0, o.z0, o.x1 + 1, o.z1 + 1);
    const sv = -box(x, z, v.x0, v.z0, v.x1 + 1, v.z1 + 1);
    data[k] = half(so > sv ? Math.max(0, 1 + so) : -Math.max(0, 1 + sv));
    let wall = 2;
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const t = cellAt(floor, cx + a, cz + b);
      if (t === 'wall' || t === 'void') wall = Math.min(wall, Math.max(0, box(x, z, cx + a, cz + b, cx + a + 1, cz + b + 1)));
    }
    data[k + 1] = half(wall);
    let paint = Math.abs(box(x, z, 2.2, 6.2, 16, 9.8)) < 0.07 && sv > 0.3 ? 1 : 0;
    for (const c of CHECKPOINTS) {
      const a = c.cells[0], e = c.cells[c.cells.length - 1];
      const d = box(x, z, a.cx, a.cz, e.cx + 1, e.cz + 1);
      if (d > 0.05 && d < 0.35 && cellAt(floor, cx, cz) === 'concrete') paint = 1;
    }
    if (Math.abs(box(x, z, 21, 24.6, 25, 27) + 0.12) < 0.12) paint = 1;
    data[k + 2] = half(paint);
    data[k + 3] = half((Math.abs(x - 19) < 0.16 && z > 1 && z < 15) || (Math.abs(z - 24.5) < 0.16 && x > 1 && x < 43 && sv < 0) ? 1 : 0);
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  baked.set(floor, t);
  return t;
}
