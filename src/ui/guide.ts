import { h, icon, setAttr, setText } from './dom';
import type { Hud, Widget } from './hud';

interface Step { title: string; text: string; target?: string; done?: (hud: Hud, start: Marks) => boolean }
interface Marks { buildings: number; staff: number; x: number; z: number; size: number }

const STEPS: Step[] = [
  { title: 'Look around', text: 'Drag or use W A S D to move, scroll to zoom, Q and E to turn.', done: (u, m) => { const r = u.ctx.rig; return Math.hypot(r.target.x - m.x, r.target.z - m.z) > 3 || Math.abs(r.size - m.size) > 4; } },
  { title: 'Build something', text: 'Open Games, pick a table and click the floor. R rotates it.', target: '[data-id="games"]', done: (u, m) => u.game.state.buildings.length > m.buildings },
  { title: 'Hire a dealer', text: 'Tables stay closed without one. New staff take empty posts themselves.', target: '[data-id="staff"]', done: (u, m) => u.game.state.staff.length > m.staff },
  { title: 'Set the odds', text: 'Click any table. A higher house edge earns faster but costs you mood and stars.', done: (u) => u.game.ui.selection?.type === 'building' },
  { title: 'Watch the floor', text: 'Turn on CCTV. When a cheat is flagged, open the alert and send security.', target: '[data-id="overlay"]', done: (u) => u.game.ui.securityOverlay },
  { title: 'Guard the vault', text: 'If a crew breaks into B1, sound the Lockdown and Rally your guards. Goals shows what to do next.', target: '[data-id="goals"]' },
];

export function createGuide(hud: Hud): Widget {
  let at = -1;
  let marks: Marks;
  let lit: Element | null = null;
  const count = h('small');
  const title = h('b');
  const text = h('p');
  const next = h('button', { type: 'button', class: 'mini gold', onclick: () => go(at + 1) }, 'Next');
  const skip = h('button', { type: 'button', class: 'mini', onclick: () => go(STEPS.length) }, 'Skip guide');
  const el = h('section', { class: 'side-panel guide', 'aria-label': 'Guide', hidden: true }, h('div', { class: 'split' }, h('span', {}, icon('star', 13), title), count), text, h('div', { class: 'split' }, skip, next));

  const go = (n: number): void => {
    lit?.classList.remove('lit');
    lit = null;
    at = n;
    if (n >= STEPS.length) { at = -1; hud.prefs.guideDone = true; hud.savePrefs(); setAttr(el, 'hidden', true); return; }
    const s = STEPS[n];
    const { rig } = hud.ctx;
    marks = { buildings: hud.game.state.buildings.length, staff: hud.game.state.staff.length, x: rig.target.x, z: rig.target.z, size: rig.size };
    setText(title, s.title);
    setText(text, s.text);
    setText(count, `${n + 1} of ${STEPS.length}`);
    setText(next, n === STEPS.length - 1 ? 'Finish' : 'Next');
    lit = s.target ? hud.ctx.hud.querySelector(s.target) : null;
    lit?.classList.add('lit');
    setAttr(el, 'hidden', false);
  };
  hud.startGuide = () => go(0);
  return { el, tick() { if (at >= 0 && STEPS[at].done?.(hud, marks)) go(at + 1); } };
}
