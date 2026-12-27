import { CATALOG, isGame } from '../core/catalog';
import { cellToWorld, SHAFTS } from '../core/floors';
import { buildingCentre } from '../core/grid';
import { entrancePlace, randomName } from '../core/state';
import type { Building, FloorId, GameKind, Patron, PatronTier, Place } from '../core/types';
import { clamp01, facing, money, seatPlace, type Errand, type LeaveReason, type PatronMemory, type SimContext } from './context';
import type { Fear } from './fear';
import { callBack, firstName, friends, joinParty, leaveParty, signOut } from './guests';
import { rigging } from './odds';
import { baseStake, between, CHEAT_GAMES, cheatMethod, TIERS, trait } from './profiles';
import { affordable, desiredBet, oddsMood, type Rounds } from './rounds';
import * as say from './thoughts';

export const MAX_PATRONS = 160;
const PHASE_CROWD = { warmup: 0.65, golden: 0.9, peak: 1.1, highroller: 0.8 } as const;
const PHASE_WHALES = { warmup: 0.5, golden: 0.9, peak: 1.2, highroller: 1.7 } as const;
/** Prestige the mezzanine needs before whales hear about it. */
export const WHALE_PRESTIGE = 25;
const GAME_NAME: Record<GameKind, string> = { slots: 'the slots', blackjack: 'blackjack', roulette: 'roulette', poker: 'poker', baccarat: 'baccarat' };
const SPEED = 1.55;
/** Tourists dawdle, regulars know the way and whales never hurry. */
const PACE: Record<PatronTier, number> = { tourist: 0.88, regular: 1.08, whale: 0.8, cheater: 1 };
const PARTY_CHANCE: Record<PatronTier, number> = { tourist: 0.5, regular: 0.25, whale: 0, cheater: 0 };

/** Guests: arrival, needs, choices, movement and departure. */
export class Patrons {
  rounds!: Rounds;
  fear!: Fear;
  private arrivalDebt = 0;
  private whaleDebt = 0;
  private clock = 0;
  private started = false;

  constructor(private ctx: SimContext) {}

  // ---------------------------------------------------------------- lifecycle

  /** Rebuild working memory for patrons loaded from a save. */
  adopt(): void {
    const { ctx } = this;
    for (const p of ctx.state.patrons) {
      ctx.patrons.set(p.id, p);
      joinParty(ctx, p);
      const m = this.remember(p, 0.6);
      m.taken = p.state === 'escorted';
      if (p.state === 'escorted' || p.state === 'gone') continue;
      const b = ctx.buildings.get(p.targetId ?? -1);
      const seated = b && p.seat !== null && b.seats[p.seat] === p.id;
      p.path = [];
      if (seated && (p.state === 'playing' || p.state === 'drinking' || p.state === 'cashing')) {
        m.errand = isGame(b.kind) ? 'game' : b.kind === 'cashier' ? 'cage' : b.kind === 'bar' ? 'bar' : 'rest';
        m.t = 8;
        if (p.state === 'cashing') m.reason = 'tired';
        continue;
      }
      if (seated) b.seats[p.seat!] = null;
      p.seat = null;
      p.targetId = null;
      if (b?.kind === 'cashier') m.reason = 'tired';
      if (p.state === 'leaving') { m.reason = 'tired'; m.cashedOut = true; }
      if (p.scared) { this.fear.resume(p, m); continue; }
      this.think(p, 0.5 + ctx.rng.next() * 2);
    }
    for (const b of ctx.state.buildings) {
      b.seats = b.seats.map((id, i) => { const p = ctx.patrons.get(id ?? -1); return p && p.seat === i && p.targetId === b.id ? id : null; });
      if (b.round.phase !== 'idle') Object.assign(b.round, { phase: 'idle', t: 0, duration: 0, jackpot: false });
    }
  }

  private remember(p: Patron, left = 1): PatronMemory {
    const prof = TIERS[p.tier];
    const { rng } = this.ctx;
    const m: PatronMemory = {
      errand: 'lobby', t: 0, wait: 0, leaveAt: this.ctx.now + between(prof.stay, rng.next()) * left, rounds: 0,
      roundLimit: rng.int(...prof.rounds), bet: 0, hot: 0, tell: 0, flagged: false, avoid: new Map(), waiter: null,
      reason: null, cashedOut: false, tries: 0, cheer: 0, held: false, exit: null,
      scare: 'none', shock: null, refuge: null, look: null, scoped: false, follows: null, side: 'banker', soothed: false, taken: false,
    };
    this.ctx.pm.set(p.id, m);
    return m;
  }

