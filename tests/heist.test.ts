import { describe, expect, it } from 'vitest';
import { createGame } from '../src/createGame';
import { cellToWorld } from '../src/core/floors';
import { starterState } from '../src/core/starter';
import type { GameEvents, GameState, Intruder } from '../src/core/types';
import { shootOnTheRun, type Combatant } from '../src/security/combat';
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
      if (rally) s.security.rally = cellToWorld('B1', 20, 21);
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

describe('balance with the full simulation', () => {
  interface Setup { lock?: boolean; guards?: number; up?: 0 | 1 | 2 | 3; rally?: [number, number] }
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
        if (o.rally && !s.security.rally) sec.rally(cellToWorld('B1', ...o.rally));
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
    expect(wins({ lock: true, rally: [38, 6] })).toBeLessThan(lock);
    expect(wins({ lock: true, guards: 7, up: 2 })).toBeGreaterThan(lock);
    expect(wins({ lock: true, rally: [26, 21] })).toBeGreaterThanOrEqual(lock);
  }, 240_000);
});
