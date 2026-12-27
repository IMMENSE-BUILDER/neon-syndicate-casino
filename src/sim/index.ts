import type { Game } from '../core/game';
import type { System } from '../core/types';
import { SimContext } from './context';
import { Fear } from './fear';
import { Patrons } from './patrons';
import { Rounds } from './rounds';
import { StaffOps } from './staff';

/** Patrons, betting rounds and all staff except guards. */
export class SimSystem implements System {
  readonly name = 'sim';
  ctx!: SimContext;
  patrons!: Patrons;
  rounds!: Rounds;
  staff!: StaffOps;

  init(game: Game): void {
    this.ctx = new SimContext(game);
    this.patrons = new Patrons(this.ctx);
    this.rounds = new Rounds(this.ctx, (p, b, bet, net, jackpot) => this.patrons.afterHand(p, b, bet, net, jackpot));
    this.patrons.rounds = this.rounds;
    this.patrons.fear = new Fear(this.ctx, this.patrons);
    this.staff = new StaffOps(this.ctx, this.patrons);
    this.ctx.alarm.wire();
    this.patrons.fear.wire();
    this.ctx.beginStep();
    this.patrons.adopt();
    this.staff.adopt();
    game.bus.on('buildingRemoved', ({ building }) => { this.ctx.invalidate(); this.ctx.buildings.delete(building.id); this.patrons.onSold(building); this.staff.onSold(building); });
    game.bus.on('buildingUpgraded', () => this.ctx.invalidate());
    game.bus.on('staffFired', ({ staff }) => this.staff.onFired(staff));
  }

  update(dt: number): void {
    this.ctx.beginStep();
    this.ctx.alarm.update(dt);
    this.staff.update(dt);
    this.rounds.update(dt);
    this.patrons.update(dt);
  }
}

export const createSimSystems = (): System[] => [new SimSystem()];
