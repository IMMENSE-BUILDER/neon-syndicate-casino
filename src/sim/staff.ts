import { CATALOG, isGame, STAFF } from '../core/catalog';
import { cellToWorld, LANDMARKS, SHAFTS } from '../core/floors';
import { buildingCentre, spotToWorld } from '../core/grid';
import { vaultCapacity } from '../core/state';
import { FLOORS, type Building, type FloorId, type Patron, type Place, type Staff, type StaffRole } from '../core/types';
import { clamp01, facing, money, seatPlace, type SimContext, type StaffMemory } from './context';
import { firstName } from './guests';
import type { Patrons } from './patrons';
import { trait } from './profiles';

const SPEED = 1.9;
const RUN = 3.3;
/** Glasses one waitress can carry, by skill. */
const tray = (skill: number): number => 2 + Math.round(3 * skill);
const THIRSTY = 0.42;
/** Seconds of steady work that use up a full energy bar. */
const SHIFT = 620;
const TIRED = 0.22;
const RECOVERY = 0.024;
const JUNCTION = 'power';
const RANKS: [skill: number, title: string][] = [[0.7, 'senior'], [0.9, 'star']];
const PERK: Record<Exclude<StaffRole, 'guard'>, string> = {
  dealer: 'Faster hands, fewer misdeals and better tips.', cashier: 'The line at their window will move faster.',
  waitress: 'They carry a fuller tray and load it quicker.', pitBoss: 'Tables they watch run faster and streaks are spotted sooner.',
  courier: 'They load heavier carts and rack them quicker.', technician: 'Repairs will take less time.',
};

/** Everyone on the payroll except guards. */
export class StaffOps {
  private clock = 0;

  constructor(private ctx: SimContext, private patrons: Patrons) {}

  // ---------------------------------------------------------------- lifecycle

  adopt(): void {
    this.ctx.indexStaff();
    for (const m of this.ctx.state.staff) {
      if (this.guard(m)) continue;
      const mem = this.remember(m);
      m.path = [];
      const post = this.slotOf(m);
      if (post) {
        const s = spotToWorld(post.b, CATALOG[post.b.kind].crew[post.i].spot);
        if (m.floor === s.floor && Math.hypot(m.x - s.x, m.z - s.z) < 0.3) { mem.act = 'post'; mem.at = post.b.id; }
      }
      if (m.role === 'waitress') m.carrying = 0;
      if (m.scared) { mem.act = 'shelter'; mem.flight = m.scared === 'hiding' ? 'hiding' : 'startled'; mem.t = m.scared === 'hiding' ? 3 : 0.1; mem.at = null; }
      else if (m.role === 'courier' && m.carrying > 0) this.toVault(m, mem);
    }
  }

  private guard(m: Staff): boolean { return m.role === 'guard' || m.controller === 'security'; }

  private remember(m: Staff): StaffMemory {
    const mem: StaffMemory = { act: 'idle', t: 0, at: null, goal: null, stage: 0, bar: null, orders: [], job: null, retry: 0, flight: 'startled' };
    this.ctx.sm.set(m.id, mem);
    return mem;
  }

  onFired(m: Staff): void {
    const { ctx } = this;
    if (m.role === 'courier' && m.carrying > 0) { ctx.state.economy.cageCash += m.carrying; m.carrying = 0; }
    this.drop(m);
    ctx.unclaim(m.id);
    ctx.alarm.leaveHideout(m.id);
    ctx.sm.delete(m.id);
    ctx.staff.delete(m.id);
  }

  onSold(b: Building): void {
    for (const m of this.ctx.staff.values()) {
      const mem = this.ctx.sm.get(m.id);
      if (!mem || (mem.at !== b.id && m.targetId !== b.id && mem.bar !== b.id && mem.job !== `b${b.id}`)) continue;
      if (m.role === 'courier' && m.carrying > 0) { mem.at = null; m.targetId = null; continue; }
      this.drop(m);
      this.relax(m, mem);
    }
  }

  /** Release every claim this person holds on orders, repairs and spots. */
  private drop(m: Staff): void {
    const mem = this.ctx.sm.get(m.id);
    if (!mem) return;
    for (const id of mem.orders) { const p = this.ctx.pm.get(id); if (p?.waiter === m.id) p.waiter = null; }
    mem.orders = [];
    if (mem.job && this.ctx.jobs.get(mem.job) === m.id) this.ctx.jobs.delete(mem.job);
    mem.job = null;
    mem.bar = null;
    mem.at = null;
    m.targetId = null;
    if (m.role === 'waitress') m.carrying = 0;
  }

  private relax(m: Staff, mem: StaffMemory): void {
    mem.act = 'idle';
    mem.stage = 0;
    mem.t = 0;
    m.path = [];
    m.pose = 'idle';
  }

  // ---------------------------------------------------------------- per step

