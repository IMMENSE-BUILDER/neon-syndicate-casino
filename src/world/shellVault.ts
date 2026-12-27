import * as THREE from 'three';
import { CHECKPOINTS, LANDMARKS } from '../core/floors';
import type { Agent, GameState } from '../core/types';
import { Rng } from '../core/rng';
import { Builder, Layer, surf, type Surface } from './geo';
import type { Materials } from './material';
import { Shell } from './shell';
import { floorPlane, NO_REFLECT } from './shellMain';
import { S } from './surfaces';
import { zoneMap } from './zones';

/** Interior wall runs in cells, inclusive. Together with the perimeter they cover every B1 wall cell. */
export const INNER_WALLS: [number, number, number, number][] = [
  [16, 1, 16, 6], [16, 9, 16, 15], [1, 15, 15, 15], [17, 15, 20, 15], [25, 15, 28, 15],
  [29, 1, 29, 12], [30, 12, 33, 12], [36, 12, 42, 12],
  [32, 13, 32, 18], [32, 24, 32, 28], [12, 16, 12, 19], [12, 24, 12, 28],
];
const LOW = 1.3;
const HIGH = 3.6;

/** Cash bricks on the vault's pallets at each balance. Rises quickly early, then slows. */
const BRICKS_FULL = 1440;
const VAULT_FULL = 75_000_000;
export const bricksFor = (vault: number): number => (vault <= 0 ? 0 : Math.min(BRICKS_FULL, Math.max(1, Math.round(BRICKS_FULL * Math.sqrt(vault / VAULT_FULL)))));
const PER_LAYER = 12;
const PER_PALLET = 60;

export class VaultShell extends Shell {
  readonly ground: THREE.Mesh;
  private door = new THREE.Group();
  private wheel!: THREE.Mesh;
  private bricks: THREE.InstancedMesh;
  private pallets: THREE.InstancedMesh;
  private upgrades = new THREE.Group();
  private upgradeKey = '';
  private spin = 0;

  constructor(mats: Materials) {
    super('B1', mats);
    this.ground = floorPlane(this.w, this.d, mats.floor(zoneMap('B1'), new THREE.Vector2(this.w, this.d), 'vault'));
    this.root.add(this.ground);
    this.rockBase();
    this.outerWalls();
    this.innerWalls();
    this.vaultDoor();
    this.controlRoom();
    this.vaultRoom();
    this.corridors();
    this.shafts(() => -1, 3);

    const brick = new Builder();
    brick.box(surf('#e8ecd8', 0.8, 0, { layer: Layer.cash, scale: 1.4 }), 0.31, 0.2, 0.27, 0, 0, 0, 0.012).box(surf('#dcc890', 0.7), 0.07, 0.206, 0.276, 0, -0.002, 0).quad(surf('#fff', 0.8, 0, { art: 'banknote' }), 0.28, 0.24, 0, 0.202, 0, true);
    this.bricks = this.instanced(brick, BRICKS_FULL);
    const pallet = new Builder();
    for (let i = 0; i < 5; i++) pallet.box(S.bark, 1.24, 0.03, 0.17, 0, 0.11, -0.44 + i * 0.22);
    for (const x of [-0.55, 0, 0.55]) pallet.box(S.bark, 0.1, 0.11, 1.04, x, 0, 0);
    this.pallets = this.instanced(pallet, 24);
    this.root.add(this.upgrades);
  }

