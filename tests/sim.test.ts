import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { Game } from '../src/core/game';
import { Rng } from '../src/core/rng';
import { starterState } from '../src/core/starter';
import type { Building, GameKind, LedgerKey, Patron, Staff, StaffRole } from '../src/core/types';
import { createSimSystems, SimSystem } from '../src/sim';
import { playHand, pokerPot, streakSuspicion } from '../src/sim/odds';

const STEP = 1 / 30;
const DAY_SECONDS = 840;

const make = (seed = 7, tweak?: (g: Game) => void): { g: Game; sim: SimSystem } => {
  const g = new Game(starterState(seed));
  tweak?.(g);
  const [sim] = createSimSystems() as [SimSystem];
  g.use(sim);
  return { g, sim };
};
const run = (g: Game, seconds: number, each?: (i: number) => void): void => {
  for (let i = 0; i < seconds * 30; i++) { g.step(STEP); each?.(i); }
};
const houseMoney = (g: Game): number => {
  const e = g.state.economy;
  return e.cash + e.cageCash + e.vault + g.state.staff.filter((m) => m.role === 'courier').reduce((a, m) => a + m.carrying, 0);
};
const scaleEdge = (k: number) => (g: Game): void => {
  for (const b of g.state.buildings) {
    const def = CATALOG[b.kind].game;
    if (def) b.houseEdge = Math.min(def.edgeRange[1], b.houseEdge * k);
  }
};
const checkReferences = (g: Game): void => {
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
});

describe('a full day', () => {
  it('opens a new game with guests already on the floor, and only then', () => {
    const { g } = make();
    run(g, 2);
    expect(g.state.patrons.length).toBeGreaterThan(15);
    const later = make(7, (x) => { x.state.time = 500; }).g;
    run(later, 2);
    expect(later.state.patrons.length).toBeLessThan(5);
  });

  it('leaves nobody stuck, double-seated or without a thought', () => {
    const { g } = make();
    const still = new Map<number, { x: number; z: number; floor: string; t: number }>();
    let peak = 0;
    run(g, DAY_SECONDS, (i) => {
      if (i % 30) return;
      checkReferences(g);
      peak = Math.max(peak, g.state.patrons.length);
      const spots = new Set<string>();
      for (const p of g.state.patrons) {
        expect(p.thought.length).toBeGreaterThan(0);
        expect(Number.isFinite(p.x + p.z + p.bankroll)).toBe(true);
        expect(p.bankroll).toBeGreaterThanOrEqual(0);
        if (p.state === 'playing') {
          const spot = `${p.floor}:${p.x.toFixed(2)}:${p.z.toFixed(2)}`;
          expect(spots.has(spot), `two players at ${spot}`).toBe(false);
          spots.add(spot);
        }
        const was = still.get(p.id);
        const travelling = p.state === 'walking' || p.state === 'arriving' || p.state === 'leaving' || p.state === 'deciding';
        if (!travelling || !was || was.floor !== p.floor || Math.hypot(was.x - p.x, was.z - p.z) > 0.3) still.set(p.id, { x: p.x, z: p.z, floor: p.floor, t: i });
        else expect((i - was.t) / 30, `${p.name} stuck ${p.state}: ${p.thought}`).toBeLessThan(45);
      }
    });
    expect(peak).toBeGreaterThan(60);
    expect(peak).toBeLessThanOrEqual(160);
  });

  it('is deterministic for a seed', () => {
    const [a, b] = [make(21).g, make(21).g];
    run(a, 240);
    run(b, 240);
    expect(a.state.economy).toEqual(b.state.economy);
    expect(a.state.patrons).toEqual(b.state.patrons);
  });

  it('conserves money between patrons, the ledger and the house', () => {
    const { g } = make(9);
    const start = houseMoney(g);
    const days: Partial<Record<LedgerKey, number>>[] = [];
    g.bus.on('dayEnded', ({ report }) => days.push(report.ledger));
    let lost = 0;
    g.bus.on('patronLeft', ({ patron }) => { lost += patron.startBankroll - patron.bankroll; });
    run(g, DAY_SECONDS + 60);
    for (const p of g.state.patrons) lost += p.startBankroll - p.bankroll;
    const sum = (k: LedgerKey): number => [...days, g.state.economy.today].reduce((a, d) => a + (d[k] ?? 0), 0);
    const taken = sum('gaming') - sum('jackpots') + sum('bar') + sum('tips');
    expect(taken).toBeCloseTo(lost, 2);
    expect(houseMoney(g) - start).toBeCloseTo(taken - sum('comps') - sum('repairs'), 2);
  });

  it('averages under 2 ms a step with a packed house', () => {
    const { g, sim } = make(7, (x) => { x.state.economy.stars = 5; });
    run(g, 120);
    while (g.state.patrons.length < 160) sim.patrons.spawn('regular');
    const t = performance.now();
    run(g, 60);
    expect((performance.now() - t) / 1800).toBeLessThan(2);
  });
});

