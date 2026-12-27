import { CATALOG } from './catalog';
import { cellAt, cellToWorld, PLANS, SHAFTS, worldToCell } from './floors';
import { cellsOf, isUnlocked } from './grid';
import { FLOORS, type AgentBase, type Cell, type FloorId, type GameState, type Place } from './types';

export type NavUser = 'public' | 'staff' | 'intruder';

const DIRS = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]] as const;

/** Grid A* across all floors. Rebuild after layout changes via refresh(). */
export class Nav {
  private solid = {} as Record<FloorId, Uint8Array>;
  private barriers = new Map<string, { floor: FloorId; cells: Cell[]; blocks: NavUser[] }>();
  /** Bumps whenever walkability changes, so agents can repath. */
  version = 0;

  constructor(private state: GameState) { this.refresh(); }

  refresh(): void {
    for (const f of FLOORS) {
      const { w, d } = PLANS[f];
      const grid = new Uint8Array(w * d);
      for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
        const t = cellAt(f, x, z);
        if (t === 'void' || t === 'wall' || !isUnlocked(this.state, f, x, z)) grid[z * w + x] = 1;
      }
      this.solid[f] = grid;
    }
    for (const b of this.state.buildings) {
      const def = CATALOG[b.kind];
      if (def.overhead || def.walkable) continue;
      const w = PLANS[b.floor].w;
      for (const c of cellsOf(b)) this.solid[b.floor][c.cz * w + c.cx] = 1;
    }
    this.version++;
  }

  /** Add or replace a named dynamic barrier such as a sealed blast door. */
  setBarrier(id: string, floor: FloorId, cells: Cell[], blocks: NavUser[]): void {
    this.barriers.set(id, { floor, cells, blocks });
    this.version++;
  }

  clearBarrier(id: string): void { if (this.barriers.delete(id)) this.version++; }

  walkable(floor: FloorId, cx: number, cz: number, user: NavUser = 'staff'): boolean {
    const { w, d } = PLANS[floor];
    if (cx < 0 || cz < 0 || cx >= w || cz >= d || this.solid[floor][cz * w + cx]) return false;
    if (user === 'public' && floor === 'B1') return false;
    for (const b of this.barriers.values())
      if (b.floor === floor && b.blocks.includes(user) && b.cells.some((c) => c.cx === cx && c.cz === cz)) return false;
    return true;
  }

  /** Closest walkable cell, searching outward in rings. */
  nearest(floor: FloorId, cx: number, cz: number, user: NavUser = 'staff'): Cell | null {
    if (this.walkable(floor, cx, cz, user)) return { cx, cz };
    for (let r = 1; r < 10; r++) {
      let best: Cell | null = null;
      let bd = Infinity;
      for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r || !this.walkable(floor, cx + x, cz + z, user)) continue;
        const dist = x * x + z * z;
        if (dist < bd) { bd = dist; best = { cx: cx + x, cz: cz + z }; }
      }
      if (best) return best;
    }
    return null;
  }

  /**
   * Waypoints to `to`, ending exactly on it even when it is a seat inside a footprint.
   * Uses elevators between floors. Null when unreachable.
   */
  path(from: Place, to: Place, user: NavUser = 'staff'): Place[] | null {
    if (from.floor === to.floor) return this.pathOnFloor(from, to, user);
    const id = user === 'public' ? 'patron' : 'service';
    const a = SHAFTS.find((s) => s.id === id && s.floor === from.floor);
    const b = SHAFTS.find((s) => s.id === id && s.floor === to.floor);
    if (!a || !b) return null;
    const pa = cellToWorld(a.floor, a.access.cx, a.access.cz);
    const pb = cellToWorld(b.floor, b.access.cx, b.access.cz);
    const first = this.pathOnFloor(from, pa, user);
    const second = this.pathOnFloor(pb, to, user);
    return first && second ? [...first, pb, ...second] : null;
  }

  private pathOnFloor(from: Place, to: Place, user: NavUser): Place[] | null {
    const f = from.floor;
    const { w, d } = PLANS[f];
    const fc = worldToCell(f, from.x, from.z);
    const tc = worldToCell(f, to.x, to.z);
    const s = this.nearest(f, fc.cx, fc.cz, user);
    const g = this.nearest(f, tc.cx, tc.cz, user);
    if (!s || !g) return null;
    const start = s.cz * w + s.cx;
    const goal = g.cz * w + g.cx;
    const cost = new Int32Array(w * d).fill(0x7fffffff);
    const prev = new Int32Array(w * d).fill(-1);
    const done = new Uint8Array(w * d);
    const heap: [number, number][] = [];
    const push = (n: number, p: number): void => {
      let i = heap.push([p, n]) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[up][0] <= heap[i][0]) break;
        [heap[up], heap[i]] = [heap[i], heap[up]];
        i = up;
      }
    };
    const pop = (): number => {
      const top = heap[0][1];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = i * 2 + 1;
          if (l >= heap.length) break;
          const m = l + 1 < heap.length && heap[l + 1][0] < heap[l][0] ? l + 1 : l;
          if (heap[i][0] <= heap[m][0]) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    };
    const h = (x: number, z: number): number => {
      const dx = Math.abs(x - g.cx);
      const dz = Math.abs(z - g.cz);
      return 10 * (dx + dz) - 6 * Math.min(dx, dz);
    };
    cost[start] = 0;
    push(start, h(s.cx, s.cz));
    while (heap.length) {
      const n = pop();
      if (done[n]) continue;
      done[n] = 1;
      if (n === goal) break;
      const x = n % w;
      const z = (n - x) / w;
      for (const [dx, dz, step] of DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        if (!this.walkable(f, nx, nz, user)) continue;
        if (dx && dz && (!this.walkable(f, x + dx, z, user) || !this.walkable(f, x, z + dz, user))) continue;
        const k = nz * w + nx;
        const c = cost[n] + step;
        if (c < cost[k]) { cost[k] = c; prev[k] = n; push(k, c + h(nx, nz)); }
      }
    }
    if (!done[goal]) return null;
    const out: Place[] = [];
    for (let n = goal; n !== start && n !== -1; n = prev[n]) out.push(cellToWorld(f, n % w, Math.floor(n / w)));
    out.reverse();
    out.push({ floor: f, x: to.x, z: to.z });
    return out;
  }

  /** Move along agent.path. Returns true on arrival. */
  follow(a: AgentBase, speed: number, dt: number): boolean {
    let left = speed * dt;
    while (a.path.length && left > 0) {
      const t = a.path[0];
      if (t.floor !== a.floor) { a.floor = t.floor; a.x = t.x; a.z = t.z; a.path.shift(); continue; }
      const dx = t.x - a.x;
      const dz = t.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-4) {
        const diff = Math.atan2(Math.sin(Math.atan2(dx, dz) - a.heading), Math.cos(Math.atan2(dx, dz) - a.heading));
        a.heading += diff * Math.min(1, dt * 10);
      }
      if (dist <= left) { a.x = t.x; a.z = t.z; left -= dist; a.path.shift(); }
      else { a.x += (dx / dist) * left; a.z += (dz / dist) * left; left = 0; }
    }
    return a.path.length === 0;
  }
}
