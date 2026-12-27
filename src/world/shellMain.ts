import * as THREE from 'three';
import { type Wing, LANDMARKS } from '../core/floors';
import { Builder, surf } from './geo';
import type { Materials } from './material';
import { feature, lounge, treasury, wallWithBays, wingDoors } from './bays';
import { kerb, neonBoard, painting, ropeLine, Shell, WING } from './shell';
import { S } from './surfaces';
import { zoneMap } from './zones';

export const NO_REFLECT = 1;

export function floorPlane(w: number, d: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
  m.receiveShadow = true;
  m.layers.set(NO_REFLECT);
  return m;
}

const H = 4.1;
/** Bay floors sit level with the kerb. */
const RAISE = 0.56;

export class MainShell extends Shell {
  readonly ground: THREE.Mesh;

  constructor(mats: Materials) {
    super('1F', mats);
    this.ground = floorPlane(this.w, this.d, mats.floor(zoneMap('1F'), new THREE.Vector2(this.w, this.d), 'main'));
    this.root.add(this.ground);

    // Structural slab and kerb: the cut edge of the building.
    const e = LANDMARKS.entrance.cells;
    const gap: [number, number] = [e[0].cx - 0.7, e[e.length - 1].cx + 1.7];
    const slab = new Builder();
    slab.box(S.cut, this.w + 1, 0.9, this.d + 1, 0, -0.92, 0, 0.04);
    this.mesh(slab).layers.set(NO_REFLECT);
    // Each outer edge is split so the parts around an unbought wing can stay hidden.
    const EAST = this.w - WING;
    const spans: [side: number, a: number, c: number, wing?: string][] = [
      [0, WING, EAST], [0, 0, WING, 'west'], [0, EAST, this.w, 'east'], [1, 0, this.d, 'west'], [3, 0, this.d, 'east'],
      [2, WING, this.w - gap[1]], [2, this.w - gap[0], EAST], [2, 0, WING, 'east'], [2, EAST, this.w, 'west'],
    ];
    for (const wing of [undefined, 'west', 'east']) {
      const b = new Builder();
      for (const [i, a, c, id] of spans) if (id === wing) this.side(b, i, (len) => kerb(b, a - (i % 2 === 0 && a === 0 ? 0.42 : 0), c + (i % 2 === 0 && c === len ? 0.42 : 0)));
      this.gate(this.mesh(b), wing);
    }

    const north = new Builder();
    this.side(north, 0, () => {
      wallWithBays(north, WING, EAST, H, RAISE, [lounge(13.4, 20.6), treasury(28, 34)], { skip: [[9.8, 12.2], [35.8, 38.2]] });
      feature(north, 24.3, 5.6, H);
      arch(north, 11, H);
      arch(north, 37, H);
    });
    this.cutaway(north, 0, -1);
    const south = new Builder();
    this.side(south, 2, () => {
      wallWithBays(south, WING, this.w - gap[1], H, RAISE, []);
      wallWithBays(south, this.w - gap[0], EAST, H, RAISE, []);
      neonBoard(south, 'neonRoyal', 14, 2.6, 0.14, 3.3, 1.1);
      neonBoard(south, 'neonJackpot', this.w - 14, 2.6, 0.14, 3.3, 1.1);
    });
    this.cutaway(south, 0, 1);
    // Walls of the wings themselves.
    for (const [i, a, c, id] of spans) {
      if (!id) continue;
      const b = new Builder();
      this.side(b, i, () => {
        if (i % 2) this.gallery(b, this.d, null); else { wallWithBays(b, a, c, H, RAISE, []); painting(b, i ? 1 : 2, (a + c) / 2, 2.35, 0.09, 1.6, 1.15); }
      });
      const n = [[0, -1], [-1, 0], [0, 1], [1, 0]][i];
      this.cutaway(b, n[0], n[1]).wing = id;
    }

    this.shafts(() => 1, 3.05);
    this.entrance();
    this.syncWings({ wings: [] } as never);
  }

  /** Long side wall with raised lounges between the signs. */
  private gallery(b: Builder, len: number, doors: Wing | null): void {
    wallWithBays(b, 0, len, H, RAISE, [lounge(3.4, 10.4), lounge(15.6, 22.6), lounge(27.8, 34.8)]);
    neonBoard(b, 'neonLucky', 13, 2.75, 0.14, 3.3, 1.1);
    if (doors) wingDoors(b, 25.2); else neonBoard(b, 'neonJackpot', 25.2, 2.75, 0.14, 3.3, 1.1);
  }

  protected partition(b: Builder, w: Wing, len: number): void { this.gallery(b, len, w); }

