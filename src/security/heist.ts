import { cellToWorld, CHECKPOINTS, LANDMARKS, worldToCell } from '../core/floors';
import type { Game } from '../core/game';
import { buildingCentre, spotToWorld } from '../core/grid';
import { randomName } from '../core/state';
import type { Building, HeistStage, Intruder, Place, Severity, Staff } from '../core/types';
import { engage, hurt, shootOnTheRun, standing, tickFighter } from './combat';
import { heistHot, type Facility } from './facility';
import { at, dist, face, go, placeOf, stop } from './movement';
import { opsOf, type HeistOps, type HeistStyle } from './ops';
import { CHARGE, DETECTOR_CHANCE, HEIST, RACK_SECONDS, RACK_SHARE, SMOKE, STYLES } from './tuning';

const RUN = 2.9;
const FRONT: [number, number][] = [[17, 7], [17, 8], [19, 6], [19, 9], [20, 4], [21, 8], [18, 11], [22, 6], [20, 12], [23, 9]];
const PALLETS: [number, number][] = [[12, 7], [10, 5], [10, 10], [7, 4], [7, 11], [5, 7], [12, 11], [12, 3], [4, 4], [4, 11]];
const HIDEOUT: [number, number][] = [[40, 26], [35, 26]];
const cell = (l: { floor: Place['floor']; cells: { cx: number; cz: number }[] }): Place => cellToWorld(l.floor, l.cells[0].cx, l.cells[0].cz);

const INTEL: Record<HeistStyle, string> = {
  assault: 'They want the B1 service door. If nobody opens it for them, they will use the storm drain in the west.',
  tunnel: 'They are digging in through the storm drain. Hold the west checkpoint.',
  smoke: 'They are bringing smoke. Hold back from the doors, or fight up close.',
  charges: 'They have shaped charges. Keep guards clear of the blast doors.',
  pincer: 'Two teams: one at the service door, one in the storm drain. Cover east and west.',
};

/** Runs one rival crew at a time, from casing the building to the getaway. */
export class Heist {
  private gates = new Map<number, { version: number; gate: string | null; spot: Place; t: number }>();
  private cutters: Record<string, number> = {};
  private cutNow = new Set<string>();
  private fuse: Record<string, number> = {};

  constructor(private facility: Facility) {}

  // ---------------------------------------------------------------- planning

  /** Money within reach at the cages: notes waiting for a courier, and part of the operating cash. */
  private drawers(game: Game): number { return game.state.economy.cageCash + this.drawerCash(game); }

  private drawerCash(game: Game): number { return Math.max(0, game.state.economy.cash) * HEIST.drawers; }

  private cages(game: Game): Building[] { return game.state.buildings.filter((b) => b.kind === 'cashier' && b.floor === '1F'); }

  stake(game: Game): number { return game.state.economy.vault + game.state.economy.cageCash; }

  private assess(dt: number, game: Game): void {
    const s = game.state;
    const w = this.stake(game);
    const stars = Math.max(0, Math.min(1, (s.economy.stars - 1) / 4));
    const posts = s.buildings.reduce((a, b) => a + (b.kind === 'guardPost' ? 0.03 * b.level : 0), 0);
    const want = Math.max(0.05, Math.min(1, 0.6 * (w / (w + 5_000_000)) + 0.4 * stars + opsOf(s).tip - Math.min(0.15, posts)));
    const h = s.security.heist;
    h.threat += (want - h.threat) * Math.min(1, dt * 0.05);
  }

  private schedule(game: Game, share: number): void {
    const [slow, fast] = HEIST.interval;
    opsOf(game.state).nextHeistAt = game.state.time + (slow + (fast - slow) * game.state.security.heist.threat) * game.rng.range(0.85, 1.2) * share;
  }

  tipOff(game: Game): void {
    const ops = opsOf(game.state);
    ops.tip = 0.25;
    game.state.security.heist.threat = Math.min(1, game.state.security.heist.threat + 0.25);
    const soonest = Math.max(game.state.time, (ops.lastRaidAt ?? -Infinity) + HEIST.gap);
    ops.nextHeistAt = Math.min(ops.nextHeistAt < 0 ? Infinity : ops.nextHeistAt, soonest + game.rng.range(50, 100));
    this.tell(game, 'Informant tip-off', 'A rival crew is planning to hit the casino soon. Check cameras, power and guard positions.', 'warn');
  }