  update(dt: number): void {
    const { ctx } = this;
    this.clock += dt;
    if (this.clock >= 1) { this.clock -= 1; this.allocate(); }
    for (const m of ctx.state.staff) {
      if (this.guard(m)) continue;
      const mem = ctx.sm.get(m.id) ?? this.remember(m);
      if (this.evacuate(m, mem, dt)) continue;
      if (mem.act === 'break') { this.rest(m, mem, dt); continue; }
      const busy = m.pose !== 'idle';
      const pace = busy ? 1 : 0.45;
      m.energy = clamp01(m.energy - (dt / SHIFT) * pace * (0.75 + 0.5 * trait(m.look, 1)));
      if (busy) this.learn(m, dt * 0.00025);
      if (m.energy < TIRED && this.mayRest(m, mem)) { this.startBreak(m, mem); continue; }
      mem.t -= dt;
      switch (m.role) {
        case 'dealer':
        case 'cashier': this.crew(m, mem, dt); break;
        case 'waitress': this.waitress(m, mem, dt); break;
        case 'pitBoss': this.pitBoss(m, mem, dt); break;
        case 'courier': this.courier(m, mem, dt); break;
        case 'technician': this.technician(m, mem, dt); break;
      }
    }
  }

  private learn(m: Staff, rate: number): void {
    const before = m.skill;
    m.skill = clamp01(m.skill + rate * (1 - m.skill));
    const rank = RANKS.find(([k]) => before < k && m.skill >= k);
    if (!rank || m.role === 'guard') return;
    this.ctx.game.bus.emit('notify', {
      title: `${m.name} is now a ${rank[1]} ${STAFF[m.role].name.toLowerCase()}`, body: PERK[m.role], severity: 'good',
      place: { floor: m.floor, x: m.x, z: m.z }, selection: { type: 'staff', id: m.id },
    });
  }

  // ---------------------------------------------------------------- danger

  private inDanger(m: Staff): boolean { return this.ctx.alarm.threat(m) !== null || (m.floor === 'B1' && this.ctx.alarm.vaultRaid); }

  /** Drop everything, get clear, wait it out and go back to work. True while it lasts. */
  private evacuate(m: Staff, mem: StaffMemory, dt: number): boolean {
    const { ctx } = this;
    if (mem.act !== 'shelter') {
      if (!this.inDanger(m)) return false;
      const cage = m.role === 'courier' ? m.targetId : null;
      this.drop(m);
      m.targetId = cage;
      this.relax(m, mem);
      mem.act = 'shelter';
      mem.flight = 'startled';
      m.scared = 'running';
      mem.t = ctx.rng.range(0.1, 0.6);
      m.pose = m.carrying > 0 ? 'pushCart' : 'hit';
      m.task = 'Taking cover';
      return true;
    }
    mem.t -= dt;
    if (mem.flight === 'startled') {
      if (mem.t <= 0 && ctx.budget > 0) this.takeCover(m, mem);
      return true;
    }
    const cart = m.carrying > 0;
    if (mem.flight === 'running') {
      m.pose = cart ? 'pushCart' : 'run';
      if (!this.move(m, dt, cart ? 2.3 : RUN)) return true;
      mem.flight = 'hiding';
      m.scared = 'hiding';
      mem.t = 3 + 3 * ctx.rng.next();
    }
    m.pose = cart ? 'pushCart' : 'sneak';
    m.task = cart ? `Guarding ${money(m.carrying)} until it is safe` : 'Sheltering until it is safe';
    if (mem.t > 0) return true;
    if (this.inDanger(m) || ctx.alarm.floorHazard(m.floor)) {
      mem.t = 2;
      if (ctx.budget > 0 && (m.floor === 'B1' || ctx.alarm.threat(m, 0.5))) this.takeCover(m, mem);
      return true;
    }
    ctx.unclaim(m.id);
    ctx.alarm.leaveHideout(m.id);
    delete m.scared;
    this.relax(m, mem);
    m.task = 'Back to work';
    if (cart) this.toVault(m, mem);
    return true;
  }

  private takeCover(m: Staff, mem: StaffMemory): void {
    const { ctx } = this;
    mem.flight = 'running';
    m.scared = 'running';
    m.task = 'Running for cover';
    if (m.floor === 'B1' && !ctx.alarm.floorHazard('1F')) {
      const lift = SHAFTS.find((s) => s.id === 'service' && s.floor === '1F')!;
      const at = cellToWorld('1F', lift.access.cx - 2, lift.access.cz + 1);
      if (ctx.alarm.dash(m, ctx.stand(m.id, '1F', at.x, at.z, 'staff'), 'staff')) return;
    }
    if (!ctx.alarm.threat(m)) return;
    if (!ctx.alarm.escape(m, 'staff')) m.task = 'Pinned down';
  }

  private move(m: Staff, dt: number, speed = SPEED): boolean {
    return this.ctx.game.nav.follow(m, speed * (0.9 + 0.2 * m.energy), dt);
  }