  spawn(tier: PatronTier, at?: Place, party?: number): Patron {
    const { rng, state } = this.ctx;
    const known = party === undefined ? callBack(this.ctx, tier, rng) : null;
    const look = known?.look ?? rng.int(0, 1e9);
    const lift = tier === 'whale' && !at && rng.chance(0.6);
    const shaft = SHAFTS.find((s) => s.id === 'patron' && s.floor === '2F')!;
    const door = entrancePlace();
    const from = at ?? (lift ? cellToWorld('2F', shaft.access.cx, shaft.access.cz) : { ...door, x: door.x + rng.range(-0.9, 1.9) });
    const bankroll = Math.round(between(TIERS[tier].bankroll, rng.next() ** (tier === 'whale' ? 1.6 : 1.3)) / 50) * 50;
    const p: Patron = {
      id: state.nextId++, type: 'patron', name: known?.name ?? randomName(rng), ...from, heading: lift ? 0 : Math.PI, pose: 'walk', look, path: [],
      tier, coverTier: tier === 'cheater' ? (bankroll > 6_000 || trait(look, 12) < 0.5 ? 'regular' : 'tourist') : tier,
      bankroll, startBankroll: bankroll, mood: clamp01(rng.range(0.55, 0.75) + (known ? 0.25 * (known.mood - 0.5) : 0)), excitement: rng.range(0.3, 0.6), thirst: rng.range(0, 0.35), suspicion: 0,
      state: 'arriving', targetId: null, seat: null, history: [], hands: 0, wins: 0, exposed: false, interceptedBy: null,
      thought: '',
    };
    if (party !== undefined) p.party = party;
    if (known) { p.visits = known.visits + 1; p.favourite = known.favourite; }
    p.thought = say.arriving(p);
    joinParty(this.ctx, p);
    state.patrons.push(p);
    state.totals.patrons++;
    this.ctx.patrons.set(p.id, p);
    const m = this.remember(p);
    if (lift) m.exit = from;
    const lobby = lift ? { floor: '2F' as FloorId, x: from.x + rng.range(-2, 3), z: from.z + rng.range(0, 1.2) }
      : { floor: '1F' as FloorId, x: door.x + rng.range(-2, 3), z: door.z - rng.range(3, 6) };
    if (at || !this.ctx.walk(p, lobby, 'public')) this.think(p, rng.range(0, 1.5));
    this.ctx.game.bus.emit('patronArrived', { patron: p });
    return p;
  }

  /** Give up any seat, queue place or drinks order. */
  release(p: Patron): void {
    const { ctx } = this;
    const m = ctx.pm.get(p.id);
    const b = ctx.buildings.get(p.targetId ?? -1);
    if (b && p.seat !== null && b.seats[p.seat] === p.id) b.seats[p.seat] = null;
    if (p.targetId !== null) {
      const q = ctx.queues.get(p.targetId);
      const i = q?.indexOf(p.id) ?? -1;
      if (q && i >= 0) { q.splice(i, 1); this.shuffle(p.targetId); }
    }
    p.seat = null;
    p.targetId = null;
    if (m) { m.bet = 0; m.waiter = null; m.wait = 0; }
  }

  remove(p: Patron): void {
    const { ctx } = this;
    const m = ctx.pm.get(p.id);
    const reason: LeaveReason = p.state === 'gone' ? 'ejected' : m?.reason ?? 'tired';
    this.release(p);
    p.state = 'gone';
    ctx.unclaim(p.id);
    ctx.alarm.leaveHideout(p.id);
    leaveParty(ctx, p);
    signOut(ctx, p, reason);
    const i = ctx.state.patrons.indexOf(p);
    if (i >= 0) ctx.state.patrons.splice(i, 1);
    ctx.patrons.delete(p.id);
    ctx.pm.delete(p.id);
    ctx.game.bus.emit('patronLeft', { patron: p, reason });
  }

  /** A sold building sends its guests off annoyed but with their money. */
  onSold(b: Building): void {
    const { ctx } = this;
    ctx.queues.delete(b.id);
    for (const p of ctx.patrons.values()) {
      if (p.targetId !== b.id) continue;
      p.seat = null;
      p.targetId = null;
      const m = ctx.pm.get(p.id)!;
      m.bet = 0;
      m.waiter = null;
      if (p.state === 'escorted' || p.state === 'gone' || m.scare !== 'none') continue;
      p.mood = clamp01(p.mood - 0.08);
      this.think(p, 1 + ctx.rng.next());
      p.thought = `They took away the ${CATALOG[b.kind].name}!`;
    }
  }

  // ---------------------------------------------------------------- arrivals

  private eventOn(kind: 'whaleBus' | 'pokerNight'): boolean { return this.ctx.state.events.some((e) => e.kind === kind && e.state === 'active'); }

  /** Crowd the casino can draw right now. */
  demand(): { crowd: number; whales: number } {
    const { ctx } = this;
    let seats = 0;
    let vip = 0;
    for (const b of ctx.state.buildings) {
      const def = CATALOG[b.kind];
      if (!def.seats.length || b.kind === 'cashier') continue;
      if (def.game && !ctx.open(b)) continue;
      const n = def.seats.length * (def.game ? 1 : 0.4);
      seats += n;
      if (b.floor === '2F' && def.game && b.kind !== 'slots') vip += n;
    }
    const stars = ctx.state.economy.stars;
    const phase = ctx.game.phase();
    const crowd = Math.min(MAX_PATRONS, seats * (0.28 + 0.16 * stars) * PHASE_CROWD[phase] * (this.eventOn('pokerNight') ? 1.2 : 1));
    const draw = Math.max(0, (ctx.floorPrestige['2F'] - WHALE_PRESTIGE) / 40);
    const whales = Math.min(vip * 0.8, 3.2 * Math.min(3, draw) * (stars / 2.5) * PHASE_WHALES[phase] * (this.eventOn('whaleBus') ? 2.6 : 1) * (this.eventOn('pokerNight') ? 1.3 : 1));
    const calm = 1 - 0.5 * ctx.alarm.tension;
    return { crowd: crowd * calm, whales: whales * calm };
  }

  private commoner(): PatronTier {
    const { ctx } = this;
    const { stars } = ctx.state.economy;
    let deterrent = 0;
    for (const b of ctx.state.buildings) if (b.floor !== 'B1' && (b.kind === 'guardPost' || b.kind === 'metalDetector')) deterrent += b.level;
    const cheat = (0.035 + 0.008 * stars) * (1 - Math.min(0.4, deterrent * 0.05));
    const regular = 0.26 + 0.06 * stars;
    // Groups arrive on one roll, so weigh each kind by its usual party size.
    const odds = { cheater: cheat, regular: regular / (1 + 1.5 * PARTY_CHANCE.regular), tourist: (1 - cheat - regular) / (1 + 2 * PARTY_CHANCE.tourist) };
    const r = ctx.rng.next() * (odds.cheater + odds.regular + odds.tourist);
    return r < odds.cheater ? 'cheater' : r < odds.cheater + odds.regular ? 'regular' : 'tourist';
  }

