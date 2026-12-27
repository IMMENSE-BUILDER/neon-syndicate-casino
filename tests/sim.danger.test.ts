import { describe, expect, it } from 'vitest';
import { createGame } from '../src/createGame';
import { cellToWorld } from '../src/core/floors';
import { Game } from '../src/core/game';
import { spotToWorld } from '../src/core/grid';
import { starterState } from '../src/core/starter';
import { isIncome } from '../src/core/state';
import type { GameState, LedgerKey, Patron, Place } from '../src/core/types';
import type { SecuritySystem } from '../src/security/system';
import { createSimSystems, type SimSystem } from '../src/sim';
import { checkReferences, DAY_SECONDS, houseMoney, make, run } from './fixtures/sim';

interface Full { g: Game; sim: SimSystem; sec: SecuritySystem }
const full = (seed: number, edit?: (s: GameState) => void): Full => {
  const s = starterState(seed);
  edit?.(s);
  const g = createGame(s);
  return { g, sim: g.system<SimSystem>('sim')!, sec: g.system<SecuritySystem>('security')! };
};
/** Nothing to stop a crew: no guards, cameras or detectors. */
const undefended = (s: GameState): void => {
  s.staff = s.staff.filter((m) => m.role !== 'guard');
  for (const b of s.buildings) if (b.kind === 'guardPost') b.crew = [null];
  s.buildings = s.buildings.filter((b) => b.kind !== 'camera' && b.kind !== 'metalDetector');
};
const fire = (g: Game, at: Place): void => { g.bus.emit('shot', { from: at, to: { ...at, x: at.x + 2 }, hit: false }); };
const scared = ({ g, sim }: { g: Game; sim: SimSystem }): Patron[] => g.state.patrons.filter((p) => sim.ctx.pm.get(p.id)!.scare !== 'none');
const mood = (g: Game): number => g.state.patrons.reduce((a, p) => a + p.mood, 0) / g.state.patrons.length;
const seated = (g: Game): number => g.state.patrons.filter((p) => p.state === 'playing').length;

