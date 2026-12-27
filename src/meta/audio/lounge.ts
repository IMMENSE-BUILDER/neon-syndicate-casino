import { Rng } from '../../core/rng';
import type { DayPhase } from '../../core/types';
import type { Mixer } from './mixer';

type Quality = 'maj9' | 'm9' | '13' | 'm7b5' | '7alt';
/** Rootless voicings in semitones above the root. */
const VOICING: Record<Quality, number[]> = {
  maj9: [4, 7, 11, 14], m9: [3, 7, 10, 14], 13: [4, 10, 14, 21], m7b5: [3, 6, 10, 15], '7alt': [4, 10, 13, 20],
};
const SCALE: Record<Quality, number[]> = {
  maj9: [0, 2, 4, 7, 9, 11], m9: [0, 2, 3, 5, 7, 10], 13: [0, 2, 4, 6, 9, 10], m7b5: [0, 3, 5, 6, 8, 10], '7alt': [0, 1, 3, 4, 8, 10],
};
type Chord = [root: number, quality: Quality];
/** Eight-bar forms; roots are MIDI notes near the bass register. */
const FORMS: Chord[][] = [
  [[38, 'm9'], [43, '13'], [36, 'maj9'], [45, '7alt'], [38, 'm9'], [43, '7alt'], [40, 'm9'], [45, '7alt']],
  [[41, 'maj9'], [40, 'm7b5'], [45, '7alt'], [38, 'm9'], [43, '13'], [36, 'm9'], [41, '13'], [46, 'maj9']],
  [[43, 'm9'], [36, '13'], [41, 'maj9'], [46, 'maj9'], [40, 'm7b5'], [45, '7alt'], [38, 'm9'], [38, 'm9']],
];

const STYLE: Record<DayPhase, { bpm: number; comp: number; melody: number; drums: number }> = {
  warmup: { bpm: 92, comp: 0.5, melody: 0.35, drums: 0.5 },
  golden: { bpm: 104, comp: 0.65, melody: 0.5, drums: 0.8 },
  peak: { bpm: 122, comp: 0.8, melody: 0.6, drums: 1 },
  highroller: { bpm: 78, comp: 0.45, melody: 0.45, drums: 0.4 },
};

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
const LOOKAHEAD = 0.25;

/** Generative trio: walking bass, electric piano, brushes, with a sparse vibraphone line. */
export class Lounge {
  phase: DayPhase = 'warmup';
  private rng = new Rng(20);
  private beat = 0;
  private next = 0;
  private form = FORMS[0];
  private lastBass = 38;
  private line = 74;
  private out: GainNode;

  constructor(private mix: Mixer) {
    this.out = mix.ctx.createGain();
    this.out.gain.value = 0.8;
    this.out.connect(mix.scene.music);
    mix.sendToRoom(this.out, 0.22);
  }

  /** Schedule every beat that starts before `until`; call often. */
  schedule(until = this.mix.ctx.currentTime + LOOKAHEAD): void {
    const now = this.mix.ctx.currentTime;
    if (this.next < now) this.next = now + 0.06;
    while (this.next < until) {
      const spb = 60 / STYLE[this.phase].bpm;
      this.playBeat(this.next, spb);
      this.next += spb;
      this.beat++;
    }
  }

  private playBeat(t: number, spb: number): void {
    const style = STYLE[this.phase];
    const { rng } = this;
    const inForm = this.beat % 32;
    if (inForm === 0 && this.beat > 0) this.form = rng.pick(FORMS);
    const bar = Math.floor(inForm / 4);
    const b = inForm % 4;
    const [root, quality] = this.form[bar];
    const [nextRoot] = this.form[(bar + 1) % 8];
    const swing = spb * 0.64;

    this.bass(t, this.walk(b, root, quality, nextRoot), spb);
    if (b === 0 || (b === 2 && rng.chance(style.comp * 0.5))) this.keys(t + (rng.chance(0.4) ? swing : 0), root, quality, spb * (b === 0 ? 2.2 : 1.2));
    if (rng.chance(style.melody * (bar % 4 === 3 ? 0.4 : 0.8))) {
      this.vibes(t + (rng.chance(0.5) ? swing : 0), root, quality, spb);
      if (rng.chance(0.4)) this.vibes(t + swing, root, quality, spb * 0.7);
    }
    this.brush(t, 0.05 * style.drums, 0.11);
    if (b % 2 === 1) { this.brush(t, 0.085 * style.drums, 0.2); this.brush(t + swing, 0.045 * style.drums, 0.07); }
  }

  private walk(b: number, root: number, quality: Quality, nextRoot: number): number {
    let n = root;
    if (b === 3) n = nextRoot + (this.rng.chance(0.5) ? 1 : -1);
    else if (b > 0) n = root + this.rng.pick(SCALE[quality].filter((x) => x !== 0));
    while (n - this.lastBass > 7) n -= 12;
    while (this.lastBass - n > 7) n += 12;
    if (n < 31) n += 12;
    if (n > 52) n -= 12;
    return (this.lastBass = n);
  }

  private note(type: OscillatorType, freq: number, t: number, length: number, level: number, attack: number, cutoff?: number): void {
    const { ctx } = this.mix;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    if (cutoff) {
      const f = ctx.createBiquadFilter();
      f.frequency.setValueAtTime(cutoff, t);
      f.frequency.exponentialRampToValueAtTime(cutoff * 0.4, t + length);
      o.connect(f).connect(g);
    } else o.connect(g);
    g.connect(this.out);
    o.start(t);
    o.stop(t + length + 0.03);
  }

  private bass(t: number, midi: number, spb: number): void {
    this.note('triangle', hz(midi), t, spb * 0.95, 0.34, 0.012, 700);
    this.note('sine', hz(midi), t, spb * 0.9, 0.22, 0.008);
  }

  /** Two-operator FM gives the bell-like tine of an electric piano. */
  private keys(t: number, root: number, quality: Quality, length: number): void {
    const { ctx } = this.mix;
    for (const step of VOICING[quality]) {
      const f = hz(root + 12 + step);
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const depth = ctx.createGain();
      const g = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f * 2;
      depth.gain.setValueAtTime(f * 0.9, t);
      depth.gain.exponentialRampToValueAtTime(f * 0.08, t + 0.5);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.055 + this.rng.next() * 0.02, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      mod.connect(depth).connect(car.frequency);
      car.connect(g).connect(this.out);
      car.start(t); mod.start(t);
      car.stop(t + length + 0.03); mod.stop(t + length + 0.03);
    }
  }

  private vibes(t: number, root: number, quality: Quality, spb: number): void {
    const tones = SCALE[quality].flatMap((s) => [root + 24 + s, root + 36 + s, root + 48 + s]).filter((n) => n >= 67 && n <= 88);
    const near = tones.filter((n) => n !== this.line && Math.abs(n - this.line) <= 5);
    this.line = this.rng.pick(near.length ? near : tones);
    this.note('sine', hz(this.line), t, spb * 2.4, 0.085, 0.006);
    this.note('sine', hz(this.line) * 3.98, t, spb * 0.5, 0.016, 0.004);
  }

  private brush(t: number, level: number, length: number): void {
    const { ctx, noise } = this.mix;
    const s = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    s.buffer = noise;
    f.type = 'highpass';
    f.frequency.value = 5200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, this.rng.next() * 2);
    s.stop(t + length + 0.02);
  }
}
