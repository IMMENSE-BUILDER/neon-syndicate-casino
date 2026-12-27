import { Bus } from './bus';
import { CATALOG, STAFF, VAULT_UPGRADES } from './catalog';
import { cellToWorld, WINGS } from './floors';
import { footprint, placementError } from './grid';
import { Nav } from './nav';
import { Rng } from './rng';
import { DAY_END, DAY_START, isIncome, makeBuilding, makeStaff, MINUTES_PER_SECOND, staffSpawn } from './state';
import type { Agent, Building, BuildingKind, Cell, DayPhase, FloorId, GameState, LedgerKey, Rot, Selection, Staff, StaffRole, System, UiState, VaultUpgrade } from './types';

export const STEP = 1 / 30;

/** Fraction of construction cost returned on sale. */
const RESALE = 0.5;

/**
 * Owns state and the player's commands. Every command validates, charges,
 * mutates and emits, returning false when refused.
 */
export class Game {
  readonly bus = new Bus();
  readonly nav: Nav;
  readonly rng: Rng;
  readonly ui: UiState = { floor: '1F', selection: null, hover: null, build: null, securityOverlay: false, rallyMode: false };
  private systems: System[] = [];
  private acc = 0;

  constructor(readonly state: GameState) {
    this.nav = new Nav(state);
    this.rng = new Rng(state.seed + Math.floor(state.time * 1000));
  }

  use(...systems: System[]): this {
    for (const s of systems) { this.systems.push(s); s.init?.(this); }
    return this;
  }

  /** Get a system by name, for cross-system calls declared in docs/ARCHITECTURE.md. */
  system<T extends System>(name: string): T | undefined { return this.systems.find((s) => s.name === name) as T | undefined; }

  /** Advance by real seconds; applies speed and fixed stepping. */
  advance(realDt: number): void {
    this.acc += Math.min(realDt, 0.1) * this.state.speed;
    while (this.acc >= STEP) { this.acc -= STEP; this.step(STEP); }
  }

  step(dt: number): void {
    const s = this.state;
    const before = this.phase();
    s.time += dt;
    s.minute += dt * MINUTES_PER_SECOND;
    if (s.minute >= DAY_END) {
      s.minute = DAY_START;
      this.closeDay();
      s.day++;
    }
    const now = this.phase();
    if (now !== before) this.bus.emit('phase', { phase: now });
    for (const sys of this.systems) sys.update(dt, this);
  }

  phase(): DayPhase {
    const m = this.state.minute;
    return m < 18 * 60 ? 'warmup' : m < 21 * 60 ? 'golden' : m < 25 * 60 ? 'peak' : 'highroller';
  }

  private closeDay(): void {
    const e = this.state.economy;
    let income = 0;
    let expense = 0;
    for (const [k, v] of Object.entries(e.today) as [LedgerKey, number][]) if (isIncome(k)) income += v; else expense += v;
    const report = { day: this.state.day, income, expense, net: income - expense, stars: e.stars, patrons: this.state.totals.patrons, ledger: e.today };
    e.history.push(report);
    if (e.history.length > 30) e.history.shift();
    e.today = {};
    this.bus.emit('dayEnded', { report });
  }

  // ---------------------------------------------------------------- money

  /** Book income. Negative amounts are allowed for gaming losses. */
  earn(key: LedgerKey, amount: number): void {
    const e = this.state.economy;
    e.cash += amount;
    e.today[key] = (e.today[key] ?? 0) + amount;
  }

  /** Book an expense that must be paid even if it overdraws. */
  charge(key: LedgerKey, amount: number): void {
    const e = this.state.economy;
    e.cash -= amount;
    e.today[key] = (e.today[key] ?? 0) + amount;
  }

  /** Discretionary spend. Refused when unaffordable. */
  spend(key: LedgerKey, amount: number): boolean {
    if (this.state.economy.cash < amount) return this.reject(`Need $${Math.ceil(amount - this.state.economy.cash).toLocaleString()} more`);
    this.charge(key, amount);
    return true;
  }

  /** Move money from vault to cash (positive) or cash to vault (negative). */
  transferFromVault(amount: number): boolean {
    const e = this.state.economy;
    if (amount > e.vault || (amount < 0 && -amount > e.cash)) return this.reject('Not enough cash to move');
    e.vault -= amount;
    e.cash += amount;
    return true;
  }

  private reject(reason: string): false { this.bus.emit('placeRejected', { reason }); return false; }

  // ---------------------------------------------------------------- lookup

  building(id: number | null): Building | undefined { return id === null ? undefined : this.state.buildings.find((b) => b.id === id); }

  agent(id: number | null): Agent | undefined {
    if (id === null) return undefined;
    const s = this.state;
    return s.patrons.find((a) => a.id === id) ?? s.staff.find((a) => a.id === id) ?? s.intruders.find((a) => a.id === id);
  }

  // ---------------------------------------------------------------- building commands

  /** Footprint corner so that the item is centred on the hovered cell. */
  static cornerFor(kind: BuildingKind, rot: Rot, hovered: Cell): Cell {
    const { w, d } = footprint(kind, rot);
    return { cx: hovered.cx - Math.floor((w - 1) / 2), cz: hovered.cz - Math.floor((d - 1) / 2) };
  }

  canPlace(kind: BuildingKind, floor: FloorId, cx: number, cz: number, rot: Rot): string | null {
    const err = placementError(this.state, kind, floor, cx, cz, rot);
    if (err) return err;
    return this.state.economy.cash < CATALOG[kind].cost ? 'Not enough cash' : null;
  }

