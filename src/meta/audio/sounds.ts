import type { Mixer, Voice, VoiceOptions } from './mixer';

type Shape = OscillatorType;

/** One-shot synthesised effects. Each returns false when the voice budget is spent. */
export class Sounds {
  constructor(private mix: Mixer) {}

  private tone(v: Voice, freq: number, start: number, length: number, level: number, type: Shape = 'sine', to?: number): void {
    const { ctx } = this.mix;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = v.at + start;
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.006, length * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(v.out);
    o.start(t);
    o.stop(t + length + 0.02);
  }

  private hiss(v: Voice, start: number, length: number, level: number, freq: number, q = 1, type: BiquadFilterType = 'bandpass', to?: number): void {
    const { ctx, noise } = this.mix;
    const s = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const t = v.at + start;
    s.buffer = noise;
    s.loop = true;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.004, length * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    s.connect(f).connect(g).connect(v.out);
    s.start(t, Math.random() * 2);
    s.stop(t + length + 0.02);
  }

  private make(seconds: number, o: VoiceOptions, build: (v: Voice) => void): boolean {
    const v = this.mix.voice(seconds, o);
    if (!v) return false;
    build(v);
    return true;
  }

  /** Soft major arpeggio; reels stopping under a win tone. */
  slotChime(o: VoiceOptions): boolean {
    const root = [523.25, 587.33, 659.25, 783.99][Math.floor(Math.random() * 4)];
    return this.make(0.9, { wet: 0.25, ...o }, (v) => {
      [1, 1.25, 1.5, 2].forEach((r, i) => {
        this.tone(v, root * r, i * 0.075, 0.38, 0.11, 'triangle');
        this.tone(v, root * r * 2.01, i * 0.075, 0.16, 0.03);
      });
    });
  }

  reelStops(o: VoiceOptions): boolean {
    return this.make(0.6, o, (v) => {
      for (let i = 0; i < 3; i++) { this.tone(v, 150, i * 0.17, 0.07, 0.22, 'square', 80); this.hiss(v, i * 0.17, 0.03, 0.18, 2600, 2); }
    });
  }

