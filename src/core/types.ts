/** Shared contracts. Everything here is plain serialisable data unless noted. */

export type FloorId = 'B1' | '1F' | '2F';
export const FLOORS: readonly FloorId[] = ['B1', '1F', '2F'];

/** Position in world metres, local to a floor. One grid cell is one metre. */
export interface Place { floor: FloorId; x: number; z: number }
export interface Cell { cx: number; cz: number }
export type Rot = 0 | 1 | 2 | 3;

// ---------------------------------------------------------------- buildings

export type BuildingKind =
  | 'slots' | 'blackjack' | 'roulette' | 'poker' | 'baccarat'
  | 'cashier' | 'bar' | 'lounge'
  | 'fountain' | 'statue' | 'chandelier' | 'palm' | 'neonSign'
  | 'camera' | 'guardPost' | 'metalDetector';

export type BuildCategory = 'games' | 'amenities' | 'decor' | 'security';
export type GameKind = 'slots' | 'blackjack' | 'roulette' | 'poker' | 'baccarat';
export type BuildingStatus = 'ok' | 'jammed' | 'unpowered' | 'sabotaged';

export interface Building {
  id: number;
  kind: BuildingKind;
  floor: FloorId;
  /** Minimum-corner cell of the rotated footprint. */
  cx: number;
  cz: number;
  rot: Rot;
  level: 1 | 2 | 3;
  status: BuildingStatus;
  minBet: number;
  maxBet: number;
  /** Fraction, e.g. 0.05 = 5%. */
  houseEdge: number;
  compDrinks: boolean;
  /** Occupant patron id per catalog seat. */
  seats: (number | null)[];
  /** Staff id per catalog staff spot. */
  crew: (number | null)[];
  /** Current round, read by views to drive reels, wheels and cards. */
  round: { phase: 'idle' | 'betting' | 'playing' | 'payout'; t: number; duration: number; seed: number; jackpot: boolean };
  /** 0..1, falls with use; low condition raises jam chance. */
  condition: number;
  stats: { wagered: number; won: number; revenuePerMin: number; patronsServed: number };
}

// ---------------------------------------------------------------- agents

export type Pose =
  | 'idle' | 'walk' | 'run' | 'sit' | 'play' | 'deal' | 'drink' | 'cheer' | 'angry'
  | 'carryTray' | 'pushCart' | 'repair' | 'serve' | 'sneak'
  | 'aim' | 'fire' | 'hit' | 'downed' | 'escorted';

export type AgentType = 'patron' | 'staff' | 'intruder';

export interface AgentBase {
  id: number;
  type: AgentType;
  name: string;
  floor: FloorId;
  x: number;
  z: number;
  /** Radians, 0 faces +z. */
  heading: number;
  pose: Pose;
  /** Seeds body, face, hair and outfit variation. */
  look: number;
  /** Remaining route. Owned by nav.follow(). */
  path: Place[];
}

export type PatronTier = 'tourist' | 'regular' | 'whale' | 'cheater';

export interface Patron extends AgentBase {
  type: 'patron';
  tier: PatronTier;
  /** What the player sees. Cheaters report a cover tier until exposed. */
  coverTier: PatronTier;
  bankroll: number;
  startBankroll: number;
  /** All 0..1. */
  mood: number;
  excitement: number;
  thirst: number;
  suspicion: number;
  state: 'arriving' | 'deciding' | 'walking' | 'queueing' | 'playing' | 'drinking' | 'cashing' | 'leaving' | 'escorted' | 'gone';
  targetId: number | null;
  seat: number | null;
  /** Most recent results, newest last, capped at 24. */
  history: { bet: number; net: number; game: GameKind; t: number }[];
  hands: number;
  wins: number;
  exposed: boolean;
  /** Set by security while a guard is on the way. */
  interceptedBy: number | null;
  /** Short thought shown in the inspector. */
  thought: string;
}

export type StaffRole = 'dealer' | 'waitress' | 'pitBoss' | 'cashier' | 'courier' | 'technician' | 'guard';

export interface Staff extends AgentBase {
  type: 'staff';
  role: StaffRole;
  /** 0..1. */
  skill: number;
  energy: number;
  wagePerHour: number;
  /** Building this person is assigned to, or null for auto. */
  postId: number | null;
  /** Free-form task label owned by the system driving the agent. */
  task: string;
  targetId: number | null;
  carrying: number;
  hp: number;
  /** Guards only: 'security' while the security system drives them. */
  controller: 'sim' | 'security';
}

export interface Intruder extends AgentBase {
  type: 'intruder';
  crewId: number;
  job: 'saboteur' | 'gunman' | 'safecracker' | 'boss';
  hp: number;
  disguised: boolean;
  loot: number;
  task: string;
  targetId: number | null;
}

export type Agent = Patron | Staff | Intruder;

// ---------------------------------------------------------------- security

export interface CctvAlert {
  id: number;
  patronId: number;
  buildingId: number | null;
  cameraId: number | null;
  reason: string;
  confidence: number;
  t: number;
  status: 'open' | 'dispatched' | 'resolved' | 'dismissed' | 'escaped';
}

export type HeistStage = 'none' | 'recon' | 'breach' | 'looting' | 'escape';
export type VaultUpgrade = 'blastDoors' | 'lasers' | 'generator' | 'racks';

