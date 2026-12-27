import { CATALOG } from '../core/catalog';
import { cellToWorld, PLANS, SHAFTS, worldToCell } from '../core/floors';
import type { Game } from '../core/game';
import { buildingCentre, spotToWorld } from '../core/grid';
import type { NavUser } from '../core/nav';
import { Rng } from '../core/rng';
import { vaultCapacity } from '../core/state';
import type { AgentBase, Building, FloorId, Patron, Place, Staff } from '../core/types';
import { Alarm } from './alarm';
import type { Shock } from './fear';

export type LeaveReason = 'broke' | 'happy' | 'angry' | 'ejected' | 'tired';
export type Errand = 'lobby' | 'game' | 'bar' | 'rest' | 'cage' | 'exit' | 'wander' | 'look' | 'flee';

/** Working memory. Rebuilt from GameState after a load, so it is never saved. */
export interface PatronMemory {
  errand: Errand;
  t: number;
  wait: number;
  leaveAt: number;
  rounds: number;
  roundLimit: number;
  bet: number;
  /** Rounds left in which a cheat has the advantage. */
  hot: number;
  /** Suspicion planted by dealers and pit bosses. */
  tell: number;
  flagged: boolean;
  avoid: Map<number, number>;
  waiter: number | null;
  reason: LeaveReason | null;
  cashedOut: boolean;
  tries: number;
  cheer: number;
  held: boolean;
  exit: Place | null;
  scare: 'none' | 'startled' | 'bolting' | 'hiding';
  shock: { kind: Shock; t: number; who: string } | null;
  refuge: Place | null;
  /** Building being admired or sized up from a few steps away. */
  look: number | null;
  scoped: boolean;
  /** Friend whose departure this guest is following. */
  follows: string | null;
  side: 'player' | 'banker';
  soothed: boolean;
  /** Security has them by the arm. */
  taken: boolean;
}

export interface StaffMemory {
  act: 'idle' | 'post' | 'break' | 'goto' | 'work' | 'return' | 'shelter';
  t: number;
  /** Building whose crew spot this person is standing on. */
  at: number | null;
  goal: Place | null;
  stage: number;
  bar: number | null;
  orders: number[];
  job: string | null;
  retry: number;
  /** Progress through an evacuation. */
  flight: 'startled' | 'running' | 'hiding';
}

export const LEVEL_PRESTIGE = [1, 1.6, 2.4] as const;
/** Standing spots kept beside a building for its queue. */
const QUEUE_SPOTS = { cashier: 9, bar: 3, lounge: 0, game: 3 } as const;
const CAGE_FLOAT_LIMIT = 600_000;

/** Facts and helpers shared by the patron, round and staff logic. */
export class SimContext {
  readonly rng: Rng;
  readonly patrons = new Map<number, Patron>();
  readonly staff = new Map<number, Staff>();
  readonly buildings = new Map<number, Building>();
  readonly pm = new Map<number, PatronMemory>();
  readonly sm = new Map<number, StaffMemory>();
  readonly alarm = new Alarm(this);
  /** Guests by party id. */
  readonly parties = new Map<number, Set<number>>();
  readonly queues = new Map<number, number[]>();
  readonly queueSpots = new Map<number, Place[]>();
  readonly aura = new Map<number, { prestige: number; neon: number }>();
  /** Repair work already taken, by job key. */
  readonly jobs = new Map<string, number>();
  floorPrestige: Record<FloorId, number> = { B1: 0, '1F': 0, '2F': 0 };
  /** Path searches still allowed this step. */
  budget = 0;
  private claims = new Map<string, number>();
  private reserved = new Set<string>();
  private layoutVersion = -1;
  private dirty = true;
  private recheck: AgentBase[] = [];
  private skim = 0;

  constructor(readonly game: Game) {
    this.rng = new Rng((game.state.seed * 7919 + Math.floor(game.state.time * 997) + 17) | 0);
  }

  get state() { return this.game.state; }
  get now(): number { return this.game.state.time; }

  invalidate(): void { this.dirty = true; }

  beginStep(): void {
    this.budget = 5;
    if (this.dirty || this.layoutVersion !== this.game.nav.version || this.buildings.size !== this.state.buildings.length) this.rebuild();
    if (this.staff.size !== this.state.staff.length) this.indexStaff();
    for (let i = 0; i < 6 && this.recheck.length; i++) this.repair(this.recheck.pop()!);
  }

