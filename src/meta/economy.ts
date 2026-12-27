import { CATALOG, isGame } from '../core/catalog';
import type { Game } from '../core/game';
import { isIncome } from '../core/state';
import type { Building, GameState, LedgerKey } from '../core/types';
import { rate } from './rating';

const LEVEL_UPKEEP = [0, 1, 1.5, 2.2];
/** One-off investments that would distort the operating profit figure. */
const CAPITAL: LedgerKey[] = ['construction', 'upgrades', 'hiring', 'sale', 'event'];
const SMOOTH_MINUTES = 60;
const STAR_MINUTES = 150;
export const INTEREST_PER_DAY = 0.05;
const DAY_HOURS = 14;
/** Game minutes of negative cash before the bank steps in. */
export const OVERDRAFT_LIMIT = 240;
const RESCUE_FLOAT = 60_000;

export const upkeepOf = (b: Building): number => CATALOG[b.kind].upkeepPerHour * LEVEL_UPKEEP[b.level];
export const upkeepPerHour = (s: GameState): number => s.buildings.reduce((n, b) => n + upkeepOf(b), 0);
export const wagesPerHour = (s: GameState): number => s.staff.reduce((n, m) => n + m.wagePerHour, 0);
export const interestPerHour = (s: GameState): number => (s.economy.loan * INTEREST_PER_DAY) / DAY_HOURS;
export const creditLimit = (s: GameState): number => Math.round((300_000 + Math.max(0, s.economy.stars - 1) * 450_000) / 50_000) * 50_000;

export const operatingTotal = (today: GameState['economy']['today']): number => {
  let n = 0;
  for (const [k, v] of Object.entries(today) as [LedgerKey, number][]) if (!CAPITAL.includes(k)) n += isIncome(k) ? v : -v;
  return n;
};

/** Books running costs once a game minute and keeps the headline figures smooth. */
export class Economy {
  private minutes = 0;
  private ledger: GameState['economy']['today'];
  private booked: number;
  private warned = 0;

  constructor(private game: Game) {
    this.ledger = game.state.economy.today;
    this.booked = operatingTotal(this.ledger);
  }

  update(dt: number): void {
    this.minutes += dt;
    while (this.minutes >= 1) { this.minutes -= 1; this.minute(); }
  }

  private minute(): void {
    const { game } = this;
    const s = game.state;
    const e = s.economy;
    game.charge('wages', wagesPerHour(s) / 60);
    game.charge('upkeep', upkeepPerHour(s) / 60);
    if (e.loan > 0) game.charge('interest', interestPerHour(s) / 60);

    if (e.today !== this.ledger) { this.ledger = e.today; this.booked = 0; }
    const total = operatingTotal(e.today);
    e.netPerMin += (total - this.booked - e.netPerMin) / SMOOTH_MINUTES;
    this.booked = total;

    e.stars = Math.max(1, Math.min(5, e.stars + (rate(s).stars - e.stars) / STAR_MINUTES));
    this.overdraft();
  }

  private overdraft(): void {
    const e = this.game.state.economy;
    if (e.cash >= 0) {
      if (this.warned) this.game.bus.emit('notify', { title: 'Overdraft cleared', body: 'The bank has closed its file on you.', severity: 'good' });
      e.overdraft = 0;
      this.warned = 0;
      return;
    }
    e.overdraft++;
    const stage = e.overdraft >= OVERDRAFT_LIMIT / 2 ? 2 : 1;
    if (stage > this.warned) {
      this.warned = stage;
      const hours = Math.ceil((OVERDRAFT_LIMIT - e.overdraft) / 60);
      this.game.bus.emit('notify', { title: 'Cash is overdrawn', body: `The bank steps in within ${hours}h. Move vault cash or take a loan.`, severity: 'danger' });
    }
    if (e.overdraft >= OVERDRAFT_LIMIT) this.receivership();
  }

  /** The bank restores solvency in the least damaging order. The game always continues. */
  private receivership(): void {
    const { game } = this;
    const e = game.state.economy;
    const need = (): number => RESCUE_FLOAT - e.cash;
    const did: string[] = [];

    const fromVault = Math.min(e.vault, need());
    if (fromVault > 0) { game.transferFromVault(fromVault); did.push(`took $${Math.round(fromVault).toLocaleString('en-US')} from the vault`); }

    const credit = Math.min(Math.max(0, creditLimit(game.state) - e.loan), need());
    if (credit > 0) { e.cash += credit; e.loan += credit; did.push('extended your loan'); }

    let sold = 0;
    while (need() > 0) {
      const next = this.nextToSell();
      if (!next || !game.sell(next.id)) break;
      sold++;
    }
    if (sold) did.push(`sold ${sold} ${sold === 1 ? 'item' : 'items'}`);

    if (need() > 0) { e.loan += need(); e.cash = RESCUE_FLOAT; did.push('moved the rest into long-term debt'); }
    e.stars = Math.max(1, e.stars - 0.5);
    e.overdraft = 0;
    this.warned = 0;
    game.bus.emit('notify', { title: 'Bank receivership', body: `The bank ${did.join(', ')}. Your rating fell half a star.`, severity: 'danger' });
  }

  /** Decor first, then the cheapest games, never the last cage, bar or two games. */
  private nextToSell(): Building | undefined {
    const list = this.game.state.buildings;
    const games = list.filter((b) => isGame(b.kind));
    const spare = list.filter((b) => {
      const c = CATALOG[b.kind].category;
      if (c === 'decor') return true;
      if (c === 'games') return games.length > 2;
      return c === 'amenities' && list.filter((x) => x.kind === b.kind).length > 1;
    });
    const order = { decor: 0, amenities: 1, games: 2, security: 3 };
    return spare.sort((a, b) => order[CATALOG[a.kind].category] - order[CATALOG[b.kind].category] || this.game.resaleValue(b) - this.game.resaleValue(a))[0];
  }

  takeLoan(amount: number): boolean {
    const e = this.game.state.economy;
    if (!(amount > 0) || e.loan + amount > creditLimit(this.game.state)) {
      this.game.bus.emit('placeRejected', { reason: 'That is over your credit limit' });
      return false;
    }
    e.loan += amount;
    e.cash += amount;
    return true;
  }

  repayLoan(amount: number): boolean {
    const e = this.game.state.economy;
    const pay = Math.min(amount, e.loan);
    if (!(pay > 0) || pay > e.cash) {
      this.game.bus.emit('placeRejected', { reason: e.loan > 0 ? 'Not enough cash to repay that' : 'You have no loan' });
      return false;
    }
    e.loan -= pay;
    e.cash -= pay;
    return true;
  }
}
