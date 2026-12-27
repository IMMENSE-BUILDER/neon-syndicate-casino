import { describe, expect, it } from 'vitest';
import { createGame } from '../src/createGame';
import { cellToWorld } from '../src/core/floors';
import { starterState } from '../src/core/starter';
import type { GameEvents, GameState, Intruder } from '../src/core/types';
import { snapshot } from '../src/meta/save';
import { hurt, shootOnTheRun, stance, type Combatant } from '../src/security/combat';
import type { HeistStyle } from '../src/security/ops';
import type { SecuritySystem } from '../src/security/system';
import { STYLES } from '../src/security/tuning';
import { rig, setGuards, type Rig } from './fixtures/security';

const breach = (r: Rig, style: HeistStyle): void => {
  r.sec.startHeist('vault', style);
  expect(r.run(200, () => r.game.state.security.heist.stage === 'breach')).toBe(true);
};
const raiders = (r: Rig): Intruder[] => r.game.state.intruders.filter((i) => i.hp > 0);

describe('crew styles', () => {
  it('sends a pincer through both ways in', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    breach(r, 'pincer');
    r.sec.setLockdown(true);
    const gates = new Set<string>();
    r.run(60, () => { for (const g of r.game.state.security.ops!.cutting ?? []) gates.add(g); return gates.has('east') && gates.has('west'); });
    expect([...gates].sort()).toEqual(['east', 'west']);
    expect(r.run(700, () => r.game.state.security.heist.stage === 'none')).toBe(true);
    expect(r.game.state.security.heist.stolen).toBeGreaterThan(0);
  }, 20_000);

  it('keeps a pincer on both sides when the service door was not bypassed', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    r.sec.startHeist('vault', 'pincer');
    const plan = r.game.state.security.ops!.heist!;
    r.run(200, () => { for (const i of r.game.state.intruders) if (i.task === 'door') i.task = 'hiding'; return r.game.state.security.heist.stage === 'breach'; });
    expect(plan.doorOpen).toBe(false);
    expect(plan.entry.x).toBeGreaterThan(0);
    expect(plan.flank!.x).toBeLessThan(0);
  });

  it('points each theft alert at the exit that crew member used', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    const exits: number[] = [];
    r.game.bus.on('notify', (n) => { if (n.title === 'Cash stolen') exits.push(n.place!.x); });
    breach(r, 'pincer');
    expect(r.run(700, () => r.game.state.security.heist.stage === 'none')).toBe(true);
    expect(exits.some((x) => x < 0)).toBe(true);
    expect(exits.some((x) => x > 0)).toBe(true);
  }, 20_000);

  it('digs in from the west with a tunnel', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    breach(r, 'tunnel');
    r.run(30, () => raiders(r).length > 3);
    expect(r.game.state.security.ops!.heist!.entry.x).toBeLessThan(0);
  });

  it('blows doors open faster with charges, hurting guards beside them', () => {
    const cut = (style: HeistStyle): { time: number; hurt: boolean } => {
      const r = rig(41, (s) => setGuards(s, 1));
      const g = r.game.state.staff.find((m) => m.role === 'guard')!;
      g.controller = 'security';
      breach(r, style);
      r.game.state.security.vaultUpgrades.blastDoors = 2;
      r.sec.setLockdown(true);
      let began = -1;
      let hurt = false;
      const beside = cellToWorld('B1', 31, 21);
      r.run(200, () => {
        const ops = r.game.state.security.ops!;
        if (began < 0 && ops.cutting?.includes('east')) began = r.game.state.time;
        if ((ops.shutters.east ?? 1) > 0) { Object.assign(g, beside); hurt ||= g.hp < 100; }
        return ops.shutters.east === 0;
      });
      return { time: r.game.state.time - began, hurt };
    };
    const slow = cut('assault');
    const fast = cut('charges');
    expect(fast.time).toBeLessThan(slow.time);
    expect(fast.hurt).toBe(true);
    expect(slow.hurt).toBe(false);
  }, 20_000);

  it('spoils guards\' aim with smoke, and clears it afterwards', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    breach(r, 'smoke');
    r.sec.setLockdown(true);
    expect(r.run(60, () => r.game.state.security.ops!.smoke.length > 0)).toBe(true);
    expect(r.log.some((n) => n.title === 'Smoke at the checkpoint')).toBe(true);
    r.run(700, () => r.game.state.security.heist.stage === 'none');
    expect(r.game.state.security.ops!.smoke).toHaveLength(0);

    const hits = (smoke: boolean, rally: boolean): number => {
      const q = rig(41, (s) => setGuards(s, 1));
      const s = q.game.state;
      const g = s.staff.find((m) => m.role === 'guard')!;
      Object.assign(g, cellToWorld('B1', 20, 21), { skill: 0.5 });
      const foe = { id: 9_999, type: 'intruder', job: 'gunman', hp: 1e9, ...cellToWorld('B1', 26, 21), path: [], loot: 0 } as unknown as Combatant;
      if (smoke) s.security.ops!.smoke.push({ at: cellToWorld('B1', 23, 21), until: 1e9 });
      if (rally) {
        q.sec.startHeist('vault', 'tunnel');
        s.security.ops!.heist!.entry = cellToWorld('B1', 0, 25);
        s.security.rally = cellToWorld('B1', 19, 21);
      }
      let n = 0;
      q.game.bus.on('shot', (e) => { if (e.hit) n++; });
      for (let k = 0; k < 3_000; k++) { s.security.ops!.fighters[g.id] = { cooldown: 0, flinch: 0, flash: 0, spot: null, reposition: 0 }; shootOnTheRun(q.game, g, [foe]); }
      return n;
    };
    const clear = hits(false, false);
    expect(hits(true, false)).toBeLessThan(clear * 0.65);
    expect(hits(false, true)).toBeGreaterThan(clear);
  }, 20_000);

  it('varies from one raid to the next and never repeats back to back', () => {
    const seen: HeistStyle[] = [];
    const r = rig(5, (s) => setGuards(s, 0));
    for (let k = 0; k < 40; k++) {
      r.game.state.security.heist.threat = 0.5;
      r.sec.startHeist('vault');
      seen.push(r.game.state.security.ops!.heist!.style);
      r.game.state.security.heist.stage = 'none';
      r.game.state.intruders.length = 0;
    }
    expect(seen.every((s, k) => s !== seen[k - 1])).toBe(true);
    expect(new Set(seen).size).toBe(Object.keys(STYLES).length);
  });

  it('learns the plan from an arrested saboteur', () => {
    const r = rig(21);
    r.sec.startHeist('vault', 'tunnel');
    r.game.state.intruders[0].disguised = false;
    expect(r.run(60, () => r.game.state.security.ops!.heist?.intel ?? false)).toBe(true);
    expect(r.log.find((n) => n.title === 'Saboteur talked')?.body).toContain('storm drain');
  });

  it('still learns the plan when the raid starts during the arrest', () => {
    const r = rig(21);
    r.sec.startHeist('vault', 'tunnel');
    const { heist, ops } = r.game.state.security;
    r.game.state.intruders[0].disguised = false;
    expect(r.run(60, () => ops!.escorts.some((e) => e.phase === 'confront'))).toBe(true);
    heist.t = 1_000;
    r.run(0.1);
    expect(heist.stage).toBe('breach');
    expect(ops!.heist!.intel).toBe(false);
    expect(r.run(10, () => ops!.heist?.intel ?? false)).toBe(true);
  });

  it('breaks the crew sooner once the boss is down', () => {
    const r = rig(41, (s) => setGuards(s, 0));
    breach(r, 'assault');
    const plan = r.game.state.security.ops!.heist!;
    r.run(60, () => !plan.waves.length);
    const boss = r.game.state.intruders.find((i) => i.job === 'boss')!;
    Object.assign(boss, { hp: 0, pose: 'downed' });
    const up = raiders(r);
    for (const i of up.slice(0, Math.ceil(up.length - plan.crewSize * 0.4))) Object.assign(i, { hp: 0, pose: 'downed' });
    r.run(1);
    expect(plan.bossDown).toBe(true);
    expect(r.game.state.security.heist.stage).toBe('escape');
  });

  it('loads a raid saved before crews had styles', () => {
    const r = rig(21);
    r.sec.startHeist('vault');
    const old = JSON.parse(JSON.stringify(r.game.state)) as GameState;
    const ops = old.security.ops as unknown as Record<string, unknown>;
    delete ops.smoke; delete ops.lastStyle; ops.cutting = 'east';
    for (const k of ['style', 'flank', 'intel', 'bossDown']) delete (ops.heist as Record<string, unknown>)[k];
    const again = rig(1, (s) => Object.assign(s, old));
    expect(again.run(900, () => again.game.state.security.heist.stage === 'none')).toBe(true);
  }, 20_000);
});

