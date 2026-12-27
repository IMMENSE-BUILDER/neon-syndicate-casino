import { h, isBlocked, percent, setAttr, setText } from './dom';
import type { Hud } from './hud';
import type { ModalLayer } from './modal';

const KEYS: [string, string][] = [
  ['W A S D, arrows, drag', 'Move the camera'], ['Scroll', 'Zoom'], ['Q / E', 'Turn the view'], ['Page Up / Down', 'Change floor'],
  ['Space, 1, 2, 3', 'Pause and speed'], ['B', 'Build menu'], ['R', 'Rotate item'], ['H', 'Staff'], ['V', 'Security overlay'],
  ['G', 'Rally guards'], ['L', 'Lockdown'], ['F / O', 'Finances / goals'], ['M', 'Mute'], ['Esc', 'Cancel or close'],
];

export function createSettings(hud: Hud, modals: ModalLayer): void {
  let savedAt = 0;
  hud.game.bus.on('saved', () => { savedAt = Date.now(); });

  const newGame = (): void => {
    const cancel = h('button', { type: 'button', class: 'btn', onclick: () => open() }, 'Keep playing');
    const go = h('button', { type: 'button', class: 'btn danger', onclick: () => { hud.meta?.abandon(); location.assign(location.pathname); } }, 'Erase and start over');
    modals.show({ title: 'Start a new game?', cls: 'small', body: h('div', { class: 'modal-body' }, h('p', {}, `Day ${hud.game.state.day} of this casino will be erased. This cannot be undone.`), h('div', { class: 'btns end' }, cancel, go)) });
    cancel.focus();
  };

  const open = (): void => {
    const a = hud.prefs.audio;
    const slider = (key: 'master' | 'music' | 'ambience' | 'effects', name: string): HTMLElement => {
      const value = h('b', {}, percent(a[key]));
      const input = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: a[key], oninput: () => { a[key] = Number(input.value); input.style.setProperty('--v', `${a[key] * 100}%`); setText(value, percent(a[key])); hud.audio.unlock(); hud.savePrefs(); }, onchange: () => hud.audio.click() });
      input.style.setProperty('--v', `${a[key] * 100}%`);
      return h('label', { class: 'setting' }, h('span', {}, name), input, value);
    };
    const toggle = (name: string, get: () => boolean, set: (v: boolean) => void): HTMLElement => {
      const sw = h('button', { type: 'button', role: 'switch', class: 'switch', 'aria-label': name, 'aria-checked': String(get()), onclick: () => { set(!get()); hud.savePrefs(); setAttr(sw, 'aria-checked', String(get())); setText(sw, get() ? 'On' : 'Off'); } }, get() ? 'On' : 'Off');
      return h('div', { class: 'setting' }, h('span', {}, name), sw);
    };
    const saved = h('small');
    const save = h('button', { type: 'button', class: 'btn', onclick: () => { if (!isBlocked(save)) hud.meta?.save(); tick(); } }, 'Save now');
    const tick = (): void => {
      const ago = Math.round((Date.now() - savedAt) / 1000);
      setText(saved, savedAt ? (ago < 5 ? 'Saved just now' : `Saved ${ago < 90 ? `${ago}s` : `${Math.round(ago / 60)}m`} ago`) : 'Saves every 30 seconds of play');
    };
    modals.show({
      title: 'Settings', cls: 'settings', tick,
      body: h('div', { class: 'modal-body cols' },
        h('div', {}, h('h3', {}, 'Sound'), toggle('Sound', () => !a.muted, (v) => { a.muted = !v; hud.audio.unlock(); }), slider('master', 'Overall'), slider('music', 'Lounge music'), slider('ambience', 'Crowd and room'), slider('effects', 'Effects and alarms'),
          h('h3', {}, 'Display'), toggle('Neon glow', () => hud.prefs.glow, (v) => { hud.prefs.glow = v; }), toggle('Jump to the vault on a breach', () => hud.prefs.autoFocusBreach, (v) => { hud.prefs.autoFocusBreach = v; })),
        h('div', {}, h('h3', {}, 'Controls'), h('dl', { class: 'keys' }, ...KEYS.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
          h('h3', {}, 'Game'), saved, h('div', { class: 'btns' }, save, h('button', { type: 'button', class: 'btn', onclick: () => { modals.close(); hud.prefs.lessons = []; hud.savePrefs(); hud.startGuide(); } }, 'Show guide'), h('button', { type: 'button', class: 'btn danger', onclick: newGame }, 'New game')))),
    });
  };
  hud.openSettings = open;
}