  private instanced(b: Builder, n: number): THREE.InstancedMesh {
    const g = b.build();
    g.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(0).map((_, i) => (i % 4 ? 0 : 1)), 4));
    const m = new THREE.InstancedMesh(g, this.mats.furniture, n);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.count = 0;
    this.root.add(m);
    return m;
  }

  private X(cx: number): number { return cx - this.w / 2; }
  private Z(cz: number): number { return cz - this.d / 2; }

  /** Excavated rock: a broken ledge and cliff around the bunker. */
  private rockBase(): void {
    const b = new Builder();
    for (let i = 0; i < 4; i++) this.side(b, i, (len) => rockBand(b, len, [[0.5, 0.02], [1.6, -0.25], [2.6, -1.2], [3.2, -3.2], [2.9, -5.6], [2.2, -8.5]], 40 + i), 0);
    b.box(surf('#0a0908', 1), this.w + 2, 0.3, this.d + 2, 0, -0.34, 0);
    this.mesh(b, false).layers.set(NO_REFLECT);
  }

  private outerWalls(): void {
    const kerb = new Builder();
    // Side order: north, west, south, east. Openings are given in cells along x or z.
    const openings: ([number, number] | null)[] = [null, [25, 26], null, [21, 22]];
    const dirs: [number, number][] = [[0, -1], [-1, 0], [0, 1], [1, 0]];
    for (let i = 0; i < 4; i++) {
      const o = openings[i];
      const tall = new Builder();
      const run = (b: Builder, H: number, dress: boolean): void => this.side(b, i, (len) => {
        const cell = o && (i === 1 ? [len - o[1], len - o[0]] : [o[0], o[1]]);
        const runs = cell ? [[-0.3, cell[0]], [cell[1], len + 0.3]] : [[-0.3, len + 0.3]];
        for (const [a, c] of runs) {
          b.box(S.concrete, c - a, H, 1.3, (a + c) / 2, 0, 0.35, 0.03);
          if (!dress) continue;
          b.box(S.cut, c - a, 0.04, 1.34, (a + c) / 2, H, 0.35);
          for (let x = a + 2; x < c - 1; x += 5.5) b.box(S.concrete, 0.5, H + 0.12, 0.3, x, 0, 1.1, 0.04);
        }
        if (!dress) return;
        if (cell) b.box(S.concrete, 1.02, H - 2.3, 1.3, (cell[0] + cell[1]) / 2, 2.3, 0.35);
        const z = 1.16;
        for (const [y, r, m] of [[H - 0.45, 0.14, S.gunmetal], [H - 0.85, 0.09, S.steel], [H - 1.1, 0.05, S.bronze]] as const) {
          b.rod(m, [0.4, y, z + 0.06], [len - 0.4, y, z + 0.06], r, 12);
          for (let x = 1.5; x < len; x += 2.7) b.at(x, y, z + 0.06, () => b.cyl(S.blackMetal, r + 0.03, r + 0.03, 0.12, 0, -0.06, 0, 10), 0, 0, Math.PI / 2);
        }
        for (let x = 5; x < len - 3; x += 9) {
          if (cell && x + 1 > cell[0] && x - 1 < cell[1]) continue;
          alarmLamp(b, x, 1.95, z);
          b.box(S.blackMetal, 1.5, 0.08, 0.16, x + 4, H - 1.45, z + 0.08, 0.02).box(S.tubeWhite, 1.4, 0.04, 0.1, x + 4, H - 1.48, z + 0.1).mark('tube', x + 4, 2, z + 1.6);
          b.rod(S.steel, [x + 1.6, 0.1, z + 0.02], [x + 1.6, H - 1.1, z + 0.02], 0.035);
          b.box(S.gunmetal, 0.42, 0.6, 0.16, x + 1.6, 1.0, z + 0.05, 0.02).quad(surf('#fff', 0.5, 0, { art: 'danger' }), 0.24, 0.24, x + 1.6, 1.36, z + 0.14);
        }
        b.at(0, 0, 0, () => rockBand(b, len, [[0.35, H - 0.2], [1.2, H + 0.25], [2.4, H - 0.5], [3.4, H - 2], [3.9, H - 4]], 80 + i));
      });
      run(kerb, 0.7, false);
      run(tall, HIGH, true);
      this.cutaway(tall, dirs[i][0], dirs[i][1]);
    }
    this.mesh(kerb);

    const b = new Builder();
    // Service door, storm drain and power junction.
    b.at(this.w / 2 - 0.5, 0, this.Z(21.5), () => {
      b.box(S.gunmetal, 0.12, 2.3, 0.12, -0.45, 0, -0.5).box(S.gunmetal, 0.12, 2.3, 0.12, -0.45, 0, 0.5).box(S.gunmetal, 0.12, 0.12, 1.1, -0.45, 2.24, 0);
      b.at(-0.45, 0, 0.44, () => { b.box(S.steel, 0.06, 2.2, 0.88, 0, 0.02, -0.44, 0.015).box(S.brass, 0.1, 0.05, 0.2, -0.05, 1.05, -0.74); }, 0.9);
      b.at(-0.58, 2.62, 0, () => b.quad(surf('#fff', 0.5, 0, { art: 'exit', emis: 2 }), 0.7, 0.35), -Math.PI / 2);
    });
    b.at(-this.w / 2 + 0.95, 0, this.Z(25.5), () => {
      b.add(new THREE.TorusGeometry(0.62, 0.12, 10, 28).rotateY(Math.PI / 2).translate(0, 0.72, 0), S.gunmetal);
      for (let k = -2; k <= 2; k++) b.rod(S.gunmetal, [0.02, 0.15, k * 0.2], [0.02, 1.3, k * 0.2], 0.022);
      b.box(surf('#0a1512', 0.06), 1.3, 0.012, 0.7, 0.5, 0, 0);
    });
    b.at(this.X(40.5), 0, this.Z(13.25), () => {
      b.box(S.gunmetal, 1.9, 2, 0.5, 0, 0, 0, 0.03).box(S.steel, 0.86, 1.8, 0.05, -0.46, 0.1, 0.26, 0.015).box(S.steel, 0.86, 1.8, 0.05, 0.46, 0.1, 0.26, 0.015);
      for (let k = 0; k < 4; k++) b.box(surf(k % 2 ? '#ffb02e' : '#3dff9a', 0.4, 0, { emis: 3 }), 0.06, 0.06, 0.02, -0.7 + k * 0.15, 1.65, 0.29);
      b.quad(surf('#fff', 0.5, 0, { art: 'danger' }), 0.4, 0.4, 0.46, 1.2, 0.295).quad(surf('#fff', 0.7, 0, { art: 'hazard' }), 1.9, 0.12, 0, 0.1, 0.3);
      for (const x of [-0.7, -0.2, 0.4]) b.rod(S.blackMetal, [x, 2, 0], [x, 2.9, -0.1], 0.06);
      b.mark('work', 0, 1.6, 1);
    });
    this.mesh(b);
  }

  private innerWalls(): void {
    const b = new Builder();
    const glass = new Builder();
    for (const [x0, z0, x1, z1] of INNER_WALLS) {
      const cx = this.X((x0 + x1 + 1) / 2), cz = this.Z((z0 + z1 + 1) / 2);
      const w = x1 - x0 + 1, d = z1 - z0 + 1;
      const thinX = w === 1 && d > 1, thinZ = d === 1;
      const tw = thinX ? 0.7 : w + (thinZ ? 0.0 : 0), td = thinZ ? 0.7 : d;
      const office = x0 >= 29 && z1 <= 12;
      const h = office ? 0.95 : LOW;
      b.box(S.concrete, tw, h, td, cx, 0, cz, 0.03).box(S.cut, tw + 0.05, 0.07, td + 0.05, cx, h, cz, 0.02);
      const long = thinX ? d : w;
      b.at(cx, 0, cz, () => {
        for (const s of [-1, 1]) {
          b.quad(surf('#fff', 0.8, 0, { art: 'hazard' }), Math.min(long, 3), 0.14, 0, 0.12, s * 0.352 * s);
          if (!office) b.rod(S.steel, [-long / 2 + 0.2, h - 0.24, s * 0.4], [long / 2 - 0.2, h - 0.24, s * 0.4], 0.045);
        }
        if (!office) return;
        const n = Math.max(1, Math.round(long / 1.5));
        for (let k = 0; k <= n; k++) b.box(S.blackMetal, 0.08, 1.75, 0.1, -long / 2 + (k / n) * long, h, 0);
        b.box(S.blackMetal, long, 0.09, 0.12, 0, h + 1.7, 0).box(S.blackMetal, long, 0.06, 0.12, 0, h + 0.05, 0).box(S.blackMetal, long, 0.05, 0.08, 0, h + 0.95, 0);
        glass.at(cx, 0, cz, () => glass.quad(surf('#8fd0e0', 0.05, 0.2), long, 1.65, 0, h + 0.88, 0), thinX ? Math.PI / 2 : 0);
      }, thinX ? Math.PI / 2 : 0);
    }
    // Square pillars where runs end, with height markings.
    for (const [x, z] of [[21, 15], [25, 15], [32, 19], [32, 24], [12, 20], [12, 24]]) {
      const px = this.X(x + (x === 21 ? 0 - 0.4 : x === 25 ? 0.4 : 0.5)), pz = this.Z(z + (z === 15 ? 0.5 : z === 19 || z === 20 ? -0.4 : 0.4));
      b.box(S.concrete, 0.9, 2.1, 0.9, px, 0, pz, 0.05).box(S.cut, 0.94, 0.06, 0.94, px, 2.1, pz);
      b.quad(surf('#fff', 0.6, 0, { art: 'danger' }), 0.42, 0.42, px, 1.5, pz + 0.455);
      b.at(px, 0, pz, () => b.quad(surf('#fff', 0.6, 0, { art: 'hazard' }), 0.9, 0.12, 0, 0.3, 0.455).at(0, 0, 0, () => b.quad(surf('#fff', 0.6, 0, { art: 'danger' }), 0.42, 0.42, 0, 1.5, 0.455), Math.PI / 2));
    }
    // Checkpoint portals: emitter posts and shutter housings the security system fires across.
    for (const c of CHECKPOINTS) {
      const a = c.cells[0], e = c.cells[c.cells.length - 1];
      const along = c.axis === 'x';
      const mx = this.X((a.cx + e.cx + 1) / 2), mz = this.Z((a.cz + e.cz + 1) / 2);
      const len = c.cells.length;
      b.at(mx, 0, mz, () => {
        for (const s of [-1, 1]) {
          b.box(S.blackMetal, 0.16, 2.0, 0.26, s * (len / 2 - 0.02), 0, 0, 0.02);
          for (let k = 0; k < 7; k++) b.box(S.neonRed, 0.05, 0.05, 0.05, s * (len / 2 - 0.12), 0.25 + k * 0.26, 0);
          b.box(S.steel, 0.12, 2.1, 0.12, s * (len / 2 - 0.02), 0, 0.22, 0.02);
        }
        b.box(S.gunmetal, len, 0.05, 0.5, 0, -0.03, 0);
      }, along ? 0 : Math.PI / 2);
    }
    this.mesh(b);
    this.mesh(glass, false, this.root, this.mats.glass);
  }

  /** The 2.6 m circular door, its frame and its hinge. */
  private vaultDoor(): void {
    const c = LANDMARKS.vaultDoor.cells;
    const x = this.X(c[0].cx + 0.5), z = this.Z((c[0].cz + c[1].cz + 1) / 2);
    const R = 1.22;
    const cy = 1.32;
    const b = new Builder();
    b.at(x, 0, z, () => {
      // Local z looks out of the vault into the corridor.
      const plate = new THREE.Shape();
      plate.moveTo(-2.1, 0); plate.lineTo(2.1, 0); plate.lineTo(2.1, 2.9); plate.lineTo(1.8, 3.2); plate.lineTo(-1.8, 3.2); plate.lineTo(-2.1, 2.9); plate.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, cy, R + 0.1, 0, Math.PI * 2, true);
      plate.holes.push(hole);
      b.add(new THREE.ExtrudeGeometry(plate, { depth: 0.9, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2, curveSegments: 40 }).translate(0, 0, -0.45), S.gunmetal);
      for (const f of [-0.42, -0.1, 0.22, 0.5]) b.add(new THREE.TorusGeometry(R + 0.08, 0.055, 8, 56).translate(0, cy, f), f === 0.5 ? S.chrome : S.steel);
      for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; b.at(Math.cos(a) * (R + 0.26), cy + Math.sin(a) * (R + 0.26), 0.47, () => b.cyl(S.chrome, 0.04, 0.04, 0.04, 0, 0, 0, 6), 0, Math.PI / 2); }
      b.box(S.blackMetal, 1.7, 0.42, 0.1, 0, 2.72, 0.48, 0.02).quad(surf('#fff', 0.4, 0, { art: 'vaultSign', emis: 1.7 }), 1.56, 0.39, 0, 2.93, 0.54);
      for (const s of [-1, 1]) {
        b.box(S.brass, 0.32, 0.5, 0.08, s * 1.78, 1.05, 0.48, 0.02);
        for (let k = 0; k < 6; k++) b.box(surf('#bfe9ff', 0.4, 0, { emis: 1.2 }), 0.06, 0.05, 0.02, s * 1.78 - 0.08 + (k % 3) * 0.08, 1.2 + Math.floor(k / 3) * 0.1, 0.53);
        for (let k = 0; k < 3; k++) b.at(s * 1.72, 0.45 + k * 0.16, 0.49, () => b.box(S.neonAmber, 0.3, 0.05, 0.02), 0, 0, 0.6);
        b.box(S.steel, 0.2, 3.1, 0.2, s * 2.16, 0, 0, 0.03);
      }
      b.box(S.gunmetal, 2.1, 0.06, 1.7, 0, 0.0, 0.25, 0.02).quad(surf('#fff', 0.7, 0, { art: 'hazard' }), 2.1, 0.16, 0, 0.065, 1.02, true);
      b.box(S.steel, 0.3, 0.5, 0.34, R + 0.36, 0.5, 0.62, 0.03).box(S.steel, 0.3, 0.5, 0.34, R + 0.36, 1.7, 0.62, 0.03);
      b.mark('tube', 0, 2, -2.4).mark('tube', 0.4, 2, 2);
    }, Math.PI / 2);
    this.mesh(b);

    const d = new Builder();
    // Door is drawn around its own hinge axis at local x = +(R + 0.36).
    const hx = R + 0.36;
    d.at(-hx, cy, 0, () => {
      const disc = (r: number, h: number, z0: number, m: Surface): void => { d.at(0, 0, z0, () => d.cyl(m, r, r, h, 0, 0, 0, 56), 0, Math.PI / 2); };
      disc(R - 0.1, 0.34, -0.42, S.steel);
      disc(R, 0.2, -0.12, S.gunmetal);
      disc(R - 0.12, 0.06, 0.08, S.steel);
      disc(0.42, 0.12, 0.12, S.gunmetal);
      for (const [r, t, zz] of [[R - 0.05, 0.05, 0.1], [0.78, 0.035, 0.15], [0.44, 0.03, 0.22]]) d.add(new THREE.TorusGeometry(r, t, 8, 56).translate(0, 0, zz), S.chrome);
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        d.at(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.15, () => d.box(S.brass, 0.34, 0.07, 0.08, 0, -0.035, 0, 0.015), 0, 0, a);
        d.at(Math.cos(a) * (R - 0.02), Math.sin(a) * (R - 0.02), -0.28, () => d.at(0, 0, 0, () => d.cyl(S.chrome, 0.05, 0.05, 0.22, 0, 0, 0, 10), 0, 0, -Math.PI / 2), 0, 0, a);
      }
    });
    for (const y of [0.75, 1.95]) d.box(S.steel, 0.5, 0.24, 0.16, -0.2, y - 0.12, 0.06, 0.03).cyl(S.chrome, 0.1, 0.1, 0.44, 0, y - 0.22, 0, 14);
    this.mesh(d, true, this.door);
    const w = new Builder();
    for (let i = 0; i < 5; i++) w.at(0, 0, 0, () => w.rod(S.chrome, [0, 0, 0], [0.5, 0, 0], 0.028, 10).sphere(S.gold, 0.05, 0.52, 0, 0, 1, 10), 0, 0, (i / 5) * Math.PI * 2);
    w.add(new THREE.TorusGeometry(0.42, 0.03, 8, 36), S.chrome).sphere(S.gold, 0.1, 0, 0, 0.02);
    this.wheel = this.mesh(w, true, this.door);
    this.wheel.position.set(-hx, cy, 0.34);
    // Local +x of the frame maps to world -z.
    this.door.position.set(x + 0.62, 0, z - hx);
    this.door.rotation.y = Math.PI / 2;
    this.root.add(this.door);
  }

  private controlRoom(): void {
    const r = LANDMARKS.cctvRoom;
    const b = new Builder();
    const cx = this.X((r.x0 + r.x1 + 1) / 2);
    const back = this.Z(r.z0);
    // Monitor wall bends towards the operators.
    for (let i = 0; i < 5; i++) {
      const a = (i - 2) * 0.22;
      b.at(cx + Math.sin(a) * 6.4, 0, back + 6.8 - Math.cos(a) * 6.35, () => {
        b.box(S.blackMetal, 1.42, 2.5, 0.08, 0, 0.5, -0.05, 0.02);
        for (let y = 0; y < 3; y++) {
          b.box(S.blackGloss, 1.34, 0.76, 0.06, 0, 0.64 + y * 0.78, 0.02, 0.02);
          b.quad(surf('#fff', 0.2, 0, { art: `monitor${((i * 3 + y * 5) % 8) as 0}`, emis: 1.7 }), 1.26, 0.68, 0, 1.02 + y * 0.78, 0.055);
        }
        b.mark('screen', 0, 1, 1.4);
      }, -a);
      const da = (i - 2) * 0.32;
      b.at(cx + Math.sin(da) * 4.6, 0, back + 7.4 - Math.cos(da) * 4.4, () => {
        b.box(S.gunmetal, 1.5, 0.06, 0.8, 0, 0.72, 0, 0.02).box(S.blackMetal, 1.4, 0.7, 0.1, 0, 0, -0.3).box(S.neonTeal, 1.4, 0.02, 0.02, 0, 0.69, 0.4);
        b.at(0, 0.78, -0.12, () => b.box(S.blackGloss, 0.62, 0.38, 0.04, 0, 0.08, 0, 0.01).quad(surf('#fff', 0.2, 0, { art: `monitor${((i * 3 + 1) % 8) as 0}`, emis: 1.5 }), 0.58, 0.34, 0, 0.27, 0.025).box(S.blackMetal, 0.2, 0.08, 0.14), 0, -0.1);
        b.box(S.plastic, 0.44, 0.02, 0.15, 0, 0.785, 0.16, 0.005).box(S.plastic, 0.07, 0.03, 0.1, 0.32, 0.785, 0.18, 0.01).cyl(S.white, 0.035, 0.04, 0.09, -0.5, 0.785, 0.1, 10);
      }, -da);
    }
    for (const [x, z, t] of [[-1.7, 4.4, 0.4], [1.6, 4.5, -0.5], [0.1, 4.9, 0.1]]) b.at(cx + x, 0, back + z, () => officeChair(b), Math.PI + t);
    for (let i = 0; i < 4; i++) b.at(this.X(42.55), 0, back + 1.2 + i * 1.05, () => rack(b, i), -Math.PI / 2);
    for (let i = 0; i < 2; i++) b.at(this.X(30.5), 0, back + 1.2 + i * 1.05, () => rack(b, i + 1), Math.PI / 2);
    b.at(this.X(42), 0, back + 7.6, () => {
      b.box(S.gunmetal, 0.9, 0.05, 1.9, 0, 0.74, 0, 0.02);
      for (const [x, z] of [[-0.4, -0.9], [0.4, -0.9], [-0.4, 0.9], [0.4, 0.9]]) b.cyl(S.steel, 0.025, 0.025, 0.74, x, 0, z, 8);
      b.box(S.bark, 0.4, 0.28, 0.5, 0, 0.8, -0.5, 0.01).box(S.white, 0.32, 0.06, 0.4, 0, 1.09, -0.5).box(S.plastic, 0.4, 0.3, 0.4, 0, 0.8, 0.4, 0.02);
    });
    b.mark('tube', cx - 3, 2, back + 4).mark('tube', cx + 3, 2, back + 7);
    this.mesh(b);
  }

  private vaultRoom(): void {
    const b = new Builder();
    // Barred cash cages along the north and west walls.
    for (let i = 0; i < 6; i++) b.at(this.X(2.3 + i * 1.95), 0, this.Z(1.45), () => cage(b, i));
    for (let i = 0; i < 2; i++) b.at(this.X(1.45), 0, this.Z(4 + i * 7.4), () => cage(b, i + 3), Math.PI / 2);
    for (const z of [5.4, 10.6]) {
      b.rod(S.blackMetal, [this.X(1), 3.3, this.Z(z)], [this.X(15.8), 3.3, this.Z(z)], 0.05, 6);
      for (let k = 0; k < 4; k++) b.box(S.blackMetal, 1.8, 0.06, 0.16, this.X(3.2 + k * 3.3), 3.18, this.Z(z)).box(S.tubeWhite, 1.7, 0.03, 0.1, this.X(3.2 + k * 3.3), 3.15, this.Z(z)).mark('tube', this.X(3.2 + k * 3.3), 2, this.Z(z));
    }
    b.at(this.X(14.9), 0, this.Z(13.7), () => {
      b.box(S.gunmetal, 1.3, 0.05, 0.7, 0, 0.8, 0, 0.02).box(S.gunmetal, 1.2, 0.76, 0.6, 0, 0, 0, 0.02);
      for (const x of [-0.35, 0.3]) b.box(S.white, 0.34, 0.22, 0.32, x, 0.85, 0, 0.04).box(S.neonTeal, 0.14, 0.04, 0.02, x, 0.98, 0.165);
    });
    this.mesh(b);
  }

  /** Set dressing pushed against walls, clear of the routes. */
  private corridors(): void {
    const b = new Builder();
    const rng = new Rng(9);
    const crate = (x: number, z: number, s: number, y = 0): void => { b.at(this.X(x), y, this.Z(z), () => {
      const c = rng.chance(0.3) ? S.gunmetal : surf('#8a8058', 0.85, 0, { layer: Layer.wood, scale: 0.8 });
      b.box(c, s, s * 0.7, s * 0.8, 0, 0, 0, 0.02).box(S.blackMetal, s + 0.02, 0.05, s * 0.82, 0, s * 0.12, 0).box(S.blackMetal, s + 0.02, 0.05, s * 0.82, 0, s * 0.5, 0);
    }, rng.range(-0.15, 0.15)); };
    crate(28.2, 1.7, 1.1); crate(27.1, 1.6, 0.8); crate(28.3, 1.7, 0.7, 0.78);
    crate(33.8, 28.2, 1.1); crate(35, 28.3, 0.9); crate(33.9, 28.2, 0.8, 0.78);
    crate(13.8, 28.2, 1); crate(15, 28.3, 0.8);
    crate(17.9, 1.7, 0.9); crate(1.7, 17, 1); crate(1.8, 18.2, 0.8);
    for (const [x, z] of [[41.9, 28], [41.2, 28.2], [1.8, 28.1], [2.5, 28.2]]) b.at(this.X(x), 0, this.Z(z), () => b.cyl(surf('#1d4f8a', 0.5, 0.3), 0.3, 0.3, 0.85, 0, 0, 0, 18).torus(S.steel, 0.3, 0.02, 0, 0.3, 0, 18).torus(S.steel, 0.3, 0.02, 0, 0.58, 0, 18).cyl(S.steel, 0.27, 0.27, 0.02, 0, 0.84, 0, 18));
    b.at(this.X(41.8), 0, this.Z(17.4), () => {
      b.box(surf('#a81e1e', 0.4, 0.3), 0.7, 0.04, 1.1, 0, 0.85, 0, 0.01).box(surf('#a81e1e', 0.4, 0.3), 0.7, 0.04, 1.1, 0, 0.4, 0, 0.01);
      for (const [x, z] of [[-0.32, -0.5], [0.32, -0.5], [-0.32, 0.5], [0.32, 0.5]]) b.cyl(S.steel, 0.02, 0.02, 0.85, x, 0.06, z, 8).sphere(S.blackMetal, 0.06, x, 0.06, z, 1, 8);
      b.rod(S.chrome, [-0.2, 0.9, -0.3], [0.2, 0.9, 0.1], 0.02).box(S.gunmetal, 0.2, 0.12, 0.3, 0, 0.89, 0.35, 0.01);
    });
    b.mark('tube', 0, 2, this.Z(20)).mark('tube', this.X(17), 2, this.Z(22)).mark('tube', this.X(27), 2, this.Z(18)).mark('tube', this.X(19), 2, this.Z(5)).mark('tube', this.X(38), 2, this.Z(20)).mark('tube', this.X(6), 2, this.Z(22));
    this.mesh(b);
  }

  /** Equipment bought through vault upgrades. */
  private syncUpgrades(state: GameState): void {
    const u = state.security.vaultUpgrades;
    const key = `${u.racks}${u.generator}${u.blastDoors}`;
    if (key === this.upgradeKey) return;
    this.upgradeKey = key;
    this.upgrades.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.upgrades.clear();
    const b = new Builder();
    for (let i = 0; i < u.racks * 2; i++) b.at(this.X(3 + i * 2.1), 0, this.Z(14.3), () => shelf(b, i), Math.PI);
    for (let i = 0; i < u.generator; i++) b.at(this.X(34.3 + i * 1.75), 0, this.Z(13.65), () => {
      b.box(surf('#c9851a', 0.45, 0.4), 1.4, 0.95, 0.7, 0, 0.16, 0, 0.05).box(S.blackMetal, 1.5, 0.14, 0.8, 0, 0.02, 0, 0.02);
      for (let k = 0; k < 5; k++) b.box(S.blackMetal, 0.5, 0.04, 0.03, 0.3, 0.4 + k * 0.1, 0.35);
      b.cyl(S.steel, 0.06, 0.06, 0.5, -0.5, 1.1, 0, 10).box(S.blackGloss, 0.4, 0.3, 0.03, -0.35, 0.55, 0.35).box(surf('#3dff9a', 0.4, 0, { emis: 3 }), 0.07, 0.07, 0.02, -0.4, 0.68, 0.375);
    });
    const c = LANDMARKS.vaultDoor.cells[0];
    for (let i = 0; i < u.blastDoors; i++) for (const s of [-1, 1]) {
      b.box(S.gunmetal, 0.7, 2.6, 0.34, this.X(c.cx + 1.2), 0, this.Z(c.cz + 1) + s * (2.45 + i * 0.4), 0.05).box(S.neonAmber, 0.04, 0.4, 0.05, this.X(c.cx + 1.56), 1.6, this.Z(c.cz + 1) + s * (2.45 + i * 0.4));
    }
    if (b.vertexCount) this.mesh(b, true, this.upgrades);
  }

  override update(dt: number, yaw: number, agents: Agent[], state: GameState): void {
    super.update(dt, yaw, agents, state);
    const open = THREE.MathUtils.clamp(state.security.vaultDoor.open, 0, 1);
    const turning = Math.abs(open * 1.95 - (this.door.rotation.y - Math.PI / 2));
    this.door.rotation.y += (Math.PI / 2 + open * 1.95 - this.door.rotation.y) * (1 - Math.exp(-dt * 3));
    this.spin += dt * Math.min(3, turning * 5);
    this.wheel.rotation.z = this.spin + open * 4;
    this.syncUpgrades(state);
    const n = bricksFor(state.economy.vault);
    if (n !== this.bricks.count || !this.pallets.count) this.stack(n);
  }

  private stack(n: number): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    // Rows either side of the central aisle, filled from the door inwards.
    const spots: [number, number][] = [];
    for (let c = 0; c < 6; c++) for (const z of [11.5, 4.6, 12.9, 3.1]) spots.push([13.2 - c * 1.95, z]);
    const used = Math.max(1, Math.ceil(n / PER_PALLET));
    this.pallets.count = Math.min(24, used + 1);
    for (let i = 0; i < this.pallets.count; i++) this.pallets.setMatrixAt(i, m.makeTranslation(this.X(spots[i][0]), 0, this.Z(spots[i][1])));
    for (let i = 0; i < n; i++) {
      const p = Math.floor(i / PER_PALLET);
      const k = i % PER_PALLET;
      const layer = Math.floor(k / PER_LAYER);
      const j = k % PER_LAYER;
      const r = Math.sin(i * 91.7) * 0.5;
      m.compose(new THREE.Vector3(this.X(spots[p][0]) - 0.33 + (j % 3) * 0.33 + r * 0.012, 0.15 + layer * 0.205, this.Z(spots[p][1]) - 0.42 + Math.floor(j / 3) * 0.28), q.setFromAxisAngle(up, r * 0.07), one);
      this.bricks.setMatrixAt(i, m);
    }
    this.bricks.count = n;
    this.bricks.instanceMatrix.needsUpdate = this.pallets.instanceMatrix.needsUpdate = true;
  }
}

