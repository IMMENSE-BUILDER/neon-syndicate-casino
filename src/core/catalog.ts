import type { BuildCategory, BuildingKind, FloorId, GameKind, StaffRole, VaultUpgrade } from './types';

/** Offset from footprint centre at rot 0, metres. `face` is the heading in radians. */
export interface Spot { x: number; z: number; face: number }

export interface BuildingDef {
  kind: BuildingKind;
  name: string;
  blurb: string;
  category: BuildCategory;
  /** Footprint at rot 0. Front is +z. */
  w: number;
  d: number;
  /** Pick volume height, metres. */
  height: number;
  /** Overhead items do not block walking or floor placement. */
  overhead?: boolean;
  /** Patrons can walk through it. */
  walkable?: boolean;
  floors: FloorId[];
  cost: number;
  upgradeCost: [number, number];
  upkeepPerHour: number;
  /** Prestige added within `auraRadius`. */
  prestige: number;
  auraRadius: number;
  seats: Spot[];
  crew: { role: StaffRole; spot: Spot }[];
  game?: { minBet: number; maxBet: number; betCap: number; edge: number; edgeRange: [number, number]; roundSeconds: number };
}

const P = Math.PI;
const ring = (n: number, rx: number, rz: number, from: number, to: number): Spot[] =>
  Array.from({ length: n }, (_, i) => {
    const a = n === 1 ? (from + to) / 2 : from + ((to - from) * i) / (n - 1);
    const x = Math.sin(a) * rx;
    const z = Math.cos(a) * rz;
    return { x, z, face: Math.atan2(-x, -z) };
  });

const def = (d: BuildingDef): BuildingDef => d;
const ALL_PUBLIC: FloorId[] = ['1F', '2F'];

