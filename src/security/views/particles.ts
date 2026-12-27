import * as THREE from 'three';

export interface Particle {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  /** Streak vector in metres; omitted for a round camera-facing puff. */
  ax?: number; ay?: number; az?: number;
  size: number; grow?: number;
  r: number; g: number; b: number; a?: number;
  life: number;
  gravity?: number; drag?: number;
}
type Live = Required<Particle> & { age: number };

const VERT = `
  attribute vec3 iPos; attribute vec3 iAxis; attribute float iSize; attribute vec4 iColor;
  varying vec2 p; varying vec4 c;
  void main() {
    p = position.xy; c = iColor;
    vec4 v = modelViewMatrix * vec4(iPos, 1.0);
    vec3 ax = (modelViewMatrix * vec4(iAxis, 0.0)).xyz;
    float l = length(ax.xy);
    if (l > 0.001) {
      vec2 d = ax.xy / l;
      v.xyz += ax * (position.x * 0.5) + vec3(-d.y, d.x, 0.0) * position.y * iSize;
    } else v.xy += position.xy * iSize;
    gl_Position = projectionMatrix * v;
  }`;
const FRAG = `
  varying vec2 p; varying vec4 c;
  void main() { float k = 1.0 - min(1.0, dot(p, p)); gl_FragColor = vec4(c.rgb, c.a * k * k); }`;

/** Fixed-size instanced pool of streaks and puffs. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private live: Live[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private attrs: Record<'iPos' | 'iAxis' | 'iSize' | 'iColor', THREE.InstancedBufferAttribute>;

  constructor(private max: number, additive: boolean) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const make = (n: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.attrs = { iPos: make(3), iAxis: make(3), iSize: make(1), iColor: make(4) };
    for (const [k, a] of Object.entries(this.attrs)) this.geo.setAttribute(k, a);
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 42 : 40;
  }

  add(p: Particle): void {
    if (this.live.length >= this.max) this.live.shift();
    this.live.push({ vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, grow: 0, a: 1, gravity: 0, drag: 0, ...p, age: 0 });
  }

  clear(): void { this.live.length = 0; }

  update(dt: number): void {
    const { iPos, iAxis, iSize, iColor } = this.attrs;
    let n = 0;
    for (const p of this.live) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k - p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.gravity && p.y < 0.03) { p.y = 0.03; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; }
      p.size += p.grow * dt;
      iPos.setXYZ(n, p.x, p.y, p.z);
      // Sparks stretch along their motion.
      if (p.gravity) iAxis.setXYZ(n, p.vx * 0.05, p.vy * 0.05, p.vz * 0.05); else iAxis.setXYZ(n, p.ax, p.ay, p.az);
      iSize.setX(n, p.size);
      iColor.setXYZW(n, p.r, p.g, p.b, p.a * (1 - p.age / p.life));
      this.live[n++] = p;
    }
    this.live.length = n;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }
}
