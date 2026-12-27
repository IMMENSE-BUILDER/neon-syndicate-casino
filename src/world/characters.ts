import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import type { Game } from '../core/game';
import { spotToWorld } from '../core/grid';
import type { Agent, Building, FloorId } from '../core/types';
import { Bone, buildHair, buildOutfit, buildProp, HAIR_NAMES, JOINT, OUTFIT_NAMES, PARENT, PROP_NAMES, type Hair, type Outfit, type Prop } from './body';
import { RIG_BONES, RIG_WIDTH, type Materials } from './material';
import { SEAT_Y } from './models';
import { POSE_SIZE, solvePose, type PoseVec } from './poses';
import { lookOf, type Look } from './wardrobe';

export const MAX_AGENTS = 256;
const SNAP = 2.2;

interface Body {
  look: Look; lookKey: string; floor: FloorId;
  x: number; z: number; heading: number; speed: number; gait: number; t: number;
  now: PoseVec; from: PoseVec; blend: number; pose: string; seen: number;
}

/** Instanced draw list addressed by rig texture row. */
class RigPool {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private rows: THREE.InstancedBufferAttribute;
  private n = 0;
  constructor(g: THREE.BufferGeometry, mats: Materials) {
    const ig = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(g.attributes)) ig.setAttribute(k, g.attributes[k]);
    ig.setIndex(g.index);
    this.rows = new THREE.InstancedBufferAttribute(new Float32Array(MAX_AGENTS), 1).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    ig.setAttribute('iRow', this.rows);
    ig.instanceCount = 0;
    this.mesh = new THREE.Mesh(ig, mats.character);
    this.mesh.customDepthMaterial = mats.characterDepth;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }
  begin(): void { this.n = 0; }
  push(row: number): void { if (this.n < MAX_AGENTS) this.rows.setX(this.n++, row); }
  end(): void { this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) { this.rows.clearUpdateRanges(); this.rows.addUpdateRange(0, this.n); this.rows.needsUpdate = true; } }
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Draws every person on the active floor from agent state alone. */
export class Characters {
  readonly root = new THREE.Group();
  private outfits = {} as Record<Outfit, RigPool>;
  private hair = {} as Record<Hair, RigPool>;
  private props = {} as Record<Prop, RigPool>;
  private data = new Float32Array(RIG_WIDTH * MAX_AGENTS * 4);
  private tex: THREE.DataTexture;
  private bodies = new Map<number, Body>();
  private frame = 0;
  private world = Array.from({ length: RIG_BONES }, () => new THREE.Matrix4());
  private local = new THREE.Matrix4();
  private rootM = new THREE.Matrix4();
  private bindInv = JOINT.map(([x, y, z]) => new THREE.Matrix4().makeTranslation(-x, -y, -z));
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private target = new Float32Array(POSE_SIZE);
  /** Rendered positions by agent id, for rings and effects. */
  readonly drawn = new Map<number, { x: number; z: number }>();

  constructor(private game: Game, mats: Materials) {
    this.tex = new THREE.DataTexture(this.data, RIG_WIDTH, MAX_AGENTS, THREE.RGBAFormat, THREE.FloatType);
    mats.rig.value = this.tex;
    for (const o of OUTFIT_NAMES) this.root.add((this.outfits[o] = new RigPool(buildOutfit(o), mats)).mesh);
    for (const h of HAIR_NAMES) this.root.add((this.hair[h] = new RigPool(buildHair(h), mats)).mesh);
    for (const p of PROP_NAMES) this.root.add((this.props[p] = new RigPool(buildProp(p), mats)).mesh);
  }

  private pools(): RigPool[] { return [...Object.values(this.outfits), ...Object.values(this.hair), ...Object.values(this.props)]; }

  private seatOf(a: Agent, byId: Map<number, Building>): { y: number; activity: 'cards' | 'slots' | 'none'; face: number | null; x: number; z: number } {
    const none = { y: 0, activity: 'none' as const, face: null, x: a.x, z: a.z };
    if (a.type !== 'patron' || a.path.length) return a.pose === 'sit' ? { ...none, y: 0.46 } : none;
    const b = a.targetId === null ? undefined : byId.get(a.targetId);
    if (!b || a.seat === null) return a.pose === 'sit' ? { ...none, y: 0.46 } : none;
    const spot = CATALOG[b.kind].seats[a.seat];
    if (!spot) return none;
    const w = spotToWorld(b, spot);
    if (b.floor !== a.floor || Math.hypot(w.x - a.x, w.z - a.z) > 0.3) return none;
    const upright = a.pose === 'escorted' || a.pose === 'downed' || a.pose === 'angry';
    return { y: upright ? 0 : (SEAT_Y[b.kind] ?? 0), activity: b.kind === 'slots' ? 'slots' : CATALOG[b.kind].game ? 'cards' : 'none', face: w.heading, x: w.x, z: w.z };
  }

