import { describe, expect, it } from 'vitest';
import { Game } from '../src/core/game';
import type { Building, LedgerKey, Patron, Staff, StaffRole } from '../src/core/types';
import { createSimSystems } from '../src/sim';
import { checkReferences, DAY_SECONDS, houseMoney, make, run, STEP } from './fixtures/sim';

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