  /** Walk to a place, retrying later when it cannot be reached. */
  private send(m: Staff, mem: StaffMemory, to: Place): boolean {
    mem.goal = to;
    if (this.ctx.walk(m, to, 'staff')) return true;
    mem.goal = null;
    mem.t = 3;
    return false;
  }

  private near(m: Staff, to: Place, reach = 0.4): boolean { return m.floor === to.floor && Math.hypot(m.x - to.x, m.z - to.z) <= reach; }

  // ---------------------------------------------------------------- breaks

  private mayRest(m: Staff, mem: StaffMemory): boolean {
    const { ctx } = this;
    if (m.carrying > 0 || mem.job) return false;
    const post = mem.at === null ? undefined : ctx.buildings.get(mem.at);
    if (post && isGame(post.kind) && post.round.phase !== 'idle') return false;
    if (post?.kind === 'cashier') { const i = post.crew.indexOf(m.id); if (i >= 0 && post.seats[i] !== null) return false; }
    if (m.energy < 0.06) return true;
    let team = 0;
    let resting = 0;
    for (const o of ctx.staff.values()) if (o.role === m.role) { team++; if (ctx.sm.get(o.id)?.act === 'break') resting++; }
    return resting < Math.max(1, Math.floor(team * 0.2));
  }

  private startBreak(m: Staff, mem: StaffMemory): void {
    for (const b of this.ctx.state.buildings) { const i = b.crew.indexOf(m.id); if (i >= 0) b.crew[i] = null; }
    this.drop(m);
    mem.act = 'break';
    m.task = 'Heading for a break';
    const lift = SHAFTS.find((s) => s.id === 'service' && s.floor === m.floor)!;
    const at = cellToWorld(m.floor, lift.access.cx + 3, lift.access.cz + 1);
    if (!this.send(m, mem, this.ctx.stand(m.id, m.floor, at.x, at.z, 'staff'))) m.path = [];
  }

  private rest(m: Staff, mem: StaffMemory, dt: number): void {
    if (!this.move(m, dt)) { m.pose = 'walk'; return; }
    m.pose = 'idle';
    m.task = 'On a break';
    m.energy = Math.min(1, m.energy + RECOVERY * dt);
    if (m.energy < 0.98) return;
    this.ctx.unclaim(m.id);
    this.relax(m, mem);
    m.task = 'Back on shift';
  }

  // ---------------------------------------------------------------- posts

  private slotOf(m: Staff): { b: Building; i: number } | null {
    for (const b of this.ctx.state.buildings) { const i = b.crew.indexOf(m.id); if (i >= 0) return { b, i }; }
    return null;
  }

  private slotsFor(b: Building, role: StaffRole): number[] {
    const out: number[] = [];
    CATALOG[b.kind].crew.forEach((c, i) => { if (c.role === role) out.push(i); });
    return out;
  }

  /** How much a building needs a (further) crew member. */
  private need(b: Building, slot: number): number {
    const waiting = b.seats.reduce<number>((n, s) => n + (s === null ? 0 : 1), 0) + (this.ctx.queues.get(b.id)?.length ?? 0);
    if (b.kind === 'cashier') return (slot === 0 ? 4 : 0.5) + waiting * 0.5;
    if (b.status !== 'ok' && b.status !== 'unpowered') return 0.1;
    let used = 0;
    let seats = 0;
    for (const o of this.ctx.state.buildings) {
      if (o.kind !== b.kind || o.floor !== b.floor || o.crew[0] === null) continue;
      for (const s of o.seats) { seats++; if (s !== null) used++; }
    }
    return 1 + waiting * 0.6 + (seats ? used / seats : 0.8) + Math.log10(Math.max(10, b.maxBet)) * 0.15;
  }

  /** Fill open crew spots with unpinned dealers and cashiers, neediest first. */
  private allocate(): void {
    const { ctx } = this;
    for (const role of ['dealer', 'cashier'] as const) {
      const free: Staff[] = [];
      const idle: { m: Staff; b: Building; i: number }[] = [];
      for (const m of ctx.staff.values()) {
        if (m.role !== role || m.controller !== 'sim' || ['break', 'shelter'].includes(ctx.sm.get(m.id)?.act ?? '')) continue;
        const post = this.slotOf(m);
        if (m.postId !== null) { this.reclaim(m, post?.b ?? null); continue; }
        if (!post) free.push(m);
        else if (post.b.seats.every((s) => s === null) && !ctx.queues.get(post.b.id)?.length) idle.push({ m, ...post });
      }
      const open: { b: Building; i: number; need: number }[] = [];
      for (const b of ctx.state.buildings) for (const i of this.slotsFor(b, role)) if (b.crew[i] === null) open.push({ b, i, need: this.need(b, i) });
      open.sort((a, b) => b.need - a.need);
      for (const o of open) {
        const c = buildingCentre(o.b);
        let best: Staff | null = null;
        let score = Infinity;
        for (const m of free) {
          const s = (m.floor === o.b.floor ? Math.hypot(m.x - c.x, m.z - c.z) : 40) - (o.b.maxBet > 5_000 ? m.skill * 30 : 0);
          if (s < score) { score = s; best = m; }
        }
        if (best) { free.splice(free.indexOf(best), 1); this.take(best, o.b, o.i); continue; }
        const spare = idle.find((x) => this.need(x.b, x.i) + 0.9 < o.need);
        if (!spare) break;
        idle.splice(idle.indexOf(spare), 1);
        spare.b.crew[spare.i] = null;
        this.take(spare.m, o.b, o.i);
      }
    }
  }