  update(simDt: number, realDt: number, floor: FloorId, agents: Agent[]): void {
    const { game } = this;
    const pools = this.pools();
    for (const p of pools) p.begin();
    this.frame++;
    this.drawn.clear();
    const byId = new Map(game.state.buildings.map((b) => [b.id, b]));
    const { selection, hover } = game.ui;
    let row = 0;
    for (const a of agents) {
      if (a.floor !== floor || row >= MAX_AGENTS || (a.type === 'patron' && a.state === 'gone')) continue;
      const b = this.body(a);
      b.seen = this.frame;
      const seat = this.seatOf(a, byId);
      const fresh = b.floor !== a.floor || Math.hypot(a.x - b.x, a.z - b.z) > SNAP;
      if (fresh) { b.x = a.x; b.z = a.z; b.heading = a.heading; b.floor = a.floor; }
      // Follows simulated time so bodies stay inside their click boxes at 3x speed.
      const k = 1 - Math.exp(-Math.max(realDt, simDt) * 15);
      const dx = (seat.y ? seat.x : a.x) - b.x, dz = (seat.y ? seat.z : a.z) - b.z;
      b.x += dx * k; b.z += dz * k;
      const face = seat.face !== null && (seat.y > 0 || a.pose === 'play') ? seat.face : a.heading;
      b.heading += wrap(face - b.heading) * (1 - Math.exp(-realDt * 11));
      const step = Math.hypot(dx, dz) * k;
      const v = simDt > 0 ? step / simDt : 0;
      if (simDt > 0) b.speed += (Math.min(v, 6) - b.speed) * (1 - Math.exp(-realDt * 10));
      const running = a.pose === 'run' || b.speed > 2.8;
      b.gait = (b.gait + (step / (running ? 2.3 : a.pose === 'sneak' ? 1.0 : 1.36)) * Math.PI * 2) % (Math.PI * 200);
      b.t += simDt;
      this.pose(a, b, seat, realDt);
      const glow = selection?.id === a.id && selection.type === a.type ? 0.55 : hover?.id === a.id && hover.type === a.type ? 0.28 : 0;
      this.write(row, a, b, glow);
      row++;
    }
    for (const p of pools) p.end();
    if (row) this.tex.needsUpdate = true;
    if (this.frame % 120 === 0) for (const [id, b] of this.bodies) if (this.frame - b.seen > 600) this.bodies.delete(id);
  }

  private body(a: Agent): Body {
    const under = a.floor === 'B1';
    const key = `${under}${a.type === 'intruder' ? `${a.disguised}${a.loot > 0}` : a.type === 'patron' ? a.exposed : ''}`;
    let b = this.bodies.get(a.id);
    if (!b) {
      const now = new Float32Array(POSE_SIZE);
      b = { look: lookOf(a, under), lookKey: key, floor: a.floor, x: a.x, z: a.z, heading: a.heading, speed: 0, gait: (a.look % 628) / 100, t: (a.look % 9973) / 40, now, from: new Float32Array(POSE_SIZE), blend: 1, pose: '', seen: 0 };
      this.bodies.set(a.id, b);
    } else if (b.lookKey !== key) { b.look = lookOf(a, under); b.lookKey = key; }
    return b;
  }

  private pose(a: Agent, b: Body, seat: { y: number; activity: 'cards' | 'slots' | 'none' }, dt: number): void {
    const weapon = this.weapon(a);
    const armed = weapon !== null;
    const id = `${a.pose}${seat.y > 0}${armed}`;
    if (id !== b.pose) { if (b.pose) { b.from.set(b.now); b.blend = 0; } b.pose = id; }
    solvePose(this.target, {
      pose: a.pose, t: b.t, gait: b.gait, speed: b.speed, seat: seat.y, female: b.look.female, gown: b.look.outfit === 'gown' || b.look.outfit === 'cocktail' || b.look.outfit === 'waitress',
      activity: seat.activity, energy: a.type === 'patron' ? a.excitement : 0.4, armed, pistol: weapon === 'pistol',
    });
    b.blend = Math.min(1, b.blend + dt / (a.pose === 'hit' ? 0.08 : 0.32));
    const k = b.blend * b.blend * (3 - 2 * b.blend);
    for (let i = 0; i < POSE_SIZE; i++) b.now[i] = b.from[i] + (this.target[i] - b.from[i]) * k;
  }

  private weapon(a: Agent): Prop | null {
    if (a.pose === 'downed' || a.pose === 'escorted') return null;
    if (a.type === 'intruder') return a.disguised ? null : a.job === 'safecracker' && a.pose !== 'aim' && a.pose !== 'fire' ? null : 'rifle';
    if (a.type === 'staff' && a.role === 'guard') {
      if (a.pose === 'aim' || a.pose === 'fire') return a.floor === 'B1' ? 'rifle' : 'pistol';
      return a.floor === 'B1' && this.game.state.security.heist.stage !== 'none' ? 'rifle' : null;
    }
    return null;
  }

