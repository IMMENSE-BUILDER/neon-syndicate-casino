import * as THREE from 'three';
import { SHAFTS, PLANS, WINGS, type Shaft, type Wing } from '../core/floors';
import type { Agent, FloorId, GameState } from '../core/types';
import { Builder, Layer, surf } from './geo';
import type { Splat } from './lightfield';
import type { Materials } from './material';
import { S } from './surfaces';

/** A wall that stands tall on the far side of the view and drops to a kerb on the near side. */
interface Cutaway { mesh: THREE.Object3D; nx: number; nz: number; h: number; wing?: string; near?: boolean }

const FRUSTUM_PAD = 1;
/** Both wings of a floor are this wide. */
export const WING = 8;

export abstract class Shell {
  abstract readonly ground: THREE.Mesh;
  readonly root = new THREE.Group();
  protected cutaways: Cutaway[] = [];
  protected lamps: Splat[] = [];
  private doors: { shaft: Shaft; left: THREE.Mesh; right: THREE.Mesh; open: number; dir: number }[] = [];
  protected wings = new Map<string, { group: THREE.Group; cut: Cutaway[]; lamps: Splat[] }>();
  /** Outer edges of a wing, shown once it is bought. */
  private gated: { mesh: THREE.Object3D; wing: string }[] = [];

  constructor(readonly floor: FloorId, protected mats: Materials) { this.root.name = `shell-${floor}`; }

  get w(): number { return PLANS[this.floor].w; }
  get d(): number { return PLANS[this.floor].d; }

  /** Pools from wall lamps and signs that are part of the building itself. */
  splats(): Splat[] {
    const open = WINGS.filter((w) => w.floor === this.floor && !this.wings.has(w.id));
    return [
      ...this.lamps, ...[...this.wings.values()].flatMap((w) => w.lamps),
      ...open.flatMap((w) => Array.from({ length: 5 }, (_, i): Splat => ({
        x: (w.x0 + w.x1 + 1) / 2 - this.w / 2, z: w.z0 - this.d / 2 + ((i + 0.5) / 5) * (w.z1 - w.z0 + 1), rx: 5, rz: 5, r: 0.8, g: 0.62, b: 0.42,
      }))),
    ];
  }

  protected mesh(b: Builder, shadow = true, parent: THREE.Object3D = this.root, mat: THREE.Material = this.mats.solid): THREE.Mesh {
    const m = new THREE.Mesh(b.build(), mat);
    m.castShadow = shadow && mat !== this.mats.glass;
    m.receiveShadow = true;
    m.geometry.computeBoundingSphere();
    m.geometry.boundingSphere!.radius += FRUSTUM_PAD;
    parent.add(m);
    this.collect(b);
    return m;
  }

  private collect(b: Builder): void {
    for (const m of b.marks) {
      if (m.kind === 'sconce') this.lamps.push({ x: m.x, z: m.z, rx: 3, rz: 3, r: 1.5, g: 0.88, b: 0.36 });
      else if (m.kind === 'pink') this.lamps.push({ x: m.x, z: m.z, rx: 4.5, rz: 3, r: 1.1, g: 0.25, b: 0.7 });
      else if (m.kind === 'tube') this.lamps.push({ x: m.x, z: m.z, rx: 4.6, rz: 4.6, r: 0.42, g: 0.47, b: 0.5 });
      else if (m.kind === 'red') this.lamps.push({ x: m.x, z: m.z, rx: 3.4, rz: 3.4, r: 0.8, g: 0.06, b: 0.04 });
      else if (m.kind === 'screen') this.lamps.push({ x: m.x, z: m.z, rx: 3, rz: 2.4, r: 0.1, g: 0.32, b: 0.42 });
      else if (m.kind === 'work') this.lamps.push({ x: m.x, z: m.z, rx: 3.4, rz: 3.4, r: 0.8, g: 0.5, b: 0.24 });
    }
  }