  private arrivals(): void {
    const { ctx } = this;
    if (ctx.state.security.lockdown || !ctx.alarm.doorsClear()) return;
    const { crowd, whales } = this.demand();
    if (!this.started) {
      this.started = true;
      if (ctx.now < 2 && ctx.state.patrons.length === 0 && crowd > 0) this.openDoors(Math.round(crowd * 0.8));
    }
    let nWhale = 0;
    for (const p of ctx.patrons.values()) if (p.tier === 'whale') nWhale++;
    const others = ctx.patrons.size - nWhale;
    const fill = (have: number, want: number, stay: number): number => (want <= 0 ? 0 : (want / stay) * Math.max(0, Math.min(2.5, 2.2 - 1.2 * (have / want))));
    this.arrivalDebt += fill(others, crowd - whales * 0.5, 270) * ctx.rng.range(0.4, 1.6);
    this.whaleDebt += fill(nWhale, whales, 330) * ctx.rng.range(0.4, 1.6);
    if (this.whaleDebt >= 1 && ctx.patrons.size < MAX_PATRONS) { this.whaleDebt -= 1; this.spawn('whale'); }
    else if (this.arrivalDebt >= 1 && ctx.patrons.size < MAX_PATRONS) this.arrivalDebt -= this.welcome(this.commoner());
    this.arrivalDebt = Math.min(this.arrivalDebt, 3);
    this.whaleDebt = Math.min(this.whaleDebt, 2);
  }

  /** Bring in one guest, or a group of friends. Returns how many came. */
  private welcome(tier: PatronTier): number {
    const { ctx } = this;
    const n = Math.min(MAX_PATRONS - ctx.patrons.size, ctx.rng.chance(PARTY_CHANCE[tier]) ? ctx.rng.int(2, tier === 'tourist' ? 4 : 3) : 1);
    if (n < 2) { this.spawn(tier); return 1; }
    const party = ctx.state.nextId++;
    for (let i = 0; i < n; i++) this.spawn(tier, undefined, party);
    return n;
  }

  /** A new game starts mid-evening with guests already on the floor. */
  private openDoors(n: number): void {
    const { ctx } = this;
    let tier: PatronTier = 'tourist';
    let party: number | undefined;
    let mates = 0;
    let at = { x: 0, z: 0 };
    for (let i = 0; i < n; i++) {
      if (mates > 0) mates--;
      else {
        tier = ctx.rng.chance(0.4) ? 'regular' : 'tourist';
        at = { x: ctx.rng.range(-13, 13), z: ctx.rng.range(-13, 15) };
        mates = ctx.rng.chance(PARTY_CHANCE[tier]) ? ctx.rng.int(1, 2) : 0;
        party = mates ? ctx.state.nextId++ : undefined;
      }
      const spot = ctx.stand(-1 - i, '1F', at.x, at.z, 'public');
      const p = this.spawn(tier, spot, party);
      ctx.pm.get(p.id)!.t = i * 0.12;
    }
    for (let i = 0; i < n; i++) ctx.unclaim(-1 - i);
  }

  // ---------------------------------------------------------------- per step

  update(dt: number): void {
    const { ctx } = this;
    this.clock += dt;
    if (this.clock >= 1) { this.clock -= 1; this.arrivals(); }
    const slow = Math.round(ctx.now * 30);
    for (const p of [...ctx.state.patrons]) {
      if (!ctx.pm.has(p.id)) { ctx.patrons.set(p.id, p); this.remember(p); }
      const m = ctx.pm.get(p.id)!;
      if (p.state === 'gone') { this.remove(p); continue; }
      if (p.state === 'escorted') {
        if (p.targetId !== null || p.seat !== null) this.release(p);
        m.held = false;
        if (!m.taken) { m.taken = true; this.fear.arrest(p); }
        continue;
      }
      if ((slow + p.id) % 30 === 0) this.needs(p, m);
      if (this.hold(p, m)) continue;
      if (!this.wanted(p) && this.fear.drive(p, m, dt, slow)) continue;
      this.act(p, m, dt);
    }
    if (slow % 10 === 0) for (const [id, q] of ctx.queues) if (q.length) this.serveQueue(id, q);
  }

  private wanted(p: Patron): boolean { return p.interceptedBy !== null && this.ctx.staff.has(p.interceptedBy); }

  /** Someone from security is coming: seated guests stay put, others stop. */
  private hold(p: Patron, m: PatronMemory): boolean {
    const wanted = this.wanted(p);
    if (!wanted) {
      if (m.held) { m.held = false; this.think(p, 1); p.thought = 'What was that about?'; }
      return false;
    }
    if (p.state === 'playing') return false;
    if (!m.held) {
      m.held = true;
      if (m.scare !== 'none') this.fear.calm(p, m);
      this.release(p);
      p.path = [];
      p.state = 'deciding';
      p.pose = 'idle';
      p.thought = 'Why is security looking at me?';
    }
    return true;
  }

