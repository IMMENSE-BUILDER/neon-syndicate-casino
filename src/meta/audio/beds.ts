import type { Mixer } from './mixer';

/** Continuous layers: crowd babble, room hum for B1, and the lockdown siren. */
export class Beds {
  private crowd: GainNode;
  private hum: GainNode;
  private siren: GainNode;

  constructor(private mix: Mixer) {
    const { ctx } = mix;
    this.crowd = this.gain(mix.scene.ambience);
    const babble = ctx.createBufferSource();
    babble.buffer = this.babble(9);
    babble.loop = true;
    babble.connect(this.crowd);
    babble.start();

    this.hum = this.gain(mix.scene.ambience);
    for (const [f, level] of [[50, 0.3], [100, 0.12], [151, 0.05]]) {
      const o = ctx.createOscillator();
      const g = this.gain(this.hum);
      g.gain.value = level;
      o.frequency.value = f;
      o.connect(g);
      o.start();
    }
    const air = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = this.gain(this.hum);
    air.buffer = mix.noise;
    air.loop = true;
    f.type = 'lowpass';
    f.frequency.value = 320;
    g.gain.value = 0.14;
    air.connect(f).connect(g);
    air.start();

    this.siren = this.gain(mix.scene.alarm);
    const tone = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const sweep = ctx.createOscillator();
    const depth = ctx.createGain();
    tone.type = 'sawtooth';
    tone.frequency.value = 560;
    sweep.type = 'triangle';
    sweep.frequency.value = 0.55;
    depth.gain.value = 170;
    lp.frequency.value = 1300;
    sweep.connect(depth).connect(tone.frequency);
    tone.connect(lp).connect(this.siren);
    tone.start();
    sweep.start();
  }

  set(crowd: number, hum: number, siren: number): void {
    const t = this.mix.ctx.currentTime;
    this.crowd.gain.setTargetAtTime(crowd, t, 0.6);
    this.hum.gain.setTargetAtTime(hum, t, 0.5);
    this.siren.gain.setTargetAtTime(siren, t, 0.25);
  }

  private gain(to: AudioNode): GainNode {
    const g = this.mix.ctx.createGain();
    g.gain.value = 0;
    g.connect(to);
    return g;
  }

  /** Many overlapping voices: glottal pulses through moving vowel resonances, gated into syllables. */
  private babble(seconds: number): AudioBuffer {
    const { ctx } = this.mix;
    const rate = ctx.sampleRate;
    const n = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, n, rate);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    for (let v = 0; v < 22; v++) {
      const pitch = 95 + Math.random() * 130;
      const pan = Math.random();
      let t = -Math.random() * 0.4;
      while (t < seconds) {
        const len = 0.09 + Math.random() * 0.17;
        const f0 = pitch * (0.88 + Math.random() * 0.26);
        const f1 = 280 + Math.random() * 480;
        const f2 = 850 + Math.random() * 1200;
        const amp = 0.25 + Math.random() * 0.75;
        const a = Math.max(0, Math.floor(t * rate));
        const b = Math.floor((t + len) * rate);
        const r1 = this.resonator(f1, 90, rate);
        const r2 = this.resonator(f2, 140, rate);
        let ph = 0;
        for (let i = a; i < b; i++) {
          const k = (i - t * rate) / (len * rate);
          ph += f0 / rate;
          let src = (Math.random() - 0.5) * 0.12;
          if (ph >= 1) { ph -= 1; src += 1; }
          const y = (r1(src) + r2(src) * 0.45) * Math.sin(Math.PI * Math.min(1, Math.max(0, k))) * amp;
          const at = i % n;
          L[at] += y * (1 - pan);
          R[at] += y * pan;
        }
        t += len + (Math.random() < 0.16 ? 0.3 + Math.random() * 0.9 : 0.015);
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const fade = Math.floor(rate * 0.05);
    for (let i = 0; i < n; i++) {
      const k = Math.min(1, i / fade, (n - i) / fade) / peak;
      L[i] *= k;
      R[i] *= k;
    }
    return buf;
  }

  private resonator(freq: number, width: number, rate: number): (x: number) => number {
    const r = Math.exp((-Math.PI * width) / rate);
    const c = 2 * r * Math.cos((2 * Math.PI * freq) / rate);
    let y1 = 0;
    let y2 = 0;
    return (x) => { const y = x + c * y1 - r * r * y2; y2 = y1; y1 = y; return y; };
  }
}