  /** Register a tall mesh whose outside faces (nx, nz). */
  protected cutaway(b: Builder, nx: number, nz: number, parent: THREE.Object3D = this.root): Cutaway {
    const c = { mesh: this.mesh(b, true, parent), nx, nz, h: 1 };
    this.cutaways.push(c);
    return c;
  }

  /** A balustrade or edge that appears only where the wall has dropped away. */
  protected nearEdge(b: Builder, nx: number, nz: number, wing?: string, mat = this.mats.solid as THREE.Material): void {
    this.cutaways.push({ mesh: this.mesh(b, true, this.root, mat), nx, nz, h: 0, near: true, wing });
  }

  protected gate(mesh: THREE.Object3D, wing: string | undefined): void { if (wing) this.gated.push({ mesh, wing }); }

  /** Four frames, each with x along the wall and z facing the room. */
  protected side(b: Builder, i: number, fn: (len: number) => void, inset = 0): void {
    const X = this.w / 2 - inset;
    const Z = this.d / 2 - inset;
    const at: [number, number, number, number][] = [[-X, -Z, 0, X * 2], [-X, Z, Math.PI / 2, Z * 2], [X, Z, Math.PI, X * 2], [X, -Z, -Math.PI / 2, Z * 2]];
    const [x, z, ry, len] = at[i];
    b.at(x, 0, z, () => fn(len), ry);
  }

  protected elevator(s: Shaft, dir: 1 | -1, H: number, finish: 'lux' | 'service'): void {
    const x0 = s.cells[0].cx - this.w / 2, z0 = s.cells[0].cz - this.d / 2;
    const front = dir > 0 ? z0 + 2 : z0;
    const b = new Builder();
    const lux = finish === 'lux';
    const skin = lux ? S.blackMarble : S.gunmetal;
    const trim = lux ? S.brass : S.steel;
    b.at(x0 + 1, 0, front, () => {
      const T = 0.14;
      b.box(skin, 0.3, H, T, -0.85, 0, -T / 2).box(skin, 0.3, H, T, 0.85, 0, -T / 2).box(skin, 1.4, H - 2.3, T, 0, 2.3, -T / 2);
      b.box(skin, T, H, 1.86, -0.93, 0, -1.07).box(skin, T, H, 1.86, 0.93, 0, -1.07).box(skin, 2, H, T, 0, 0, -1.93);
      b.box(S.cut, 2.04, 0.08, 2.02, 0, H, -1);
      b.box(trim, 0.08, 2.36, 0.08, -0.72, 0, 0.02, 0.02).box(trim, 0.08, 2.36, 0.08, 0.72, 0, 0.02, 0.02).box(trim, 1.52, 0.08, 0.08, 0, 2.32, 0.02, 0.02);
      b.box(trim, 2.06, 0.1, 0.06, 0, H - 0.14, 0.03, 0.02).box(trim, 2.02, 0.12, 0.05, 0, 0, 0.03, 0.02);
      b.box(surf('#17110c', 0.3), 0.5, 0.17, 0.05, 0, 2.5, 0.02, 0.01);
      b.box(surf('#ffb545', 0.4, 0, { emis: 3 }), 0.09, 0.09, 0.03, -0.12, 2.54, 0.04).box(surf('#ff5533', 0.4, 0, { emis: 3 }), 0.09, 0.09, 0.03, 0.12, 2.54, 0.04);
      b.box(trim, 0.1, 0.2, 0.03, 0.85, 1.05, 0.02, 0.01).box(surf('#ffe0a0', 0.4, 0, { emis: 2.4 }), 0.04, 0.04, 0.03, 0.85, 1.15, 0.03);
      // Lit cab interior seen when the doors part.
      b.box(lux ? S.mahogany : S.steel, 1.56, 2.3, 0.05, 0, 0, -1.7).box(S.tubeWhite, 0.7, 0.03, 0.7, 0, 2.27, -0.9);
      b.box(lux ? S.velvetRed : S.gunmetal, 1.7, 0.03, 1.7, 0, 0, -0.95);
    }, dir > 0 ? 0 : Math.PI);
    this.mesh(b);
    const leaf = (): THREE.Mesh => {
      const l = new Builder();
      l.box(trim, 0.7, 2.3, 0.05, 0, 0, 0, 0.012);
      for (let i = 0; i < 3; i++) l.box(lux ? S.goldLeaf : S.gunmetal, 0.52, 0.56, 0.03, 0, 0.18 + i * 0.7, 0.025, 0.012);
      const m = this.mesh(l);
      m.position.set(x0 + 1, 0, front - dir * 0.07);
      m.rotation.y = dir > 0 ? 0 : Math.PI;
      return m;
    };
    this.doors.push({ shaft: s, left: leaf(), right: leaf(), open: 0, dir });
  }