  private needs(p: Patron, m: PatronMemory): void {
    const { ctx } = this;
    const b = ctx.buildings.get(p.targetId ?? -1);
    const seated = b && p.seat !== null && (p.state === 'playing' || p.state === 'drinking') ? b : null;
    const aura = seated ? ctx.aura.get(seated.id) : undefined;
    p.thirst = clamp01(p.thirst + 0.0062 * (0.8 + 0.4 * trait(p.look, 2)));
    const calm = 0.3 + (aura ? Math.min(0.3, aura.neon * 0.12) : 0) + (seated?.kind === 'roulette' ? 0.1 : 0);
    p.excitement = clamp01(p.excitement + (calm - p.excitement) * 0.02);
    const base = 0.6 + Math.min(0.14, (aura?.prestige ?? 4) * 0.007) - (p.thirst > 0.75 ? 0.35 * (p.thirst - 0.5) : 0);
    let mood = p.mood + (base - p.mood) * 0.008;
    if (seated && isGame(seated.kind) && p.tier !== 'cheater') mood += oddsMood(seated) * (0.6 + TIERS[p.tier].oddsSense);
    if (m.scare === 'none') {
      if (!ctx.powered(p.floor)) mood -= 0.006;
      if (ctx.state.security.lockdown) mood -= 0.004;
    }
    p.mood = clamp01(mood);
    if (m.avoid.size) for (const [id, until] of m.avoid) if (until < ctx.now) m.avoid.delete(id);
  }

  think(p: Patron, delay: number): void {
    p.state = 'deciding';
    p.pose = 'idle';
    const m = this.ctx.pm.get(p.id)!;
    m.t = delay;
    m.wait = 0;
  }

  private act(p: Patron, m: PatronMemory, dt: number): void {
    const { ctx } = this;
    switch (p.state) {
      case 'arriving':
        p.pose = 'walk';
        if (ctx.game.nav.follow(p, this.pace(p), dt)) this.think(p, ctx.rng.range(0.3, 1.6));
        return;
      case 'deciding':
        m.t -= dt;
        if (m.t <= 0 && ctx.budget > 0) this.decide(p, m);
        return;
      case 'walking':
        p.pose = 'walk';
        if (ctx.game.nav.follow(p, this.pace(p), dt)) this.arrive(p, m);
        return;
      case 'queueing': this.queueing(p, m, dt); return;
      case 'playing': this.playing(p, m, dt); return;
      case 'drinking':
        m.t -= dt;
        if (m.errand === 'rest') p.mood = clamp01(p.mood + 0.006 * dt);
        if (m.t <= 0) this.finishDrink(p, m);
        return;
      case 'cashing': this.cashing(p, m, dt); return;
      case 'leaving':
        p.pose = 'walk';
        if (p.path.length && !ctx.game.nav.follow(p, this.pace(p) * (m.reason === 'angry' ? 1.3 : 1), dt)) return;
        m.t -= dt;
        if (this.atExit(p, m)) this.remove(p);
        else if (m.t <= 0) this.exit(p, m);
    }
  }

  /** Friends keep step with each other. */
  private pace(p: Patron): number { return SPEED * PACE[p.tier] * (0.9 + 0.2 * trait(p.party ?? p.look, 1)); }

  private arrive(p: Patron, m: PatronMemory): void {
    if (m.errand === 'look') {
      const at = this.ctx.buildings.get(m.look ?? -1);
      const thought = p.thought;
      this.think(p, m.scoped ? this.ctx.rng.range(5, 11) : this.ctx.rng.range(4, 8));
      p.thought = thought;
      if (at) facing(p, buildingCentre(at));
      if (at && !isGame(at.kind)) p.mood = clamp01(p.mood + 0.04);
      return;
    }
    const b = this.ctx.buildings.get(p.targetId ?? -1);
    if (!b || p.seat === null || b.seats[p.seat] !== p.id) { this.release(p); this.think(p, this.ctx.rng.range(1.5, 4)); return; }
    const s = seatPlace(b, p.seat);
    p.x = s.x;
    p.z = s.z;
    p.heading = s.heading;
    m.wait = 0;
    m.tries = 0;
    if (m.errand === 'cage') { p.state = 'cashing'; p.pose = 'idle'; m.t = 7; p.thought = `Cashing out ${money(p.bankroll)}.`; return; }
    b.stats.patronsServed++;
    if (m.errand === 'game') {
      p.state = 'playing';
      p.pose = 'sit';
      m.rounds = 0;
      m.roundLimit = this.ctx.rng.int(...TIERS[p.tier].rounds);
      p.thought = this.ctx.running(b) ? `Good seat for ${GAME_NAME[b.kind as GameKind]}. ${money(b.minBet)} minimum.` : 'Waiting for the game to start.';
      return;
    }
    p.state = 'drinking';
    p.pose = 'sit';
    if (m.errand === 'bar') { m.t = this.ctx.rng.range(11, 18) / (1 + 0.12 * (b.level - 1)); p.thought = 'Something cold, please.'; }
    else { m.t = this.ctx.rng.range(18, 30); p.thought = 'A few minutes off my feet.'; }
  }

  // ---------------------------------------------------------------- decisions

  private wantsOut(p: Patron, m: PatronMemory): LeaveReason | null {
    if (m.reason) return m.reason;
    if (p.tier === 'cheater') {
      const goal = 3 + 3 * trait(p.look, 6);
      if (p.bankroll > p.startBankroll * goal) { return 'happy'; }
    }
    if (p.bankroll < Math.max(p.startBankroll * 0.06, this.cheapest(p))) return 'broke';
    if (p.mood < 0.22) return 'angry';
    if (this.ctx.now > m.leaveAt + 80 * (p.mood - 0.5)) return p.mood > 0.55 || p.bankroll > p.startBankroll ? 'happy' : 'tired';
    return null;
  }

  private cheapest(p: Patron): number {
    let min = Infinity;
    for (const b of this.ctx.state.buildings) if (isGame(b.kind) && this.allowed(p, b)) min = Math.min(min, b.minBet);
    return min === Infinity ? 0 : min;
  }

