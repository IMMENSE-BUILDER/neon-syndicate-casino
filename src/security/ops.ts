import type { FloorId, GameState, Place } from '../core/types';

/** What a guard is doing. `patrol` covers both posted and roaming guards. */
export type GuardMode = 'patrol' | 'intercept' | 'escort' | 'arrest' | 'fight' | 'recover';

export interface GuardOps { mode: GuardMode; goal: Place | null; wait: number; dwell: number; downAt: number }

/** One guard bringing in one person, patron or unmasked saboteur. */
export interface Escort { targetId: number; targetType: 'patron' | 'intruder'; guardId: number | null; alertId: number | null; phase: 'approach' | 'confront' | 'walk'; t: number }

export interface Fighter { cooldown: number; flinch: number; flash: number; spot: Place | null; reposition: number }

/** How a crew goes about it. Cage jobs are always an `assault`. */
export type HeistStyle = 'assault' | 'tunnel' | 'smoke' | 'charges' | 'pincer';

export interface HeistOps {
  style: HeistStyle;
  /** Second way in, for a pincer. */
  flank: Place | null;
  /** The player knows the style because a captured saboteur talked. */
  intel: boolean;
  bossDown: boolean;
  target: 'vault' | 'cage';
  cageId: number | null;
  entry: Place;
  /** Which recon jobs succeeded. */
  powerCut: boolean;
  doorOpen: boolean;
  /** People still to climb in, and the timer for the next. */
  waves: ('gunman' | 'safecracker' | 'boss')[];
  prep: number;
  /** Cage grille strength, unused for vault jobs. */
  lock: number;
  crewSize: number;
  startStake: number;
  /** Operating cash a cage crew may take, and how much of it is out of the drawers now. */
  drawers: number;
  drawn: number;
  /** Seconds each person has spent on their current job. */
  work: Record<number, number>;
}

/** Security's private, saved working state. */
export interface SecurityOps {
  /** Camera attention per patron or intruder id, in level-1 seconds. */
  watch: Record<number, number>;
  /** Latest evidence score per patron id, for the overlay. */
  score: Record<number, number>;
  /** Patron id to time before which no new alert is raised. */
  quietUntil: Record<number, number>;
  guards: Record<number, GuardOps>;
  escorts: Escort[];
  fighters: Record<number, Fighter>;
  /** Remaining strength of each checkpoint shutter. */
  shutters: Record<string, number>;
  /** Checkpoints the crew is working on. */
  cutting: string[] | null;
  heist: HeistOps | null;
  nextHeistAt: number;
  bags: { id: number; at: Place; amount: number }[];
  /** Time each dark floor comes back on generator power. */
  generatorAt: Partial<Record<FloorId, number>>;
  /** Detector and intruder pairs already checked. */
  screened: string[];
  tip: number;
  /** Smoke screens hanging over a checkpoint. */
  smoke: { at: Place; until: number }[];
  lastStyle: HeistStyle | null;
  /** When the last raid ended, or null before the first. */
  lastRaidAt: number | null;
  /** Time each downed intruder is taken away. */
  removeAt: Record<number, number>;
}

declare module '../core/types' {
  interface SecurityState { ops?: SecurityOps }
}

export const opsOf = (s: GameState): SecurityOps => (s.security.ops ??= {
  watch: {}, score: {}, quietUntil: {}, guards: {}, escorts: [], fighters: {}, shutters: {}, cutting: null,
  heist: null, nextHeistAt: -1, bags: [], generatorAt: {}, screened: [], tip: 0, smoke: [], lastStyle: null, lastRaidAt: null, removeAt: {},
});