  protected shafts(dirOf: (s: Shaft) => 1 | -1, H: number): void {
    for (const s of SHAFTS) if (s.floor === this.floor) this.elevator(s, dirOf(s), H, s.id === 'patron' ? 'lux' : 'service');
  }

  /** The finished wall that stands between the open casino and an unbought wing. */
  protected abstract partition(b: Builder, w: Wing, len: number): void;

  /** Closes an unbought wing behind a finished wall, so the open rooms read as complete. */
  protected closeWing(w: Wing): void {
    const group = new THREE.Group();
    this.root.add(group);
    const len = w.z1 - w.z0 + 1;
    const west = w.x0 === 0;
    const x = (west ? w.x1 + 1 : w.x0) - this.w / 2;
    const z0 = w.z0 - this.d / 2;
    const first = this.lamps.length;
    // Local z faces the playable side.
    const face = (b: Builder, fn: () => void): Builder => (west ? b.at(x, 0, z0 + len, fn, Math.PI / 2) : b.at(x, 0, z0, fn, -Math.PI / 2));
    const low = new Builder();
    this.mesh(face(low, () => kerb(low, 0, len)), true, group);
    const tall = new Builder();
    const cut = [this.cutaway(face(tall, () => this.partition(tall, w, len)), west ? -1 : 1, 0, group)];
    this.wings.set(w.id, { group, cut, lamps: this.lamps.splice(first) });
  }

  private openWing(id: string): void {
    const w = this.wings.get(id)!;
    this.wings.delete(id);
    this.cutaways = this.cutaways.filter((c) => !w.cut.includes(c));
    w.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.root.remove(w.group);
  }

  /** Sync locked wings to state. Returns true when something changed. */
  syncWings(state: GameState): boolean {
    let changed = false;
    for (const w of WINGS) if (w.floor === this.floor) {
      const open = state.wings.includes(w.id);
      if (open && this.wings.has(w.id)) { this.openWing(w.id); changed = true; }
      else if (!open && !this.wings.has(w.id)) { this.closeWing(w); changed = true; }
    }
    if (changed) {
      const shut = (west: boolean): number => (WINGS.some((w) => this.wings.has(w.id) && (w.x0 === 0) === west) ? 1 : 0);
      ((this.ground.material as THREE.Material).userData.wings.value as THREE.Vector2).set(shut(true), shut(false));
      for (const g of this.gated) g.mesh.visible = !this.wings.has(g.wing);
    }
    return changed;
  }

