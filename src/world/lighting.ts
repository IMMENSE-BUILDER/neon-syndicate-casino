import * as THREE from 'three';
import type { Game } from '../core/game';
import type { DayPhase, FloorId } from '../core/types';
import type { CameraRig } from '../engine/cameraRig';
import type { Stage } from '../engine/stage';
import type { Materials } from './material';
import { NO_REFLECT } from './shellMain';

interface Mood { key: number; keyColor: THREE.Color; sky: THREE.Color; ground: THREE.Color; ambient: number; lamp: THREE.Color; neon: number; env: number }
const mood = (key: number, keyColor: string, sky: string, ground: string, ambient: number, lamp: [number, number, number], neon: number, env: number): Mood =>
  ({ key, keyColor: new THREE.Color(keyColor), sky: new THREE.Color(sky), ground: new THREE.Color(ground), ambient, lamp: new THREE.Color(...lamp), neon, env });

/** Afternoon daylight, amber sunset, neon midnight, then low late-night gold. */
const MOODS: Record<DayPhase, Mood> = {
  warmup: mood(1.9, '#fff0dc', '#dfe6f2', '#5a4a3c', 0.8, [0.72, 0.7, 0.68], 0.75, 0.55),
  golden: mood(1.45, '#ffc890', '#f2cfa8', '#4a2f2a', 0.55, [1.0, 0.88, 0.72], 0.95, 0.5),
  peak: mood(0.95, '#ffd9b4', '#b9a2d8', '#3a2436', 0.42, [1.22, 1.08, 1.02], 1.3, 0.46),
  highroller: mood(0.75, '#ffcf9c', '#a89478', '#2c1c1a', 0.34, [1.28, 1.02, 0.78], 1.1, 0.42),
};
const VAULT = mood(1.5, '#dbe8f2', '#a9bac8', '#2c2a28', 0.55, [1, 1, 1], 1, 0.45);

/** Image-based light: a dark hall with warm lamp panels and coloured signs. */
function environment(renderer: THREE.WebGLRenderer, cold: boolean): THREE.Texture {
  const scene = new THREE.Scene();
  const panel = (w: number, h: number, x: number, y: number, z: number, color: number, power: number): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); scene.add(m);
  };
  const room = new THREE.Mesh(new THREE.BoxGeometry(24, 12, 24), new THREE.MeshBasicMaterial({ color: cold ? 0x3a4148 : 0x4a3222, side: THREE.BackSide }));
  scene.add(room);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: cold ? 0x34383c : 0x5a2a1e }));
  floor.position.y = -5.8; scene.add(floor);
  if (cold) {
    for (let i = -2; i <= 2; i++) panel(1, 9, i * 4, 5.6, 0, 0xdcefff, 7);
    panel(5, 2, 11, 1, 0, 0xff3020, 2.5); panel(6, 3, 0, 1, -11, 0x48c8ff, 2);
  } else {
    for (let i = 0; i < 9; i++) panel(1.7, 1.7, ((i % 3) - 1) * 7, 5.4, (Math.floor(i / 3) - 1) * 7, 0xffcf8a, 15);
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; panel(12, 0.7, Math.sin(a) * 11.5, 3, Math.cos(a) * 11.5, 0xffb35a, 5); }
    panel(5, 2, -11, 1, 5, 0xff3aa0, 3.5); panel(5, 2, 11, 1, -5, 0x30c8ff, 3); panel(4, 2, 5, 0, -11, 0xff9030, 3);
  }
  const gen = new THREE.PMREMGenerator(renderer);
  const t = gen.fromScene(scene, 0.03).texture;
  gen.dispose();
  scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  return t;
}

/** Key light, image-based light, day phases, power loss and the planar floor mirror. */
export class Lighting {
  private hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
  private sun = new THREE.DirectionalLight(0xffffff, 1);
  private envs: { warm: THREE.Texture; cold: THREE.Texture };
  private now = { ...MOODS.golden, keyColor: MOODS.golden.keyColor.clone(), sky: MOODS.golden.sky.clone(), ground: MOODS.golden.ground.clone(), lamp: MOODS.golden.lamp.clone() };
  private mirror: THREE.WebGLRenderTarget;
  private mirrorCam = new THREE.OrthographicCamera();
  private size = new THREE.Vector2();
  private power = 1;
  private alarm = 0;
  private first = true;

