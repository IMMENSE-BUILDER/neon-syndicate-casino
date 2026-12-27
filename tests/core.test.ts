import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { cellToWorld, CHECKPOINTS, LANDMARKS } from '../src/core/floors';
import { Game } from '../src/core/game';
import { spotToWorld } from '../src/core/grid';
import { starterState } from '../src/core/starter';
import { entrancePlace } from '../src/core/state';

const make = (): Game => new Game(starterState(7));

describe('core', () => {
  it('lets the public reach every seat and staff reach every post', () => {
    const g = make();
    for (const b of g.state.buildings) {
      for (const s of CATALOG[b.kind].seats) expect(g.nav.path(entrancePlace(), spotToWorld(b, s), 'public'), `${b.kind}@${b.cx},${b.cz}`).not.toBeNull();
      for (const c of CATALOG[b.kind].crew) expect(g.nav.path(entrancePlace(), spotToWorld(b, c.spot))).not.toBeNull();
    }
  });

  it('routes intruders to the vault, and sealed checkpoints stop them', () => {
    const g = make();
    const c = LANDMARKS.serviceDoor.cells[0];
    const from = cellToWorld('B1', c.cx, c.cz);
    const to = cellToWorld('B1', 8, 7);
    expect(g.nav.path(from, to, 'intruder')).not.toBeNull();
    for (const k of CHECKPOINTS) g.nav.setBarrier(k.id, 'B1', k.cells, ['intruder']);
    expect(g.nav.path(from, to, 'intruder')).toBeNull();
    expect(g.nav.path(from, to, 'staff')).not.toBeNull();
  });

  it('keeps the public out of B1', () => {
    const g = make();
    expect(g.nav.path(entrancePlace(), cellToWorld('B1', 22, 20), 'public')).toBeNull();
  });

  it('places, upgrades and sells with matching cash changes', () => {
    const g = make();
    const cash = g.state.economy.cash;
    const b = g.place('palm', '1F', 21, 30, 0)!;
    expect(g.upgrade(b.id)).toBe(true);
    expect(g.state.economy.cash).toBe(cash - 2_500 - 3_000);
    expect(g.place('palm', '1F', 21, 30, 0)).toBeNull();
    g.sell(b.id);
    expect(g.state.economy.cash).toBe(cash - 2_750);
  });

  it('refuses locked wings until bought', () => {
    const g = make();
    expect(g.place('palm', '1F', 2, 10, 0)).toBeNull();
    g.unlockWing('west');
    expect(g.place('palm', '1F', 2, 10, 0)).not.toBeNull();
  });
});
