import { CATALOG } from '../../src/core/catalog';
import type { Game } from '../../src/core/game';
import type { BuildingKind, FloorId, GameState, StaffRole } from '../../src/core/types';
import type { SecuritySystem } from '../../src/ui/hud';

const RESERVE = 250_000;
const NEEDED_CONFIDENCE = 0.9;
/** Game minutes to watch a doubtful guest before letting them play on. */
const WATCH = 45;
const count = (s: GameState, role: StaffRole): number => s.staff.filter((m) => m.role === role).length;

/** Plays through the same commands as the HUD: reacts to alerts and raids, then invests what it can spare. */
export class ScriptedPlayer {
  constructor(private game: Game, private confident = NEEDED_CONFIDENCE) {}

  react(): void {
    const { game } = this;
    const q = game.state.security;
    const sec = game.system<SecuritySystem>('security')!;
    for (const a of q.alerts.filter((x) => x.status === 'open' && x.confidence >= this.confident)) sec.dispatch(a.id);
    for (const a of q.alerts.filter((x) => x.status === 'open' && game.state.time - x.t > WATCH)) sec.dismiss(a.id);
    const raid = q.heist.stage !== 'none' && q.heist.stage !== 'recon';
    const enemy = game.state.intruders.find((i) => !i.disguised && i.hp > 0);
    if (raid && enemy) {
      if (!q.lockdown) sec.setLockdown(true);
      if (!q.rally) sec.rally({ floor: enemy.floor, x: enemy.x, z: enemy.z });
    } else if (!raid) {
      if (q.lockdown) sec.setLockdown(false);
      if (q.rally) sec.rally(null);
    }
  }

  invest(): void {
    const { game } = this;
    const s = game.state;
    const e = s.economy;
    if (e.cash < RESERVE && e.vault > 1_200_000) game.transferFromVault(200_000);
    const spare = (): number => e.cash - RESERVE;
    if (spare() <= 0) return;
    const wanted: [StaffRole, number][] = [
      ['guard', 9], ['technician', 4], ['waitress', 7], ['courier', 2], ['pitBoss', 2],
      ['dealer', s.buildings.filter((b) => CATALOG[b.kind].crew.some((c) => c.role === 'dealer')).length + 1],
      ['cashier', s.buildings.filter((b) => b.kind === 'cashier').length * 3],
    ];
    for (const [role, n] of wanted) if (count(s, role) < n) { game.hire(role); return; }

    const covered = (b: { floor: FloorId; cx: number; cz: number }): boolean => s.buildings.some((c) => c.kind === 'camera' && c.floor === b.floor && Math.hypot(c.cx - b.cx, c.cz - b.cz) < 9);
    const dark = s.buildings.find((b) => CATALOG[b.kind].category === 'games' && !covered(b));
    if (dark && this.buildNear('camera', dark.floor, dark.cx, dark.cz)) return;
    for (const u of ['blastDoors', 'lasers', 'generator'] as const) if (upgradeLevel(s, u) < 1 && spare() > 80_000) { game.upgradeVault(u); return; }

    const value = (kind: BuildingKind, level: number): number => (CATALOG[kind].prestige + (CATALOG[kind].category === 'games' ? 3 : 0)) / CATALOG[kind].upgradeCost[level - 1];
    const next = s.buildings.filter((b) => b.level < 3 && CATALOG[b.kind].category !== 'security' && CATALOG[b.kind].upgradeCost[b.level - 1] < spare()).sort((a, b) => value(b.kind, b.level) - value(a.kind, a.level))[0];
    if (next) { game.upgrade(next.id); return; }
    if (e.stars > 4) for (const b of s.buildings) { const g = CATALOG[b.kind].game; if (g && b.houseEdge > g.edge * 0.85) game.configure(b.id, { houseEdge: g.edge * 0.85 }); }
    for (const w of ['west', 'east', 'suites']) if (!s.wings.includes(w) && spare() > 700_000) { game.unlockWing(w); return; }
  }

  private buildNear(kind: BuildingKind, floor: FloorId, cx: number, cz: number): boolean {
    for (let r = 1; r < 6; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (this.game.place(kind, floor, cx + dx, cz + dz, 0)) return true;
    return false;
  }

  play(days: number, eachDay?: (day: number) => void): void {
    const { game } = this;
    const last = game.state.day + days;
    let day = game.state.day;
    for (let i = 0; game.state.day < last; i++) {
      game.step(1 / 30);
      if (i % 60 === 0) this.react();
      if (i % 600 === 0) this.invest();
      if (game.state.day !== day) { day = game.state.day; eachDay?.(day - 1); }
    }
  }
}
const upgradeLevel = (s: GameState, u: keyof GameState['security']['vaultUpgrades']): number => s.security.vaultUpgrades[u];
