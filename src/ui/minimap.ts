import { CATALOG } from '../core/catalog';
import { cellAt, PLANS, WINGS } from '../core/floors';
import { buildingCentre, footprint } from '../core/grid';
import type { Place } from '../core/types';
import { h, icon, setAttr, surface } from './dom';
import type { Hud, Widget } from './hud';

const W = 212;
const H = 128;
const SIN = 1 / Math.sqrt(3);
const FLOOR_COLOR = { marble: '#5b5648', carpet: '#33242a', concrete: '#2b3138', wall: '#6d6248', vault: '#46525e', office: '#2c4250', void: '' };
const KIND_COLOR = { games: '#d0a24a', amenities: '#8fbfd0', decor: '#6e7f58', security: '#4bd2e6' };

export function createMinimap(hud: Hud): Widget {
  const { game } = hud;
  const { rig } = hud.ctx;
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Minimap. Click to move the camera.' });
  const base = document.createElement('canvas');
  let baseKey = '';
  const toggle = h('button', { type: 'button', class: 'map-toggle', onclick: () => { hud.prefs.minimap = !hud.prefs.minimap; hud.savePrefs(); } }, icon('map', 14), h('span', {}, 'Map'));
  const el = h('section', { class: 'minimap', 'aria-label': 'Minimap' }, canvas, toggle);

  const scale = (): number => { const p = PLANS[game.ui.floor]; const r = (p.w + p.d) * Math.SQRT1_2; return Math.min((W - 12) / r, (H - 12) / (r * SIN)); };
  const project = (x: number, z: number): [number, number] => {
    const k = scale();
    const s = Math.sin(rig.yaw);
    const c = Math.cos(rig.yaw);
    return [W / 2 + (x * c - z * s) * k, H / 2 + (x * s + z * c) * SIN * k];
  };
  const unproject = (px: number, py: number): { x: number; z: number } => {
    const k = scale();
    const s = Math.sin(rig.yaw);
    const c = Math.cos(rig.yaw);
    const a = (px - W / 2) / k;
    const b = (py - H / 2) / k / SIN;
    return { x: a * c + b * s, z: -a * s + b * c };
  };
  const quad = (c: CanvasRenderingContext2D, x: number, z: number, w: number, d: number): void => {
    c.beginPath();
    [[x, z], [x + w, z], [x + w, z + d], [x, z + d]].forEach(([a, b], i) => { const p = project(a, b); if (i) c.lineTo(...p); else c.moveTo(...p); });
    c.closePath();
  };

  const pan = (e: PointerEvent): void => {
    const r = canvas.getBoundingClientRect();
    const p = unproject(((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H);
    const f = PLANS[game.ui.floor];
    rig.lookAt(Math.max(-f.w / 2, Math.min(f.w / 2, p.x)), Math.max(-f.d / 2, Math.min(f.d / 2, p.z)));
  };
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pan(e); });
  canvas.addEventListener('pointermove', (e) => { if (e.buttons & 1) pan(e); });

  const drawBase = (): void => {
    const f = game.ui.floor;
    const plan = PLANS[f];
    const c = surface(base, W, H);
    c.clearRect(0, 0, W, H);
    const cell = (x: number, z: number): string => FLOOR_COLOR[cellAt(f, x, z)];
    for (let z = 0; z < plan.d; z++) for (let x = 0; x < plan.w;) {
      const color = cell(x, z);
      let n = 1;
      while (x + n < plan.w && cell(x + n, z) === color) n++;
      if (color) { quad(c, x - plan.w / 2 - 0.05, z - plan.d / 2 - 0.05, n + 0.1, 1.1); c.fillStyle = color; c.fill(); }
      x += n;
    }
    for (const w of WINGS) if (w.floor === f && !game.state.wings.includes(w.id)) {
      quad(c, w.x0 - plan.w / 2, w.z0 - plan.d / 2, w.x1 - w.x0 + 1, w.z1 - w.z0 + 1);
      c.fillStyle = 'rgba(6,9,14,.78)'; c.fill();
    }
    for (const b of game.state.buildings) {
      if (b.floor !== f || b.kind === 'chandelier') continue;
      const at = buildingCentre(b);
      const s = footprint(b.kind, b.rot);
      quad(c, at.x - s.w / 2 + 0.15, at.z - s.d / 2 + 0.15, s.w - 0.3, s.d - 0.3);
      c.fillStyle = b.status === 'ok' ? KIND_COLOR[CATALOG[b.kind].category] : '#ff6b61';
      c.fill();
    }
    quad(c, -plan.w / 2, -plan.d / 2, plan.w, plan.d);
    c.strokeStyle = 'rgba(224,187,104,.75)'; c.lineWidth = 1; c.stroke();
  };

  return {
    el,
    tick() {
      const on = hud.prefs.minimap;
      setAttr(canvas, 'hidden', !on);
      setAttr(toggle, 'aria-expanded', String(on));
      setAttr(toggle, 'aria-label', on ? 'Hide minimap' : 'Show minimap');
      if (!on) return;
      const s = game.state;
      const f = game.ui.floor;
      const key = [f, rig.yaw.toFixed(2), devicePixelRatio, s.wings.join(), s.buildings.map((b) => `${b.id}${b.status[0]}`).join('')].join('|');
      if (key !== baseKey) { baseKey = key; drawBase(); }
      const c = surface(canvas, W, H);
      c.clearRect(0, 0, W, H);
      c.drawImage(base, 0, 0, W, H);
      const dot = (p: Place, r: number, color: string): void => { c.fillStyle = color; c.beginPath(); c.arc(...project(p.x, p.z), r, 0, 7); c.fill(); };
      for (const p of s.patrons) if (p.floor === f && p.state !== 'gone') dot(p, 1.1, p.exposed ? '#ff6b61' : p.coverTier === 'whale' ? '#ffd46b' : '#d9dde4');
      for (const m of s.staff) if (m.floor === f) dot(m, m.role === 'guard' ? 2 : 1.1, m.role === 'guard' ? '#53b9ff' : '#7fd6a8');
      for (const i of s.intruders) if (i.floor === f && !i.disguised && i.hp > 0) dot(i, 2.4, '#ff3b30');
      for (const a of s.security.alerts) if (a.status === 'open') {
        const p = game.agent(a.patronId);
        if (p?.floor !== f) continue;
        c.strokeStyle = '#ff6b61'; c.lineWidth = 1.4; c.beginPath(); c.arc(...project(p.x, p.z), 5, 0, 7); c.stroke();
      }
      const r = s.security.rally;
      if (r?.floor === f) { const [x, y] = project(r.x, r.z); c.strokeStyle = '#53b9ff'; c.lineWidth = 1.5; c.strokeRect(x - 4, y - 4, 8, 8); }
      const k = scale();
      const vw = rig.size * (innerWidth / innerHeight) * k;
      const vh = rig.size * k;
      const [x, y] = project(rig.target.x, rig.target.z);
      c.strokeStyle = 'rgba(255,240,205,.8)'; c.lineWidth = 1;
      c.strokeRect(x - vw / 2, y - vh / 2, vw, vh);
    },
  };
}
