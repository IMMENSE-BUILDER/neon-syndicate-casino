import * as THREE from 'three';
import { PLANS, type Wing } from '../core/floors';
import { champagne, feature, grotto, suite, wallWithBays, wingDoors } from './bays';
import type { SharedParts } from './furniture';
import { Pool } from './instances';
import { Builder, surf } from './geo';
import type { Materials } from './material';
import { neonBoard, painting, Shell, WING } from './shell';
import { floorPlane, NO_REFLECT } from './shellMain';
import { S } from './surfaces';
import { zoneMap } from './zones';

/** Drop from the mezzanine to the gaming floor beneath it. */
export const DROP = 5.6;

const H = 3.9;
/** Step up into the fixed rooms around the edge. */
const RAISE = 0.24;

export class MezzShell extends Shell {
  readonly ground: THREE.Mesh;
  /** Dim main floor glimpsed over the balcony. Furniture is added by the views module. */
  readonly below = new THREE.Group();

  constructor(mats: Materials, parts: SharedParts) {
    super('2F', mats);
    this.ground = floorPlane(this.w, this.d, mats.floor(zoneMap('2F'), new THREE.Vector2(this.w, this.d), 'vip'));
    this.root.add(this.ground);
    const EAST = this.w - WING;
    const base = new Builder();
    base.box(S.ebony, this.w + 0.7, 0.62, this.d + 0.7, 0, -0.66, 0, 0.05);
    this.mesh(base).layers.set(NO_REFLECT);
    const trim = (b: Builder, a: number, c: number): void => {
      const n = c - a, x = (a + c) / 2;
      b.box(S.goldLeaf, n, 0.07, 0.1, x, -0.1, -0.38, 0.02).box(S.goldLeaf, n, 0.07, 0.1, x, -0.62, -0.38, 0.02);
      b.box(S.neonPink, n, 0.035, 0.035, x, -0.38, -0.4).box(S.neonAmber, n, 0.025, 0.025, x, -0.7, -0.36).box(S.brass, n, 0.12, 0.05, x, -0.04, -0.33, 0.02);
    };
    const normals: [number, number][] = [[0, -1], [-1, 0], [0, 1], [1, 0]];
    // Brass and glass balustrades, shown on whichever sides the walls have dropped from.
    const balcony = (i: number, a: number, c: number, wing?: string): void => {
      const rail = new Builder();
      const glass = new Builder();
      this.side(rail, i, () => {
        trim(rail, a - 0.35, c + 0.35);
        const n = Math.round((c - a) / 2);
        for (let k = 0; k <= n; k++) {
          const x = a + (k / n) * (c - a);
          rail.box(S.brass, 0.13, 1.02, 0.13, x, 0, -0.18, 0.025).box(S.goldLeaf, 0.19, 0.06, 0.19, x, 1.02, -0.18, 0.02).sphere(S.gold, 0.07, x, 1.14, -0.18, 1, 10).box(S.goldLeaf, 0.18, 0.08, 0.18, x, 0, -0.18, 0.02);
        }
        const len = c - a, x = (a + c) / 2;
        rail.box(S.mahogany, len, 0.06, 0.13, x, 0.96, -0.18, 0.02).box(S.brass, len, 0.03, 0.09, x, 0.93, -0.18).box(S.brass, len, 0.05, 0.07, x, 0.12, -0.18, 0.015);
      });
      this.side(glass, i, () => glass.quad(surf('#9fd4e0', 0.04, 0.2), c - a, 0.76, (a + c) / 2, 0.54, -0.18));
      this.nearEdge(rail, ...normals[i], wing);
      this.nearEdge(glass, ...normals[i], wing, mats.glass);
    };
    balcony(0, 0, EAST); balcony(0, EAST, this.w, 'suites'); balcony(1, 0, this.d); balcony(2, WING, this.w); balcony(2, 0, WING, 'suites'); balcony(3, 0, this.d, 'suites');

    const wall = (i: number, wing: string | undefined, dress: (b: Builder, len: number) => void): THREE.Object3D => {
      const b = new Builder();
      this.side(b, i, (len) => dress(b, len));
      const c = this.cutaway(b, ...normals[i]);
      c.wing = wing;
      return c.mesh;
    };
    const cove = (b: Builder, a: number, c: number): void => { b.box(S.neonPink, c - a, 0.03, 0.03, (a + c) / 2, H + 0.02, 0.34).box(S.neonAmber, c - a, 0.025, 0.025, (a + c) / 2, H - 0.3, 0.36); };
    const north = wall(0, undefined, (b) => {
      wallWithBays(b, 0, EAST, H, RAISE, [champagne(7.2, 14.4), grotto(16.2, 22.8)], { bay: 3.6, skip: [[3.8, 6.2], [23.8, 26.2]] });
      cove(b, 0, EAST);
      neonBoard(b, 'neonVip', 1.9, 2.5, 0.12, 2.2, 1.1);
    });
    const water = new Pool(parts.water[2], parts.waterMat, 1, { order: 2 });
    water.begin(); water.push(new THREE.Matrix4().makeTranslation(19.5 - this.w / 2, RAISE, -this.d / 2 - 2.25)); water.end();
    north.add(water.mesh);
    wall(1, undefined, (b, len) => {
      wallWithBays(b, 0, len, H, RAISE, [suite(1.2, 7.4, false), suite(13.2, 19.4, true), suite(20.4, 26.6, false)], { bay: 3.6 });
      cove(b, 0, len);
      feature(b, 10.3, 4, H);
    });
    wall(2, undefined, (b, len) => { wallWithBays(b, WING, len, H, RAISE, [], { bay: 3.6 }); cove(b, WING, len); feature(b, len / 2, 3.8, H); painting(b, 0, 12, 2.3, 0.09, 1.7, 1.2); });
    wall(2, 'suites', (b) => { wallWithBays(b, 0, WING, H, RAISE, [], { bay: 3.6 }); cove(b, 0, WING); });
    wall(0, 'suites', (b, len) => { wallWithBays(b, EAST, len, H, RAISE, [], { bay: 3.6 }); cove(b, EAST, len); neonBoard(b, 'neonVip', 31.9, 2.5, 0.12, 2.6, 1.3); });
    wall(3, 'suites', (b, len) => { wallWithBays(b, 0, len, H, RAISE, [suite(5, 11.2, true), suite(16.8, 23, false)], { bay: 3.6 }); cove(b, 0, len); feature(b, len / 2, 3.8, H); });
    // Recessed downlights over the gaming floor.
    for (let x = -15; x < 10; x += 6) for (let z = -11; z < 14; z += 5.5) this.lamps.push({ x, z, rx: 5.2, rz: 5.2, r: 0.5, g: 0.4, b: 0.34 });

    const m = PLANS['1F'];
    const lower = floorPlane(m.w, m.d, mats.floor(zoneMap('1F'), new THREE.Vector2(m.w, m.d), 'main'));
    this.below.add(lower);
    this.below.position.set(0, -DROP, 0);
    const edge = new Builder();
    edge.box(S.cut, m.w + 0.8, 0.9, 0.4, 0, -0.5, m.d / 2 + 0.2).box(S.cut, 0.4, 0.9, m.d + 0.8, m.w / 2 + 0.2, -0.5, 0).box(S.cut, m.w + 0.8, 0.9, 0.4, 0, -0.5, -m.d / 2 - 0.2).box(S.cut, 0.4, 0.9, m.d + 0.8, -m.w / 2 - 0.2, -0.5, 0);
    this.mesh(edge, false, this.below).layers.set(NO_REFLECT);
    this.root.add(this.below);
    this.shafts(() => 1, 3.05);
    this.syncWings({ wings: [] } as never);
  }

  protected partition(b: Builder, _w: Wing, len: number): void {
    wallWithBays(b, 0, len, H, RAISE, [], { bay: 3.6 });
    feature(b, len * 0.3, 3.8, H);
    wingDoors(b, len * 0.72);
  }
}
