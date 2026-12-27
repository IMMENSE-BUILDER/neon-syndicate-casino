import { cellToWorld, CHECKPOINTS, worldToCell } from '../core/floors';
import { buildingCentre } from '../core/grid';
import type { Game } from '../core/game';
import type { Intruder, Place, Staff } from '../core/types';
import { inCover, lineOfFire } from './coverage';
import { dist, face, go, placeOf, stop } from './movement';
import { opsOf, type Fighter } from './ops';
import { COMBAT, RALLY, SMOKE } from './tuning';

const GATE = Object.fromEntries(CHECKPOINTS.map((c) => {
  const k = c.cells.map((q) => cellToWorld('B1', q.cx, q.cz));
  return [c.id, { floor: 'B1' as const, x: k.reduce((a, q) => a + q.x, 0) / k.length, z: k.reduce((a, q) => a + q.z, 0) / k.length }];
})) as Record<'north' | 'east' | 'west', Place>;

export type Combatant = Staff | Intruder;

export const fighter = (game: Game, id: number): Fighter => (opsOf(game.state).fighters[id] ??= { cooldown: 0.4 + game.rng.next() * 0.5, flinch: 0, flash: 0, spot: null, reposition: 0 });

export const standing = (a: Combatant): boolean => a.hp > 0;

/** Armed and unmasked crew, not already in custody. */
export const hostiles = (game: Game): Intruder[] => {
  const held = opsOf(game.state).escorts;
  return game.state.intruders.filter((i) => standing(i) && !i.disguised && i.job !== 'saboteur' && !held.some((e) => e.targetId === i.id));
};

export const nearestFoe = (game: Game, a: Combatant, foes: Combatant[]): Combatant | null => {
  let best: Combatant | null = null;
  let bd: number = COMBAT.range;
  for (const f of foes) {
    if (!standing(f)) continue;
    const d = dist(a, f);
    if (d < bd && lineOfFire(game, a, f)) { bd = d; best = f; }
  }
  return best;
};

function findSpot(game: Game, a: Combatant, foe: Place): Place {
  const c = worldToCell(a.floor, a.x, a.z);
  const others = [...game.state.staff, ...game.state.intruders].filter((o) => o.id !== a.id && o.floor === a.floor);
  const taken = others.map((o) => opsOf(game.state).fighters[o.id]?.spot ?? o);
  let best = placeOf(a);
  let score = Infinity;
  for (let z = -3; z <= 3; z++) for (let x = -3; x <= 3; x++) {
    if (!game.nav.walkable(a.floor, c.cx + x, c.cz + z, a.type === 'intruder' ? 'intruder' : 'staff')) continue;
    const p = cellToWorld(a.floor, c.cx + x, c.cz + z);
    const range = dist(p, foe);
    const crowd = taken.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 0.8);
    const v = Math.hypot(x, z) * 0.6 + Math.abs(range - 6) * 0.35 + (crowd ? 6 : 0) + (inCover(game, p, foe) ? 0 : 3.2);
    if (v < score && lineOfFire(game, p, foe)) { score = v; best = p; }
  }
  return best;
}

export function hurt(game: Game, a: Combatant, amount: number, flinch = true): void {
  if (!standing(a)) return;
  a.hp = Math.max(0, a.hp - amount);
  const f = fighter(game, a.id);
  if (a.hp > 0) { if (flinch) f.flinch = 0.28; return; }
  a.pose = 'downed';
  stop(a);
  f.spot = null;
  if (a.type === 'intruder' && a.loot > 0) {
    opsOf(game.state).bags.push({ id: game.state.nextId++, at: placeOf(a), amount: a.loot });
    a.loot = 0;
  }
}

/** How well the player's rally point suits this raid. */
export function stance(game: Game): { aim: number; harm: number } {
  const s = game.state;
  const r = s.security.rally;
  const h = opsOf(s).heist;
  if (!r || !h) return RALLY.plain;
  if (h.target === 'cage') {
    const cage = game.building(h.cageId);
    return cage && dist(r, buildingCentre(cage)) <= RALLY.reach ? RALLY.ready : RALLY.plain;
  }
  if (r.floor !== 'B1') return RALLY.plain;
  const doors = [h.entry, ...(h.flank ? [h.flank] : [])].map((e) => GATE[e.x < 0 ? 'west' : 'east']);
  const far = Math.max(...doors.map((d) => dist(r, d)));
  if (far <= (doors.length > 1 ? RALLY.between : RALLY.reach)) return RALLY.ready;
  // Out past the right checkpoint, or behind the inner door, there is only one way they can come.
  const [door] = doors;
  const outside = doors.length === 1 && r.x * Math.sign(door.x) > Math.abs(door.x);
  return outside || r.z < GATE.north.z ? RALLY.plain : RALLY.caught;
}