  private tell(game: Game, title: string, body: string, severity: Severity, place?: Place, i?: Intruder): void {
    game.bus.emit('notify', { title, body, severity, place, selection: i ? { type: 'intruder', id: i.id } : undefined });
  }

  private stage(game: Game, stage: HeistStage): void {
    const h = game.state.security.heist;
    if (h.stage === stage) return;
    h.stage = stage;
    h.t = 0;
    game.bus.emit('heistStage', { stage });
  }

  /** Send in two disguised saboteurs. Returns false when a heist is already running. */
  start(game: Game, target?: 'vault' | 'cage', forced?: HeistStyle): boolean {
    const s = game.state;
    const ops = opsOf(s);
    if (s.security.heist.stage !== 'none') return false;
    const cages = this.cages(game);
    const cage = cages.length && (target === 'cage' || (!target && ops.lastRaidAt !== null && game.rng.chance(HEIST.cageChance)) || s.economy.vault < HEIST.minLoot && this.drawers(game) > s.economy.vault) ? game.rng.pick(cages) : null;
    const threat = s.security.heist.threat;
    const waves: HeistOps['waves'] = ['safecracker', 'boss'];
    const gunmen = 4 + Math.round(threat * 4) - (cage ? 1 : 0);
    for (let k = 0; k < gunmen; k++) waves.unshift('gunman');
    if (threat > 0.7) waves.push('safecracker');
    const open = (Object.keys(STYLES) as HeistStyle[]).filter((k) => STYLES[k] <= threat && k !== ops.lastStyle);
    const style: HeistStyle = cage ? 'assault' : forced ?? game.rng.pick(open);
    if (!cage) ops.lastStyle = style;
    if (style === 'charges' || !(s.totals.heistsLost + s.totals.heistsRepelled)) waves.shift();
    if (style === 'pincer') waves.unshift('gunman');
    ops.heist = {
      style, flank: style === 'pincer' ? cell(LANDMARKS.stormDrain) : null, intel: false, bossDown: false,
      target: cage ? 'cage' : 'vault', cageId: cage?.id ?? null, entry: cage ? cell(LANDMARKS.entrance) : cell(LANDMARKS.serviceDoor),
      powerCut: false, doorOpen: false, waves, prep: 0, lock: 90, crewSize: waves.length,
      startStake: cage ? this.drawers(game) : s.economy.vault, drawers: cage ? this.drawerCash(game) : 0, drawn: 0, work: {},
    };
    ops.tip = 0;
    ops.screened = [];
    ops.cutting = null;
    s.security.heist.crewId++;
    s.security.heist.stolen = 0;
    for (const task of ['junction', cage ? 'case' : 'door']) {
      const c = game.rng.pick(LANDMARKS.entrance.cells);
      this.spawn(game, 'saboteur', cellToWorld('1F', c.cx, c.cz), task);
    }
    this.stage(game, 'recon');
    this.tell(game, 'Rival crew sighted', `Two disguised crew members have slipped in to prepare a raid on the ${cage ? 'cashier cage' : 'vault'}. Cameras and metal detectors can expose them.`, 'warn', cellToWorld('1F', 23, 35));
    return true;
  }

  private spawn(game: Game, job: Intruder['job'], p: Place, task: string): Intruder {
    const s = game.state;
    const i: Intruder = {
      id: s.nextId++, type: 'intruder', name: randomName(game.rng), ...p, heading: Math.PI, pose: 'walk', look: game.rng.int(0, 1e9), path: [],
      crewId: s.security.heist.crewId, job, hp: { saboteur: 70, gunman: 112, safecracker: 98, boss: 155 }[job] * (job === 'saboteur' ? 1 : 1 + s.security.heist.threat * 0.5), disguised: job === 'saboteur', loot: 0, task, targetId: null,
    };
    s.intruders.push(i);
    return i;
  }

  // ---------------------------------------------------------------- frame

