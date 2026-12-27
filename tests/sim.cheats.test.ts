import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, make, run } from './fixtures/sim';

const seeds = Array.from({ length: 12 }, (_, i) => 100 + i);

describe('cheats', () => {
  it('gives cheats a real advantage and a visible trail', () => {
    let won = 0;
    let wagered = 0;
    let cheats = 0, cheatN = 0, honest = 0, honestN = 0;
    for (const seed of seeds) {
      const { g, sim } = make(seed);
      g.bus.on('patronLeft', ({ patron: p }) => { if (p.tier === 'cheater') { won += p.bankroll - p.startBankroll; wagered++; } });
      run(g, DAY_SECONDS, (i) => {
        if (i % 1800 === 0 && i < 9000) sim.patrons.spawn('cheater');
        if (i % 150) return;
        for (const p of g.state.patrons) if (p.hands >= 14) {
          if (p.tier === 'cheater') { cheats += p.suspicion; cheatN++; } else { honest += p.suspicion; honestN++; }
        }
      });
    }
    expect(won / wagered).toBeGreaterThan(500);
    expect(cheats / cheatN).toBeGreaterThan(0.4);
    expect(honest / honestN).toBeLessThan(0.15);
  }, 60_000);
});
