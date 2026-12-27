import { CATALOG } from '../core/catalog';
import { cellToWorld, worldToCell } from '../core/floors';
import type { Game } from '../core/game';
import { buildingCentre, spotToWorld } from '../core/grid';
import { entrancePlace } from '../core/state';
import type { FloorId, Intruder, Patron, Place, Staff } from '../core/types';
import { engage, hostiles, standing, tickFighter } from './combat';
import { heistHot } from './facility';
import { at, dist, face, go, placeOf, stop, travel } from './movement';
import { opsOf, type Escort, type GuardOps } from './ops';
import { ALERT, GUARD, HOLD, PATROL, WRONGFUL } from './tuning';

const ROTA: FloorId[] = ['1F', '2F', 'B1', '1F', 'B1', '2F'];
const APPROACH_LIMIT = 150;

export class Guards {
  private lastRally: Place | null = null;

  list(game: Game): Staff[] { return game.state.staff.filter((m) => m.role === 'guard' && m.controller === 'security'); }

  private info(game: Game, id: number): GuardOps {
    return (opsOf(game.state).guards[id] ??= { mode: 'patrol', goal: null, wait: 0, dwell: 0, downAt: 0 });
  }

  private free(game: Game, g: Staff): boolean {
    return standing(g) && !opsOf(game.state).escorts.some((e) => e.guardId === g.id) && this.info(game, g.id).mode !== 'fight';
  }

  private pick(game: Game, to: Place, ids: Set<number> = new Set()): Staff | null {
    let best: Staff | null = null;
    let bd = Infinity;
    for (const g of this.list(game)) {
      if (ids.has(g.id) || !this.free(game, g)) continue;
      const d = travel(g, to) / this.haste(game, g) + (g.postId !== null ? 4 : 0);
      if (d < bd) { bd = d; best = g; }
    }
    return best;
  }

  private committed(game: Game): boolean { return game.state.security.lockdown || heistHot(game); }
  /** Lockdown pulls guards off patrons, but saboteurs are still fair game until the raid begins. */
  private calledOff(e: Escort, game: Game): boolean { return e.phase === 'approach' && (e.targetType === 'intruder' ? heistHot(game) : this.committed(game)); }

  /** Send the nearest guard after a patron. */
  dispatch(game: Game, patronId: number, alertId: number | null): boolean {
    const s = game.state;
    const p = s.patrons.find((x) => x.id === patronId);
    const refuse = (body: string): false => { game.bus.emit('notify', { title: 'Cannot dispatch', body, severity: 'warn' }); return false; };
    if (!p || p.state === 'gone') return refuse('That guest has already left.');
    if (p.state === 'escorted' || p.interceptedBy !== null) return refuse('A guard is already on the way.');
    if (this.committed(game)) return refuse('Every guard is committed to defending the vault.');
    const g = this.pick(game, p);
    if (!g) return refuse(this.list(game).length ? 'No guard is free right now.' : 'Hire a security guard first.');
    p.interceptedBy = g.id;
    opsOf(s).escorts.push({ targetId: p.id, targetType: 'patron', guardId: g.id, alertId, phase: 'approach', t: 0 });
    const a = s.security.alerts.find((x) => x.id === alertId);
    if (a) a.status = 'dispatched';
    stop(g);
    return true;
  }

