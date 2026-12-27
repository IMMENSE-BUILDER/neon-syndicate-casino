import type { GameKind, Patron } from '../core/types';
import { ALERT } from './tuning';

const clamp = (x: number): number => Math.max(0, Math.min(1, x));

/** Rounds an honest player ends ahead, by game. */
const FAIR_WIN: Record<GameKind, number> = { slots: 0.3, blackjack: 0.45, roulette: 0.46, poker: 0.34, baccarat: 0.48 };

export interface Evidence {
  /** 0..1 from play alone, before camera attention. */
  score: number;
  wins: number;
  hands: number;
  expected: number;
  streak: number;
  /** Largest raise over the patron's usual bet. */
  jump: number;
  raised: number;
  raisedWins: number;
  /** Net over wagered. */
  roi: number;
}

/** Statistical reading of a patron's visible results. Never consults who the patron really is. */
export function assess(p: Patron): Evidence {
  const h = p.history;
  const n = h.length;
  const e: Evidence = { score: 0, wins: 0, hands: n, expected: 0, streak: 0, jump: 1, raised: 0, raisedWins: 0, roi: 0 };
  let variance = 0;
  let bet = 0;
  let net = 0;
  for (const r of h) {
    const f = FAIR_WIN[r.game];
    if (r.net > 0) e.wins++;
    e.expected += f;
    variance += f * (1 - f);
    bet += r.bet;
    net += r.net;
  }
  for (let i = n - 1; i >= 0 && h[i].net > 0; i--) e.streak++;
  if (n < ALERT.minHands || bet <= 0) return e;
  const sorted = h.map((r) => r.bet).sort((a, b) => a - b);
  const usual = Math.max(1e-6, sorted[Math.floor((n - 1) * 0.35)]);
  for (const r of h) {
    e.jump = Math.max(e.jump, r.bet / usual);
    if (r.bet >= usual * 1.9) { e.raised++; if (r.net > 0) e.raisedWins++; }
  }
  e.roi = net / bet;
  const luck = clamp((e.wins - e.expected) / Math.sqrt(variance) / 3.2);
  // Raising is only a tell when the raised hands also keep winning.
  const timing = e.raised >= 3 ? clamp((e.raisedWins / e.raised - 0.5) / 0.35) * clamp(e.raised / 5) * clamp((e.jump - 1.4) / 1.6) : 0;
  const sampled = clamp(n / 12);
  e.score = clamp((0.52 * luck + 0.3 * timing + 0.14 * clamp((e.streak - 2) / 5) + 0.14 * clamp(e.roi / 0.6) + 0.22 * clamp(p.suspicion)) * (0.6 + 0.4 * sampled));
  return e;
}

export function describe(e: Evidence, game: GameKind): string {
  const wins = `won ${e.wins} of ${e.hands}, about ${Math.round(e.expected)} expected`;
  if (e.raised >= 3 && e.raisedWins / e.raised > 0.6) {
    const label = game === 'blackjack' ? 'Card counting' : game === 'slots' ? 'Machine tampering' : 'Timed bets';
    return `${label}: raises up to ${e.jump.toFixed(1)}x and took ${e.raisedWins} of ${e.raised} raised rounds; ${wins}`;
  }
  if (e.streak >= 5) return `Win streak: ${e.streak} in a row; ${wins}`;
  return `${game === 'slots' ? 'Machine tampering' : 'Abnormal win rate'}: ${wins}, up ${Math.round(e.roi * 100)}% on money wagered`;
}
