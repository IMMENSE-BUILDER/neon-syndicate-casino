import * as THREE from 'three';

/** One lamp pool or contact shadow in floor space. */
export interface Splat {
  x: number; z: number;
  /** Half extents, metres. */
  rx: number; rz: number;
  r?: number; g?: number; b?: number;
  /** Occlusion strength near the ground. */
  ao?: number;
  /** 0 gaussian pool, 1 soft-edged rectangle. */
  shape?: 0 | 1;
  rot?: number;
}

const PX = 8;

/**
 * Accumulates any number of coloured lamp pools into one floor-space texture,
 * so chandeliers, sconces and neon light every surface at a fixed cost.
 */
export class LightField {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam: THREE.OrthographicCamera;
  private mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    side: THREE.DoubleSide,
    vertexShader: 'attribute vec4 aTint; attribute float aShape; varying vec4 vT; varying float vS; varying vec2 vP; void main(){ vT=aTint; vS=aShape; vP=position.xz*2.0; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec4 vT; varying float vS; varying vec2 vP;
      void main(){ float r=dot(vP,vP); float g=exp(-r*3.6)*(1.0-smoothstep(0.7,1.0,r));
      vec2 e=smoothstep(vec2(1.0),vec2(0.62),abs(vP)); gl_FragColor=vT*mix(g,e.x*e.y,vS); }`,
  });

  constructor(readonly w: number, readonly d: number) {
    this.target = new THREE.WebGLRenderTarget(w * PX, d * PX, { type: THREE.HalfFloatType, depthBuffer: false });
    this.cam = new THREE.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 0.1, 10);
    this.cam.position.y = 5;
    // Looking up keeps texture v aligned with +z.
    this.cam.position.y = -5;
    this.cam.up.set(0, 0, 1);
    this.cam.lookAt(0, 0, 0);
  }

  render(renderer: THREE.WebGLRenderer, splats: Splat[]): void {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(g, this.mat, Math.max(1, splats.length));
    const tint = new Float32Array(mesh.count * 4);
    const shape = new Float32Array(mesh.count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    splats.forEach((s, i) => {
      m.compose(new THREE.Vector3(s.x, 0, s.z), q.setFromAxisAngle(up, s.rot ?? 0), new THREE.Vector3(s.rx * 2, 1, s.rz * 2));
      mesh.setMatrixAt(i, m);
      tint.set([s.r ?? 0, s.g ?? 0, s.b ?? 0, s.ao ?? 0], i * 4);
      shape[i] = s.shape ?? 0;
    });
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 4));
    g.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 1));
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const prev = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prev);
    renderer.setClearColor(clear, alpha);
    this.scene.remove(mesh);
    mesh.dispose();
    g.dispose();
  }
}