  indexStaff(): void {
    this.staff.clear();
    for (const m of this.state.staff) this.staff.set(m.id, m);
  }

  private rebuild(): void {
    this.dirty = false;
    const moved = this.layoutVersion !== this.game.nav.version;
    this.layoutVersion = this.game.nav.version;
    this.buildings.clear();
    for (const b of this.state.buildings) this.buildings.set(b.id, b);
    this.floorPrestige = { B1: 0, '1F': 0, '2F': 0 };
    const sources = this.state.buildings.filter((b) => CATALOG[b.kind].prestige !== 0)
      .map((b) => ({ b, c: buildingCentre(b), r: CATALOG[b.kind].auraRadius, v: CATALOG[b.kind].prestige * LEVEL_PRESTIGE[b.level - 1] }));
    for (const s of sources) this.floorPrestige[s.b.floor] += s.v;
    this.aura.clear();
    for (const b of this.state.buildings) {
      if (!CATALOG[b.kind].seats.length) continue;
      const c = buildingCentre(b);
      let prestige = 0;
      let neon = 0;
      for (const s of sources) {
        const near = 1 - Math.hypot(s.c.x - c.x, s.c.z - c.z) / (s.r + 1);
        if (s.b.floor !== b.floor || near <= 0) continue;
        prestige += s.v * near;
        if (s.b.kind === 'neonSign') neon += near * s.b.level;
      }
      this.aura.set(b.id, { prestige, neon });
    }
    if (!moved) return;
    this.layoutQueues();
    this.recheck = [...this.state.patrons, ...this.state.staff.filter((m) => m.controller === 'sim')];
  }

  /** Give each building its own standing cells so queues never share a spot. */
  private layoutQueues(): void {
    this.queueSpots.clear();
    this.reserved.clear();
    for (const s of SHAFTS) for (let dx = -1; dx <= 1; dx++) this.reserved.add(`${s.floor}:${s.access.cx + dx},${s.access.cz}`);
    const order = [...this.state.buildings].sort((a, b) => (a.kind === 'cashier' ? 0 : 1) - (b.kind === 'cashier' ? 0 : 1) || a.id - b.id);
    for (const b of order) {
      const def = CATALOG[b.kind];
      if (!def.seats.length) continue;
      const want = def.game ? QUEUE_SPOTS.game : QUEUE_SPOTS[b.kind as 'cashier' | 'bar' | 'lounge'];
      const spots: Place[] = [];
      for (let row = 0; row < 5 && spots.length < want; row++) {
        for (let k = 0; k < def.w && spots.length < want; k++) {
          const w = spotToWorld(b, { x: k + 0.5 - def.w / 2, z: def.d / 2 + (b.kind === 'cashier' ? 1.5 : 0.5) + row, face: 0 });
          const c = worldToCell(b.floor, w.x, w.z);
          const key = `${b.floor}:${c.cx},${c.cz}`;
          if (this.reserved.has(key) || !this.game.nav.walkable(b.floor, c.cx, c.cz, 'public')) continue;
          this.reserved.add(key);
          spots.push({ floor: b.floor, x: w.x, z: w.z });
        }
      }
      this.queueSpots.set(b.id, spots);
    }
  }

  // ---------------------------------------------------------------- movement

  /** Route an agent. Leaves it standing and returns false when unreachable. */
  walk(a: AgentBase, to: Place, user: NavUser): boolean {
    this.budget--;
    const from = worldToCell(a.floor, a.x, a.z);
    const path = this.game.nav.path(a, to, user);
    if (!path) { a.path = []; return false; }
    if (!this.game.nav.walkable(a.floor, from.cx, from.cz, user)) {
      const out = this.game.nav.nearest(a.floor, from.cx, from.cz, user);
      if (out && path.length > 1) path.unshift(cellToWorld(a.floor, out.cx, out.cz));
    }
    a.path = path;
    return true;
  }

  /** After a layout change, re-route agents whose remaining path is now blocked. */
  private repair(a: AgentBase): void {
    if (a.path.length < 2) return;
    const user: NavUser = a.type === 'patron' ? 'public' : 'staff';
    if (a.type === 'patron' && (a as Patron).state === 'escorted') return;
    const blocked = a.path.some((p, i) => {
      if (i === a.path.length - 1) return false;
      const c = worldToCell(p.floor, p.x, p.z);
      return !this.game.nav.walkable(p.floor, c.cx, c.cz, user);
    });
    if (blocked) this.walk(a, a.path[a.path.length - 1], user);
  }

