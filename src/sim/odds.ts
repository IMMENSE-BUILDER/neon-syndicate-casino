import { CATALOG } from '../core/catalog';
import type { Rng } from '../core/rng';
import type { GameKind, Patron } from '../core/types';

export interface Outcome { net: number; jackpot: boolean }

/** Slot returns per unit staked, with base probabilities. Scaled to reach the target edge. */
const REEL: [ret: number, p: number][] = [[1, 0.1], [2, 0.1], [4, 0.045], [10, 0.012], [40, 0.002]];
const REEL_RETURN = REEL.reduce((s, [r, p]) => s + r * p, 0);
const JACKPOT_RETURN = 0.12;
export const jackpotMultiple = (level: number): number => 120 + 60 * level;

/** Pays `odds` to 1, sized so the expected loss equals the edge. */
const straight = (bet: number, edge: number, odds: number, rng: Rng): number =>
  rng.chance((1 - edge) / (odds + 1)) ? bet * odds : -bet;

/** Even-money game with pushes; `bonus` is the chance of a 3:2 natural. */
function evenMoney(bet: number, edge: number, push: number, bonus: number, rng: Rng): number {
  const live = 1 - push - bonus;
  const win = Math.max(0, Math.min(live, (live - edge - bonus * 1.5) / 2));
  const r = rng.next();
  if (r < bonus) return bet * 1.5;
  if (r < bonus + win) return bet;
  return r < bonus + win + push ? 0 : -bet;
}

/**
 * One player's result against the house. `edge` may be negative when a cheat
 * holds the advantage. Poker is played between patrons; see `pokerPot`.
 */
export function playHand(game: Exclude<GameKind, 'poker'>, bet: number, edge: number, level: number, rng: Rng): Outcome {
  switch (game) {
    case 'slots': {
      const multiple = jackpotMultiple(level);
      let r = rng.next();
      const top = JACKPOT_RETURN / multiple;
      if (r < top) return { net: bet * (multiple - 1), jackpot: true };
      r -= top;
      const scale = (1 - edge - JACKPOT_RETURN) / REEL_RETURN;
      for (const [ret, p] of REEL) {
        if (r < p * scale) return { net: bet * (ret - 1), jackpot: false };
        r -= p * scale;
      }
      return { net: -bet, jackpot: false };
    }
    case 'roulette': {
      const r = rng.next();
      return { net: straight(bet, edge, r < 0.55 ? 1 : r < 0.88 ? 2 : r < 0.99 ? 5 : 35, rng), jackpot: false };
    }
    case 'blackjack': return { net: evenMoney(bet, edge, 0.085, 0.045, rng), jackpot: false };
    case 'baccarat': return { net: edge < 0 ? evenMoney(bet, edge, TIE, 0, rng) : coupNet(bet, 'banker', dealCoup(rng), edge), jackpot: false };
  }
}

export type Side = 'player' | 'banker';
const TIE = 0.095;

/** One baccarat coup, shared by the whole table. */
export const dealCoup = (rng: Rng): Side | 'tie' => {
  const r = rng.next();
  return r < TIE ? 'tie' : r < TIE + (1 - TIE) / 2 ? 'player' : 'banker';
};

/** Both sides win equally often; the house earns its edge as a commission on winning bets. */
export const coupNet = (bet: number, side: Side, result: Side | 'tie', edge: number): number =>
  result === 'tie' ? 0 : result === side ? bet * (1 - (2 * edge) / (1 - TIE)) : -bet;

/** Every player antes `stake`; one wins the pot less the rake. Returns net per player. */
export function pokerPot(stake: number, weights: number[], rake: number, rng: Rng): number[] {
  let r = rng.next() * weights.reduce((a, b) => a + b, 0);
  let winner = weights.length - 1;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) { winner = i; break; } }
  const pot = stake * weights.length;
  return weights.map((_, i) => (i === winner ? pot * (1 - rake) - stake : -stake));
}

export const fairEdge = (game: GameKind): number => CATALOG[game].game!.edge;
/** Positive when the odds are worse than the catalog norm, in doublings. */
export const rigging = (game: GameKind, edge: number): number => Math.log2(edge / fairEdge(game));

export const roundBet = (bet: number): number => {
  const unit = bet < 100 ? 5 : bet < 1_000 ? 25 : bet < 10_000 ? 100 : 500;
  return Math.max(unit, Math.round(bet / unit) * unit);
};

const SIGMA: Record<GameKind, number> = { slots: 1.9, blackjack: 1, roulette: 1.7, poker: 1.9, baccarat: 0.95 };

/**
 * How unlikely the recorded results are for an honest player, 0..1, from the
 * excess win over expectation and from bets that jump in time with wins.
 */
export function streakSuspicion(history: Patron['history']): number {
  if (history.length < 6) return 0;
  let excess = 0;
  let variance = 0;
  let wonBets = 0, wins = 0, lostBets = 0, losses = 0;
  for (const h of history) {
    excess += Math.min(h.net, h.bet * 4) + fairEdge(h.game) * h.bet;
    variance += (SIGMA[h.game] * h.bet) ** 2;
    if (h.net > 0) { wonBets += h.bet; wins++; } else if (h.net < 0) { lostBets += h.bet; losses++; }
  }
  const z = excess / Math.sqrt(variance);
  if (z <= 0.3) return 0;
  const bets = history.map((h) => h.bet).sort((a, b) => a - b);
  const jump = Math.min(1, Math.max(0, bets[bets.length - 1] / bets[Math.floor(bets.length * 0.3)] - 2) / 4);
  const timing = wins && losses ? Math.min(1, Math.max(0, wonBets / wins / (lostBets / losses) - 1)) : 0;
  const seen = Math.min(1, history.length / 14);
  return Math.min(1, seen * (0.29 * (z - 0.3) + 0.22 * jump + 0.18 * timing));
}