  update(dt: number, yaw: number, agents: Agent[], _state: GameState): void {
    const cx = Math.sin(yaw), cz = Math.cos(yaw);
    for (const c of this.cutaways) {
      const goal = c.nx * cx + c.nz * cz > 0.05 === !!c.near ? 1 : 0;
      c.h += (goal - c.h) * (1 - Math.exp(-dt * 9));
      if (Math.abs(goal - c.h) < 0.004) c.h = goal;
      c.mesh.visible = c.h > 0.01 && !(c.wing && this.wings.has(c.wing));
      c.mesh.scale.y = Math.max(0.01, c.h);
    }
    for (const d of this.doors) {
      const ax = d.shaft.access.cx + 0.5 - this.w / 2 + 0.5, az = d.shaft.access.cz + 0.5 - this.d / 2;
      const near = agents.some((a) => a.floor === this.floor && Math.abs(a.x - ax) < 1.3 && Math.abs(a.z - az) < 1.1);
      d.open += ((near ? 1 : 0) - d.open) * (1 - Math.exp(-dt * 4));
      const x = d.shaft.cells[0].cx - this.w / 2 + 1;
      d.left.position.x = x - 0.35 - d.open * 0.6;
      d.right.position.x = x + 0.35 + d.open * 0.6;
    }
  }
}

/** Low mahogany and brass edge left standing where a wall is cut away. */
export function kerb(b: Builder, a: number, c: number): void {
  b.box(S.cut, c - a, 0.62, 0.42, (a + c) / 2, 0, -0.21, 0.03).box(S.mahoganyDark, c - a, 0.56, 0.05, (a + c) / 2, 0, 0.02).box(S.brass, c - a, 0.035, 0.07, (a + c) / 2, 0.52, 0.03);
}

/** Panelled mahogany wall, x along its length, z facing the room, built outward behind z = 0. */
export function panelWall(b: Builder, len: number, H: number, opt: { bay?: number; skip?: [number, number][]; rich?: boolean } = {}): void {
  const bay = len / Math.max(1, Math.round(len / (opt.bay ?? 3.8)));
  const n = Math.round(len / bay);
  const free = (x: number, r: number): boolean => !(opt.skip ?? []).some(([a, c]) => x + r > a && x - r < c);
  b.box(S.mahoganyDark, len, H, 0.22, len / 2, 0, -0.11);
  b.box(S.cut, len + 0.5, H + 0.06, 0.26, len / 2, 0, -0.35);
  b.box(S.blackMarble, len, 0.22, 0.07, len / 2, 0, 0.03, 0.02);
  b.box(S.brass, len, 0.025, 0.08, len / 2, 0.22, 0.035);
  b.box(S.mahogany, len, 0.09, 0.09, len / 2, 1.12, 0.04, 0.02).box(S.brass, len, 0.022, 0.1, len / 2, 1.21, 0.045);
  // Stepped cornice with gilded dentils.
  b.box(S.mahogany, len, 0.16, 0.16, len / 2, H - 0.42, 0.08, 0.03).box(S.goldLeaf, len, 0.05, 0.22, len / 2, H - 0.26, 0.1, 0.02).box(S.mahogany, len, 0.2, 0.3, len / 2, H - 0.21, 0.13, 0.03).box(S.goldLeaf, len, 0.05, 0.36, len / 2, H - 0.02, 0.16, 0.02);
  for (let x = 0.15; x < len; x += 0.3) b.box(S.goldLeaf, 0.1, 0.1, 0.06, x, H - 0.4, 0.18);
  const frame = (x: number, y: number, w: number, h: number): void => {
    b.box(S.mahogany, w, h, 0.05, x, y, 0.015, 0.03);
    const t = 0.028;
    const g = S.goldLeaf;
    b.box(g, w - 0.16, t, 0.03, x, y + 0.08, 0.04).box(g, w - 0.16, t, 0.03, x, y + h - 0.08 - t, 0.04);
    b.box(g, t, h - 0.16, 0.03, x - w / 2 + 0.08 + t / 2, y + 0.08, 0.04).box(g, t, h - 0.16, 0.03, x + w / 2 - 0.08 - t / 2, y + 0.08, 0.04);
  };
  for (let i = 0; i < n; i++) {
    const c = (i + 0.5) * bay;
    const pw = (bay - 0.7) / 2;
    for (const s of [-1, 1]) {
      const x = c + s * (pw / 2 + 0.05);
      if (!free(x, pw / 2)) continue;
      frame(x, 0.34, pw, 0.68);
      frame(x, 1.36, pw, H - 2.0);
    }
  }
  for (let i = 0; i <= n; i++) {
    const x = Math.max(0.17, Math.min(len - 0.17, i * bay));
    if (!free(x, 0.2)) continue;
    b.box(S.mahogany, 0.34, H - 0.42, 0.12, x, 0, 0.06, 0.03);
    b.box(S.goldLeaf, 0.05, H - 1.2, 0.03, x - 0.08, 0.5, 0.12).box(S.goldLeaf, 0.05, H - 1.2, 0.03, x + 0.08, 0.5, 0.12);
    b.box(S.goldLeaf, 0.42, 0.14, 0.2, x, H - 0.58, 0.08, 0.03).box(S.blackMarble, 0.42, 0.34, 0.18, x, 0, 0.08, 0.03);
    sconce(b, x, 2.15, 0.13);
  }
}

