import { CATALOG, isGame } from '../core/catalog';
import { buildingCentre } from '../core/grid';
import type { Building, BuildingKind, GameState } from '../core/types';

export type RatingKey = 'mood' | 'prestige' | 'variety' | 'service' | 'security';
export interface RatingPart { key: RatingKey; name: string; score: number; weight: number; advice: string }
export interface Rating { stars: number; parts: RatingPart[] }

const LEVEL_PRESTIGE = [0, 1, 1.6, 2.4];
/** Prestige points for a full score: roughly the starter casino with everything at level 3. */
const PRESTIGE_GOAL = 410;
const VARIETY: BuildingKind[] = ['slots', 'blackjack', 'roulette', 'poker', 'baccarat', 'bar', 'lounge', 'fountain', 'statue', 'chandelier', 'palm', 'neonSign'];
/** Weighted scores that earn one star and five stars, so perfection is not required. */
const NO_MARKS = 0.45;
const FULL_MARKS = 0.92;
const CAMERA_REACH = 9;

const clamp = (v: number): number => Math.max(0, Math.min(1, v));
const mean = (list: number[], fallback: number): number => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : fallback);

/** 1 at a generous edge, falling to 0 at the top of the allowed range. */
export const fairness = (b: Pick<Building, 'kind' | 'houseEdge'>, edge = b.houseEdge): number => {
  const g = CATALOG[b.kind].game;
  if (!g) return 1;
  if (edge <= g.edge) return 1 - 0.3 * clamp((edge - g.edgeRange[0]) / (g.edge - g.edgeRange[0]));
  return 0.7 * (1 - clamp((edge - g.edge) / (g.edgeRange[1] - g.edge)));
};

/** `trial` previews a different house edge on one table without changing it. */
export function rate(s: GameState, trial?: { id: number; edge: number }): Rating {
  const games = s.buildings.filter((b) => isGame(b.kind));
  const guests = s.patrons.filter((p) => p.state !== 'gone' && p.state !== 'escorted' && p.state !== 'arriving');

  const seen = guests.length ? mean(guests.map((p) => p.mood), 0.5) : 0.5;
  const trust = clamp(guests.length / 12);
  const fair = mean(games.map((b) => fairness(b, trial?.id === b.id ? trial.edge : b.houseEdge)), 0);
  const mood = clamp((seen * trust + 0.55 * (1 - trust)) * 1.15) * 0.7 + fair * 0.3;

  const prestigePoints = s.buildings.reduce((n, b) => n + CATALOG[b.kind].prestige * LEVEL_PRESTIGE[b.level], 0);
  const prestige = clamp(prestigePoints / PRESTIGE_GOAL);

  const kinds = new Set(s.buildings.map((b) => b.kind));
  const best = VARIETY.map((k) => Math.max(0, ...s.buildings.filter((b) => b.kind === k).map((b) => b.level)));
  const variety = clamp(0.4 * (VARIETY.filter((k) => kinds.has(k)).length / VARIETY.length) + 0.6 * (mean(best, 0) / 3));

  const posts = s.buildings.flatMap((b) => CATALOG[b.kind].crew.map((c, i) => ({ role: c.role, filled: b.crew[i] !== null }))).filter((c) => c.role !== 'guard');
  const staffed = mean(posts.map((p) => (p.filled ? 1 : 0)), 0);
  const waitresses = s.staff.filter((m) => m.role === 'waitress').length;
  const drinks = clamp(waitresses / Math.max(1, games.length / 5));
  const working = mean(games.map((b) => (b.status === 'ok' ? 1 : 0)), 0);
  const waiting = guests.length ? guests.filter((p) => p.state === 'queueing').length / guests.length : 0;
  const service = clamp(staffed * 0.45 + drinks * 0.25 + working * 0.3 - waiting * 0.8);

  const cams = s.buildings.filter((b) => b.kind === 'camera' && b.status === 'ok' && s.security.power[b.floor]).map((b) => ({ at: buildingCentre(b), reach: CAMERA_REACH + b.level * 1.5 }));
  const watched = mean(games.map((b) => {
    const at = buildingCentre(b);
    return cams.some((c) => c.at.floor === at.floor && Math.hypot(c.at.x - at.x, c.at.z - at.z) < c.reach) ? 1 : 0;
  }), 0);
  const guards = clamp(s.staff.filter((m) => m.role === 'guard' && m.hp > 0).length / Math.max(4, games.length / 3.5));
  const security = clamp(watched * 0.45 + guards * 0.3 + (1 - clamp(s.security.heat)) * 0.25);

  const parts: RatingPart[] = [
    { key: 'mood', name: 'Guest mood', score: mood, weight: 0.3, advice: fair < 0.6 ? 'Lower the house edge on your tightest tables.' : 'Comp drinks and shorten queues to lift moods.' },
    { key: 'prestige', name: 'Prestige', score: prestige, weight: 0.2, advice: 'Add or upgrade fountains, statues and chandeliers.' },
    { key: 'variety', name: 'Variety', score: variety, weight: 0.15, advice: kinds.size < VARIETY.length ? 'Build a kind of attraction you do not have yet.' : 'Upgrade one of each attraction to level 3.' },
    { key: 'service', name: 'Service', score: service, weight: 0.2, advice: staffed < 0.95 ? 'Hire dealers and cashiers for the empty posts.' : drinks < 1 ? 'Hire more cocktail waitresses.' : 'Hire technicians and add cashier cages.' },
    { key: 'security', name: 'Security', score: security, weight: 0.15, advice: watched < 0.9 ? 'Cover the remaining tables with cameras.' : 'Hire guards and catch cheats to bring heat down.' },
  ];
  const total = parts.reduce((n, p) => n + p.score * p.weight, 0);
  return { stars: 1 + 4 * clamp((total - NO_MARKS) / (FULL_MARKS - NO_MARKS)), parts };
}
