import { CATALOG } from '../core/catalog';
import { cellToWorld, PLANS, worldToCell } from '../core/floors';
import { buildingCentre } from '../core/grid';
import type { NavUser } from '../core/nav';
import { entrancePlace } from '../core/state';
import type { AgentBase, FloorId, Place } from '../core/types';
import type { SimContext } from './context';

interface Hazard { at: Place; radius: number; until: number }

const SHOT = { radius: 20, lasts: 7 };
const BLAST = { radius: 18, lasts: 10 };
const ARMED = { radius: 14, lasts: 1.2 };
/** Seconds for the city to forget about two thirds of a scare. */
const FORGET = 170;

/** Where it is dangerous right now, read from the bus and from armed intruders in view. */
export class Alarm {
  /** 0..1, how much recent trouble keeps new guests away. */
  tension = 0;
  /** Buildings inside a danger area. */
  readonly unsafe = new Set<number>();
  /** An armed crew is loose below ground. */
  vaultRaid = false;
  private hazards: Hazard[] = [];
  private t = 0;

  constructor(private ctx: SimContext) {}

  wire(): void {
    const { bus } = this.ctx.game;
    bus.on('shot', ({ from, to }) => { this.mark(from, SHOT); this.mark(to, SHOT); this.scare(from.floor === 'B1' ? 0.25 : 1); });
    bus.on('explosion', ({ at }) => { this.mark(at, BLAST); this.scare(at.floor === 'B1' ? 0.4 : 1); });
    bus.on('heistEnded', ({ stolen }) => { if (stolen > 0) this.scare(0.7); });
  }

  private scare(level: number): void { this.tension = Math.max(this.tension, level); }

  private mark(at: Place, { radius, lasts }: { radius: number; lasts: number }): void {
    const until = this.ctx.now + lasts;
    const known = this.hazards.find((h) => h.at.floor === at.floor && h.radius === radius && Math.hypot(h.at.x - at.x, h.at.z - at.z) < 3);
    if (known) known.until = until; else this.hazards.push({ at: { floor: at.floor, x: at.x, z: at.z }, radius, until });
  }

  update(dt: number): void {
    this.tension *= Math.exp(-dt / FORGET);
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.4;
    const { state, now } = this.ctx;
    let upstairs = false;
    for (const i of state.intruders) {
      if (i.disguised || i.hp <= 0 || i.job === 'saboteur' || i.pose === 'escorted') continue;
      this.mark(i, ARMED);
      if (i.floor !== 'B1') upstairs = true;
    }
    this.hazards = this.hazards.filter((h) => h.until > now);
    this.vaultRaid = !upstairs && ['breach', 'looting', 'escape'].includes(state.security.heist.stage);
    this.unsafe.clear();
    if (this.hazards.length) for (const b of state.buildings) if (CATALOG[b.kind].seats.length && this.threat(buildingCentre(b))) this.unsafe.add(b.id);
  }

  /** The hazard pressing hardest on a place. `share` narrows each danger area. */
  threat(p: Place, share = 1): Place | null {
    let worst: Place | null = null;
    let depth = 0;
    for (const h of this.hazards) {
      if (h.at.floor !== p.floor) continue;
      const d = 1 - Math.hypot(h.at.x - p.x, h.at.z - p.z) / (h.radius * share);
      if (d > depth) { depth = d; worst = h.at; }
    }
    return worst;
  }

  /** The front doors are safe to use. */
  doorsClear(): boolean { return this.threat(entrancePlace()) === null; }

  private clearance(p: Place): number {
    let d = 30;
    for (const h of this.hazards) if (h.at.floor === p.floor) d = Math.min(d, Math.hypot(h.at.x - p.x, h.at.z - p.z));
    return d;
  }

  /** Does this route run towards the danger rather than away from it? */
  private risky(a: AgentBase): boolean {
    const start = this.clearance(a);
    return a.path.some((p) => p.floor === a.floor && this.clearance(p) < Math.min(9, start * 0.6));
  }

  /** Route an agent to somewhere the danger does not reach. False when staying put is safer. */
  escape(a: AgentBase, user: NavUser, prefer: Place | null = null): Place | null {
    const { ctx } = this;
    const { rng, game } = ctx;
    const options: { at: Place; score: number }[] = prefer ? [{ at: prefer, score: 100 }] : [];
    const { w, d } = PLANS[a.floor];
    // Raiders head for the money, so a cage is a poor place to hide.
    const cages = ctx.state.buildings.filter((b) => b.kind === 'cashier' && b.floor === a.floor).map(buildingCentre);
    for (let i = 0; i < 14; i++) {
      const cx = rng.int(0, w - 1);
      const cz = rng.int(0, d - 1);
      if (!game.nav.walkable(a.floor, cx, cz, user)) continue;
      const at = cellToWorld(a.floor, cx, cz);
      const loot = cages.some((c) => Math.hypot(c.x - at.x, c.z - at.z) < 9) ? 12 : 0;
      options.push({ at, score: this.clearance(at) - 0.45 * Math.hypot(at.x - a.x, at.z - a.z) - loot });
    }
    options.sort((x, y) => y.score - x.score);
    for (const { at } of options.slice(0, 3)) {
      if (at.floor === a.floor && this.clearance(at) < this.clearance(a) + 2) continue;
      const spot = ctx.stand(a.id, at.floor, at.x, at.z, user);
      if (ctx.walk(a, spot, user) && !this.risky(a)) return spot;
    }
    a.path = [];
    const c = worldToCell(a.floor, a.x, a.z);
    if (!game.nav.walkable(a.floor, c.cx, c.cz, user)) ctx.walk(a, ctx.stand(a.id, a.floor, a.x, a.z, user), user);
    return null;
  }

  /** Route straight to a place unless that means running at the danger. */
  dash(a: AgentBase, to: Place, user: NavUser): boolean {
    if (this.threat(to) || !this.ctx.walk(a, to, user)) return false;
    if (!this.risky(a)) return true;
    a.path = [];
    return false;
  }

  floorHazard(floor: FloorId): boolean { return this.hazards.some((h) => h.at.floor === floor); }
}