export function sconce(b: Builder, x: number, y: number, z: number): void {
  b.box(S.gold, 0.1, 0.32, 0.03, x, y - 0.16, z, 0.01);
  b.lathe(S.gold, [[0.01, -0.12], [0.05, -0.09], [0.11, 0], [0.12, 0.02]], x, y, z + 0.12, 12);
  b.lathe(S.lampShade, [[0.1, 0], [0.13, 0.12], [0.12, 0.26], [0.08, 0.3]], x, y + 0.01, z + 0.12, 12);
  b.mark('sconce', x, y, z + 0.6);
}

export function painting(b: Builder, i: 0 | 1 | 2, x: number, y: number, z: number, w: number, h: number): void {
  const t = 0.09;
  b.box(S.gold, w + t * 2, t, 0.09, x, y - h / 2 - t, z, 0.025).box(S.gold, w + t * 2, t, 0.09, x, y + h / 2, z, 0.025);
  b.box(S.gold, t, h, 0.09, x - w / 2 - t / 2, y - h / 2, z, 0.025).box(S.gold, t, h, 0.09, x + w / 2 + t / 2, y - h / 2, z, 0.025);
  b.quad(surf('#fff', 0.5, 0, { art: `paint${i}`, emis: 0.12 }), w, h, x, y, z + 0.01);
}

/** Wall-mounted neon on a dark backing plate. */
export function neonBoard(b: Builder, art: 'neonSyndicate' | 'neonBlackjack' | 'neonJackpot' | 'neonLucky' | 'neonRoyal' | 'neonVip' | 'neonBar', x: number, y: number, z: number, w: number, h: number): void {
  b.quad(surf('#fff', 0.5, 0, { art, layer: Layer.neon, emis: 2.6 }), w, h, x, y, z + 0.06);
  for (const s of [-1, 1]) b.box(S.blackMetal, 0.04, 0.04, 0.12, x + s * w * 0.3, y, z);
  b.mark('pink', x, y, z + 1.4);
}

/** Brass posts with a drooping velvet rope between each pair of points. */
export function ropeLine(b: Builder, pts: [number, number][]): void {
  for (const [x, z] of pts) {
    b.lathe(S.gold, [[0.17, 0], [0.17, 0.025], [0.05, 0.05], [0.028, 0.08], [0.028, 0.86], [0.045, 0.88], [0.05, 0.93], [0.028, 0.985], [0, 0.99]], x, 0, z, 14);
  }
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [cx, cz] = pts[i];
    b.tube(S.velvetRed, Array.from({ length: 7 }, (_, k): [number, number, number] => { const t = k / 6; return [ax + (cx - ax) * t, 0.84 - Math.sin(t * Math.PI) * 0.26, az + (cz - az) * t]; }), 0.028, 14, 7);
  }
}
