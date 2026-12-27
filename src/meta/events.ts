import { CATALOG } from '../core/catalog';
import { spotToWorld } from '../core/grid';
import type { Game } from '../core/game';
import { DAY_END } from '../core/state';
import { Rng } from '../core/rng';
import type { EventKind, ScheduledEvent } from '../core/types';

export const EVENT_INFO: Record<EventKind, { name: string; blurb: string }> = {
  whaleBus: { name: 'VIP Whale Bus', blurb: 'High rollers arrive together and head for private tables.' },
  pokerNight: { name: 'Championship Poker Night', blurb: 'Poker demand soars. Sponsors pay per staffed poker table when it ends.' },
  powerSurge: { name: 'Power Grid Surge', blurb: 'A breaker may trip. Keep a technician free, or fit a generator.' },
  tipOff: { name: 'Rival Crew Tip-Off', blurb: 'An informant says a crew is watching your vault.' },
};

/** Earliest and latest start, and length, in minutes since midnight. */
const SLOTS: Record<EventKind, { from: number; to: number; length: number }> = {
  whaleBus: { from: 19 * 60 + 30, to: 21 * 60, length: 90 },
  powerSurge: { from: 21 * 60 + 15, to: 22 * 60, length: 45 },
  pokerNight: { from: 22 * 60 + 15, to: 23 * 60 + 30, length: 150 },
  tipOff: { from: 24 * 60 + 30, to: 25 * 60 + 30, length: 90 },
};

/** Day 1 teaches the friendly events; trouble joins from day 2. */
export const eventsForDay = (day: number): EventKind[] => {
  if (day === 1) return ['whaleBus', 'pokerNight'];
  const cycle: EventKind[][] = [['whaleBus', 'powerSurge', 'tipOff'], ['pokerNight', 'tipOff'], ['whaleBus', 'pokerNight', 'powerSurge']];
  return cycle[(day - 2) % cycle.length];
};

const SPONSOR_PER_TABLE = 6_000;

/** `startsAt` and `endsAt` are in `state.time`; one simulated second is one game minute. */
export class EventSchedule {
  private planned: number;

  constructor(private game: Game) {
    const { state } = game;
    this.planned = state.events.length ? state.day : 0;
  }

  update(): void {
    const s = this.game.state;
    if (this.planned !== s.day) { this.plan(); this.planned = s.day; }
    for (const e of s.events) {
      if (e.state === 'scheduled' && s.time >= e.startsAt) {
        e.state = 'active';
        this.game.bus.emit('eventStarted', { event: e });
      } else if (e.state === 'active' && s.time >= e.endsAt) {
        e.state = 'done';
        this.finish(e);
        this.game.bus.emit('eventEnded', { event: e });
      }
    }
  }

  private plan(): void {
    const s = this.game.state;
    const rng = new Rng(s.seed * 31 + s.day * 7919);
    s.events = s.events.filter((e) => e.state === 'active');
    for (const kind of eventsForDay(s.day)) {
      const slot = SLOTS[kind];
      const minute = rng.int(slot.from, slot.to);
      if (minute <= s.minute) continue;
      const startsAt = s.time + (minute - s.minute);
      s.events.push({ id: s.nextId++, kind, startsAt, endsAt: startsAt + Math.min(slot.length, DAY_END - minute - 1), state: 'scheduled' });
    }
  }

  private finish(e: ScheduledEvent): void {
    if (e.kind !== 'pokerNight') return;
    const s = this.game.state;
    const tables = s.buildings.filter((b) => {
      const dealer = s.staff.find((m) => m.id === b.crew[0]);
      if (b.kind !== 'poker' || b.status !== 'ok' || !s.security.power[b.floor] || !dealer) return false;
      const spot = spotToWorld(b, CATALOG.poker.crew[0].spot);
      return dealer.floor === b.floor && Math.hypot(dealer.x - spot.x, dealer.z - spot.z) < 1;
    }).length;
    const pay = Math.round(tables * SPONSOR_PER_TABLE * s.economy.stars);
    if (pay > 0) this.game.earn('event', pay);
    this.game.bus.emit('notify', pay > 0
      ? { title: 'Poker Night sponsors paid', body: `$${pay.toLocaleString('en-US')} for ${tables} staffed ${tables === 1 ? 'table' : 'tables'}.`, severity: 'good' }
      : { title: 'Poker Night fell flat', body: 'No staffed poker table was running, so sponsors paid nothing.', severity: 'warn' });
  }
}
