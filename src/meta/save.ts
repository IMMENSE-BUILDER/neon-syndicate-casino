import { CATALOG, isGame, STAFF } from '../core/catalog';
import { cellAt, PLANS, WINGS, worldToCell } from '../core/floors';
import { placementError } from '../core/grid';
import { DAY_END, DAY_START, emptyState, isIncome, SAVE_VERSION, staffSpawn } from '../core/state';
import { FLOORS, type Building, type FloorId, type GameState, type LedgerKey, type ScheduledEvent, type Staff } from '../core/types';
import { opsOf, type SecurityOps } from '../security/ops';
import { savedGuestBook, type GuestRecord } from '../sim/guests';
import { MILESTONES } from './milestones';

export const SAVE_KEY = 'neon-syndicate.save';
/** An unreadable save is kept here rather than lost to the next autosave. */
export const REJECTED_KEY = 'neon-syndicate.save.rejected';

type Raw = Record<string, unknown>;

/** Persistent part of the state: no patrons, intruders, alerts or running heist. */
export function snapshot(s: GameState): GameState {
  const carried = s.staff.reduce((n, m) => n + (m.role === 'courier' ? m.carrying : 0), 0);
  const ops = s.security.ops;
  const looted = s.intruders.reduce((n, i) => n + i.loot, 0) + (ops?.bags.reduce((n, b) => n + b.amount, 0) ?? 0);
  // Reloading cancels a running raid, so its due time must not carry over and start another at once.
  const raid = s.security.heist.stage !== 'none';
  const timers = { nextHeistAt: raid ? -1 : ops?.nextHeistAt ?? -1, lastRaidAt: raid ? s.time : ops?.lastRaidAt ?? null } as SecurityOps;
  const fromCage = ops?.heist?.target === 'cage';
  const toDrawers = fromCage ? Math.min(looted, ops.heist!.drawn) : 0;
  return {
    ...s,
    speed: s.speed || 1,
    patrons: [],
    guestBook: savedGuestBook(s),
    intruders: [],
    buildings: s.buildings.map((b) => ({ ...b, seats: b.seats.map(() => null), round: { phase: 'idle', t: 0, duration: 0, seed: 0, jackpot: false } })),
    staff: s.staff.map((m) => ({ ...m, path: [], targetId: null, carrying: 0, hp: 100, pose: 'idle', task: 'Reporting for duty' })),
    economy: { ...s.economy, cash: s.economy.cash + toDrawers, cageCash: s.economy.cageCash + carried + (fromCage ? looted - toDrawers : 0), vault: s.economy.vault + (fromCage ? 0 : looted) },
    security: {
      ...s.security, ops: timers, alerts: [], lockdown: false, lockdownCooldown: 0, rally: null,
      vaultDoor: { hp: s.security.vaultDoor.maxHp, maxHp: s.security.vaultDoor.maxHp, open: 0 },
      heist: { stage: 'none', crewId: s.security.heist.crewId, t: 0, stolen: 0, threat: s.security.heist.threat },
    },
  };
}

class Invalid extends Error {}
const fail = (what: string): never => { throw new Invalid(what); };
const obj = (v: unknown, what: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : fail(what));
const list = (v: unknown, what: string, max = 5000): unknown[] => (Array.isArray(v) && v.length <= max ? v : fail(what));
const num = (v: unknown, what: string, min = -1e15, max = 1e15): number => (typeof v === 'number' && v >= min && v <= max ? v : fail(what));
const int = (v: unknown, what: string, min = 0, max = 1e15): number => (Number.isInteger(num(v, what, min, max)) ? (v as number) : fail(what));
const bool = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : fail(what));
const text = (v: unknown, what: string): string => (typeof v === 'string' && v.length < 200 ? v : fail(what));
const one = <T extends string | number>(v: unknown, of: readonly T[], what: string): T => (of.includes(v as T) ? (v as T) : fail(what));

const LEDGER: LedgerKey[] = ['gaming', 'bar', 'tips', 'confiscation', 'event', 'sale', 'wages', 'upkeep', 'comps', 'construction', 'upgrades', 'hiring', 'repairs', 'theft', 'jackpots', 'interest'];
const ledger = (v: unknown): GameState['economy']['today'] => {
  const out: GameState['economy']['today'] = {};
  for (const [k, n] of Object.entries(obj(v, 'ledger'))) out[one(k, LEDGER, 'ledger key')] = num(n, 'ledger value');
  return out;
};

