import type { CctvAlert, Patron } from '../core/types';
import { buildingCentre } from '../core/grid';
import { CctvFeed } from './cctvFeed';
import { clock, h, icon, isBlocked, percent, setAttr, setBlocked, setFlag, setText } from './dom';
import { sector, type Hud, type Widget } from './hud';

const SHOT_MS = 450;
const LINGER_MS = 5000;

const winRate = (p: Patron): number => {
  const recent = p.history.slice(-12);
  return recent.length ? recent.filter((r) => r.net > 0).length / recent.length : p.hands ? p.wins / p.hands : 0;
};

export function createCctvCard(hud: Hud): Widget {
  const { game } = hud;
  const feed = new CctvFeed(hud.ctx.stage);
  let last = 0;
  let endedAt = 0;
  /** Win rate when each alert was raised, so the card keeps showing what triggered it. */
  const streakAt = new Map<number, number>();
  game.bus.on('cctvAlert', ({ alert }) => { const p = game.agent(alert.patronId); if (p?.type === 'patron') streakAt.set(alert.id, winRate(p)); });
  let shown = 0;
  const line = (label: string): { el: HTMLElement; dt: HTMLElement; dd: HTMLElement } => { const dt = h('dt', {}, label); const dd = h('dd'); return { el: h('div', {}, dt, dd), dt, dd }; };
  const threat = line('Threat detected');
  const streak = line('Suspicious win streak');
  const risk = line('Risk assessment');
  const who = line('Target');
  const view = h('button', { type: 'button', class: 'cam', title: 'Show this guest on the floor', onclick: () => { if (hud.alertId !== null) { const a = current(); if (a) { const p = game.agent(a.patronId); if (p) game.focus(p.floor, p.x, p.z); } } hud.refresh(); } }, feed.canvas, h('span', { class: 'cam-warn' }, icon('warn', 24)));
  const current = (): CctvAlert | undefined => game.state.security.alerts.find((a) => a.id === hud.alertId);
  const openList = (): CctvAlert[] => game.state.security.alerts.filter((a) => a.status === 'open' || a.status === 'dispatched');

  const sendText = h('b');
  const send = h('button', { type: 'button', class: 'gold-btn eject', onclick: () => {
    const a = current();
    if (!a || isBlocked(send)) return;
    hud.security?.dispatch(a.id);
    hud.refresh();
  } }, icon('target', 22), sendText);
  const inspect = h('button', { type: 'button', class: 'text-btn', onclick: () => { const a = current(); if (a) hud.goTo({ type: 'patron', id: a.patronId }); } }, 'Betting pattern');
  const dismiss = h('button', { type: 'button', class: 'text-btn', onclick: () => { const a = current(); if (a) hud.security?.dismiss(a.id); hud.alertId = null; hud.refresh(); } }, 'Dismiss alert');
  const count = h('span');
  const cycle = (dir: number): void => {
    const all = openList();
    if (!all.length) return;
    const i = all.findIndex((a) => a.id === hud.alertId);
    hud.showAlert(all[(i + dir + all.length) % all.length].id);
  };
  const pager = h('div', { class: 'pager' },
    h('button', { type: 'button', class: 'mini', 'aria-label': 'Previous alert', onclick: () => cycle(-1) }, icon('left', 13)), count,
    h('button', { type: 'button', class: 'mini', 'aria-label': 'Next alert', onclick: () => cycle(1) }, icon('right', 13)));
  const el = h('section', { class: 'cctv', 'aria-label': 'CCTV surveillance alert', hidden: true },
    h('div', { class: 'cctv-in' },
      h('div', { class: 'cctv-head' }, h('h2', {}, 'CCTV Surveillance Alert'), h('button', { type: 'button', class: 'x', 'aria-label': 'Hide alert card', onclick: () => { hud.alertId = null; hud.refresh(); } }, icon('close', 15))),
      view, h('dl', {}, threat.el, streak.el, risk.el, who.el), send, h('div', { class: 'split' }, inspect, dismiss), pager));

  return {
    el,
    tick() {
      const a = current();
      const p = a && (game.agent(a.patronId) as Patron | undefined);
      if (a && a.status !== 'open' && a.status !== 'dispatched') {
        endedAt ||= performance.now();
        if (performance.now() - endedAt > LINGER_MS) { hud.alertId = null; endedAt = 0; }
      } else endedAt = 0;
      if (hud.alertId !== null && !a) hud.alertId = null;
      const show = !!a && hud.alertId !== null && !game.ui.selection;
      setAttr(el, 'hidden', !show);
      if (!show) return;
      const over = a.status !== 'open' && a.status !== 'dispatched';
      setText(threat.dd, a.reason);
      setAttr(threat.dd, 'title', a.reason);
      setText(streak.dd, streakAt.has(a.id) ? percent(streakAt.get(a.id)!) : p ? percent(winRate(p)) : 'Unknown');
      const place = p ?? (game.building(a.buildingId) ? buildingCentre(game.building(a.buildingId)!) : null);
      const level = a.confidence > 0.75 ? 'High' : a.confidence > 0.45 ? 'Medium' : 'Low';
      setText(risk.dd, `${level}, ${percent(a.confidence)} sure${place ? ` (${sector(place)})` : ''}`);
      setText(who.dd, p ? `${p.name}${p.seat !== null ? ` (seat ${p.seat + 1})` : ''}` : 'Left the building');
      setText(sendText, { open: 'Eject & confiscate', dispatched: 'Guards on the way', resolved: 'Target ejected', dismissed: 'Alert dismissed', escaped: 'Target got away' }[a.status]);
      setBlocked(send, a.status !== 'open' ? 'This alert is already handled' : !p ? 'The guest has left' : null);
      setAttr(inspect, 'disabled', !p);
      setAttr(dismiss, 'disabled', over);
      setText(dismiss, a.status === 'dispatched' ? 'Call guards off' : 'Dismiss alert');
      setFlag(el, 'done', over);
      const all = openList();
      setAttr(pager, 'hidden', all.length < 2);
      setText(count, `${Math.max(1, all.findIndex((x) => x.id === a.id) + 1)} of ${all.length}`);

      const now = performance.now();
      if (now - last < SHOT_MS) return;
      last = now;
      if (shown !== a.id) { shown = a.id; feed.offline('Connecting to camera'); }
      const cam = game.building(a.cameraId);
      const name = `CAM ${a.cameraId ?? '--'}  ${place ? sector(place) : '--'}  ${clock(game.state.minute)}`;
      if (!p) feed.offline('Target lost');
      else if (!game.state.security.power[p.floor]) feed.offline('No signal: power out');
      else if (p.floor !== game.ui.floor) feed.offline(`Target is on ${p.floor}. Select to view.`);
      else feed.shoot(p, cam && cam.floor === p.floor ? buildingCentre(cam) : null, name);
      setAttr(feed.canvas, 'aria-label', `Live view of ${p?.name ?? 'the table'}`);
    },
  };
}
