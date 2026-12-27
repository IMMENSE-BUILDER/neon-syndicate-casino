import { FLOORS, type FloorId } from '../core/types';
import { PLANS } from '../core/floors';
import { clock, h, icon, money, setAttr, setFlag, setText, short, signed } from './dom';
import type { Hud, Widget } from './hud';

const PHASE = { warmup: 'Afternoon Warmup', golden: 'Golden Hour', peak: 'Midnight Rush', highroller: 'High-Roller Hours' };

const LOGO = `<svg viewBox="0 0 92 50" width="92" height="50" role="img" aria-label="Neon Syndicate Casino">
<path d="M36 13l-3-8 6.500 4L46 2l6.500 7L59 5l-3 8z" fill="none" stroke="#ffcf6b" stroke-width="1.600" stroke-linejoin="round"/>
<g text-anchor="middle" font-family="'Arial Narrow','Liberation Sans Narrow',Roboto Condensed,sans-serif" font-weight="700">
<text x="46" y="25.500" font-size="12" fill="#ff8ad4" letter-spacing="2">NEON</text>
<text x="46" y="37" font-size="11.500" fill="#7be9f7" letter-spacing="1.100">SYNDICATE</text>
<text x="46" y="46" font-size="7" fill="#ffcf6b" letter-spacing="3">CASINO</text></g></svg>`;

const stat = (label: string, cls = ''): { el: HTMLElement; value: HTMLElement } => {
  const value = h('b');
  return { el: h('div', { class: `stat ${cls}` }, h('span', {}, label), value), value };
};

type Trouble = { level: 'danger' | 'warn' | null; count: number; text: string };
/** What is going wrong on a floor, worst first. */
export function troubleOn(hud: Hud, floor: FloorId): Trouble {
  const s = hud.game.state;
  const hostile = s.intruders.filter((i) => i.floor === floor && !i.disguised && i.hp > 0).length;
  const alerts = s.security.alerts.filter((a) => a.status === 'open' && (hud.game.agent(a.patronId)?.floor ?? hud.game.building(a.buildingId)?.floor) === floor).length;
  const broken = s.buildings.filter((b) => b.floor === floor && b.status !== 'ok').length;
  const dark = s.security.power[floor] ? 0 : 1;
  const parts = [hostile && `${hostile} intruders`, alerts && `${alerts} CCTV alerts`, dark && 'power out', broken && `${broken} out of order`].filter(Boolean);
  return { level: hostile || alerts ? 'danger' : dark || broken ? 'warn' : null, count: hostile + alerts + dark + broken, text: parts.join(', ') };
}