function readBuilding(v: unknown, s: GameState): Building {
  const r = obj(v, 'building');
  const kind = one(r.kind, Object.keys(CATALOG) as Building['kind'][], 'building kind');
  const def = CATALOG[kind];
  const st = obj(r.stats, 'building stats');
  const floor = one(r.floor, FLOORS, 'building floor');
  const [cx, cz, rot] = [int(r.cx, 'cx'), int(r.cz, 'cz'), one(r.rot, [0, 1, 2, 3] as const, 'rot')];
  const err = placementError(s, kind, floor, cx, cz, rot);
  if (err) fail(`building position: ${err}`);
  const level = one(r.level, [1, 2, 3] as const, 'level');
  const g = isGame(kind) ? def.game! : null;
  const crew = list(r.crew, 'crew', def.crew.length).map((c) => (c === null ? null : int(c, 'crew id')));
  return {
    id: int(r.id, 'building id', 1), kind, floor, cx, cz, rot, level,
    status: one(r.status, ['ok', 'jammed', 'unpowered', 'sabotaged'] as const, 'status'),
    minBet: g ? num(r.minBet, 'min bet', 1, g.betCap) : 0,
    maxBet: g ? num(r.maxBet, 'max bet', num(r.minBet, 'min bet'), g.betCap * level) : 0,
    houseEdge: g ? num(r.houseEdge, 'edge', g.edgeRange[0], g.edgeRange[1]) : 0,
    compDrinks: bool(r.compDrinks, 'comp drinks'),
    seats: def.seats.map(() => null),
    crew: def.crew.map((_, i) => crew[i] ?? null),
    round: { phase: 'idle', t: 0, duration: 0, seed: 0, jackpot: false },
    condition: num(r.condition, 'condition', 0, 1),
    stats: { wagered: num(st.wagered, 'wagered'), won: num(st.won, 'won'), revenuePerMin: num(st.revenuePerMin, 'revenue'), patronsServed: num(st.patronsServed, 'served') },
  };
}

function readStaff(v: unknown): Staff {
  const r = obj(v, 'staff');
  const role = one(r.role, Object.keys(STAFF) as Staff['role'][], 'role');
  const floor = one(r.floor, FLOORS, 'staff floor');
  const p = PLANS[floor];
  let at = { floor, x: num(r.x, 'x', -p.w, p.w), z: num(r.z, 'z', -p.d, p.d) };
  const c = worldToCell(floor, at.x, at.z);
  if (['wall', 'void'].includes(cellAt(floor, c.cx, c.cz))) at = staffSpawn();
  return {
    id: int(r.id, 'staff id', 1), type: 'staff', role, name: text(r.name, 'name'), ...at,
    heading: num(r.heading, 'heading'), pose: 'idle', look: num(r.look, 'look'), path: [],
    skill: num(r.skill, 'skill', 0, 1), energy: num(r.energy, 'energy', 0, 1), wagePerHour: num(r.wagePerHour, 'wage', 0, 1e6),
    postId: r.postId === null ? null : int(r.postId, 'post'), task: 'Reporting for duty', targetId: null, carrying: 0, hp: 100,
    controller: role === 'guard' ? 'security' : 'sim',
  };
}

function readGuest(v: unknown): GuestRecord {
  const r = obj(v, 'guest');
  return {
    name: text(r.name, 'guest name'), look: num(r.look, 'guest look'), tier: one(r.tier, ['regular', 'whale'] as const, 'guest tier'),
    visits: int(r.visits, 'guest visits', 1), favourite: r.favourite === null ? null : one(r.favourite, ['slots', 'blackjack', 'roulette', 'poker', 'baccarat'] as const, 'guest favourite'),
    mood: num(r.mood, 'guest mood', 0, 1), back: num(r.back, 'guest return'),
  };
}