function alarmLamp(b: Builder, x: number, y: number, z: number): void {
  b.box(S.blackMetal, 0.2, 0.28, 0.08, x, y - 0.14, z, 0.02).sphere(S.neonRed, 0.09, x, y, z + 0.1, 1, 12);
  for (const a of [-0.07, 0, 0.07]) b.add(new THREE.TorusGeometry(0.11, 0.008, 4, 12, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI / 2).translate(x + a, y, z + 0.04), S.steel);
  b.mark('red', x, y, z + 1);
}

function officeChair(b: Builder): void {
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; b.rod(S.blackMetal, [0, 0.1, 0], [Math.sin(a) * 0.28, 0.05, Math.cos(a) * 0.28], 0.02); }
  b.cyl(S.chrome, 0.03, 0.03, 0.36, 0, 0.1, 0, 10).box(S.leatherBlack, 0.48, 0.09, 0.46, 0, 0.45, 0, 0.035).box(S.leatherBlack, 0.44, 0.6, 0.08, 0, 0.6, -0.24, 0.035);
  for (const s of [-1, 1]) b.box(S.plastic, 0.05, 0.04, 0.3, s * 0.27, 0.68, 0, 0.01).box(S.plastic, 0.04, 0.2, 0.05, s * 0.27, 0.5, 0);
}

