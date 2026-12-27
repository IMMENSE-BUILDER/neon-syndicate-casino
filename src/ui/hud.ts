import { cellToWorld, LANDMARKS, worldToCell } from '../core/floors';
import type { Game } from '../core/game';
import { buildingCentre } from '../core/grid';
import type { Place, Selection, System } from '../core/types';
import type { ViewContext } from '../engine/view';
import type { MetaSystem } from '../meta';
import { CasinoAudio } from '../meta/audio';
import { loadPrefs, storePrefs, type Prefs } from './prefs';

export interface SecuritySystem extends System {
  dispatch(alertId: number): boolean;
  dispatchTo(patronId: number): boolean;
  dismiss(alertId: number): void;
  setLockdown(on: boolean): boolean;
  rally(place: Place | null): void;
}

export type SidePanel = 'staff' | 'log' | null;
export type ReportTab = 'overview' | 'ledger' | 'bank' | 'wings' | 'rating' | 'events';
export interface Widget { el: HTMLElement; tick(): void }

/** Shared services and open/closed state for the HUD widgets. */
export class Hud {
  readonly game: Game;
  readonly audio: CasinoAudio;
  readonly prefs: Prefs = loadPrefs();
  panel: SidePanel = null;
  category: string | null = null;
  /** Alert shown in the CCTV card. */
  alertId: number | null = null;
  dirty = true;
  /** Set by the modal layer. */
  openReport: (tab: ReportTab) => void = () => {};
  openSettings: () => void = () => {};
  startGuide: () => void = () => {};
  toast: (text: string) => void = () => {};
  modalOpen = false;
  /** Speed to return to after a pause. */
  lastSpeed: 1 | 2 | 3 = 1;

  constructor(readonly ctx: ViewContext) {
    this.game = ctx.game;
    this.audio = new CasinoAudio(ctx.game, ctx.rig, this.prefs.audio);
  }

  get security(): SecuritySystem | undefined { return this.game.system<SecuritySystem>('security'); }
  get meta(): MetaSystem | undefined { return this.game.system<MetaSystem>('meta'); }

  refresh(): void { this.dirty = true; }

  savePrefs(): void {
    storePrefs(this.prefs);
    this.audio.configure(this.prefs.audio);
    this.ctx.stage.bloom.enabled = this.prefs.glow;
    this.refresh();
  }

  setPanel(p: SidePanel): void { this.panel = this.panel === p ? null : p; this.refresh(); }

  setSpeed(v: 0 | 1 | 2 | 3): void {
    if (v) this.lastSpeed = v;
    this.game.state.speed = v;
    this.refresh();
  }

  toggleLockdown(): void {
    const { security: s } = this.game.state;
    if (s.lockdownCooldown > 0) { this.toast(`Lockdown ready in ${Math.ceil(s.lockdownCooldown)}s`); return; }
    if (!this.security?.setLockdown(!s.lockdown)) this.toast('Lockdown is not available right now');
    this.refresh();
  }

  toggleRally(): void {
    const { ui, state } = this.game;
    if (state.security.rally) { this.security?.rally(null); ui.rallyMode = false; }
    else {
      ui.rallyMode = !ui.rallyMode;
      if (ui.rallyMode) this.game.setBuildTool(null);
    }
    this.refresh();
  }

  /** Move the camera to something and select it. */
  goTo(selection: Selection, place?: Place): void {
    let at = place;
    if (selection?.type === 'building') { const b = this.game.building(selection.id); if (b) at = buildingCentre(b); }
    else if (selection) { const a = this.game.agent(selection.id); if (a) at = a; }
    if (at) this.game.focus(at.floor, at.x, at.z);
    if (selection && (selection.type === 'building' ? this.game.building(selection.id) : this.game.agent(selection.id))) this.game.select(selection);
    this.refresh();
  }

  showAlert(id: number): void {
    const a = this.game.state.security.alerts.find((x) => x.id === id);
    if (!a) return;
    this.alertId = id;
    this.game.select(null);
    const p = this.game.agent(a.patronId);
    if (p) this.game.focus(p.floor, p.x, p.z);
    else if (a.buildingId !== null) { const b = this.game.building(a.buildingId); if (b) { const c = buildingCentre(b); this.game.focus(c.floor, c.x, c.z); } }
    this.refresh();
  }

  /** Follow the raiders if they can be seen, otherwise show the vault door. */
  goToRaid(): void {
    const i = this.game.state.intruders.find((x) => !x.disguised && x.hp > 0);
    if (i) this.game.focus(i.floor, i.x, i.z); else this.goToVault();
  }

  goToVault(): void {
    const c = LANDMARKS.vaultDoor.cells[0];
    const p = cellToWorld('B1', c.cx + 4, c.cz);
    this.game.focus('B1', p.x, p.z);
  }
}

/** Grid reference such as "1F-C4", in 8 m sectors. */
export const sector = (p: Place): string => {
  const c = worldToCell(p.floor, p.x, p.z);
  return `${p.floor}-${String.fromCharCode(65 + Math.max(0, Math.floor(c.cz / 8)))}${Math.max(0, Math.floor(c.cx / 8)) + 1}`;
};