  place(kind: BuildingKind, floor: FloorId, cx: number, cz: number, rot: Rot): Building | null {
    const err = this.canPlace(kind, floor, cx, cz, rot);
    if (err) { this.reject(err); return null; }
    this.charge('construction', CATALOG[kind].cost);
    const b = makeBuilding(this.state, kind, floor, cx, cz, rot);
    this.state.buildings.push(b);
    this.nav.refresh();
    this.bus.emit('buildingPlaced', { building: b });
    return b;
  }

  sell(id: number): boolean {
    const b = this.building(id);
    if (!b) return false;
    this.earn('sale', this.resaleValue(b));
    this.state.buildings.splice(this.state.buildings.indexOf(b), 1);
    for (const m of this.state.staff) if (m.postId === id) { m.postId = null; m.targetId = null; }
    if (this.ui.selection?.type === 'building' && this.ui.selection.id === id) this.select(null);
    this.nav.refresh();
    this.bus.emit('buildingRemoved', { building: b });
    return true;
  }

  resaleValue(b: Building): number {
    const d = CATALOG[b.kind];
    return Math.round((d.cost + (b.level > 1 ? d.upgradeCost[0] : 0) + (b.level > 2 ? d.upgradeCost[1] : 0)) * RESALE);
  }

  upgrade(id: number): boolean {
    const b = this.building(id);
    if (!b || b.level === 3) return false;
    if (!this.spend('upgrades', CATALOG[b.kind].upgradeCost[b.level === 1 ? 0 : 1])) return false;
    b.level = b.level === 1 ? 2 : 3;
    b.condition = 1;
    this.bus.emit('buildingUpgraded', { building: b });
    return true;
  }

  configure(id: number, patch: Partial<Pick<Building, 'minBet' | 'maxBet' | 'houseEdge' | 'compDrinks'>>): void {
    const b = this.building(id);
    if (!b) return;
    Object.assign(b, patch);
    const g = CATALOG[b.kind].game;
    if (!g) return;
    b.minBet = Math.max(1, Math.min(b.minBet, g.betCap));
    b.maxBet = Math.max(b.minBet, Math.min(b.maxBet, g.betCap * b.level));
    b.houseEdge = Math.max(g.edgeRange[0], Math.min(b.houseEdge, g.edgeRange[1]));
  }

  setStatus(b: Building, status: Building['status']): void {
    if (b.status === status) return;
    const from = b.status;
    b.status = status;
    this.bus.emit('buildingStatus', { building: b, from });
  }

  unlockWing(id: string): boolean {
    const w = WINGS.find((x) => x.id === id);
    if (!w || this.state.wings.includes(id) || !this.spend('construction', w.cost)) return false;
    this.state.wings.push(id);
    this.nav.refresh();
    this.bus.emit('wingUnlocked', { wing: id });
    return true;
  }

  upgradeVault(u: VaultUpgrade): boolean {
    const lv = this.state.security.vaultUpgrades[u];
    if (lv === 3 || !this.spend('upgrades', VAULT_UPGRADES[u].cost[lv])) return false;
    this.state.security.vaultUpgrades[u] = (lv + 1) as 1 | 2 | 3;
    this.bus.emit('vaultUpgraded', { upgrade: u, level: lv + 1 });
    return true;
  }

  // ---------------------------------------------------------------- staff commands

  hire(role: StaffRole): Staff | null {
    if (!this.spend('hiring', STAFF[role].hireCost)) return null;
    const m = makeStaff(this.state, role, staffSpawn(), this.rng);
    this.state.staff.push(m);
    this.bus.emit('staffHired', { staff: m });
    return m;
  }

  fire(id: number): boolean {
    const i = this.state.staff.findIndex((m) => m.id === id);
    if (i < 0) return false;
    const [m] = this.state.staff.splice(i, 1);
    for (const b of this.state.buildings) b.crew = b.crew.map((c) => (c === id ? null : c));
    if (this.ui.selection?.type === 'staff' && this.ui.selection.id === id) this.select(null);
    this.bus.emit('staffFired', { staff: m });
    return true;
  }

  /** Pin a staff member to a building, or null for automatic assignment. */
  assign(staffId: number, buildingId: number | null): void {
    const m = this.state.staff.find((x) => x.id === staffId);
    if (!m) return;
    for (const b of this.state.buildings) b.crew = b.crew.map((c) => (c === staffId ? null : c));
    m.postId = buildingId;
    const b = this.building(buildingId);
    if (!b) return;
    const i = CATALOG[b.kind].crew.findIndex((c, k) => c.role === m.role && b.crew[k] === null);
    if (i >= 0) b.crew[i] = m.id;
  }

  // ---------------------------------------------------------------- UI commands

  setFloor(floor: FloorId): void {
    if (this.ui.floor === floor) return;
    this.ui.floor = floor;
    if (this.ui.build) this.ui.build.cell = null;
    this.bus.emit('floorChanged', { floor });
  }

  select(selection: Selection): void { this.ui.selection = selection; this.bus.emit('selection', { selection }); }

  setBuildTool(kind: BuildingKind | null): void {
    this.ui.build = kind ? { kind, rot: this.ui.build?.rot ?? 0, cell: null, valid: false, reason: '' } : null;
    if (kind) this.select(null);
  }

  setOverlay(on: boolean): void { this.ui.securityOverlay = on; this.bus.emit('overlay', { on }); }

  /** Snap the camera and floor to a place. */
  focus(floor: FloorId, x: number, z: number): void { this.setFloor(floor); this.bus.emit('focus', { place: { floor, x, z } }); }
  focusCell(floor: FloorId, cx: number, cz: number): void { const p = cellToWorld(floor, cx, cz); this.focus(floor, p.x, p.z); }
}