function rack(b: Builder, i: number): void {
  b.box(S.blackMetal, 0.96, 2.25, 0.8, 0, 0, 0, 0.02).quad(surf('#fff', 0.35, 0, { art: i % 2 ? 'servers2' : 'server', emis: 1.1 }), 0.86, 2.05, 0, 1.12, 0.41);
}

function cage(b: Builder, i: number): void {
  b.box(S.gunmetal, 1.8, 0.08, 0.8, 0, 0, 0).box(S.gunmetal, 1.8, 0.07, 0.8, 0, 2.1, 0).box(S.gunmetal, 1.8, 2.1, 0.04, 0, 0, -0.38);
  for (const s of [-1, 1]) b.box(S.gunmetal, 0.06, 2.1, 0.8, s * 0.88, 0, 0);
  for (let k = 0; k < 15; k++) b.rod(S.steel, [-0.8 + k * 0.115, 0.08, 0.38], [-0.8 + k * 0.115, 2.1, 0.38], 0.012, 5);
  for (const y of [0.7, 1.4]) b.box(S.steel, 1.76, 0.03, 0.03, 0, y, 0.38).box(S.gunmetal, 1.7, 0.03, 0.7, 0, y, 0);
  b.box(S.brass, 0.12, 0.16, 0.05, 0.3, 1.02, 0.4, 0.01);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if ((x * 7 + y * 3 + i * 5) % 4) {
    const cash = (x + y + i) % 2;
    b.box(cash ? surf('#dfe6cc', 0.8, 0, { layer: Layer.cash, scale: 1.4 }) : S.bark, 0.42, 0.26 + ((x + i) % 2) * 0.12, 0.45, -0.52 + x * 0.52, 0.1 + y * 0.7, 0, 0.012);
  }
}

