import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/core/game';
import { starterState } from '../src/core/starter';
import { createMetaSystems, loadSave, type MetaSystem } from '../src/meta';
import { creditLimit, OVERDRAFT_LIMIT } from '../src/meta/economy';
import { MILESTONES } from '../src/meta/milestones';
import { rate } from '../src/meta/rating';
import { parseSave, REJECTED_KEY, SAVE_KEY, snapshot } from '../src/meta/save';
import { make as makeSim } from './fixtures/sim';
import { createGame } from '../src/createGame';
import { opsOf } from '../src/security/ops';
import type { EventKind, GameState, Intruder, Patron } from '../src/core/types';

const make = (): Game => new Game(starterState(7)).use(...createMetaSystems());
const run = (g: Game, seconds: number): void => { for (let i = 0; i < seconds * 30; i++) g.step(1 / 30); };
const meta = (g: Game): MetaSystem => g.system<MetaSystem>('meta')!;

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
});

describe('economy', () => {
  it('charges wages and upkeep over time and reports a matching net rate', () => {
    const g = make();
    const cash = g.state.economy.cash;
    run(g, 300);
    const { today, netPerMin } = g.state.economy;
    expect(cash + (today.event ?? 0) - g.state.economy.cash).toBeCloseTo(today.wages! + today.upkeep!, 4);
    const perMinute = (today.wages! + today.upkeep!) / 300;
    expect(netPerMin).toBeLessThan(0);
    expect(Math.abs(netPerMin + perMinute)).toBeLessThan(perMinute * 0.05);
  });

  it('does not spike the net rate across a day change', () => {
    const g = make();
    g.state.minute = 1650;
    run(g, 25);
    const before = g.state.economy.netPerMin;
    run(g, 20);
    expect(g.state.day).toBe(2);
    expect(Math.abs(g.state.economy.netPerMin - before)).toBeLessThan(80);
  });

  it('lends up to the credit limit and takes repayment', () => {
    const g = make();
    const cash = g.state.economy.cash;
    expect(meta(g).takeLoan(250_000)).toBe(true);
    expect(g.state.economy.cash).toBe(cash + 250_000);
    expect(meta(g).takeLoan(creditLimit(g.state))).toBe(false);
    expect(meta(g).takeLoan(-5)).toBe(false);
    run(g, 60);
    expect(g.state.economy.today.interest).toBeGreaterThan(0);
    expect(meta(g).repayLoan(999_999_999)).toBe(true);
    expect(g.state.economy.loan).toBe(0);
  });

  it('recovers from bankruptcy, even with nothing to fall back on', () => {
    const g = make();
    Object.assign(g.state.economy, { cash: -3_000_000, vault: 100_000, loan: creditLimit(g.state) });
    run(g, OVERDRAFT_LIMIT + 2);
    expect(g.state.economy.cash).toBeGreaterThan(0);
    expect(g.state.economy.vault).toBe(0);
    expect(g.state.buildings.filter((b) => b.kind === 'cashier')).toHaveLength(1);
    expect(g.state.buildings.filter((b) => ['slots', 'blackjack', 'roulette', 'poker', 'baccarat'].includes(b.kind)).length).toBeGreaterThanOrEqual(2);
  });
});

describe('rating', () => {
  const guest = (mood: number): Patron => ({ mood, state: 'playing' }) as Patron;

  it('starts mid-table and falls with a greedy edge or angry guests', () => {
    const s = starterState(7);
    const base = rate(s).stars;
    expect(base).toBeGreaterThan(2.3);
    expect(base).toBeLessThan(3.6);
    const b = s.buildings.find((x) => x.kind === 'blackjack')!;
    expect(rate(s, { id: b.id, edge: 0.12 }).stars).toBeLessThan(base);
    s.patrons = Array.from({ length: 20 }, () => guest(0.1));
    const sad = rate(s).stars;
    s.patrons = Array.from({ length: 20 }, () => guest(0.9));
    expect(rate(s).stars).toBeGreaterThan(sad + 0.5);
  });

  it('can reach five stars in a well-run resort', () => {
    const g = make();
    const s = g.state;
    s.economy.cash = 1e9;
    for (const b of s.buildings) b.level = 3;
    for (let i = 0; i < 6; i++) { g.hire('waitress'); g.hire('guard'); }
    for (const role of ['dealer', 'cashier'] as const) for (const b of s.buildings) b.crew.forEach((c, i) => { if (c === null) { const m = g.hire(role)!; g.assign(m.id, b.id); b.crew[i] = m.id; } });
    for (const [x, z] of [[10, 24], [16, 24], [16, 9], [10, 31], [36, 8]]) { const c = g.place('camera', '1F', x, z, 0); if (c) c.level = 3; }
    s.patrons = Array.from({ length: 40 }, () => guest(0.85));
    expect(rate(s).stars).toBeGreaterThan(4.95);
  });
});

