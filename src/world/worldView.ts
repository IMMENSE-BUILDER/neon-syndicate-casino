import { PLANS } from '../core/floors';
import { FLOORS, type Agent, type FloorId } from '../core/types';
import type { View, ViewContext } from '../engine/view';
import { Characters } from './characters';
import { Effects } from './effects';
import { Furniture, SharedParts } from './furniture';
import { Ghost, Rings } from './ghost';
import { LightField, type Splat } from './lightfield';
import { Lighting } from './lighting';
import { Materials } from './material';
import * as THREE from 'three';
import type { Shell } from './shell';
import { MainShell } from './shellMain';
import { MezzShell } from './shellMezz';
import { VaultShell } from './shellVault';

/** Owns everything visible in the building: shells, furniture, people, light and effects. */
export class WorldView implements View {
  readonly name = 'world';
  readonly mats: Materials;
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

  constructor(private ctx: ViewContext) {
    const { game, stage, rig } = ctx;
    this.mats = new Materials(stage.renderer);
    this.lighting = new Lighting(game, stage, rig, this.mats);
    this.shells = { '1F': new MainShell(this.mats), '2F': new MezzShell(this.mats), B1: new VaultShell(this.mats) };
    this.fields = {} as Record<FloorId, LightField>;
    const parts = new SharedParts(this.mats);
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
  }

  private agents(): Agent[] { const s = this.ctx.game.state; return [...s.patrons, ...s.staff, ...s.intruders]; }

  update(dt: number, simDt: number): void {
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
      const splats: Splat[] = [...shell.splats(game.state), ...set.splats()];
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
