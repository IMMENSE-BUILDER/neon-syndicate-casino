import { CATALOG } from '../core/catalog';
import { WINGS } from '../core/floors';
import { buildingCentre } from '../core/grid';
import type { GameEvents, Place, Selection, Severity } from '../core/types';
import { EVENT_INFO } from '../meta/events';
import { clock, h, icon, setAttr, setText, short, signed } from './dom';
import type { Hud, ReportTab, Widget } from './hud';
import type { IconName } from './icons';

export interface FeedItem { id: number; key: string; title: string; body: string; severity: Severity; icon: IconName; stamp: string; born: number; count: number; place?: Place; selection?: Selection; alertId?: number; report?: ReportTab }
type Draft = Omit<FeedItem, 'id' | 'stamp' | 'born' | 'count' | 'body'> & { body?: string };

const LIFETIME: Record<Severity, number> = { info: 14, good: 18, warn: 40, danger: 60 };
const MAX_VISIBLE = 5;
const LOG_SIZE = 60;
/** Two reports of one incident within this window become one entry. */
const MERGE_SECONDS = 3;

/** Collects events into a short live list and a longer log. */
export class FeedStore {
  live: FeedItem[] = [];
  log: FeedItem[] = [];
  private next = 1;
  now = 0;

  push(d: Draft, stamp: string): void {
    const near = (a?: Place, b?: Place): boolean => !!a && !!b && a.floor === b.floor && Math.hypot(a.x - b.x, a.z - b.z) < 2;
    const same = this.log.find((x) => this.now - x.born < MERGE_SECONDS && (x.key === d.key || (d.alertId !== undefined && x.alertId === d.alertId) || (x.severity === d.severity && near(x.place, d.place))));
    if (same) {
      if (same.key === d.key) same.count++;
      same.body ||= d.body ?? '';
      same.selection ??= d.selection;
      same.place ??= d.place;
      same.alertId ??= d.alertId;
      return;
    }
    const item: FeedItem = { ...d, body: d.body ?? '', id: this.next++, stamp, born: this.now, count: 1 };
    this.log.unshift(item);
    this.log.length = Math.min(this.log.length, LOG_SIZE);
    this.live.unshift(item);
  }

  /** `openAlerts` keeps unresolved CCTV entries on screen. */
  tick(now: number, openAlerts: Set<number>): void {
    this.now = now;
    this.live = this.live.filter((x) => (x.alertId !== undefined ? openAlerts.has(x.alertId) : now - x.born < LIFETIME[x.severity]));
    this.live.sort((a, b) => Number(b.alertId !== undefined) - Number(a.alertId !== undefined) || b.id - a.id);
  }
  dismiss(id: number): void { this.live = this.live.filter((x) => x.id !== id); }
}

