import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import { buildingCentre } from '../core/grid';
import type { Building, BuildingKind, FloorId, GameState, Patron } from '../core/types';
import { reelTexture, region } from './atlas';
import { Builder, surf } from './geo';
import { Pool } from './instances';
import type { Splat } from './lightfield';
import type { Materials } from './material';
import { FOUNTAIN_TIERS, model, REEL, TABLE_Y, WHEEL, type Level } from './models';
import { S } from './surfaces';

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const POP = 0.55;

/** Stable 0..1 noise from integers. */
export const hash = (a: number, b = 0, c = 0): number => { const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return s - Math.floor(s); };
const ease = (t: number): number => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

/** World matrix of a building at its footprint centre. */
export function buildingMatrix(b: Pick<Building, 'kind' | 'rot' | 'cx' | 'cz' | 'floor'>, out = new THREE.Matrix4()): THREE.Matrix4 {
  const c = buildingCentre(b);
  return out.compose(new THREE.Vector3(c.x, 0, c.z), new THREE.Quaternion().setFromAxisAngle(UP, (b.rot * Math.PI) / 2), ONE);
}

const isLive = (b: Building): boolean => b.status === 'ok' || b.status === 'jammed';

/** Reels: x progress 0..1, y seed, z mode (0 attract, 1 spin, 2 jackpot, 3 jam, 4 dark), w column hue. */
function reelMaterial(mats: Materials): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...mats.uniforms, uReels: { value: reelTexture() } },
    vertexShader: 'attribute vec4 iState; varying vec2 vUv; varying vec4 vS; void main(){ vUv=uv; vS=iState; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uReels; uniform float uTime; uniform float uPower; varying vec2 vUv; varying vec4 vS;
      float h(float n){ return fract(sin(n)*43758.5453); }
      void main(){
        vec2 p = vUv; vec3 c;
        vec3 hue = 0.5 + 0.5*cos(6.283*(vS.w + vec3(0.0,0.33,0.67)));
        float body = step(0.05,p.x)*step(p.x,0.95)*step(0.12,p.y)*step(p.y,0.84);
        if (vS.z > 3.5) { gl_FragColor = vec4(vec3(0.004,0.005,0.008),1.0); return; }
        float lane = clamp((p.x-0.05)/0.9*3.0, 0.0, 2.999); float r = floor(lane); float lx = fract(lane);
        float stop = clamp(vS.x/(0.5+0.16*r),0.0,1.0);
        float target = vS.z > 1.5 && vS.z < 2.5 ? 0.0 : floor(h(vS.y*7.1+r*3.7)*8.0);
        float travel = (1.0-stop)*(1.0-stop)*22.0;
        if (vS.z < 0.5) { target = floor(h(vS.y+r*2.3+floor(uTime*0.22+vS.w*5.0))*8.0); travel = pow(1.0-fract(uTime*0.22+vS.w*5.0),7.0)*9.0; }
        float ly = (p.y-0.12)/0.72*2.4-0.7;
        float v = target + ly + travel;
        float blur = vS.z > 0.5 ? smoothstep(0.0,1.0,(1.0-stop)*2.0) : 0.0;
        vec3 s = texture2D(uReels, vec2(lx, 1.0-(floor(v)+1.0-fract(v))/8.0)).rgb;
        s = mix(s, textureLod(uReels, vec2(lx, 1.0-v/8.0), 4.5).rgb, blur*0.75);
        float curve = 1.0-pow(abs((p.y-0.48)/0.36),2.4)*0.75;
        s *= curve*mix(0.35,1.0,smoothstep(0.0,0.05,lx)*smoothstep(1.0,0.95,lx));
        float line = smoothstep(0.014,0.0,abs(p.y-0.48));
        c = mix(hue*0.22+vec3(0.02,0.0,0.05), s*0.95, body);
        c += line*body*vec3(1.4,0.2,0.1)*0.6;
        float bulbs = smoothstep(0.32,0.1,length(vec2(fract(p.x*14.0)-0.5,(p.y-0.92)*9.0)));
        c += bulbs*vec3(1.6,1.1,0.4)*(0.4+0.6*step(0.5,fract(floor(p.x*14.0)*0.5+uTime*1.6)));
        c += step(p.y,0.09)*step(0.02,p.y)*hue*(0.5+0.4*sin(p.x*30.0+uTime*3.0));
        if (vS.z > 1.5 && vS.z < 2.5) c = c*(0.8+0.5*sin(uTime*22.0)) + vec3(1.5,0.9,0.2)*(0.35+0.35*sin(uTime*14.0+p.x*12.0-p.y*9.0));
        if (vS.z > 2.5) { float g = step(0.5,h(floor(p.y*24.0)+floor(uTime*11.0))); c = mix(c*0.25*g, vec3(1.8,0.08,0.05), step(0.5,fract(uTime*1.4))*step(0.36,p.y)*step(p.y,0.62)); }
        gl_FragColor = vec4(c*1.25*uPower, 1.0);
      }`,
  });
}

/** Pool surfaces (aFlow 0) ripple; falling sheets (aFlow 1) stream downwards. */
function waterMaterial(mats: Materials): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: mats.uniforms,
    vertexShader: 'attribute float aFlow; attribute vec4 iState; varying vec2 vUv; varying float vF; varying float vP; varying vec3 vL; void main(){ vUv=uv; vF=aFlow; vP=iState.x; vL=position; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uPower; varying vec2 vUv; varying float vF; varying float vP; varying vec3 vL;
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        float t = uTime*vP; vec3 lit = vec3(0.55,0.95,1.05)*(0.12+0.88*uPower);
        if (vF > 0.5) {
          // vUv.x wraps the rim in metres, vUv.y runs 0 at the lip to 1 at the pool.
          float strand = n(vec2(vUv.x*26.0, vUv.y*2.2 - t*3.2)) * 0.6 + n(vec2(vUv.x*60.0, vUv.y*5.0 - t*5.5))*0.4;
          float jet = smoothstep(0.42,0.78,strand)*(0.55+0.45*sin(vUv.x*25.1));
          float a = clamp(jet*1.4,0.0,1.0)*mix(0.85,0.5,vUv.y) + smoothstep(0.86,1.0,vUv.y)*0.35;
          gl_FragColor = vec4(lit*(0.7+jet*0.8)+vec3(0.25,0.2,0.12)*jet, a*vP);
        } else {
          float r = length(vL.xz);
          float w = sin(r*34.0-t*7.0)*0.5+0.5; float c = n(vL.xz*9.0+vec2(t*0.7,-t*0.5))*n(vL.zx*13.0-vec2(t*0.6,t*0.3));
          float foam = smoothstep(0.32,0.5,c) + w*0.16;
          gl_FragColor = vec4(mix(vec3(0.03,0.2,0.26),lit,foam*0.75+0.12)*(0.25+0.75*max(uPower,0.15)), 0.72);
        }
      }`,
  });
}