  jackpot(o: VoiceOptions): boolean {
    return this.make(3, { wet: 0.4, urgent: true, ...o }, (v) => {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5, 1568];
      notes.forEach((n, i) => { this.tone(v, n, i * 0.1, 0.5, 0.15, 'triangle'); this.tone(v, n * 2, i * 0.1, 0.3, 0.05); });
      for (let i = 0; i < 26; i++) this.tone(v, 2100 + Math.random() * 1700, 0.8 + i * 0.07 + Math.random() * 0.03, 0.12, 0.05);
      this.hiss(v, 0, 0.8, 0.05, 6000, 0.7, 'highpass');
    });
  }

  chips(o: VoiceOptions, count = 5): boolean {
    return this.make(count * 0.05 + 0.15, { wet: 0.1, ...o }, (v) => {
      for (let i = 0; i < count; i++) {
        const t = i * 0.045 + Math.random() * 0.018;
        const f = 3100 + Math.random() * 1500;
        this.tone(v, f, t, 0.045, 0.1);
        this.tone(v, f * 1.51, t, 0.028, 0.06);
        this.hiss(v, t, 0.015, 0.12, 5200, 1.5);
      }
    });
  }

  cards(o: VoiceOptions, count = 4): boolean {
    return this.make(count * 0.13 + 0.1, o, (v) => {
      for (let i = 0; i < count; i++) this.hiss(v, i * 0.13 + Math.random() * 0.02, 0.075, 0.24, 2400 + Math.random() * 900, 0.8, 'bandpass', 5600);
    });
  }

  /** Ball rolling on the rim, slowing, then rattling into a pocket. */
  roulette(o: VoiceOptions, seconds: number): boolean {
    const length = Math.max(2, Math.min(9, seconds));
    return this.make(length + 0.5, { wet: 0.15, ...o }, (v) => {
      this.hiss(v, 0, length * 0.92, 0.12, 1900, 3.5, 'bandpass', 700);
      let t = 0;
      let gap = 0.07;
      while (t < length * 0.72) { this.hiss(v, t, 0.02, 0.09, 1500, 4); t += gap; gap *= 1.045; }
      for (let i = 0; i < 9; i++) { this.tone(v, 1100 + Math.random() * 900, t, 0.04, 0.12, 'triangle'); t += 0.05 + Math.random() * 0.09 + i * 0.012; }
    });
  }

  glass(o: VoiceOptions): boolean {
    return this.make(0.5, { wet: 0.25, ...o }, (v) => { this.tone(v, 2637, 0, 0.32, 0.07); this.tone(v, 3951, 0.012, 0.24, 0.04); this.tone(v, 2793, 0.07, 0.3, 0.04); });
  }

  place(o: VoiceOptions = {}): boolean {
    return this.make(0.5, { wet: 0.2, ...o }, (v) => {
      this.tone(v, 130, 0, 0.18, 0.5, 'sine', 48);
      this.hiss(v, 0, 0.09, 0.3, 900, 0.8);
      this.tone(v, 880, 0.08, 0.28, 0.07, 'triangle');
      this.tone(v, 1318.5, 0.15, 0.3, 0.06, 'triangle');
    });
  }

  upgrade(o: VoiceOptions = {}): boolean {
    return this.make(1.1, { wet: 0.4, ...o }, (v) => [440, 554.4, 659.3, 880, 1108.7].forEach((f, i) => this.tone(v, f, i * 0.07, 0.55, 0.1, 'triangle')));
  }

  sell(o: VoiceOptions = {}): boolean {
    return this.make(0.7, { wet: 0.2, ...o }, (v) => {
      this.hiss(v, 0, 0.05, 0.3, 1800, 1);
      this.tone(v, 1975, 0.07, 0.4, 0.1);
      this.tone(v, 2637, 0.12, 0.45, 0.1);
    });
  }

  denied(): boolean { return this.make(0.3, {}, (v) => { this.tone(v, 180, 0, 0.09, 0.16, 'square'); this.tone(v, 140, 0.11, 0.14, 0.16, 'square'); }); }
  tick(): boolean { return this.make(0.06, { gain: 0.6 }, (v) => { this.tone(v, 1500, 0, 0.03, 0.2, 'triangle'); this.hiss(v, 0, 0.012, 0.09, 4000, 1); }); }

  notice(kind: 'good' | 'warn' | 'danger'): boolean {
    const notes = { good: [659.3, 987.8], warn: [587.3, 466.2], danger: [440, 440, 440] }[kind];
    return this.make(0.8, { wet: 0.25, urgent: kind === 'danger' }, (v) => notes.forEach((f, i) => this.tone(v, f, i * 0.13, 0.3, 0.11, 'triangle')));
  }

  /** One roll of the armoured cart: wheel rumble, rattle and a footfall. */
  cartStep(o: VoiceOptions): boolean {
    return this.make(0.45, { wet: 0.1, ...o }, (v) => {
      this.hiss(v, 0, 0.4, 0.2, 170, 0.8);
      this.tone(v, 90, 0.02, 0.08, 0.28, 'sine', 55);
      for (let i = 0; i < 3; i++) this.hiss(v, 0.05 + i * 0.1 + Math.random() * 0.04, 0.03, 0.07, 3300, 5);
    });
  }

  cashDrop(o: VoiceOptions): boolean {
    return this.make(0.9, { wet: 0.35, ...o }, (v) => { this.tone(v, 75, 0, 0.3, 0.5, 'sine', 40); this.hiss(v, 0, 0.22, 0.24, 500, 0.7); this.hiss(v, 0.22, 0.35, 0.06, 4200, 1); });
  }

  gunshot(o: VoiceOptions): boolean {
    return this.make(0.7, { wet: 0.55, urgent: true, ...o }, (v) => {
      this.hiss(v, 0, 0.06, 1.6, 3200, 0.4, 'lowpass');
      this.hiss(v, 0, 0.35, 0.8, 1500, 0.5, 'lowpass', 180);
      this.tone(v, 170, 0, 0.12, 0.7, 'sine', 45);
    });
  }

  explosion(o: VoiceOptions): boolean {
    return this.make(2.2, { wet: 0.8, urgent: true, ...o }, (v) => {
      this.hiss(v, 0, 1.6, 0.6, 1600, 0.4, 'lowpass', 60);
      this.tone(v, 95, 0, 0.9, 0.45, 'sine', 28);
    });
  }

  powerDown(o: VoiceOptions = {}): boolean { return this.make(1.6, { wet: 0.4, urgent: true, ...o }, (v) => { this.tone(v, 220, 0, 1.3, 0.2, 'sawtooth', 30); this.hiss(v, 0, 0.12, 0.4, 3000, 0.6); }); }
  powerUp(o: VoiceOptions = {}): boolean { return this.make(1.1, { wet: 0.3, ...o }, (v) => { this.tone(v, 55, 0, 0.9, 0.22, 'sawtooth', 220); this.tone(v, 880, 0.8, 0.25, 0.08); }); }
}