  /** The mezzanine is for whales and regulars with serious money. */
  private allowed(p: Patron, b: Building): boolean {
    if (p.tier === 'whale') return b.floor === '2F' || !isGame(b.kind);
    return b.floor === '1F' || (b.floor === '2F' && p.tier === 'regular' && p.bankroll > 45_000);
  }

  private decide(p: Patron, m: PatronMemory): void {
    const { ctx } = this;
    ctx.unclaim(p.id);
    const out = this.wantsOut(p, m);
    if (out) { this.leave(p, m, out); return; }
    if (p.thirst > 0.62 && ctx.rng.chance(p.thirst) && this.visit(p, m, 'bar')) return;
    if (p.mood < 0.42 && ctx.rng.chance(0.5) && this.visit(p, m, 'lounge')) return;
    if (this.stroll(p, m)) return;
    const pick = this.chooseGame(p, m);
    if (pick && this.sitOrQueue(p, m, pick, 'game')) {
      const b = pick;
      p.thought = this.reasonFor(p, b);
      return;
    }
    this.wander(p, m, pick !== null);
  }

  /** Sightseeing, watching a wheel, or sizing up a table before sitting down. */
  private stroll(p: Patron, m: PatronMemory): boolean {
    const { ctx } = this;
    const { rng } = ctx;
    const scope = p.tier === 'cheater' && !m.scoped;
    const watch = !scope && p.tier !== 'whale' && rng.chance(0.05);
    if (!scope && !watch && !(p.tier === 'tourist' && m.look === null && rng.chance(0.2))) return false;
    const spots = ctx.state.buildings.filter((b) => b.floor === p.floor && !ctx.alarm.unsafe.has(b.id)
      && (scope ? CHEAT_GAMES[cheatMethod(p)].includes(b.kind as GameKind) && b.seats.some((s) => s !== null)
        : watch ? b.kind === 'roulette' && b.round.phase !== 'idle' : b.kind === 'fountain' || b.kind === 'statue' || b.kind === 'neonSign'));
    m.scoped ||= scope;
    if (!spots.length) return false;
    const b = rng.pick(spots);
    const c = buildingCentre(b);
    const out = Math.ceil(Math.max(CATALOG[b.kind].w, CATALOG[b.kind].d) / 2) + 1;
    if (!ctx.walk(p, ctx.stand(p.id, b.floor, c.x, c.z, 'public', out), 'public')) return false;
    m.look = b.id;
    m.errand = 'look';
    p.state = 'walking';
    p.thought = scope || watch ? say.watching(p) : say.strolling(p, b.kind === 'neonSign' ? 'neon sign' : b.kind);
    return true;
  }

  private reasonFor(p: Patron, b: Building): string {
    const kind = b.kind as GameKind;
    const mate = friends(this.ctx, p).find((o) => o.targetId === b.id);
    if (mate) return `Let me join ${firstName(mate.name)} at ${GAME_NAME[kind]}.`;
    if (kind === p.favourite && p.state !== 'queueing') return `Straight to ${GAME_NAME[kind]}, as always.`;
    if (p.state === 'queueing') return `Worth a short wait for ${GAME_NAME[kind]}.`;
    if (rigging(kind, b.houseEdge) < -0.3) return `The odds on ${GAME_NAME[kind]} look generous.`;
    if ((this.ctx.aura.get(b.id)?.prestige ?? 0) > 18) return `That table by the ${p.tier === 'whale' ? 'chandelier has the right company' : 'nice decor looks fun'}.`;
    return this.ctx.rng.pick([`Time for ${GAME_NAME[kind]}.`, `${money(desiredBet(p))} a round sounds right.`, `I feel good about ${GAME_NAME[kind]}.`]);
  }

  private distance(p: Patron, b: Building): number {
    const c = buildingCentre(b);
    return p.floor === b.floor ? Math.hypot(c.x - p.x, c.z - p.z) : 30;
  }

  chooseGame(p: Patron, m: PatronMemory): Building | null {
    const { ctx } = this;
    const prof = TIERS[p.tier];
    const poker = this.eventOn('pokerNight') ? 1.5 : 0;
    const last = p.history[p.history.length - 1]?.game;
    const cheats = p.tier === 'cheater' ? CHEAT_GAMES[cheatMethod(p)] : null;
    const mates = friends(ctx, p);
    let best: Building | null = null;
    let top = -Infinity;
    for (const b of ctx.state.buildings) {
      if (!isGame(b.kind) || !this.allowed(p, b) || m.avoid.has(b.id) || !ctx.open(b) || !affordable(p, b)) continue;
      const seated = b.seats.reduce<number>((n, s) => n + (s === null ? 0 : 1), 0);
      const full = seated === b.seats.length;
      const queue = ctx.queues.get(b.id)?.length ?? 0;
      if (full && queue >= (ctx.queueSpots.get(b.id)?.length ?? 0)) continue;
      const want = baseStake(p);
      const stakes = want < b.minBet ? 0.7 * Math.log2(b.minBet / want) : want > b.maxBet ? (p.tier === 'whale' ? 0.6 : 0.4) * Math.log2(want / b.maxBet) : 0;
      let score = prof.taste[b.kind] + trait(p.look, 20 + b.kind.length) * 0.8 - stakes;
      score -= prof.oddsSense * rigging(b.kind, b.houseEdge);
      score += prof.auraSense * Math.min(1.2, (ctx.aura.get(b.id)?.prestige ?? 0) / 25) + 0.12 * b.level;
      score -= this.distance(p, b) / 45 + (full ? 0.6 + queue * 0.4 : 0);
      if (b.kind === 'roulette') score += 0.12 * seated;
      if (b.kind === 'poker') score += poker + (seated === 1 ? 0.8 : seated > 1 ? 0.4 : 0);
      if (b.kind === last) score -= 0.3;
      if (b.kind === p.favourite) score += 0.8;
      if (mates.some((o) => o.targetId === b.id && o.seat !== null)) score += 1.5;
      if (cheats?.includes(b.kind)) score += 5;
      score += ctx.rng.next() * 0.7;
      if (score > top) { top = score; best = b; }
    }
    return top > (p.tier === 'tourist' ? -0.8 : -1.5) ? best : null;
  }