describe('cage raids', () => {
  it('empty the notes and drawers, never more than was there', () => {
    const r = rig(41, (s) => { setGuards(s, 0); s.economy.cageCash = 20_000; });
    const e = r.game.state.economy;
    const { charge } = r.game;
    let spent = 0;
    r.game.charge = (key, n) => { spent += n; charge.call(r.game, key, n); };
    const before = e.cash + e.cageCash;
    const { vault } = e;
    r.sec.startHeist('cage');
    expect(r.run(700, () => r.game.state.security.heist.stage === 'none')).toBe(true);
    const { stolen } = r.game.state.security.heist;
    expect(stolen).toBeGreaterThan(50_000);
    expect(stolen).toBeLessThan(before * 0.3);
    expect(e.vault).toBe(vault);
    expect(e.cash + e.cageCash).toBeCloseTo(before - stolen - spent, 0);
  }, 20_000);

  it('never take more than a quarter of the operating cash', () => {
    const r = rig(41, (s) => { setGuards(s, 0); s.economy.cageCash = 0; s.security.heist.threat = 1; s.totals.heistsLost = 1; });
    r.sec.startHeist('cage');
    const limit = r.game.state.economy.cash * 0.25;
    r.game.state.security.ops!.heist!.waves.push(...Array(8).fill('gunman'));
    expect(r.run(900, () => r.game.state.security.heist.stage === 'none')).toBe(true);
    const { stolen } = r.game.state.security.heist;
    expect(stolen).toBeGreaterThan(limit * 0.9);
    expect(stolen).toBeLessThanOrEqual(limit);
  }, 20_000);

  it('return recovered operating cash to the operating account, also through a save', () => {
    const r = rig(41, (s) => { setGuards(s, 0); s.economy.cageCash = 5_000; });
    const { economy: e, security } = r.game.state;
    let spent = 0;
    const { charge } = r.game;
    r.game.charge = (key, n) => { spent += n; charge.call(r.game, key, n); };
    const { cash } = e;
    r.sec.startHeist('cage');
    expect(r.run(700, () => raiders(r).some((i) => i.loot > 5_000))).toBe(true);
    expect(e.cash).toBeLessThan(cash - spent);
    const paid = cash - spent;
    const saved = (): void => {
      const back = snapshot(r.game.state).economy;
      expect(back.cash).toBeCloseTo(paid, 0);
      expect(back.cageCash).toBeCloseTo(5_000, 0);
      expect(back.vault).toBe(e.vault);
    };
    saved();
    for (const i of raiders(r)) hurt(r.game, i, 1e6);
    saved();
    security.ops!.heist!.waves = [];
    expect(r.run(60, () => security.heist.stage === 'none')).toBe(true);
    expect(security.heist.stolen).toBe(0);
    expect(e.cash).toBeCloseTo(cash - spent, 0);
    expect(e.cageCash).toBeCloseTo(5_000, 0);
  }, 20_000);

  it('go ahead on schedule when only the drawers are worth robbing', () => {
    const r = rig(41, (s) => { s.economy.vault = 0; s.economy.cageCash = 0; });
    r.game.state.security.ops!.nextHeistAt = 0;
    r.run(1);
    expect(r.game.state.security.ops!.heist?.target).toBe('cage');
  });

  it('come up now and then, but never first', () => {
    const count = (first: boolean): number => Array.from({ length: 40 }, (_, seed) => {
      const r = rig(seed);
      if (!first) r.game.state.security.ops!.lastRaidAt = 0;
      r.sec.startHeist();
      return r.game.state.security.ops!.heist!.target === 'cage';
    }).filter(Boolean).length;
    expect(count(true)).toBe(0);
    expect(count(false)).toBeGreaterThan(3);
    expect(count(false)).toBeLessThan(20);
  });
});

