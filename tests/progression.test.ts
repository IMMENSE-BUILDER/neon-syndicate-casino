import { describe, expect, it } from 'vitest';
import { starterState } from '../src/core/starter';
import { createGame } from '../src/createGame';
import { ScriptedPlayer } from './fixtures/player';

const LONG = 280_000;

describe('progression', () => {
  it('gives five stars to a player who hires, builds, upgrades and defends', () => {
    const game = createGame(starterState(7));
    const player = new ScriptedPlayer(game);
    const e = game.state.economy;
    while (!e.milestones.includes('star-5') && game.state.day <= 40) player.play(1);
    expect(e.milestones).toContain('star-5');
    expect(game.state.day).toBeGreaterThan(7);
  }, LONG);

  it('gives a passive owner no star progress', () => {
    const game = createGame(starterState(7));
    let best = 0;
    while (game.state.day < 8) { game.step(1 / 30); best = Math.max(best, game.state.economy.stars); }
    expect(best).toBeLessThan(3.2);
    expect(game.state.economy.milestones).not.toContain('star-3-5');
  }, LONG);

  it('makes a beginner who ejects every suspect pay, without sinking them', () => {
    const game = createGame(starterState(21));
    const beginner = new ScriptedPlayer(game, 0);
    beginner.invest = () => {};
    let bill = 0;
    let lowest = Infinity;
    game.bus.on('notify', ({ title, body }) => { if (title.startsWith('Wrongful')) bill += Number(body!.match(/\$([\d,]+)/)![1].replace(/,/g, '')); });
    beginner.play(5, () => { lowest = Math.min(lowest, game.state.economy.cash); });
    expect(bill).toBeGreaterThan(100_000);
    expect(lowest).toBeGreaterThan(250_000);
    expect(game.state.economy.loan).toBe(0);
  }, LONG);
});