  update(dt: number, game: Game): void {
    const s = game.state;
    const ops = opsOf(s);
    for (const m of s.staff) if (m.role === 'guard') m.controller = 'security';
    const guards = this.list(game);
    const ids = new Set(guards.map((g) => g.id));
    for (const k of Object.keys(ops.guards)) if (!ids.has(+k)) delete ops.guards[+k];
    this.rallyChanged(game);
    this.pursueSaboteurs(game);
    for (const e of [...ops.escorts]) this.escort(e, dt, game);
    const foes = hostiles(game);
    const roamers = guards.filter((g) => g.postId === null).sort((a, b) => a.id - b.id);
    let slot = 0;
    for (const g of guards) {
      const o = this.info(game, g.id);
      g.energy = Math.max(0, g.energy - dt / 1500);
      if (!standing(g)) { this.recover(g, o, dt, game); continue; }
      g.hp = Math.min(100, g.hp + (o.mode === 'fight' ? 0 : GUARD.regen * this.haste(game, g)) * dt);
      const e = ops.escorts.find((x) => x.guardId === g.id);
      if (tickFighter(game, g, dt)) continue;
      if (e && e.phase !== 'approach') continue;
      if (engage(game, g, foes, dt, GUARD.run)) {
        if (e) this.cancel(e, game);
        o.mode = 'fight'; g.task = 'In a firefight'; g.targetId = null;
        continue;
      }
      if (e) continue;
      if (o.mode === 'fight') { o.mode = 'patrol'; o.goal = null; }
      if (!this.defend(g, slot++, foes, dt, game)) this.rounds(g, o, roamers.indexOf(g), dt, game);
    }
  }

  // ---------------------------------------------------------------- upkeep

  private recover(g: Staff, o: GuardOps, dt: number, game: Game): void {
    if (o.mode !== 'recover') { o.mode = 'recover'; o.downAt = game.state.time; o.goal = null; g.targetId = null; stop(g); }
    g.pose = 'downed';
    g.task = 'Down, waiting for a medic';
    const e = opsOf(game.state).escorts.find((x) => x.guardId === g.id);
    if (e) this.handOver(e, game);
    o.wait += dt;
    const need = heistHot(game) ? GUARD.downedInHeist : GUARD.recoverAfter;
    if (o.wait < need) return;
    o.wait = 0;
    o.mode = 'patrol';
    g.hp = 45;
    g.pose = 'idle';
    g.task = 'Back on their feet';
  }

  /** Speed bonus near a guard post, eased down by tiredness. */
  private haste(game: Game, g: Staff): number {
    let k = 1;
    for (const b of game.state.buildings) {
      if (b.kind !== 'guardPost' || b.floor !== g.floor) continue;
      const c = buildingCentre(b);
      if (Math.hypot(c.x - g.x, c.z - g.z) <= CATALOG.guardPost.auraRadius) k = Math.max(k, GUARD.postSpeed[b.level - 1]);
    }
    return k * (0.88 + 0.12 * g.energy);
  }

  private rallyChanged(game: Game): void {
    const r = game.state.security.rally;
    if (r === this.lastRally) return;
    this.lastRally = r;
    if (!r) return;
    const c = worldToCell(r.floor, r.x, r.z);
    if (!game.nav.nearest(r.floor, c.cx, c.cz)) { game.state.security.rally = this.lastRally = null; return; }
    game.bus.emit('notify', { title: 'Squad rallying', body: `Guards are moving to the marker on ${r.floor}.`, severity: 'info', place: r });
  }

  // ---------------------------------------------------------------- defence

  /** Rally, lockdown and firefight positions. False when nothing needs defending. */
  private defend(g: Staff, slot: number, foes: Intruder[], dt: number, game: Game): boolean {
    const s = game.state;
    const { rally, lockdown } = s.security;
    const h = opsOf(s).heist;
    const hot = heistHot(game);
    const go2 = (goal: Place, task: string, look?: Place): true => {
      const st = go(game, g, goal, GUARD.run * this.haste(game, g), dt, 'staff');
      g.pose = st === 'moving' ? 'run' : hot ? 'aim' : 'idle';
      if (st !== 'moving' && look && look.floor === g.floor) face(g, look, dt);
      g.task = task;
      return true;
    };
    if (rally && (g.postId === null || lockdown)) return go2(this.formation(game, rally, slot), 'Holding the rally point', foes[0] ?? h?.entry);
    const called = hot && h && (g.floor === (h.target === 'cage' ? '1F' : 'B1') || (g.postId === null && s.security.heist.t > GUARD.radio) || s.security.heist.stage !== 'breach');
    if (!lockdown && !called) return false;
    if (h?.target === 'cage' && hot) {
      const near = this.nearest(g, foes);
      if (near) return go2(near, 'Rushing to the cage');
      const b = game.building(h.cageId);
      if (b) { const c = spotToWorld(b, { x: ((slot % 5) - 2) * 1.6, z: 3 + Math.floor(slot / 5) * 1.4, face: 0 }); return go2(c, 'Guarding the cage', h.entry); }
    }
    const near = this.nearest(g, foes);
    const cutting = opsOf(s).cutting ?? [];
    if (near && !cutting.length) return go2(near, 'Moving to contact');
    const known = !h || h.target === 'cage' ? ['east'] : h.style === 'pincer' && h.intel ? ['east', 'west'] : [h.entry.x < 0 ? 'west' : 'east'];
    const gates = cutting.length ? cutting : known;
    // Without orders a third of the squad hangs back at the inner door. A rally point commits everyone.
    const gate = slot % 3 === 2 && !cutting.includes('north') ? 'north' : gates[(slot - Math.floor(slot / 3)) % gates.length];
    const spots = HOLD[gate];
    const look = { east: at('B1', [32, 21]), west: at('B1', [12, 21]), north: at('B1', [22, 15]) }[gate];
    return go2(at('B1', spots[slot % spots.length]), `Covering the ${gate} checkpoint`, look);
  }

