import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { Rng } from '../src/core/rng';
import type { GameKind, Patron } from '../src/core/types';
import { make, run } from './fixtures/sim';
import { coupNet, dealCoup, playHand, pokerPot, streakSuspicion } from '../src/sim/odds';

describe('odds', () => {
  const HANDS = 1_500_000;
  for (const game of ['slots', 'roulette', 'blackjack', 'baccarat'] as Exclude<GameKind, 'poker'>[]) {
    const def = CATALOG[game].game!;
    it(`${game} converges on the configured edge`, () => {
      for (const edge of [def.edge, def.edgeRange[1]]) for (const level of [1, 3]) {
        const rng = new Rng(11);
        let net = 0;
        let square = 0;
        for (let i = 0; i < HANDS; i++) { const n = playHand(game, 1, edge, level, rng).net; net += n; square += n * n; }
        const error = Math.sqrt(square / HANDS) / Math.sqrt(HANDS);
        expect(Math.abs(-net / HANDS - edge), `edge ${edge} level ${level}`).toBeLessThan(4 * error);
      }
    });
  }

  it('poker pays every pot less exactly the rake', () => {
    const rng = new Rng(3);
    for (let i = 0; i < 500; i++) expect(pokerPot(100, [1, 1, 2, 1], 0.05, rng).reduce((a, b) => a + b, 0)).toBeCloseTo(-20, 6);
  });

  it('rarely suspects honest flat bettors, though streaks happen', () => {
    const rng = new Rng(5);
    let flagged = 0;
    let ahead = 0;
    for (let n = 0; n < 4000; n++) {
      const history: Patron['history'] = [];
      for (let i = 0; i < 24; i++) history.push({ bet: 100, net: playHand('blackjack', 100, CATALOG.blackjack.game!.edge, 1, rng).net, game: 'blackjack', t: i });
      if (history.reduce((a, h) => a + h.net, 0) >= 800) ahead++;
      if (streakSuspicion(history) > 0.5) flagged++;
    }
    expect(ahead).toBeGreaterThan(40);
    expect(flagged / 4000).toBeLessThan(0.03);
  });

  it('baccarat treats both sides alike and only takes its commission', () => {
    const rng = new Rng(17);
    const edge = CATALOG.baccarat.game!.edge;
    const n = 1_000_000;
    const net = { player: 0, banker: 0 };
    let worst = 0;
    let best = -1;
    for (let i = 0; i < n; i++) {
      const coup = dealCoup(rng);
      const [p, b] = [coupNet(1, 'player', coup, edge), coupNet(1, 'banker', coup, edge)];
      net.player += p;
      net.banker += b;
      worst = Math.min(worst, p + b);
      best = Math.max(best, p + b);
    }
    expect(best).toBeLessThanOrEqual(0);
    expect(worst).toBeGreaterThan(-3 * edge);
    for (const side of ['player', 'banker'] as const) expect(Math.abs(-net[side] / n - edge)).toBeLessThan(0.004);
  });
});

describe('poker table', () => {
  it('honours the ante already on the table when the limits change mid-hand', () => {
    const { g, sim } = make(7);
    const table = g.state.buildings.find((b) => b.kind === 'poker')!;
    let hands = 0;
    run(g, 840, () => {
      for (const p of g.state.patrons) expect(p.bankroll).toBeGreaterThanOrEqual(0);
      if (table.round.phase !== 'playing') { table.minBet = CATALOG.poker.game!.minBet; return; }
      if (table.minBet === 1_000_000) return;
      hands++;
      const bets = g.state.patrons.filter((p) => p.targetId === table.id).map((p) => sim.ctx.pm.get(p.id)!.bet).filter((x) => x > 0);
      expect(new Set(bets).size).toBe(1);
      table.minBet = 1_000_000;
    });
    expect(hands).toBeGreaterThan(0);
  });

  it('hands the ante back when only one player is left', () => {
    const { g, sim } = make(7);
    const table = g.state.buildings.find((b) => b.kind === 'poker')!;
    for (let i = 0; i < 840 * 30 && table.round.phase !== 'playing'; i++) g.step(1 / 30);
    expect(table.round.phase).toBe('playing');
    const [last, ...others] = g.state.patrons.filter((p) => p.targetId === table.id && sim.ctx.pm.get(p.id)!.bet > 0);
    for (const p of others) sim.patrons.release(p);
    const { bankroll } = last;
    table.round.t = table.round.duration;
    sim.rounds.update(1 / 30);
    expect(table.round.phase).toBe('idle');
    expect(sim.ctx.pm.get(last.id)!.bet).toBe(0);
    expect(last.bankroll).toBe(bankroll);
  });
});

describe('drinks at the table', () => {
  it('cannot be paid for with chips already bet', () => {
    const { g, sim } = make(7);
    const p = sim.patrons.spawn('regular');
    const m = sim.ctx.pm.get(p.id)!;
    p.bankroll = 1_000;
    m.bet = 1_000;
    sim.patrons.serve(p, false, undefined, undefined);
    sim.patrons.serve(p, true, undefined, undefined);
    expect(p.bankroll).toBe(1_000);
    m.bet = 0;
    sim.patrons.serve(p, false, undefined, undefined);
    expect(p.bankroll).toBeLessThan(1_000);
    expect(g.state.economy.today.bar).toBe(1_000 - p.bankroll);
  });
});