  private visit(p: Patron, m: PatronMemory, kind: 'bar' | 'lounge'): boolean {
    const { ctx } = this;
    let best: Building | null = null;
    let near = Infinity;
    for (const b of ctx.state.buildings) {
      if (b.kind !== kind || ctx.alarm.unsafe.has(b.id) || m.avoid.has(b.id) || ctx.freeSeat(b) < 0) continue;
      if (!this.allowed(p, b) || (p.tier === 'whale' && b.floor === '1F')) continue;
      const d = this.distance(p, b);
      if (d < near) { near = d; best = b; }
    }
    if (!best || !this.sitOrQueue(p, m, best, kind === 'bar' ? 'bar' : 'rest')) return false;
    p.thought = kind === 'bar' ? 'I could use a drink.' : 'Let me sit somewhere quiet.';
    return true;
  }

  /** Reserve a seat and walk to it, or join the line. */
  private sitOrQueue(p: Patron, m: PatronMemory, b: Building, errand: Errand): boolean {
    const { ctx } = this;
    const q = ctx.queues.get(b.id);
    const mate = q?.length ? undefined : friends(ctx, p).find((o) => o.targetId === b.id && o.seat !== null);
    const seat = q?.length ? -1 : ctx.freeSeat(b, mate?.seat ?? undefined);
    if (seat >= 0) return this.takeSeat(p, m, b, seat, errand);
    const spots = ctx.queueSpots.get(b.id) ?? [];
    const place = q?.length ?? 0;
    if (place >= spots.length || !ctx.walk(p, spots[place], 'public')) { m.avoid.set(b.id, ctx.now + 25); return false; }
    if (q) q.push(p.id); else ctx.queues.set(b.id, [p.id]);
    p.targetId = b.id;
    p.seat = null;
    p.state = 'queueing';
    m.errand = errand;
    m.wait = 0;
    return true;
  }

  private takeSeat(p: Patron, m: PatronMemory, b: Building, seat: number, errand: Errand): boolean {
    if (!this.ctx.walk(p, seatPlace(b, seat), 'public')) { m.avoid.set(b.id, this.ctx.now + 40); return false; }
    b.seats[seat] = p.id;
    p.targetId = b.id;
    p.seat = seat;
    p.state = 'walking';
    p.pose = 'walk';
    m.errand = errand;
    m.wait = 0;
    return true;
  }

  private wander(p: Patron, m: PatronMemory, full: boolean): void {
    const { ctx } = this;
    m.tries++;
    if (m.tries > (p.tier === 'tourist' ? 4 : 6)) {
      this.leave(p, m, p.mood < 0.45 ? 'angry' : 'tired');
      p.thought = p.tier === 'whale' ? 'No private table for me? Unacceptable.' : 'Nothing here I want to play.';
      return;
    }
    p.mood = clamp01(p.mood - 0.025);
    p.thought = !ctx.powered(p.floor) ? 'Did the lights just go out?' : p.tier === 'whale' ? 'I need a private table with real stakes.'
      : full ? 'Every seat is taken.' : 'Looking for a table that suits my pocket.';
    const to = ctx.stand(p.id, p.floor, p.x + ctx.rng.range(-7, 7), p.z + ctx.rng.range(-7, 7), 'public');
    ctx.unclaim(p.id);
    m.errand = 'wander';
    if (ctx.walk(p, to, 'public')) p.state = 'walking'; else this.think(p, 3);
  }

  // ---------------------------------------------------------------- queues

  private serveQueue(id: number, q: number[]): void {
    const { ctx } = this;
    const b = ctx.buildings.get(id);
    if (!b || ctx.alarm.unsafe.has(id)) return;
    const p = ctx.patrons.get(q[0]);
    if (!p) { q.shift(); return; }
    const seat = ctx.freeSeat(b);
    if (seat < 0) return;
    const m = ctx.pm.get(p.id)!;
    q.shift();
    if (!this.takeSeat(p, m, b, seat, m.errand)) { p.targetId = null; this.think(p, 1); }
    this.shuffle(id);
  }

  /** Everyone steps up one place. */
  private shuffle(id: number): void {
    const { ctx } = this;
    const spots = ctx.queueSpots.get(id);
    if (!spots) return;
    (ctx.queues.get(id) ?? []).forEach((pid, i) => {
      const p = ctx.patrons.get(pid);
      const s = spots[Math.min(i, spots.length - 1)];
      if (!p || !s) return;
      if (p.floor === s.floor && Math.hypot(p.x - s.x, p.z - s.z) < 2.5 && !p.path.length) p.path = [{ ...s }];
      else ctx.walk(p, s, 'public');
    });
  }

