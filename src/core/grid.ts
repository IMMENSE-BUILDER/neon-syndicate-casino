import { CATALOG, type Spot } from './catalog';
import { cellAt, wingAt, PLANS, LANDMARKS, SHAFTS } from './floors';
import type { Building, BuildingKind, Cell, FloorId, GameState, Place, Rot } from './types';

export const footprint = (kind: BuildingKind, rot: Rot): { w: number; d: number } => {
  const { w, d } = CATALOG[kind];
  return rot % 2 === 0 ? { w, d } : { w: d, d: w };
};

export const cellsOf = (b: Pick<Building, 'kind' | 'rot' | 'cx' | 'cz'>): Cell[] => {
  const { w, d } = footprint(b.kind, b.rot);
  const out: Cell[] = [];
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) out.push({ cx: b.cx + x, cz: b.cz + z });
  return out;
};

export const buildingCentre = (b: Pick<Building, 'kind' | 'rot' | 'cx' | 'cz' | 'floor'>): Place => {
  const { w, d } = footprint(b.kind, b.rot);
  const p = PLANS[b.floor];
  return { floor: b.floor, x: b.cx + w / 2 - p.w / 2, z: b.cz + d / 2 - p.d / 2 };
};

/** Matches THREE rotation.y = rot * PI / 2. */
export const spotToWorld = (b: Pick<Building, 'kind' | 'rot' | 'cx' | 'cz' | 'floor'>, s: Spot): Place & { heading: number } => {
  const c = buildingCentre(b);
  const a = (b.rot * Math.PI) / 2;
  return {
    floor: b.floor,
    x: c.x + s.x * Math.cos(a) + s.z * Math.sin(a),
    z: c.z - s.x * Math.sin(a) + s.z * Math.cos(a),
    heading: s.face + a,
  };
};

export const isUnlocked = (state: GameState, floor: FloorId, cx: number, cz: number): boolean => {
  const wing = wingAt(floor, cx, cz);
  return !wing || state.wings.includes(wing.id);
};

const reserved = (floor: FloorId, cx: number, cz: number): boolean =>
  SHAFTS.some((s) => s.floor === floor && Math.abs(s.access.cx + 0.5 - cx) <= 1 && Math.abs(s.access.cz - cz) <= 1) ||
  (floor === '1F' && cz >= 36 && LANDMARKS.entrance.cells.some((c) => c.cx === cx)) ||
  (floor === 'B1' && Object.values(LANDMARKS).some((l) => 'cells' in l && l.floor === 'B1' &&
    l.cells.some((c) => Math.abs(c.cx - cx) <= 1 && Math.abs(c.cz - cz) <= 1)));

/** Why the placement is illegal, or null when it is fine. Ignores cost. */
export function placementError(state: GameState, kind: BuildingKind, floor: FloorId, cx: number, cz: number, rot: Rot): string | null {
  const def = CATALOG[kind];
  if (!def.floors.includes(floor)) return `Not available on ${floor}`;
  const cells = cellsOf({ kind, rot, cx, cz });
  for (const c of cells) {
    const t = cellAt(floor, c.cx, c.cz);
    if (t === 'void') return 'Outside the building';
    if (t === 'wall') return 'Blocked by a wall';
    if (!isUnlocked(state, floor, c.cx, c.cz)) return 'Wing not unlocked';
    if (!def.overhead && !def.walkable && reserved(floor, c.cx, c.cz)) return 'Keep the doorway clear';
  }
  const taken = new Set(cells.map((c) => `${c.cx},${c.cz}`));
  for (const b of state.buildings) {
    if (b.floor !== floor || !!CATALOG[b.kind].overhead !== !!def.overhead) continue;
    if (cellsOf(b).some((c) => taken.has(`${c.cx},${c.cz}`))) return `Overlaps ${CATALOG[b.kind].name}`;
  }
  return null;
}