  update(dt: number, game: Game): void {
    const s = game.state;
    const ops = opsOf(s);
    const h = s.security.heist;
    this.assess(dt, game);
    for (const i of [...s.intruders]) if (ops.removeAt[i.id] !== undefined && s.time >= ops.removeAt[i.id]) this.remove(game, i);
    if (h.stage === 'none') {
      if (ops.nextHeistAt < 0) ops.nextHeistAt = s.time + HEIST.firstAfter * game.rng.range(1, 1.35);
      if (s.time < ops.nextHeistAt) return;
      if (Math.max(this.stake(game), this.cages(game).length ? this.drawers(game) : 0) < HEIST.minLoot) ops.nextHeistAt = s.time + 60; else this.start(game);
      return;
    }
    const plan = ops.heist;
    if (!plan) { this.stage(game, 'none'); return; }
    h.t += dt;
    ops.smoke = ops.smoke.filter((k) => k.until > s.time);
    this.cutters = {};
    this.cutNow.clear();
    const crew = s.intruders.filter((i) => ops.removeAt[i.id] === undefined);
    const free = crew.filter((i) => standing(i) && !ops.escorts.some((e) => e.targetId === i.id && e.phase !== 'approach'));
    for (const i of free) if (i.loot === 0) this.takeBag(game, i);
    this.recoverBags(game);
    if (!plan.intel && ops.escorts.some((e) => e.targetType === 'intruder' && e.phase === 'walk')) {
      plan.intel = true;
      this.tell(game, 'Saboteur talked', plan.target === 'cage' ? 'The crew is after the cashier cage, through the front entrance.' : INTEL[plan.style], 'good');
    }
    if (h.stage === 'recon') this.recon(game, plan, free, dt); else this.raid(game, plan, free, dt);
    ops.cutting = [...this.cutNow];
  }

  // ---------------------------------------------------------------- recon

  unmask(game: Game, i: Intruder, how: string): void {
    if (!i.disguised) return;
    i.disguised = false;
    stop(i);
    this.tell(game, 'Saboteur exposed', `${how}. Guards are moving to arrest them.`, 'danger', placeOf(i), i);
  }

  private recon(game: Game, plan: HeistOps, free: Intruder[], dt: number): void {
    const s = game.state;
    const busy = free.filter((i) => i.task !== 'hiding');
    for (const i of free) {
      if (tickFighter(game, i, dt)) continue;
      if (i.disguised) {
        this.screen(game, i);
        if (s.security.lockdown && i.floor === 'B1') this.unmask(game, i, 'The lockdown sweep found someone who does not belong');
      }
      this.sabotage(game, plan, i, dt);
    }
    const caught = free.length === 0;
    if (caught && !plan.powerCut && !plan.doorOpen) {
      this.tell(game, 'Heist foiled', 'Both saboteurs are in custody. The rival crew has called it off.', 'good');
      return this.end(game, true);
    }
    if (busy.length && s.security.heist.t < HEIST.reconLimit && !caught) return;
    this.mount(game, plan, free);
  }

  private screen(game: Game, i: Intruder): void {
    const s = game.state;
    if (!s.security.power[i.floor]) return;
    for (const b of s.buildings) {
      if (b.kind !== 'metalDetector' || b.floor !== i.floor || b.status !== 'ok') continue;
      const key = `${b.id}:${i.id}`;
      if (dist(buildingCentre(b), i) > 1.9 || opsOf(s).screened.includes(key)) continue;
      opsOf(s).screened.push(key);
      if (game.rng.chance(DETECTOR_CHANCE[b.level - 1])) this.unmask(game, i, 'The metal detector picked up concealed tools');
    }
  }

