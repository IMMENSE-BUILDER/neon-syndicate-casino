import { describe, expect, it } from 'vitest';
import { CHECKPOINTS } from '../src/core/floors';
import { Rng } from '../src/core/rng';
import type { Building, GameEvents, Patron, PatronTier, VaultUpgrade } from '../src/core/types';
import { engage } from '../src/security/combat';
import { go } from '../src/security/movement';
import { BARRICADES } from '../src/security/tuning';
import { stack, type Tag } from '../src/security/views/sprites';
import { deal, guards, rig, seat, setGuards, sweep, type Rig } from './fixtures/security';

const watched = (r: Rig): Building => r.game.state.buildings.find((b) => b.kind === 'blackjack' && b.floor === '1F' && b.cx === 31)!;

/** Play `hands` rounds in view of a camera and report whether an alert came up. */
function session(seed: number, tier: PatronTier, hands: number, edit?: (r: Rig) => void): { r: Rig; p: Patron; alerted: boolean } {
  const r = rig(seed, (s) => { s.staff = []; });
  edit?.(r);
  const p = seat(r.game, watched(r), seed % 5, tier);
  const rng = new Rng(seed * 7 + 1);
  for (let h = 0; h < hands && !r.game.state.security.alerts.length; h++) { deal(r.game, p, rng); r.run(9); }
  return { r, p, alerted: r.game.state.security.alerts.length > 0 };
}
const rate = (n: number, tier: PatronTier): number => Array.from({ length: n }, (_, k) => session(k, tier, 30).alerted).filter(Boolean).length / n;

const alertOn = (r: Rig, tier: PatronTier): Patron => {
  const p = seat(r.game, watched(r), 1, tier);
  for (let i = 0; i < 12; i++) p.history.push({ bet: i % 2 ? 400 : 100, net: i % 2 ? 400 : 100, game: 'blackjack', t: 0 });
  p.hands = p.wins = 12;
  p.bankroll += 3_000;
  expect(r.run(60, () => r.game.state.security.alerts.length > 0)).toBe(true);
  return p;
};

/** Nothing left behind: barriers gone, guards free, on their feet and still walking their rounds. */
function expectClean(r: Rig): void {
  const { game } = r;
  const s = game.state;
  r.run(120);
  expect(s.security.lockdown).toBe(false);
  expect(s.security.heist.stage).toBe('none');
  expect(s.intruders).toHaveLength(0);
  expect(s.security.ops!.escorts).toHaveLength(0);
  expect(s.security.ops!.bags).toHaveLength(0);
  const cells = [...CHECKPOINTS, ...BARRICADES].flatMap((c) => c.cells);
  for (const c of cells) for (const who of ['staff', 'intruder'] as const) expect(game.nav.walkable('B1', c.cx, c.cz, who)).toBe(true);
  const from = new Map(guards(game).map((g) => [g.id, { floor: g.floor, x: g.x, z: g.z }]));
  const moved = new Set<number>();
  r.run(150, () => {
    for (const g of guards(game)) { const o = from.get(g.id)!; if (g.floor !== o.floor || Math.hypot(g.x - o.x, g.z - o.z) > 2) moved.add(g.id); }
    return false;
  });
  const posted = new Set(s.buildings.flatMap((b) => (b.kind === 'guardPost' ? b.crew : [])));
  for (const g of guards(game)) {
    expect(g.pose).not.toBe('downed');
    if (!posted.has(g.id)) expect(moved.has(g.id), `${g.name} never moved`).toBe(true);
  }
}

function heist(r: Rig, onBreach?: () => void): GameEvents['heistEnded'] {
  let result: GameEvents['heistEnded'] | null = null;
  r.game.bus.on('heistEnded', (e) => { result = e; });
  r.game.bus.on('heistStage', ({ stage }) => { if (stage === 'breach') onBreach?.(); });
  expect(r.sec.startHeist('vault')).toBe(true);
  expect(r.run(700, () => result !== null)).toBe(true);
  return result!;
}