  private take(m: Staff, b: Building, i: number): void {
    b.crew[i] = m.id;
    m.targetId = b.id;
    const mem = this.ctx.sm.get(m.id) ?? this.remember(m);
    mem.at = null;
    mem.act = 'idle';
    mem.t = 0;
  }

  /** A pinned person returns to their building, relieving a stand-in if needed. */
  private reclaim(m: Staff, current: Building | null): void {
    const b = this.ctx.buildings.get(m.postId!);
    if (!b || current?.id === b.id) return;
    const slots = this.slotsFor(b, m.role);
    let i = slots.find((k) => b.crew[k] === null);
    if (i === undefined && b.round.phase === 'idle') {
      i = slots.find((k) => { const o = this.ctx.staff.get(b.crew[k]!); return !o || (o.postId !== b.id && !(b.kind === 'cashier' && b.seats[k] !== null)); });
      const out = i === undefined ? undefined : this.ctx.staff.get(b.crew[i]!);
      if (out) { const om = this.ctx.sm.get(out.id); if (om) { this.drop(out); this.relax(out, om); } }
    }
    if (i === undefined) return;
    if (current) current.crew = current.crew.map((c) => (c === m.id ? null : c));
    this.take(m, b, i);
  }

  private crew(m: Staff, mem: StaffMemory, dt: number): void {
    const { ctx } = this;
    const b = ctx.buildings.get(m.targetId ?? -1) ?? ctx.buildings.get(m.postId ?? -1);
    const i = b ? b.crew.indexOf(m.id) : -1;
    if (!b || i < 0) {
      const post = this.slotOf(m);
      if (post) { m.targetId = post.b.id; mem.at = null; mem.act = 'idle'; return; }
      mem.at = null;
      m.targetId = null;
      m.task = m.role === 'dealer' ? 'Waiting for a table to open' : 'Waiting for a free window';
      this.loiter(m, mem, dt);
      return;
    }
    m.targetId = b.id;
    const spot = spotToWorld(b, CATALOG[b.kind].crew[i].spot);
    if (mem.at === b.id && this.near(m, spot, 0.05)) {
      m.heading = spot.heading;
      const name = CATALOG[b.kind].name;
      if (m.role === 'cashier') {
        const served = b.seats[i] !== null && ctx.patrons.get(b.seats[i]!)?.state === 'cashing';
        m.pose = served ? 'serve' : 'idle';
        m.task = served ? 'Paying out a guest' : `Window ${i + 1} open`;
      } else {
        const live = b.round.phase !== 'idle';
        m.pose = live ? 'deal' : 'idle';
        m.task = live ? `Dealing at the ${name}` : !ctx.powered(b.floor) ? 'Holding the chips until the lights return' : b.status === 'ok' ? `Waiting for players at the ${name}` : 'Table is out of service';
      }
      return;
    }
    mem.at = null;
    if (mem.act !== 'goto' || !mem.goal || !this.near({ ...m, ...mem.goal }, spot, 0.05)) {
      if (mem.t > 0) return;
      ctx.unclaim(m.id);
      if (!this.send(m, mem, spot)) { m.task = 'Cannot reach the post'; return; }
      mem.act = 'goto';
      m.task = `Walking to the ${CATALOG[b.kind].name}`;
    }
    m.pose = 'walk';
    if (!this.move(m, dt)) return;
    Object.assign(m, { x: spot.x, z: spot.z, heading: spot.heading, pose: 'idle' });
    mem.at = b.id;
    mem.act = 'post';
    mem.goal = null;
  }

  /** Stand out of the way near the service elevator or a given building. */
  private loiter(m: Staff, mem: StaffMemory, dt: number, by?: Building): void {
    if (mem.act !== 'return') {
      if (mem.t > 0) return;
      mem.act = 'return';
      const lift = SHAFTS.find((s) => s.id === 'service' && s.floor === m.floor)!;
      const c = by ? buildingCentre(by) : cellToWorld(m.floor, lift.access.cx - 3, lift.access.cz + 1);
      if (!this.send(m, mem, this.ctx.stand(m.id, c.floor, c.x, c.z, 'staff'))) m.path = [];
    }
    const there = this.move(m, dt);
    m.pose = there ? 'idle' : 'walk';
    if (there && by) facing(m, buildingCentre(by));
  }

  // ---------------------------------------------------------------- waitresses

