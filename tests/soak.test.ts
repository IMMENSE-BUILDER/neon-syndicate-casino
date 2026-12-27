import { describe, expect, it } from 'vitest';
import { createGame } from '../src/createGame';
import { CHECKPOINTS } from '../src/core/floors';
import { starterState } from '../src/core/starter';
import type { Agent, FloorId } from '../src/core/types';
import type { SecuritySystem } from '../src/security/system';
import { BARRICADES } from '../src/security/tuning';

const DAYS = 4;
const DAY_SECONDS = 840;
/** Longest anyone may stand still while meant to be on the move. */
const STUCK = 100;
const MOVING = new Set(['walk', 'run', 'sneak', 'pushCart']);

const travelling = (a: Agent): boolean => {
  if (a.type === 'patron' && a.state === 'escorted') return true;
  // Couriers deliberately hold their cart upstairs until a raid is over.
  if (a.type === 'staff' && a.task.startsWith('Holding the cart')) return false;
  return MOVING.has(a.pose) || (a.type === 'staff' && a.role === 'guard' && a.pose === 'downed');
};

describe('several days with natural heists', () => {
  for (const [seed, defends] of [[1, true], [2, false], [6, true]] as const) it(`seed ${seed}, ${defends ? 'locking down' : 'hands off'}`, () => {
    const s = starterState(seed);
    const g = createGame(s);
    const sec = g.system<SecuritySystem>('security')!;
    const money = (): number => s.economy.cash + s.economy.cageCash + s.economy.vault
      + s.staff.reduce((a, m) => a + (m.role === 'courier' ? m.carrying : 0), 0)
      + s.intruders.reduce((a, i) => a + i.loot, 0)
      + (s.security.ops?.bags ?? []).reduce((a, b) => a + b.amount, 0);
    let booked = 0;
    const { earn, charge } = g;
    g.earn = (key, n) => { booked += n; earn.call(g, key, n); };
    g.charge = (key, n) => { booked -= n; charge.call(g, key, n); };

    let raids = 0;
    let stolen = 0;
    let cuts = 0;
    g.bus.on('heistEnded', (e) => { raids++; stolen += e.stolen; });
    const dark = new Map<FloorId, number>();
    const broken = new Map<number, number>();
    g.bus.on('power', ({ floor, on }) => { if (on) dark.delete(floor); else { cuts++; dark.set(floor, s.time); } });
    g.bus.on('buildingStatus', ({ building: b }) => { if (b.status === 'sabotaged') broken.set(b.id, s.time); else broken.delete(b.id); });

    const start = money();
    const seen = new Map<number, { x: number; z: number; floor: FloorId; t: number }>();
    const problems: string[] = [];
    let quietSince = 0;
    for (let sec1 = 0; sec1 < DAYS * DAY_SECONDS; sec1++) {
      for (let i = 0; i < 30; i++) g.step(1 / 30);
      const calm = s.security.heist.stage === 'none';
      if (defends && s.security.heist.stage === 'breach') sec.setLockdown(true);
      if (!calm || s.security.lockdown) quietSince = s.time;
      else {
        for (const c of [...CHECKPOINTS, ...BARRICADES].flatMap((k) => k.cells)) {
          if (!g.nav.walkable('B1', c.cx, c.cz, 'intruder') && !s.buildings.some((b) => b.floor === 'B1' && Math.abs(b.cx - c.cx) < 2 && Math.abs(b.cz - c.cz) < 2)) problems.push(`barrier left at ${c.cx},${c.cz}`);
        }
        if (Math.abs(money() + stolen - start - booked) > 1) problems.push(`money off by ${money() + stolen - start - booked} at ${s.time}`);
      }
      for (const [f, t] of dark) if (s.time - Math.max(t, quietSince) > 150) problems.push(`${f} still dark`);
      for (const [id, t] of broken) if (s.time - Math.max(t, quietSince) > 150) problems.push(`camera ${id} still sabotaged`);
      for (const a of [...s.patrons, ...s.staff, ...s.intruders]) {
        const last = seen.get(a.id);
        if (!last || !travelling(a) || last.floor !== a.floor || Math.hypot(a.x - last.x, a.z - last.z) > 0.5) seen.set(a.id, { x: a.x, z: a.z, floor: a.floor, t: s.time });
        else if (s.time - last.t > STUCK) problems.push(`${a.type} ${a.name} stuck: ${'task' in a ? a.task : a.state} on ${a.floor} at ${a.x.toFixed(1)},${a.z.toFixed(1)}`);
      }
      if (problems.length) break;
    }
    expect(problems).toEqual([]);
    expect(raids).toBeGreaterThanOrEqual(2);
    expect(cuts).toBeGreaterThan(0);
  }, 120_000);
});