  private nearest(g: Staff, foes: Intruder[]): Intruder | null {
    return foes.reduce<Intruder | null>((a, f) => (!a || travel(g, f) < travel(g, a) ? f : a), null);
  }

  private formation(game: Game, r: Place, slot: number): Place {
    const ring = slot === 0 ? 0 : 1 + Math.floor((slot - 1) / 6);
    const a = ((slot - 1) % 6) * (Math.PI / 3) + ring * 0.4;
    const c = worldToCell(r.floor, r.x + Math.sin(a) * ring * 1.6, r.z + Math.cos(a) * ring * 1.6);
    const n = game.nav.nearest(r.floor, c.cx, c.cz);
    return n ? cellToWorld(r.floor, n.cx, n.cz) : r;
  }

  // ---------------------------------------------------------------- rounds

  private rounds(g: Staff, o: GuardOps, order: number, dt: number, game: Game): void {
    o.mode = 'patrol';
    g.targetId = null;
    const v = GUARD.walk * this.haste(game, g);
    const post = game.building(g.postId);
    if (post) {
      const i = Math.max(0, post.crew.indexOf(g.id));
      const spot = CATALOG[post.kind].crew[i]?.spot ?? { x: 0, z: CATALOG[post.kind].d / 2 + 0.6, face: 0 };
      const w = spotToWorld(post, spot);
      if (go(game, g, w, dist(g, w) > 8 ? GUARD.run : v, dt, 'staff') === 'moving') { g.pose = 'walk'; g.task = 'Returning to post'; return; }
      g.pose = 'idle';
      g.task = `Manning the ${CATALOG[post.kind].name.toLowerCase()}`;
      g.energy = Math.min(1, g.energy + dt / 200);
      o.dwell -= dt;
      if (o.dwell <= 0) { o.dwell = game.rng.range(3, 7); o.wait = w.heading + game.rng.range(-0.7, 0.7); }
      face(g, { x: g.x + Math.sin(o.wait), z: g.z + Math.cos(o.wait) }, dt, 2);
      return;
    }
    if (o.dwell > 0) {
      o.dwell -= dt;
      g.pose = 'idle';
      if (g.task === 'Taking a short break') g.energy = Math.min(1, g.energy + dt / 40);
      return;
    }
    const floor = ROTA[order % ROTA.length];
    if (!o.goal || o.goal.floor !== floor) {
      const [cx, cz] = game.rng.pick(PATROL[floor]);
      const c = game.nav.nearest(floor, cx, cz);
      if (!c) return;
      o.goal = cellToWorld(floor, c.cx, c.cz);
    }
    const st = go(game, g, o.goal, v, dt, 'staff');
    g.pose = 'walk';
    g.task = `Patrolling ${floor}`;
    if (st === 'moving') return;
    o.goal = null;
    o.dwell = game.rng.range(2.5, 6);
    g.pose = 'idle';
    if (g.energy < 0.25) { o.dwell = 30; g.task = 'Taking a short break'; }
  }

