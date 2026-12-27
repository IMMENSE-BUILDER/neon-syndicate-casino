import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import { cellToWorld, PLANS } from '../core/floors';
import { Game } from '../core/game';
import { buildingCentre, footprint } from '../core/grid';
import { FLOORS } from '../core/types';
import type { ViewFactory } from '../engine/view';

/** Placeholder boxes. Replaced by the world subsystem. */
export const createWorldViews: ViewFactory = ({ game, stage }) => {
  stage.scene.add(new THREE.HemisphereLight(0xffe2b8, 0x20242e, 2.2));
  const colors = { void: 0, marble: 0xb9b2a6, carpet: 0x5a1420, concrete: 0x55585c, wall: 0x2c2f35, vault: 0x6d757c, office: 0x39424e };
  for (const f of FLOORS) {
    const p = PLANS[f];
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshStandardMaterial(), p.w * p.d);
    p.cells.forEach((t, i) => {
      const w = cellToWorld(f, i % p.w, Math.floor(i / p.w));
      mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(w.x, t === 'wall' ? 0.5 : -0.05, w.z));
      mesh.setColorAt(i, new THREE.Color(colors[t]));
    });
    stage.floors[f].add(mesh);
  }
  const dyn = new THREE.Group();
  stage.scene.add(dyn);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const body = new THREE.CapsuleGeometry(0.22, 1.2, 4, 8);
  const mat = (c: number): THREE.Material => new THREE.MeshStandardMaterial({ color: c });
  const mats = { games: mat(0x1f7a4d), amenities: mat(0xb88a3a), decor: mat(0xd8c9a0), security: mat(0x3a8ea8), patron: mat(0x8d9bb5), staff: mat(0xf0e6d0), intruder: mat(0xc02020), ok: mat(0x30ff80), bad: mat(0xff3030) };
  return [{
    name: 'world-placeholder',
    update() {
      stage.setFloor(game.ui.floor);
      dyn.clear();
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
        const o = new THREE.Mesh(g, m); o.position.set(x, y, z); dyn.add(o); return o;
      };
      for (const b of game.state.buildings) if (b.floor === game.ui.floor && !CATALOG[b.kind].overhead) {
        const c = buildingCentre(b); const s = footprint(b.kind, b.rot); const h = CATALOG[b.kind].height;
        add(box, mats[CATALOG[b.kind].category], c.x, h / 2, c.z).scale.set(s.w - 0.6, h, s.d - 0.8);
      }
      for (const a of [...game.state.patrons, ...game.state.staff, ...game.state.intruders]) if (a.floor === game.ui.floor) add(body, mats[a.type], a.x, 0.85, a.z);
      const t = game.ui.build;
      if (t?.cell) {
        const at = Game.cornerFor(t.kind, t.rot, t.cell);
        const c = buildingCentre({ ...t, ...at, floor: game.ui.floor }); const s = footprint(t.kind, t.rot);
        add(box, t.valid ? mats.ok : mats.bad, c.x, 0.1, c.z).scale.set(s.w, 0.2, s.d);
      }
    },
  }];
};
