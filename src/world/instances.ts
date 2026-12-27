import * as THREE from 'three';

/**
 * Growable instanced mesh rebuilt from scratch each frame or on demand: call
 * `begin`, `push` per item, then `end`. `iState` is a free per-instance vec4.
 */
export class Pool {
  readonly mesh: THREE.InstancedMesh;
  private state: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly capacity: number, opt: { shadow?: boolean; colors?: boolean; order?: number; owned?: boolean } = {}) {
    // Share vertex buffers but keep instance attributes private to this mesh.
    const g = new THREE.BufferGeometry();
    for (const k of Object.keys(geometry.attributes)) g.setAttribute(k, geometry.attributes[k]);
    g.setIndex(geometry.index);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.state.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iState', this.state);
    this.mesh = new THREE.InstancedMesh(g, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (opt.colors) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    this.mesh.castShadow = opt.shadow ?? false;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opt.order ?? 0;
    this.mesh.count = 0;
  }

  begin(): void { this.n = 0; }

  push(m: THREE.Matrix4, x = 1, y = 0, z = 0, w = 0, color?: THREE.Color): void {
    if (this.n >= this.capacity) return;
    this.mesh.setMatrixAt(this.n, m);
    this.state.setXYZW(this.n, x, y, z, w);
    if (color) this.mesh.setColorAt(this.n, color);
    this.n++;
  }

  end(): void {
    const { mesh, n } = this;
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    for (const a of [mesh.instanceMatrix, this.state, mesh.instanceColor]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }

  /** Update only the shading state of one instance. */
  setState(i: number, x: number, y: number, z: number, w: number): void { this.state.setXYZW(i, x, y, z, w); this.state.needsUpdate = true; }

  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.dispose(); }
}