const braced = (game: Game, a: Combatant): { aim: number; harm: number } => {
  const r = game.state.security.rally;
  return a.type === 'staff' && r && dist(a, r) <= RALLY.radius ? stance(game) : RALLY.plain;
};

/** Smoke between a guard and the crew spoils the shot. The crew comes with goggles. */
const smoked = (game: Game, a: Place, b: Place): boolean => opsOf(game.state).smoke.some(({ at }) => {
  if (at.floor !== a.floor) return false;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const k = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / Math.max(1e-6, dx * dx + dz * dz)));
  return Math.hypot(a.x + dx * k - at.x, a.z + dz * k - at.z) < SMOKE.radius;
});

function shoot(game: Game, a: Combatant, foe: Combatant, factor: number): void {
  const d = dist(a, foe);
  const skill = a.type === 'staff' ? (COMBAT.guardAim + a.skill * 0.3) * braced(game, a).aim * (smoked(game, a, foe) ? SMOKE.aim : 1)
    : ((a.job === 'boss' ? COMBAT.bossAim : COMBAT.crewAim) + game.state.security.heist.threat * 0.12) * (opsOf(game.state).heist?.bossDown ? 1 : COMBAT.bossAura);
  const chance = skill * factor * (1 - Math.max(0, d - 4) * 0.055) * (inCover(game, foe, a) ? COMBAT.coverFactor : 1);
  const hit = game.rng.chance(chance);
  const spread = hit ? 0.08 : 0.9;
  const over = hit ? 1 : 1.25;
  const to = { floor: foe.floor, x: a.x + (foe.x - a.x) * over + game.rng.range(-spread, spread), z: a.z + (foe.z - a.z) * over + game.rng.range(-spread, spread) };
  game.bus.emit('shot', { from: placeOf(a), to, hit });
  fighter(game, a.id).flash = 0.14;
  if (hit) hurt(game, foe, game.rng.range(...COMBAT.damage) * braced(game, foe).harm);
}

/** Tick shared timers. Returns true while the fighter is flinching. */
export function tickFighter(game: Game, a: Combatant, dt: number): boolean {
  const f = fighter(game, a.id);
  f.cooldown -= dt;
  f.flash -= dt;
  f.reposition -= dt;
  if (f.flinch <= 0) return false;
  f.flinch -= dt;
  a.pose = 'hit';
  return true;
}

/** Take cover and trade shots with a visible enemy. False when there is nobody to fight. */
export function engage(game: Game, a: Combatant, foes: Combatant[], dt: number, runSpeed: number): boolean {
  const f = fighter(game, a.id);
  const foe = nearestFoe(game, a, foes);
  if (!foe) { f.spot = null; return false; }
  if (!f.spot || f.reposition <= 0) { f.spot = findSpot(game, a, foe); f.reposition = game.rng.range(4, 7); }
  if (dist(a, f.spot) > 0.25 && go(game, a, f.spot, runSpeed, dt, a.type === 'intruder' ? 'intruder' : 'staff') === 'moving') { a.pose = 'run'; return true; }
  stop(a);
  face(a, foe, dt, 12);
  a.pose = f.flash > 0 ? 'fire' : 'aim';
  if (f.cooldown <= 0) {
    f.cooldown = game.rng.range(0.65, 1.15);
    shoot(game, a, foe, 1);
    a.pose = 'fire';
  }
  return true;
}

/** Wild shots without breaking stride. */
export function shootOnTheRun(game: Game, a: Combatant, foes: Combatant[]): void {
  const f = fighter(game, a.id);
  if (f.cooldown > 0) return;
  const foe = nearestFoe(game, a, foes);
  if (!foe) return;
  f.cooldown = game.rng.range(1.3, 2.1);
  shoot(game, a, foe, 0.55);
}
