import { CATALOG, isGame } from '../core/catalog';
import { buildingCentre } from '../core/grid';
import type { Building, GameKind, Patron } from '../core/types';
import { clamp01, money, type SimContext } from './context';
import { coupNet, dealCoup, fairEdge, playHand, pokerPot, rigging, roundBet, streakSuspicion } from './odds';
import { firstName } from './guests';
import { baseStake, styleOf, TIERS, trait } from './profiles';

/** Share of a round spent in each phase. */
const SPLIT = { betting: 0.22, playing: 0.56, payout: 0.22 };
const REVENUE_WINDOW = 120;
const HISTORY = 24;
const CHEAT_EDGE = -0.55;

/** The stake a patron wants to put down, before table limits. */
export function desiredBet(p: Patron): number {
  let bet = baseStake(p) * (0.75 + 0.6 * p.excitement);
  const last = p.history[p.history.length - 1];
  const before = p.history[p.history.length - 2];
  const style = styleOf(p);
  if (last && style === 'chaser' && last.net < 0) bet *= before && before.net < 0 ? 1.7 : 1.35;
  if (last && style === 'presser' && last.net > 0) bet *= before && before.net > 0 ? 1.7 : 1.35;
  return bet;
}

/** Runs betting, playing and payout at every table and slot bank. */
export class Rounds {
  private takings = new Map<number, number>();
  private tick = 0;

  constructor(private ctx: SimContext, private afterHand: (p: Patron, b: Building, bet: number, net: number, jackpot: boolean) => void) {}

  update(dt: number): void {
    const { ctx } = this;
    this.tick += dt;
    const second = this.tick >= 1;
    if (second) this.tick -= 1;
    for (const b of ctx.state.buildings) {
      if (second) this.revenue(b);
      if (!isGame(b.kind)) continue;
      if (second) this.power(b);
      this.step(b, dt);
    }
  }

  /** Record money the building made, for the inspector's per-minute rate. */
  book(b: Building, net: number): void { this.takings.set(b.id, (this.takings.get(b.id) ?? 0) + net); }

  private revenue(b: Building): void {
    const got = this.takings.get(b.id) ?? 0;
    if (got) this.takings.set(b.id, 0);
    b.stats.revenuePerMin += (got - b.stats.revenuePerMin) / REVENUE_WINDOW;
    if (!got && Math.abs(b.stats.revenuePerMin) < 0.01) b.stats.revenuePerMin = 0;
  }

  private power(b: Building): void {
    const on = this.ctx.powered(b.floor);
    if (!on && b.status === 'ok') this.ctx.game.setStatus(b, 'unpowered');
    else if (on && b.status === 'unpowered') this.ctx.game.setStatus(b, 'ok');
  }

  private players(b: Building): Patron[] {
    const out: Patron[] = [];
    for (const id of b.seats) {
      const p = id === null ? undefined : this.ctx.patrons.get(id);
      if (p && p.state === 'playing' && p.targetId === b.id) out.push(p);
    }
    return out;
  }

  private step(b: Building, dt: number): void {
    const r = b.round;
    if ((r.phase === 'betting' || r.phase === 'playing') && !this.ctx.running(b)) { this.abort(b); return; }
    r.t += dt;
    if (r.phase === 'idle') {
      if (r.t < 0.4) return;
      r.t = 0;
      if (this.ctx.running(b) && this.ready(b).length >= (b.kind === 'poker' ? 2 : 1)) this.begin(b);
      return;
    }
    if (r.t < r.duration) return;
    if (r.phase === 'betting') this.deal(b);
    else if (r.phase === 'playing') this.settle(b);
    else { Object.assign(r, { phase: 'idle', t: 0.3, duration: 0, jackpot: false }); }
  }

  /** Void the round. Stakes are only taken at settlement, so nobody loses money. */
  private abort(b: Building): void {
    for (const p of this.players(b)) { const m = this.ctx.pm.get(p.id); if (m) m.bet = 0; }
    Object.assign(b.round, { phase: 'idle', t: 0, duration: 0, jackpot: false });
  }

  private ready(b: Building): Patron[] { return this.players(b).filter((p) => p.bankroll >= b.minBet); }

  roundSeconds(b: Building): number {
    const def = CATALOG[b.kind].game!;
    let speed = 1 + 0.12 * (b.level - 1);
    if (CATALOG[b.kind].crew.length) {
      const dealer = this.ctx.crewAt(b, 0);
      if (dealer) speed *= (0.75 + 0.5 * dealer.skill) * (0.85 + 0.15 * dealer.energy);
    }
    return def.roundSeconds / (speed * this.ctx.supervision(b));
  }

