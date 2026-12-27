import { CATALOG, STAFF, VAULT_CAPACITY } from './catalog';
import { cellToWorld, LANDMARKS } from './floors';
import { Rng } from './rng';
import type { Building, BuildingKind, FloorId, GameState, LedgerKey, Place, Rot, Staff, StaffRole } from './types';

export const SAVE_VERSION = 1;
export const DAY_START = 14 * 60;
export const DAY_END = 28 * 60;
/** Game minutes per simulated second. */
export const MINUTES_PER_SECOND = 1;

const FIRST = ['Ava', 'Marco', 'Lena', 'Theo', 'Iris', 'Dante', 'Nadia', 'Silas', 'Vera', 'Hugo', 'Mina', 'Cole', 'Rosa', 'Felix', 'June', 'Omar', 'Tess', 'Viktor', 'Pearl', 'Enzo', 'Gwen', 'Rafe', 'Lola', 'Kenji'];
const LAST = ['Marlowe', 'Vance', 'Costa', 'Reyes', 'Quill', 'Hart', 'Bianchi', 'Stone', 'Okafor', 'Lune', 'Mercer', 'Voss', 'Delgado', 'Park', 'Sable', 'Finch', 'Kovac', 'Rhodes', 'Ito', 'Crane'];
export const randomName = (rng: Rng): string => `${rng.pick(FIRST)} ${rng.pick(LAST)}`;

export function makeBuilding(state: GameState, kind: BuildingKind, floor: FloorId, cx: number, cz: number, rot: Rot): Building {
  const def = CATALOG[kind];
  return {
    id: state.nextId++, kind, floor, cx, cz, rot, level: 1, status: 'ok',
    minBet: def.game?.minBet ?? 0, maxBet: def.game?.maxBet ?? 0, houseEdge: def.game?.edge ?? 0, compDrinks: false,
    seats: def.seats.map(() => null), crew: def.crew.map(() => null),
    round: { phase: 'idle', t: 0, duration: 0, seed: 0, jackpot: false },
    condition: 1,
    stats: { wagered: 0, won: 0, revenuePerMin: 0, patronsServed: 0 },
  };
}

export function makeStaff(state: GameState, role: StaffRole, at: Place, rng: Rng): Staff {
  const def = STAFF[role];
  const skill = rng.range(0.35, 0.85);
  return {
    id: state.nextId++, type: 'staff', role, name: randomName(rng), ...at,
    heading: 0, pose: 'idle', look: rng.int(0, 1e9), path: [],
    skill, energy: 1, wagePerHour: Math.round(def.wage * (0.8 + skill * 0.5)), postId: null,
    task: 'Reporting for duty', targetId: null, carrying: 0, hp: 100, controller: role === 'guard' ? 'security' : 'sim',
  };
}

export const staffSpawn = (): Place => cellToWorld('1F', 36, 3);
export const entrancePlace = (): Place => {
  const c = LANDMARKS.entrance.cells[1];
  return cellToWorld('1F', c.cx, c.cz);
};

export function emptyState(seed: number): GameState {
  return {
    version: SAVE_VERSION, seed, nextId: 1, time: 0, day: 1, minute: 17 * 60, speed: 1,
    buildings: [], patrons: [], staff: [], intruders: [],
    economy: { cash: 1_250_000, cageCash: 60_000, vault: 1_400_000, stars: 2.5, netPerMin: 0, today: {}, history: [], milestones: [], loan: 0, overdraft: 0 },
    security: {
      alerts: [], lockdown: false, lockdownCooldown: 0, power: { B1: true, '1F': true, '2F': true },
      vaultDoor: { hp: 100, maxHp: 100, open: 0 },
      heist: { stage: 'none', crewId: 0, t: 0, stolen: 0, threat: 0 },
      heat: 0.1, rally: null, vaultUpgrades: { blastDoors: 0, lasers: 1, generator: 0, racks: 1 }, confiscated: 0,
    },
    events: [], wings: [],
    totals: { patrons: 0, ejected: 0, cheats: 0, heistsRepelled: 0, heistsLost: 0, jackpots: 0 },
  };
}

export const vaultCapacity = (s: GameState): number => VAULT_CAPACITY[s.security.vaultUpgrades.racks];

const INCOME: LedgerKey[] = ['gaming', 'bar', 'tips', 'confiscation', 'event', 'sale'];
export const isIncome = (k: LedgerKey): boolean => INCOME.includes(k);
