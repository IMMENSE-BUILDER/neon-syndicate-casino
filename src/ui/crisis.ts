import type { Staff } from '../core/types';
import { h, icon, meter, setAttr, setText, short, type Meter } from './dom';
import { sector, type Hud, type Widget } from './hud';

const MAX_ROWS = 5;

/** Top-centre banner while the vault is under threat. */
export function createBanner(hud: Hud): Widget {
  const { game } = hud;
  const title = h('b');
  const sub = h('span');
  const go = h('button', { type: 'button', class: 'banner', 'aria-live': 'assertive', hidden: true, title: 'Go to the trouble', onclick: () => { hud.goToRaid(); hud.refresh(); } }, h('div', { class: 'banner-main' }, title), sub);
  return {
    el: go,
    tick() {
      const { security: q, intruders } = game.state;
      const { stage } = q.heist;
      const armed = intruders.filter((i) => !i.disguised && i.hp > 0);
      const upstairs = armed.length > 0 && armed.every((i) => i.floor !== 'B1');
      const raid = stage === 'breach' || stage === 'looting' || stage === 'escape';
      setAttr(go, 'hidden', !raid && !q.lockdown);
      if (!raid && !q.lockdown) return;
      const left = armed.filter((i) => i.pose !== 'downed').length;
      setText(title, raid ? `${{ breach: upstairs ? 'Armed raid' : 'Vault breach', looting: upstairs ? 'Cage being looted' : 'Vault being looted', escape: 'Crew escaping' }[stage]} - ${q.lockdown ? 'Lockdown active' : 'Sound the lockdown'}` : 'Lockdown active');
      setText(sub, raid ? `${left} hostile${left === 1 ? '' : 's'}${upstairs ? ` on ${armed[0].floor}` : `, vault door ${Math.max(0, Math.round((q.vaultDoor.hp / q.vaultDoor.maxHp) * 100))}%`}${q.heist.stolen > 0 ? `, ${short(q.heist.stolen)} taken` : ''}` : 'Checkpoints sealed. Lift it when the building is clear.');
    },
  };
}

/** Guard squad status, shown while there is something to fight. */
export function createSquad(hud: Hud): Widget {
  const { game } = hud;
  const count = h('span');
  const list = h('ul');
  const rows = new Map<number, { el: HTMLElement; task: HTMLElement; hp: Meter }>();
  const el = h('section', { class: 'side-panel squad', 'aria-label': 'Strike team', hidden: true }, h('div', { class: 'panel-head' }, icon('security', 16), h('h2', {}, 'Strike team'), count), list);
  return {
    el,
    tick() {
      const q = game.state.security;
      const show = (q.lockdown || (q.heist.stage !== 'none' && q.heist.stage !== 'recon') || !!q.rally) && hud.panel === null;
      setAttr(el, 'hidden', !show);
      if (!show) return;
      const guards = game.state.staff.filter((m): m is Staff => m.role === 'guard');
      setText(count, `${guards.filter((g) => g.hp > 0).length}/${guards.length} able`);
      const shown = guards.slice(0, MAX_ROWS);
      for (const [id, r] of rows) if (!shown.some((g) => g.id === id)) { r.el.remove(); rows.delete(id); }
      for (const g of shown) {
        let r = rows.get(g.id);
        if (!r) {
          const task = h('small');
          const hp = meter(g.name, 'good');
          r = { el: h('li', {}, h('button', { type: 'button', onclick: () => hud.goTo({ type: 'staff', id: g.id }) }, hp.el, task)), task, hp };
          rows.set(g.id, r);
          list.append(r.el);
        }
        r.hp.set(g.hp / 100, g.hp > 0 ? String(Math.round(g.hp)) : 'Down');
        setText(r.task, `${sector(g)} ${g.task}`);
      }
      setAttr(list, 'data-empty', guards.length ? null : 'No guards on staff. Hire some in Staff.');
    },
  };
}