export const CATALOG: Record<BuildingKind, BuildingDef> = {
  slots: def({
    kind: 'slots', name: 'Slot Machine Bank', blurb: 'Four animated machines. Steady volume, occasional jams.',
    category: 'games', w: 4, d: 2, height: 2.2, floors: ALL_PUBLIC, cost: 18_000, upgradeCost: [22_000, 48_000],
    upkeepPerHour: 60, prestige: 1, auraRadius: 4,
    seats: [-1.5, -0.5, 0.5, 1.5].map((x) => ({ x, z: 0.62, face: P })), crew: [],
    game: { minBet: 5, maxBet: 250, betCap: 1_000, edge: 0.08, edgeRange: [0.02, 0.2], roundSeconds: 5 },
  }),
  blackjack: def({
    kind: 'blackjack', name: 'Blackjack Table', blurb: 'Reliable stakes. The favourite target of card counters.',
    category: 'games', w: 3, d: 3, height: 1.1, floors: ALL_PUBLIC, cost: 32_000, upgradeCost: [40_000, 95_000],
    upkeepPerHour: 90, prestige: 2, auraRadius: 5,
    seats: ring(5, 1.22, 1.12, -P * 0.42, P * 0.42), crew: [{ role: 'dealer', spot: { x: 0, z: -0.95, face: 0 } }],
    game: { minBet: 25, maxBet: 2_500, betCap: 25_000, edge: 0.02, edgeRange: [0.005, 0.12], roundSeconds: 9 },
  }),
  roulette: def({
    kind: 'roulette', name: 'Roulette Wheel', blurb: 'A crowd magnet with a high house edge.',
    category: 'games', w: 4, d: 3, height: 1.1, floors: ALL_PUBLIC, cost: 58_000, upgradeCost: [70_000, 150_000],
    upkeepPerHour: 130, prestige: 3, auraRadius: 6,
    seats: [
      ...[-0.5, 0.35, 1.2].map((x) => ({ x, z: 1.1, face: P })),
      ...[-0.1, 0.9].map((x) => ({ x, z: -1.1, face: 0 })),
      { x: 1.75, z: 0, face: -P / 2 },
    ],
    crew: [{ role: 'dealer', spot: { x: -1.1, z: -1.05, face: 0 } }],
    game: { minBet: 25, maxBet: 3_000, betCap: 30_000, edge: 0.053, edgeRange: [0.02, 0.16], roundSeconds: 13 },
  }),
  poker: def({
    kind: 'poker', name: 'High-Stakes Poker', blurb: 'Players fight each other; the house rakes every pot.',
    category: 'games', w: 4, d: 3, height: 1.1, floors: ALL_PUBLIC, cost: 85_000, upgradeCost: [110_000, 240_000],
    upkeepPerHour: 160, prestige: 4, auraRadius: 6,
    seats: ring(6, 1.7, 1.12, -P * 0.68, P * 0.68), crew: [{ role: 'dealer', spot: { x: 0, z: -1.05, face: 0 } }],
    game: { minBet: 200, maxBet: 10_000, betCap: 100_000, edge: 0.04, edgeRange: [0.01, 0.1], roundSeconds: 16 },
  }),
  baccarat: def({
    kind: 'baccarat', name: 'Baccarat Salon Table', blurb: 'What whales come for. Huge swings in both directions.',
    category: 'games', w: 4, d: 3, height: 1.1, floors: ['2F'], cost: 140_000, upgradeCost: [180_000, 400_000],
    upkeepPerHour: 220, prestige: 6, auraRadius: 7,
    seats: ring(6, 1.7, 1.12, -P * 0.6, P * 0.6), crew: [{ role: 'dealer', spot: { x: 0, z: -1.05, face: 0 } }],
    game: { minBet: 1_000, maxBet: 25_000, betCap: 500_000, edge: 0.0125, edgeRange: [0.005, 0.06], roundSeconds: 14 },
  }),
  cashier: def({
    kind: 'cashier', name: 'Cashier Cage', blurb: 'Turns chips into cash. Understaff it and queues build.',
    category: 'amenities', w: 6, d: 3, height: 2.8, floors: ALL_PUBLIC, cost: 45_000, upgradeCost: [55_000, 120_000],
    upkeepPerHour: 80, prestige: 1, auraRadius: 4,
    seats: [-1.8, 0, 1.8].map((x) => ({ x, z: 1.3, face: P })),
    crew: [-1.8, 0, 1.8].map((x) => ({ role: 'cashier' as const, spot: { x, z: -0.2, face: 0 } })),
  }),
  bar: def({
    kind: 'bar', name: 'Grand Cocktail Bar', blurb: 'Lit bottle tower with ring seating. Waitresses load trays here.',
    category: 'amenities', w: 6, d: 6, height: 3.4, floors: ALL_PUBLIC, cost: 90_000, upgradeCost: [100_000, 220_000],
    upkeepPerHour: 140, prestige: 5, auraRadius: 8,
    seats: ring(12, 2.65, 2.65, -P * 0.92, P * 0.92), crew: [],
  }),
  lounge: def({
    kind: 'lounge', name: 'Champagne Lounge', blurb: 'Tufted booths where tired guests recover their mood.',
    category: 'amenities', w: 4, d: 3, height: 1.3, floors: ALL_PUBLIC, cost: 40_000, upgradeCost: [50_000, 110_000],
    upkeepPerHour: 60, prestige: 4, auraRadius: 6,
    seats: [-1.2, -0.4, 0.4, 1.2].map((x) => ({ x, z: -0.75, face: 0 })), crew: [],
  }),
  fountain: def({
    kind: 'fountain', name: 'Marble Fountain', blurb: 'Tiered marble with running water. Huge prestige aura.',
    category: 'decor', w: 4, d: 4, height: 2.8, floors: ALL_PUBLIC, cost: 75_000, upgradeCost: [90_000, 180_000],
    upkeepPerHour: 40, prestige: 14, auraRadius: 10, seats: [], crew: [],
  }),
  statue: def({
    kind: 'statue', name: 'Gold Statue', blurb: 'Gilded figure on a marble plinth.',
    category: 'decor', w: 2, d: 2, height: 3, floors: ALL_PUBLIC, cost: 38_000, upgradeCost: [45_000, 90_000],
    upkeepPerHour: 10, prestige: 9, auraRadius: 7, seats: [], crew: [],
  }),
  chandelier: def({
    kind: 'chandelier', name: 'Crystal Chandelier', blurb: 'Hangs above the floor and pools warm light below.',
    category: 'decor', w: 2, d: 2, height: 1, overhead: true, floors: ALL_PUBLIC, cost: 28_000, upgradeCost: [35_000, 80_000],
    upkeepPerHour: 20, prestige: 7, auraRadius: 7, seats: [], crew: [],
  }),
  palm: def({
    kind: 'palm', name: 'Potted Palm', blurb: 'Cheap greenery that softens a corner.',
    category: 'decor', w: 1, d: 1, height: 2, floors: ALL_PUBLIC, cost: 2_500, upgradeCost: [3_000, 6_000],
    upkeepPerHour: 2, prestige: 2, auraRadius: 4, seats: [], crew: [],
  }),
  neonSign: def({
    kind: 'neonSign', name: 'Neon Syndicate Pylon', blurb: 'Neon column that lifts excitement nearby.',
    category: 'decor', w: 2, d: 2, height: 4, floors: ALL_PUBLIC, cost: 22_000, upgradeCost: [26_000, 60_000],
    upkeepPerHour: 25, prestige: 5, auraRadius: 7, seats: [], crew: [],
  }),
  camera: def({
    kind: 'camera', name: 'CCTV Camera', blurb: 'Scans patrons inside its cone. Upgrades widen it and speed detection.',
    category: 'security', w: 1, d: 1, height: 3.4, overhead: true, floors: ['B1', '1F', '2F'], cost: 9_000, upgradeCost: [14_000, 32_000],
    upkeepPerHour: 15, prestige: 0, auraRadius: 0, seats: [], crew: [],
  }),
  guardPost: def({
    kind: 'guardPost', name: 'Security Post', blurb: 'Deters trouble and speeds up nearby guards.',
    category: 'security', w: 2, d: 2, height: 1.6, floors: ['B1', '1F', '2F'], cost: 20_000, upgradeCost: [28_000, 60_000],
    upkeepPerHour: 30, prestige: 0, auraRadius: 9, seats: [],
    crew: [{ role: 'guard', spot: { x: 0, z: -0.35, face: 0 } }],
  }),
  metalDetector: def({
    kind: 'metalDetector', name: 'Metal Detector', blurb: 'Walk-through arch. Flags disguised crew members.',
    category: 'security', w: 2, d: 1, height: 2.4, walkable: true, floors: ALL_PUBLIC, cost: 14_000, upgradeCost: [18_000, 40_000],
    upkeepPerHour: 15, prestige: -1, auraRadius: 3, seats: [], crew: [],
  }),
};

