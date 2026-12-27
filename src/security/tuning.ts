import type { Cell } from '../core/types';

/** Index by camera level - 1. */
export const CAMERA_RADIUS = [4.6, 6.2, 7.8] as const;
export const CAMERA_SPEED = [1, 1.7, 2.6] as const;
export const CAMERA_HEIGHT = 3.05;

export const ALERT = {
  /** Fewest rounds before any judgement. */
  minHands: 6,
  threshold: 0.54,
  /** Seconds of level-1 camera attention for full certainty (1 - 1/e). */
  attention: 9,
  /** Seconds a dismissed patron is left alone, and the extra evidence then needed. */
  dismissQuiet: 120,
  dismissMargin: 0.15,
  keep: 40,
};

export const GUARD = {
  walk: 1.45, run: 3.5, reach: 1.25, confront: 1.8,
  /** Guards within a post's aura react and move faster and heal quicker. */
  postSpeed: [1.15, 1.25, 1.35] as const,
  /** Seconds before roaming guards answer a raid nobody has sounded the alarm for. */
  radio: 8,
  recoverAfter: 9, downedInHeist: 70, regen: 2.2,
};

/** Wrongful ejection settlement. */
export const WRONGFUL = { base: 2_500, share: 0.2, cap: 60_000, witnessRadius: 6, witnessMood: 0.12 };

/** Metal detector chance per pass, by level - 1. */
export const DETECTOR_CHANCE = [0.35, 0.6, 0.85] as const;

/** All indexed by vault upgrade level. */
export const SHUTTER_HP = [60, 140, 250, 400] as const;
export const VAULT_DOOR_HP = [100, 180, 300, 480] as const;
export const LASER_DPS = [0, 9, 13, 18] as const;
export const LASER_SLOW = [1, 0.6, 0.48, 0.38] as const;
export const GENERATOR_DELAY = [Infinity, 26, 12, 4] as const;
export const RACK_SHARE = [1, 0.85, 0.7, 0.52] as const;
export const RACK_SECONDS = [4, 6, 8, 11] as const;

export const LOCKDOWN = { minOn: 5, rearm: 40, costPerSecond: 120 };

export const HEIST = {
  minLoot: 150_000, firstAfter: 640,
  /** Seconds between raids at no threat and at full threat. */
  interval: [2100, 1050] as const,
  /** A crew that got away with cash waits longer, and no tip-off brings a raid closer than `gap`. */
  lieLow: 1.4, gap: 1400,
  reconLimit: 150, breachLimit: 300, prep: 16,
  jobSeconds: 7, cutRate: 5, crackRate: 2.4, crackAmateur: 0.4,
  /** Share of the usual wait before a crew foiled in recon tries again. */
  retry: 0.35,
  /** Fraction of the vault one person can carry. */
  bagShare: 0.04, bagMin: 30_000,
  /** A casino's first crew is testing the waters and carries less. */
  firstBag: 0.6,
  /** Chance that a raid after the first goes for the cage, the share of operating cash in its drawers, and one bag's share of the drawers. */
  cageChance: 0.25, drawers: 0.25, cageShare: 0.16,
  /** Share of the crew left when the rest run for it, and once their boss is down. */
  morale: 0.25, moraleNoBoss: 0.45,
};

/** Threat a crew needs before it tries each style. */
export const STYLES = { assault: 0, tunnel: 0, smoke: 0.1, charges: 0.15, pincer: 0.3 } as const;
export const SMOKE = { seconds: 22, radius: 2.6, aim: 0.5 };
/** Shaped charge: seconds to set, shutter damage, and the blast behind the door. */
export const CHARGE = { fuse: 2.6, damage: 55, radius: 3, hurt: 26 };
/**
 * A squad rallied within `reach` of the way in is `ready` for it. Against a pincer the hall between both doors counts.
 * One waiting in front of the wrong door is `caught`.
 */
export const RALLY = {
  radius: 4.5, reach: 8, between: 11,
  ready: { aim: 1.15, harm: 0.85 }, caught: { aim: 0.8, harm: 1.15 }, plain: { aim: 1, harm: 1 },
};

export const COMBAT = { guardAim: 0.32, crewAim: 0.59, bossAim: 0.71, bossAura: 1.12, range: 11, damage: [13, 23] as const, coverFactor: 0.5 };

/** Ballistic barricades that rise out of the B1 floor while locked down. */
export const BARRICADES: { cells: Cell[]; axis: 'x' | 'z' }[] = [
  { cells: [{ cx: 27, cz: 21 }, { cx: 27, cz: 22 }], axis: 'z' },
  { cells: [{ cx: 24, cz: 23 }, { cx: 24, cz: 24 }], axis: 'z' },
  { cells: [{ cx: 17, cz: 20 }, { cx: 17, cz: 21 }], axis: 'z' },
  { cells: [{ cx: 20, cz: 23 }, { cx: 20, cz: 24 }], axis: 'z' },
  { cells: [{ cx: 21, cz: 11 }, { cx: 22, cz: 11 }], axis: 'x' },
  { cells: [{ cx: 25, cz: 9 }, { cx: 26, cz: 9 }], axis: 'x' },
];

/** Where guards wait for a checkpoint to be cut through, best first. */
export const HOLD: Record<string, [number, number][]> = {
  east: [[26, 21], [26, 22], [23, 23], [23, 24], [26, 18], [27, 25], [21, 21], [22, 18], [19, 24], [19, 23], [24, 26], [20, 19]],
  west: [[18, 20], [18, 21], [21, 23], [21, 24], [17, 24], [18, 18], [22, 21], [21, 18], [24, 21], [25, 23], [23, 25], [22, 19]],
  north: [[21, 10], [22, 10], [25, 8], [26, 8], [19, 8], [18, 6], [24, 6], [20, 5], [22, 5], [27, 6], [26, 4], [19, 3]],
};

export const PATROL: Record<'1F' | '2F' | 'B1', [number, number][]> = {
  '1F': [[23, 32], [13, 18], [36, 18], [24, 12], [30, 5], [16, 4], [26, 26], [12, 33], [33, 35], [18, 12], [39, 11], [19, 24], [35, 20], [23, 6]],
  '2F': [[14, 4], [22, 5], [14, 14], [11, 12], [24, 14], [14, 24], [5, 12], [26, 24], [8, 19], [17, 14]],
  B1: [[22, 20], [28, 25], [20, 8], [25, 4], [18, 12], [36, 21], [39, 17], [36, 8], [15, 26], [6, 22], [30, 17], [18, 22]],
};
