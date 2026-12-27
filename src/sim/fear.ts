import type { FloorId, Patron, PatronTier, Place } from '../core/types';
import { clamp01, type PatronMemory, type SimContext } from './context';
import { firstName, friends } from './guests';
import type { Patrons } from './patrons';
import { trait } from './profiles';

export type Shock = 'blast' | 'siren' | 'blackout' | 'arrest' | 'wronged';

const RUN = 3.3;
const COURAGE: Record<PatronTier, number> = { tourist: -0.12, regular: 0.08, whale: -0.04, cheater: 0.1 };
const nerve = (p: Patron): number => trait(p.look, 31) + COURAGE[p.tier];
const flat = (a: Place, b: Place): number => (a.floor === b.floor ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity);
/** Reach of the fright caused by an arrest, metres. */
const EARSHOT = 8;

/** How guests react to danger: startle, run, hide, then pick up where they were. */
export class Fear {
  constructor(private ctx: SimContext, private patrons: Patrons) {}

  wire(): void {
    const { bus } = this.ctx.game;
    bus.on('explosion', ({ at }) => this.spread('blast', (p) => p.floor !== at.floor));
    bus.on('lockdown', ({ active }) => { if (active) this.spread('siren', () => true); else this.relief('That siren finally stopped.'); });
    bus.on('power', ({ floor, on }) => { if (on) this.relief('The lights are back. Where were we?', floor); else this.spread('blackout', (p) => p.floor === floor); });
  }

  private spread(shock: Shock, who: (p: Patron) => boolean): void {
    for (const p of this.ctx.patrons.values()) {
      const m = this.ctx.pm.get(p.id);
      if (m && who(p)) m.shock = { kind: shock, t: this.ctx.rng.range(0.2, 2.8), who: '' };
    }
  }

  private relief(thought: string, floor?: FloorId): void {
    for (const p of this.ctx.patrons.values()) {
      const m = this.ctx.pm.get(p.id);
      if (!m || (floor && p.floor !== floor) || p.state === 'escorted' || p.state === 'gone') continue;
      m.shock = null;
      p.mood = clamp01(p.mood + 0.04);
      if (m.scare === 'none' && !m.reason) p.thought = thought;
    }
  }

  /** Security has just taken somebody by the arm. */
  arrest(p: Patron): void {
    for (const o of this.ctx.patrons.values()) {
      const m = this.ctx.pm.get(o.id);
      if (o === p || !m || flat(o, p) > EARSHOT) continue;
      m.shock = { kind: p.exposed ? 'arrest' : 'wronged', t: this.ctx.rng.range(0.3, 1.6), who: firstName(p.name) };
    }
  }

  /** Runs a frightened guest. False when they are free to carry on. */
  drive(p: Patron, m: PatronMemory, dt: number, tick: number): boolean {
    const { ctx } = this;
    if (m.scare === 'none') {
      if ((tick + p.id) % 6 === 0 && ctx.alarm.threat(p)) this.startle(p, m);
      else if (m.shock && (m.shock.t -= dt) <= 0) this.react(p, m);
      if (m.scare === 'none') return false;
    }
    m.t -= dt;
    if (m.scare === 'startled') {
      if (m.t <= 0 && ctx.budget > 0) this.bolt(p, m);
      return true;
    }
    if (m.scare === 'bolting') {
      p.pose = 'run';
      if (!ctx.game.nav.follow(p, RUN * (0.9 + 0.2 * trait(p.look, 1)), dt)) {
        if ((tick + p.id) % 15 === 0 && m.t <= 0 && ctx.budget > 0 && ctx.alarm.threat(p, 0.4)) this.bolt(p, m);
        return true;
      }
      if (p.state === 'leaving') {
        if (this.patrons.atExit(p, m)) this.patrons.remove(p); else this.hide(p, m);
        return true;
      }
      this.hide(p, m);
      return true;
    }
    if (p.path.length && !ctx.game.nav.follow(p, RUN, dt)) return true;
    p.pose = 'sneak';
    if ((tick + p.id) % 15 !== 0) return true;
    if (ctx.alarm.threat(p)) {
      const wait = m.t;
      const exposed = ctx.alarm.threat(p, 0.5) !== null;
      if (wait <= 0 && exposed && ctx.budget > 0) this.bolt(p, m);
      else if (!exposed) m.t = Math.max(m.t, 3 + 5 * (1 - nerve(p)));
    } else if (m.t <= 0 && !ctx.alarm.floorHazard(p.floor)) this.recover(p, m);
    return true;
  }

