import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import { worldToCell } from '../core/floors';
import { Game } from '../core/game';
import { buildingCentre, footprint } from '../core/grid';
import type { Place, Rot, Selection } from '../core/types';
import type { CameraRig } from './cameraRig';
import type { Stage } from './stage';

const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const DRAG_PIXELS = 5;

/** Mouse and keyboard to camera moves and Game commands. */
export class Input {
  private ray = new THREE.Raycaster();
  private keys = new Set<string>();
  private down: { x: number; y: number; button: number; dragged: boolean } | null = null;
  private pointer = { x: 0, y: 0, inside: false };

  constructor(private game: Game, private stage: Stage, private rig: CameraRig) {
    const c = stage.canvas;
    c.addEventListener('pointerdown', (e) => {
      this.down = { x: e.clientX, y: e.clientY, button: e.button, dragged: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      this.pointer = { x: e.clientX, y: e.clientY, inside: true };
      const d = this.down;
      if (!d) return;
      if (!d.dragged && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PIXELS) d.dragged = true;
      if (d.dragged) { rig.panPixels(e.clientX - d.x, e.clientY - d.y); d.x = e.clientX; d.y = e.clientY; }
    });
    c.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (d && !d.dragged) this.click(e.clientX, e.clientY, d.button);
    });
    c.addEventListener('pointercancel', () => (this.down = null));
    c.addEventListener('pointerleave', () => (this.pointer.inside = false));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); rig.zoom(Math.exp(e.deltaY * 0.0011)); }, { passive: false });
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
  }

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey) return;
    const g = this.game;
    const k = e.key.toLowerCase();
    this.keys.add(k);
    if (e.repeat) return;
    if (k === 'q') this.rig.rotate(-1);
    else if (k === 'e') this.rig.rotate(1);
    else if (k === 'r' && g.ui.build) g.ui.build.rot = ((g.ui.build.rot + 1) % 4) as Rot;
    else if (k === 'v') g.setOverlay(!g.ui.securityOverlay);
    else if (k === 'escape') this.cancel();
    else if (k === ' ') { e.preventDefault(); g.state.speed = g.state.speed === 0 ? 1 : 0; }
    else if (k === '1') g.state.speed = 1;
    else if (k === '2') g.state.speed = 2;
    else if (k === '3') g.state.speed = 3;
  }

  private cancel(): void {
    if (this.game.ui.build) this.game.setBuildTool(null);
    else if (this.game.ui.rallyMode) this.game.ui.rallyMode = false;
    else this.game.select(null);
  }

  private aim(x: number, y: number): void {
    this.ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), this.stage.camera);
  }

  groundAt(x: number, y: number): Place | null {
    this.aim(x, y);
    const p = this.ray.ray.intersectPlane(GROUND, new THREE.Vector3());
    return p && { floor: this.game.ui.floor, x: p.x, z: p.z };
  }

  /** Agents win over buildings so seated patrons can be clicked. */
  pick(x: number, y: number): Selection {
    this.aim(x, y);
    const { state, ui } = this.game;
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    const from = this.ray.ray.origin;
    let best: Selection = null;
    let bd = Infinity;
    for (const list of [state.patrons, state.staff, state.intruders]) for (const a of list) {
      if (a.floor !== ui.floor) continue;
      box.min.set(a.x - 0.28, 0, a.z - 0.28);
      box.max.set(a.x + 0.28, 1.75, a.z + 0.28);
      if (!this.ray.ray.intersectBox(box, hit)) continue;
      const d = hit.distanceTo(from);
      if (d < bd) { bd = d; best = { type: a.type, id: a.id }; }
    }
    if (best) return best;
    for (const b of state.buildings) {
      const def = CATALOG[b.kind];
      if (b.floor !== ui.floor || (def.overhead && b.kind !== 'camera')) continue;
      const c = buildingCentre(b);
      const { w, d } = footprint(b.kind, b.rot);
      const y0 = def.overhead ? 2.6 : 0;
      box.min.set(c.x - w / 2, y0, c.z - d / 2);
      box.max.set(c.x + w / 2, def.height, c.z + d / 2);
      if (!this.ray.ray.intersectBox(box, hit)) continue;
      const dist = hit.distanceTo(from);
      if (dist < bd) { bd = dist; best = { type: 'building', id: b.id }; }
    }
    return best;
  }

  private click(x: number, y: number, button: number): void {
    const g = this.game;
    if (button === 2) return this.cancel();
    if (button !== 0) return;
    const b = g.ui.build;
    if (b) {
      this.updateGhost();
      if (b.cell) {
        const at = Game.cornerFor(b.kind, b.rot, b.cell);
        g.place(b.kind, g.ui.floor, at.cx, at.cz, b.rot);
      }
      return;
    }
    if (g.ui.rallyMode) {
      const p = this.groundAt(x, y);
      if (p) { g.state.security.rally = p; g.ui.rallyMode = false; }
      return;
    }
    g.select(this.pick(x, y));
  }

  private updateGhost(): void {
    const b = this.game.ui.build;
    if (!b) return;
    const p = this.pointer.inside ? this.groundAt(this.pointer.x, this.pointer.y) : null;
    b.cell = p && worldToCell(p.floor, p.x, p.z);
    if (!b.cell) { b.valid = false; return; }
    const at = Game.cornerFor(b.kind, b.rot, b.cell);
    const err = this.game.canPlace(b.kind, this.game.ui.floor, at.cx, at.cz, b.rot);
    b.valid = err === null;
    b.reason = err ?? '';
  }

  update(dt: number): void {
    const has = (...k: string[]): number => (k.some((x) => this.keys.has(x)) ? 1 : 0);
    const x = has('d', 'arrowright') - has('a', 'arrowleft');
    const y = has('w', 'arrowup') - has('s', 'arrowdown');
    if (x || y) { const v = this.rig.size * 0.9 * dt; this.rig.pan(x * v, y * v); }
    this.updateGhost();
    const over = this.pointer.inside && !this.down && !this.game.ui.build ? this.pick(this.pointer.x, this.pointer.y) : null;
    this.game.ui.hover = over;
    this.stage.canvas.style.cursor = this.game.ui.build || this.game.ui.rallyMode ? 'crosshair' : over ? 'pointer' : 'default';
  }
}

/** Opening view of each floor: shifted towards the far walls so the rooms behind them clear the top bar. */
const HOME: Record<Place['floor'], { x: number; z: number; size: number }> = {
  '1F': { x: -2.5, z: -2.5, size: 34 }, '2F': { x: -3, z: -3, size: 29 }, B1: { x: -1.5, z: -1.5, size: 31 },
};
export const floorHome = (floor: Place['floor']): { x: number; z: number; size: number } => HOME[floor];