export interface SecurityState {
  alerts: CctvAlert[];
  lockdown: boolean;
  /** Seconds until lockdown can be toggled again. */
  lockdownCooldown: number;
  /** Main power for floor lights, cameras and lasers. */
  power: Record<FloorId, boolean>;
  vaultDoor: { hp: number; maxHp: number; open: number };
  heist: { stage: HeistStage; crewId: number; t: number; stolen: number; threat: number };
  /** 0..1, drives the badge and heist frequency. */
  heat: number;
  rally: Place | null;
  vaultUpgrades: Record<VaultUpgrade, 0 | 1 | 2 | 3>;
  confiscated: number;
}

// ---------------------------------------------------------------- economy

export type LedgerKey =
  | 'gaming' | 'bar' | 'tips' | 'confiscation' | 'event' | 'sale'
  | 'wages' | 'upkeep' | 'comps' | 'construction' | 'upgrades' | 'hiring' | 'repairs' | 'theft' | 'jackpots' | 'interest';

export interface DayReport { day: number; income: number; expense: number; net: number; stars: number; patrons: number; ledger: Partial<Record<LedgerKey, number>> }

export interface EconomyState {
  /** Spendable. */
  cash: number;
  /** Banknotes waiting at the cages for a courier. */
  cageCash: number;
  /** Physical cash in the B1 vault. */
  vault: number;
  stars: number;
  /** Net operating profit per game-minute, smoothed. */
  netPerMin: number;
  today: Partial<Record<LedgerKey, number>>;
  history: DayReport[];
  /** Milestone and research ids already earned. */
  milestones: string[];
  loan: number;
  /** Game minutes spent with negative cash; drives receivership. */
  overdraft: number;
}

export type EventKind = 'whaleBus' | 'pokerNight' | 'powerSurge' | 'tipOff';
export interface ScheduledEvent { id: number; kind: EventKind; startsAt: number; endsAt: number; state: 'scheduled' | 'active' | 'done' }

export type DayPhase = 'warmup' | 'golden' | 'peak' | 'highroller';

export interface GameState {
  version: number;
  seed: number;
  nextId: number;
  /** Simulated seconds since the save began. */
  time: number;
  day: number;
  /** Minutes since midnight of the current day, 14:00 = 840 to 28:00 = 1680. */
  minute: number;
  speed: 0 | 1 | 2 | 3;
  buildings: Building[];
  patrons: Patron[];
  staff: Staff[];
  intruders: Intruder[];
  economy: EconomyState;
  security: SecurityState;
  events: ScheduledEvent[];
  /** Unlocked expansion wings by id. */
  wings: string[];
  totals: { patrons: number; ejected: number; cheats: number; heistsRepelled: number; heistsLost: number; jackpots: number };
}

// ---------------------------------------------------------------- UI state (not saved)

export type Selection = { type: 'building' | 'patron' | 'staff' | 'intruder'; id: number } | null;

export interface UiState {
  floor: FloorId;
  selection: Selection;
  hover: Selection;
  /** Active placement tool. */
  build: { kind: BuildingKind; rot: Rot; cell: Cell | null; valid: boolean; reason: string } | null;
  securityOverlay: boolean;
  /** When set, the next ground click rallies guards there. */
  rallyMode: boolean;
}

export type Severity = 'info' | 'good' | 'warn' | 'danger';

// ---------------------------------------------------------------- events

export interface GameEvents {
  notify: { title: string; body?: string; severity: Severity; place?: Place; alertId?: number; selection?: Selection };
  buildingPlaced: { building: Building };
  buildingRemoved: { building: Building };
  buildingUpgraded: { building: Building };
  buildingStatus: { building: Building; from: BuildingStatus };
  placeRejected: { reason: string };
  roundStart: { building: Building };
  roundEnd: { building: Building; houseNet: number };
  jackpot: { building: Building; patron: Patron; amount: number };
  patronArrived: { patron: Patron };
  patronLeft: { patron: Patron; reason: 'broke' | 'happy' | 'angry' | 'ejected' | 'tired' };
  drinkServed: { patron: Patron; comped: boolean };
  staffHired: { staff: Staff };
  staffFired: { staff: Staff };
  vaultDeposit: { amount: number };
  cctvAlert: { alert: CctvAlert };
  cheaterCaught: { patron: Patron; confiscated: number };
  lockdown: { active: boolean };
  power: { floor: FloorId; on: boolean };
  heistStage: { stage: HeistStage };
  shot: { from: Place; to: Place; hit: boolean };
  explosion: { at: Place };
  heistEnded: { repelled: boolean; stolen: number };
  eventStarted: { event: ScheduledEvent };
  eventEnded: { event: ScheduledEvent };
  phase: { phase: DayPhase };
  dayEnded: { report: DayReport };
  wingUnlocked: { wing: string };
  vaultUpgraded: { upgrade: VaultUpgrade; level: number };
  floorChanged: { floor: FloorId };
  selection: { selection: Selection };
  overlay: { on: boolean };
  focus: { place: Place };
  saved: {};
}

// ---------------------------------------------------------------- systems

import type { Game } from './game';

/** Headless simulation. Must not touch the DOM or three.js. */
export interface System {
  name: string;
  init?(game: Game): void;
  /** Fixed step in simulated seconds. Not called while paused. */
  update(dt: number, game: Game): void;
}
