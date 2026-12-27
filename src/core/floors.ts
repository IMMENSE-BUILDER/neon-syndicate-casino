import type { Cell, FloorId, Place } from './types';

export type CellType = 'void' | 'marble' | 'carpet' | 'concrete' | 'wall' | 'vault' | 'office';

export interface Wing { id: string; name: string; floor: FloorId; cost: number; x0: number; z0: number; x1: number; z1: number }
export interface Shaft { id: 'patron' | 'service'; floor: FloorId; cells: Cell[]; access: Cell }
/** A line of cells sealed by a blast door and laser grid during lockdown. */
export interface Checkpoint { id: string; cells: Cell[]; axis: 'x' | 'z' }

export interface FloorPlan {
  id: FloorId;
  name: string;
  w: number;
  d: number;
  cells: CellType[];
}

/** Ranges are inclusive. */
export const WINGS: Wing[] = [
  { id: 'west', name: 'West Wing', floor: '1F', cost: 250_000, x0: 0, z0: 0, x1: 7, z1: 37 },
  { id: 'east', name: 'East Wing', floor: '1F', cost: 400_000, x0: 40, z0: 0, x1: 47, z1: 37 },
  { id: 'suites', name: 'Whale Suites', floor: '2F', cost: 600_000, x0: 28, z0: 0, x1: 35, z1: 27 },
];

const rect = (x0: number, z0: number, x1: number, z1: number): Cell[] => {
  const out: Cell[] = [];
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) out.push({ cx, cz });
  return out;
};

export const SHAFTS: Shaft[] = [
  { id: 'patron', floor: '1F', cells: rect(10, 0, 11, 1), access: { cx: 10, cz: 2 } },
  { id: 'patron', floor: '2F', cells: rect(4, 0, 5, 1), access: { cx: 4, cz: 2 } },
  { id: 'service', floor: '1F', cells: rect(36, 0, 37, 1), access: { cx: 36, cz: 2 } },
  { id: 'service', floor: '2F', cells: rect(24, 0, 25, 1), access: { cx: 24, cz: 2 } },
  { id: 'service', floor: 'B1', cells: rect(22, 27, 23, 28), access: { cx: 22, cz: 26 } },
];

export const CHECKPOINTS: Checkpoint[] = [
  { id: 'north', cells: rect(21, 15, 24, 15), axis: 'x' },
  { id: 'east', cells: rect(32, 19, 32, 23), axis: 'z' },
  { id: 'west', cells: rect(12, 20, 12, 23), axis: 'z' },
];

/** Fixed landmarks, in cells. */
export const LANDMARKS = {
  entrance: { floor: '1F' as FloorId, cells: rect(22, 37, 25, 37) },
  vaultDoor: { floor: 'B1' as FloorId, cells: rect(16, 7, 16, 8) },
  vaultRoom: { floor: 'B1' as FloorId, x0: 1, z0: 1, x1: 15, z1: 14 },
  cctvRoom: { floor: 'B1' as FloorId, x0: 30, z0: 1, x1: 42, z1: 11 },
  cctvDoor: { floor: 'B1' as FloorId, cells: rect(34, 12, 35, 12) },
  serviceDoor: { floor: 'B1' as FloorId, cells: rect(43, 21, 43, 21) },
  stormDrain: { floor: 'B1' as FloorId, cells: rect(0, 25, 0, 25) },
  powerJunction: { floor: 'B1' as FloorId, cells: rect(40, 14, 40, 14) },
};

function plan(id: FloorId, name: string, w: number, d: number, at: (x: number, z: number) => CellType): FloorPlan {
  const cells: CellType[] = [];
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) cells.push(at(x, z));
  for (const s of SHAFTS) if (s.floor === id) for (const c of s.cells) cells[c.cz * w + c.cx] = 'wall';
  return { id, name, w, d, cells };
}

export const PLANS: Record<FloorId, FloorPlan> = {
  '1F': plan('1F', 'Main Floor', 48, 38, (x, z) => {
    if (Math.hypot(x - 23.5, z - 18.5) < 6.6) return 'marble';
    if ((x >= 22 && x <= 25) || (z >= 17 && z <= 20)) return 'marble';
    if (z <= 4 || z >= 35) return 'marble';
    return 'carpet';
  }),
  '2F': plan('2F', 'VIP Mezzanine', 36, 28, (x, z) => (z <= 3 || (x >= 13 && x <= 15) ? 'marble' : 'carpet')),
  B1: plan('B1', 'Cash Vault', 44, 30, (x, z) => {
    const v = LANDMARKS.vaultRoom;
    const o = LANDMARKS.cctvRoom;
    const opening = [LANDMARKS.vaultDoor, LANDMARKS.cctvDoor, LANDMARKS.serviceDoor, LANDMARKS.stormDrain]
      .some((l) => l.cells.some((c) => c.cx === x && c.cz === z));
    if (opening) return 'concrete';
    if (x >= v.x0 && x <= v.x1 && z >= v.z0 && z <= v.z1) return 'vault';
    if (x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1) return 'office';
    if (x === 0 || z === 0 || x === 43 || z === 29) return 'wall';
    if (x <= 16 && z <= 15) return 'wall';
    if (x >= 29 && z <= 12) return 'wall';
    if (z === 15 && x <= 28 && (x < 21 || x > 24)) return 'wall';
    if (x === 32 && (z < 19 || z > 23)) return 'wall';
    if (x === 12 && z >= 16 && (z < 20 || z > 23)) return 'wall';
    return 'concrete';
  }),
};

export const cellAt = (floor: FloorId, cx: number, cz: number): CellType => {
  const p = PLANS[floor];
  return cx < 0 || cz < 0 || cx >= p.w || cz >= p.d ? 'void' : p.cells[cz * p.w + cx];
};

/** Cell centre in world metres. Each floor is centred on its own origin. */
export const cellToWorld = (floor: FloorId, cx: number, cz: number): Place => {
  const p = PLANS[floor];
  return { floor, x: cx + 0.5 - p.w / 2, z: cz + 0.5 - p.d / 2 };
};

export const worldToCell = (floor: FloorId, x: number, z: number): Cell => {
  const p = PLANS[floor];
  return { cx: Math.floor(x + p.w / 2), cz: Math.floor(z + p.d / 2) };
};

export const wingAt = (floor: FloorId, cx: number, cz: number): Wing | null =>
  WINGS.find((w) => w.floor === floor && cx >= w.x0 && cx <= w.x1 && cz >= w.z0 && cz <= w.z1) ?? null;