export function createTopbar(hud: Hud): Widget {
  const { game } = hud;
  const logo = h('div', { class: 'logo' });
  logo.innerHTML = LOGO;

  const cash = stat('Cash');
  const vault = stat('Vault reserve');
  const net = stat('Net profit');
  const stars = stat('Rating', 'gold');
  const guests = stat('Guests');
  const starText = h('span');
  stars.value.append(icon('star', 13), starText);

  const floors = FLOORS.map((f) => {
    const badge = h('i', { class: 'badge', hidden: true });
    const btn = h('button', { type: 'button', class: 'floor', onclick: () => { game.setFloor(f); hud.refresh(); } }, f, badge);
    return { f, btn, badge };
  });
  const floorName = h('div', { class: 'floor-name', 'aria-live': 'polite' });

  const status = h('button', { type: 'button', class: 'status', onclick: () => {
    const open = game.state.security.alerts.find((a) => a.status === 'open');
    if (game.state.security.heist.stage !== 'none') hud.goToVault();
    else if (open) hud.showAlert(open.id);
    else { game.setOverlay(!game.ui.securityOverlay); hud.refresh(); }
  } });
  const statusText = h('span');
  status.append(icon('security', 15), statusText);

  const time = h('b');
  const phase = h('span');
  const speeds = ([[0, 'pause', 'Pause (Space)'], [-1, 'play', 'Play (Space)'], [1, '1x', 'Normal speed (1)'], [2, '2x', 'Double speed (2)'], [3, '3x', 'Triple speed (3)']] as const).map(([v, label, tip]) => {
    const btn = h('button', { type: 'button', class: 'sq', title: tip, 'aria-label': tip, onclick: () => hud.setSpeed(v === -1 ? hud.lastSpeed : v) },
      label === 'pause' || label === 'play' ? icon(label, 15) : label);
    return { v, btn };
  });
  const unread = h('i', { class: 'badge', hidden: true });
  const bell = h('button', { type: 'button', class: 'sq', title: 'Event log', 'aria-label': 'Event log', onclick: () => hud.setPanel('log') }, icon('bell', 16), unread);
  const gear = h('button', { type: 'button', class: 'sq', title: 'Settings', 'aria-label': 'Settings', onclick: () => hud.openSettings() }, icon('gear', 16));

  const el = h('header', { class: 'topbar' },
    logo,
    h('div', { class: 'stats' }, cash.el, vault.el, net.el, stars.el, guests.el),
    h('nav', { class: 'floors', 'aria-label': 'Floors' }, h('div', { class: 'floor-row' }, ...floors.map((x) => x.btn)), floorName),
    h('div', { class: 'right' }, status, h('div', { class: 'time' }, time, phase),
      h('div', { class: 'speeds', role: 'group', 'aria-label': 'Game speed' }, ...speeds.map((x) => x.btn)), h('div', { class: 'speeds tools' }, bell, gear)),
  );

  return {
    el,
    tick() {
      const s = game.state;
      const e = s.economy;
      const full = innerWidth >= 1500;
      setText(cash.value, Math.abs(e.cash) < 1e8 ? money(e.cash) : short(e.cash));
      setFlag(cash.el, 'neg', e.cash < 0);
      setText(vault.value, e.vault < 1e8 ? money(e.vault) : short(e.vault));
      setText(net.value, `${full || Math.abs(e.netPerMin) < 1e4 ? signed(e.netPerMin) : `${e.netPerMin > 0 ? '+' : ''}${short(e.netPerMin)}`}/min`);
      setFlag(net.el, 'pos', e.netPerMin >= 0);
      setFlag(net.el, 'neg', e.netPerMin < 0);
      setText(starText, e.stars.toFixed(1));
      setAttr(stars.el, 'title', `${e.stars.toFixed(2)} of 5 stars`);
      setText(guests.value, String(s.patrons.filter((p) => p.state !== 'gone').length));

      for (const { f, btn, badge } of floors) {
        const t = troubleOn(hud, f);
        const on = game.ui.floor === f;
        setAttr(btn, 'aria-current', on ? 'true' : null);
        const show = t.level !== null && !on;
        setAttr(badge, 'hidden', !show);
        if (show) { setText(badge, String(Math.min(t.count, 9))); setFlag(badge, 'warn', t.level === 'warn'); }
        const label = `${f} ${PLANS[f].name}${t.text ? `: ${t.text}` : ''}`;
        setAttr(btn, 'aria-label', label);
        setAttr(btn, 'title', label);
      }
      setText(floorName, PLANS[game.ui.floor].name);

      const open = s.security.alerts.filter((a) => a.status === 'open').length;
      const raid = ['breach', 'looting', 'escape'].includes(s.security.heist.stage);
      const [text, tone] = raid ? ['Breach', 'danger'] : s.security.lockdown ? ['Lockdown', 'danger'] : open ? [`${open} ${open === 1 ? 'alert' : 'alerts'}`, 'warn']
        : FLOORS.some((f) => !s.security.power[f]) ? ['Power out', 'warn'] : s.security.heat > 0.6 ? ['High heat', 'warn'] : ['Secure', 'ok'];
      setText(statusText, text);
      setAttr(status, 'data-tone', tone);
      setAttr(status, 'title', `Security status. Heat ${Math.round(s.security.heat * 100)}%`);

      setText(time, `${clock(s.minute)} - Day ${s.day}`);
      setText(phase, PHASE[game.phase()]);
      if (s.speed) hud.lastSpeed = s.speed;
      for (const { v, btn } of speeds) setAttr(btn, 'aria-pressed', String(v === -1 ? s.speed > 0 : v === s.speed));
      const waiting = s.security.alerts.filter((a) => a.status === 'open').length;
      setAttr(unread, 'hidden', waiting === 0);
      setText(unread, String(Math.min(waiting, 9)));
      setAttr(bell, 'aria-expanded', String(hud.panel === 'log'));
    },
  };
}