describe('events and milestones', () => {
  it('runs every event kind once started, in order, within its day', () => {
    const g = make();
    const seen: [EventKind, number][] = [];
    let ended = 0;
    g.bus.on('eventStarted', ({ event }) => seen.push([event.kind, g.state.day]));
    g.bus.on('eventEnded', () => ended++);
    run(g, 660 + 840 * 3);
    expect(new Set(seen.map(([k]) => k))).toEqual(new Set(['whaleBus', 'pokerNight', 'powerSurge', 'tipOff']));
    expect(seen.filter(([, d]) => d === 1).map(([k]) => k)).toEqual(['whaleBus', 'pokerNight']);
    expect(ended).toBe(seen.length);
  });

  it('pays each milestone once', () => {
    const g = make();
    g.state.totals.patrons = 60;
    run(g, 3);
    const { milestones } = g.state.economy;
    expect(milestones).toContain('guests-50');
    run(g, 5);
    expect(milestones.filter((m) => m === 'guests-50')).toHaveLength(1);
    expect(new Set(MILESTONES.map((m) => m.id)).size).toBe(MILESTONES.length);
  });
});

describe('saves', () => {
  it('round-trips a changed casino without transient patrons or heists', () => {
    const g = make();
    g.unlockWing('west');
    const b = g.place('slots', '1F', 2, 10, 1)!;
    g.upgrade(b.id);
    g.configure(b.id, { houseEdge: 0.12, compDrinks: true });
    run(g, 40);
    const s = g.state;
    s.patrons = [{ id: 9999 } as Patron];
    b.seats[0] = 9999;
    s.security.heist.stage = 'looting';
    s.security.lockdown = true;
    const courier = s.staff.find((m) => m.role === 'courier')!;
    courier.carrying = 5_000;
    const cage = s.economy.cageCash;
    meta(g).save();
    const back = loadSave()!;
    expect(back.patrons).toEqual([]);
    expect(back.security.heist.stage).toBe('none');
    expect(back.security.lockdown).toBe(false);
    expect(back.economy.cageCash).toBe(cage + 5_000);
    const saved = back.buildings.find((x) => x.id === b.id)!;
    expect(saved).toMatchObject({ level: 2, houseEdge: 0.12, compDrinks: true, rot: 1 });
    expect(saved.seats.every((x) => x === null)).toBe(true);
    expect(back.staff.map((m) => [m.id, m.postId])).toEqual(s.staff.map((m) => [m.id, m.postId]));
    expect(back.nextId).toBeGreaterThanOrEqual(s.nextId);
    expect(back.events).toEqual(s.events);
    run(new Game(back).use(...createMetaSystems()), 5);
  });

  it('rejects damaged saves, keeps a copy and starts clean', () => {
    const good = snapshot(starterState(7));
    const broken = [
      '{', 'null', '[]', '{}', '"x"',
      JSON.stringify({ ...good, version: 99 }),
      JSON.stringify({ ...good, economy: { ...good.economy, cash: null } }),
      JSON.stringify({ ...good, economy: { ...good.economy, stars: 40 } }),
      JSON.stringify({ ...good, buildings: [{ ...good.buildings[0], kind: 'casino' }] }),
      JSON.stringify({ ...good, buildings: [good.buildings[0], good.buildings[0]] }),
      JSON.stringify({ ...good, buildings: good.buildings.map((b) => ({ ...b, cx: b.cx + 500 })) }),
      JSON.stringify({ ...good, staff: [{ ...good.staff[0], role: 'king' }] }),
      JSON.stringify({ ...good, wings: ['north'] }),
    ];
    for (const text of broken) {
      expect(() => parseSave(text), text.slice(0, 60)).toThrow();
      localStorage.setItem(SAVE_KEY, text);
      expect(loadSave()).toBeNull();
      expect(localStorage.getItem(REJECTED_KEY)).toBe(text);
      expect(localStorage.getItem(SAVE_KEY)).toBeNull();
    }
  });

  it('remembers returning guests, and still loads saves without a guest book', () => {
    const s = starterState(7);
    expect(parseSave(JSON.stringify(snapshot(s))).guestBook).toBeUndefined();
    s.guestBook = [{ name: 'Ada Voss', look: 12, tier: 'regular', visits: 3, favourite: 'roulette', mood: 0.8, back: 900 }];
    expect(parseSave(JSON.stringify(snapshot(s))).guestBook).toEqual(s.guestBook);
  });

  it('keeps the history of a regular who is visiting when the game saves', () => {
    const { g, sim } = makeSim(7);
    const ada = { name: 'Ada Voss', look: 12, tier: 'regular' as const, visits: 3, favourite: 'roulette' as const, mood: 0.8, back: 0 };
    g.state.guestBook = [ada];
    for (let i = 0; i < 50 && g.state.guestBook.length; i++) sim.patrons.spawn('regular');
    expect(g.state.guestBook).toEqual([]);
    const [back, ...rest] = parseSave(JSON.stringify(snapshot(g.state))).guestBook!;
    expect(rest).toEqual([]);
    expect(back).toMatchObject({ name: 'Ada Voss', look: 12, visits: 3, favourite: 'roulette' });
    expect(g.state.guestBook).toEqual([]);
  });

  it('returns looted cash, leaves auto staff unpinned and restores generator power', () => {
    const s = starterState(7);
    const auto = s.staff.find((m) => m.postId === null && s.buildings.some((b) => b.crew.includes(m.id))) ?? s.staff.find((m) => s.buildings.some((b) => b.crew.includes(m.id)))!;
    auto.postId = null;
    s.intruders = [{ id: 9998, loot: 7_000 } as Intruder];
    s.security.power.B1 = false;
    expect(parseSave(JSON.stringify(snapshot(s))).security.power.B1).toBe(false);
    s.security.vaultUpgrades.generator = 1;
    const back = parseSave(JSON.stringify(snapshot(s)));
    expect(back.economy.vault).toBe(s.economy.vault + 7_000);
    expect(back.staff.find((m) => m.id === auto.id)!.postId).toBeNull();
    expect(back.security.power.B1).toBe(true);
  });

  it('keeps the raid timers, and cancels a running raid without starting another', () => {
    const s = starterState(7);
    s.time = 5_000;
    Object.assign(opsOf(s), { nextHeistAt: 5_400, lastRaidAt: 4_200, tip: 3 });
    const reload = (): GameState => parseSave(JSON.stringify(snapshot(s)));
    expect(reload().security.ops).toMatchObject({ nextHeistAt: 5_400, lastRaidAt: 4_200, tip: 0 });

    s.security.heist.stage = 'breach';
    opsOf(s).nextHeistAt = 4_900;
    const back = reload();
    expect(back.security.heist.stage).toBe('none');
    expect(back.security.ops).toMatchObject({ nextHeistAt: -1, lastRaidAt: 5_000 });
    const g = createGame(back);
    run(g, 5);
    expect(g.state.security.heist.stage).toBe('none');
    expect(g.state.security.ops!.nextHeistAt).toBeGreaterThan(5_300);
  });

  it('loads a save made before raid timers were kept', () => {
    const old = JSON.parse(JSON.stringify(snapshot(starterState(7))));
    delete old.security.ops;
    const g = createGame(parseSave(JSON.stringify(old)));
    expect(g.state.security.ops).toMatchObject({ nextHeistAt: -1, lastRaidAt: null });
    run(g, 5);
    expect(g.state.security.ops!.nextHeistAt).toBeGreaterThan(g.state.time);
  });

  it('stops saving once another tab has saved, and counts only real cheats', () => {
    const g = make();
    g.state.totals.ejected = 3;
    run(g, 2);
    expect(g.state.economy.milestones).not.toContain('cheats-3');
    for (let i = 0; i < 3; i++) g.bus.emit('cheaterCaught', { patron: { id: i } as Patron, confiscated: 1 });
    run(g, 2);
    expect(g.state.economy.milestones).toContain('cheats-3');
    localStorage.setItem(SAVE_KEY, 'newer');
    meta(g).yieldToOtherTab();
    meta(g).save();
    expect(localStorage.getItem(SAVE_KEY)).toBe('newer');
  });

  it('stops writing once abandoned', () => {
    const g = make();
    meta(g).save();
    meta(g).abandon();
    meta(g).save();
    expect(localStorage.getItem(SAVE_KEY)).toBeNull();
  });
});
