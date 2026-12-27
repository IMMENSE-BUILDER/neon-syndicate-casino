import './style.css';
import { CATEGORIES } from '../core/catalog';
import { FLOORS } from '../core/types';
import type { ViewFactory } from '../engine/view';
import { EVENT_INFO } from '../meta/events';
import { loadProblem, rejectedKept, SAVE_KEY } from '../meta/save';
import { createBanner, createSquad } from './crisis';
import { createCctvCard } from './cctvCard';
import { clock, h, icon, setAttr, setText } from './dom';
import { createDock } from './dock';
import { createFeed } from './feed';
import { createGuide } from './guide';
import { Hud, type Widget } from './hud';
import { createInspector } from './inspector';
import { createMinimap } from './minimap';
import { ModalLayer } from './modal';
import { Reports, starSummary } from './reports';
import { createSettings } from './settings';
import { createStaffPanel } from './staffPanel';
import { createTopbar } from './topbar';

const TICK = 0.2;
/** Keys that operate a focused control and must not also drive the game. */
const CONTROL_KEYS = new Set([' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

function eventChip(hud: Hud): Widget {
  const text = h('span');
  const el = h('button', { type: 'button', class: 'event-chip', onclick: () => hud.openReport('events') }, icon('star', 13), text);
  return {
    el,
    tick() {
      const { events, time, minute } = hud.game.state;
      const active = events.find((e) => e.state === 'active');
      const next = events.filter((e) => e.state === 'scheduled').sort((a, b) => a.startsAt - b.startsAt)[0];
      const e = active ?? next;
      setAttr(el, 'hidden', !e);
      if (!e) return;
      setAttr(el, 'data-on', active ? 'true' : null);
      setText(text, active ? `${EVENT_INFO[e.kind].name} until ${clock(minute + e.endsAt - time)}` : `${EVENT_INFO[e.kind].name} at ${clock(minute + e.startsAt - time)}`);
    },
  };
}

export const createUiViews: ViewFactory = (ctx) => {
  const hud = new Hud(ctx);
  const { game } = hud;
  const root = ctx.hud;
  const modals = new ModalLayer(hud);
  const reports = new Reports(hud, modals);
  createSettings(hud, modals);

  const topbar = createTopbar(hud);
  const dock = createDock(hud);
  const feed = createFeed(hud);
  const inspector = createInspector(hud);
  const cctv = createCctvCard(hud);
  const minimap = createMinimap(hud);
  const chip = eventChip(hud);
  const guide = createGuide(hud);
  const staff = createStaffPanel(hud);
  const squad = createSquad(hud);
  const banner = createBanner(hud);
  const widgets: Widget[] = [topbar, banner, minimap, chip, guide, staff, feed.log, squad, inspector, cctv, feed, dock];

  root.append(topbar.el, banner.el,
    h('div', { class: 'left' }, minimap.el, chip.el, guide.el, staff.el, feed.log.el, squad.el),
    h('div', { class: 'column' }, inspector.el, cctv.el, feed.el),
    dock.el, modals.el);

  const unlock = (): void => hud.audio.unlock();
  addEventListener('pointerdown', unlock, { capture: true });
  addEventListener('keydown', unlock, { capture: true });

  root.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('button');
    if (!btn) return;
    hud.audio.click();
    // Mouse users expect Space to pause next, not to press this button again.
    if (e.detail > 0 && !modals.open) btn.blur();
  });
  root.addEventListener('pointerup', (e) => { if (e.target instanceof HTMLInputElement && !modals.open) e.target.blur(); });
  root.addEventListener('keydown', (e) => {
    if (modals.open || CONTROL_KEYS.has(e.key) || e.target instanceof HTMLSelectElement) { if (e.key !== 'Escape') e.stopPropagation(); }
  });

  addEventListener('keydown', (e) => {
    if (modals.open || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const floor = FLOORS.indexOf(game.ui.floor);
    switch (e.key.toLowerCase()) {
      case 'b': hud.category = hud.category ? null : CATEGORIES[0].id; if (!hud.category) game.setBuildTool(null); break;
      case 'h': hud.setPanel('staff'); break;
      case 'f': hud.openReport('overview'); break;
      case 'o': hud.openReport('rating'); break;
      case 'l': hud.toggleLockdown(); break;
      case 'g': hud.toggleRally(); break;
      case 'm': hud.prefs.audio.muted = !hud.prefs.audio.muted; hud.savePrefs(); hud.toast(hud.prefs.audio.muted ? 'Sound off' : 'Sound on'); break;
      case 'pageup': game.setFloor(FLOORS[Math.min(FLOORS.length - 1, floor + 1)]); break;
      case 'pagedown': game.setFloor(FLOORS[Math.max(0, floor - 1)]); break;
      default: return;
    }
    hud.refresh();
  });
  /** Runs before the game's own Escape handling, so one press closes one thing. */
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || modals.open || game.ui.build || game.ui.rallyMode || game.ui.selection) return;
    if (hud.alertId !== null) hud.alertId = null;
    else if (hud.panel) hud.panel = null;
    else hud.category = null;
    hud.refresh();
  }, { capture: true });

  const saveNow = (): void => hud.meta?.save();
  addEventListener('pagehide', saveNow);
  addEventListener('storage', (e) => { if (e.key === SAVE_KEY || e.key === null) hud.meta?.yieldToOtherTab(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

  for (const k of ['selection', 'floorChanged', 'overlay', 'buildingUpgraded', 'buildingRemoved', 'lockdown'] as const) game.bus.on(k, () => hud.refresh());
  let crowned = game.state.economy.milestones.includes('star-5');

  hud.savePrefs();
  const problem = loadProblem();
  if (problem) game.bus.emit('notify', { title: 'Save could not be read', body: `It was damaged, so a new casino was opened. ${rejectedKept() ? 'The old data is kept in this browser.' : 'Browser storage had no room for a copy of the old data.'}`, severity: 'warn' });
  if (!hud.prefs.guideDone) hud.startGuide();

  let acc = TICK;
  return [{
    name: 'hud',
    update(dt, simDt) {
      hud.audio.update(dt, simDt);
      acc += dt;
      if (acc < TICK && !hud.dirty) return;
      acc = 0;
      hud.dirty = false;
      reports.sample();
      for (const w of widgets) w.tick();
      modals.tick();
      if (!crowned && game.state.economy.milestones.includes('star-5')) {
        crowned = true;
        modals.show({ title: 'Five-Star Syndicate', cls: 'small', body: h('div', { class: 'modal-body crown' }, h('div', { class: 'stars' }, ...Array.from({ length: 5 }, () => icon('star', 34))), h('p', {}, 'The Strip has a new crown. Your casino is the finest in the city, and the night is still young.'), starSummary(hud), h('div', { class: 'btns end' }, h('button', { type: 'button', class: 'gold-btn', onclick: () => modals.close() }, 'Keep playing'))) });
      }
    },
  }];
};
