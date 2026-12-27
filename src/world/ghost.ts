import * as THREE from 'three';
import { CATALOG } from '../core/catalog';
import { cellAt } from '../core/floors';
import { Game } from '../core/game';
import { buildingCentre, footprint, isUnlocked } from '../core/grid';
import type { Characters } from './characters';
import { buildingMatrix } from './furniture';
import type { Materials } from './material';
import { model } from './models';

const OK = new THREE.Color(0.15, 1, 0.5);
const BAD = new THREE.Color(1, 0.12, 0.08);
const PAD = 7;

const overlay = (fragment: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, uniforms, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  vertexShader: 'varying vec2 vP; void main(){ vP=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `varying vec2 vP; uniform float uTime; ${fragment}`,
});

/** Translucent preview of the item being placed, with the grid around it. */
export class Ghost {
  readonly root = new THREE.Group();
  private solid: THREE.Mesh;
  private grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private u: Record<string, THREE.IUniform>;
  private cells = new THREE.DataTexture(new Uint8Array(24 * 24 * 4), 24, 24);
  private key = '';
  private shake = 0;

  constructor(private game: Game, private mats: Materials) {
    this.solid = new THREE.Mesh(new THREE.BufferGeometry(), mats.ghost);
    this.solid.renderOrder = 5;
    this.solid.frustumCulled = false;
    this.u = { uTime: mats.uniforms.uTime, uTint: { value: OK.clone() }, uHalf: { value: new THREE.Vector2(1, 1) }, uCells: { value: this.cells }, uOrigin: { value: new THREE.Vector2() } };
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), overlay(/* glsl */ `
      uniform vec3 uTint; uniform vec2 uHalf; uniform sampler2D uCells; uniform vec2 uOrigin;
      void main(){
        vec2 g = vP - uOrigin; vec2 f = abs(fract(g)-0.5); float w = fwidth(vP.x)+fwidth(vP.y);
        float line = smoothstep(0.5-w*0.9,0.5,max(f.x,f.y));
        float fade = 1.0-smoothstep(3.0,float(${PAD})+1.0,length(max(abs(vP)-uHalf,0.0)));
        vec4 c = texture2D(uCells, (floor(g)+12.5)/24.0);
        float inside = step(abs(vP.x),uHalf.x)*step(abs(vP.y),uHalf.y);
        vec2 q = abs(vP)-uHalf; float edge = 1.0-smoothstep(0.03,0.03+w,abs(max(q.x,q.y)));
        vec3 col = vec3(1.0,0.85,0.55)*line*0.5*(1.0-c.r) + vec3(1.0,0.12,0.08)*c.r*0.3;
        float a = (line*0.34*(1.0-c.r)+c.r*0.2)*fade;
        float sweep = 0.5+0.5*sin((vP.x+vP.y)*3.0-uTime*4.0);
        col = mix(col, uTint, inside); a = mix(a, 0.26+sweep*0.12, inside);
        if (edge>0.0 && max(q.x,q.y)<0.08) { col = uTint*1.6; a = max(a, edge); }
        gl_FragColor = vec4(col*1.2, a);
      }`, this.u));
    this.grid.renderOrder = 4;
    this.grid.position.y = 0.012;
    this.root.add(this.grid, this.solid);
    this.root.visible = false;
    game.bus.on('placeRejected', () => (this.shake = 1));
  }

  update(dt: number): void {
    const { game } = this;
    const b = game.ui.build;
    this.root.visible = !!b?.cell;
    this.shake = Math.max(0, this.shake - dt * 3.5);
    if (!b?.cell) { this.key = ''; return; }
    const floor = game.ui.floor;
    const at = Game.cornerFor(b.kind, b.rot, b.cell);
    const item = { ...at, kind: b.kind, rot: b.rot, floor };
    this.solid.geometry = model(b.kind, 1).solid;
    buildingMatrix(item).decompose(this.solid.position, this.solid.quaternion, this.solid.scale);
    this.solid.position.x += Math.sin(this.shake * 26) * this.shake * 0.09;
    this.solid.position.y = 0.05 + Math.sin(this.mats.uniforms.uTime.value * 3) * 0.02;
    const tint = b.valid ? OK : BAD;
    this.mats.ghost.userData.tint ??= { value: tint.clone() };
    this.mats.ghost.userData.tint.value.copy(tint);
    (this.u.uTint.value as THREE.Color).copy(tint);
    const c = buildingCentre(item);
    const f = footprint(b.kind, b.rot);
    this.grid.position.set(c.x, 0.012, c.z);
    (this.u.uHalf.value as THREE.Vector2).set(f.w / 2, f.d / 2);
    const key = `${b.kind}${b.rot}${at.cx},${at.cz},${game.nav.version},${floor}`;
    if (key !== this.key) { this.key = key; this.mask(at.cx, at.cz, f.w, f.d); }
  }

  /** Marks nearby cells that something else already uses. */
  private mask(cx: number, cz: number, w: number, d: number): void {
    const { game } = this;
    const floor = game.ui.floor;
    const over = !!CATALOG[game.ui.build!.kind].overhead;
    const taken = new Set<string>();
    for (const b of game.state.buildings) if (b.floor === floor && !!CATALOG[b.kind].overhead === over) { const f = footprint(b.kind, b.rot); for (let z = 0; z < f.d; z++) for (let x = 0; x < f.w; x++) taken.add(`${b.cx + x},${b.cz + z}`); }
    (this.u.uOrigin.value as THREE.Vector2).set((w % 2) / 2, (d % 2) / 2);
    const px = this.cells.image.data as unknown as Uint8Array;
    for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) {
      const x = cx + Math.floor(w / 2) + (w % 2) + i - 12, z = cz + Math.floor(d / 2) + (d % 2) + j - 12;
      const t = cellAt(floor, x, z);
      px[(j * 24 + i) * 4] = t === 'void' || t === 'wall' || !isUnlocked(game.state, floor, x, z) || taken.has(`${x},${z}`) ? 255 : 0;
    }
    this.cells.needsUpdate = true;
  }
}

