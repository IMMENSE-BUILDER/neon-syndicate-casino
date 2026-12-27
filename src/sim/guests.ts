import type { Rng } from '../core/rng';
import type { GameKind, GameState, Patron, PatronTier } from '../core/types';
import type { LeaveReason, SimContext } from './context';

/** What the house remembers about somebody who may come back. */
export interface GuestRecord {
  name: string;
  look: number;
  tier: 'regular' | 'whale';
  visits: number;
  favourite: GameKind | null;
  mood: number;
  /** Time from which they may return. */
  back: number;
}

declare module '../core/types' {
  interface Patron {
    /** Shared by friends who came together. */
    party?: number;
    /** Set from the second visit on. */
    visits?: number;
    favourite?: GameKind | null;
    /** Running or hiding from danger, so a reload keeps them under cover. */
    scared?: 'running' | 'hiding';
  }
  interface Staff { scared?: 'running' | 'hiding' }
  interface GameState { guestBook?: GuestRecord[] }
}

const BOOK = 60;
const AWAY: [number, number] = [420, 1_500];

export const firstName = (name: string): string => name.split(' ')[0];

/** Remember a guest who left on decent terms. */
export function signOut(ctx: SimContext, p: Patron, reason: LeaveReason): void {
  if ((p.tier !== 'regular' && p.tier !== 'whale') || p.hands < 5 || reason === 'angry' || reason === 'ejected' || p.mood < 0.35) return;
  const count = new Map<GameKind, number>();
  for (const h of p.history) count.set(h.game, (count.get(h.game) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1])[0];
  const book = (ctx.state.guestBook ??= []);
  book.push({ name: p.name, look: p.look, tier: p.tier, visits: p.visits ?? 1, favourite: top?.[0] ?? null, mood: p.mood, back: ctx.now + ctx.rng.range(...AWAY) });
  if (book.length > BOOK) book.shift();
}

/** The guest book as saved: guests on the floor are not saved, so regulars among them go back in as if this visit had not begun. */
export function savedGuestBook(s: GameState): GuestRecord[] | undefined {
  const here: GuestRecord[] = [];
  for (const p of s.patrons) {
    if (!p.visits || (p.tier !== 'regular' && p.tier !== 'whale') || p.state === 'escorted' || (p.state === 'leaving' && p.mood < 0.35)) continue;
    here.push({ name: p.name, look: p.look, tier: p.tier, visits: p.visits - 1, favourite: p.favourite ?? null, mood: p.mood, back: s.time });
  }
  return here.length ? [...(s.guestBook ?? []), ...here].slice(-BOOK) : s.guestBook;
}

/** Pick somebody from the guest book who is ready for another night out. */
export function callBack(ctx: SimContext, tier: PatronTier, rng: Rng): GuestRecord | null {
  const book = ctx.state.guestBook;
  if (!book?.length || (tier !== 'regular' && tier !== 'whale') || !rng.chance(0.55)) return null;
  const i = book.findIndex((g) => g.tier === tier && g.back <= ctx.now);
  return i < 0 ? null : book.splice(i, 1)[0];
}

/** Friends of this guest who are still on the property. */
export function friends(ctx: SimContext, p: Patron): Patron[] {
  const ids = p.party === undefined ? undefined : ctx.parties.get(p.party);
  if (!ids || ids.size < 2) return [];
  const out: Patron[] = [];
  for (const id of ids) { const o = id === p.id ? undefined : ctx.patrons.get(id); if (o && o.state !== 'escorted' && o.state !== 'gone') out.push(o); }
  return out;
}

export function joinParty(ctx: SimContext, p: Patron): void {
  if (p.party === undefined) return;
  const ids = ctx.parties.get(p.party);
  if (ids) ids.add(p.id); else ctx.parties.set(p.party, new Set([p.id]));
}

export function leaveParty(ctx: SimContext, p: Patron): void {
  const ids = p.party === undefined ? undefined : ctx.parties.get(p.party);
  if (ids?.delete(p.id) && !ids.size) ctx.parties.delete(p.party!);
}