function waterGeometry(l: Level): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], flow: number[] = [], idx: number[] = [];
  const disc = (r: number, y: number, inner = 0): void => {
    const base = pos.length / 3, n = 48;
    for (let i = 0; i <= n; i++) for (const q of [inner, r]) { const a = (i / n) * Math.PI * 2; pos.push(Math.sin(a) * q, y, Math.cos(a) * q); uv.push(i / n, q / r); flow.push(0); }
    for (let i = 0; i < n; i++) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
  };
  disc(1.51, 0.62);
  const tiers = FOUNTAIN_TIERS(l);
  tiers.forEach((t) => {
    disc(t.r - 0.05, t.y + 0.035);
    const base = pos.length / 3, n = 64, m = 7;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const a = (i / n) * Math.PI * 2, f = j / m;
      const r = t.r + 0.02 + f * 0.17;
      pos.push(Math.sin(a) * r, t.y + 0.045 - f * f * t.fall, Math.cos(a) * r);
      uv.push((i / n) * Math.round(t.r * 6), f); flow.push(1);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const k = base + i * (m + 1) + j; idx.push(k, k + 1, k + m + 1, k + m + 1, k + 1, k + m + 2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 1));
  g.setIndex(idx);
  return g;
}

function rotorGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  const g = new THREE.CircleGeometry(WHEEL.r + 0.05, 48).rotateX(-Math.PI / 2).translate(0, 0.012, 0);
  b.add(g, surf('#fff', 0.25, 0.1, { art: 'wheel' }));
  b.lathe(S.gold, [[0.06, 0.01], [0.05, 0.05], [0.02, 0.07], [0.018, 0.12], [0.035, 0.14], [0, 0.155]], 0, 0, 0, 16);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; b.rod(S.gold, [0, 0.1, 0], [Math.sin(a) * 0.13, 0.085, Math.cos(a) * 0.13], 0.009, 6).sphere(S.gold, 0.016, Math.sin(a) * 0.13, 0.085, Math.cos(a) * 0.13, 1, 8); }
  return b.build();
}

function chipStackGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  for (let i = 0; i < 5; i++) {
    const x = hash(i, 3) * 0.006 - 0.003, z = hash(i, 5) * 0.006 - 0.003;
    b.cyl(surf('#ffffff', 0.4), 0.03, 0.03, 0.0095, x, i * 0.0105, z, 14);
    for (let k = 0; k < 4; k++) b.at(x, i * 0.0105, z, () => b.box(surf('#fff8e0', 0.4), 0.012, 0.0097, 0.004, 0, 0, 0.0288), (k / 4) * Math.PI * 2 + i);
  }
  b.cyl(surf('#fff8e0', 0.4), 0.018, 0.018, 0.001, 0, 0.0515, 0, 12);
  return b.build();
}

function cardGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  b.quad(surf('#fff', 0.35, 0, { art: 'cards' }), 0.1, 0.14, 0, 0, 0, true);
  const g = b.build();
  // Keep only the first card of the strip; instances step across it.
  const r = region('cards');
  const uv = g.getAttribute('aUv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, r.u0 + (uv.getX(i) - r.u0) / 8);
  return g;
}

export const CHIP = ['#d0223a', '#2260c8', '#17171c', '#1f9a52', '#efe7d6', '#8a34bc', '#ff9c2a'].map((c) => new THREE.Color(c));

interface Batch { key: string; kind: BuildingKind; level: Level; solid: Pool; glass: THREE.InstancedMesh | null; items: Building[] }

/** Furniture and everything that moves on it, for one floor. */
export class Furniture {
  readonly root = new THREE.Group();
  private batches: Batch[] = [];
  private key = '';
  private born = new Map<number, number>();
  private flash = new Map<number, number>();
  private reels: Pool;
  private rotor: Pool;
  private balls: Pool;
  private cards: Pool;
  private chips: Pool;
  private water: Record<Level, Pool>;
  private spin = new Map<number, { angle: number; speed: number; ball: number }>();
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();

  constructor(readonly floor: FloorId, private mats: Materials, shared: SharedParts, private state: GameState) {
    const ball = new Builder().sphere(surf('#ffffff', 0.15, 0, { emis: 0.25 }), 0.018, 0, 0, 0, 1, 10).build();
    this.reels = new Pool(shared.reel, shared.reelMat, 240);
    this.rotor = new Pool(shared.rotor, mats.furniture, 24);
    this.balls = new Pool(ball, mats.furniture, 24);
    this.cards = new Pool(shared.card, mats.cards, 900);
    this.chips = new Pool(shared.chips, mats.furniture, 1600, { colors: true });
    this.water = { 1: new Pool(shared.water[0], shared.waterMat, 12, { order: 2 }), 2: new Pool(shared.water[1], shared.waterMat, 12, { order: 2 }), 3: new Pool(shared.water[2], shared.waterMat, 12, { order: 2 }) };
    for (const p of [this.reels, this.rotor, this.balls, this.cards, this.chips, ...Object.values(this.water)]) this.root.add(p.mesh);
  }

  /** Changes whenever the drawn layout does. */
  get layout(): string { return this.key; }

  /** Play the drop-in for a new item, or the gilded flash after an upgrade. */
  pop(id: number): void { this.born.set(id, 0); this.flash.set(id, 1.6); }
  glow(id: number): void { this.flash.set(id, 2.4); }

