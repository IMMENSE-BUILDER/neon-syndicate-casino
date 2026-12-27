import * as THREE from 'three';
import { buildingCentre, footprint } from '../../core/grid';
import type { Building, CctvAlert, Patron } from '../../core/types';
import type { View, ViewContext } from '../../engine/view';
import { cameraOnline, coverageRays, covers } from '../coverage';
import { opsOf } from '../ops';
import { CAMERA_HEIGHT } from '../tuning';
import { bracketSprite, Labels } from './sprites';

const RAYS = 72;
const TEAL = new THREE.Color(0.12, 0.95, 0.88);
const RED = new THREE.Color(1.5, 0.1, 0.09);
const AMBER = new THREE.Color(0.9, 0.5, 0.12);
const HEAT_MAX = 160;

const coneMaterial = (): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending,
  uniforms: { color: { value: TEAL.clone() }, time: { value: 0 }, gain: { value: 1 } },
  vertexShader: `
    attribute vec3 info; varying vec3 vInfo;
    void main() { vInfo = info; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  // info: x = distance from apex or centre 0..1, y = bearing 0..1, z = 1 on the floor
  fragmentShader: `
    uniform vec3 color; uniform float time; uniform float gain; varying vec3 vInfo;
    void main() {
      float d = vInfo.x;
      float a;
      if (vInfo.z > 0.5) {
        float rim = smoothstep(0.965, 0.99, d);
        float sweep = pow(1.0 - fract(vInfo.y - time * 0.12), 10.0);
        a = 0.05 + 0.05 * d + rim * 0.5 + sweep * 0.12 + smoothstep(0.46, 0.4, d) * 0.1;
      } else {
        float streak = 0.86 + 0.14 * sin(vInfo.y * 150.8) * sin(vInfo.y * 62.8 + time * 0.6);
        float scan = smoothstep(0.03, 0.0, abs(fract(d - time * 0.22) - 0.5)) * 0.07;
        a = (mix(0.5, 0.1, pow(max(d, 0.0), 0.6)) + scan) * streak;
      }
      gl_FragColor = vec4(color * (1.0 + (1.0 - d) * 0.5 * (1.0 - vInfo.z)), a * gain);
    }`,
});

/** Share of the footprint radius lit by the visible beam; the floor disc shows full coverage. */
const BEAM = 0.46;

/** Beam from the camera head plus the wall-clipped floor it covers. */
function coneGeometry(rays: number[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const info: number[] = [];
  const reach = Math.max(...rays);
  const rim = (i: number, y: number, cap = Infinity): number[] => {
    const a = ((i % RAYS) / RAYS) * Math.PI * 2;
    const r = Math.min(cap, Math.max(0.05, rays[i % RAYS] - 0.03));
    return [Math.sin(a) * r, y, Math.cos(a) * r];
  };
  for (let i = 0; i < RAYS; i++) {
    const u = i / RAYS;
    const v = (i + 1) / RAYS;
    pos.push(0, CAMERA_HEIGHT, 0, ...rim(i, 0.05, reach * BEAM), ...rim(i + 1, 0.05, reach * BEAM), 0, 0.05, 0, ...rim(i, 0.05), ...rim(i + 1, 0.05));
    info.push(0, u, 0, 1, u, 0, 1, v, 0, 0, u, 1, 1, u, 1, 1, v, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
  return g;
}

const ringMaterial = (color: THREE.Color): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { color: { value: color.clone() }, time: { value: 0 } },
  vertexShader: 'varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform vec3 color; uniform float time; varying vec2 p;
    float band(float r, float at, float w) { return smoothstep(w, w * 0.35, abs(r - at)); }
    void main() {
      float r = length(p);
      float a = atan(p.y, p.x) / 6.28318 + 0.5;
      float arcs = step(0.12, fract(a * 4.0 + time * 0.08));
      float ticks = step(0.55, fract(a * 48.0 - time * 0.3));
      float v = band(r, 0.86, 0.035) * arcs * 1.5 + band(r, 0.75, 0.018) * 0.8 + band(r, 0.94, 0.03) * ticks * 0.5;
      v += smoothstep(0.86, 0.3, r) * 0.05 + smoothstep(1.0, 0.86, r) * smoothstep(0.7, 0.86, r) * 0.35;
      gl_FragColor = vec4(color * v * (0.85 + 0.15 * sin(time * 5.0)), 1.0);
    }`,
});

