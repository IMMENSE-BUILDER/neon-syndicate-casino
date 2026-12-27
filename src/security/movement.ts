import { cellToWorld } from '../core/floors';
import type { Game } from '../core/game';
import type { NavUser } from '../core/nav';
import type { AgentBase, FloorId, Place } from '../core/types';

interface Route { goal: Place; version: number; user: NavUser; blocked: boolean; retry: number }
const routes = new WeakMap<AgentBase, Route>();

export const dist = (a: Place, b: Place): number => (a.floor === b.floor ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity);

/** Straight-line estimate that also ranks people on other floors. */
export const travel = (a: Place, b: Place): number => (a.floor === b.floor ? Math.hypot(a.x - b.x, a.z - b.z) : 40);

export const at = (floor: FloorId, [cx, cz]: readonly [number, number]): Place => cellToWorld(floor, cx, cz);

export const placeOf = (a: Place): Place => ({ floor: a.floor, x: a.x, z: a.z });

export const stop = (a: AgentBase): void => { a.path = []; routes.delete(a); };

/** Walk towards `goal`, replanning when it moves or the layout changes. */
export function go(game: Game, a: AgentBase, goal: Place, speed: number, dt: number, user: NavUser): 'moving' | 'arrived' | 'blocked' {
  let r = routes.get(a);
  const moved = !r || r.user !== user || r.goal.floor !== goal.floor || Math.hypot(r.goal.x - goal.x, r.goal.z - goal.z) > 0.6;
  if (r) r.retry -= dt;
  if (!r || moved || r.version !== game.nav.version || (r.blocked && r.retry <= 0)) {
    if (a.floor === goal.floor && Math.hypot(a.x - goal.x, a.z - goal.z) < 0.05) { stop(a); return 'arrived'; }
    const path = game.nav.path(a, goal, user);
    r = { goal: placeOf(goal), version: game.nav.version, user, blocked: !path, retry: 1 };
    routes.set(a, r);
    a.path = path ?? [];
  }
  if (r.blocked) return 'blocked';
  return game.nav.follow(a, speed, dt) ? 'arrived' : 'moving';
}

export const face = (a: AgentBase, b: { x: number; z: number }, dt: number, rate = 9): void => {
  const want = Math.atan2(b.x - a.x, b.z - a.z);
  a.heading += Math.atan2(Math.sin(want - a.heading), Math.cos(want - a.heading)) * Math.min(1, dt * rate);
};