  /** Claim a free standing cell near a place, one agent per cell. */
  stand(id: number, floor: FloorId, x: number, z: number, user: NavUser, min = 0): Place {
    this.unclaim(id);
    const c = worldToCell(floor, x, z);
    for (let r = min; r < 9; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const key = `${floor}:${c.cx + dx},${c.cz + dz}`;
        if (this.claims.has(key) || this.reserved.has(key) || !this.game.nav.walkable(floor, c.cx + dx, c.cz + dz, user)) continue;
        this.claims.set(key, id);
        return cellToWorld(floor, c.cx + dx, c.cz + dz);
      }
    }
    const p = PLANS[floor];
    const n = this.game.nav.nearest(floor, Math.min(p.w - 1, Math.max(0, c.cx)), Math.min(p.d - 1, Math.max(0, c.cz)), user);
    return n ? cellToWorld(floor, n.cx, n.cz) : { floor, x, z };
  }

  unclaim(id: number): void { for (const [k, v] of this.claims) if (v === id) this.claims.delete(k); }

  // ---------------------------------------------------------------- buildings

  powered(floor: FloorId): boolean { return this.state.security.power[floor]; }

  /** Staff member working a crew spot right now, not merely assigned to it. */
  crewAt(b: Building, i: number): Staff | null {
    const id = b.crew[i];
    if (id === null || id === undefined || this.sm.get(id)?.at !== b.id) return null;
    return this.staff.get(id) ?? null;
  }

  running(b: Building): boolean {
    return b.status === 'ok' && this.powered(b.floor) && (CATALOG[b.kind].crew.length === 0 || this.crewAt(b, 0) !== null);
  }

  /** Open to newcomers: running, or a dealer is on the way. */
  open(b: Building): boolean {
    return !this.alarm.unsafe.has(b.id) && b.status === 'ok' && this.powered(b.floor) && (CATALOG[b.kind].crew.length === 0 || b.crew[0] !== null);
  }

  /** Any free seat, or the one closest to a friend already there. */
  freeSeat(b: Building, near?: number): number {
    if (b.kind !== 'cashier') {
      const free: number[] = [];
      b.seats.forEach((s, i) => { if (s === null) free.push(i); });
      if (near !== undefined && near >= 0 && free.length) {
        const at = CATALOG[b.kind].seats[near];
        const gap = (i: number): number => Math.hypot(CATALOG[b.kind].seats[i].x - at.x, CATALOG[b.kind].seats[i].z - at.z);
        return free.reduce((a, i) => (gap(i) < gap(a) ? i : a));
      }
      return free.length ? this.rng.pick(free) : -1;
    }
    return b.seats.findIndex((s, i) => s === null && this.crewAt(b, i) !== null);
  }

  /** Speed factor from pit bosses watching nearby. */
  supervision(b: Building): number {
    const c = buildingCentre(b);
    let best = 1;
    for (const m of this.staff.values()) {
      if (m.role !== 'pitBoss' || m.floor !== b.floor || this.sm.get(m.id)?.act !== 'work') continue;
      if (Math.hypot(m.x - c.x, m.z - c.z) < 7) best = Math.max(best, 1.08 + 0.14 * m.skill);
    }
    return best;
  }

  // ---------------------------------------------------------------- money

  /**
   * Send about 30% of takings to the cages for the courier. Losses are carried
   * forward up to $60,000, so one whale's lucky night does not idle the courier for days.
   */
  bank(net: number): void {
    const e = this.state.economy;
    this.skim = Math.max(-60_000, this.skim + net);
    if (this.skim <= 0 || e.cageCash >= CAGE_FLOAT_LIMIT || e.vault >= vaultCapacity(this.state)) return;
    const share = Math.min(this.skim * 0.3, Math.max(0, e.cash));
    this.skim = 0;
    e.cash -= share;
    e.cageCash += share;
  }
}

export const seatPlace = (b: Building, i: number): Place & { heading: number } => spotToWorld(b, CATALOG[b.kind].seats[i]);
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const money = (v: number): string => `$${Math.round(v).toLocaleString('en-US')}`;
export const facing = (a: AgentBase, to: { x: number; z: number }): void => { a.heading = Math.atan2(to.x - a.x, to.z - a.z); };