/** Glowing outlines under the hovered and selected thing. */
export class Rings {
  readonly root = new THREE.Group();
  private marks = [0, 1].map((i) => {
    const u: Record<string, THREE.IUniform> = { uTime: { value: 0 }, uHalf: { value: new THREE.Vector2() }, uRound: { value: 0 }, uTint: { value: new THREE.Color() }, uPower: { value: i ? 0.55 : 1 } };
    const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2), overlay(/* glsl */ `
      uniform vec2 uHalf; uniform float uRound; uniform vec3 uTint; uniform float uPower;
      void main(){
        vec2 q = abs(vP)-uHalf+uRound; float d = length(max(q,0.0))+min(max(q.x,q.y),0.0)-uRound;
        float w = fwidth(d); float pulse = 0.5+0.5*sin(uTime*4.0);
        float a = (1.0-smoothstep(0.035,0.035+w*1.5,abs(d)))+exp(-abs(d)*(9.0-pulse*3.0))*0.42*step(-0.6,d);
        float dash = smoothstep(0.1,0.3,abs(fract(atan(vP.y,vP.x)/6.2832*4.0+uTime*0.12)-0.5));
        a += (1.0-smoothstep(0.02,0.02+w*1.5,abs(d-0.13)))*dash*uPower;
        gl_FragColor = vec4(uTint*1.7, clamp(a,0.0,1.0)*uPower);
      }`, u));
    m.position.y = 0.02;
    m.renderOrder = 4;
    m.visible = false;
    this.root.add(m);
    return { m, u, at: '', grow: 0 };
  });

  constructor(private game: Game, private people: Characters) {}

  update(dt: number): void {
    const { game } = this;
    const { selection, hover } = game.ui;
    const same = hover && selection && hover.id === selection.id && hover.type === selection.type;
    [selection, same ? null : hover].forEach((s, i) => {
      const { m, u } = this.marks[i];
      const mark = this.marks[i];
      m.visible = false;
      if (!s) { mark.at = ''; return; }
      if (s.type === 'building') {
        const b = game.building(s.id);
        if (!b || b.floor !== game.ui.floor) return;
        const c = buildingCentre(b), f = footprint(b.kind, b.rot);
        m.position.set(c.x, 0.02, c.z);
        (u.uHalf.value as THREE.Vector2).set(f.w / 2, f.d / 2);
        u.uRound.value = 0.3;
        (u.uTint.value as THREE.Color).set(b.status === 'ok' ? '#ffc45a' : '#ff4a30');
      } else {
        const p = this.people.drawn.get(s.id);
        if (!p) return;
        m.position.set(p.x, 0.02, p.z);
        (u.uHalf.value as THREE.Vector2).set(0.42, 0.42);
        u.uRound.value = 0.42;
        (u.uTint.value as THREE.Color).set(s.type === 'patron' ? '#5fe0ff' : s.type === 'staff' ? '#ffc45a' : '#ff3a2a');
      }
      const key = `${s.type}${s.id}`;
      if (key !== mark.at) { mark.at = key; mark.grow = 0; }
      mark.grow = Math.min(1, mark.grow + dt * 5);
      const k = 1 + (1 - mark.grow) ** 2 * 0.5;
      (u.uHalf.value as THREE.Vector2).multiplyScalar(k);
      u.uTime.value += dt;
      m.visible = true;
    });
  }
}