  private sabotage(game: Game, plan: HeistOps, i: Intruder, dt: number): void {
    const s = game.state;
    const cage = game.building(plan.cageId);
    const slot = i.id % 2;
    const goals: Record<string, Place> = {
      junction: at('B1', [39, 14]), door: at('B1', [42, 21]),
      case: cage ? spotToWorld(cage, { x: 2.4, z: 2.2, face: Math.PI }) : at('1F', [30, 5]),
      hiding: plan.target === 'cage' && i.floor === '1F' ? at('1F', [18 + slot * 12, 34]) : at('B1', HIDEOUT[slot]),
    };
    const goal = goals[i.task] ?? goals.hiding;
    const speed = !i.disguised ? RUN : i.floor === 'B1' ? 1.55 : 1.4;
    const st = go(game, i, goal, speed, dt, 'intruder');
    if (st === 'moving') { i.pose = !i.disguised ? 'run' : i.floor === 'B1' ? 'sneak' : 'walk'; return; }
    if (st === 'blocked' || i.task === 'hiding') { i.pose = i.floor === 'B1' ? 'sneak' : 'idle'; return; }
    i.pose = i.task === 'case' ? 'idle' : 'repair';
    if (i.task === 'junction') face(i, cell(LANDMARKS.powerJunction), dt);
    if (i.task === 'door') face(i, cell(LANDMARKS.serviceDoor), dt);
    plan.work[i.id] = (plan.work[i.id] ?? 0) + dt;
    if (plan.work[i.id] < HEIST.jobSeconds) return;
    if (i.task === 'junction') {
      plan.powerCut = true;
      this.facility.cutPower(game, 'B1', 'A saboteur cut the junction.');
      if (plan.target === 'cage' || s.security.heist.threat > 0.6) this.facility.cutPower(game, '1F', 'The main feed went with it.');
    } else {
      plan.doorOpen = true;
      const floor = i.floor;
      const near = s.buildings.filter((b) => b.kind === 'camera' && b.floor === floor && b.status === 'ok').sort((a, b) => dist(buildingCentre(a), i) - dist(buildingCentre(b), i))[0];
      if (near) game.setStatus(near, 'sabotaged');
      this.tell(game, i.task === 'case' ? 'Cage locks tampered with' : 'B1 service door bypassed', `${near ? 'The nearest camera has been sabotaged too. ' : ''}Expect armed company.`, 'danger', placeOf(i));
    }
    i.task = 'hiding';
  }

  /** Recon is over: announce the raid and give the player time to react. */
  private mount(game: Game, plan: HeistOps, free: Intruder[]): void {
    const late = plan.target === 'vault' && !plan.doorOpen;
    if ((late && !plan.flank) || plan.style === 'tunnel') plan.entry = cell(LANDMARKS.stormDrain);
    plan.prep = HEIST.prep + (late ? 14 : 0);
    for (const i of free) { i.job = 'gunman'; i.disguised = false; i.task = 'raid'; stop(i); }
    plan.crewSize = plan.waves.length + free.length;
    this.stage(game, 'breach');
    const where = plan.target === 'cage' ? 'at the front entrance, heading for the cage' : plan.entry.x < 0 ? 'cutting through the B1 storm drain' : 'at the B1 service door';
    const more = plan.flank && plan.entry.x > 0 ? (plan.intel ? ' A second team is in the storm drain.' : ' Noises in the storm drain too.') : '';
    this.tell(game, 'Armed crew incoming', `${plan.waves.length} intruders ${where}.${more} ${Math.round(plan.prep)} seconds. Sound the lockdown and rally your guards ${plan.target === 'cage' ? 'at the cage' : plan.flank ? 'between the east and west checkpoints' : plan.entry.x < 0 ? 'at the west checkpoint' : 'at the east checkpoint'}.`, 'danger', plan.entry);
  }

  // ---------------------------------------------------------------- raid