function shelf(b: Builder, i: number): void {
  for (const [x, z] of [[-0.95, -0.3], [0.95, -0.3], [-0.95, 0.3], [0.95, 0.3]]) b.box(S.gunmetal, 0.05, 1.9, 0.05, x, 0, z);
  for (let y = 0; y < 3; y++) {
    b.box(S.steel, 1.96, 0.04, 0.66, 0, 0.3 + y * 0.65, 0);
    for (let k = 0; k < 4; k++) b.box(k % 3 === i % 3 ? S.goldLeaf : surf('#dfe6cc', 0.8, 0, { layer: Layer.cash, scale: 1.4 }), 0.36, 0.2 + ((k + y) % 2) * 0.15, 0.42, -0.68 + k * 0.45, 0.34 + y * 0.65, 0, 0.012);
  }
}

/** Broken rock swept along a wall from an (outwards, y) profile. */
function rockBand(b: Builder, len: number, profile: [number, number][], seed: number): void {
  const rng = new Rng(seed);
  const cols = Math.round(len / 0.7);
  const rows = (profile.length - 1) * 3;
  const pos: number[] = [];
  const idx: number[] = [];
  const phase = [rng.range(0, 9), rng.range(0, 9), rng.range(0, 9)];
  for (let i = 0; i <= cols; i++) {
    const t = i / cols;
    for (let j = 0; j <= rows; j++) {
      const f = (j / rows) * (profile.length - 1);
      const k = Math.min(profile.length - 2, Math.floor(f));
      const o = profile[k][0] + (profile[k + 1][0] - profile[k][0]) * (f - k);
      const y = profile[k][1] + (profile[k + 1][1] - profile[k][1]) * (f - k);
      const x = -o + t * (len + o * 2);
      const big = Math.sin(x * 0.55 + phase[0]) * 0.5 + Math.sin(x * 1.3 + phase[1] + j) * 0.35;
      const edge = j === 0 ? 0.1 : 1;
      pos.push(x + rng.range(-0.18, 0.18) * edge * (i && i < cols ? 1 : 0), y + (rng.range(-0.22, 0.22) + big * 0.3) * edge * (j === 0 ? 0 : 1), -(o + (rng.range(-0.25, 0.25) + big * 0.5) * edge));
      if (i < cols && j < rows) { const a = i * (rows + 1) + j; idx.push(a, a + rows + 1, a + 1, a + 1, a + rows + 1, a + rows + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  b.add(flat, S.rock);
}
