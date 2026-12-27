import { STAFF } from '../core/catalog';
import type { Staff, StaffRole } from '../core/types';
import { wagesPerHour } from '../meta/economy';
import { confirmButton, h, icon, isBlocked, money, percent, setAttr, setBlocked, setText, short } from './dom';
import type { Hud, Widget } from './hud';
import { postSelect } from './inspector';

interface Row { el: HTMLElement; tick(m: Staff): void }

export function createStaffPanel(hud: Hud): Widget {
  const { game } = hud;
  const total = h('span');
  const roles = Object.keys(STAFF) as StaffRole[];
  let filter: StaffRole = 'dealer';

  const hires = roles.map((r) => {
    const d = STAFF[r];
    const count = h('i');
    const pick = h('button', { type: 'button', class: 'role', title: d.blurb, onclick: () => { filter = r; hud.refresh(); } }, h('span', {}, d.name), count);
    const hire = h('button', { type: 'button', class: 'mini gold', 'data-tip': `Hire a ${d.name.toLowerCase()}, ${money(d.wage)}/h`, 'aria-label': `Hire ${d.name} for ${money(d.hireCost)}`, onclick: () => {
      if (isBlocked(hire)) { hud.toast(hire.title); return; }
      if (game.hire(r)) { filter = r; hud.toast(`${d.name} hired`); }
      hud.refresh();
    } }, icon('plus', 12), short(d.hireCost));
    return { r, pick, count, hire, el: h('div', { class: 'hire-row' }, pick, hire) };
  });

  const list = h('ul', { class: 'roster' });
  const rows = new Map<number, Row>();
  const makeRow = (m: Staff): Row => {
    const { id } = m;
    const task = h('small');
    const post = postSelect(hud, m);
    const fire = confirmButton('Dismiss', 'Sure?', 'mini danger', () => { game.fire(id); hud.refresh(); });
    fire.setAttribute('aria-label', `Dismiss ${m.name}`);
    const el = h('li', {},
      h('button', { type: 'button', class: 'who', title: 'Show on the floor', onclick: () => hud.goTo({ type: 'staff', id }) }, h('b', {}, m.name), task),
      h('div', { class: 'who-tools' }, post.el, fire));
    return { el, tick(x) { setText(task, `Skill ${percent(x.skill)}, ${money(x.wagePerHour)}/h. ${x.task}`); post.tick(); } };
  };

  const heading = h('h3');
  const el = h('section', { class: 'side-panel staff', 'aria-label': 'Staff', hidden: true },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Staff'), total, h('button', { type: 'button', class: 'x', 'aria-label': 'Close staff panel', onclick: () => hud.setPanel(null) }, icon('close', 15))),
    h('div', { class: 'scroll' }, h('div', { class: 'hires' }, ...hires.map((x) => x.el)), heading, list));

  return {
    el,
    tick() {
      const open = hud.panel === 'staff';
      setAttr(el, 'hidden', !open);
      if (!open) return;
      const { staff, economy } = game.state;
      setText(total, `${staff.length} people, ${money(wagesPerHour(game.state))}/h`);
      for (const x of hires) {
        setText(x.count, String(staff.filter((m) => m.role === x.r).length));
        setAttr(x.pick, 'aria-pressed', String(filter === x.r));
        const cost = STAFF[x.r].hireCost;
        setBlocked(x.hire, economy.cash < cost ? `Need ${short(cost - economy.cash)} more` : null);
      }
      const shown = staff.filter((m) => m.role === filter);
      setText(heading, `${STAFF[filter].name} roster`);
      for (const [id, r] of rows) if (!shown.some((m) => m.id === id)) { r.el.remove(); rows.delete(id); }
      for (const m of shown) {
        let r = rows.get(m.id);
        if (!r) { rows.set(m.id, (r = makeRow(m))); list.append(r.el); }
        r.tick(m);
      }
      setAttr(list, 'data-empty', shown.length ? null : 'Nobody in this role yet');
    },
  };
}