describe('danger', () => {
  it('sends guests and staff running from gunfire, then back to normal', () => {
    const { g, sim } = make();
    run(g, 150);
    const at = cellToWorld('1F', 32, 26);
    const close = g.state.patrons.filter((p) => p.floor === '1F' && Math.hypot(p.x - at.x, p.z - at.z) < 7);
    expect(close.length).toBeGreaterThan(5);
    const upstairs = g.state.patrons.filter((p) => p.floor === '2F' && p.state === 'playing');
    const table = g.state.buildings.find((b) => b.kind === 'blackjack' && b.floor === '1F' && b.crew[0] !== null)!;
    const dealer = g.state.staff.find((m) => m.id === table.crew[0])!;
    const before = { mood: mood(g), money: houseMoney(g) };
    for (let i = 0; i < 12; i++) { fire(g, at); run(g, 1); }
    for (const p of close) {
      if (p.state === 'gone') continue;
      expect(p.seat).toBeNull();
      expect(Math.hypot(p.x - at.x, p.z - at.z), `${p.name} ${p.state} ${p.thought}`).toBeGreaterThan(7);
    }
    expect(scared({ g, sim }).length).toBeGreaterThan(20);
    for (const p of upstairs) expect(sim.ctx.pm.get(p.id)?.scare ?? 'none').toBe('none');
    expect(sim.ctx.sm.get(dealer.id)!.act).toBe('shelter');
    expect(table.round.phase).toBe('idle');
    expect(mood(g)).toBeLessThan(before.mood - 0.08);
    checkReferences(g);
    run(g, 45);
    expect(scared({ g, sim })).toHaveLength(0);
    expect(g.state.staff.filter((m) => sim.ctx.sm.get(m.id)?.act === 'shelter')).toHaveLength(0);
    run(g, 280);
    expect(seated(g)).toBeGreaterThan(30);
    expect(mood(g)).toBeGreaterThan(0.55);
  });

  it('spreads hiding guests out, and keeps them hidden through a reload', () => {
    const { g, sim } = make();
    run(g, 150);
    const at = cellToWorld('1F', 23, 33);
    for (let i = 0; i < 20; i++) { fire(g, at); run(g, 1); }
    const hidden = g.state.patrons.filter((p) => sim.ctx.pm.get(p.id)!.scare === 'hiding');
    expect(hidden.length).toBeGreaterThan(30);
    const near = hidden.map((p) => hidden.filter((o) => o !== p && o.floor === p.floor && Math.hypot(o.x - p.x, o.z - p.z) < 3).length);
    expect(near.reduce((a, n) => a + n, 0) / near.length).toBeLessThan(5);

    const load = (edit?: (s: GameState) => void) => {
      const s: GameState = JSON.parse(JSON.stringify(g.state));
      edit?.(s);
      const copy = new Game(s);
      const [again] = createSimSystems() as [SimSystem];
      copy.use(again);
      return { g: copy, sim: again };
    };
    const copy = load();
    const spots = new Map(copy.g.state.patrons.filter((p) => p.scared === 'hiding').map((p) => [p.id, { x: p.x, z: p.z }]));
    expect(spots.size).toBe(hidden.length);
    const sheltering = copy.g.state.staff.filter((m) => m.scared).map((m) => m.id);
    expect(sheltering.length).toBeGreaterThan(5);
    run(copy.g, 2);
    for (const p of copy.g.state.patrons) if (spots.has(p.id)) { expect(p.pose).toBe('sneak'); expect({ x: p.x, z: p.z }).toEqual(spots.get(p.id)); }
    for (const id of sheltering) expect(copy.sim.ctx.sm.get(id)!.act).toBe('shelter');
    run(copy.g, 40);
    expect(scared(copy)).toHaveLength(0);
    expect(copy.g.state.patrons.some((p) => p.scared) || copy.g.state.staff.some((m) => m.scared)).toBe(false);

    const old = load((s) => { for (const a of [...s.patrons, ...s.staff]) delete a.scared; });
    run(old.g, 60);
    expect(seated(old.g)).toBeGreaterThan(10);
    checkReferences(old.g);
  });

  it('only runs to places the danger does not reach', () => {
    const { g, sim } = make();
    run(g, 150);
    const { alarm } = sim.ctx;
    for (const at of [cellToWorld('1F', 23, 33), cellToWorld('1F', 32, 26), cellToWorld('2F', 14, 12)]) {
      fire(g, at);
      let found = 0;
      for (const p of g.state.patrons) {
        if (p.floor !== at.floor || !alarm.threat(p)) continue;
        const deep = alarm.threat(p, 0.5) !== null;
        const spot = alarm.escape({ ...p, path: [] }, 'public');
        if (!spot) continue;
        found++;
        expect(alarm.threat(spot, deep ? 0.5 : 1)).toBeNull();
      }
      expect(found).toBeGreaterThan(0);
      run(g, 60);
    }
  });

  it('finds a way out from the edge of the gunfire', () => {
    const { g, sim } = make();
    const { alarm } = sim.ctx;
    run(g, 150);
    fire(g, cellToWorld('1F', 27, 15));
    const edge = g.state.patrons.filter((p) => p.floor === '1F' && alarm.threat(p) && !alarm.threat(p, 0.5));
    expect(edge.length).toBeGreaterThan(5);
    let stuck = 0;
    for (const p of edge) {
      for (let i = 0; i < 100; i++) if (!alarm.escape({ ...p, path: [] }, 'public')) stuck++;
      alarm.leaveHideout(p.id);
    }
    expect(stuck / (edge.length * 100)).toBeLessThan(0.01);
  });

  it('holds the queue while a table is in danger', () => {
    const { g, sim } = make();
    run(g, 150);
    const b = g.state.buildings.find((x) => x.floor === '1F' && x.kind === 'roulette')!;
    const alarm = (): void => { fire(g, spotToWorld(b, { x: 0, z: 0, face: 0 })); run(g, 1); };
    alarm();
    const p = g.state.patrons.find((x) => x.floor === '2F' && x.state === 'playing')!;
    sim.patrons.release(p);
    Object.assign(p, { state: 'queueing', targetId: b.id, path: [] });
    sim.ctx.queues.set(b.id, [p.id]);
    for (let i = 0; i < 4; i++) alarm();
    expect(sim.ctx.freeSeat(b)).toBeGreaterThanOrEqual(0);
    expect(p.seat).toBeNull();
    expect(sim.ctx.queues.get(b.id)).toContain(p.id);
  });

  it('makes friends elsewhere follow a guest who runs out', () => {
    const { g, sim } = make();
    run(g, 150);
    const { pm, parties } = sim.ctx;
    const at = cellToWorld('1F', 23, 8);
    const staying = g.state.patrons.filter((p) => !pm.get(p.id)!.reason);
    parties.clear();
    const far = staying.filter((p) => p.floor === '2F');
    const pairs = staying.filter((p) => p.floor === '1F' && Math.hypot(p.x - at.x, p.z - at.z) < 18).slice(0, far.length).map((p, i) => [p, far[i]] as const);
    pairs.forEach(([p, o], i) => {
      p.party = o.party = 90_000 + i;
      parties.set(p.party, new Set([p.id, o.id]));
      pm.get(o.id)!.leaveAt = g.state.time + 500;
    });
    fire(g, at);
    run(g, 2);
    const fled = pairs.filter(([p]) => p.state === 'leaving');
    expect(fled.length).toBeGreaterThan(0);
    for (const [, o] of fled) expect(pm.get(o.id)!.leaveAt).toBeLessThan(g.state.time + 100);
  });

  it('empties the vault level when a crew breaks in, without losing the cart', () => {
    const f = full(21, undefended);
    const { g, sim, sec } = f;
    run(g, 100);
    expect(sec.startHeist('vault')).toBe(true);
    for (let i = 0; i < 30 * 200 && g.state.security.heist.stage === 'recon'; i++) g.step(1 / 30);
    expect(g.state.security.heist.stage).toBe('breach');
    const m = g.state.staff.find((x) => x.role === 'courier')!;
    const load = 50_000;
    g.state.economy.cageCash -= load;
    Object.assign(m, { ...cellToWorld('B1', 22, 12), carrying: load, path: [] });
    Object.assign(sim.ctx.sm.get(m.id)!, { act: 'goto', stage: 3 });
    let caught = 0;
    let after = 0;
    let over = false;
    g.bus.on('heistEnded', () => { over = true; });
    for (let i = 0; i < 30 * 700 && !over; i++) {
      g.step(1 / 30);
      if (!sim.ctx.alarm.vaultRaid) continue;
      after++;
      if (after > 30 * 30 && g.state.staff.some((x) => x.floor === 'B1')) caught++;
    }
    expect(over).toBe(true);
    expect(after).toBeGreaterThan(300);
    expect(caught).toBe(0);
    expect(m.carrying === 0 || m.carrying === load).toBe(true);
    run(g, 200);
    expect(m.carrying === load && m.task.startsWith('Guarding')).toBe(false);
  }, 20_000);

  it('leaves the vault level alone during a cage raid', () => {
    const { g, sim, sec } = full(21, undefended);
    run(g, 100);
    expect(sec.startHeist('cage')).toBe(true);
    for (let i = 0; i < 30 * 200 && g.state.security.heist.stage === 'recon'; i++) g.step(1 / 30);
    expect(g.state.security.heist.stage).toBe('breach');
    g.state.intruders = [];
    run(g, 1);
    expect(g.state.intruders).toHaveLength(0);
    expect(g.state.security.heist.stage).toBe('breach');
    expect(sim.ctx.alarm.vaultRaid).toBe(false);
  }, 20_000);

  it('unsettles the floor during a lockdown, a blackout and an arrest', () => {
    const { g, sec } = full(7);
    run(g, 150);
    const calm = mood(g);
    const heard = (re: RegExp): number => g.state.patrons.filter((p) => re.test(p.thought)).length;
    expect(sec.setLockdown(true)).toBe(true);
    run(g, 2);
    expect(heard(/siren/i)).toBeGreaterThan(10);
    run(g, 20);
    expect(mood(g)).toBeLessThan(calm - 0.04);
    sec.setLockdown(false);
    g.state.security.power['1F'] = false;
    g.bus.emit('power', { floor: '1F', on: false });
    run(g, 2);
    expect(heard(/lights just go out/)).toBeGreaterThan(10);
    run(g, 120);
    expect(g.state.security.power['1F']).toBe(true);
    const p = g.state.patrons.find((x) => x.floor === '1F' && x.state === 'playing' && g.state.patrons.filter((o) => o !== x && Math.hypot(o.x - x.x, o.z - x.z) < 4 && o.floor === '1F').length > 3)!;
    Object.assign(p, { state: 'escorted', exposed: true });
    run(g, 2);
    expect(heard(/was cheating/)).toBeGreaterThan(0);
  }, 20_000);
});