export const CATEGORIES: { id: BuildCategory; name: string }[] = [
  { id: 'games', name: 'Games' }, { id: 'amenities', name: 'Amenities' },
  { id: 'decor', name: 'Decor' }, { id: 'security', name: 'Security & Vault' },
];

export const isGame = (k: BuildingKind): k is GameKind => CATALOG[k].game !== undefined;

export const STAFF: Record<StaffRole, { name: string; blurb: string; hireCost: number; wage: number; floor: FloorId }> = {
  dealer: { name: 'Dealer', blurb: 'Runs a table. Skill deals faster and spots clumsy cheats.', hireCost: 3_000, wage: 45, floor: '1F' },
  waitress: { name: 'Cocktail Waitress', blurb: 'Carries drinks from the bar to seated players.', hireCost: 2_000, wage: 32, floor: '1F' },
  pitBoss: { name: 'Pit Boss', blurb: 'Patrols the tables, lifts efficiency, flags streaks.', hireCost: 8_000, wage: 95, floor: '1F' },
  cashier: { name: 'Cashier', blurb: 'Works a cage window.', hireCost: 2_500, wage: 38, floor: '1F' },
  courier: { name: 'Vault Courier', blurb: 'Pushes the armoured cart from cage to vault.', hireCost: 5_000, wage: 60, floor: '1F' },
  technician: { name: 'Technician', blurb: 'Fixes jams, cameras and power.', hireCost: 4_000, wage: 55, floor: '1F' },
  guard: { name: 'Security Guard', blurb: 'Escorts cheats out and fights heist crews.', hireCost: 6_000, wage: 70, floor: '1F' },
};

export const VAULT_UPGRADES: Record<VaultUpgrade, { name: string; blurb: string; cost: [number, number, number] }> = {
  blastDoors: { name: 'Reinforced Blast Doors', blurb: 'Tougher vault door; choke points seal in a lockdown.', cost: [80_000, 180_000, 400_000] },
  lasers: { name: 'Laser Tripwire Grids', blurb: 'Hurts and slows intruders during a lockdown.', cost: [60_000, 140_000, 300_000] },
  generator: { name: 'Backup Generators', blurb: 'Restores power automatically after sabotage.', cost: [50_000, 110_000, 240_000] },
  racks: { name: 'Vault Cash Racks', blurb: 'Raises how much cash the vault can hold.', cost: [40_000, 120_000, 320_000] },
};

/** Vault capacity by rack level. */
export const VAULT_CAPACITY = [2_000_000, 6_000_000, 20_000_000, 75_000_000] as const;
