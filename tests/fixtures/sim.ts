import { expect } from 'vitest';
import { CATALOG } from '../../src/core/catalog';
import { Game } from '../../src/core/game';
import { starterState } from '../../src/core/starter';
import { createSimSystems, SimSystem } from '../../src/sim';

export const STEP = 1 / 30;
export const DAY_SECONDS = 840;

export const make = (seed = 7, tweak?: (g: Game) => void): { g: Game; sim: SimSystem } => {
  const g = new Game(starterState(seed));
  tweak?.(g);
  const [sim] = createSimSystems() as [SimSystem];
  g.use(sim);
  return { g, sim };
};
export const run = (g: Game, seconds: number, each?: (i: number) => void): void => {
  for (let i = 0; i < seconds * 30; i++) { g.step(STEP); each?.(i); }
};
export const houseMoney = (g: Game): number => {
  const e = g.state.economy;
  return e.cash + e.cageCash + e.vault + g.state.staff.filter((m) => m.role === 'courier').reduce((a, m) => a + m.carrying, 0);
};
export const scaleEdge = (k: number) => (g: Game): void => {
  for (const b of g.state.buildings) {
    const def = CATALOG[b.kind].game;
    if (def) b.houseEdge = Math.min(def.edgeRange[1], b.houseEdge * k);
  }
};
export const checkReferences = (g: Game): void => {
  const staff = new Map(g.state.staff.map((m) => [m.id, m]));
  const crewed = new Set<number>();
  for (const b of g.state.buildings) b.crew.forEach((id, i) => {
    if (id === null) return;
    expect(staff.get(id)?.role).toBe(CATALOG[b.kind].crew[i].role);
    expect(crewed.has(id), `staff ${id} holds two posts`).toBe(false);
    crewed.add(id);
  });
  const seats = new Set<string>();
  const ids = new Set(g.state.buildings.map((b) => b.id));
  for (const p of g.state.patrons) {
    if (p.seat === null) continue;
    expect(ids.has(p.targetId!), `${p.name} holds a seat in a missing building`).toBe(true);
    const key = `${p.targetId}:${p.seat}`;
    expect(seats.has(key), `seat ${key} taken twice`).toBe(false);
    seats.add(key);
  }
};