  // ---------------------------------------------------------------- interception

  /** Keep up to two guards on every unmasked saboteur. */
  private pursueSaboteurs(game: Game): void {
    const ops = opsOf(game.state);
    if (heistHot(game)) return;
    for (const i of game.state.intruders) {
      if (i.disguised || i.job !== 'saboteur' || !standing(i)) continue;
      const on = ops.escorts.filter((e) => e.targetId === i.id);
      if (on.length >= 2 || on.some((e) => e.phase !== 'approach')) continue;
      const g = this.pick(game, i);
      if (!g) continue;
      ops.escorts.push({ targetId: i.id, targetType: 'intruder', guardId: g.id, alertId: null, phase: 'approach', t: 0 });
      stop(g);
    }
  }

  private cancel(e: Escort, game: Game): void {
    const s = game.state;
    const list = opsOf(s).escorts;
    const k = list.indexOf(e);
    if (k >= 0) list.splice(k, 1);
    const p = s.patrons.find((x) => x.id === e.targetId);
    if (p && p.state !== 'escorted') p.interceptedBy = null;
    const a = s.security.alerts.find((x) => x.id === e.alertId);
    if (a?.status === 'dispatched') a.status = p ? 'open' : 'escaped';
    const g = s.staff.find((m) => m.id === e.guardId);
    if (g) { g.targetId = null; const o = this.info(game, g.id); if (o.mode !== 'recover') o.mode = 'patrol'; o.goal = null; }
  }

  /** The assigned guard is out of action: find another, or let the approach lapse. */
  private handOver(e: Escort, game: Game): void {
    const target = game.agent(e.targetId);
    const g = target && !this.calledOff(e, game) ? this.pick(game, target) : null;
    e.guardId = g?.id ?? null;
    if (g && e.targetType === 'patron') (target as Patron).interceptedBy = g.id;
    if (g) stop(g);
    if (e.phase === 'confront') { e.phase = 'approach'; e.t = 0; }
    if (!g && e.phase === 'approach') this.cancel(e, game);
  }

  private escort(e: Escort, dt: number, game: Game): void {
    const s = game.state;
    const ops = opsOf(s);
    if (!ops.escorts.includes(e)) return;
    const who = (e.targetType === 'patron' ? s.patrons : s.intruders).find((x) => x.id === e.targetId) as Patron | Intruder | undefined;
    if (!who || (who.type === 'patron' && who.state === 'gone') || (who.type === 'intruder' && !standing(who))) return this.cancel(e, game);
    if (e.phase !== 'walk') {
      const g = s.staff.find((m) => m.id === e.guardId);
      if (!g || !standing(g)) return this.handOver(e, game);
      if (this.calledOff(e, game)) return this.cancel(e, game);
      const o = this.info(game, g.id);
      if ((opsOf(s).fighters[g.id]?.flinch ?? 0) > 0) return;
      e.t += dt;
      g.targetId = who.id;
      o.mode = e.targetType === 'patron' ? 'intercept' : 'arrest';
      if (e.phase === 'approach') {
        g.task = who.type === 'patron' ? `Intercepting ${who.name}` : 'Chasing an intruder';
        g.pose = 'run';
        if (e.t > APPROACH_LIMIT) return this.cancel(e, game);
        if (dist(g, who) > GUARD.reach) { go(game, g, who, GUARD.run * this.haste(game, g), dt, 'staff'); return; }
        stop(g);
        e.phase = 'confront';
        e.t = 0;
        for (const x of [...ops.escorts]) if (x !== e && x.targetId === e.targetId) this.cancel(x, game);
        return;
      }
      g.pose = 'idle';
      g.task = who.type === 'patron' ? `Questioning ${who.name}` : 'Making an arrest';
      face(g, who, dt);
      if (who.type === 'intruder') { who.pose = 'escorted'; stop(who); face(who, g, dt); }
      if (dist(g, who) > GUARD.reach * 2) { e.phase = 'approach'; e.t = 0; return; }
      if (e.t < GUARD.confront) return;
      e.phase = 'walk';
      e.t = 0;
      o.mode = 'escort';
      if (who.type === 'patron') this.seize(who, e, game);
      return;
    }
    this.walkOut(e, who, dt, game);
  }