  private orderable(p: Patron): boolean {
    return p.seat !== null && p.thirst > THIRSTY && p.state !== 'walking' && p.state !== 'cashing' && p.state !== 'escorted' && this.ctx.pm.get(p.id)?.waiter === null;
  }

  private waitress(m: Staff, mem: StaffMemory, dt: number): void {
    const { ctx } = this;
    if (mem.stage === 0) {
      if (mem.t <= 0) {
        mem.t = 1.2;
        if (this.takeOrders(m, mem)) return;
      }
      m.task = ctx.state.buildings.some((b) => b.kind === 'bar') ? 'Watching for empty glasses' : 'No bar to serve from';
      const pinned = ctx.buildings.get(m.postId ?? -1);
      const by = pinned?.kind === 'bar' ? pinned : this.barFor(m, pinned?.floor ?? m.floor);
      if (mem.act !== 'return') { const t = mem.t; mem.t = 0; this.loiter(m, mem, dt, by ?? undefined); mem.t = t; } else this.loiter(m, mem, dt, by ?? undefined);
      return;
    }
    if (mem.stage === 1) {
      m.pose = 'walk';
      if (!this.move(m, dt)) return;
      mem.stage = 2;
      mem.t = 2.6 - m.skill;
    }
    if (mem.stage === 2) {
      m.pose = 'serve';
      const bar = ctx.buildings.get(mem.bar ?? -1);
      if (bar) facing(m, buildingCentre(bar));
      m.task = 'Loading a tray at the bar';
      if (mem.t > 0) return;
      m.carrying = mem.orders.length;
      if (!this.nextOrder(m, mem)) return;
      mem.stage = 3;
    }
    if (mem.stage === 3) {
      m.pose = 'carryTray';
      const p = ctx.patrons.get(mem.orders[0]);
      if (!p || p.seat === null || ctx.pm.get(p.id)?.waiter !== m.id) { this.closeOrder(m, mem); return; }
      if (!this.move(m, dt, SPEED * 0.9)) return;
      facing(m, p);
      mem.stage = 4;
      mem.t = 1.1 - 0.4 * m.skill;
      return;
    }
    if (mem.t > 0) return;
    const p = ctx.patrons.get(mem.orders[0]);
    const table = p && p.seat !== null ? ctx.buildings.get(p.targetId ?? -1) : undefined;
    if (p && table && ctx.pm.get(p.id)?.waiter === m.id) this.patrons.serve(p, table.compDrinks, table, ctx.buildings.get(mem.bar ?? -1));
    this.closeOrder(m, mem);
  }

  private barFor(m: Staff, floor: FloorId): Building | null {
    let best: Building | null = null;
    let near = Infinity;
    for (const b of this.ctx.state.buildings) {
      if (b.kind !== 'bar') continue;
      const c = buildingCentre(b);
      const d = (b.floor === floor ? 0 : 60) + (b.id === m.postId ? -100 : 0) + (m.floor === b.floor ? Math.hypot(c.x - m.x, c.z - m.z) : 0);
      if (d < near) { near = d; best = b; }
    }
    return best;
  }

  private takeOrders(m: Staff, mem: StaffMemory): boolean {
    const { ctx } = this;
    const pinned = ctx.buildings.get(m.postId ?? -1);
    let first: Patron | null = null;
    let top = 0;
    for (const p of ctx.patrons.values()) {
      if (!this.orderable(p)) continue;
      const at = ctx.buildings.get(p.targetId!);
      if (!at || at.kind === 'bar' || ctx.alarm.unsafe.has(at.id)) continue;
      if (pinned && (pinned.kind === 'bar' ? pinned.floor !== p.floor : pinned.id !== at.id)) continue;
      const value = p.thirst + (p.tier === 'whale' ? 0.5 : 0) + (at.compDrinks ? 0.15 : 0) - (p.floor === m.floor ? 0 : 0.45);
      if (value > top) { top = value; first = p; }
    }
    if (!first) return false;
    const bar = pinned?.kind === 'bar' ? pinned : this.barFor(m, first.floor);
    if (!bar) return false;
    const lead = first;
    const group = [...ctx.patrons.values()]
      .filter((p) => p !== lead && p.floor === lead.floor && this.orderable(p) && ctx.buildings.get(p.targetId!)?.kind !== 'bar' && (!pinned || pinned.kind === 'bar' || p.targetId === pinned.id))
      .map((p) => ({ p, d: Math.hypot(p.x - lead.x, p.z - lead.z) })).filter((o) => o.d < 9).sort((a, b) => a.d - b.d).slice(0, tray(m.skill) - 1);
    const c = buildingCentre(bar);
    const spot = ctx.stand(m.id, bar.floor, c.x + (m.x > c.x ? 3 : -3), c.z, 'staff');
    if (!this.send(m, mem, spot)) return false;
    mem.orders = [lead.id, ...group.map((o) => o.p.id)];
    for (const id of mem.orders) ctx.pm.get(id)!.waiter = m.id;
    mem.bar = bar.id;
    mem.act = 'goto';
    mem.stage = 1;
    m.targetId = lead.targetId;
    m.task = `Taking ${mem.orders.length} order${mem.orders.length > 1 ? 's' : ''} to the bar`;
    return true;
  }