export function createFeed(hud: Hud): Widget & { log: Widget } {
  const { game } = hud;
  const store = new FeedStore();
  const add = (d: Draft): void => { store.push(d, clock(game.state.minute)); hud.refresh(); };
  const { bus } = game;

  bus.on('notify', (n: GameEvents['notify']) => add({
    key: n.title, title: n.title, body: n.body, severity: n.severity, place: n.place, selection: n.selection, alertId: n.alertId,
    icon: n.alertId !== undefined ? 'camera' : { info: 'bell', good: 'star', warn: 'warn', danger: 'warn' }[n.severity] as IconName,
    report: /overdrawn|receivership/i.test(n.title) ? 'bank' : /^Milestone/.test(n.title) ? 'rating' : undefined,
  }));
  bus.on('jackpot', ({ building, patron, amount }) => add({ key: `jackpot${building.id}`, title: `Jackpot ${short(amount)}`, body: `${patron.name} at ${CATALOG[building.kind].name}`, severity: 'good', icon: 'star', place: buildingCentre(building), selection: { type: 'building', id: building.id } }));
  bus.on('buildingStatus', ({ building: b, from }) => {
    if (b.status === 'jammed' || b.status === 'sabotaged') add({ key: `status${b.id}`, title: `${CATALOG[b.kind].name} ${b.status}`, body: 'Waiting for a technician', severity: b.status === 'sabotaged' ? 'danger' : 'warn', icon: 'wrench', place: buildingCentre(b), selection: { type: 'building', id: b.id } });
    else if (b.status === 'ok' && from !== 'unpowered') add({ key: `status${b.id}`, title: `${CATALOG[b.kind].name} repaired`, severity: 'info', icon: 'check', place: buildingCentre(b), selection: { type: 'building', id: b.id } });
  });
  bus.on('cctvAlert', ({ alert }) => {
    const p = game.agent(alert.patronId);
    add({ key: `alert${alert.id}`, title: alert.reason, body: `${p?.name ?? 'Unknown guest'}, ${Math.round(alert.confidence * 100)}% confidence`, severity: 'warn', icon: 'camera', alertId: alert.id, place: p && { floor: p.floor, x: p.x, z: p.z } });
    if (hud.alertId === null && !game.ui.selection && !game.ui.build) hud.alertId = alert.id;
  });
  bus.on('cheaterCaught', ({ patron, confiscated }) => add({ key: `caught${patron.id}`, title: 'Cheat caught', body: `${patron.name}, ${short(confiscated)} confiscated`, severity: 'good', icon: 'check', place: { floor: patron.floor, x: patron.x, z: patron.z } }));
  bus.on('power', ({ floor, on }) => add({ key: `power${floor}`, title: on ? `Power restored on ${floor}` : `Power lost on ${floor}`, body: on ? '' : 'Games and cameras are down', severity: on ? 'info' : 'danger', icon: 'bolt', place: { floor, x: 0, z: 0 } }));
  bus.on('heistStage', ({ stage }) => {
    const text = { recon: ['Suspicious crew sighted', 'Disguised strangers are probing the building', 'warn'], breach: ['Vault breach', 'Armed intruders are inside', 'danger'], looting: ['Vault is being looted', 'Stop them before they reach an exit', 'danger'], escape: ['Crew is escaping', 'They are carrying your cash', 'danger'] } as const;
    if (stage === 'none') return;
    const [title, body, severity] = text[stage];
    const at = game.state.intruders[0];
    add({ key: `heist${stage}`, title, body, severity, icon: 'mask', place: at && stage !== 'recon' ? { floor: at.floor, x: at.x, z: at.z } : undefined });
    if (stage === 'breach' && hud.prefs.autoFocusBreach) hud.goToVault();
  });
  bus.on('heistEnded', ({ repelled, stolen }) => add({ key: 'heistEnd', title: repelled ? 'Heist repelled' : 'The crew got away', body: stolen > 0 ? `${short(stolen)} lost` : 'Nothing was taken', severity: repelled ? 'good' : 'danger', icon: 'vault' }));
  bus.on('eventStarted', ({ event }) => add({ key: `event${event.id}`, title: EVENT_INFO[event.kind].name, body: EVENT_INFO[event.kind].blurb, severity: event.kind === 'powerSurge' || event.kind === 'tipOff' ? 'warn' : 'good', icon: ({ whaleBus: 'bus', pokerNight: 'cards', powerSurge: 'bolt', tipOff: 'mask' } as const)[event.kind], report: 'events' }));
  bus.on('dayEnded', ({ report }) => add({ key: `day${report.day}`, title: `Day ${report.day} closed`, body: `Net ${signed(report.net)}`, severity: report.net >= 0 ? 'good' : 'warn', icon: 'finances', report: 'overview' }));
  bus.on('wingUnlocked', ({ wing }) => { const w = WINGS.find((x) => x.id === wing); if (w) add({ key: `wing${wing}`, title: `${w.name} opened`, body: 'Ready to build', severity: 'good', icon: 'map', place: { floor: w.floor, x: 0, z: 0 } }); });

  const open = (x: FeedItem): void => {
    if (x.alertId !== undefined && game.state.security.alerts.some((a) => a.id === x.alertId)) hud.showAlert(x.alertId);
    else if (x.report) hud.openReport(x.report);
    else hud.goTo(x.selection ?? null, x.place);
  };
  const render = (x: FeedItem): { el: HTMLElement; count: HTMLElement; body: HTMLElement } => {
    const count = h('i');
    const body = h('small');
    const el = h('li', { class: `note ${x.severity}` },
      h('button', { type: 'button', class: 'note-main', onclick: () => open(x) }, icon(x.icon, 17), h('span', {}, h('b', {}, x.title, count), body), h('time', {}, x.stamp)),
      h('button', { type: 'button', class: 'note-x', 'aria-label': `Dismiss: ${x.title}`, onclick: () => { store.dismiss(x.id); hud.refresh(); } }, icon('close', 12)));
    return { el, count, body };
  };
  /** Keep a keyed list in step without disturbing existing rows. */
  const sync = (ul: HTMLElement, map: Map<number, ReturnType<typeof render>>, items: FeedItem[]): void => {
    for (const [id, r] of map) if (!items.some((x) => x.id === id)) { r.el.remove(); map.delete(id); }
    items.forEach((x, i) => {
      let r = map.get(x.id);
      if (!r) map.set(x.id, (r = render(x)));
      if (ul.children[i] !== r.el) ul.insertBefore(r.el, ul.children[i] ?? null);
      setText(r.count, x.count > 1 ? ` x${x.count}` : '');
      setText(r.body, x.body);
    });
  };

  const liveList = h('ul', { class: 'feed', 'aria-label': 'Alerts', 'aria-live': 'polite' });
  const liveRows = new Map<number, ReturnType<typeof render>>();
  const logList = h('ul', { class: 'feed log-list' });
  const logRows = new Map<number, ReturnType<typeof render>>();
  const logEl = h('section', { class: 'side-panel log', 'aria-label': 'Event log', hidden: true },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Event log'), h('button', { type: 'button', class: 'x', 'aria-label': 'Close event log', onclick: () => hud.setPanel(null) }, icon('close', 15))),
    h('div', { class: 'scroll' }, logList));

  return {
    el: liveList,
    tick() {
      store.tick(performance.now() / 1000, new Set(game.state.security.alerts.filter((a) => a.status === 'open' || a.status === 'dispatched').map((a) => a.id)));
      sync(liveList, liveRows, store.live.filter((x) => x.alertId === undefined || x.alertId !== hud.alertId).slice(0, MAX_VISIBLE));
    },
    log: {
      el: logEl,
      tick() {
        const on = hud.panel === 'log';
        setAttr(logEl, 'hidden', !on);
        setAttr(logList, 'data-empty', store.log.length ? null : 'Nothing to report yet');
        if (on) sync(logList, logRows, store.log);
      },
    },
  };
}
