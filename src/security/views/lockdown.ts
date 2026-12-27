import * as THREE from 'three';
import { cellToWorld, CHECKPOINTS } from '../../core/floors';
import type { Game } from '../../core/game';
import type { View, ViewContext } from '../../engine/view';
import { barricadeUp, heistHot, lasersArmed } from '../facility';
import { opsOf } from '../ops';
import { BARRICADES, SHUTTER_HP } from '../tuning';

/** Lamp cell, and the direction its wall faces. */
const LAMPS: [number, number, number, number][] = [
  [19, 16, 0, 1], [26, 16, 0, 1], [13, 18, 1, 0], [13, 25, 1, 0], [17, 4, 1, 0], [17, 12, 1, 0], [24, 1, 0, 1], [33, 17, 1, 0], [38, 13, 0, 1], [33, 26, 1, 0], [6, 16, 0, 1],
];
const LAMP_Y = 2.15;
const SHUTTER_H = 0.95;
const WALL_POST = 2.3;

function stripes(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d9a21c';
  g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#15161a';
  for (let x = -64; x < 256; x += 64) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 32, 64); g.lineTo(x + 96, 0); g.lineTo(x + 64, 0); g.fill(); }
  g.fillStyle = 'rgba(30,24,18,0.28)';
  for (let i = 0; i < 240; i++) g.fillRect(Math.random() * 256, Math.random() * 64, Math.random() * 9, 1.5);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

const beamMaterial = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { gain: { value: 0 } },
  vertexShader: 'varying vec2 p; void main() { p = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float gain; varying vec2 p; void main() { float a = p.y * p.y * smoothstep(0.0, 0.35, p.x) * smoothstep(1.0, 0.65, p.x); gl_FragColor = vec4(vec3(1.7, 0.09, 0.06) * a * gain, 1.0); }',
});
const poolMaterial = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { gain: { value: 0 } },
  vertexShader: 'varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float gain; varying vec2 p; void main() { float r = 1.0 - min(1.0, length(p)); gl_FragColor = vec4(vec3(0.55, 0.018, 0.014) * r * r * gain, 1.0); }',
});

interface Gate { id: string; door: THREE.Group; slats: THREE.MeshStandardMaterial; beams: THREE.Mesh[]; posts: THREE.Group; up: number; armed: number }