  private nextOrder(m: Staff, mem: StaffMemory): boolean {
    const { ctx } = this;
    while (mem.orders.length) {
      const p = ctx.patrons.get(mem.orders[0]);
      const b = p && p.seat !== null ? ctx.buildings.get(p.targetId ?? -1) : undefined;
      if (p && b && ctx.pm.get(p.id)?.waiter === m.id) {
        const s = seatPlace(b, p.seat!);
        const back = { floor: s.floor, x: s.x - Math.sin(s.heading) * 1.05, z: s.z - Math.cos(s.heading) * 1.05 };
        if (this.send(m, mem, ctx.stand(m.id, back.floor, back.x, back.z, 'staff'))) {
          m.targetId = b.id;
          m.task = `Bringing a drink to ${p.name}`;
          mem.stage = 3;
          return true;
        }
      }
      this.forget(m, mem);
    }
    this.drop(m);
    this.relax(m, mem);
    return false;
  }

  private forget(m: Staff, mem: StaffMemory): void {
    const pm = this.ctx.pm.get(mem.orders.shift()!);
    if (pm?.waiter === m.id) pm.waiter = null;
    m.carrying = Math.max(0, m.carrying - 1);
  }

  private closeOrder(m: Staff, mem: StaffMemory): void { this.forget(m, mem); this.nextOrder(m, mem); }

  // ---------------------------------------------------------------- pit bosses

  private pitBoss(m: Staff, mem: StaffMemory, dt: number): void {
    const { ctx } = this;
    const b = ctx.buildings.get(m.targetId ?? -1);
    if (mem.act === 'work' && b) {
      m.pose = 'idle';
      facing(m, buildingCentre(b));
      this.learn(m, dt * 0.0002);
      if (Math.floor(mem.t) !== Math.floor(mem.t + dt)) this.observe(m, b);
      if (mem.t > 0) return;
      mem.act = 'idle';
    }
    if (mem.act === 'goto' && b) {
      m.pose = 'walk';
      if (!this.move(m, dt, SPEED * 0.8)) return;
      mem.act = 'work';
      mem.t = 9 + ctx.rng.next() * 8;
      m.task = `Watching the ${CATALOG[b.kind].name}`;
      return;
    }
    if (mem.t > 0) return;
    const next = this.patrolTarget(m, b);
    if (!next) { m.targetId = null; m.task = 'No tables to watch'; this.loiter(m, mem, dt); return; }
    const c = buildingCentre(next);
    if (!this.send(m, mem, ctx.stand(m.id, next.floor, c.x, c.z, 'staff', 2))) return;
    m.targetId = next.id;
    mem.act = 'goto';
    m.task = `Walking over to the ${CATALOG[next.kind].name}`;
  }

  /** Busy, rich and suspicious tables first. Pinned bosses stay in their zone. */
  private patrolTarget(m: Staff, last: Building | undefined): Building | null {
    const { ctx } = this;
    const zone = ctx.buildings.get(m.postId ?? -1);
    const zc = zone && buildingCentre(zone);
    let best: Building | null = null;
    let top = -Infinity;
    for (const b of ctx.state.buildings) {
      if (!isGame(b.kind) || ctx.alarm.unsafe.has(b.id)) continue;
      const c = buildingCentre(b);
      if (zone && zc && (b.floor !== zone.floor || Math.hypot(c.x - zc.x, c.z - zc.z) > 10)) continue;
      let score = (b.floor === m.floor ? -Math.hypot(c.x - m.x, c.z - m.z) / 20 : -1.6) + ctx.rng.next() * 0.8 - (b === last ? 3 : 0) + (b.kind === 'slots' ? 0 : 0.5);
      for (const id of b.seats) { const p = ctx.patrons.get(id ?? -1); if (p) score += 0.15 + p.suspicion * 1.5; }
      for (const o of ctx.staff.values()) if (o.role === 'pitBoss' && o !== m && o.targetId === b.id) score -= 2;
      if (score > top) { top = score; best = b; }
    }
    return best;
  }