  /** Stone portal with brass and glass doors, a canopy sign and a red carpet to the street. */
  private entrance(): void {
    const b = new Builder();
    const glass = new Builder();
    const z = this.d / 2;
    b.at(0, 0, z, () => {
      for (const s of [-1, 1]) {
        const x = s * 2.55;
        b.box(S.marble, 0.7, 3, 0.8, x, 0, 0.12, 0.05).box(S.blackMarble, 0.82, 0.3, 0.92, x, 0, 0.12, 0.03).box(S.goldLeaf, 0.84, 0.1, 0.94, x, 2.9, 0.12, 0.03).box(S.marble, 0.8, 0.16, 0.9, x, 3, 0.12, 0.03);
        for (const f of [-1, 1]) {
          b.box(S.gold, 0.2, 0.5, 0.05, x, 1.65, 0.12 + f * 0.42, 0.015).box(S.lampShade, 0.14, 0.38, 0.1, x, 1.71, 0.12 + f * 0.47, 0.02);
          b.mark('sconce', x, 1.8, f * 1.3);
        }
        // Side lights: glazed bays next to the doors.
        const w = 2.4, sx = s * 4.1;
        b.box(S.brass, w, 0.08, 0.1, sx, 2.5, 0.1, 0.02).box(S.brass, w, 0.1, 0.1, sx, 0.62, 0.1, 0.02).box(S.brass, 0.09, 2, 0.1, s * 5.3, 0.6, 0.1, 0.02);
        b.box(S.brass, 0.05, 1.9, 0.06, sx, 0.65, 0.1);
        glass.quad(surf('#ffdca0', 0.05, 0.1), w, 1.85, sx, 1.62, z + 0.1);
      }
      b.box(S.brass, 4.4, 0.14, 0.16, 0, 2.3, 0.1, 0.03).box(S.brass, 4.4, 0.1, 0.16, 0, 2.86, 0.1, 0.03);
      for (let i = 0; i < 4; i++) {
        const x = -1.65 + i * 1.1;
        // Doors stand open against the lobby so arrivals walk straight through.
        const swing = i % 2 ? -1.25 : 1.25;
        b.at(x + (i % 2 ? 0.53 : -0.53), 0, 0.1, () => {
          const dir = i % 2 ? -1 : 1;
          for (const [a, y, w, h] of [[0.03, 0.02, 0.07, 2.24], [1.0, 0.02, 0.07, 2.24], [0.51, 0.02, 1.0, 0.2], [0.51, 2.16, 1.0, 0.1], [0.51, 1.0, 1.0, 0.05]]) b.box(S.brass, w, h, 0.06, a * dir, y, 0, 0.012);
          b.rod(S.gold, [0.86 * dir, 0.8, 0.07], [0.86 * dir, 1.4, 0.07], 0.018);
          glass.at(x + (i % 2 ? 0.53 : -0.53), 0, z + 0.1, () => glass.quad(surf('#ffdca0', 0.05, 0.1), 0.95, 2.1, 0.51 * dir, 1.15, 0), swing);
        }, swing);
        b.box(S.brass, 0.05, 0.5, 0.06, x, 2.4, 0.1);
      }
      glass.quad(surf('#ffcf80', 0.05, 0.1, { emis: 0.8 }), 4.3, 0.46, 0, 2.65, z + 0.1);
      b.quad(surf('#fff', 0.4, 0, { art: 'neonSyndicate', layer: 91, emis: 2.4 }), 3, 1.5, 0, 3.75, 0.2);
      b.box(S.blackGloss, 3.3, 1.2, 0.08, 0, 3.15, 0.1, 0.03);
      // Street apron.
      const stone = surf('#4a4c54', 0.55, 0, { layer: 7, scale: 0.3 });
      b.box(stone, 16, 0.5, 5.6, 0, -0.52, 3.3, 0.05).box(stone, 14, 0.2, 1, 0, -0.72, 6.5, 0.03);
      b.box(S.velvetRed, 2.6, 0.02, 5.4, 0, -0.02, 3.2).box(S.goldLeaf, 0.06, 0.024, 5.4, -1.2, -0.02, 3.2).box(S.goldLeaf, 0.06, 0.024, 5.4, 1.2, -0.02, 3.2);
      ropeLine(b, [[-1.65, 0.9], [-1.65, 2.6], [-1.65, 4.3], [-1.65, 5.8]]);
      ropeLine(b, [[1.65, 0.9], [1.65, 2.6], [1.65, 4.3], [1.65, 5.8]]);
      for (const s of [-1, 1]) {
        b.at(s * 5.6, -0.02, 2.4, () => {
          b.box(S.blackMarble, 1.1, 0.6, 1.1, 0, 0, 0, 0.04).sphere(S.leafDark, 0.55, 0, 0.95, 0, 0.9, 12).sphere(S.leaf, 0.4, 0, 1.5, 0, 0.9, 12);
        });
      }
    });
    this.mesh(b);
    this.mesh(glass, false, this.root, this.mats.glass);
  }
}

/** Gilded keystone arch framing an elevator bank. */
function arch(b: Builder, x: number, H: number): void {
  b.at(x, 0, 0.1, () => {
    b.box(S.goldLeaf, 0.14, H - 0.6, 0.1, -1.18, 0, 0, 0.03).box(S.goldLeaf, 0.14, H - 0.6, 0.1, 1.18, 0, 0, 0.03).box(S.goldLeaf, 2.5, 0.12, 0.1, 0, H - 0.7, 0, 0.03);
    b.quad(surf('#fff', 0.4, 0.6, { art: 'crest', layer: 91, emis: 0.9 }), 0.66, 0.66, 0, 3.32, 0.08);
  });
}