/** Rebuilds state field by field from known-good values, or throws with the first problem. */
export function parseSave(json: string): GameState {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return fail('not valid JSON'); }
  const r = obj(parsed, 'save');
  if (r.version !== SAVE_VERSION) fail(`version ${String(r.version)}`);
  const s = emptyState(num(r.seed, 'seed'));
  s.time = num(r.time, 'time', 0);
  s.day = int(r.day, 'day', 1);
  s.minute = num(r.minute, 'minute', DAY_START, DAY_END);
  s.speed = one(r.speed, [0, 1, 2, 3] as const, 'speed') || 1;
  s.wings = [...new Set(list(r.wings, 'wings').map((w) => one(w as string, WINGS.map((x) => x.id), 'wing')))];

  for (const b of list(r.buildings, 'buildings')) s.buildings.push(readBuilding(b, s));
  s.staff = list(r.staff, 'staff').map(readStaff);
  const ids = [...s.buildings, ...s.staff].map((x) => x.id);
  if (new Set(ids).size !== ids.length) fail('duplicate ids');
  for (const m of s.staff) if (m.postId !== null && !s.buildings.some((b) => b.id === m.postId)) m.postId = null;
  const posted = new Set<number>();
  for (const b of s.buildings) b.crew = b.crew.map((id, i) => {
    const m = s.staff.find((x) => x.id === id);
    if (!m || m.role !== CATALOG[b.kind].crew[i].role || posted.has(m.id)) return null;
    posted.add(m.id);
    return m.id;
  });

  const e = obj(r.economy, 'economy');
  Object.assign(s.economy, {
    cash: num(e.cash, 'cash'), cageCash: num(e.cageCash, 'cage cash', 0), vault: num(e.vault, 'vault', 0),
    stars: num(e.stars, 'stars', 1, 5), netPerMin: num(e.netPerMin, 'net'), loan: num(e.loan, 'loan', 0), overdraft: num(e.overdraft, 'overdraft', 0),
    today: ledger(e.today),
    milestones: list(e.milestones, 'milestones').map((m) => text(m, 'milestone')).filter((m) => MILESTONES.some((x) => x.id === m)),
    history: list(e.history, 'history', 30).map((d) => {
      const x = obj(d, 'day report');
      const l = ledger(x.ledger);
      let income = 0;
      let expense = 0;
      for (const [k, v] of Object.entries(l) as [LedgerKey, number][]) if (isIncome(k)) income += v; else expense += v;
      return { day: int(x.day, 'report day', 1), income, expense, net: income - expense, stars: num(x.stars, 'report stars', 1, 5), patrons: num(x.patrons, 'report patrons', 0), ledger: l };
    }),
  });

  const q = obj(r.security, 'security');
  const power = obj(q.power, 'power');
  const up = obj(q.vaultUpgrades, 'vault upgrades');
  const lv = (k: string): 0 | 1 | 2 | 3 => one(up[k], [0, 1, 2, 3] as const, `upgrade ${k}`);
  const maxHp = num(obj(q.vaultDoor, 'vault door').maxHp, 'door hp', 1, 1e6);
  // A generator restart in progress is not saved, so its floors load with power back.
  const lit = (f: FloorId): boolean => bool(power[f], 'power') || lv('generator') > 0;
  Object.assign(s.security, {
    power: { B1: lit('B1'), '1F': lit('1F'), '2F': lit('2F') },
    vaultDoor: { hp: maxHp, maxHp, open: 0 },
    heat: num(q.heat, 'heat', 0, 1), confiscated: num(q.confiscated, 'confiscated', 0),
    vaultUpgrades: { blastDoors: lv('blastDoors'), lasers: lv('lasers'), generator: lv('generator'), racks: lv('racks') },
  });
  const h = obj(q.heist, 'heist');
  s.security.heist.threat = num(h.threat, 'threat');
  s.security.heist.crewId = num(h.crewId, 'crew id');

  if (q.ops !== undefined) {
    const o = obj(q.ops, 'security timers');
    Object.assign(opsOf(s), { nextHeistAt: num(o.nextHeistAt, 'next raid', -1), lastRaidAt: o.lastRaidAt === null ? null : num(o.lastRaidAt, 'last raid', 0) });
  }

  s.events = list(r.events, 'events', 50).map((v): ScheduledEvent => {
    const x = obj(v, 'event');
    return {
      id: int(x.id, 'event id', 1), kind: one(x.kind, ['whaleBus', 'pokerNight', 'powerSurge', 'tipOff'] as const, 'event kind'),
      startsAt: num(x.startsAt, 'event start'), endsAt: num(x.endsAt, 'event end'), state: one(x.state, ['scheduled', 'active', 'done'] as const, 'event state'),
    };
  });
  if (r.guestBook !== undefined) s.guestBook = list(r.guestBook, 'guest book', 200).map(readGuest);
  const t = obj(r.totals, 'totals');
  for (const k of Object.keys(s.totals) as (keyof GameState['totals'])[]) s.totals[k] = num(t[k] ?? 0, k, 0);
  s.nextId = Math.max(int(r.nextId, 'next id', 1), ...ids.map((i) => i + 1), ...s.events.map((x) => x.id + 1));
  return s;
}

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export const writeSave = (s: GameState): boolean => {
  const store = storage();
  if (!store) return false;
  try { store.setItem(SAVE_KEY, JSON.stringify(snapshot(s))); return true; } catch { return false; }
};
export const clearSave = (): void => { try { storage()?.removeItem(SAVE_KEY); } catch { /* storage blocked: nothing to clear */ } };

let problem: string | null = null;
let kept = false;
/** Whether a copy of the refused save could be stored. */
export const rejectedKept = (): boolean => kept;
/** Why the last load was refused, if it was. */
export const loadProblem = (): string | null => problem;

export function loadSave(): GameState | null {
  problem = null;
  let json: string | null = null;
  try { json = storage()?.getItem(SAVE_KEY) ?? null; } catch { return null; }
  if (json === null) return null;
  try {
    return parseSave(json);
  } catch (e) {
    problem = e instanceof Invalid ? e.message : 'unreadable data';
    // Free the original first: storage may not have room for both copies.
    clearSave();
    try { storage()?.setItem(REJECTED_KEY, json); kept = true; } catch { kept = false; }
    return null;
  }
}