describe('rally points', () => {
  const at = (style: HeistStyle, cell: [number, number]): number => {
    const r = rig(41, (s) => setGuards(s, 0));
    r.sec.startHeist('vault', style);
    r.sec.rally(cellToWorld('B1', ...cell));
    const heist = r.game.state.security.ops!.heist!;
    if (style === 'tunnel') heist.entry = cellToWorld('B1', 0, 25);
    return stance(r.game).aim;
  };
  const EAST: [number, number] = [28, 21];
  const WEST: [number, number] = [16, 21];
  const HALL: [number, number] = [22, 20];

  it('reward covering the side the crew comes from', () => {
    for (const style of ['assault', 'smoke', 'charges'] as const) {
      expect(at(style, EAST)).toBeGreaterThan(1);
      expect(at(style, WEST)).toBeLessThan(1);
      expect(at(style, HALL)).toBeLessThan(1);
    }
    expect(at('tunnel', WEST)).toBeGreaterThan(1);
    expect(at('tunnel', EAST)).toBeLessThan(1);
    expect(at('pincer', HALL)).toBeGreaterThan(1);
    expect(at('pincer', EAST)).toBeLessThan(1);
    expect(at('assault', [19, 8])).toBe(1);
    expect(at('assault', [42, 21])).toBe(1);
    expect(at('tunnel', [1, 25])).toBe(1);
    expect(at('assault', [1, 25])).toBeLessThan(1);
  });

  it('are suggested in the raid warning', () => {
    const say = (style: HeistStyle): string => { const r = rig(41, (s) => setGuards(s, 0)); breach(r, style); return r.log.find((n) => n.title === 'Armed crew incoming')!.body!; };
    expect(say('assault')).toContain('at the east checkpoint');
    expect(say('tunnel')).toContain('at the west checkpoint');
    expect(say('pincer')).toContain('between the east and west checkpoints');
  });
});

