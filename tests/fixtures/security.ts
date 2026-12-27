import { CATALOG } from '../../src/core/catalog';
import { Game } from '../../src/core/game';
import { spotToWorld } from '../../src/core/grid';
import { Rng } from '../../src/core/rng';
import { starterState } from '../../src/core/starter';
import { makeStaff, staffSpawn } from '../../src/core/state';
import type { Building, GameEvents, GameKind, Patron, PatronTier } from '../../src/core/types';
import { SecuritySystem } from '../../src/security/system';

export interface Rig { game: Game; sec: SecuritySystem; log: GameEvents['notify'][]; run(seconds: number, until?: () => boolean): boolean }

export function rig(seed = 7, edit?: (g: Game['state']) => void): Rig {
  const state = starterState(seed);
  edit?.(state);
  const sec = new SecuritySystem();
  const game = new Game(state).use(sec);
  const log: GameEvents['notify'][] = [];
  game.bus.on('notify', (n) => log.push(n));
  return {
    game, sec, log,
    run(seconds, until) {
      for (let i = 0; i < seconds * 30; i++) { if (until?.()) return true; game.step(1 / 30); }
      return until?.() ?? true;
    },
  };
}

export const guards = (g: Game) => g.state.staff.filter((m) => m.role === 'guard');

export function setGuards(state: Game['state'], n: number): void {
  const rng = new Rng(99);
  while (state.staff.filter((m) => m.role === 'guard').length > n) {
    const i = state.staff.map((m) => m.role).lastIndexOf('guard');
    const [m] = state.staff.splice(i, 1);
    for (const b of state.buildings) b.crew = b.crew.map((c) => (c === m.id ? null : c));
  }
  while (state.staff.filter((m) => m.role === 'guard').length < n) state.staff.push(makeStaff(state, 'guard', staffSpawn(), rng));
}

export function seat(game: Game, b: Building, n: number, tier: PatronTier, bankroll = 5_000): Patron {
  const s = game.state;
  const w = spotToWorld(b, CATALOG[b.kind].seats[n]);
  const p: Patron = {
    id: s.nextId++, type: 'patron', name: `Guest ${n}`, floor: b.floor, x: w.x, z: w.z, heading: w.heading, pose: 'play', look: n, path: [],
    tier, coverTier: tier === 'cheater' ? 'regular' : tier, bankroll, startBankroll: bankroll, mood: 0.7, excitement: 0.4, thirst: 0.2, suspicion: 0,
    state: 'playing', targetId: b.id, seat: n, history: [], hands: 0, wins: 0, exposed: false, interceptedBy: null, thought: '',
  };
  b.seats[n] = p.id;
  s.patrons.push(p);
  return p;
}

const HONEST: Record<GameKind, number> = { slots: 0.3, blackjack: 0.44, roulette: 0.46, poker: 0.33, baccarat: 0.48 };

/** One round: honest players win at the true odds, cheats win more and raise when they know. */
export function deal(game: Game, p: Patron, rng: Rng): void {
  const kind = game.building(p.targetId)!.kind as GameKind;
  const cheat = p.tier === 'cheater';
  const knows = cheat && rng.chance(0.4);
  const won = rng.chance(knows ? 0.88 : cheat ? 0.52 : HONEST[kind]);
  const bet = Math.round(100 * rng.range(0.8, 1.3) * (knows ? 3 : rng.chance(0.12) ? 2.2 : 1));
  const net = won ? Math.round(bet * (1 / HONEST[kind] - 1) * 0.97) : -bet;
  p.bankroll += net;
  p.hands++;
  if (won) p.wins++;
  p.history.push({ bet, net, game: kind, t: game.state.time });
  if (p.history.length > 24) p.history.shift();
}

/** Stand-in for the sim: removes patrons marked gone. */
export function sweep(game: Game): void {
  const s = game.state;
  for (const p of s.patrons.filter((x) => x.state === 'gone')) {
    for (const b of s.buildings) b.seats = b.seats.map((x) => (x === p.id ? null : x));
    s.patrons.splice(s.patrons.indexOf(p), 1);
    game.bus.emit('patronLeft', { patron: p, reason: 'ejected' });
  }
}