/** B1 lockdown hardware: shutters, laser grids, barricades and alarm lamps. */
export class LockdownView implements View {
  readonly name = 'security-lockdown';
  private root = new THREE.Group();
  private gates: Gate[] = [];
  private barriers: { group: THREE.Group; up: number }[] = [];
  private lamps: { lens: THREE.MeshStandardMaterial; sweep: THREE.Group }[] = [];
  private lights: THREE.PointLight[] = [];
  private alarm = 0;
  private t = 0;
  private laser = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.025, 0.02), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private steel = new THREE.MeshStandardMaterial({ color: 0x4a5058, metalness: 0.75, roughness: 0.42 });
  private dark = new THREE.MeshStandardMaterial({ color: 0x22262b, metalness: 0.6, roughness: 0.5 });
  private concrete = new THREE.MeshStandardMaterial({ color: 0x85857f, roughness: 0.95 });
  private hazard = new THREE.MeshStandardMaterial({ map: stripes(), metalness: 0.3, roughness: 0.6 });

  constructor(private ctx: ViewContext) {
    ctx.stage.floors.B1.add(this.root);
    this.buildGates();
    this.buildBarricades();
    this.buildLamps();
    // Kept in the scene at zero intensity so the light count never changes mid-game.
    for (const [cx, cz] of [[22, 19], [21, 6], [36, 20]]) {
      const l = new THREE.PointLight(0xff1a10, 0, 17, 1.3);
      const p = cellToWorld('B1', cx, cz);
      l.position.set(p.x, 2.6, p.z);
      this.lights.push(l);
      ctx.stage.scene.add(l);
    }
  }

  private box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    return o;
  }

  private buildGates(): void {
    for (const c of CHECKPOINTS) {
      const a = cellToWorld('B1', c.cells[0].cx, c.cells[0].cz);
      const b = cellToWorld('B1', c.cells[c.cells.length - 1].cx, c.cells[c.cells.length - 1].cz);
      const len = c.cells.length;
      const g = new THREE.Group();
      g.position.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
      if (c.axis === 'z') g.rotation.y = Math.PI / 2;
      const slats = this.steel.clone();
      const door = new THREE.Group();
      for (let i = 0; i < 4; i++) door.add(this.box(len - 0.1, SHUTTER_H / 4 - 0.025, i % 2 ? 0.16 : 0.2, slats, 0, SHUTTER_H * (i + 0.5) / 4, 0));
      door.add(this.box(len - 0.06, 0.12, 0.25, this.hazard, 0, SHUTTER_H, 0));
      for (let x = -len / 2 + 0.5; x < len / 2; x += 1) door.add(this.box(0.09, SHUTTER_H, 0.25, this.dark, x, SHUTTER_H / 2, 0));
      const posts = new THREE.Group();
      const beams: THREE.Mesh[] = [];
      for (const e of [-1, 1]) {
        posts.add(this.box(0.16, WALL_POST, 0.3, this.dark, e * (len / 2 - 0.08), WALL_POST / 2, 0));
        for (let k = 0; k < 8; k++) posts.add(this.box(0.05, 0.06, 0.09, this.laser, e * (len / 2 - 0.18), 0.32 + k * 0.25, 0.09));
      }
      for (let k = 0; k < 8; k++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(len - 0.3, 0.022, 0.022), this.laser);
        m.position.set(0, 0.32 + k * 0.25, 0.14);
        m.renderOrder = 30;
        beams.push(m);
      }
      g.add(this.box(len, 0.02, 0.34, this.hazard, 0, 0.012, 0), door, posts, ...beams);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(len + 6, 8).rotateX(-Math.PI / 2), poolMaterial);
      pool.position.y = 0.035;
      pool.renderOrder = 7;
      g.add(pool);
      this.root.add(g);
      this.gates.push({ id: c.id, door, slats, beams, posts, up: 0, armed: 0 });
    }
  }

  private buildBarricades(): void {
    const s = new THREE.Shape([[-0.34, 0], [0.34, 0], [0.3, 0.18], [0.14, 0.42], [0.1, 0.98], [-0.1, 0.98], [-0.14, 0.42], [-0.3, 0.18]].map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(s, { depth: 1.86, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }).translate(0, 0, -0.93);
    for (const b of BARRICADES) {
      const p = b.cells.map((c) => cellToWorld('B1', c.cx, c.cz));
      const group = new THREE.Group();
      group.position.set((p[0].x + p[1].x) / 2, 0, (p[0].z + p[1].z) / 2);
      if (b.axis === 'x') group.rotation.y = Math.PI / 2;
      const body = new THREE.Mesh(geo, this.concrete);
      body.castShadow = body.receiveShadow = true;
      group.add(body, this.box(0.24, 0.13, 1.9, this.hazard, 0, 0.9, 0));
      group.visible = false;
      this.root.add(group);
      this.barriers.push({ group, up: 0 });
    }
  }

  private buildLamps(): void {
    const dome = new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
    const fan = new THREE.BufferGeometry();
    const w = 1.1;
    fan.setAttribute('position', new THREE.Float32BufferAttribute([-0.05, 0, 0.1, 0.05, 0, 0.1, w, 0, 3, -w, 0, 3], 3));
    fan.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    fan.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [cx, cz, dx, dz] of LAMPS) {
      const p = cellToWorld('B1', cx, cz);
      const g = new THREE.Group();
      g.position.set(p.x - dx * 0.47, LAMP_Y, p.z - dz * 0.47);
      g.rotation.y = Math.atan2(dx, dz);
      const lens = new THREE.MeshStandardMaterial({ color: 0x5a0a08, emissive: 0xff1c10, emissiveIntensity: 0, roughness: 0.25 });
      const bulb = new THREE.Mesh(dome, lens);
      bulb.position.z = 0.06;
      const sweep = new THREE.Group();
      sweep.position.z = 0.1;
      for (let k = 0; k < 2; k++) {
        const holder = new THREE.Group();
        holder.rotation.y = k * Math.PI;
        const m = new THREE.Mesh(fan, beamMaterial);
        m.rotation.x = 0.35;
        m.renderOrder = 32;
        holder.add(m);
        sweep.add(holder);
      }
      g.add(this.box(0.34, 0.34, 0.09, this.dark, 0, 0, 0.02), bulb, sweep);
      this.root.add(g);
      this.lamps.push({ lens, sweep });
    }
  }

  update(dt: number, simDt: number): void {
    const { game } = this.ctx;
    this.t += simDt;
    const here = game.ui.floor === 'B1';
    const ease = (v: number, to: number, rate: number): number => v + Math.sign(to - v) * Math.min(Math.abs(to - v), dt * rate);
    this.alarm = ease(this.alarm, game.state.security.lockdown || heistHot(game) ? 1 : 0, 2);
    this.lights.forEach((l, i) => { l.intensity = here ? this.alarm * (20 + 9 * Math.sin(this.t * 4.4 + i * 2)) : 0; });
    if (!here) return;
    beamMaterial.uniforms.gain.value = this.alarm * 0.75;
    poolMaterial.uniforms.gain.value = this.alarm * (0.8 + 0.2 * Math.sin(this.t * 4.4));
    this.lamps.forEach((l, i) => {
      l.lens.emissiveIntensity = this.alarm * (3.2 + 2.2 * Math.sin(this.t * 4.4 + i));
      l.sweep.visible = this.alarm > 0.01;
      l.sweep.rotation.y = this.t * 3.4 + i * 1.3;
    });
    this.drawGates(game, ease);
    this.barriers.forEach((b, i) => {
      b.up = ease(b.up, barricadeUp(game, BARRICADES[i]) ? 1 : 0, 1.6);
      b.group.visible = b.up > 0.01;
      b.group.position.y = (b.up - 1) * 1.02;
    });
  }

  private drawGates(game: Game, ease: (v: number, to: number, rate: number) => number): void {
    const s = game.state.security;
    const ops = opsOf(game.state);
    const on = lasersArmed(game);
    const full = SHUTTER_HP[s.vaultUpgrades.blastDoors];
    for (const g of this.gates) {
      const hp = ops.shutters[g.id] ?? 0;
      g.up = ease(g.up, s.lockdown && hp > 0 ? 1 : 0, 1.8);
      g.armed = ease(g.armed, on ? 1 : 0, 2.5);
      g.door.visible = g.up > 0.01;
      g.door.position.y = (g.up - 1) * (SHUTTER_H + 0.08);
      const heat = ops.cutting?.includes(g.id) ? 1 - hp / full : 0;
      g.slats.emissive.setRGB(1, 0.28, 0.05);
      g.slats.emissiveIntensity = heat * 0.7;
      g.posts.children.forEach((c) => { if ((c as THREE.Mesh).material === this.laser) c.visible = g.armed > 0.05; });
      const flicker = 0.9 + 0.1 * Math.sin(this.t * 31);
      g.beams.forEach((b, i) => {
        const reach = THREE.MathUtils.clamp(g.armed * 1.6 - i * 0.08, 0, 1);
        b.visible = reach > 0.01 && i < 2 + s.vaultUpgrades.lasers * 2;
        b.scale.set(reach, flicker, flicker);
      });
    }
  }
}
