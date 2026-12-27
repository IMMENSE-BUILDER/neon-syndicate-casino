import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { DAY_SECONDS, houseMoney, make, run, scaleEdge } from './fixtures/sim';

interface Day { net: number; expected: number; mood: number; cost: number; luck: number; spread: number }

/**
 * One day at the starter casino. `luck` is what the tables won beyond their odds,
 * and `spread` the variance that luck should have.
 */
const day = (seed: number, k = 1): Day => {
  const { g } = make(seed, scaleEdge(k));
  const start = houseMoney(g);
  let luck = 0;
  let spread = 0;
  let mood = 0;
  let n = 0;
  g.bus.on('roundEnd', ({ building: b }) => {
    for (const p of g.state.patrons) {
      const h = p.history[p.history.length - 1];
      if (p.targetId !== b.id || p.seat === null || !h || h.t !== g.state.time) continue;
      if (p.tier === 'cheater' || h.game === 'poker') continue;
      const won = -h.net - h.bet * b.houseEdge;
      luck += won;
      spread += won * won;
    }
  });
  run(g, DAY_SECONDS, (i) => { if (i % 300 === 0) for (const p of g.state.patrons) { mood += p.mood; n++; } });
  let cost = 0;
  for (const b of g.state.buildings) cost += CATALOG[b.kind].upkeepPerHour * 14;
  for (const m of g.state.staff) cost += m.wagePerHour * 14;
  return { net: houseMoney(g) - start, expected: g.state.buildings.reduce((a, b) => a + b.stats.wagered * b.houseEdge, 0), mood: mood / n, cost, luck, spread };
};
const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]): number => sum(v) / v.length;
const seeds = Array.from({ length: 12 }, (_, i) => 100 + i);

describe('economy', () => {
  // Taking measured table luck out of each day leaves the profit the business really earns.
  // That needs far fewer days than averaging the luck away, and the luck is checked on its own.
  it('makes the starter casino profitable but not runaway, and punishes greedy odds with bad moods', () => {
    const fair = seeds.slice(0, 8).map((s) => day(s));
    const greedy = seeds.slice(0, 4).map((s) => day(s, 2));
    const profit = fair.map((d) => d.net - d.cost - d.luck);
    expect(mean(profit)).toBeGreaterThan(30_000);
    expect(mean(profit)).toBeLessThan(150_000);
    expect(Math.abs(sum(fair.map((d) => d.luck)))).toBeLessThan(4 * Math.sqrt(sum(fair.map((d) => d.spread))));
    expect(mean(greedy.map((d) => d.expected))).toBeGreaterThan(mean(fair.map((d) => d.expected)) * 1.2);
    expect(mean(greedy.map((d) => d.mood))).toBeLessThan(mean(fair.map((d) => d.mood)) - 0.08);
  }, 60_000);
});
