import * as THREE from 'three';
import { PLANS } from '../core/floors';
import { Builder, Layer, surf } from './geo';
import type { Materials } from './material';
import { neonBoard, painting, panelWall, Shell } from './shell';
import { floorPlane, NO_REFLECT } from './shellMain';
import { S } from './surfaces';
import { zoneMap } from './zones';

/** Drop from the mezzanine to the gaming floor beneath it. */
export const DROP = 5.6;

export class MezzShell extends Shell {
  readonly ground: THREE.Mesh;
  /** Dim main floor glimpsed over the balcony. Furniture is added by the views module. */
  readonly below = new THREE.Group();

  constructor(mats: Materials) {
    super('2F', mats);
    const H = 3.9;
    this.ground = floorPlane(this.w, this.d, mats.floor(zoneMap('2F'), new THREE.Vector2(this.w, this.d), 'vip'));
    this.root.add(this.ground);
    const slab = new Builder();
    slab.box(S.mahoganyDark, this.w + 0.7, 0.62, this.d + 0.7, 0, -0.66, 0, 0.05);
    for (let i = 0; i < 4; i++) this.side(slab, i, (len) => {
      const n = len + 0.7;
      slab.box(S.goldLeaf, n, 0.07, 0.1, len / 2, -0.1, -0.38, 0.02).box(S.goldLeaf, n, 0.07, 0.1, len / 2, -0.62, -0.38, 0.02);
      slab.box(S.neonPink, n, 0.035, 0.035, len / 2, -0.38, -0.4).box(S.neonAmber, n, 0.025, 0.025, len / 2, -0.7, -0.36);
      slab.box(S.brass, n, 0.12, 0.05, len / 2, -0.04, -0.33, 0.02);
    });
    this.mesh(slab).layers.set(NO_REFLECT);

    // Brass and glass balustrade on all sides; the far runs hide inside the walls.
    const rail = new Builder();
    const glass = new Builder();
    for (let i = 0; i < 4; i++) this.side(rail, i, (len) => {
      const n = Math.round(len / 2);
      for (let k = 0; k <= n; k++) {
        const x = (k / n) * len;
        rail.box(S.brass, 0.13, 1.02, 0.13, x, 0, -0.18, 0.025).box(S.goldLeaf, 0.19, 0.06, 0.19, x, 1.02, -0.18, 0.02).sphere(S.gold, 0.07, x, 1.14, -0.18, 1, 10).box(S.goldLeaf, 0.18, 0.08, 0.18, x, 0, -0.18, 0.02);
      }
      rail.box(S.mahogany, len, 0.06, 0.13, len / 2, 0.96, -0.18, 0.02).box(S.brass, len, 0.03, 0.09, len / 2, 0.93, -0.18).box(S.brass, len, 0.05, 0.07, len / 2, 0.12, -0.18, 0.015);
      this.side(glass, i, () => glass.quad(surf('#9fd4e0', 0.04, 0.2), len, 0.76, len / 2, 0.54, -0.18));
    });
    this.mesh(rail);
    this.mesh(glass, false, this.root, mats.glass);

    const wall = (i: number, nx: number, nz: number, dress: (b: Builder, len: number) => void, skip: [number, number][] = []): void => {
      const b = new Builder();
      this.side(b, i, (len) => {
        b.at(0, 0, 0, () => { panelWall(b, len, H, { bay: 3.6, skip }); dress(b, len); });
        // Cove light along the cornice.
        b.box(S.neonPink, len, 0.03, 0.03, len / 2, H + 0.02, 0.34);
      });
      this.cutaway(b, nx, nz);
    };
    const feature = (b: Builder, x: number, w: number): void => {
      b.box(S.blackMarble, w, H - 0.5, 0.12, x, 0.02, 0.1, 0.02);
      for (const s of [-1, 1]) { b.box(S.goldLeaf, 0.08, H - 0.5, 0.17, x + (s * w) / 2, 0.02, 0.1, 0.02); b.box(S.neonAmber, 0.03, H - 0.8, 0.03, x + s * (w / 2 - 0.14), 0.15, 0.18); b.mark('sconce', x + s * (w / 2 - 0.14), 1.6, 0.7); }
      b.quad(surf('#fff', 0.4, 0, { art: 'crest', layer: Layer.neon, emis: 2.1 }), 1.05, 1.05, x, 2.72, 0.19);
      b.quad(surf('#fff', 0.4, 0, { art: 'neonSyndicate', layer: Layer.neon, emis: 2.2 }), 2.3, 1.15, x, 1.5, 0.19);
      b.mark('pink', x, 1.6, 1.4);
    };
    wall(0, 0, -1, (b) => {
      feature(b, 14.5, 3.8);
      painting(b, 2, 9.2, 2.3, 0.09, 1.7, 1.2);
      painting(b, 0, 20.4, 2.3, 0.09, 1.7, 1.2);
      neonBoard(b, 'neonVip', 31.5, 2.5, 0.12, 2.6, 1.3);
    }, [[3.8, 6.2], [23.8, 26.2]]);
    wall(1, -1, 0, (b, len) => {
      feature(b, len * 0.5, 3.8);
      neonBoard(b, 'neonBlackjack', len * 0.8, 2.55, 0.12, 3, 1);
      painting(b, 1, len * 0.2, 2.3, 0.09, 1.7, 1.2);
    });
    wall(2, 0, 1, (b, len) => { feature(b, len / 2, 3.8); painting(b, 0, 7, 2.3, 0.09, 1.7, 1.2); });
    wall(3, 1, 0, (b, len) => { feature(b, len / 2, 3.8); });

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
}
