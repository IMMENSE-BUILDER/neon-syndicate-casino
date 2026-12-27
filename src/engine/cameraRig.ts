import * as THREE from 'three';
import { PLANS } from '../core/floors';
import type { FloorId } from '../core/types';

const PITCH = Math.atan(1 / Math.SQRT2);
const DIST = 90;

/** True isometric orthographic rig with eased pan, zoom and quarter turns. */
export class CameraRig {
  readonly target = new THREE.Vector3(0, 0, 0);
  private goal = new THREE.Vector3(0, 0, 0);
  /** Vertical world extent on screen, metres. */
  size = 30;
  private goalSize = 27;
  yaw = Math.PI / 4;
  private goalYaw = Math.PI / 4;
  private shakeAmt = 0;
  floor: FloorId = '1F';

  constructor(private camera: THREE.OrthographicCamera) {}

  /** Pan by screen-relative metres: +x right, +y up. */
  pan(x: number, y: number): void {
    const s = Math.sin(this.goalYaw);
    const c = Math.cos(this.goalYaw);
    this.goal.x += x * c - y * s;
    this.goal.z += -x * s - y * c;
    const p = PLANS[this.floor];
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, -p.w / 2, p.w / 2);
    this.goal.z = THREE.MathUtils.clamp(this.goal.z, -p.d / 2, p.d / 2);
  }

  panPixels(dx: number, dy: number): void {
    const m = this.size / innerHeight;
    this.pan(-dx * m, (dy * m) / Math.sin(PITCH));
  }

  zoom(factor: number): void { this.goalSize = THREE.MathUtils.clamp(this.goalSize * factor, 7, 52); }
  rotate(quarter: 1 | -1): void { this.goalYaw += (quarter * Math.PI) / 2; }
  lookAt(x: number, z: number, size?: number): void { this.goal.set(x, 0, z); if (size) this.goalSize = size; }
  snap(): void { this.target.copy(this.goal); this.size = this.goalSize; this.yaw = this.goalYaw; }
  shake(amount: number): void { this.shakeAmt = Math.max(this.shakeAmt, amount); }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 9);
    this.target.lerp(this.goal, k);
    this.size += (this.goalSize - this.size) * k;
    this.yaw += (this.goalYaw - this.yaw) * k;
    this.shakeAmt *= Math.exp(-dt * 6);
    const j = (): number => (Math.random() - 0.5) * this.shakeAmt;
    const cp = Math.cos(PITCH);
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * DIST + j(),
      Math.sin(PITCH) * DIST + j(),
      this.target.z + Math.cos(this.yaw) * cp * DIST + j(),
    );
    this.camera.lookAt(this.target);
    const aspect = innerWidth / innerHeight;
    const h = this.size / 2;
    Object.assign(this.camera, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