describe('economy', () => {
  const day = (seed: number, k = 1): { net: number; expected: number; mood: number; cost: number } => {
    const { g } = make(seed, scaleEdge(k));
    const start = houseMoney(g);
    let mood = 0;
    let n = 0;
    run(g, DAY_SECONDS, (i) => { if (i % 300 === 0) for (const p of g.state.patrons) { mood += p.mood; n++; } });
    let cost = 0;
    for (const b of g.state.buildings) cost += CATALOG[b.kind].upkeepPerHour * 14;
    for (const m of g.state.staff) cost += m.wagePerHour * 14;
    return { net: houseMoney(g) - start, expected: g.state.buildings.reduce((a, b) => a + b.stats.wagered * b.houseEdge, 0), mood: mood / n, cost };
  };
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  const seeds = Array.from({ length: 24 }, (_, i) => 100 + i);

  it('makes the starter casino profitable but not runaway, and punishes greedy odds with bad moods', () => {
    const fair = seeds.map((s) => day(s));
    const greedy = seeds.map((s) => day(s, 2));
    const profit = mean(fair.map((d) => d.net - d.cost));
    expect(profit).toBeGreaterThan(0);
    expect(profit).toBeLessThan(250_000);
    expect(mean(greedy.map((d) => d.expected))).toBeGreaterThan(mean(fair.map((d) => d.expected)) * 1.2);
    expect(mean(greedy.map((d) => d.mood))).toBeLessThan(mean(fair.map((d) => d.mood)) - 0.08);
  }, 120_000);

  it('gives cheats a real advantage and a visible trail', () => {
    let won = 0;
    let wagered = 0;
    let cheats = 0, cheatN = 0, honest = 0, honestN = 0;
    for (const seed of seeds.slice(0, 12)) {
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

describe('releases', () => {
  it('voids the hand when its dealer is fired', () => {
    const { g } = make();
    run(g, 100);
    const table = (): Building | undefined => g.state.buildings.find((b) => b.kind === 'blackjack' && b.round.phase === 'playing');
    while (!table()) g.step(STEP);
    const b = table()!;
    const wagered = b.stats.wagered;
    g.fire(b.crew[0]!);
    g.step(STEP);
    expect(b.round.phase).toBe('idle');
    expect(b.stats.wagered).toBe(wagered);
  });

  it('frees seats and crew when a busy building is sold', () => {
    const { g } = make();
    run(g, 200);
    for (const kind of ['blackjack', 'slots', 'bar', 'cashier'] as const) {
      const b = g.state.buildings.find((x) => x.kind === kind)!;
      g.sell(b.id);
      run(g, 1);
      for (const a of [...g.state.patrons, ...g.state.staff]) expect(a.targetId).not.toBe(b.id);
      checkReferences(g);
    }
    run(g, 120, (i) => { if (i % 30 === 0) checkReferences(g); });
  });

  it('refills posts and loses no money when staff are fired mid-task', () => {
    const { g } = make();
    run(g, 200);
    for (const role of ['dealer', 'waitress', 'cashier', 'technician', 'pitBoss'] as StaffRole[]) {
      const m = g.state.staff.find((x) => x.role === role)!;
      g.fire(m.id);
      for (const b of g.state.buildings) expect(b.crew).not.toContain(m.id);
      run(g, 5);
      checkReferences(g);
    }
    run(g, 60);
    const cart = (): boolean => g.state.staff.some((m) => m.role === 'courier' && m.carrying > 0);
    g.state.economy.cageCash += 40_000;
    for (let i = 0; i < 30 * 200 && !cart(); i++) g.step(STEP);
    expect(cart()).toBe(true);
    const before = houseMoney(g);
    g.fire(g.state.staff.find((m) => m.role === 'courier' && m.carrying > 0)!.id);
    expect(houseMoney(g)).toBeCloseTo(before, 2);
  });
});

describe('loading a save', () => {
  it('still sends guests bound for the cage home', () => {
    const { g } = make();
    const bound = (x: Game): Patron[] => x.state.patrons.filter((p) => (p.state === 'walking' || p.state === 'queueing') && x.building(p.targetId)?.kind === 'cashier');
    run(g, 300);
    while (bound(g).length < 2) g.step(STEP);
    const copy = new Game(JSON.parse(JSON.stringify(g.state)));
    const guests = bound(copy);
    const hands = guests.map((p) => p.hands);
    copy.use(...createSimSystems());
    run(copy, 60);
    expect(guests.map((p) => p.hands)).toEqual(hands);
    for (const p of guests) expect(p.state === 'leaving' || p.state === 'gone' || p.state === 'cashing' || copy.building(p.targetId)?.kind === 'cashier', p.state).toBe(true);
  });

  it('picks up mid-evening without losing seats or money', () => {
    const { g } = make();
    run(g, 300);
    const copy = new Game(JSON.parse(JSON.stringify(g.state)));
    const before = houseMoney(copy);
    const crowd = copy.state.patrons.length;
    copy.use(...createSimSystems());
    expect(houseMoney(copy)).toBeCloseTo(before, 2);
    expect(copy.state.patrons.length).toBe(crowd);
    run(copy, 120, (i) => { if (i % 30 === 0) checkReferences(copy); });
    expect(copy.state.patrons.filter((p) => p.state === 'playing').length).toBeGreaterThan(20);
  });
});

describe('staff', () => {
  it('does not bill a guest whose order was cancelled by changing seats', () => {
    const { g, sim } = make();
    run(g, 60);
    const delivery = (): Staff | undefined => g.state.staff.find((m) => m.role === 'waitress' && m.task.startsWith('Bringing'));
    while (!delivery()) g.step(STEP);
    const m = delivery()!;
    const p = g.state.patrons.find((x) => x.id === sim.ctx.sm.get(m.id)!.orders[0])!;
    const { targetId, seat } = p;
    sim.patrons.release(p);
    Object.assign(p, { targetId, seat, state: 'playing' });
    g.building(targetId)!.seats[seat!] = p.id;
    let served = false;
    g.bus.on('drinkServed', ({ patron }) => { if (patron === p) served = true; });
    g.step(STEP);
    expect(sim.ctx.sm.get(m.id)!.orders).not.toContain(p.id);
    expect(served).toBe(false);
  });

  it('delivers comped and paid drinks, and cash to the vault', () => {
    const { g } = make(7, (x) => { for (const b of x.state.buildings) if (b.floor === '2F') b.compDrinks = true; });
    const drinks = { comped: 0, paid: 0 };
    let deposits = 0;
    g.bus.on('drinkServed', ({ comped }) => { drinks[comped ? 'comped' : 'paid']++; });
    g.bus.on('vaultDeposit', ({ amount }) => { deposits += amount; });
    run(g, 500);
    expect(drinks.comped).toBeGreaterThan(0);
    expect(drinks.paid).toBeGreaterThan(50);
    expect(deposits).toBeGreaterThan(0);
  });

  it('repairs jams and restores power', () => {
    const { g } = make();
    run(g, 60);
    const b = g.state.buildings.find((x) => x.kind === 'slots')!;
    g.setStatus(b, 'jammed');
    g.state.security.power['1F'] = false;
    run(g, 2);
    expect(g.state.buildings.find((x) => x.kind === 'blackjack' && x.floor === '1F')!.round.phase).toBe('idle');
    run(g, 180);
    expect(g.state.security.power['1F']).toBe(true);
    expect(b.status).toBe('ok');
  });

  it('keeps a pinned dealer at the chosen table', () => {
    const { g } = make();
    const table = g.state.buildings.find((x) => x.kind === 'roulette')!;
    const m = g.state.staff.find((x) => x.role === 'dealer' && !table.crew.includes(x.id))!;
    g.assign(m.id, table.id);
    run(g, 60);
    expect(m.postId).toBe(table.id);
    for (const b of g.state.buildings) if (b.id !== table.id) expect(b.crew).not.toContain(m.id);
  });
});