describe('cctv', () => {
  it('catches most cheats and few honest players', () => {
    const caught = rate(60, 'cheater');
    const wrong = rate(60, 'regular');
    expect(caught).toBeGreaterThan(0.45);
    expect(wrong).toBeLessThan(0.15);
  }, 30_000);

  it('flags an honest player on a lucky run, with confidence and a reason', () => {
    const r = rig(3, (s) => { s.staff = []; });
    const p = alertOn(r, 'regular');
    const a = r.game.state.security.alerts[0];
    expect(a.patronId).toBe(p.id);
    expect(a.confidence).toBeGreaterThan(0.5);
    expect(a.reason).toMatch(/won 12 of 12/);
    expect(r.log.some((n) => n.alertId === a.id)).toBe(true);
  });

  it('sees nothing without power or with sabotaged cameras', () => {
    const cheat = Array.from({ length: 20 }, (_, k) => k).find((k) => session(k, 'cheater', 30).alerted)!;
    expect(session(cheat, 'cheater', 30, (r) => { r.game.state.security.power['1F'] = false; }).alerted).toBe(false);
    expect(session(cheat, 'cheater', 30, (r) => { for (const b of r.game.state.buildings) if (b.kind === 'camera') r.game.setStatus(b, 'sabotaged'); }).alerted).toBe(false);
  });

  it('leaves a dismissed patron alone for a while', () => {
    const r = rig(3, (s) => { s.staff = []; });
    alertOn(r, 'regular');
    r.sec.dismiss(r.game.state.security.alerts[0].id);
    r.run(60);
    expect(r.game.state.security.alerts.filter((a) => a.status === 'open')).toHaveLength(0);
  });
});

describe('interception', () => {
  const eject = (tier: PatronTier): { r: Rig; p: Patron; before: number; caught: GameEvents['cheaterCaught'][] } => {
    const r = rig(11);
    const caught: GameEvents['cheaterCaught'][] = [];
    r.game.bus.on('cheaterCaught', (e) => caught.push(e));
    const p = alertOn(r, tier);
    const before = r.game.state.economy.cash;
    const a = r.game.state.security.alerts[0];
    expect(r.sec.dispatch(a.id)).toBe(true);
    expect(r.sec.dispatch(a.id)).toBe(false);
    expect(r.run(180, () => p.state === 'gone')).toBe(true);
    expect(a.status).toBe('resolved');
    sweep(r.game);
    r.run(5);
    return { r, p, before, caught };
  };

  it('walks a cheat from alert to ejection and takes the winnings', () => {
    const { r, p, before, caught } = eject('cheater');
    expect(caught).toHaveLength(1);
    expect(caught[0].confiscated).toBeGreaterThan(0);
    expect(p.bankroll).toBeLessThanOrEqual(p.startBankroll);
    expect(r.game.state.economy.cash).toBeGreaterThan(before);
    expectClean(r);
  }, 20_000);

  it('costs money to throw out an honest patron', () => {
    const { r, before, caught } = eject('regular');
    expect(caught).toHaveLength(0);
    expect(r.game.state.economy.cash).toBeLessThan(before);
    expectClean(r);
  }, 20_000);
});

