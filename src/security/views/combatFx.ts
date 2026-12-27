import * as THREE from 'three';
import { cellToWorld, CHECKPOINTS, LANDMARKS } from '../../core/floors';
import { buildingCentre } from '../../core/grid';
import type { GameEvents, Place } from '../../core/types';
import type { View, ViewContext } from '../../engine/view';
import { dist } from '../movement';
import { opsOf } from '../ops';
import { CAMERA_HEIGHT } from '../tuning';
import { Particles } from './particles';

const GUN_Y = 1.32;
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Tracers, muzzle flashes, sparks, smoke, blasts and dropped loot. */
export class CombatFxView implements View {
  readonly name = 'security-combat-fx';
  private glow = new Particles(900, true);
  private smoke = new Particles(320, false);
  private flash = new THREE.PointLight(0xffb45a, 0, 9, 1.6);
  private bags = new THREE.Group();
  private bagParts: [THREE.BufferGeometry, THREE.Material, number, number, number][];
  private weld = 0;
  private drawnAt = 0;

  constructor(private ctx: ViewContext) {
    this.flash.position.y = 1.5;
    ctx.stage.scene.add(this.glow.mesh, this.smoke.mesh, this.flash, this.bags);
    const cloth = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.9 });
    const cash = new THREE.MeshStandardMaterial({ color: 0x8fae7c, roughness: 0.8 });
    const strap = new THREE.MeshStandardMaterial({ color: 0xb08a3c, metalness: 0.7, roughness: 0.4 });
    this.bagParts = [
      [new THREE.CapsuleGeometry(0.2, 0.42, 6, 12).rotateZ(Math.PI / 2), cloth, 0, 0.2, 0],
      [new THREE.BoxGeometry(0.34, 0.1, 0.17), cash, 0.03, 0.39, 0],
      [new THREE.TorusGeometry(0.205, 0.018, 6, 18).rotateY(Math.PI / 2), strap, -0.16, 0.2, 0],
      [new THREE.TorusGeometry(0.205, 0.018, 6, 18).rotateY(Math.PI / 2), strap, 0.2, 0.2, 0],
    ];
    const { bus } = ctx.game;
    bus.on('shot', (e) => this.shot(e));
    bus.on('explosion', ({ at }) => this.blast(at));
    bus.on('floorChanged', () => { this.glow.clear(); this.smoke.clear(); this.flash.intensity = 0; });
  }

  private here(p: Place): boolean { return p.floor === this.ctx.game.ui.floor; }
  /** False while time is being skipped without rendering, which would pile effects into one frame. */
  private live(p: Place): boolean { return this.here(p) && this.ctx.game.state.time - this.drawnAt < 0.6; }

  private light(x: number, z: number, power: number, reach: number): void {
    this.flash.position.set(x, 1.5, z);
    this.flash.intensity = Math.max(this.flash.intensity, power);
    this.flash.distance = reach;
  }

  private shot({ from, to, hit }: GameEvents['shot']): void {
    if (!this.live(from)) return;
    const len = Math.max(0.1, Math.hypot(to.x - from.x, to.z - from.z));
    const dx = (to.x - from.x) / len;
    const dz = (to.z - from.z) / len;
    const x = from.x + dx * 0.8;
    const z = from.z + dz * 0.8;
    const far = Math.max(0.5, len - 0.8 + (hit ? 0 : 0.7));
    const ex = x + dx * far + (hit ? 0 : -dz * rnd(-0.5, 0.5));
    const ez = z + dz * far + (hit ? 0 : dx * rnd(-0.5, 0.5));
    const ey = hit ? 1.15 : rnd(0.5, 1.7);
    this.glow.add({ x: (x + ex) / 2, y: (GUN_Y + ey) / 2, z: (z + ez) / 2, ax: ex - x, ay: ey - GUN_Y, az: ez - z, size: 0.028, r: 5, g: 3.1, b: 1.2, a: 0.85, life: 0.09 });
    this.glow.add({ x: x + dx * 0.25, y: GUN_Y, z: z + dz * 0.25, ax: dx * 0.8, ay: 0, az: dz * 0.8, size: 0.15, r: 4.5, g: 2.5, b: 0.8, life: 0.07 });
    this.glow.add({ x, y: GUN_Y, z, size: 0.26, grow: 1.5, r: 2.2, g: 1.1, b: 0.35, life: 0.07 });
    this.smoke.add({ x: x + dx * 0.2, y: GUN_Y, z: z + dz * 0.2, vx: dx * 0.7, vy: 0.35, vz: dz * 0.7, size: 0.12, grow: 0.7, r: 0.5, g: 0.49, b: 0.48, a: 0.11, life: 1.3, drag: 1.5 });
    this.sparks(ex, ey, ez, hit ? 5 : 9, hit ? 2 : 3.4, -dx, -dz);
    if (!hit) this.smoke.add({ x: ex, y: ey, z: ez, vy: 0.2, size: 0.1, grow: 0.5, r: 0.42, g: 0.4, b: 0.38, a: 0.2, life: 0.9 });
    this.light(x, z, 14, 6);
  }

  private sparks(x: number, y: number, z: number, n: number, speed: number, dx = 0, dz = 0): void {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = rnd(0.3, 1) * speed;
      this.glow.add({ x, y, z, vx: Math.cos(a) * v * 0.7 + dx * v, vy: rnd(0.2, 1) * speed, vz: Math.sin(a) * v * 0.7 + dz * v, size: 0.02, r: 5, g: rnd(1.8, 3.2), b: 0.6, life: rnd(0.2, 0.55), gravity: 9 });
    }
  }

  private blast(at: Place): void {
    if (!this.live(at)) return;
    this.sparks(at.x, 1, at.z, 90, 6.5);
    for (let i = 0; i < 5; i++) this.glow.add({ x: at.x + rnd(-0.4, 0.4), y: rnd(0.6, 1.6), z: at.z + rnd(-0.4, 0.4), size: 0.5, grow: 4, r: 6, g: 2.7, b: 0.7, life: rnd(0.15, 0.35) });
    for (let i = 0; i < 26; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = rnd(0.6, 2.6);
      const g = rnd(0.16, 0.34);
      this.smoke.add({ x: at.x, y: rnd(0.3, 1.4), z: at.z, vx: Math.cos(a) * v, vy: rnd(0.3, 1), vz: Math.sin(a) * v, size: rnd(0.3, 0.6), grow: 0.6, r: g, g, b: g * 1.05, a: 0.5, life: rnd(1.6, 3.6), drag: 1.7 });
    }
    this.light(at.x, at.z, 160, 16);
    this.ctx.rig.shake(0.55);
  }

  update(dt: number, simDt: number): void {
    const { game } = this.ctx;
    this.drawnAt = game.state.time;
    this.flash.intensity *= Math.exp(-dt * 22);
    if (this.flash.intensity < 0.05) this.flash.intensity = 0;
    this.weld += simDt;
    if (simDt > 0 && this.weld > 0.07) { this.weld = 0; this.work(); }
    this.glow.update(simDt);
    this.smoke.update(simDt);
    const bags = opsOf(game.state).bags.filter((b) => this.here(b.at));
    while (this.bags.children.length < bags.length) {
      const g = new THREE.Group();
      for (const [geo, mat, x, y, z] of this.bagParts) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); }
      this.bags.add(g);
    }
    this.bags.children.forEach((g, i) => {
      g.visible = i < bags.length;
      if (g.visible) { g.position.set(bags[i].at.x, 0, bags[i].at.z); g.rotation.y = bags[i].id; }
    });
  }

  /** Cutting and drilling sparks, and shorted cameras. */
  private work(): void {
    const { game } = this.ctx;
    const floor = game.ui.floor;
    for (const i of game.state.intruders) {
      if (i.floor !== floor || i.pose !== 'repair' || i.disguised || i.hp <= 0) continue;
      const gate = i.task.startsWith('cutting') ? CHECKPOINTS.find((c) => (opsOf(game.state).cutting ?? []).includes(c.id) && dist(i, cellToWorld('B1', c.cells[0].cx, c.cells[0].cz)) < 7) : undefined;
      if (!gate && !i.task.startsWith('cracking')) continue;
      const near = (gate ?? (i.task.endsWith('vault') ? LANDMARKS.vaultDoor : null))?.cells
        .map((c) => cellToWorld('B1', c.cx, c.cz)).sort((a, b) => Math.hypot(a.x - i.x, a.z - i.z) - Math.hypot(b.x - i.x, b.z - i.z))[0];
      const d = near ? Math.max(0.1, Math.hypot(near.x - i.x, near.z - i.z)) : 1;
      const dx = near ? (near.x - i.x) / d : Math.sin(i.heading);
      const dz = near ? (near.z - i.z) / d : Math.cos(i.heading);
      const x = i.x + dx * Math.min(0.75, d);
      const z = i.z + dz * Math.min(0.75, d);
      this.sparks(x, 0.95, z, 4, 2.6, -dx * 0.6, -dz * 0.6);
      this.glow.add({ x, y: 0.95, z, size: rnd(0.12, 0.22), r: 3, g: 4, b: 6, life: 0.09 });
      if (Math.random() < 0.3) this.smoke.add({ x, y: 1, z, vy: 0.5, size: 0.12, grow: 0.35, r: 0.4, g: 0.4, b: 0.42, a: 0.25, life: 1.6 });
    }
    for (const { at, until } of opsOf(game.state).smoke) {
      if (at.floor !== floor) continue;
      const g = rnd(0.42, 0.56);
      const left = until - game.state.time;
      for (let k = 0; k < 2; k++) this.smoke.add({
        x: at.x + rnd(-1.9, 1.9), y: rnd(0.15, 1.3), z: at.z + rnd(-1.9, 1.9), vx: rnd(-0.25, 0.25), vy: rnd(0.05, 0.25), vz: rnd(-0.25, 0.25),
        size: rnd(0.5, 0.9), grow: 0.45, r: g, g, b: g * 1.04, a: 0.3 * Math.min(1, left / 4), life: rnd(1.8, 3), drag: 0.8,
      });
    }
    for (const b of game.state.buildings) {
      if (b.kind !== 'camera' || b.floor !== floor || b.status !== 'sabotaged' || Math.random() > 0.05) continue;
      const c = buildingCentre(b);
      this.sparks(c.x, CAMERA_HEIGHT, c.z, 7, 1.6);
      this.smoke.add({ x: c.x, y: CAMERA_HEIGHT, z: c.z, vy: 0.4, size: 0.1, grow: 0.3, r: 0.3, g: 0.3, b: 0.32, a: 0.35, life: 1.8 });
    }
  }
}