  private raid(game: Game, plan: HeistOps, free: Intruder[], dt: number): void {
    const s = game.state;
    const h = s.security.heist;
    plan.prep -= dt;
    if (plan.prep <= 0 && plan.waves.length) { free.push(this.spawn(game, plan.waves.shift()!, plan.flank && plan.waves.length % 2 ? plan.flank : plan.entry, 'raid')); plan.prep = 0.9; }
    if (!free.length) { if (!plan.waves.length) this.end(game, h.stolen === 0); return; }
    const guards = s.staff.filter((m) => m.role === 'guard' && standing(m));
    const worker = (['safecracker', 'boss', 'gunman'] as const).map((j) => free.find((i) => i.job === j)).find(Boolean)!;
    if (!plan.bossDown && !plan.waves.length && s.intruders.some((i) => i.job === 'boss' && i.crewId === h.crewId && !standing(i))) {
      plan.bossDown = true;
      this.tell(game, 'Crew boss down', 'The rest are rattled and shooting wide.', 'good');
    }
    if (h.stage === 'breach' && !plan.waves.length && (h.t > HEIST.breachLimit || free.length <= plan.crewSize * (plan.bossDown ? HEIST.moraleNoBoss : HEIST.morale))) {
      this.stage(game, 'escape');
      this.tell(game, 'Crew retreating', 'The survivors are running for the exit.', 'good', placeOf(free[0]));
    }
    if (h.stage === 'looting' && h.t > 60) this.stage(game, 'escape');
    if (h.stage === 'escape' && h.t > 150) {
      // Boxed in with no way out: they surrender whatever they carry.
      for (const i of free) { if (i.loot) opsOf(s).bags.push({ id: s.nextId++, at: placeOf(i), amount: i.loot }); i.loot = 0; i.hp = 0; i.pose = 'downed'; stop(i); }
      return;
    }
    free.forEach((i, n) => {
      if (tickFighter(game, i, dt)) return;
      if (h.stage === 'escape' || i.loot > 0) return this.flee(game, plan, i, guards, dt);
      if (h.stage === 'looting') return this.grab(game, plan, i, n, guards, dt);
      if (i !== worker && engage(game, i, guards, dt, RUN)) return;
      this.assault(game, plan, i, n, i === worker, dt);
    });
  }

  private assault(game: Game, plan: HeistOps, i: Intruder, n: number, worker: boolean, dt: number): void {
    const cage = game.building(plan.cageId);
    if (plan.target === 'cage' && !cage) { this.stage(game, 'escape'); return; }
    const goal = cage ? this.cageSpot(cage, worker ? 0 : n + 1) : at('B1', FRONT[worker ? 0 : 1 + (n % (FRONT.length - 1))]);
    const st = this.advance(game, i, goal, RUN, dt);
    if (st !== 'arrived') return;
    if (!worker) { i.pose = 'aim'; i.heading += Math.sin(game.state.time * 0.7 + i.id) * dt * 0.5; return; }
    face(i, cage ? buildingCentre(cage) : cell(LANDMARKS.vaultDoor), dt);
    i.pose = 'repair';
    i.task = cage ? 'cracking the cage' : 'cracking the vault';
    const rate = HEIST.crackRate * (i.job === 'safecracker' ? 1 : HEIST.crackAmateur) * dt;
    const v = game.state.security.vaultDoor;
    if (cage) plan.lock -= rate * (plan.doorOpen ? 2 : 1); else v.hp = Math.max(0, v.hp - rate);
    if ((cage ? plan.lock : v.hp) > 0) return;
    this.facility.sync(game);
    game.bus.emit('explosion', { at: cage ? placeOf(i) : cell(LANDMARKS.vaultDoor) });
    this.stage(game, 'looting');
    this.tell(game, cage ? 'Cage breached' : 'Vault breached', 'The crew is loading cash. Stop them before they reach the exit.', 'danger', placeOf(i));
  }

  private cageSpot(b: Building, n: number): Place { return spotToWorld(b, { x: ((n % 5) - 2) * 1.15, z: 2.1 + Math.floor(n / 5) * 1.2, face: Math.PI }); }

  private grab(game: Game, plan: HeistOps, i: Intruder, n: number, guards: Staff[], dt: number): void {
    const s = game.state;
    const cage = game.building(plan.cageId);
    // A couple of gunmen hold off the guards while the rest load up.
    if (i.job === 'gunman' && n % 2 === 0 && engage(game, i, guards, dt, RUN)) return;
    if (this.advance(game, i, cage ? this.cageSpot(cage, n) : at('B1', PALLETS[n % PALLETS.length]), RUN, dt) !== 'arrived') return;
    i.pose = 'repair';
    i.task = 'loading cash';
    plan.work[i.id] = (plan.work[i.id] ?? 0) + dt;
    const racks = s.security.vaultUpgrades.racks;
    if (plan.work[i.id] < (cage ? 5 : RACK_SECONDS[racks])) return;
    plan.work[i.id] = 0;
    const pool = cage ? s.economy.cageCash + Math.max(0, Math.min(s.economy.cash, plan.drawers - plan.drawn)) : s.economy.vault;
    const bag = (cage ? plan.startStake * HEIST.cageShare : Math.max(HEIST.bagMin, plan.startStake * HEIST.bagShare) * RACK_SHARE[racks]) * (s.totals.heistsLost + s.totals.heistsRepelled ? 1 : HEIST.firstBag);
    const take = Math.floor(Math.min(pool, bag * (i.job === 'boss' ? 1.4 : 1)));
    if (take <= 0) { this.stage(game, 'escape'); return; }
    if (cage) {
      const notes = Math.min(take, s.economy.cageCash);
      s.economy.cageCash -= notes;
      s.economy.cash -= take - notes;
      plan.drawn += take - notes;
    } else s.economy.vault -= take;
    i.loot = take;
    i.task = 'escaping with cash';
  }