describe('heists', () => {
  it('succeeds against an undefended casino, and only takes what is carried out', () => {
    const r = rig(21, (s) => setGuards(s, 0));
    const before = r.game.state.economy.vault;
    const end = heist(r);
    expect(end.repelled).toBe(false);
    expect(end.stolen).toBeGreaterThan(100_000);
    expect(r.game.state.economy.vault).toBeCloseTo(before - end.stolen, 0);
    expect(r.log.some((n) => n.title === 'Armed crew incoming')).toBe(true);
    expectClean(r);
  }, 20_000);

  it('is repelled by guards, lockdown and vault upgrades', () => {
    let breaches = 0;
    for (const seed of [31, 32, 33, 34, 35, 36]) {
      const r = rig(seed, (s) => { setGuards(s, 8); s.security.vaultUpgrades = { blastDoors: 2, lasers: 2, generator: 2, racks: 2 }; });
      const before = r.game.state.economy.vault;
      const end = heist(r, () => { breaches++; r.sec.setLockdown(true); });
      expect(end).toEqual({ repelled: true, stolen: 0 });
      expect(r.game.state.economy.vault).toBe(before);
      expectClean(r);
    }
    expect(breaches).toBeGreaterThan(0);
  }, 60_000);

  it('makes each vault upgrade matter', () => {
    const run = (u: Partial<Record<VaultUpgrade, 0 | 1 | 2 | 3>>): { stolen: number; time: number } => {
      const r = rig(21, (s) => { setGuards(s, 0); s.security.vaultUpgrades = { blastDoors: 0, lasers: 0, generator: 0, racks: 0, ...u }; });
      const end = heist(r, () => r.sec.setLockdown(true));
      return { stolen: end.stolen, time: r.game.state.time };
    };
    const base = run({});
    expect(run({ blastDoors: 3 }).time).toBeGreaterThan(base.time + 30);
    expect(run({ racks: 3 }).stolen).toBeLessThan(base.stolen * 0.8);
    expect(run({ lasers: 3, generator: 3 }).stolen).toBeLessThan(base.stolen);
    const dark = (generator: 0 | 1 | 2 | 3): number => {
      const r = rig(21, (s) => { setGuards(s, 0); s.security.vaultUpgrades.generator = generator; });
      let off = -1;
      let on = Infinity;
      r.game.bus.on('power', (e) => { if (e.floor === 'B1') { if (e.on) on = Math.min(on, r.game.state.time); else off = r.game.state.time; } });
      heist(r);
      return on - off;
    };
    expect(dark(3)).toBeLessThan(6);
    expect(dark(1)).toBeGreaterThan(20);
    expect(dark(0)).toBe(Infinity);
  }, 60_000);

  it('does not call it a win while the last raider is on their way in', () => {
    const r = rig(21, (s) => setGuards(s, 0));
    let over = false;
    r.game.bus.on('heistEnded', () => { over = true; });
    r.sec.startHeist('vault');
    r.run(300, () => r.game.state.security.heist.stage === 'breach');
    const plan = r.game.state.security.ops!.heist!;
    r.game.state.intruders.length = 0;
    plan.waves = ['gunman'];
    plan.crewSize = 1;
    r.run(40, () => plan.waves.length === 0);
    expect(r.game.state.intruders).toHaveLength(1);
    expect(over).toBe(false);
  });

  it('still arrests an exposed saboteur during a lockdown', () => {
    const r = rig(21);
    r.sec.startHeist('vault');
    const [i] = r.game.state.intruders;
    i.disguised = false;
    r.sec.setLockdown(true);
    expect(r.run(40, () => i.pose === 'escorted')).toBe(true);
    expect(r.game.state.security.heist.stage).toBe('recon');
  });

  it('survives a save and reload in the middle of a raid', () => {
    const r = rig(21, (s) => setGuards(s, 6));
    r.sec.startHeist('vault');
    r.run(200, () => r.game.state.security.heist.stage === 'breach');
    r.sec.setLockdown(true);
    r.run(20);
    const saved = JSON.stringify(r.game.state);
    const again = rig(1, (s) => Object.assign(s, JSON.parse(saved)));
    expect(again.run(700, () => again.game.state.security.heist.stage === 'none')).toBe(true);
    expectClean(again);
  }, 30_000);
});

it('resumes a walk that a firefight interrupted', () => {
  const { game } = rig(5);
  const g = guards(game)[0];
  const goal = { floor: g.floor, x: g.x + 8, z: g.z };
  for (let k = 0; k < 20; k++) go(game, g, goal, 2, 1 / 30, 'staff');
  engage(game, g, [{ ...g, id: 9999, type: 'intruder', x: g.x + 3 } as never], 1 / 30, 0);
  expect(engage(game, g, [], 1 / 30, 3)).toBe(false);
  expect(go(game, g, goal, 2, 1 / 30, 'staff')).toBe('moving');
});

it('rally points move the guards', () => {
  const r = rig(5);
  const place = { floor: 'B1' as const, x: 0, z: 6 };
  r.sec.rally(place);
  r.run(90);
  const near = guards(r.game).filter((g) => g.floor === 'B1' && Math.hypot(g.x - place.x, g.z - place.z) < 6);
  expect(near.length).toBeGreaterThanOrEqual(2);
  r.sec.rally(null);
  expectClean(r);
}, 20_000);

it('stacks CCTV tags so none overlap', () => {
  const rng = new Rng(4);
  const placed: Tag[] = [];
  for (let k = 0; k < 40; k++) stack(placed, { x: rng.range(-3, 3), y: rng.range(-1, 1), w: rng.range(0.5, 2), h: 0.3 }, k % 2 ? 1 : -1);
  for (const [i, a] of placed.entries()) for (const b of placed.slice(i + 1)) {
    expect(Math.abs(a.x - b.x) < a.w + b.w - 1e-6 && Math.abs(a.y - b.y) < a.h + b.h - 1e-6).toBe(false);
  }
});