describe('several days with security running', () => {
  /** Fails when somebody neither moves nor changes what they are doing for too long. */
  const watchdog = ({ g, sim }: Full): (() => void) => {
    const seen = new Map<number, { key: string; since: number }>();
    return () => {
      const live = new Set<number>();
      for (const a of [...g.state.patrons, ...g.state.staff]) {
        if (a.type === 'staff' && (a.role === 'guard' || !a.path.length || a.task.startsWith('Holding'))) continue;
        if (a.type === 'patron' && (a.state === 'playing' || a.state === 'queueing' || (a.state === 'escorted' && !a.path.length) || sim.ctx.pm.get(a.id)?.scare === 'hiding' || !sim.ctx.alarm.doorsClear())) continue;
        live.add(a.id);
        const key = `${a.floor}:${a.x.toFixed(1)}:${a.z.toFixed(1)}`;
        const was = seen.get(a.id);
        if (was?.key !== key) { seen.set(a.id, { key, since: g.state.time }); continue; }
        expect(g.state.time - was.since, `${a.name} stuck: ${a.type === 'patron' ? `${a.state}, ${a.thought}` : `${a.role}, ${a.task}`}`).toBeLessThan(60);
      }
      for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
    };
  };

  for (const seed of [21, 33]) it(`keeps everyone moving and every dollar accounted for (seed ${seed})`, () => {
    const f = full(seed, undefended);
    const { g, sec } = f;
    const start = houseMoney(g);
    const days: Partial<Record<LedgerKey, number>>[] = [];
    g.bus.on('dayEnded', ({ report }) => days.push(report.ledger));
    const lost: { t: number; stolen: number }[] = [];
    g.bus.on('heistEnded', ({ stolen }) => { if (stolen > 0) lost.push({ t: g.state.time, stolen }); });
    let spent = 0;
    g.bus.on('patronLeft', ({ patron: p }) => { spent += p.startBankroll - p.bankroll; });
    const check = watchdog(f);
    let returning = 0;
    let trough = Infinity;
    run(g, DAY_SECONDS * 4, (i) => {
      if (i === 30 * 200) sec.startHeist('cage');
      if (i % 30) return;
      check();
      checkReferences(g);
      const last = lost[lost.length - 1];
      if (last && g.state.time - last.t < 240) trough = Math.min(trough, g.state.patrons.length);
      returning = Math.max(returning, g.state.patrons.filter((p) => p.visits).length);
    });
    expect(lost.length).toBeGreaterThan(0);
    expect(returning).toBeGreaterThan(3);
    for (const p of g.state.patrons) spent += p.startBankroll - p.bankroll;
    const sum = (k: LedgerKey): number => [...days, g.state.economy.today].reduce((a, d) => a + (d[k] ?? 0), 0);
    const taken = sum('gaming') - sum('jackpots') + sum('bar') + sum('tips');
    expect(taken + sum('confiscation')).toBeCloseTo(spent, 0);
    const carried = g.state.intruders.reduce((a, x) => a + x.loot, 0);
    const lines = new Set([...days, g.state.economy.today].flatMap((d) => Object.keys(d) as LedgerKey[]));
    const booked = [...lines].reduce((a, k) => a + (isIncome(k) ? 1 : -1) * sum(k), 0);
    expect(houseMoney(g) + carried - g.state.economy.loan - start).toBeCloseTo(booked, 0);

    run(g, 300, () => { g.state.security.ops!.nextHeistAt = Infinity; });
    if (g.state.security.heist.stage === 'none') {
      expect(g.state.patrons.length).toBeGreaterThan(Math.max(40, trough));
      expect(mood(g)).toBeGreaterThan(0.5);
    }
  }, 60_000);

  it('averages under 2 ms a step with 160 guests, in calm and in panic', () => {
    const { g, sim } = full(7, (s) => { s.economy.stars = 5; });
    run(g, 120);
    const pack = (): void => { while (g.state.patrons.length < 160) sim.patrons.spawn('regular'); };
    const time = (seconds: number, each?: (i: number) => void): number => {
      const t = performance.now();
      run(g, seconds, each);
      return (performance.now() - t) / (seconds * 30);
    };
    pack();
    expect(time(60)).toBeLessThan(2);
    pack();
    const at = spotToWorld(g.state.buildings.find((b) => b.kind === 'roulette')!, { x: 0, z: 3, face: 0 });
    expect(time(20, (i) => { if (i % 15 === 0) fire(g, at); })).toBeLessThan(2);
  });
});
