import { CATALOG, CATEGORIES, VAULT_CAPACITY, VAULT_UPGRADES } from '../core/catalog';
import type { BuildCategory, BuildingKind, Rot, VaultUpgrade } from '../core/types';
import { h, icon, isBlocked, setAttr, setBlocked, setFlag, setText, short } from './dom';
import type { Hud, Widget } from './hud';
import type { IconName } from './icons';
import { buildingThumb } from './thumbs';

const UPGRADE_ICON: Record<VaultUpgrade, IconName> = { blastDoors: 'vault', lasers: 'overlay', generator: 'bolt', racks: 'cash' };

export function createDock(hud: Hud): Widget {
  const { game } = hud;
  const updates: (() => void)[] = [];

  const tray = (cat: BuildCategory): HTMLElement => {
    const cards = Object.values(CATALOG).filter((d) => d.category === cat).map((d) => {
      const price = h('b', {}, short(d.cost));
      const btn = h('button', { type: 'button', class: 'card', 'data-kind': d.kind, 'data-tip': `${d.blurb}\nUpkeep $${d.upkeepPerHour}/h${d.prestige ? `, prestige ${d.prestige}` : ''}`, onclick: () => {
        if (isBlocked(btn)) { hud.toast(btn.title); return; }
        game.ui.rallyMode = false;
        game.setBuildTool(game.ui.build?.kind === d.kind ? null : d.kind);
        hud.refresh();
      } }, buildingThumb(d.kind), h('span', {}, d.name), price);
      updates.push(() => {
        const wrongFloor = !d.floors.includes(game.ui.floor);
        const poor = game.state.economy.cash < d.cost;
        setBlocked(btn, wrongFloor ? `${d.name} can only be built on ${d.floors.join(' or ')}` : poor ? `Need ${short(d.cost - game.state.economy.cash)} more` : null);
        setAttr(btn, 'aria-pressed', String(game.ui.build?.kind === d.kind));
        setText(price, wrongFloor ? `${d.floors.join('/')} only` : short(d.cost));
      });
      return btn;
    });
    if (cat === 'security') cards.push(...(Object.keys(VAULT_UPGRADES) as VaultUpgrade[]).map((u) => {
      const def = VAULT_UPGRADES[u];
      const price = h('b');
      const pips = h('span', { class: 'pips' }, h('i'), h('i'), h('i'));
      const btn = h('button', { type: 'button', class: 'card upgrade', 'data-tip': def.blurb, onclick: () => {
        if (isBlocked(btn)) { hud.toast(btn.title); return; }
        game.upgradeVault(u);
        hud.refresh();
      } }, h('div', { class: 'card-icon' }, icon(UPGRADE_ICON[u], 28), pips), h('span', {}, def.name), price);
      updates.push(() => {
        const lv = game.state.security.vaultUpgrades[u];
        const cost = lv === 3 ? 0 : def.cost[lv];
        setText(price, lv === 3 ? 'Max' : short(cost));
        [...pips.children].forEach((p, i) => setFlag(p, 'on', i < lv));
        setBlocked(btn, lv === 3 ? `${def.name} is fully upgraded` : game.state.economy.cash < cost ? `Need ${short(cost - game.state.economy.cash)} more` : null);
        if (u === 'racks' && lv < 3 && !isBlocked(btn)) setAttr(btn, 'title', `${def.blurb} Next: ${short(VAULT_CAPACITY[lv + 1])}`);
      });
      return btn;
    }));
    return h('div', { class: 'tray', id: `tray-${cat}`, role: 'group', 'aria-label': `Build: ${CATEGORIES.find((c) => c.id === cat)!.name}`, hidden: true }, ...cards);
  };
  const trays = CATEGORIES.map((c) => ({ id: c.id, el: tray(c.id) }));

  const item = (name: IconName, label: string, tip: string, run: () => void, cls = ''): { btn: HTMLButtonElement; text: HTMLElement } => {
    const text = h('span', {}, label);
    const btn = h('button', { type: 'button', class: `dock-btn ${cls}`, title: tip, 'data-tip': tip, 'data-id': name, onclick: () => { run(); hud.refresh(); } }, icon(name, 19), text);
    return { btn, text };
  };
  const cats = CATEGORIES.map((c) => {
    const { btn } = item(c.id, c.id === 'security' ? 'Security' : c.name, `Build ${c.name.toLowerCase()}`, () => {
      hud.category = hud.category === c.id ? null : c.id;
      if (!hud.category) game.setBuildTool(null);
    });
    btn.setAttribute('aria-controls', `tray-${c.id}`);
    return { id: c.id, btn };
  });
  const staff = item('staff', 'Staff', 'Hire and manage staff (H)', () => hud.setPanel('staff'));
  const overlay = item('overlay', 'CCTV', 'Security overlay (V)', () => game.setOverlay(!game.ui.securityOverlay));
  const rally = item('rally', 'Rally', 'Rally guards to a point (G)', () => hud.toggleRally());
  const lock = item('lock', 'Lockdown', 'Seal checkpoints and sound the alarm (L)', () => hud.toggleLockdown(), 'alarm');
  const money = item('finances', 'Finances', 'Finances and reports (F)', () => hud.openReport('overview'));
  const goals = item('goals', 'Goals', 'Rating and milestones (O)', () => hud.openReport('rating'));

  const hint = h('div', { class: 'tool-hint', hidden: true, role: 'status' });
  const hintText = h('b');
  const hintWhy = h('span');
  const turn = h('button', { type: 'button', class: 'mini', onclick: () => { const b = game.ui.build; if (b) b.rot = ((b.rot + 1) % 4) as Rot; } }, icon('rotate', 14), 'Rotate (R)');
  const stop = h('button', { type: 'button', class: 'mini', onclick: () => { game.setBuildTool(null); game.ui.rallyMode = false; hud.refresh(); } }, 'Cancel (Esc)');
  hint.append(hintText, hintWhy, turn, stop);
  const toast = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
  let toastTimer = 0;
  hud.toast = (text) => {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.classList.add('on');
    toastTimer = window.setTimeout(() => { toast.classList.remove('on'); toast.textContent = ''; }, 2600);
  };
  game.bus.on('placeRejected', ({ reason }) => hud.toast(reason));

  const el = h('footer', { class: 'bottom' }, toast, hint, ...trays.map((t) => t.el),
    h('div', { class: 'dock' }, h('div', { class: 'dock-row', role: 'toolbar', 'aria-label': 'Main controls' },
      ...cats.map((c) => c.btn), h('i', { class: 'sep' }), staff.btn, overlay.btn, rally.btn, lock.btn, h('i', { class: 'sep' }), money.btn, goals.btn)));

  return {
    el,
    tick() {
      const { ui, state } = game;
      for (const t of trays) setAttr(t.el, 'hidden', hud.category !== t.id);
      for (const c of cats) setAttr(c.btn, 'aria-expanded', String(hud.category === c.id));
      if (hud.category) for (const u of updates) u();
      setAttr(staff.btn, 'aria-expanded', String(hud.panel === 'staff'));
      setAttr(overlay.btn, 'aria-pressed', String(ui.securityOverlay));
      setAttr(rally.btn, 'aria-pressed', String(ui.rallyMode || !!state.security.rally));
      setText(rally.text, state.security.rally ? 'Stand down' : 'Rally');
      const cd = Math.ceil(state.security.lockdownCooldown);
      setAttr(lock.btn, 'aria-pressed', String(state.security.lockdown));
      setText(lock.text, cd > 0 ? `Ready ${cd}s` : state.security.lockdown ? 'Lift' : 'Lockdown');
      setBlocked(lock.btn, cd > 0 ? `Lockdown ready in ${cd}s` : null);

      const b = ui.build;
      setAttr(hint, 'hidden', !b && !ui.rallyMode);
      setAttr(turn, 'hidden', !b);
      if (b) {
        const d = CATALOG[b.kind as BuildingKind];
        setText(hintText, `Placing ${d.name}, ${short(d.cost)}`);
        setText(hintWhy, b.cell ? b.reason || 'Click to place' : 'Move over the floor');
        setFlag(hintWhy, 'bad', !!b.cell && !!b.reason);
      } else if (ui.rallyMode) {
        setText(hintText, 'Rally guards');
        setText(hintWhy, 'Click the floor where they should gather');
        setFlag(hintWhy, 'bad', false);
      }
    },
  };
}
