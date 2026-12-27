import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import type { Game } from '../core/game';
import { buildingCentre, footprint, spotToWorld } from '../core/grid';
import type { Building, FloorId, Place } from '../core/types';
import { Builder, surf } from './geo';
import { Pool } from './instances';
import type { Materials } from './material';

interface Bit { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; spin: number; kind: 'coin' | 'spark' | 'smoke'; color: THREE.Color; floor: FloorId; drag: number; fall: number; bounce: boolean }
interface Wave { x: number; z: number; t: number; max: number; r: number; color: THREE.Color; floor: FloorId }

const GOLD = new THREE.Color('#ffce5a');
const CONFETTI = ['#ff3fae', '#ffc63a', '#3fe0ff', '#8a5cff', '#ffffff'].map((c) => new THREE.Color(c));
const LIMIT = 1400;

/** Short-lived particles and shock rings raised by game events. */
export class Effects {
  readonly root = new THREE.Group();
  private bits: Bit[] = [];
  private waves: Wave[] = [];
  private coins: Pool;
  private sparks: Pool;
  private rings: Pool;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor(private game: Game, mats: Materials, private camera: THREE.Camera) {
    const coin = new Builder().cyl(surf('#ffd060', 0.2, 1, { emis: 0.9 }), 0.045, 0.045, 0.012, 0, -0.006, 0, 12).build();
    this.coins = new Pool(coin, mats.furniture, 700);
    const soft = (fragment: string): THREE.ShaderMaterial => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: 'attribute vec4 iState; varying vec2 vUv; varying vec4 vS; varying vec3 vC; void main(){ vUv=uv*2.0-1.0; vS=iState; vC=instanceColor; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.0); }',
      fragmentShader: `varying vec2 vUv; varying vec4 vS; varying vec3 vC; void main(){ ${fragment} }`,
    });
    this.sparks = new Pool(new THREE.PlaneGeometry(1, 1), soft('float r=length(vUv); float g=exp(-r*r*5.0)*(1.0-smoothstep(0.8,1.0,r)); gl_FragColor=vec4(vC*g*vS.x*mix(3.2,0.5,vS.y), g*vS.x*vS.y*0.6);'), 1000, { colors: true, order: 8 });
    this.rings = new Pool(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), soft('float r=length(vUv); float g=exp(-pow((r-0.86)*16.0,2.0))+exp(-pow((r-0.7)*7.0,2.0))*0.3; gl_FragColor=vec4(vC*g*vS.x*1.8,0.0);'), 40, { colors: true, order: 7 });
    this.root.add(this.coins.mesh, this.sparks.mesh, this.rings.mesh);

    game.bus.on('jackpot', ({ building, patron }) => {
      const i = building.seats.indexOf(patron.id);
      const at = i >= 0 ? spotToWorld(building, CATALOG[building.kind].seats[i]) : buildingCentre(building);
      this.jackpot(at);
    });
    game.bus.on('buildingPlaced', ({ building }) => this.settle(building));
    game.bus.on('buildingUpgraded', ({ building }) => this.upgrade(building));
    game.bus.on('buildingRemoved', ({ building }) => { const c = buildingCentre(building); this.dust(c, 26, 1.2); });
    game.bus.on('buildingStatus', ({ building }) => { if (building.status === 'sabotaged' || building.status === 'jammed') this.electric(buildingCentre(building), CATALOG[building.kind].height * 0.7); });
    game.bus.on('explosion', ({ at }) => this.explode(at));
    game.bus.on('wingUnlocked', ({ wing }) => { const x = wing === 'west' ? -20 : wing === 'east' ? 20 : 14; for (let k = -3; k <= 3; k++) this.dust({ floor: wing === 'suites' ? '2F' : '1F', x, z: k * 4 }, 14, 2); });
  }

  private emit(b: Partial<Bit> & Pick<Bit, 'x' | 'y' | 'z' | 'kind' | 'floor'>): void {
    if (this.bits.length >= LIMIT) return;
    this.bits.push({ vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.1, spin: Math.random() * 6, color: GOLD, drag: 0.6, fall: 6, bounce: false, ...b });
  }

  jackpot(at: Place): void {
    for (let i = 0; i < 110; i++) {
      const a = Math.random() * 6.283, v = 0.5 + Math.random() * 1.9;
      this.emit({ x: at.x, y: 1.35, z: at.z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 3.2 + Math.random() * 3.2, kind: 'coin', floor: at.floor, max: 2.6 + Math.random() * 1.2, size: 1.5 + Math.random() * 0.9, fall: 8, bounce: true });
    }
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * 6.283, v = 0.6 + Math.random() * 2.6;
      this.emit({ x: at.x, y: 1.6, z: at.z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 1.5 + Math.random() * 4, kind: 'spark', floor: at.floor, max: 0.9 + Math.random() * 1.2, size: 0.07 + Math.random() * 0.16, fall: 3.2, color: CONFETTI[i % 5], drag: 1.2 });
    }
    for (let k = 0; k < 3; k++) this.waves.push({ x: at.x, z: at.z, t: -k * 0.16, max: 0.95, r: 2.6 + k * 0.5, color: CONFETTI[k], floor: at.floor });
  }

  private settle(b: Building): void {
    const c = buildingCentre(b), f = footprint(b.kind, b.rot);
    for (let i = 0; i < 34; i++) {
      const t = Math.random() * 2 - 1, side = i % 4;
      const x = side < 2 ? (side ? 1 : -1) : t, z = side < 2 ? t : side === 2 ? 1 : -1;
      this.emit({ x: c.x + (x * f.w) / 2, y: 0.06, z: c.z + (z * f.d) / 2, vx: x * 1.1, vz: z * 1.1, vy: 0.3 + Math.random() * 0.4, kind: 'smoke', floor: b.floor, max: 0.7 + Math.random() * 0.4, size: 0.35, fall: 0, drag: 2.6, color: new THREE.Color('#b89a78') });
    }
    this.waves.push({ x: c.x, z: c.z, t: 0, max: 0.6, r: Math.max(f.w, f.d) * 0.85, color: GOLD, floor: b.floor });
  }

  private upgrade(b: Building): void {
    const c = buildingCentre(b), f = footprint(b.kind, b.rot);
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * 6.283 * 3 + (Math.random() - 0.5) * 0.5;
      this.emit({ x: c.x + (Math.sin(a) * f.w) / 2, y: (i / 120) * 0.6 + Math.random() * 0.4, z: c.z + (Math.cos(a) * f.d) / 2, vx: -Math.sin(a) * 0.4, vz: -Math.cos(a) * 0.4, vy: 1 + (i / 120) * 2.2 + Math.random() * 0.8, kind: 'spark', floor: b.floor, max: 0.9 + Math.random() * 0.8, size: 0.06 + Math.random() * 0.1, fall: -0.4, drag: 0.8, color: i % 3 ? GOLD : CONFETTI[4] });
    }
    for (let k = 0; k < 2; k++) this.waves.push({ x: c.x, z: c.z, t: -k * 0.2, max: 0.9, r: Math.max(f.w, f.d), color: GOLD, floor: b.floor });
  }

  private dust(at: Place, n: number, r: number): void {
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, v = Math.random() * r; this.emit({ x: at.x + Math.sin(a) * v * 0.6, y: 0.2 + Math.random() * 0.6, z: at.z + Math.cos(a) * v * 0.6, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 0.5, kind: 'smoke', floor: at.floor, max: 1, size: 0.5, fall: 0, drag: 2, color: new THREE.Color('#a89880') }); }
  }

  private electric(at: Place, y: number): void {
    for (let i = 0; i < 80; i++) { const a = Math.random() * 6.283, v = 1 + Math.random() * 3.4; this.emit({ x: at.x, y, z: at.z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 1.4 + Math.random() * 3, kind: 'spark', floor: at.floor, max: 0.5 + Math.random() * 0.7, size: 0.07 + Math.random() * 0.13, fall: 7, color: new THREE.Color(i % 3 ? '#7fd4ff' : '#ffd070') }); }
    for (let i = 0; i < 16; i++) this.emit({ x: at.x + Math.random() - 0.5, y: y + Math.random() * 0.4, z: at.z + Math.random() - 0.5, vy: 0.5 + Math.random() * 0.5, kind: 'smoke', floor: at.floor, max: 1.4 + Math.random() * 1.2, size: 0.55, fall: -0.2, drag: 1, color: new THREE.Color('#38342f') });
    this.waves.push({ x: at.x, z: at.z, t: 0, max: 0.5, r: 1.8, color: new THREE.Color('#7fd4ff'), floor: at.floor });
  }

  private explode(at: Place): void {
    for (let i = 0; i < 90; i++) { const a = Math.random() * 6.283, v = 1 + Math.random() * 5; this.emit({ x: at.x, y: 1, z: at.z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: Math.random() * 5, kind: 'spark', floor: at.floor, max: 0.5 + Math.random() * 0.6, size: 0.1 + Math.random() * 0.25, fall: 6, color: new THREE.Color(i % 2 ? '#ff8a2a' : '#ffd890') }); }
    for (let i = 0; i < 40; i++) { const a = Math.random() * 6.283, v = Math.random() * 2; this.emit({ x: at.x, y: 0.6 + Math.random(), z: at.z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 0.8, kind: 'smoke', floor: at.floor, max: 1.8 + Math.random(), size: 1.1, fall: -0.3, drag: 1.4, color: new THREE.Color('#4a4640') }); }
    this.waves.push({ x: at.x, z: at.z, t: 0, max: 0.7, r: 4, color: new THREE.Color('#ff9a3a'), floor: at.floor });
  }

  update(dt: number): void {
    const floor = this.game.ui.floor;
    const { m, q, p, s, e } = this;
    this.coins.begin(); this.sparks.begin(); this.rings.begin();
    let n = 0;
    for (const b of this.bits) {
      b.life += dt;
      if (b.life >= b.max) continue;
      this.bits[n++] = b;
      const d = Math.exp(-b.drag * dt);
      b.vx *= d; b.vz *= d; b.vy -= b.fall * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.y < 0.015 && b.bounce) { b.y = 0.015; b.vy = Math.abs(b.vy) > 0.6 ? Math.abs(b.vy) * 0.38 : 0; b.vx *= 0.6; b.vz *= 0.6; }
      if (b.floor !== floor) continue;
      const k = b.life / b.max;
      p.set(b.x, b.y, b.z);
      if (b.kind === 'coin') {
        const flying = b.vy !== 0;
        q.setFromEuler(e.set(flying ? b.life * 13 + b.spin : 0, b.spin, flying ? b.life * 7 : 0));
        this.coins.push(m.compose(p, q, s.setScalar(b.size * Math.min(1, (1 - k) * 5))));
      } else {
        const smoke = b.kind === 'smoke';
        this.sparks.push(m.compose(p, this.camera.quaternion, s.setScalar(b.size * (smoke ? 1 + k * 1.6 : 1) * 2)), (smoke ? 0.55 : 1) * (1 - k), smoke ? 1 : 0, 0, 0, b.color);
      }
    }
    this.bits.length = n;
    this.waves = this.waves.filter((w) => (w.t += dt) < w.max);
    for (const w of this.waves) if (w.floor === floor && w.t > 0) { const k = w.t / w.max; m.makeScale(w.r * (1 - (1 - k) ** 3), 1, w.r * (1 - (1 - k) ** 3)).setPosition(w.x, 0.03, w.z); this.rings.push(m, (1 - k) ** 1.5, 0, 0, 0, w.color); }
    this.coins.end(); this.sparks.end(); this.rings.end();
  }
}
