import type { Game } from '../core/game';
import type { System } from '../core/types';
import { Economy } from './economy';
import { EventSchedule } from './events';
import { checkMilestones } from './milestones';
import { clearSave, writeSave } from './save';

export { loadSave } from './save';

const AUTOSAVE_SECONDS = 30;

export class MetaSystem implements System {
  readonly name = 'meta';
  private game!: Game;
  private economy!: Economy;
  private events!: EventSchedule;
  private sinceSave = 0;
  private sinceCheck = 0;
  private saveFailed = false;
  private retired = false;

  init(game: Game): void {
    this.game = game;
    this.economy = new Economy(game);
    this.events = new EventSchedule(game);
    game.bus.on('cheaterCaught', () => { game.state.totals.cheats++; });
    const soon = (): void => { this.sinceSave = Math.max(this.sinceSave, AUTOSAVE_SECONDS - 2); };
    for (const k of ['buildingPlaced', 'buildingRemoved', 'buildingUpgraded', 'staffHired', 'staffFired', 'wingUnlocked', 'vaultUpgraded', 'dayEnded', 'heistEnded'] as const) game.bus.on(k, soon);
  }

  update(dt: number): void {
    this.economy.update(dt);
    this.events.update();
    this.sinceCheck += dt;
    if (this.sinceCheck >= 1) { this.sinceCheck = 0; checkMilestones(this.game); }
    this.sinceSave += dt;
    if (this.sinceSave >= AUTOSAVE_SECONDS) this.save();
  }

  /** Another tab wrote the save, so this one must stop overwriting it. */
  yieldToOtherTab(): void {
    if (this.retired) return;
    this.retired = true;
    this.game.bus.emit('notify', { title: 'Playing in another tab', body: 'This tab no longer saves. Reload it to continue from the latest save.', severity: 'warn' });
  }

  save(): void {
    this.sinceSave = 0;
    if (this.retired) return;
    if (writeSave(this.game.state)) { this.saveFailed = false; this.game.bus.emit('saved', {}); return; }
    if (!this.saveFailed && typeof window !== 'undefined') this.game.bus.emit('notify', { title: 'Autosave failed', body: 'Browser storage is full or blocked.', severity: 'warn' });
    this.saveFailed = true;
  }

  /** Delete the save and stop writing, so a reload starts a new game. */
  abandon(): void { this.retired = true; clearSave(); }

  takeLoan(amount: number): boolean { return this.economy.takeLoan(amount); }
  repayLoan(amount: number): boolean { return this.economy.repayLoan(amount); }
}

export const createMetaSystems = (): System[] => [new MetaSystem()];
