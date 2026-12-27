import { CATALOG } from './catalog';
import { placementError, spotToWorld } from './grid';
import { Rng } from './rng';
import { emptyState, makeBuilding, makeStaff, staffSpawn } from './state';
import type { BuildingKind, FloorId, GameState, Rot, StaffRole } from './types';

type Item = [BuildingKind, FloorId, number, number, Rot, (1 | 2 | 3)?];

const LAYOUT: Item[] = [
  ['bar', '1F', 21, 16, 0, 2],
  ['cashier', '1F', 28, 0, 0],
  ['slots', '1F', 9, 6, 0], ['slots', '1F', 14, 6, 0, 2], ['slots', '1F', 9, 9, 0], ['slots', '1F', 14, 9, 0],
  ['slots', '1F', 9, 13, 0, 2], ['slots', '1F', 14, 13, 0],
  ['slots', '1F', 9, 22, 0], ['slots', '1F', 14, 22, 0, 3], ['slots', '1F', 9, 25, 0, 2], ['slots', '1F', 14, 25, 0],
  ['slots', '1F', 9, 29, 0], ['slots', '1F', 14, 29, 0, 2],
  ['neonSign', '1F', 19, 32, 0],
  ['blackjack', '1F', 27, 23, 0], ['blackjack', '1F', 32, 23, 0, 2], ['blackjack', '1F', 36, 23, 0],
  ['blackjack', '1F', 27, 28, 0], ['blackjack', '1F', 31, 28, 0],
  ['roulette', '1F', 28, 7, 0, 2], ['roulette', '1F', 34, 7, 0],
  ['poker', '1F', 32, 12, 0],
  ['fountain', '1F', 35, 30, 0],
  ['palm', '1F', 20, 5, 0], ['palm', '1F', 27, 5, 0], ['palm', '1F', 20, 35, 0], ['palm', '1F', 27, 35, 0], ['palm', '1F', 8, 16, 0], ['palm', '1F', 39, 16, 0],
  ['chandelier', '1F', 13, 7, 0], ['chandelier', '1F', 30, 9, 0], ['chandelier', '1F', 13, 26, 0], ['chandelier', '1F', 32, 26, 0], ['chandelier', '1F', 23, 32, 0, 2],
  ['metalDetector', '1F', 23, 34, 0],
  ['guardPost', '1F', 19, 28, 0],
  ['camera', '1F', 33, 21, 0], ['camera', '1F', 29, 27, 0], ['camera', '1F', 12, 12, 0], ['camera', '1F', 31, 5, 0],
  ['baccarat', '2F', 6, 7, 0], ['blackjack', '2F', 19, 7, 0, 2], ['poker', '2F', 6, 14, 0],
  ['bar', '2F', 18, 17, 0], ['lounge', '2F', 5, 21, 0], ['lounge', '2F', 10, 21, 0], ['statue', '2F', 13, 11, 0],
  ['palm', '2F', 3, 5, 0], ['palm', '2F', 26, 5, 0], ['chandelier', '2F', 7, 8, 0, 2], ['chandelier', '2F', 20, 13, 0], ['camera', '2F', 11, 12, 0],
  ['camera', 'B1', 19, 11, 0], ['camera', 'B1', 27, 21, 0], ['guardPost', 'B1', 25, 18, 0],
];

const ROSTER: [StaffRole, number][] = [
  ['dealer', 11], ['waitress', 4], ['pitBoss', 1], ['cashier', 2], ['courier', 1], ['technician', 2], ['guard', 5],
];

export function starterState(seed = 1): GameState {
  const s = emptyState(seed);
  const rng = new Rng(seed);
  for (const [kind, floor, cx, cz, rot, level] of LAYOUT) {
    const err = placementError(s, kind, floor, cx, cz, rot);
    if (err) throw new Error(`starter layout: ${kind} ${floor} ${cx},${cz}: ${err}`);
    const b = makeBuilding(s, kind, floor, cx, cz, rot);
    b.level = level ?? 1;
    s.buildings.push(b);
  }
  for (const [role, n] of ROSTER) for (let i = 0; i < n; i++) s.staff.push(makeStaff(s, role, staffSpawn(), rng));
  for (const b of s.buildings) {
    CATALOG[b.kind].crew.forEach((slot, i) => {
      const m = s.staff.find((p) => p.role === slot.role && p.postId === null);
      if (!m) return;
      b.crew[i] = m.id;
      m.postId = b.id;
      Object.assign(m, spotToWorld(b, slot.spot));
    });
  }
  return s;
}