  private flee(game: Game, plan: HeistOps, i: Intruder, guards: Staff[], dt: number): void {
    const s = game.state;
    shootOnTheRun(game, i, guards);
    const exit = this.exit(plan, i);
    if (this.advance(game, i, exit, RUN * (i.loot ? 0.8 : 1.1), dt) !== 'arrived') return;
    if (i.loot) {
      s.security.heist.stolen += i.loot;
      s.economy.today.theft = (s.economy.today.theft ?? 0) + i.loot;
      this.tell(game, 'Cash stolen', `$${i.loot.toLocaleString()} left the building.`, 'danger', exit);
    }
    this.remove(game, i);
  }

  /** A split crew leaves by both ways in. */
  private exit(plan: HeistOps, i: Intruder): Place { return plan.flank && i.id % 2 ? plan.flank : plan.entry; }

  /** Move, and cut through any sealed checkpoint in the way. */
  private advance(game: Game, i: Intruder, goal: Place, speed: number, dt: number): 'moving' | 'arrived' {
    const v = speed * this.facility.drag(game, i);
    const known = this.gates.get(i.id);
    if (!known || known.version !== game.nav.version) {
      this.gates.delete(i.id);
      const st = go(game, i, goal, v, dt, 'intruder');
      if (st !== 'blocked') { if (st === 'moving') i.pose = 'run'; return st; }
      this.gates.set(i.id, { version: game.nav.version, ...this.findGate(game, i, goal), t: 0 });
      return 'moving';
    }
    if (!known.gate) {
      i.pose = 'idle';
      known.t += dt;
      if (known.t > 2) this.gates.delete(i.id);
      return 'moving';
    }
    this.cutNow.add(known.gate);
    if (dist(i, known.spot) > 1.7) { i.pose = 'run'; if (go(game, i, known.spot, v, dt, 'intruder') !== 'blocked') return 'moving'; }
    stop(i);
    const c = CHECKPOINTS.find((k) => k.id === known.gate)!;
    const mid = c.cells[Math.floor(c.cells.length / 2)];
    face(i, cellToWorld('B1', mid.cx, mid.cz), dt);
    const hands = (this.cutters[known.gate] = (this.cutters[known.gate] ?? 0) + 1);
    if (hands > 2) { i.pose = 'aim'; return 'moving'; }
    i.pose = 'repair';
    const door = cellToWorld('B1', mid.cx, mid.cz);
    const plan = opsOf(game.state).heist;
    if (plan?.style === 'smoke') this.screenOff(game, door);
    let damage = HEIST.cutRate * dt;
    if (plan?.style === 'charges') {
      if (hands > 1) return 'moving';
      i.task = 'setting a charge';
      this.fuse[known.gate] = (this.fuse[known.gate] ?? 0) + dt;
      if (this.fuse[known.gate] < CHARGE.fuse) return 'moving';
      this.fuse[known.gate] = 0;
      damage = CHARGE.damage;
      game.bus.emit('explosion', { at: door });
      for (const g of game.state.staff) if (g.role === 'guard' && dist(g, door) < CHARGE.radius) hurt(game, g, CHARGE.hurt);
    } else i.task = 'cutting through a blast door';
    if (this.facility.damageShutter(game, known.gate, damage)) {
      game.bus.emit('explosion', { at: cellToWorld('B1', mid.cx, mid.cz) });
      this.tell(game, 'Checkpoint breached', `The ${known.gate} blast door is down.`, 'danger', cellToWorld('B1', mid.cx, mid.cz));
    }
    return 'moving';
  }