  private startle(p: Patron, m: PatronMemory): void {
    this.patrons.release(p);
    p.path = [];
    p.state = 'walking';
    p.pose = 'hit';
    p.excitement = 1;
    p.mood = clamp01(p.mood - 0.12 - 0.12 * (1 - nerve(p)));
    p.thought = p.tier === 'whale' ? 'Is that gunfire? Get me out of here!' : trait(p.look, 32) < 0.5 ? 'They have guns! Run!' : 'Was that a gunshot?';
    m.errand = 'flee';
    m.scare = 'startled';
    p.scared = 'running';
    m.shock = null;
    m.t = this.ctx.rng.range(0.15, 0.9);
  }

  private bolt(p: Patron, m: PatronMemory): void {
    const { ctx } = this;
    m.t = 4;
    m.scare = 'bolting';
    p.scared = 'running';
    const door = this.patrons.exitPlace(m);
    if (nerve(p) < 0.5 && (door.floor === p.floor || ctx.alarm.doorsClear()) && ctx.alarm.dash(p, door, 'public')) {
      m.refuge = null;
      if (!m.reason) this.patrons.gather(p);
      m.reason = 'angry';
      m.cashedOut = true;
      p.state = 'leaving';
      p.thought = 'Out! Everybody out!';
      return;
    }
    p.state = 'walking';
    const mate = friends(ctx, p).map((o) => ctx.pm.get(o.id)?.refuge).find((r) => r) ?? null;
    m.refuge = ctx.alarm.escape(p, 'public', mate);
    if (m.refuge) { p.thought = mate ? 'Stay together! Over here!' : 'Get away from the shooting!'; return; }
    this.hide(p, m);
    m.t = 1;
  }

  private hide(p: Patron, m: PatronMemory): void {
    m.scare = 'hiding';
    p.scared = 'hiding';
    m.t = 4 + 6 * (1 - nerve(p)) * (0.6 + 0.8 * this.ctx.rng.next());
    p.state = 'deciding';
    p.thought = trait(p.look, 33) < 0.5 ? 'Stay down. Do not move.' : 'Please let this be over.';
  }

  calm(p: Patron, m: PatronMemory): void {
    this.ctx.unclaim(p.id);
    this.ctx.alarm.leaveHideout(p.id);
    m.scare = 'none';
    m.refuge = null;
    delete p.scared;
  }

  /** Put a loaded guest back under cover, or on the run. */
  resume(p: Patron, m: PatronMemory): void {
    m.errand = 'flee';
    if (p.scared === 'hiding') { this.hide(p, m); return; }
    m.scare = 'startled';
    m.t = 0.1;
    p.state = 'walking';
  }

  private recover(p: Patron, m: PatronMemory): void {
    const { ctx } = this;
    this.calm(p, m);
    p.thirst = clamp01(p.thirst + 0.25);
    p.mood = Math.max(p.mood, 0.3 + 0.2 * nerve(p));
    m.leaveAt = Math.max(m.leaveAt, ctx.now + 40);
    if (m.reason || nerve(p) < 0.32) {
      this.patrons.leave(p, m, 'angry');
      p.thought = 'I am never coming back to this place.';
      return;
    }
    this.patrons.think(p, ctx.rng.range(0.5, 3));
    p.thought = 'I think it is over. I need a drink.';
  }

  /** Something alarming that is not an immediate danger. */
  private react(p: Patron, m: PatronMemory): void {
    const { kind, who } = m.shock!;
    m.shock = null;
    if (m.reason || p.state === 'arriving' || p.state === 'leaving') return;
    const n = nerve(p);
    const quit = (limit: number, thought: string): void => {
      if (n >= limit) return;
      this.patrons.leave(p, m, p.mood < 0.4 ? 'angry' : 'tired');
      p.thought = thought;
    };
    switch (kind) {
      case 'siren':
        p.mood = clamp01(p.mood - 0.05);
        p.excitement = clamp01(p.excitement + 0.15);
        p.thought = 'What is that siren for?';
        quit(0.2, 'Sirens? I am done for tonight.');
        return;
      case 'blast':
        p.mood = clamp01(p.mood - 0.06);
        p.excitement = clamp01(p.excitement + 0.25);
        p.thought = 'Did the floor just shake?';
        quit(0.14, 'That was no fireworks. I am leaving.');
        return;
      case 'blackout':
        p.mood = clamp01(p.mood - 0.04);
        p.thought = 'Did the lights just go out?';
        quit(0.12, 'I am not sitting in the dark.');
        return;
      case 'arrest':
        if (p.tier === 'cheater') {
          p.excitement = clamp01(p.excitement + 0.3);
          m.hot = 0;
          p.thought = 'Security is busy tonight.';
          quit(0.65, 'Suddenly I am not in the mood.');
          return;
        }
        p.mood = clamp01(p.mood + 0.03);
        p.excitement = clamp01(p.excitement + 0.15);
        p.thought = `${who} was cheating? Good riddance.`;
        return;
      case 'wronged':
        p.thought = `They threw ${who} out just for winning?`;
        quit(0.1, 'If winning gets you thrown out, I am leaving.');
    }
  }
}
