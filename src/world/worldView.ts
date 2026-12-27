import { CATALOG } from '../core/catalog';
import { PLANS } from '../core/floors';
import { FLOORS, type Agent, type BuildingKind, type FloorId } from '../core/types';
import type { View, ViewContext } from '../engine/view';
import { Characters } from './characters';
import { Effects } from './effects';
import { Furniture, SharedParts } from './furniture';
import { Ghost, Rings } from './ghost';
import { LightField, type Splat } from './lightfield';
import { Lighting } from './lighting';
import { Materials } from './material';
import { model } from './models';
import * as THREE from 'three';
import type { Shell } from './shell';
import { MainShell } from './shellMain';
import { MezzShell } from './shellMezz';
import { VaultShell } from './shellVault';

/** Owns everything visible in the building: shells, furniture, people, light and effects. */
export class WorldView implements View {
  readonly name = 'world';
  readonly mats: Materials;
  readonly ready: Promise<void>;
  private shells: Record<FloorId, Shell>;
  private fields: Record<FloorId, LightField>;
  private furniture: Record<FloorId, Furniture>;
  private people: Characters;
  private ghost: Ghost;
  private rings: Rings;
  private effects: Effects;
  private backdrop: { group: THREE.Group; key: string } | null = null;
  private lighting: Lighting;
  private lit = new Set<FloorId>();
  private pending = (Object.keys(CATALOG) as BuildingKind[]).flatMap((k) => ([1, 2, 3] as const).map((l) => [k, l] as const));
  private frame = 0;

  constructor(private ctx: ViewContext) {
    const { game, stage, rig } = ctx;
    this.mats = new Materials(stage.renderer);
    this.ready = this.mats.ready;
    this.lighting = new Lighting(game, stage, rig, this.mats);
    const parts = new SharedParts(this.mats);
    this.shells = { '1F': new MainShell(this.mats), '2F': new MezzShell(this.mats, parts), B1: new VaultShell(this.mats) };
    this.fields = {} as Record<FloorId, LightField>;
    this.furniture = {} as Record<FloorId, Furniture>;
    for (const f of FLOORS) {
      this.furniture[f] = new Furniture(f, this.mats, parts, game.state);
      stage.floors[f].add(this.furniture[f].root);
      stage.floors[f].add(this.shells[f].root);
      this.fields[f] = new LightField(PLANS[f].w, PLANS[f].d);
    }
    this.people = new Characters(game, this.mats);
    this.ghost = new Ghost(game, this.mats);
    this.rings = new Rings(game, this.people);
    this.effects = new Effects(game, this.mats, stage.camera);
    stage.scene.add(this.people.root, this.ghost.root, this.rings.root, this.effects.root);
    const on = (b: { floor: FloorId }): Furniture => this.furniture[b.floor];
    game.bus.on('buildingPlaced', ({ building }) => on(building).pop(building.id));
    game.bus.on('buildingUpgraded', ({ building }) => on(building).glow(building.id));
    game.bus.on('buildingStatus', ({ building }) => this.lit.delete(building.floor));
    stage.canvas.addEventListener('webglcontextrestored', () => { this.lighting.restore(); this.lit.clear(); });
    game.bus.on('wingUnlocked', () => this.lit.clear());
    this.warm();
  }

  private agents(): Agent[] { const s = this.ctx.game.state; return [...s.patrons, ...s.staff, ...s.intruders]; }

  /** Uploads and compiles every floor while the textures are still being painted, so neither the start nor a first visit stalls. */
  private warm(): void {
    const { game, stage, rig } = this.ctx;
    rig.update(0);
    for (const f of FLOORS) {
      this.shells[f].syncWings(game.state);
      // A long step settles the cutaway walls before anything is shown.
      this.shells[f].update(1, rig.yaw, [], game.state);
      stage.setFloor(f);
      this.furniture[f].sync(game.state.buildings);
      this.furniture[f].update(0, 0, true);
      if (f === '2F') this.syncBackdrop();
      this.people.update(0, 0, f, this.agents());
      this.lighting.update(0, f);
      stage.render(0);
    }
    this.lighting.reset();
  }

  update(dt: number, simDt: number): void {
    // Build the rest of the catalogue a little at a time, ready for the build menu.
    if (++this.frame % 6 === 0) { const next = this.pending.shift(); if (next) model(...next); }
    const { game, stage, rig } = this.ctx;
    const floor = game.ui.floor;
    const u = this.mats.uniforms;
    stage.setFloor(floor);
    u.uTime.value = performance.now() / 1000 % 3600;
    const agents = this.agents();
    const shell = this.shells[floor];
    if (shell.syncWings(game.state)) this.lit.delete(floor);
    const set = this.furniture[floor];
    if (set.sync(game.state.buildings)) this.lit.delete(floor);
    set.update(dt, simDt, game.state.security.power[floor]);
    shell.update(dt, rig.yaw, agents, game.state);
    this.people.update(simDt, dt, floor, agents);
    this.ghost.update(dt);
    this.rings.update(dt);
    this.effects.update(dt);
    if (floor === '2F') this.syncBackdrop();
    this.lighting.update(dt, floor);
    if (!this.lit.has(floor)) {
      const splats: Splat[] = [...shell.splats(), ...set.splats()];
      this.fields[floor].render(stage.renderer, splats);
      this.lit.add(floor);
    }
    u.uField.value = this.fields[floor].target.texture;
    u.uFieldSize.value.set(PLANS[floor].w, PLANS[floor].d);
    this.lighting.reflect([this.ghost.root, this.rings.root]);
  }

  /** Main-floor furniture seen from the balcony, refreshed when that layout changes. */
  private syncBackdrop(): void {
    const { game } = this.ctx;
    const main = this.furniture['1F'];
    main.sync(game.state.buildings);
    const key = main.layout;
    if (this.backdrop?.key === key) return;
    const below = (this.shells['2F'] as MezzShell).below;
    this.backdrop?.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) { o.geometry.dispose(); o.dispose(); } });
    this.backdrop?.group.removeFromParent();
    this.backdrop = { group: main.backdrop(), key };
    below.add(this.backdrop.group);
    this.lit.delete('1F');
  }
}
