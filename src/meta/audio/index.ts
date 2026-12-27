import type { Game } from '../../core/game';
import { buildingCentre } from '../../core/grid';
import type { Building, FloorId, Place } from '../../core/types';
import { Beds } from './beds';
import { Lounge } from './lounge';
import { type AudioSettings, Mixer, type VoiceOptions } from './mixer';
import { Sounds } from './sounds';

export { DEFAULT_AUDIO, type AudioSettings } from './mixer';

/** What the listener needs from the camera. */
export interface Ear { target: { x: number; z: number }; yaw: number; size: number }

const CART_STEP_SECONDS = 0.52;

/** Turns game events and camera position into sound. Silent until `unlock` runs inside a user gesture. */
export class CasinoAudio {
  private live: { ctx: AudioContext; mix: Mixer; sfx: Sounds; beds: Beds; lounge: Lounge } | null = null;
  private lastPlayed = new Map<string, number>();
  private sinceMix = 0;
  private chimeIn = 0;
  private cart = 0;
  private clock = 0;

  constructor(private game: Game, private ear: Ear, private settings: AudioSettings) { this.listen(); }

  get running(): boolean { return this.live?.ctx.state === 'running'; }

  /** For tests: live voice count and output level. */
  meter(): { voices: number; peak: number } {
    if (!this.live) return { voices: 0, peak: 0 };
    const d = new Float32Array(this.live.mix.analyser.fftSize);
    this.live.mix.analyser.getFloatTimeDomainData(d);
    return { voices: this.live.mix.voices, peak: d.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
  }

  unlock(): void {
    if (this.live) { if (!document.hidden && this.live.ctx.state === 'suspended') void this.live.ctx.resume(); return; }
    if (typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const mix = new Mixer(ctx, this.settings);
    this.live = { ctx, mix, sfx: new Sounds(mix), beds: new Beds(mix), lounge: new Lounge(mix) };
    document.addEventListener('visibilitychange', () => { void (document.hidden ? ctx.suspend() : ctx.resume()); });
    void ctx.resume();
  }

  configure(s: AudioSettings): void { this.settings = s; this.live?.mix.apply(s); }

  /** Interface sounds. */
  click(): void { this.play('ui', 0.03, (s) => s.tick()); }

  private play(key: string, gap: number, fn: (s: Sounds) => boolean): void {
    if (!this.running || !this.live || this.settings.muted) return;
    if (this.clock - (this.lastPlayed.get(key) ?? -9) < gap) return;
    if (fn(this.live.sfx)) this.lastPlayed.set(key, this.clock);
  }

  /** Null when the source is inaudible. `loud` sounds carry between floors, muffled. */
  private hear(at: Place, loud = false): VoiceOptions | null {
    const here = at.floor === this.game.ui.floor;
    if (!here && !loud) return null;
    if (!here) return { gain: 0.28, muffled: true };
    const { target, yaw, size } = this.ear;
    const dx = at.x - target.x;
    const dz = at.z - target.z;
    const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const gain = Math.max(0.35, Math.min(1.25, 22 / size)) / (1 + (Math.hypot(dx, dz) / (size * 0.6)) ** 2);
    return gain < 0.04 ? null : { gain, pan: (side / size) * 0.8 };
  }

  private at(key: string, gap: number, place: Place, fn: (s: Sounds, o: VoiceOptions) => boolean, loud = false): void {
    const o = this.hear(place, loud);
    if (o) this.play(key, gap, (s) => fn(s, o));
  }

  private listen(): void {
    const { bus, state } = this.game;
    const where = (b: Building): Place => buildingCentre(b);
    bus.on('buildingPlaced', ({ building }) => this.at('place', 0.05, where(building), (s, o) => s.place(o)));
    bus.on('buildingUpgraded', ({ building }) => this.at('upgrade', 0.05, where(building), (s, o) => s.upgrade(o)));
    bus.on('buildingRemoved', ({ building }) => this.at('sell', 0.05, where(building), (s, o) => s.sell(o)));
    bus.on('vaultUpgraded', () => this.play('upgrade', 0.05, (s) => s.upgrade()));
    bus.on('wingUnlocked', () => this.play('upgrade', 0.05, (s) => s.upgrade()));
    bus.on('staffHired', () => this.play('hire', 0.1, (s) => s.notice('good')));
    bus.on('placeRejected', () => this.play('denied', 0.2, (s) => s.denied()));
    bus.on('roundStart', ({ building: b }) => {
      if (b.kind === 'roulette') this.at(`roulette${b.id}`, 2, where(b), (s, o) => s.roulette(o, (b.round.duration || 6) * 0.75 / Math.max(1, state.speed)));
      else if (b.kind !== 'slots') this.at('cards', 0.35, where(b), (s, o) => s.cards(o));
    });
    bus.on('roundEnd', ({ building: b, houseNet }) => {
      if (b.kind === 'slots') this.at('reels', 0.25, where(b), (s, o) => (houseNet < 0 ? s.slotChime(o) : s.reelStops({ ...o, gain: (o.gain ?? 1) * 0.5 })));
      else this.at('chips', 0.3, where(b), (s, o) => s.chips(o, houseNet < 0 ? 8 : 4));
    });
    bus.on('jackpot', ({ building }) => this.at('jackpot', 0.6, where(building), (s, o) => s.jackpot(o), true));
    bus.on('drinkServed', ({ patron }) => this.at('glass', 0.5, patron, (s, o) => s.glass(o)));
    bus.on('vaultDeposit', () => { if (this.game.ui.floor === 'B1') this.play('deposit', 0.5, (s) => s.cashDrop({})); });
    bus.on('cctvAlert', () => this.play('alert', 1, (s) => s.notice('warn')));
    bus.on('cheaterCaught', () => this.play('caught', 0.5, (s) => s.notice('good')));
    bus.on('shot', ({ from }) => this.at('shot', 0.045, from, (s, o) => s.gunshot(o), true));
    bus.on('explosion', ({ at }) => this.at('boom', 0.1, at, (s, o) => s.explosion(o), true));
    bus.on('power', ({ floor, on }) => { if (floor === this.game.ui.floor) this.play('power', 0.3, (s) => (on ? s.powerUp() : s.powerDown())); });
    bus.on('heistStage', ({ stage }) => { if (stage === 'breach') this.play('breach', 1, (s) => s.notice('danger')); });
    bus.on('notify', ({ severity }) => { if (severity !== 'info') this.play('notice', 0.8, (s) => s.notice(severity)); });
  }

  update(dt: number, simDt: number): void {
    this.clock += dt;
    if (!this.live || !this.running) return;
    this.live.lounge.phase = this.game.phase();
    this.live.lounge.schedule();
    this.sinceMix += dt;
    if (this.sinceMix > 0.25) { this.sinceMix = 0; this.remix(); }
    if (simDt <= 0) return;
    this.slotFloor(dt);
    this.carts(dt);
  }

  /** Balance the layers for the current floor, zoom, time and trouble. */
  private remix(): void {
    const { mix, beds } = this.live!;
    const { state, ui } = this.game;
    const floor: FloorId = ui.floor;
    const near = Math.max(0, Math.min(1, (40 - this.ear.size) / 30));
    const guests = state.patrons.reduce((n, p) => n + (p.floor === floor ? 1 : 0), 0);
    const crisis = ['breach', 'looting', 'escape'].includes(state.security.heist.stage);
    const paused = state.speed === 0;
    const dark = !state.security.power[floor];
    const crowd = floor === 'B1' ? 0 : Math.min(1, Math.sqrt(guests / 70)) * (0.22 + near * 0.3) * (floor === '2F' ? 0.6 : 1);
    beds.set(paused ? crowd * 0.35 : crowd, (floor === 'B1' ? 0.28 : 0.03) * (dark ? 0.2 : 1), !paused && (state.security.lockdown || crisis) ? (floor === 'B1' ? 0.055 : 0.03) : 0);
    const room = floor === 'B1' ? 0.16 : floor === '2F' ? 0.75 : 0.55;
    const phase = this.game.phase() === 'highroller' ? 1.15 : this.game.phase() === 'peak' ? 0.85 : 1;
    mix.blend('music', room * phase * (crisis ? 0.25 : 1) * (dark ? 0.15 : 1));
    mix.blend('effects', paused ? 0.7 : 1);
  }

  /** Attract-mode sparkle from occupied slot banks near the camera. */
  private slotFloor(dt: number): void {
    this.chimeIn -= dt;
    if (this.chimeIn > 0) return;
    this.chimeIn = 0.8 + Math.random() * 2.2;
    const { state, ui } = this.game;
    const busy = state.buildings.filter((b) => b.kind === 'slots' && b.floor === ui.floor && b.status === 'ok' && b.seats.some((x) => x !== null));
    if (!busy.length || !state.security.power[ui.floor]) return;
    const b = busy[Math.floor(Math.random() * busy.length)];
    this.at('sparkle', 0.5, buildingCentre(b), (s, o) => s.slotChime({ ...o, gain: (o.gain ?? 1) * 0.6 }));
  }

  private carts(dt: number): void {
    this.cart -= dt;
    if (this.cart > 0) return;
    this.cart = CART_STEP_SECONDS / Math.max(1, this.game.state.speed);
    const c = this.game.state.staff.find((m) => m.floor === this.game.ui.floor && (m.pose === 'pushCart' || (m.role === 'courier' && m.carrying > 0 && m.path.length > 0)));
    if (c) this.at('cart', 0.15, c, (s, o) => s.cartStep(o));
  }
}
