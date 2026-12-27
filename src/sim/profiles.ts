import type { GameKind, Patron, PatronTier } from '../core/types';

export type HonestTier = Exclude<PatronTier, 'cheater'>;
export type BettingStyle = 'flat' | 'chaser' | 'presser';
/** What a cheater works on: card counting, slot rigging or marked cards and late bets. */
export type CheatMethod = 'counter' | 'rigger' | 'marker';

export interface TierProfile {
  bankroll: [number, number];
  /** Base bet as a share of the opening bankroll. */
  stake: [number, number];
  /** Seconds on the property before getting tired. */
  stay: [number, number];
  /** Seconds tolerated in a queue or at a stopped game. */
  patience: [number, number];
  /** Rounds at one table before wanting a change. */
  rounds: [number, number];
  taste: Record<GameKind, number>;
  /** How much an odds increase and prestige matter when choosing. */
  oddsSense: number;
  auraSense: number;
  drinkPrice: number;
  drinkCost: number;
  styles: BettingStyle[];
}

export const TIERS: Record<PatronTier, TierProfile> = {
  tourist: {
    bankroll: [1_200, 6_500], stake: [0.02, 0.045], stay: [160, 300], patience: [14, 28], rounds: [10, 26],
    taste: { slots: 1.7, blackjack: 0.6, roulette: 0.9, poker: -2, baccarat: -4 },
    oddsSense: 0.35, auraSense: 0.4, drinkPrice: 28, drinkCost: 9, styles: ['flat', 'flat', 'chaser'],
  },
  regular: {
    bankroll: [10_000, 80_000], stake: [0.02, 0.045], stay: [240, 460], patience: [28, 50], rounds: [9, 22],
    taste: { slots: 0.6, blackjack: 1.3, roulette: 1.2, poker: 1.5, baccarat: 0 },
    oddsSense: 0.7, auraSense: 0.5, drinkPrice: 45, drinkCost: 14, styles: ['flat', 'chaser', 'presser'],
  },
  whale: {
    bankroll: [200_000, 900_000], stake: [0.009, 0.02], stay: [280, 520], patience: [22, 40], rounds: [12, 28],
    taste: { slots: -3, blackjack: 0.7, roulette: 0.5, poker: 1.9, baccarat: 1.4 },
    oddsSense: 0.5, auraSense: 1.1, drinkPrice: 240, drinkCost: 80, styles: ['presser', 'presser', 'flat'],
  },
  cheater: {
    bankroll: [2_500, 12_000], stake: [0.012, 0.02], stay: [320, 560], patience: [40, 70], rounds: [45, 80],
    taste: { slots: 0, blackjack: 0, roulette: 0, poker: 0, baccarat: -2 },
    oddsSense: 0.1, auraSense: 0, drinkPrice: 28, drinkCost: 9, styles: ['flat'],
  },
};

/** Deterministic 0..1 trait from the agent's look, so traits survive a save. */
export const trait = (look: number, salt: number): number => {
  let h = (look ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export const between = ([a, b]: [number, number], t: number): number => a + (b - a) * t;

export const cheatMethod = (p: Patron): CheatMethod => {
  const t = trait(p.look, 11);
  return t < 0.55 ? 'counter' : t < 0.8 ? 'rigger' : 'marker';
};

export const CHEAT_GAMES: Record<CheatMethod, GameKind[]> = {
  counter: ['blackjack'], rigger: ['slots'], marker: ['roulette', 'poker'],
};

export const styleOf = (p: Patron): BettingStyle => {
  const s = TIERS[p.tier].styles;
  return s[Math.floor(trait(p.look, 3) * s.length)];
};
export const baseStake = (p: Patron): number => p.startBankroll * between(TIERS[p.tier].stake, trait(p.look, 5));