  private walkOut(e: Escort, who: Patron | Intruder, dt: number, game: Game): void {
    const s = game.state;
    who.pose = 'escorted';
    const from = who.floor;
    const st = go(game, who, entrancePlace(), 1.35, dt, who.type === 'patron' ? 'public' : 'staff');
    e.t += dt;
    let g = s.staff.find((m) => m.id === e.guardId);
    if (!g || !standing(g)) { this.handOver(e, game); g = s.staff.find((m) => m.id === e.guardId); }
    if (g) {
      g.task = `Escorting ${who.name} out`;
      g.targetId = who.id;
      this.info(game, g.id).mode = 'escort';
      if (g.floor === from && who.floor !== from) { g.floor = who.floor; g.x = who.x; g.z = who.z; stop(g); }
      const d = dist(g, who);
      if (d > 2.5) { go(game, g, who, GUARD.run, dt, 'staff'); g.pose = 'run'; }
      else {
        stop(g);
        const k = Math.max(0, d - 0.75);
        const move = Math.min(k, 1.7 * dt);
        if (d > 1e-3) { g.x += ((who.x - g.x) / d) * move; g.z += ((who.z - g.z) / d) * move; }
        if (d > 0.1) face(g, who, dt);
        g.pose = 'walk';
      }
    }
    if (st === 'moving' || (st === 'blocked' && e.t < 60)) return;
    this.finish(e, who, game);
  }

  /** Verdict at the table. Only here does the truth come out. */
  private seize(p: Patron, e: Escort, game: Game): void {
    const s = game.state;
    p.state = 'escorted';
    stop(p);
    p.exposed = p.tier === 'cheater';
    if (p.exposed) {
      const illicit = Math.round(Math.max(0, p.bankroll - p.startBankroll));
      p.bankroll -= illicit;
      p.mood = 0;
      p.thought = 'They got me.';
      game.earn('confiscation', illicit);
      s.security.confiscated += illicit;
      game.bus.emit('cheaterCaught', { patron: p, confiscated: illicit });
      game.bus.emit('notify', { title: `Cheat caught: ${p.name}`, body: `$${illicit.toLocaleString()} in illicit chips confiscated.`, severity: 'good', place: placeOf(p) });
    } else {
      const bill = Math.round(Math.min(WRONGFUL.cap, WRONGFUL.base + p.startBankroll * WRONGFUL.share));
      p.mood = 0;
      p.thought = 'I did nothing wrong. My lawyer will hear about this!';
      game.charge('comps', bill);
      for (const w of s.patrons) if (w !== p && dist(w, p) < WRONGFUL.witnessRadius) w.mood = Math.max(0, w.mood - WRONGFUL.witnessMood);
      game.bus.emit('notify', { title: `Wrongful ejection: ${p.name}`, body: `They were just lucky. Settlement cost $${bill.toLocaleString()} and nearby guests are upset.`, severity: 'danger', place: placeOf(p) });
    }
    s.totals.ejected++;
    const a = s.security.alerts.find((x) => x.id === e.alertId);
    if (a) a.status = 'resolved';
  }

  private finish(e: Escort, who: Patron | Intruder, game: Game): void {
    const s = game.state;
    this.cancel(e, game);
    if (who.type === 'patron') { who.state = 'gone'; return; }
    s.intruders.splice(s.intruders.indexOf(who), 1);
    if (game.ui.selection?.type === 'intruder' && game.ui.selection.id === who.id) game.select(null);
  }

  dismiss(game: Game, alertId: number): void {
    const s = game.state;
    const a = s.security.alerts.find((x) => x.id === alertId);
    if (!a || (a.status !== 'open' && a.status !== 'dispatched')) return;
    const e = opsOf(s).escorts.find((x) => x.alertId === alertId && x.phase !== 'walk');
    if (e) this.cancel(e, game);
    a.status = 'dismissed';
    opsOf(s).quietUntil[a.patronId] = s.time + ALERT.dismissQuiet;
  }
}