  private begin(b: Building): void {
    const total = this.roundSeconds(b);
    Object.assign(b.round, { phase: 'betting', t: 0, duration: total * SPLIT.betting, seed: this.ctx.rng.int(1, 2 ** 30), jackpot: false });
    for (const p of this.players(b)) p.pose = 'sit';
  }

  private stake(b: Building, p: Patron): number {
    const m = this.ctx.pm.get(p.id);
    if (!m || p.bankroll < b.minBet) return 0;
    let want: number;
    if (p.tier === 'cheater') {
      if (m.hot > 0) m.hot--;
      else if (p.hands >= 4 && this.ctx.rng.chance(0.24)) m.hot = this.ctx.rng.int(3, 6);
      const base = Math.max(b.minBet, Math.min(baseStake(p), b.maxBet / 6));
      want = m.hot > 0 ? base * this.ctx.rng.range(4, 7) : base;
      if (m.hot > 0) p.thought = 'I have a good feeling about this one.';
    } else want = desiredBet(p);
    const cap = Math.min(b.maxBet, Math.floor(p.bankroll));
    return Math.max(b.minBet, Math.min(roundBet(want), cap));
  }

  private deal(b: Building): void {
    const players = this.players(b);
    let live = 0;
    for (const p of players) {
      const m = this.ctx.pm.get(p.id)!;
      m.bet = this.stake(b, p);
      if (m.bet > 0) { live++; p.pose = 'play'; }
    }
    if (b.kind === 'baccarat') this.pickSides(players);
    if (live < (b.kind === 'poker' ? 2 : 1)) { this.abort(b); return; }
    if (b.kind === 'poker') this.agreeAnte(b, players);
    Object.assign(b.round, { phase: 'playing', t: 0, duration: (b.round.duration / SPLIT.betting) * SPLIT.playing });
    this.ctx.game.bus.emit('roundStart', { building: b });
  }

  /** Everyone at a poker table antes the same amount, fixed when the cards go out. */
  private agreeAnte(b: Building, players: Patron[]): void {
    const { pm } = this.ctx;
    const live = players.filter((p) => pm.get(p.id)!.bet > 0);
    const mean = live.reduce((n, p) => n + pm.get(p.id)!.bet, 0) / live.length;
    const ante = Math.max(b.minBet, Math.min(roundBet(mean), b.maxBet, ...live.map((p) => Math.floor(p.bankroll))));
    for (const p of live) pm.get(p.id)!.bet = ante;
  }

  /** Baccarat players like to bet against each other, so most join the lighter side. */
  private pickSides(players: Patron[]): void {
    const { rng, pm } = this.ctx;
    let lean = 0;
    for (const p of players) {
      const m = pm.get(p.id)!;
      if (m.bet <= 0) continue;
      const against = lean !== 0 && rng.chance(0.8);
      m.side = (against ? lean < 0 : rng.chance(0.5)) ? 'banker' : 'player';
      lean += m.side === 'banker' ? m.bet : -m.bet;
      p.thought = m.side === 'banker' ? `${money(m.bet)} on Banker.` : `${money(m.bet)} on Player.`;
    }
  }

  /** An inexperienced dealer sometimes exposes a card and has to void the hand. */
  private misdeal(b: Building): boolean {
    const dealer = this.ctx.crewAt(b, 0);
    if (!dealer || !this.ctx.rng.chance(0.03 * (1 - dealer.skill) ** 2)) return false;
    this.abort(b);
    for (const p of this.players(b)) { p.mood = clamp01(p.mood - 0.02); p.thought = `${firstName(dealer.name)} dropped a card. Hand void.`; }
    return true;
  }

  /** Winners tip a dealer they enjoyed playing with. */
  private tip(b: Building, p: Patron, net: number): void {
    const dealer = this.ctx.crewAt(b, 0);
    if (!dealer) return;
    p.mood = clamp01(p.mood + 0.008 * (dealer.skill - 0.5));
    if (net <= 0 || p.tier === 'cheater' || !this.ctx.rng.chance(0.4 * dealer.skill)) return;
    const amount = Math.round(net * 0.02 * dealer.skill);
    if (amount <= 0 || amount > p.bankroll) return;
    p.bankroll -= amount;
    this.ctx.game.earn('tips', amount);
  }

