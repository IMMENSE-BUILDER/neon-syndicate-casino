import { CHECKPOINTS, cellAt, cellToWorld, LANDMARKS } from '../core/floors';
import type { Game } from '../core/game';
import type { FloorId, Intruder } from '../core/types';
import { hurt } from './combat';
import { opsOf } from './ops';
import { BARRICADES, GENERATOR_DELAY, LASER_DPS, LASER_SLOW, LOCKDOWN, SHUTTER_HP, VAULT_DOOR_HP } from './tuning';

const LASER_PULSE = 0.25;
export const heistHot = (game: Game): boolean => ['breach', 'looting', 'escape'].includes(game.state.security.heist.stage);

/** Reach of the beams either side of a checkpoint. */
const GRID = 1.7;

/** Checkpoint whose grid this person is standing in. */
export const gateAt = (i: { floor: FloorId; x: number; z: number }): string | null => {
  if (i.floor !== 'B1') return null;
  for (const c of CHECKPOINTS) {
    const a = cellToWorld('B1', c.cells[0].cx, c.cells[0].cz);
    const b = cellToWorld('B1', c.cells[c.cells.length - 1].cx, c.cells[c.cells.length - 1].cz);
    const [px, pz] = c.axis === 'x' ? [0.75, GRID] : [GRID, 0.75];
    if (i.x > a.x - px && i.x < b.x + px && i.z > a.z - pz && i.z < b.z + pz) return c.id;
  }
  return null;
};

export const lasersArmed = (game: Game): boolean => {
  const s = game.state.security;
  return s.lockdown && s.vaultUpgrades.lasers > 0 && (s.power.B1 || s.vaultUpgrades.generator > 0);
};

export const barricadeUp = (game: Game, k: (typeof BARRICADES)[number]): boolean => game.state.security.lockdown &&
  k.cells.every((c) => cellAt('B1', c.cx, c.cz) === 'concrete' && !game.state.buildings.some((b) => b.floor === 'B1' && b.kind === 'guardPost' && Math.abs(b.cx + 0.5 - c.cx) <= 0.5 && Math.abs(b.cz + 0.5 - c.cz) <= 0.5));

/** Power, shutters, lasers, barricades and the vault door. */
export class Facility {
  private up = new Set<string>();
  private pulse = 0;

  init(game: Game): void {
    const { bus, state } = game;
    bus.on('power', ({ floor, on }) => { if (on) delete opsOf(state).generatorAt[floor]; });
    bus.on('vaultUpgraded', ({ upgrade }) => {
      if (upgrade === 'generator') for (const f of ['B1', '1F', '2F'] as const) if (!state.security.power[f]) this.startGenerator(game, f);
      if (upgrade === 'blastDoors') this.resize(game);
    });
    this.resize(game);
    this.sync(game);
  }

  private resize(game: Game): void {
    const d = game.state.security.vaultDoor;
    const max = VAULT_DOOR_HP[game.state.security.vaultUpgrades.blastDoors];
    if (d.maxHp !== max) { if (d.hp > 0) d.hp = max * (d.hp / d.maxHp); d.maxHp = max; }
    if (!heistHot(game)) opsOf(game.state).shutters = {};
    if (game.state.security.lockdown) this.arm(game);
  }

  private arm(game: Game): void {
    const s = game.state.security;
    const ops = opsOf(game.state);
    // Without any power the shutters fall by gravity and never lock fully.
    const grip = s.power.B1 || s.vaultUpgrades.generator > 0 ? 1 : 0.75;
    for (const c of CHECKPOINTS) ops.shutters[c.id] ??= SHUTTER_HP[s.vaultUpgrades.blastDoors] * grip;
  }

  setLockdown(on: boolean, game: Game, force = false): boolean {
    const s = game.state.security;
    if (s.lockdown === on || (s.lockdownCooldown > 0 && !force)) return false;
    s.lockdown = on;
    s.lockdownCooldown = on ? LOCKDOWN.minOn : force ? 0 : LOCKDOWN.rearm;
    if (on) this.arm(game); else if (!heistHot(game)) opsOf(game.state).shutters = {};
    this.sync(game);
    game.bus.emit('lockdown', { active: on });
    game.bus.emit('notify', on
      ? { title: 'Lockdown active', body: 'Checkpoints sealed and every guard called to the vault.', severity: 'danger', place: cellToWorld('B1', 22, 20) }
      : { title: 'Lockdown lifted', body: 'Guards are returning to their rounds.', severity: 'info' });
    return true;
  }