  private queueing(p: Patron, m: PatronMemory, dt: number): void {
    const { ctx } = this;
    const b = ctx.buildings.get(p.targetId ?? -1);
    if (!b) { this.release(p); this.think(p, 1); return; }
    if (!ctx.game.nav.follow(p, this.pace(p), dt)) { p.pose = 'walk'; return; }
    p.pose = 'idle';
    facing(p, buildingCentre(b));
    m.wait += dt;
    p.mood = clamp01(p.mood - (p.tier === 'tourist' ? 0.004 : 0.002) * dt);
    const place = (ctx.queues.get(b.id)?.indexOf(p.id) ?? 0) + 1;
    const patience = between(TIERS[p.tier].patience, trait(p.look, 4)) * (m.errand === 'cage' ? 2.2 : 1);
    if (m.wait > patience * 0.4) p.thought = m.errand === 'cage' ? `Number ${place} in line and ${ctx.crewAt(b, 0) || ctx.crewAt(b, 1) || ctx.crewAt(b, 2) ? 'it barely moves' : 'nobody at the window'}.` : `Number ${place} in line. Come on.`;
    if (m.wait < patience) return;
    m.avoid.set(b.id, ctx.now + 60);
    p.mood = clamp01(p.mood - 0.12);
    const cage = m.errand === 'cage';
    this.release(p);
    if (cage) { m.cashedOut = true; if (p.mood < 0.4) m.reason = 'angry'; }
    this.think(p, 0.3);
    p.thought = 'I am not standing here all night.';
  }

  // ---------------------------------------------------------------- playing

  private playing(p: Patron, m: PatronMemory, dt: number): void {
    const { ctx } = this;
    const b = ctx.buildings.get(p.targetId ?? -1);
    if (!b || p.seat === null || b.seats[p.seat] !== p.id) { this.release(p); this.think(p, 1); return; }
    if (m.cheer > 0) { m.cheer -= dt; if (m.cheer <= 0) p.pose = 'sit'; }
    if (b.round.phase === 'idle') m.wait += dt;
    else { m.wait = 0; return; }
    if (m.wait < 4 || this.wanted(p)) return;
    p.pose = 'sit';
    p.thought = b.status === 'jammed' ? 'My machine just died on me.' : b.status === 'sabotaged' ? 'Something is wrong with this table.'
      : !ctx.powered(b.floor) ? 'Sitting here in the dark.' : !ctx.running(b) ? 'Where is the dealer?'
        : b.kind === 'poker' ? 'Waiting for somebody to play against.' : 'The minimum went up. Too rich for me.';
    const short = p.bankroll < b.minBet;
    if (!short && m.wait < between(TIERS[p.tier].patience, trait(p.look, 4))) return;
    if (!short) p.mood = clamp01(p.mood - 0.07);
    this.quit(p, m, b, 70);
  }

  private quit(p: Patron, m: PatronMemory, b: Building, avoid: number): void {
    m.avoid.set(b.id, this.ctx.now + avoid);
    const thought = p.thought;
    this.release(p);
    this.think(p, this.ctx.rng.range(0.2, 0.9));
    p.thought = thought;
  }

  /** Reaction to a settled round, and whether to get up. */
  afterHand(p: Patron, b: Building, bet: number, net: number, jackpot: boolean): void {
    const { ctx } = this;
    const m = ctx.pm.get(p.id)!;
    m.rounds++;
    const cheat = p.tier === 'cheater';
    const size = Math.min(1, bet / Math.max(1, p.startBankroll * 0.04));
    if (net > 0) {
      const r = Math.min(6, net / bet);
      p.mood = clamp01(p.mood + 0.018 * r * size);
      p.excitement = clamp01(p.excitement + 0.035 * r);
      if (jackpot) { p.mood = 1; p.excitement = 1; m.cheer = 8; p.pose = 'cheer'; p.thought = `JACKPOT! ${money(net)}!`; }
      if (jackpot || r >= 4) this.share(p, net);
      else if (r >= 1.5 || p.excitement > 0.7) { m.cheer = 1.6; p.pose = 'cheer'; }
    } else if (net < 0) {
      if (!cheat) p.mood = clamp01(p.mood - 0.016 * size - 0.05 * Math.min(1, bet / Math.max(1, p.bankroll + bet)));
      p.excitement = clamp01(p.excitement - 0.012);
    }
    const recent = p.history.slice(-4);
    const streak = recent.length === 4 ? recent.reduce((s, h) => s + Math.sign(h.net), 0) : 0;
    if (streak === -4 && !cheat) { p.pose = 'angry'; m.cheer = 1.6; }
    if (!jackpot && !(cheat && m.hot > 0)) p.thought = say.playing(p, b, net, streak, ctx.crewAt(b, 0));
    if (this.wanted(p)) return;
    const reason = this.wantsOut(p, m);
    if (reason) { this.leave(p, m, reason); return; }
    if (jackpot) return;
    const parched = p.thirst > 0.85 && m.waiter === null;
    if (p.bankroll < b.minBet || m.rounds >= m.roundLimit || parched || p.mood < 0.3) {
      if (parched) p.thought = 'No service here. I will find the bar myself.';
      this.quit(p, m, b, parched ? 0 : 30);
    }
  }

  /** Friends nearby celebrate a big win too. */
  private share(p: Patron, net: number): void {
    const { ctx } = this;
    for (const o of friends(ctx, p)) {
      if (o.floor !== p.floor || Math.hypot(o.x - p.x, o.z - p.z) > 9) continue;
      o.mood = clamp01(o.mood + 0.05);
      o.excitement = clamp01(o.excitement + 0.2);
      o.thought = `${firstName(p.name)} just won ${money(net)}!`;
      if (o.state === 'playing') { o.pose = 'cheer'; ctx.pm.get(o.id)!.cheer = 2.5; }
    }
  }

  /** When one friend goes home the others follow before long. */
  gather(p: Patron): void {
    const { ctx } = this;
    for (const o of friends(ctx, p)) {
      const m = ctx.pm.get(o.id);
      if (!m || m.reason) continue;
      const by = ctx.now + ctx.rng.range(20, 90);
      if (by < m.leaveAt) { m.leaveAt = by; m.follows = firstName(p.name); }
    }
  }

  // ---------------------------------------------------------------- drinks

