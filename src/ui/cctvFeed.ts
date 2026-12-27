import * as THREE from 'three';
import type { Place } from '../core/types';
import type { Stage } from '../engine/stage';

const W = 264;
const H = 138;

/** Renders the live scene from a surveillance camera into a 2D canvas, a few times a second. */
export class CctvFeed {
  readonly canvas = document.createElement('canvas');
  private target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
  private cam = new THREE.PerspectiveCamera(34, W / H, 0.1, 120);
  private pixels = new Uint16Array(W * H * 4);
  private image = new ImageData(W, H);
  private busy = false;
  private tone: Uint8ClampedArray;

  constructor(private stage: Stage) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.canvas.setAttribute('role', 'img');
    this.tone = new Uint8ClampedArray(65536);
    for (let i = 0; i < 32768; i++) {
      const x = Math.min(64, THREE.DataUtils.fromHalfFloat(i)) * 1.1;
      const mapped = Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
      this.tone[i] = Number.isFinite(mapped) ? 255 * mapped ** (1 / 2.2) : 255;
    }
  }

  /** `from` is the camera fixture, or null for a high three-quarter view. */
  shoot(at: Place, from: Place | null, label: string): void {
    if (this.busy) return;
    this.busy = true;
    const { renderer, scene } = this.stage;
    const d = from ? Math.hypot(from.x - at.x, from.z - at.z) : 0;
    if (from && d > 1.5 && d < 14) {
      const k = 0.7 / d;
      this.cam.position.set(from.x + (at.x - from.x) * k, 3.9, from.z + (at.z - from.z) * k);
      this.cam.fov = THREE.MathUtils.clamp(260 / d, 26, 60);
    } else {
      this.cam.position.set(at.x + 5.5, 6.5, at.z + 5.5);
      this.cam.fov = 34;
    }
    this.cam.updateProjectionMatrix();
    this.cam.lookAt(at.x, 0.9, at.z);
    const shadows = renderer.shadowMap.autoUpdate;
    const before = renderer.getRenderTarget();
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.cam);
    renderer.setRenderTarget(before);
    renderer.shadowMap.autoUpdate = shadows;
    renderer.readRenderTargetPixelsAsync(this.target, 0, 0, W, H, this.pixels)
      .then(() => this.show(at, label))
      .catch(() => { /* context lost: the next shot retries */ })
      .finally(() => { this.busy = false; });
  }

  private show(at: Place, label: string): void {
    const { data } = this.image;
    for (let y = 0; y < H; y++) {
      const dim = y % 3 === 0 ? 0.84 : 1;
      for (let x = 0; x < W; x++) {
        const s = ((H - 1 - y) * W + x) * 4;
        const o = (y * W + x) * 4;
        for (let k = 0; k < 3; k++) data[o + k] = this.tone[this.pixels[s + k]] * dim;
        data[o + 3] = 255;
      }
    }
    const c = this.canvas.getContext('2d')!;
    c.putImageData(this.image, 0, 0);
    const box = [new THREE.Vector3(at.x, 1.8, at.z), new THREE.Vector3(at.x, 0, at.z)].map((v) => v.project(this.cam));
    const px = (v: THREE.Vector3): [number, number] => [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
    const [tx, ty] = px(box[0]);
    const [, by] = px(box[1]);
    const half = Math.max(12, (by - ty) * 0.34);
    c.strokeStyle = '#ff5a4e'; c.lineWidth = 1.5;
    for (const [x, y, sx, sy] of [[tx - half, ty - 5, 1, 1], [tx + half, ty - 5, -1, 1], [tx - half, by + 3, 1, -1], [tx + half, by + 3, -1, -1]]) {
      c.beginPath(); c.moveTo(x + sx * 9, y); c.lineTo(x, y); c.lineTo(x, y + sy * 9); c.stroke();
    }
    this.caption(label);
  }

  private caption(label: string): void {
    const c = this.canvas.getContext('2d')!;
    c.font = '600 10px monospace';
    c.textAlign = 'left';
    c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(0, 0, W, 15);
    c.fillStyle = '#ff5a4e'; c.beginPath(); c.arc(8, 7.5, 3, 0, 7); c.fill();
    c.fillStyle = '#e8edf2'; c.fillText(label, 16, 11);
  }

  offline(text: string): void {
    const c = this.canvas.getContext('2d')!;
    c.fillStyle = '#0a1017'; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(120,160,180,.09)';
    for (let y = 0; y < H; y += 4) c.fillRect(0, y, W, 1);
    c.fillStyle = '#a9b8c6'; c.font = '12px sans-serif'; c.textAlign = 'center';
    c.fillText(text, W / 2, H / 2 + 4);
  }
}