  /** Rebuild instance batches when the layout differs from what is drawn. */
  sync(all: Building[]): boolean {
    const mine = all.filter((b) => b.floor === this.floor);
    const key = mine.map((b) => `${b.id}:${b.cx},${b.cz},${b.rot},${b.level}`).join('|');
    if (key === this.key) return false;
    this.key = key;
    const groups = new Map<string, Building[]>();
    for (const b of mine) { const k = `${b.kind}${b.level}`; const g = groups.get(k); if (g) g.push(b); else groups.set(k, [b]); }
    // Untouched batches keep their buffers, so placing one item does not re-upload the whole floor.
    const old = new Map(this.batches.map((b) => [b.key, b]));
    this.batches = [];
    const signed = [...groups.values()].map((items) => ({ items, key: `${items[0].kind}${items[0].level}|${items.map((b) => `${b.id}:${b.cx},${b.cz},${b.rot}`).join('|')}` }));
    const kept = new Set(signed.map((s) => s.key));
    for (const [k, b] of old) if (!kept.has(k)) { b.solid.dispose(); if (b.glass) { b.glass.removeFromParent(); b.glass.dispose(); } }
    for (const { items, key: sign } of signed) {
      const same = old.get(sign);
      if (same) { this.batches.push(same); continue; }
      const { kind, level } = items[0];
      const mdl = model(kind, level);
      const solid = new Pool(mdl.solid, this.mats.furniture, items.length, { shadow: !CATALOG[kind].overhead });
      this.root.add(solid.mesh);
      let glass: THREE.InstancedMesh | null = null;
      if (mdl.glass) {
        glass = new THREE.InstancedMesh(mdl.glass, this.mats.glass, items.length);
        glass.frustumCulled = false;
        glass.renderOrder = 3;
        items.forEach((b, i) => glass!.setMatrixAt(i, buildingMatrix(b, this.m)));
        this.root.add(glass);
      }
      this.batches.push({ key: sign, kind, level, solid, glass, items });
      this.place(this.batches[this.batches.length - 1]);
    }
    const ids = new Set(mine.map((b) => b.id));
    for (const map of [this.born, this.flash, this.spin]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
    return true;
  }

  private place(b: Batch): void {
    b.solid.begin();
    for (const it of b.items) {
      buildingMatrix(it, this.m);
      const t = this.born.get(it.id);
      if (t !== undefined) {
        const k = t / POP;
        const s = k < 1 ? 1 + Math.sin(k * Math.PI * 2.2) * 0.16 * (1 - k) - (1 - ease(k * 2.2)) * 0.6 : 1;
        this.m.scale(this.p.set(1 + (1 - s) * 0.3, s, 1 + (1 - s) * 0.3));
      }
      b.solid.push(this.m, ...this.shade(it));
    }
    b.solid.end();
  }

  private shade(b: Building): [number, number, number, number] {
    return [isLive(b) ? (b.round.jackpot && b.round.phase === 'payout' ? 1.7 : 1) : 0.03, Math.min(1, this.flash.get(b.id) ?? 0), b.status === 'jammed' ? 1 : 0, b.id % 97];
  }

  /** Lamp pools and contact shadows in floor space. */
  splats(): Splat[] {
    const out: Splat[] = [];
    for (const { kind, level, items } of this.batches) for (const b of items) {
      const c = buildingCentre(b);
      const a = (b.rot * Math.PI) / 2, cs = Math.cos(a), sn = Math.sin(a);
      const dark = !isLive(b);
      for (const s of model(kind, level).light) {
        if (dark && !s.ao) continue;
        out.push({ ...s, x: c.x + s.x * cs + s.z * sn, z: c.z - s.x * sn + s.z * cs, rot: a });
      }
    }
    return out;
  }

  /** Instances of this floor's furniture for use as a dim backdrop. */
  backdrop(): THREE.Group {
    const g = new THREE.Group();
    for (const b of this.batches) {
      if (b.kind === 'chandelier' || b.kind === 'camera' || b.kind === 'palm') continue;
      const p = new Pool(model(b.kind, b.level).solid, this.mats.furniture, b.items.length);
      p.begin();
      for (const it of b.items) p.push(buildingMatrix(it, this.m), 0.45);
      p.end();
      p.mesh.layers.set(1);
      g.add(p.mesh);
    }
    return g;
  }

  update(dt: number, simDt: number, powered: boolean): void {
    let moving = false;
    for (const [id, t] of this.born) { moving = true; if (t + dt > POP) this.born.delete(id); else this.born.set(id, t + dt); }
    for (const [id, f] of this.flash) { if (f - dt * 1.5 <= 0) this.flash.delete(id); else this.flash.set(id, f - dt * 1.5); }
    for (const p of [this.reels, this.rotor, this.balls, this.cards, this.chips, this.water[1], this.water[2], this.water[3]]) p.begin();
    for (const b of this.batches) {
      if (moving) this.place(b);
      b.items.forEach((it, i) => {
        b.solid.setState(i, ...this.shade(it));
        const m = buildingMatrix(it, this.m2);
        if (b.kind === 'slots') this.drawReels(it, m, powered);
        else if (b.kind === 'roulette') this.drawRoulette(it, m, simDt);
        else if (b.kind === 'blackjack' || b.kind === 'poker' || b.kind === 'baccarat') this.drawTable(it, m);
        else if (b.kind === 'fountain') this.water[b.level].push(m, isLive(it) && powered ? 1 : 0.15);
      });
    }
    for (const p of [this.reels, this.rotor, this.balls, this.cards, this.chips, this.water[1], this.water[2], this.water[3]]) p.end();
  }

  private local(m: THREE.Matrix4, x: number, y: number, z: number, ry = 0, rx = 0, sy = 1): THREE.Matrix4 {
    this.q.setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ'));
    return this.m.compose(this.p.set(x, y, z), this.q, new THREE.Vector3(1, sy, 1)).premultiply(m);
  }

  /** What each seat won or lost in the round now paying out. */
  private nets(b: Building): number[] {
    return roundNets(b, this.state.patrons, this.state.time);
  }

  private drawReels(b: Building, m: THREE.Matrix4, powered: boolean): void {
    const r = b.round;
    const p = r.duration > 0 ? Math.min(1, r.t / r.duration) : 1;
    const nets = r.phase === 'payout' && r.jackpot ? this.nets(b) : [];
    const lucky = nets.length ? nets.indexOf(Math.max(...nets)) : -1;
    for (let i = 0; i < 4; i++) {
      const taken = b.seats[i] !== null;
      let mode = 0, prog = 1;
      if (!powered || !isLive(b)) mode = 4;
      else if (b.status === 'jammed') mode = 3;
      else if (r.phase === 'playing' && taken) { mode = 1; prog = p; }
      else if (r.phase === 'payout' && taken) mode = i === lucky ? 2 : 1;
      else if (r.phase === 'betting' && taken) mode = 1;
      this.reels.push(this.local(m, -1.5 + i, REEL.y, REEL.z, 0, REEL.tilt), prog, (r.seed % 1000) + i * 13.1, mode, i * 0.27 + (b.id % 10) * 0.1);
    }
  }

  private drawRoulette(b: Building, m: THREE.Matrix4, dt: number): void {
    let s = this.spin.get(b.id);
    if (!s) this.spin.set(b.id, (s = { angle: hash(b.id) * 6, speed: 0.4, ball: 0 }));
    const r = b.round;
    const p = r.duration > 0 ? Math.min(1, r.t / r.duration) : 0;
    const live = b.status === 'ok';
    const want = !live ? 0 : r.phase === 'playing' ? 3.4 - p * 2.2 : 0.7;
    s.speed += (want - s.speed) * (1 - Math.exp(-dt * 2));
    s.angle += s.speed * dt;
    this.rotor.push(this.local(m, WHEEL.x, WHEEL.y - 0.012, WHEEL.z, s.angle));
    // Ball runs the track against the wheel, then drops into its pocket and rides it.
    const pocket = (Math.floor(hash(r.seed, 9) * 37) / 37) * Math.PI * 2;
    const drop = r.phase === 'playing' ? ease((p - 0.68) / 0.22) : 1;
    if (r.phase === 'playing' && drop < 1) s.ball = -(1 - (1 - p) ** 2) * 34;
    const rest = s.angle + pocket;
    const near = rest + Math.atan2(Math.sin(s.ball - rest), Math.cos(s.ball - rest));
    const a = near + (rest - near) * drop;
    const radius = 0.455 - drop * 0.18;
    const hop = drop > 0 && drop < 1 ? Math.abs(Math.sin(drop * 14)) * 0.03 * (1 - drop) : 0;
    this.balls.push(this.local(m, WHEEL.x + Math.sin(a) * radius, WHEEL.y + 0.075 - drop * 0.045 + hop, WHEEL.z + Math.cos(a) * radius));
    this.seatStacks(b, m, (x, z) => [x, z > 0.5 ? 0.6 : z < -0.5 ? -0.42 : 0, x > 1.6 ? 1.52 : x]);
    if (r.phase === 'idle') return;
    const nets = r.phase === 'payout' ? this.nets(b).filter((_, i) => b.seats[i] !== null) : [];
    const n = b.seats.filter((x) => x !== null).length * 4;
    const shown = r.phase === 'betting' ? Math.floor(n * p) : n;
    const clear = r.phase === 'payout' ? ease((p - 0.45) / 0.4) : 0;
    for (let i = 0; i < shown; i++) {
      const win = i % 4 === 0 && nets[i >> 2] > 0;
      const x = -0.36 + Math.floor(hash(r.seed, i, 1) * 12) * 0.15, z = -0.36 + Math.floor(hash(r.seed, i, 2) * 4) * 0.17;
      const k = win ? 0 : clear;
      if (k >= 1) continue;
      this.chip(m, x + (-0.35 - x) * k, z + (-0.5 - z) * k, 0.4 + hash(r.seed, i, 3) * (win && r.phase === 'payout' ? 1.6 : 0.9), i + b.id);
    }
  }

  private chip(m: THREE.Matrix4, x: number, z: number, size: number, color: number, y = 0): void {
    this.chips.push(this.local(m, x, TABLE_Y + 0.008 + y, z, color * 1.7, 0, size), 1, 0, 0, 0, CHIP[Math.abs(Math.floor(color)) % CHIP.length]);
  }

  /** Each player's own chips, taller at richer tables. */
  private seatStacks(b: Building, m: THREE.Matrix4, at: (x: number, z: number) => number[]): void {
    CATALOG[b.kind].seats.forEach((s, i) => {
      const id = b.seats[i];
      if (id === null) return;
      const [, z, x] = at(s.x, s.z);
      const n = 2 + Math.floor(hash(id, i) * 3);
      const side = Math.atan2(s.x, s.z);
      for (let k = 0; k < n; k++) {
        const o = (k - (n - 1) / 2) * 0.068;
        this.chip(m, x + Math.cos(side) * o, z - Math.sin(side) * o, (0.5 + hash(id, k, 7) * 1.5) * (0.8 + b.level * 0.2), id + k * 3);
      }
    });
  }

  private drawTable(b: Building, m: THREE.Matrix4): void {
    this.seatStacks(b, m, (x, z) => [x * 0.58, z * 0.58, x * 0.58]);
    const r = b.round;
    if (r.phase === 'idle' || b.status !== 'ok') return;
    const p = r.duration > 0 ? Math.min(1, r.t / r.duration) : 1;
    const seats = CATALOG[b.kind].seats;
    const from = { x: b.kind === 'blackjack' ? 0.66 : 0.6, z: b.kind === 'blackjack' ? -0.24 : -0.36 };
    const deals: { x: number; z: number; ry: number; face: number }[] = [];
    const reveal = r.phase === 'payout' || p > 0.8;
    const face = (i: number): number => Math.floor(hash(r.seed, i, 11) * 7);
    if (b.kind !== 'baccarat') for (let c = 0; c < 2; c++) seats.forEach((s, i) => {
      if (b.seats[i] === null) return;
      const a = Math.atan2(s.x, s.z);
      const o = (c - 0.5) * 0.06;
      const k = b.kind === 'poker' ? 0.42 : 0.36;
      deals.push({ x: s.x * k + Math.cos(a) * o, z: s.z * k - Math.sin(a) * o + c * 0.012, ry: a, face: b.kind === 'blackjack' || reveal ? face(i * 2 + c) : 7 });
    });
    if (b.kind === 'blackjack') for (let c = 0; c < 3; c++) deals.push({ x: -0.12 + c * 0.12, z: -0.17, ry: 0, face: c === 1 && !reveal ? 7 : face(30 + c) });
    else if (b.kind === 'poker') for (let c = 0; c < 5; c++) deals.push({ x: -0.26 + c * 0.13, z: -0.08, ry: 0, face: p > 0.35 + c * 0.1 || r.phase === 'payout' ? face(40 + c) : 7 });
    else for (let c = 0; c < 6; c++) deals.push({ x: -0.2 + (c % 3) * 0.13, z: c < 3 ? -0.22 : 0.06, ry: 0, face: reveal || c < 4 ? face(50 + c) : 7 });
    if (r.phase !== 'betting') {
      const gone = r.phase === 'payout' ? ease((p - 0.6) / 0.35) : 0;
      deals.forEach((d, i) => {
        const t = r.phase === 'playing' ? ease((p * 1.7 - i / deals.length) * 6) : 1;
        if (t <= 0 || gone >= 1) return;
        const x = from.x + (d.x - from.x) * t, z = from.z + (d.z - from.z) * t;
        this.cards.push(this.local(m, x + (-0.66 - x) * gone, TABLE_Y + 0.012 + i * 0.0006 + Math.sin(t * Math.PI) * 0.07, z + (-0.3 - z) * gone, d.ry + (1 - t) * 3), 1, 0, 0, d.face);
      });
    }
    const nets = r.phase === 'payout' ? this.nets(b) : [];
    seats.forEach((s, i) => {
      if (b.seats[i] === null) return;
      const placed = r.phase === 'betting' ? ease(p * 2.4 - i * 0.2) : 1;
      if (placed <= 0) return;
      const k = 0.58 - 0.09 * placed;
      const net = nets[i] ?? 0;
      const out = r.phase === 'payout' ? ease((p - 0.25) / 0.45) : 0;
      const size = 0.5 + hash(r.seed, i, 5) * 0.7 * b.level;
      let x = s.x * k, z = s.z * k;
      if (net > 0) { this.chip(m, x + 0.07, z, size * out + 0.1, r.seed + i + 1); }
      else if (net < 0) { x += (0 - x) * out; z += (-0.36 - z) * out; if (out >= 1) return; }
      this.chip(m, x, z, size, r.seed + i);
    });
    if (b.kind === 'poker' && r.phase === 'playing') for (let i = 0; i < 2 + Math.floor(p * 6); i++) this.chip(m, -0.1 + hash(r.seed, i, 31) * 0.34, 0.14 + hash(r.seed, i, 32) * 0.16, 0.5 + hash(r.seed, i, 33), i);
  }
}

/** Net result per seat for the round in payout; 0 for empty seats and for anyone who sat down after it settled. */
export function roundNets(b: Building, patrons: Patron[], now: number): number[] {
  const settled = now - b.round.t - 0.1;
  return b.seats.map((id) => {
    const last = id === null ? undefined : patrons.find((p) => p.id === id)?.history.at(-1);
    return last && last.game === b.kind && last.t >= settled ? last.net : 0;
  });
}

/** Geometry and shaders shared by all floors. */
export class SharedParts {
  readonly reel = new THREE.PlaneGeometry(REEL.w, REEL.h);
  readonly rotor = rotorGeometry();
  readonly card = cardGeometry();
  readonly chips = chipStackGeometry();
  readonly water = [waterGeometry(1), waterGeometry(2), waterGeometry(3)];
  readonly reelMat: THREE.ShaderMaterial;
  readonly waterMat: THREE.ShaderMaterial;
  constructor(mats: Materials) { this.reelMat = reelMaterial(mats); this.waterMat = waterMaterial(mats); }
}