  private write(row: number, a: Agent, b: Body, glow: number): void {
    const { look, now } = b;
    const { world, local, e, q, v } = this;
    const g = look.girth, h = look.height;
    // Root frame stands at the feet; tilting pivots on the hips so a fall lands flat.
    this.rootM.compose(v.set(b.x, 0, b.z), q.setFromAxisAngle(UP, b.heading), SCALE.set(h * (0.5 + g * 0.5), h, h * g));
    for (let i = 0; i < 16; i++) {
      const p = PARENT[i];
      const j = JOINT[i];
      const o = 6 + i * 3;
      e.set(now[o], now[o + 1], now[o + 2]);
      local.makeRotationFromEuler(e);
      if (p < 0) {
        TILT.makeRotationFromEuler(e.set(now[3], now[4], now[5]));
        TILT.setPosition(0, j[1] + now[1], 0);
        local.setPosition(now[0], 0, now[2]);
        world[i].multiplyMatrices(this.rootM, TILT).multiply(local);
      } else {
        const pj = JOINT[p];
        local.setPosition(j[0] - pj[0], j[1] - pj[1], j[2] - pj[2]);
        world[i].multiplyMatrices(world[p], local);
      }
    }
    const props = this.propsFor(a, b);
    const main = props.find((p) => p !== 'bag' && p !== 'earpiece');
    this.propFrame(main, b, a);
    for (let i = 0; i < RIG_BONES; i++) {
      if (i < 16) M.multiplyMatrices(world[i], this.bindInv[i]); else M.copy(world[16]);
      const m = M.elements;
      const o = (row * RIG_WIDTH + i * 3) * 4;
      const d = this.data;
      d[o] = m[0]; d[o + 1] = m[4]; d[o + 2] = m[8]; d[o + 3] = m[12];
      d[o + 4] = m[1]; d[o + 5] = m[5]; d[o + 6] = m[9]; d[o + 7] = m[13];
      d[o + 8] = m[2]; d[o + 9] = m[6]; d[o + 10] = m[10]; d[o + 11] = m[14];
    }
    look.colors.forEach((c, i) => { const o = (row * RIG_WIDTH + RIG_BONES * 3 + i) * 4; this.data[o] = c.r; this.data[o + 1] = c.g; this.data[o + 2] = c.b; this.data[o + 3] = i ? 1 : glow; });
    this.outfits[look.outfit].push(row);
    this.hair[look.hair].push(row);
    for (const p of props) this.props[p].push(row);
    this.drawn.set(a.id, { x: b.x, z: b.z });
  }

  private propsFor(a: Agent, b: Body): Prop[] {
    const out: Prop[] = [...b.look.extras];
    const gun = this.weapon(a);
    if (gun) { out.push(gun); if (a.pose === 'fire' && Math.sin(b.t * 38) > 0.35) out.push('flash'); } else if (a.pose === 'carryTray') out.push('tray');
    else if (a.pose === 'pushCart') out.push('cart');
    else if (a.pose === 'repair') out.push('wrench');
    else if (a.pose === 'drink') out.push('glass');
    else if (a.type === 'staff' && a.role === 'pitBoss' && a.pose !== 'escorted') out.push('tablet');
    else if (a.type === 'patron' && a.pose === 'play' && this.game.building(a.targetId)?.kind === 'poker' && (b.t + 2) % 7.7 < 1.8) out.push('cards');
    return out;
  }

  /** Places the free prop bone: level trays and drinks, weapons along the sight line, carts ahead. */
  private propFrame(p: Prop | undefined, b: Body, a: Agent): void {
    const m = this.world[16];
    const { q, v, e } = this;
    if (!p) { m.makeScale(0, 0, 0); return; }
    if (p === 'cart') { m.compose(v.set(b.x + Math.sin(b.heading) * 1.0, 0, b.z + Math.cos(b.heading) * 1.0), q.setFromAxisAngle(UP, b.heading), ONE); return; }
    const left = p === 'tray' || p === 'tablet' || p === 'cards';
    v.set(0, -0.075, 0.025).applyMatrix4(this.world[left ? Bone.handL : Bone.handR]);
    let pitch = 0, yaw = b.heading;
    if (p === 'rifle' || p === 'pistol') { if (a.pose !== 'aim' && a.pose !== 'fire') { pitch = 0.55; yaw += 0.75; } } else if (p === 'wrench') pitch = -0.5 + Math.sin(b.t * 6) * 0.4;
    else if (p === 'glass') pitch = -Math.max(0, Math.min(1, (v.y - 1.25) / 0.2)) * 0.7;
    if (p === 'tray') v.y += 0.03;
    m.compose(v, q.setFromEuler(e.set(pitch, yaw, 0, 'YXZ')), ONE);
    e.order = 'XYZ';
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const SCALE = new THREE.Vector3();
const TILT = new THREE.Matrix4();
const M = new THREE.Matrix4();