  private observe(m: Staff, near: Building): void {
    const { ctx } = this;
    const c = buildingCentre(near);
    for (const p of ctx.patrons.values()) {
      if (p.floor !== m.floor || p.state !== 'playing' || Math.hypot(p.x - c.x, p.z - c.z) > 6.5) continue;
      const mem = ctx.pm.get(p.id)!;
      p.mood = clamp01(p.mood + 0.002);
      if (p.mood < 0.36 && !mem.soothed && p.tier !== 'cheater' && ctx.rng.chance(0.25 * m.skill)) {
        mem.soothed = true;
        p.mood = clamp01(p.mood + 0.08 + 0.12 * m.skill);
        p.thought = `${firstName(m.name)} came over and put things right.`;
      }
      if (p.suspicion < 0.42 || mem.flagged || !ctx.rng.chance(0.05 + 0.15 * m.skill)) continue;
      mem.flagged = true;
      mem.tell = Math.min(0.4, mem.tell + 0.12 + 0.12 * m.skill);
      p.suspicion = clamp01(p.suspicion + 0.12);
      const at = ctx.buildings.get(p.targetId ?? -1);
      ctx.game.bus.emit('notify', {
        title: `${m.name} flagged a winning streak`, body: `${p.name} is up ${money(Math.max(0, p.bankroll - p.startBankroll))} at the ${at ? CATALOG[at.kind].name : 'tables'}.`,
        severity: 'warn', place: { floor: p.floor, x: p.x, z: p.z }, selection: { type: 'patron', id: p.id },
      });
    }
  }

  // ---------------------------------------------------------------- couriers

  private cageSide(b: Building): Place { return spotToWorld(b, { x: CATALOG[b.kind].w / 2 + 0.6, z: 0.4, face: 0 }); }

  private toVault(m: Staff, mem: StaffMemory): void {
    const room = LANDMARKS.vaultRoom;
    const d = LANDMARKS.vaultDoor.cells[0];
    const at = cellToWorld('B1', room.x1 - 1, d.cz);
    if (!this.send(m, mem, this.ctx.stand(m.id, 'B1', at.x, at.z, 'staff'))) { mem.stage = 2; return; }
    mem.stage = 3;
    m.task = `Wheeling ${money(m.carrying)} to the vault`;
  }

  private courier(m: Staff, mem: StaffMemory, dt: number): void {
    const { ctx } = this;
    const e = ctx.state.economy;
    const danger = ctx.state.security.lockdown || ['breach', 'looting', 'escape'].includes(ctx.state.security.heist.stage);
    if (mem.stage === 0) {
      const room = vaultCapacity(ctx.state) - e.vault;
      const cages = ctx.state.buildings.filter((b) => b.kind === 'cashier');
      const cage = cages.find((b) => b.id === m.postId) ?? cages.find((b) => b.floor === m.floor) ?? cages[0];
      let pending = 0;
      for (const o of ctx.staff.values()) if (o.role === 'courier' && o !== m) pending += (ctx.sm.get(o.id)?.stage ?? 0) === 1 ? 120_000 : 0;
      if (mem.t <= 0 && !danger && cage && room > 1_000 && e.cageCash - pending >= 12_000) {
        const at = this.cageSide(cage);
        if (this.send(m, mem, ctx.stand(m.id, at.floor, at.x, at.z, 'staff'))) { mem.stage = 1; mem.act = 'goto'; m.targetId = cage.id; m.task = 'Collecting from the cage'; return; }
      }
      m.targetId = null;
      m.task = !cage ? 'No cage to collect from' : room <= 1_000 ? 'Vault is full' : danger ? 'Holding the cart until it is safe' : 'Waiting for the cage to fill';
      this.loiter(m, mem, dt, cage);
      return;
    }
    if (mem.stage === 1) {
      m.pose = 'walk';
      if (!this.move(m, dt)) return;
      mem.stage = 2;
      mem.t = 4 - 1.5 * m.skill;
      return;
    }
    if (mem.stage === 2) {
      m.pose = 'serve';
      if (mem.t > 0) return;
      if (m.carrying <= 0) {
        const load = Math.floor(Math.min(e.cageCash, 90_000 + 90_000 * m.skill));
        if (load <= 0) { this.drop(m); this.relax(m, mem); return; }
        e.cageCash -= load;
        m.carrying = load;
      }
      this.toVault(m, mem);
      return;
    }
    if (mem.stage === 3) {
      if (danger && m.floor !== 'B1') { m.pose = 'pushCart'; m.task = 'Holding the cart until it is safe'; return; }
      m.task = `Wheeling ${money(m.carrying)} to the vault`;
      m.pose = 'pushCart';
      if (!this.move(m, dt, 1.45)) return;
      mem.stage = 4;
      mem.t = 5 - 2 * m.skill;
      return;
    }
    if (mem.stage === 4) {
      m.pose = 'serve';
      m.task = 'Racking banknotes';
      if (mem.t > 0) return;
      const amount = Math.max(0, Math.min(m.carrying, vaultCapacity(ctx.state) - e.vault));
      e.vault += amount;
      m.carrying -= amount;
      if (amount > 0) ctx.game.bus.emit('vaultDeposit', { amount });
      if (m.carrying > 0) ctx.game.bus.emit('notify', { title: 'Vault is full', body: 'Upgrade the cash racks or move money to the operating account.', severity: 'warn', place: { floor: 'B1', x: m.x, z: m.z } });
      mem.stage = 5;
      mem.t = 0;
      const lift = SHAFTS.find((s) => s.id === 'service' && s.floor === '1F')!;
      const cage = ctx.buildings.get(m.targetId ?? -1);
      this.send(m, mem, cage ? this.cageSide(cage) : cellToWorld('1F', lift.access.cx, lift.access.cz + 1));
      m.task = m.carrying > 0 ? 'Returning what did not fit' : 'Heading back upstairs';
      return;
    }
    m.pose = m.carrying > 0 ? 'pushCart' : 'walk';
    if (!this.move(m, dt)) return;
    e.cageCash += m.carrying;
    m.carrying = 0;
    this.drop(m);
    this.relax(m, mem);
  }