const flat = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);

interface Cone { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; key: string }
interface Mark { ring: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; box: THREE.Sprite }

/** CCTV cones, suspect markers, heat and win streaks. */
export class SurveillanceView implements View {
  readonly name = 'security-surveillance';
  private root = new THREE.Group();
  private cones = new Map<number, Cone>();
  private marks: Mark[] = [];
  private labels: Labels;
  private heat: THREE.InstancedMesh;
  private rally = new THREE.Mesh(flat, ringMaterial(new THREE.Color(1.6, 1.05, 0.3)));
  private t = 0;
  private m = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor(private ctx: ViewContext) {
    this.root.name = 'security-surveillance';
    this.labels = new Labels(this.root, ctx.stage.camera);
    ctx.stage.scene.add(this.root);
    this.heat = new THREE.InstancedMesh(flat, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 p; varying vec3 c; void main() { p = uv * 2.0 - 1.0; c = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 p; varying vec3 c; void main() { float r = 1.0 - min(1.0, length(p)); gl_FragColor = vec4(c * r * r * 1.3, 1.0); }',
    }), HEAT_MAX);
    this.heat.setColorAt(0, this.c);
    this.heat.count = 0;
    this.heat.frustumCulled = false;
    this.heat.renderOrder = 8;
    this.rally.renderOrder = 12;
    this.root.add(this.heat, this.rally);
  }

  update(dt: number): void {
    this.t += dt;
    const { game } = this.ctx;
    const s = game.state;
    const alerts = s.security.alerts.filter((a) => a.status === 'open' || a.status === 'dispatched');
    this.labels.begin();
    this.drawCones(alerts);
    this.drawHeat();
    this.drawMarks(alerts);
    const r = s.security.rally;
    this.rally.visible = !!r && r.floor === game.ui.floor;
    if (r && this.rally.visible) {
      this.rally.position.set(r.x, 0.07, r.z);
      this.rally.scale.setScalar(1.7);
      this.rally.material.uniforms.time.value = this.t;
      this.labels.put('RALLY POINT', 'rally', r.x, 1.5, r.z, this.scale(0.62));
    }
    this.labels.end();
  }

  /** Keeps tags readable at any zoom. */
  private scale(h: number): number { return h * THREE.MathUtils.clamp(this.ctx.rig.size / 24, 0.45, 1.5); }

  private drawCones(alerts: CctvAlert[]): void {
    const { game } = this.ctx;
    const s = game.state;
    const { floor, securityOverlay, selection } = game.ui;
    const suspects = s.patrons.filter((p) => p.floor === floor && alerts.some((a) => a.patronId === p.id));
    const hostile = s.intruders.filter((i) => i.floor === floor && !i.disguised && i.hp > 0);
    const seen = new Set<number>();
    for (const b of s.buildings) {
      if (b.kind !== 'camera' || b.floor !== floor) continue;
      if (!securityOverlay && !(selection?.type === 'building' && selection.id === b.id)) continue;
      seen.add(b.id);
      const on = cameraOnline(s, b);
      const mesh = this.cone(b);
      const u = mesh.material.uniforms;
      const hot = on && [...suspects, ...hostile].some((p) => covers(s, b, p));
      (u.color.value as THREE.Color).lerp(!on ? AMBER : hot ? RED : TEAL, 0.15);
      u.time.value = on ? this.t : 0;
      u.gain.value = on ? (hot ? 1.25 : 1) : 0.22;
    }
    for (const [id, c] of this.cones) {
      if (seen.has(id)) continue;
      this.root.remove(c.mesh);
      c.mesh.geometry.dispose();
      c.mesh.material.dispose();
      this.cones.delete(id);
    }
  }

  private cone(b: Building): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const s = this.ctx.game.state;
    const key = [b.level, b.cx, b.cz, b.rot, s.wings.join()].join('|');
    let c = this.cones.get(b.id);
    if (c?.key === key) return c.mesh;
    const geo = coneGeometry(coverageRays(s, b, RAYS));
    if (c) { c.mesh.geometry.dispose(); c.mesh.geometry = geo; c.key = key; } else {
      const mesh = new THREE.Mesh(geo, coneMaterial());
      mesh.renderOrder = 20;
      this.root.add(mesh);
      this.cones.set(b.id, (c = { mesh, key }));
    }
    const o = buildingCentre(b);
    c.mesh.position.set(o.x, 0, o.z);
    return c.mesh;
  }

  /** Warm patches under people whose betting looks odd, and tags on winning streaks. */
  private drawHeat(): void {
    const { game } = this.ctx;
    this.heat.count = 0;
    if (!game.ui.securityOverlay) return;
    const score = opsOf(game.state).score;
    for (const p of game.state.patrons) {
      if (p.floor !== game.ui.floor || p.state === 'gone') continue;
      const v = Math.max(score[p.id] ?? 0, p.suspicion * 0.8);
      if (v > 0.12 && this.heat.count < HEAT_MAX) {
        const k = Math.min(1, v / 0.6);
        this.m.makeScale(0.9 + k * 0.9, 1, 0.9 + k * 0.9).setPosition(p.x, 0.045, p.z);
        this.heat.setMatrixAt(this.heat.count, this.m);
        this.heat.setColorAt(this.heat.count++, this.c.setRGB(0.5 + k * 0.9, 0.42 * (1 - k) + 0.05, 0.03));
      }
      const n = streak(p);
      if (n >= 3) this.labels.put(`${n} WINS`, 'streak', p.x, 2.15, p.z, this.scale(0.5));
    }
    this.heat.instanceMatrix.needsUpdate = true;
    this.heat.instanceColor!.needsUpdate = true;
  }

  private drawMarks(alerts: CctvAlert[]): void {
    const { game } = this.ctx;
    const s = game.state;
    let n = 0;
    for (const a of alerts) {
      const p = s.patrons.find((x) => x.id === a.patronId);
      if (!p || p.floor !== game.ui.floor || p.state === 'gone') continue;
      const table = p.state === 'playing' ? game.building(p.targetId) : undefined;
      const o = table ? buildingCentre(table) : p;
      const f = table && footprint(table.kind, table.rot);
      const r = f ? Math.max(f.w, f.d) * 0.5 + 1.1 : 1.3;
      this.mark(n++, o.x, o.z, r, p.x, p.z, SEATED.has(p.pose) ? 1.55 : 1.95);
      const text = a.status === 'dispatched' ? 'TARGET: SECURITY EN ROUTE' : `TARGET: ${a.reason.split(/[:.,(]/)[0].trim()}`;
      this.tag(text.toUpperCase(), p.x, p.z);
    }
    if (game.state.security.heist.stage === 'recon') for (const i of s.intruders) {
      if (i.disguised || i.hp <= 0 || i.floor !== game.ui.floor) continue;
      this.mark(n++, i.x, i.z, 1.3, i.x, i.z, 1.95);
      this.tag('TARGET: SABOTEUR', i.x, i.z);
    }
    for (let i = n; i < this.marks.length; i++) this.marks[i].ring.visible = this.marks[i].box.visible = false;
  }

  /** Label placed below the target on screen, whatever the view rotation. */
  private tag(text: string, x: number, z: number): void {
    const yaw = this.ctx.rig.yaw;
    const d = this.scale(1.5) + 0.7;
    this.labels.put(`[ ${text} ]`, 'target', x + Math.sin(yaw) * d, 0.1, z + Math.cos(yaw) * d, this.scale(0.66));
  }

  private mark(i: number, x: number, z: number, r: number, px: number, pz: number, h: number): void {
    let k = this.marks[i];
    if (!k) {
      k = { ring: new THREE.Mesh(flat, ringMaterial(new THREE.Color(3.2, 0.16, 0.13))), box: bracketSprite() };
      k.ring.renderOrder = 12;
      this.marks.push(k);
      this.root.add(k.ring, k.box);
    }
    k.ring.visible = k.box.visible = true;
    k.ring.position.set(x, 0.07, z);
    k.ring.scale.setScalar(r * 1.15);
    k.ring.material.uniforms.time.value = this.t;
    k.box.position.set(px, h / 2, pz);
    k.box.scale.set(1.25, h + 0.35, 1);
  }
}

const SEATED = new Set<string>(['sit', 'play']);

/** Wins in a row up to the latest round. */
export function streak(p: Patron): number {
  let n = 0;
  for (let i = p.history.length - 1; i >= 0 && p.history[i].net > 0; i--) n++;
  return n;
}