describe('balance with the full simulation', () => {
  interface Setup { lock?: boolean; guards?: number; up?: 0 | 1 | 2 | 3; rally?: 'right' | 'wrong' | 'office' }
  const wins = (o: Setup): number => {
    let won = 0;
    for (let seed = 100; seed < 116; seed++) {
      const s = starterState(seed);
      if (o.guards) setGuards(s, o.guards);
      if (o.up !== undefined) s.security.vaultUpgrades = { blastDoors: o.up, lasers: o.up, generator: o.up, racks: o.up };
      const g = createGame(s);
      const sec = g.system<SecuritySystem>('security')!;
      let end: GameEvents['heistEnded'] | null = null;
      let fought = false;
      g.bus.on('heistEnded', (e) => { end = e; });
      g.bus.on('heistStage', ({ stage }) => { fought ||= stage === 'breach'; });
      for (let i = 0; i < 1_800; i++) g.step(1 / 30);
      sec.startHeist('vault');
      for (let i = 0; i < 30_000 && !end; i++) {
        g.step(1 / 30);
        if (!fought || s.security.heist.stage !== 'breach' || s.security.lockdown) continue;
        if (o.lock) sec.setLockdown(true);
        if (o.rally && !s.security.rally) {
          const plan = s.security.ops!.heist!;
          const east = plan.entry.x > 0 === (o.rally === 'right');
          sec.rally(cellToWorld('B1', ...(o.rally === 'office' ? [38, 6] : plan.flank ? (o.rally === 'right' ? [22, 20] : [16, 21]) : east ? [28, 21] : [16, 21]) as [number, number]));
        }
      }
      expect(end).not.toBeNull();
      if (!fought) continue;
      won += (end as unknown as GameEvents['heistEnded']).repelled ? 1 : -1;
    }
    return won;
  };

  it('makes guards, rally position and upgrades decide a locked-down fight', () => {
    const lock = wins({ lock: true });
    expect(wins({})).toBeLessThan(lock);
    expect(wins({ lock: true, guards: 3 })).toBeLessThan(lock);
    expect(wins({ lock: true, rally: 'office' })).toBeLessThan(lock);
    expect(wins({ lock: true, guards: 7, up: 2 })).toBeGreaterThan(lock);
    const right = wins({ lock: true, rally: 'right' });
    expect(right).toBeGreaterThanOrEqual(lock);
    expect(wins({ lock: true, rally: 'wrong' })).toBeLessThan(right);
  }, 240_000);
});