  // ---------------------------------------------------------------- technicians

  private findJob(m: Staff): { key: string; at: Place; task: string; b?: Building } | null {
    const { ctx } = this;
    const c = LANDMARKS.powerJunction.cells[0];
    const box = cellToWorld('B1', c.cx, c.cz);
    if (FLOORS.some((f) => !ctx.powered(f)) && !ctx.jobs.has(JUNCTION) && !ctx.alarm.vaultRaid && !ctx.alarm.threat(box)) {
      return { key: JUNCTION, at: box, task: 'Running to the power junction' };
    }
    let best: Building | null = null;
    let top = 0;
    for (const b of ctx.state.buildings) {
      if (ctx.jobs.has(`b${b.id}`)) continue;
      const broken = b.status === 'sabotaged' ? 6 : b.status === 'jammed' ? 5 : 0;
      const worn = !broken && isGame(b.kind) && b.condition < 0.62 ? 1 + (0.62 - b.condition) * 3 : 0;
      if (!broken && !worn) continue;
      const c = buildingCentre(b);
      if ((b.floor === 'B1' && ctx.alarm.vaultRaid) || ctx.alarm.threat(c)) continue;
      const d = b.floor === m.floor ? Math.hypot(c.x - m.x, c.z - m.z) / 30 : 1.2;
      const score = broken + worn - Math.min(0.95, d * 0.5) + (m.postId === b.id ? 4 : 0);
      if (score > top) { top = score; best = b; }
    }
    if (!best) return null;
    const def = CATALOG[best.kind];
    const at = def.overhead ? buildingCentre(best) : spotToWorld(best, { x: def.w / 2 + 0.5, z: 0, face: 0 });
    return { key: `b${best.id}`, at, b: best, task: best.status === 'ok' ? `Servicing the ${def.name}` : `On the way to fix the ${def.name}` };
  }

  private technician(m: Staff, mem: StaffMemory, dt: number): void {
    const { ctx } = this;
    if (mem.stage === 0) {
      if (mem.t <= 0) {
        mem.t = 0.8;
        const job = this.findJob(m);
        if (job && this.send(m, mem, ctx.stand(m.id, job.at.floor, job.at.x, job.at.z, 'staff'))) {
          mem.job = job.key;
          ctx.jobs.set(job.key, m.id);
          mem.act = 'goto';
          mem.stage = 1;
          m.targetId = job.b?.id ?? null;
          m.task = job.task;
          return;
        }
      }
      m.task = 'Ready for a call-out';
      if (mem.act !== 'return') mem.t = Math.min(mem.t, 0);
      this.loiter(m, mem, dt);
      return;
    }
    const b = ctx.buildings.get(m.targetId ?? -1);
    const fixed = mem.job === JUNCTION ? FLOORS.every((f) => ctx.powered(f)) : !b;
    if (fixed) { this.drop(m); this.relax(m, mem); return; }
    if (mem.stage === 1) {
      const urgent = mem.job === JUNCTION || b?.status !== 'ok';
      m.pose = urgent ? 'run' : 'walk';
      if (!this.move(m, dt, urgent ? SPEED * 1.5 : SPEED)) return;
      mem.stage = 2;
      mem.t = (mem.job === JUNCTION ? 14 : b?.status === 'ok' ? 7 : 12) * (1.35 - 0.7 * m.skill);
      mem.act = 'work';
    }
    m.pose = 'repair';
    if (b) facing(m, buildingCentre(b)); else facing(m, cellToWorld('B1', LANDMARKS.powerJunction.cells[0].cx, LANDMARKS.powerJunction.cells[0].cz - 1));
    m.task = mem.job === JUNCTION ? 'Resetting the breakers' : `Repairing the ${b ? CATALOG[b.kind].name : ''}`;
    if (mem.t > 0) return;
    if (mem.job === JUNCTION) {
      for (const floor of FLOORS) if (!ctx.powered(floor)) { ctx.state.security.power[floor] = true; ctx.game.bus.emit('power', { floor, on: true }); }
      ctx.game.charge('repairs', 1_500);
    } else if (b) {
      ctx.game.charge('repairs', Math.round(CATALOG[b.kind].cost * (b.status === 'ok' ? 0.006 : 0.015)));
      b.condition = 1;
      if (b.status === 'jammed' || b.status === 'sabotaged') ctx.game.setStatus(b, ctx.powered(b.floor) ? 'ok' : isGame(b.kind) ? 'unpowered' : 'ok');
    }
    this.drop(m);
    this.relax(m, mem);
  }
}