  damageShutter(game: Game, id: string, amount: number): boolean {
    const ops = opsOf(game.state);
    const hp = ops.shutters[id] ?? 0;
    if (hp <= 0) return true;
    ops.shutters[id] = Math.max(0, hp - amount);
    if (ops.shutters[id] > 0) return false;
    this.sync(game);
    return true;
  }

  cutPower(game: Game, floor: FloorId, why: string): void {
    const s = game.state.security;
    if (!s.power[floor]) return;
    s.power[floor] = false;
    game.bus.emit('power', { floor, on: false });
    this.startGenerator(game, floor);
    const lv = s.vaultUpgrades.generator;
    const j = LANDMARKS.powerJunction.cells[0];
    game.bus.emit('notify', {
      title: `Power lost on ${floor}`, severity: 'danger', place: cellToWorld('B1', j.cx, j.cz),
      body: `${why} Cameras and lasers there are dark. ${lv ? `Backup generator starts in ${GENERATOR_DELAY[lv]}s.` : 'Send a technician to the B1 junction.'}`,
    });
  }

  private startGenerator(game: Game, floor: FloorId): void {
    const lv = game.state.security.vaultUpgrades.generator;
    if (lv) opsOf(game.state).generatorAt[floor] = game.state.time + GENERATOR_DELAY[lv];
  }

  update(dt: number, game: Game): void {
    const s = game.state.security;
    const ops = opsOf(game.state);
    s.lockdownCooldown = Math.max(0, s.lockdownCooldown - dt);
    if (s.lockdown) game.charge('upkeep', LOCKDOWN.costPerSecond * dt);
    for (const f of Object.keys(ops.generatorAt) as FloorId[]) {
      if (game.state.time < ops.generatorAt[f]!) continue;
      delete ops.generatorAt[f];
      if (s.power[f]) continue;
      s.power[f] = true;
      game.bus.emit('power', { floor: f, on: true });
      game.bus.emit('notify', { title: `Generator online: ${f}`, body: 'Power is back.', severity: 'good' });
    }
    this.door(dt, game);
    this.lasers(dt, game);
    this.sync(game);
  }

  private door(dt: number, game: Game): void {
    const d = game.state.security.vaultDoor;
    if (d.hp < d.maxHp && game.state.security.heist.stage === 'none') d.hp = Math.min(d.maxHp, d.hp + (d.maxHp / 40) * dt);
    const c = cellToWorld('B1', 16, 7);
    const courier = !game.state.security.lockdown && !heistHot(game) &&
      game.state.staff.some((m) => m.role === 'courier' && m.floor === 'B1' && Math.hypot(m.x - c.x, m.z - c.z - 0.5) < 3.8);
    const want = courier || (d.hp <= 0 && game.state.security.heist.stage !== 'none') ? 1 : 0;
    d.open += Math.sign(want - d.open) * Math.min(Math.abs(want - d.open), dt * 0.8);
  }

  private lasers(dt: number, game: Game): void {
    this.pulse += dt;
    if (this.pulse < LASER_PULSE) return;
    const t = this.pulse;
    this.pulse = 0;
    if (!lasersArmed(game)) return;
    const dps = LASER_DPS[game.state.security.vaultUpgrades.lasers];
    for (const i of game.state.intruders) if (i.hp > 0 && !i.disguised && gateAt(i)) hurt(game, i, dps * t, false);
  }

  /** Movement multiplier inside an armed grid. */
  drag(game: Game, i: Intruder): number {
    return lasersArmed(game) && gateAt(i) ? LASER_SLOW[game.state.security.vaultUpgrades.lasers] : 1;
  }

  /** Match navigation barriers to the current state, touching nav only on change. */
  sync(game: Game): void {
    const s = game.state.security;
    const ops = opsOf(game.state);
    const set = (id: string, on: boolean, cells: { cx: number; cz: number }[], blocks: ('staff' | 'intruder')[]): void => {
      if (on === this.up.has(id)) return;
      if (on) { game.nav.setBarrier(id, 'B1', cells, blocks); this.up.add(id); } else { game.nav.clearBarrier(id); this.up.delete(id); }
    };
    set('security:vault', s.vaultDoor.hp > 0, LANDMARKS.vaultDoor.cells, ['intruder']);
    for (const c of CHECKPOINTS) set(`security:${c.id}`, s.lockdown && (ops.shutters[c.id] ?? 0) > 0, c.cells, ['intruder']);
    BARRICADES.forEach((b, i) => set(`security:barricade${i}`, barricadeUp(game, b), b.cells, ['staff', 'intruder']));
  }
}