  private screenOff(game: Game, at: Place): void {
    const { smoke } = opsOf(game.state);
    const live = smoke.find((k) => dist(k.at, at) < 1);
    if (live) { live.until = Math.max(live.until, game.state.time + SMOKE.seconds / 2); return; }
    smoke.push({ at, until: game.state.time + SMOKE.seconds });
    this.tell(game, 'Smoke at the checkpoint', 'Guards firing through it will mostly miss.', 'warn', at);
  }

  private findGate(game: Game, i: Intruder, goal: Place): { gate: string | null; spot: Place } {
    const ops = opsOf(game.state);
    let last = placeOf(i);
    for (const p of game.nav.path(i, goal, 'staff') ?? []) {
      const c = worldToCell(p.floor, p.x, p.z);
      const gate = p.floor === 'B1' && CHECKPOINTS.find((k) => (ops.shutters[k.id] ?? 0) > 0 && k.cells.some((q) => q.cx === c.cx && q.cz === c.cz));
      if (gate) return { gate: gate.id, spot: last };
      last = p;
    }
    return { gate: null, spot: last };
  }

  // ---------------------------------------------------------------- loot on the floor

  private takeBag(game: Game, i: Intruder): void {
    const bags = opsOf(game.state).bags;
    const k = heistHot(game) ? bags.findIndex((b) => dist(b.at, i) < 1.2) : -1;
    if (k < 0) return;
    i.loot = bags[k].amount;
    bags.splice(k, 1);
  }

  private recoverBags(game: Game): void {
    const s = game.state;
    const bags = opsOf(s).bags;
    for (let k = bags.length - 1; k >= 0; k--) if (s.staff.some((g) => g.role === 'guard' && standing(g) && dist(bags[k].at, g) < 1.1)) this.returnBag(game, k);
  }

  private returnBag(game: Game, k: number): void {
    const s = game.state;
    const [b] = opsOf(s).bags.splice(k, 1);
    const plan = opsOf(s).heist;
    if (plan?.target !== 'cage') { s.economy.vault += b.amount; return; }
    const drawn = Math.min(b.amount, plan.drawn);
    plan.drawn -= drawn;
    s.economy.cash += drawn;
    s.economy.cageCash += b.amount - drawn;
  }

  // ---------------------------------------------------------------- aftermath

  private remove(game: Game, i: Intruder): void {
    const s = game.state;
    s.intruders.splice(s.intruders.indexOf(i), 1);
    this.gates.delete(i.id);
    delete opsOf(s).removeAt[i.id];
    delete opsOf(s).fighters[i.id];
    if (game.ui.selection?.type === 'intruder' && game.ui.selection.id === i.id) game.select(null);
  }

  private end(game: Game, repelled: boolean): void {
    const s = game.state;
    const ops = opsOf(s);
    const h = s.security.heist;
    const fought = h.stage !== 'recon';
    while (ops.bags.length) this.returnBag(game, 0);
    for (const i of s.intruders) if (!standing(i)) ops.removeAt[i.id] = s.time + 14;
    const damage = s.security.vaultDoor.maxHp - s.security.vaultDoor.hp;
    if (damage > 1) game.charge('repairs', Math.round(damage * 150));
    if (repelled) s.totals.heistsRepelled++; else s.totals.heistsLost++;
    this.stage(game, 'none');
    ops.heist = null;
    ops.cutting = null;
    ops.smoke = [];
    this.fuse = {};
    ops.shutters = {};
    this.gates.clear();
    s.security.rally = null;
    if (s.security.lockdown) this.facility.setLockdown(false, game, true);
    ops.lastRaidAt = s.time;
    this.schedule(game, !fought ? HEIST.retry : repelled ? 1 : HEIST.lieLow);
    game.bus.emit('heistEnded', { repelled, stolen: h.stolen });
    if (fought) this.tell(game, repelled ? 'Heist repelled' : 'Heist over', repelled ? 'Not a single banknote left the building.' : `The crew got away with $${Math.round(h.stolen).toLocaleString()}.`, repelled ? 'good' : 'danger');
  }
}