  constructor(private game: Game, private stage: Stage, private rig: CameraRig, private mats: Materials) {
    this.envs = { warm: environment(stage.renderer, false), cold: environment(stage.renderer, true) };
    const s = this.sun;
    s.castShadow = true;
    s.shadow.mapSize.set(2048, 2048);
    s.shadow.camera.near = 1;
    s.shadow.camera.far = 90;
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.035;
    s.shadow.radius = 2.5;
    stage.scene.add(this.hemi, s, s.target);
    stage.camera.layers.enable(NO_REFLECT);
    s.shadow.camera.layers.enable(NO_REFLECT);
    this.mirror = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 0 });
  }

  /** Baked maps do not survive a lost graphics context. */
  restore(): void {
    this.envs = { warm: environment(this.stage.renderer, false), cold: environment(this.stage.renderer, true) };
  }

  /** Jump straight to the target mood on the next update. */
  reset(): void { this.first = true; }

  update(dt: number, floor: FloorId): void {
    const { game, stage, mats } = this;
    const goal = floor === 'B1' ? VAULT : MOODS[game.phase()];
    const k = this.first ? 1 : 1 - Math.exp(-dt * 0.8);
    const n = this.now;
    for (const f of ['key', 'ambient', 'neon', 'env'] as const) n[f] += (goal[f] - n[f]) * k;
    for (const f of ['keyColor', 'sky', 'ground', 'lamp'] as const) n[f].lerp(goal[f], k);
    const on = game.state.security.power[floor] ? 1 : 0;
    this.power = this.first ? on : this.power + (on - this.power) * (1 - Math.exp(-dt * (on ? 3 : 14)));
    // Tubes stutter while the supply comes back.
    const flicker = on && this.power < 0.85 && Math.sin(performance.now() * 0.045) > 0.3 ? 0.35 : 1;
    const p = this.power * flicker;
    const lock = game.state.security.lockdown && floor === 'B1' ? 1 : game.state.security.lockdown ? 0.75 : on ? 0 : 0.16;
    this.alarm += (lock - this.alarm) * (1 - Math.exp(-dt * 4));
    const dim = 1 - this.alarm * (floor === 'B1' ? 0.45 : 0.6);
    this.first = false;

    this.hemi.color.copy(n.sky); this.hemi.groundColor.copy(n.ground);
    this.hemi.intensity = n.ambient * (0.16 + 0.84 * p) * dim;
    this.sun.color.copy(n.keyColor);
    this.sun.intensity = n.key * (0.1 + 0.9 * p) * dim;
    stage.scene.environment = floor === 'B1' ? this.envs.cold : this.envs.warm;
    stage.scene.environmentIntensity = n.env * (0.12 + 0.88 * p) * dim;
    const u = mats.uniforms;
    u.uPower.value = p;
    u.uNeon.value = n.neon;
    u.uFieldGain.value.copy(n.lamp).multiplyScalar(dim);
    u.uAlarm.value = this.alarm;
    this.aimSun();
  }

  /** Keeps the shadow frustum over the view, snapped to texels so edges do not crawl. */
  private aimSun(): void {
    const { rig, sun } = this;
    const r = Math.min(40, Math.ceil((rig.size * 0.85 + 5) / 4) * 4);
    const cam = sun.shadow.camera;
    if (cam.right !== r) { Object.assign(cam, { left: -r, right: r, top: r, bottom: -r }); cam.updateProjectionMatrix(); }
    const a = rig.yaw - 0.75;
    const dir = new THREE.Vector3(Math.sin(a) * 0.62, 1.25, Math.cos(a) * 0.62).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const texel = (r * 2) / 2048;
    const u = Math.round(rig.target.dot(right) / texel) * texel;
    const v = Math.round(rig.target.dot(up) / texel) * texel;
    sun.target.position.copy(right).multiplyScalar(u).addScaledVector(up, v);
    sun.position.copy(sun.target.position).addScaledVector(dir, 45);
    sun.target.updateMatrixWorld();
  }

  /** Renders the scene mirrored in y = 0 for polished floors. */
  reflect(hidden: THREE.Object3D[]): void {
    const { stage, mirror, mirrorCam } = this;
    const r = stage.renderer;
    r.getDrawingBufferSize(this.size);
    const w = Math.max(4, Math.round(this.size.x / 2)), h = Math.max(4, Math.round(this.size.y / 2));
    if (mirror.width !== w || mirror.height !== h) mirror.setSize(w, h);
    const c = stage.camera;
    mirrorCam.left = c.left; mirrorCam.right = c.right; mirrorCam.top = c.top; mirrorCam.bottom = c.bottom; mirrorCam.near = c.near; mirrorCam.far = c.far;
    mirrorCam.position.set(c.position.x, -c.position.y, c.position.z);
    mirrorCam.up.set(0, -1, 0);
    mirrorCam.lookAt(this.rig.target.x, -this.rig.target.y, this.rig.target.z);
    mirrorCam.updateProjectionMatrix();
    mirrorCam.updateMatrixWorld();
    this.mats.uniforms.uReflMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
    const was = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    const auto = r.shadowMap.autoUpdate;
    const bg = stage.scene.background;
    stage.scene.background = null;
    r.shadowMap.autoUpdate = false;
    const target = r.getRenderTarget();
    this.mats.uniforms.uRefl.value = null;
    r.setRenderTarget(mirror);
    r.setClearColor(0x05060a, 1);
    r.clear();
    r.render(stage.scene, mirrorCam);
    r.setRenderTarget(target);
    this.mats.uniforms.uRefl.value = mirror.texture;
    stage.scene.background = bg;
    r.shadowMap.autoUpdate = auto;
    hidden.forEach((o, i) => (o.visible = was[i]));
  }
}
