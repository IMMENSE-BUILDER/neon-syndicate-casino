import type { Game } from '../core/game';
import type { Place, System } from '../core/types';
import { Cctv } from './cctv';
import { Facility, heistHot } from './facility';
import { Guards } from './guards';
import { Heist } from './heist';
import { opsOf, type HeistStyle } from './ops';

/** CCTV, guards, lockdown and heists. Commands are listed in docs/ARCHITECTURE.md. */
export class SecuritySystem implements System {
  readonly name = 'security';
  private game!: Game;
  private facility = new Facility();
  private guards = new Guards();
  private heist = new Heist(this.facility);
  private cctv = new Cctv((i, how) => this.heist.unmask(this.game, i, how));

  init(game: Game): void {
    this.game = game;
    // Saves from before crews had styles.
    const ops = opsOf(game.state);
    ops.smoke ??= [];
    ops.lastStyle ??= null;
    ops.lastRaidAt ??= null;
    if (ops.heist) { ops.heist.style ??= 'assault'; ops.heist.flank ??= null; ops.heist.intel ??= false; ops.heist.bossDown ??= false; }
    this.facility.init(game);
    game.bus.on('eventStarted', ({ event }) => {
      if (event.kind === 'tipOff') this.heist.tipOff(game);
      if (event.kind === 'powerSurge') this.facility.cutPower(game, game.rng.chance(0.75) ? '1F' : '2F', 'A grid surge tripped the breakers.');
    });
  }

  update(dt: number, game: Game): void {
    this.facility.update(dt, game);
    this.cctv.update(dt, game);
    this.heist.update(dt, game);
    this.guards.update(dt, game);
    const s = game.state.security;
    const open = s.alerts.filter((a) => a.status === 'open').length;
    const dark = Object.values(s.power).filter((p) => !p).length;
    const want = heistHot(game) ? 1 : Math.min(0.9, 0.08 + s.heist.threat * 0.25 + open * 0.12 + dark * 0.12 + (s.heist.stage === 'recon' ? 0.35 : 0));
    s.heat += (want - s.heat) * Math.min(1, dt * 0.6);
  }

  /** Send the nearest free guard to an open alert. */
  dispatch(alertId: number): boolean {
    const a = this.game.state.security.alerts.find((x) => x.id === alertId);
    return !!a && a.status === 'open' && this.guards.dispatch(this.game, a.patronId, a.id);
  }

  dispatchTo(patronId: number): boolean {
    const a = this.game.state.security.alerts.find((x) => x.patronId === patronId && x.status === 'open');
    return this.guards.dispatch(this.game, patronId, a?.id ?? null);
  }

  dismiss(alertId: number): void { this.guards.dismiss(this.game, alertId); }
  setLockdown(on: boolean): boolean { return this.facility.setLockdown(on, this.game); }
  rally(place: Place | null): void { this.game.state.security.rally = place; }

  /** Test hook: begin a heist now. */
  startHeist(target?: 'vault' | 'cage', style?: HeistStyle): boolean { return this.heist.start(this.game, target, style); }
}
