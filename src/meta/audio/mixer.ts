export type BusName = 'music' | 'ambience' | 'effects' | 'alarm';
export interface AudioSettings { master: number; music: number; ambience: number; effects: number; muted: boolean }
/** Brings each layer to a common loudness at default settings. */
const TRIM: Record<BusName, number> = { music: 2.6, ambience: 1.2, effects: 4.5, alarm: 1 };
export const DEFAULT_AUDIO: AudioSettings = { master: 0.8, music: 0.55, ambience: 0.6, effects: 0.8, muted: false };

const MAX_VOICES = 30;
/** Voices above this count are kept free for gunfire and alarms. */
const ORDINARY_VOICES = 22;

export interface VoiceOptions { bus?: BusName; gain?: number; pan?: number; wet?: number; urgent?: boolean; muffled?: boolean }
export interface Voice { out: AudioNode; at: number }

/** Owns the audio graph: buses, shared noise, room reverb, limiter and voice budget. */
export class Mixer {
  readonly noise: AudioBuffer;
  readonly buses: Record<BusName, GainNode>;
  /** Mix-side gain per bus, driven by floor, zoom and phase. */
  readonly scene: Record<BusName, GainNode>;
  readonly analyser: AnalyserNode;
  private master: GainNode;
  private reverb: ConvolverNode;
  private ends: number[] = [];

  constructor(readonly ctx: BaseAudioContext, settings: AudioSettings) {
    this.noise = this.makeNoise(3);
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    Object.assign(limiter.threshold, { value: -14 });
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.18;
    this.analyser = ctx.createAnalyser();
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = (i - 1024) / 1024; return Math.tanh(x * 1.6) * 0.92; });
    const intoCeiling = ctx.createGain();
    intoCeiling.gain.value = 0.62;
    this.master.connect(limiter).connect(intoCeiling).connect(ceiling).connect(this.analyser).connect(ctx.destination);

    const bus = (): GainNode => ctx.createGain();
    this.scene = { music: bus(), ambience: bus(), effects: bus(), alarm: bus() };
    this.buses = { music: bus(), ambience: bus(), effects: bus(), alarm: bus() };
    for (const k of Object.keys(this.buses) as BusName[]) this.scene[k].connect(this.buses[k]).connect(this.master);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeRoom(1.9);
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    this.reverb.connect(wet).connect(this.master);
    this.apply(settings, 0);
  }

  apply(s: AudioSettings, ramp = 0.05): void {
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number): void => { p.setTargetAtTime(v, t, Math.max(0.001, ramp)); };
    set(this.master.gain, s.muted ? 0 : s.master ** 1.5);
    set(this.buses.music.gain, TRIM.music * s.music ** 1.5);
    set(this.buses.ambience.gain, TRIM.ambience * s.ambience ** 1.5);
    set(this.buses.effects.gain, TRIM.effects * s.effects ** 1.5);
    set(this.buses.alarm.gain, TRIM.alarm * s.effects ** 1.5);
  }

  blend(bus: BusName, value: number, seconds = 0.4): void { this.scene[bus].gain.setTargetAtTime(value, this.ctx.currentTime, seconds); }

  get voices(): number {
    const t = this.ctx.currentTime;
    this.ends = this.ends.filter((e) => e > t);
    return this.ends.length;
  }

  /** Reserve a one-shot voice, or null when the budget is spent. */
  voice(seconds: number, o: VoiceOptions = {}): Voice | null {
    if (this.voices >= (o.urgent ? MAX_VOICES : ORDINARY_VOICES)) return null;
    const { ctx } = this;
    this.ends.push(ctx.currentTime + seconds);
    const gain = ctx.createGain();
    gain.gain.value = o.gain ?? 1;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, o.pan ?? 0));
    let tail: AudioNode = gain;
    if (o.muffled) {
      const lp = ctx.createBiquadFilter();
      lp.frequency.value = 420;
      gain.connect(lp);
      tail = lp;
    }
    tail.connect(pan).connect(this.scene[o.bus ?? 'effects']);
    const nodes = [gain, pan];
    if (o.wet) {
      const send = ctx.createGain();
      send.gain.value = o.wet;
      pan.connect(send).connect(this.reverb);
      nodes.push(send);
    }
    if (ctx instanceof AudioContext) setTimeout(() => nodes.forEach((n) => n.disconnect()), (seconds + 0.4) * 1000);
    return { out: gain, at: ctx.currentTime + 0.005 };
  }

  sendToRoom(node: AudioNode, amount: number): void {
    const g = this.ctx.createGain();
    g.gain.value = amount;
    node.connect(g).connect(this.reverb);
  }

  private makeNoise(seconds: number): AudioBuffer {
    const n = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  private makeRoom(seconds: number): AudioBuffer {
    const { sampleRate } = this.ctx;
    const n = Math.floor(sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, n, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const k = i / n;
        low += (Math.random() * 2 - 1 - low) * (0.55 - 0.45 * k);
        d[i] = low * (1 - k) ** 3.2 * (i < sampleRate * 0.012 ? i / (sampleRate * 0.012) : 1);
      }
    }
    return buf;
  }
}
