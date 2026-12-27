import { CHECKPOINTS, cellAt, worldToCell } from '../core/floors';
import { buildingCentre, isUnlocked } from '../core/grid';
import { CATALOG } from '../core/catalog';
import type { Game } from '../core/game';
import type { Building, FloorId, GameState, Place } from '../core/types';
import { CAMERA_RADIUS } from './tuning';
import { opsOf } from './ops';

const STEP = 0.2;

export const cameraRadius = (b: Building): number => CAMERA_RADIUS[b.level - 1];

export const cameraOnline = (s: GameState, b: Building): boolean => b.kind === 'camera' && b.status === 'ok' && s.security.power[b.floor];

const opaque = (s: GameState, f: FloorId, x: number, z: number): boolean => {
  const c = worldToCell(f, x, z);
  const t = cellAt(f, c.cx, c.cz);
  return t === 'wall' || t === 'void' || !isUnlocked(s, f, c.cx, c.cz);
};

/** Distance a camera sees along each of `n` bearings before a wall stops it. */
export function coverageRays(s: GameState, b: Building, n: number): number[] {
  const o = buildingCentre(b);
  const r = cameraRadius(b);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    for (let d = STEP; d < r; d += STEP) if (opaque(s, b.floor, o.x + dx * d, o.z + dz * d)) return Math.max(0.2, d - STEP / 2);
    return r;
  });
}

export function covers(s: GameState, b: Building, p: Place): boolean {
  if (p.floor !== b.floor) return false;
  const o = buildingCentre(b);
  const dx = p.x - o.x;
  const dz = p.z - o.z;
  const dist = Math.hypot(dx, dz);
  if (dist > cameraRadius(b)) return false;
  for (let d = STEP; d < dist; d += STEP) if (opaque(s, b.floor, o.x + (dx / dist) * d, o.z + (dz / dist) * d)) return false;
  return true;
}

/** Clear shot between two people: walls, tall furniture and sealed shutters stop bullets. */
export function lineOfFire(game: Game, a: Place, b: Place): boolean {
  if (a.floor !== b.floor) return false;
  const s = game.state;
  const ops = opsOf(s);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.3));
  const sealed = a.floor === 'B1' && s.security.lockdown ? CHECKPOINTS.filter((c) => (ops.shutters[c.id] ?? 0) > 0) : [];
  const vaultShut = a.floor === 'B1' && s.security.vaultDoor.open < 0.5;
  const tall = s.buildings.filter((k) => k.floor === a.floor && !CATALOG[k.kind].overhead && !CATALOG[k.kind].walkable && CATALOG[k.kind].height > 2.1);
  for (let i = 1; i < n; i++) {
    const c = worldToCell(a.floor, a.x + (dx * i) / n, a.z + (dz * i) / n);
    const t = cellAt(a.floor, c.cx, c.cz);
    if (t === 'wall' || t === 'void') return false;
    if (vaultShut && c.cx === 16 && (c.cz === 7 || c.cz === 8)) return false;
    if (sealed.some((k) => k.cells.some((q) => q.cx === c.cx && q.cz === c.cz))) return false;
    if (tall.length && !game.nav.walkable(a.floor, c.cx, c.cz) && tall.some((k) => {
      const m = buildingCentre(k);
      const w = CATALOG[k.kind];
      const [hw, hd] = k.rot % 2 ? [w.d / 2, w.w / 2] : [w.w / 2, w.d / 2];
      return Math.abs(a.x + (dx * i) / n - m.x) < hw && Math.abs(a.z + (dz * i) / n - m.z) < hd;
    })) return false;
  }
  return true;
}

/** True when something solid shields `target` from a shooter without fully hiding it. */
export function inCover(game: Game, target: Place, shooter: Place): boolean {
  const a = Math.atan2(shooter.x - target.x, shooter.z - target.z);
  return [0, 0.75, -0.75].some((k) => {
    const c = worldToCell(target.floor, target.x + Math.sin(a + k) * 0.95, target.z + Math.cos(a + k) * 0.95);
    return !game.nav.walkable(target.floor, c.cx, c.cz);
  });
}
