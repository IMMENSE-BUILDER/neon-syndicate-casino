import { h, icon, setAttr, setText } from './dom';
import type { Hud, Widget } from './hud';

interface Step { title: string; text: string; target?: string; done?: (hud: Hud, start: Marks) => boolean }
interface Marks { buildings: number; staff: number; x: number; z: number; size: number }

const STEPS: Step[] = [
  { title: 'Look around', text: 'Drag or use W A S D to move, scroll to zoom, Q and E to turn.', done: (u, m) => { const r = u.ctx.rig; return Math.hypot(r.target.x - m.x, r.target.z - m.z) > 3 || Math.abs(r.size - m.size) > 4; } },
  { title: 'Build something', text: 'Open Games, pick a table and click the floor. R rotates it.', target: '[data-id="games"]', done: (u, m) => u.game.state.buildings.length > m.buildings },
  { title: 'Hire a dealer', text: 'Tables stay closed without one. New staff take empty posts themselves.', target: '[data-id="staff"]', done: (u, m) => u.game.state.staff.length > m.staff },
  { title: 'Set the odds', text: 'Click any table. A higher house edge earns faster but costs you mood and stars.', done: (u) => u.game.ui.selection?.type === 'building' },
  { title: 'Watch the floor', text: 'Turn on CCTV to see what the cameras cover. Uncovered tables hide cheats.', target: '[data-id="overlay"]', done: (u) => u.game.ui.securityOverlay },
  { title: 'Prepare the vault', text: 'A rival crew will come, often on the first night. Hire guards, and buy blast doors under Security.', target: '[data-id="security"]' },
  { title: 'Aim for five stars', text: 'Goals lists your next targets and what is holding your rating back.', target: '[data-id="goals"]' },
];

/** Taught once, at the moment the player first needs it. */
interface Lesson { id: string; when: (hud: Hud) => boolean; over: (hud: Hud) => boolean; steps: Step[] }

const raid = (u: Hud): boolean => ['breach', 'looting', 'escape'].includes(u.game.state.security.heist.stage);
const openAlert = (u: Hud): boolean => u.game.state.security.alerts.some((a) => a.status === 'open');

const LESSONS: Lesson[] = [
  {
    id: 'raid', when: raid, over: (u) => !raid(u) && !u.game.state.security.lockdown, steps: [
      { title: 'Raid! Sound the lockdown', text: 'It seals the B1 checkpoints and calls every guard. It costs money while it runs.', target: '[data-id="lock"]', done: (u) => u.game.state.security.lockdown },
      { title: 'Rally your guards', text: 'Click the red banner to find the crew. Press Rally, then click the floor between them and the cash.', target: '[data-id="rally"]', done: (u) => u.game.state.security.rally !== null },
      { title: 'Hold the line', text: 'Move the rally point if the crew moves. Guards who fall recover later.', done: (u) => !raid(u) },
      { title: 'Stand down', text: 'The raid is over. Lift the lockdown so guests relax and guards go back to their rounds.', target: '[data-id="lock"]', done: (u) => !u.game.state.security.lockdown },
    ],
  },
  {
    id: 'alert', when: openAlert, over: (u) => !openAlert(u), steps: [
      { title: 'Cheat or just lucky?', text: 'The alert card says how sure we are. Eject at 85% or more. Below that keep watching, or dismiss it: ejecting an honest guest costs a settlement and upsets the room.' },
    ],
  },
];

export function createGuide(hud: Hud): Widget {
  let steps = STEPS;
  let lesson: Lesson | null = null;
  let at = -1;
  let marks: Marks;
  let lit: Element | null = null;
  const count = h('small');
  const title = h('b');
  const text = h('p');
  const next = h('button', { type: 'button', class: 'mini gold', onclick: () => go(at + 1) }, 'Next');
  const skip = h('button', { type: 'button', class: 'mini', onclick: () => go(steps.length) }, 'Skip guide');
  const el = h('section', { class: 'side-panel guide', 'aria-label': 'Guide', 'aria-live': 'polite', hidden: true }, h('div', { class: 'split' }, h('span', {}, icon('star', 13), title), count), text, h('div', { class: 'split' }, skip, next));

  const finish = (): void => {
    at = -1;
    setAttr(el, 'hidden', true);
    if (lesson) hud.prefs.lessons.push(lesson.id); else hud.prefs.guideDone = true;
    hud.savePrefs();
    // A raid can interrupt the opening guide, which then picks up where it stopped.
    const back = lesson && resume >= 0 ? resume : -1;
    lesson = null;
    resume = -1;
    steps = STEPS;
    if (back >= 0) go(back);
  };
  let resume = -1;
  const go = (n: number): void => {
    lit?.classList.remove('lit');
    lit = null;
    at = n;
    if (n >= steps.length) { finish(); return; }
    const s = steps[n];
    const { rig } = hud.ctx;
    marks = { buildings: hud.game.state.buildings.length, staff: hud.game.state.staff.length, x: rig.target.x, z: rig.target.z, size: rig.size };
    setText(title, s.title);
    setText(text, s.text);
    setText(count, steps.length > 1 ? `${n + 1} of ${steps.length}` : '');
    setText(next, n === steps.length - 1 ? (lesson ? 'Got it' : 'Finish') : 'Next');
    setText(skip, lesson ? 'Skip' : 'Skip guide');
    setAttr(skip, 'hidden', !!lesson && steps.length === 1);
    lit = s.target ? hud.ctx.hud.querySelector(s.target) : null;
    lit?.classList.add('lit');
    setAttr(el, 'hidden', false);
  };
  const teach = (l: Lesson): void => {
    if (at >= 0 && !lesson) resume = at;
    lesson = l;
    steps = l.steps;
    go(0);
  };
  hud.startGuide = () => { hud.prefs.lessons = []; hud.savePrefs(); lesson = null; resume = -1; steps = STEPS; go(0); };
  return {
    el,
    tick() {
      const due = LESSONS.find((l) => !hud.prefs.lessons.includes(l.id) && l.when(hud));
      if (due && due !== lesson && (at < 0 || due.id === 'raid')) teach(due);
      if (lesson?.over(hud)) { go(steps.length); return; }
      if (at >= 0 && steps[at].done?.(hud, marks)) go(at + 1);
    },
  };
}