  /** One drink, paid or on the house. Used by the bar and by waitresses. */
  serve(p: Patron, comped: boolean, at: Building | undefined, bar: Building | undefined): void {
    const { ctx } = this;
    const prof = TIERS[p.tier];
    const quality = 1 + 0.25 * ((bar?.level ?? 1) - 1);
    const price = Math.round(prof.drinkPrice * quality);
    const free = p.bankroll - ctx.pm.get(p.id)!.bet;
    if (!comped && free < price) { p.thought = 'I cannot even afford the drink.'; return; }
    if (comped) {
      ctx.game.charge('comps', prof.drinkCost * quality);
      p.mood = clamp01(p.mood + 0.1 * quality);
      ctx.pm.get(p.id)!.leaveAt += 14;
      p.thought = 'On the house! I could stay all night.';
      const tip = p.tier === 'whale' ? Math.round(Math.min(p.bankroll * 0.004, 2_500) * p.mood / 10) * 10 : p.tier === 'regular' ? Math.min(15, free) : 0;
      if (tip > 0 && tip <= free) {
        p.bankroll -= tip;
        ctx.game.earn('tips', tip);
        if (p.tier === 'whale') p.thought = `They know how to treat a guest. ${money(tip)} for the staff.`;
      }
    } else {
      p.bankroll -= price;
      ctx.game.earn('bar', price);
      if (bar) { bar.stats.won += price; this.rounds.book(bar, price); }
      p.mood = clamp01(p.mood + (p.tier === 'whale' && at && isGame(at.kind) ? -0.04 : 0.04 * quality));
      p.thought = p.tier === 'whale' && at && isGame(at.kind) ? 'I bet thousands and they bill me for a drink?' : 'That hits the spot.';
    }
    p.thirst = clamp01(p.thirst - 0.8);
    ctx.game.bus.emit('drinkServed', { patron: p, comped });
  }

  private finishDrink(p: Patron, m: PatronMemory): void {
    const b = this.ctx.buildings.get(p.targetId ?? -1);
    if (m.errand === 'bar' && b && p.pose !== 'drink') {
      this.serve(p, b.compDrinks, b, b);
      p.pose = 'drink';
      m.t = 7;
      return;
    }
    this.release(p);
    this.think(p, 0.4);
  }

  // ---------------------------------------------------------------- leaving

  leave(p: Patron, m: PatronMemory, reason: LeaveReason): void {
    const { ctx } = this;
    const thought = p.thought;
    if (!m.reason && reason !== 'broke') this.gather(p);
    m.reason = reason;
    this.release(p);
    if (!m.cashedOut && p.bankroll >= 100 && this.toCage(p, m)) return;
    m.cashedOut = true;
    p.state = 'leaving';
    p.pose = reason === 'angry' ? 'angry' : 'walk';
    p.thought = reason === 'broke' ? 'Cleaned out. Time to go home.'
      : reason === 'angry' ? (thought.includes('rigged') || thought.includes('Unacceptable') ? thought : 'This place is a clip joint. Never again.')
        : m.follows ? `${m.follows} is ready to go, so I am too.` : reason === 'happy' ? 'What a night. I will be back.' : 'Long day. Heading home.';
    m.tries = 0;
    if (ctx.budget > 0) this.exit(p, m); else { p.path = []; m.t = 0; }
  }

  private toCage(p: Patron, m: PatronMemory): boolean {
    const { ctx } = this;
    let best: Building | null = null;
    let cost = Infinity;
    for (const b of ctx.state.buildings) {
      if (b.kind !== 'cashier' || m.avoid.has(b.id) || ctx.alarm.unsafe.has(b.id)) continue;
      const c = this.distance(p, b) + (ctx.queues.get(b.id)?.length ?? 0) * 6 + (b.crew.some((x) => x !== null) ? 0 : 60);
      if (c < cost) { cost = c; best = b; }
    }
    if (!best || !this.sitOrQueue(p, m, best, 'cage')) return false;
    p.thought = `Taking ${money(p.bankroll)} to the cage.`;
    return true;
  }

  private cashing(p: Patron, m: PatronMemory, dt: number): void {
    const { ctx } = this;
    const b = ctx.buildings.get(p.targetId ?? -1);
    if (!b || p.seat === null) { this.release(p); this.think(p, 0.5); return; }
    const clerk = ctx.crewAt(b, p.seat);
    if (clerk) {
      m.t -= dt * (0.65 + 0.7 * clerk.skill) * (1 + 0.2 * (b.level - 1));
      if (m.t > 0) return;
      b.stats.patronsServed++;
      m.cashedOut = true;
      this.leave(p, m, m.reason ?? 'tired');
      return;
    }
    m.wait += dt;
    p.thought = 'Hello? Is anyone at this window?';
    if (m.wait < 10) return;
    p.mood = clamp01(p.mood - 0.08);
    m.avoid.set(b.id, ctx.now + (m.tries++ ? 120 : 0));
    const reason = m.reason ?? 'tired';
    this.leave(p, m, reason);
  }

  exitPlace(m: PatronMemory): Place { return m.exit ?? entrancePlace(); }

  atExit(p: Patron, m: PatronMemory): boolean {
    const e = this.exitPlace(m);
    return p.floor === e.floor && Math.hypot(p.x - e.x, p.z - e.z) < 1.2;
  }

  private exit(p: Patron, m: PatronMemory): void {
    m.t = 3;
    if (this.exitPlace(m).floor === '1F' && !this.ctx.alarm.doorsClear()) {
      p.path = [];
      p.pose = 'idle';
      p.thought = 'I am not going near those doors yet.';
      return;
    }
    if (this.ctx.walk(p, this.exitPlace(m), 'public')) return;
    m.exit = null;
    if (++m.tries > 4) this.remove(p);
    else p.thought = 'How do I get out of here?';
  }
}