  private settle(b: Building): void {
    const { ctx } = this;
    if (this.misdeal(b)) return;
    const game = b.kind as GameKind;
    const live = this.players(b).filter((p) => ctx.pm.get(p.id)!.bet > 0);
    const results: { p: Patron; bet: number; net: number; jackpot: boolean }[] = [];
    if (game === 'poker') {
      if (live.length >= 2) {
        const stake = Math.min(...live.map((p) => Math.min(ctx.pm.get(p.id)!.bet, Math.floor(p.bankroll))));
        const weights = live.map((p) => {
          const m = ctx.pm.get(p.id)!;
          return p.tier === 'cheater' && m.hot > 0 ? 2.4 : 0.8 + 0.4 * trait(p.look, 9);
        });
        pokerPot(stake, weights, b.houseEdge, ctx.rng).forEach((net, i) => results.push({ p: live[i], bet: stake, net, jackpot: false }));
      }
    } else {
      const coup = game === 'baccarat' ? dealCoup(ctx.rng) : null;
      for (const p of live) {
        const m = ctx.pm.get(p.id)!;
        const bet = Math.min(m.bet, Math.floor(p.bankroll));
        const edge = p.tier === 'cheater' && m.hot > 0 ? CHEAT_EDGE : b.houseEdge;
        if (coup && edge >= 0) results.push({ p, bet, net: coupNet(bet, m.side, coup, edge), jackpot: false });
        else results.push({ p, bet, ...playHand(game, bet, edge, b.level, ctx.rng) });
      }
    }

    let house = 0;
    let wagered = 0;
    let jackpots = 0;
    for (const { p, bet, net, jackpot } of results) {
      p.bankroll += net;
      house -= net;
      wagered += bet;
      p.hands++;
      if (net > 0) p.wins++;
      p.history.push({ bet, net, game, t: ctx.now });
      if (p.history.length > HISTORY) p.history.shift();
      if (jackpot) { jackpots += net; this.celebrate(b, p, net); }
      ctx.pm.get(p.id)!.bet = 0;
    }
    if (house + jackpots) ctx.game.earn('gaming', house + jackpots);
    if (jackpots) ctx.game.charge('jackpots', jackpots);
    ctx.bank(house);
    b.stats.wagered += wagered;
    b.stats.won += house;
    this.book(b, house);
    b.round.jackpot = jackpots > 0;
    Object.assign(b.round, { phase: 'payout', t: 0, duration: (b.round.duration / SPLIT.playing) * SPLIT.payout });
    for (const { p, bet, net, jackpot } of results) { this.watch(b, p); this.tip(b, p, net); this.afterHand(p, b, bet, net, jackpot); }
    ctx.game.bus.emit('roundEnd', { building: b, houseNet: house });
    this.wear(b);
  }

  private celebrate(b: Building, p: Patron, amount: number): void {
    const { ctx } = this;
    ctx.state.totals.jackpots++;
    const c = buildingCentre(b);
    for (const o of ctx.patrons.values()) {
      if (o.floor !== b.floor || Math.hypot(o.x - c.x, o.z - c.z) > 9) continue;
      o.excitement = clamp01(o.excitement + 0.25);
      if (o !== p && o.state !== 'escorted') o.thought = `Somebody just hit ${money(amount)}!`;
    }
    ctx.game.bus.emit('jackpot', { building: b, patron: p, amount });
  }

  /** Suspicion follows the betting record, plus what an attentive dealer notices. */
  private watch(b: Building, p: Patron): void {
    const m = this.ctx.pm.get(p.id)!;
    const dealer = this.ctx.crewAt(b, 0);
    if (dealer && p.tier === 'cheater' && m.hot > 0) m.tell = Math.min(0.35, m.tell + 0.045 * dealer.skill * trait(p.look, 13));
    const lingering = p.hands > 25 && p.bankroll > p.startBankroll ? 0.1 : 0;
    const target = clamp01(streakSuspicion(p.history) + m.tell + lingering);
    p.suspicion = clamp01(p.suspicion + (target - p.suspicion) * 0.3);
  }

  private wear(b: Building): void {
    const { ctx } = this;
    b.condition = Math.max(0, b.condition - (b.kind === 'slots' ? 0.0022 : 0.0008) / b.level);
    if (b.kind !== 'slots' || !ctx.rng.chance(0.0004 + 0.012 * (1 - b.condition) ** 2)) return;
    ctx.game.setStatus(b, 'jammed');
  }
}

/** Mood change per second from odds that feel rigged or generous. */
export const oddsMood = (b: Building): number => {
  const doublings = rigging(b.kind as GameKind, Math.max(b.houseEdge, fairEdge(b.kind as GameKind) / 4));
  return doublings > 0 ? -0.0042 * doublings : -0.0012 * doublings;
};

export const affordable = (p: Patron, b: Building): boolean => p.bankroll >= b.minBet * (TIERS[p.tier].stake[1] < 0.03 ? 8 : 4);
