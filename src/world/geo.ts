import * as THREE from 'three';
import { region, type RegionName } from './atlas';

/** Layers of the shared texture array. Values match `TEXTURE_LAYERS` order in textures.ts. */
export const Layer = {
  plain: 0, wood: 1, marble: 2, blackMarble: 3, leather: 4, felt: 5, brushed: 6, concrete: 7,
  fabric: 8, rock: 9, carpet: 10, carpetVip: 11, tiles: 12, cash: 13, steel: 14,
  /** Atlas artwork composited over the vertex colour. */
  print: 90,
  /** Atlas artwork that glows and is cut out by its alpha. */
  neon: 91,
} as const;

/** How one part of a merged mesh is shaded. */
export interface Surface {
  color: THREE.ColorRepresentation;
  rough?: number;
  metal?: number;
  /** Radiance multiplier. Goes dark when power is cut. */
  emis?: number;
  layer?: number;
  /** Texture repeats per metre. */
  scale?: number;
  art?: RegionName;
  /** Character palette slot, 0 uses the colour as is. */
  slot?: number;
}

export const surf = (color: THREE.ColorRepresentation, rough = 0.6, metal = 0, extra: Partial<Surface> = {}): Surface => ({ color, rough, metal, ...extra });

const TMP = new THREE.Vector3();
const NRM = new THREE.Vector3();
const COL = new THREE.Color();

type Pt = [number, number];

/**
 * Merges primitives into one geometry carrying per-vertex PBR parameters, so a
 * whole piece of furniture renders in a single draw call.
 */
export class Builder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private pbr: number[] = [];
  private uvs: number[] = [];
  private slots: number[] = [];
  private bones: number[] = [];
  private weights: number[] = [];
  private idx: number[] = [];
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  /** When set, every vertex is bound rigidly to this bone. */
  bone = -1;
  private skinned = false;
  /** Named points in builder space, e.g. lamps that should light their surroundings. */
  readonly marks: { kind: string; x: number; y: number; z: number }[] = [];

  get vertexCount(): number { return this.pos.length / 3; }
  private get top(): THREE.Matrix4 { return this.stack[this.stack.length - 1]; }

  /** Run `fn` in a translated, rotated and scaled frame. */
  at(x: number, y: number, z: number, fn: () => void, ry = 0, rx = 0, rz = 0, s = 1): this {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
    this.stack.push(this.top.clone().multiply(m));
    fn();
    this.stack.pop();
    return this;
  }

  mark(kind: string, x: number, y: number, z: number): this {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.top);
    this.marks.push({ kind, x: p.x, y: p.y, z: p.z });
    return this;
  }

  add(g: THREE.BufferGeometry, s: Surface, skin?: (p: THREE.Vector3) => [number, number, number]): this {
    const m = this.top;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const base = this.vertexCount;
    const layer = s.art ? (s.layer ?? Layer.print) : (s.layer ?? 0);
    const k = s.scale ?? 1;
    const r = s.art ? region(s.art) : null;
    COL.set(s.color);
    const flip = m.determinant() < 0;
    for (let i = 0; i < p.count; i++) {
      TMP.fromBufferAttribute(p, i);
      if (skin || this.bone >= 0) {
        this.skinned = true;
        const [a, b, w] = skin ? skin(TMP) : [this.bone, this.bone, 0];
        this.bones.push(a, b);
        this.weights.push(w);
      }
      TMP.applyMatrix4(m);
      NRM.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.pos.push(TMP.x, TMP.y, TMP.z);
      this.nor.push(NRM.x, NRM.y, NRM.z);
      this.col.push(COL.r, COL.g, COL.b);
      this.pbr.push(s.rough ?? 0.6, s.metal ?? 0, s.emis ?? 0, layer);
      this.slots.push(s.slot ?? 0);
      if (r) this.uvs.push(r.u0 + (r.u1 - r.u0) * uv.getX(i), r.v0 + (r.v1 - r.v0) * uv.getY(i));
      else this.uvs.push(TMP.x * k, TMP.y * k);
    }
    const index = g.index;
    const count = index ? index.count : p.count;
    for (let i = 0; i < count; i += 3) {
      const a = base + (index ? index.getX(i) : i);
      const b = base + (index ? index.getX(i + 1) : i + 1);
      const c = base + (index ? index.getX(i + 2) : i + 2);
      if (flip) this.idx.push(a, c, b); else this.idx.push(a, b, c);
    }
    if (!r && layer) this.project(base, k);
    return this;
  }

  /** Box-project texture coordinates by the dominant world axis of each normal. */
  private project(from: number, k: number): void {
    for (let i = from; i < this.vertexCount; i++) {
      const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2];
      const nx = Math.abs(this.nor[i * 3]), ny = Math.abs(this.nor[i * 3 + 1]), nz = Math.abs(this.nor[i * 3 + 2]);
      const [u, v] = ny > nx && ny > nz ? [x, z] : nx > nz ? [z, y] : [x, y];
      this.uvs[i * 2] = u * k;
      this.uvs[i * 2 + 1] = v * k;
    }
  }

  /** Axis-aligned box centred on x/z, resting on y. `bevel` chamfers every edge. */
  box(s: Surface, w: number, h: number, d: number, x = 0, y = 0, z = 0, bevel = 0): this {
    const g = bevel > 0 ? chamferBox(w, h, d, Math.min(bevel, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d);
    g.translate(x, y + h / 2, z);
    return this.add(g, s);
  }

  cyl(s: Surface, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, seg = 16, open = false): this {
    const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1, open);
    g.translate(x, y + h / 2, z);
    return this.add(g, s);
  }

  sphere(s: Surface, r: number, x = 0, y = 0, z = 0, sy = 1, seg = 14): this {
    const g = new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
    g.scale(1, sy, 1);
    g.computeVertexNormals();
    g.translate(x, y, z);
    return this.add(g, s);
  }

  /** Surface of revolution from [radius, y] points, bottom to top. */
  lathe(s: Surface, pts: Pt[], x = 0, y = 0, z = 0, seg = 24, from = 0, len = Math.PI * 2): this {
    const g = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg, from, len);
    g.translate(x, y, z);
    return this.add(g, s);
  }

  torus(s: Surface, r: number, tube: number, x = 0, y = 0, z = 0, seg = 32, flat = true, arc = Math.PI * 2, tseg = 8): this {
    const g = new THREE.TorusGeometry(r, tube, tseg, seg, arc);
    if (flat) g.rotateX(-Math.PI / 2);
    g.translate(x, y, z);
    return this.add(g, s);
  }

  tube(s: Surface, pts: [number, number, number][], r: number, seg = pts.length * 6, rseg = 8, closed = false): this {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed, 'centripetal');
    return this.add(new THREE.TubeGeometry(c, seg, r, rseg, closed), s);
  }

  /** Straight rod between two points. */
  rod(s: Surface, a: [number, number, number], b: [number, number, number], r: number, seg = 8): this {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const g = new THREE.CylinderGeometry(r, r, va.distanceTo(vb), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
    g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
    return this.add(g, s);
  }

  /** Flat or thick shape lying in the ground plane, outline given in x/z. */
  slab(s: Surface, outline: THREE.Shape, y: number, h: number, bevel = 0): this {
    const g = new THREE.ExtrudeGeometry(outline, {
      depth: Math.max(0.0001, h - bevel * 2), curveSegments: 28, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, bevelOffset: -bevel,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y + bevel, 0);
    return this.add(g, s);
  }

  /** Vertical quad facing +z, or horizontal facing up when `flat`. */
  quad(s: Surface, w: number, h: number, x = 0, y = 0, z = 0, flat = false): this {
    const g = new THREE.PlaneGeometry(w, h);
    if (flat) g.rotateX(-Math.PI / 2);
    g.translate(x, y, z);
    return this.add(g, s);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPbr', new THREE.Float32BufferAttribute(this.pbr, 4));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.skinned) {
      g.setAttribute('aSlot', new THREE.Float32BufferAttribute(this.slots, 1));
      g.setAttribute('aBone', new THREE.Float32BufferAttribute(this.bones, 2));
      g.setAttribute('aWeight', new THREE.Float32BufferAttribute(this.weights, 1));
    }
    g.setIndex(this.idx);
    return g;
  }
}

/** Box with chamfered edges so highlights catch on them. */
export function chamferBox(w: number, h: number, d: number, b: number): THREE.BufferGeometry {
  const X = w / 2, Y = h / 2, Z = d / 2;
  const tri: number[] = [];
  const v = (sx: number, sy: number, sz: number, axis: 0 | 1 | 2): THREE.Vector3 =>
    new THREE.Vector3(sx * (axis === 0 ? X : X - b), sy * (axis === 1 ? Y : Y - b), sz * (axis === 2 ? Z : Z - b));
  const face = (pts: THREE.Vector3[]): void => {
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3());
    const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0]));
    if (n.dot(c) < 0) pts.reverse();
    for (let i = 1; i < pts.length - 1; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) tri.push(p.x, p.y, p.z);
  };
  const S = [-1, 1];
  for (const s of S) {
    face([v(s, -1, -1, 0), v(s, 1, -1, 0), v(s, 1, 1, 0), v(s, -1, 1, 0)]);
    face([v(-1, s, -1, 1), v(1, s, -1, 1), v(1, s, 1, 1), v(-1, s, 1, 1)]);
    face([v(-1, -1, s, 2), v(1, -1, s, 2), v(1, 1, s, 2), v(-1, 1, s, 2)]);
  }
  for (const a of S) for (const c of S) {
    face([v(a, c, -1, 0), v(a, c, 1, 0), v(a, c, 1, 1), v(a, c, -1, 1)]);
    face([v(-1, a, c, 1), v(1, a, c, 1), v(1, a, c, 2), v(-1, a, c, 2)]);
    face([v(a, -1, c, 0), v(a, 1, c, 0), v(a, 1, c, 2), v(a, -1, c, 2)]);
    for (const e of S) face([v(a, c, e, 0), v(a, c, e, 1), v(a, c, e, 2)]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((tri.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

export const ellipseShape = (rx: number, ry: number): THREE.Shape => {
  const s = new THREE.Shape();
  s.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  return s;
};

export const roundRect = (w: number, d: number, r: number): THREE.Shape => {
  const s = new THREE.Shape();
  const x = w / 2, y = d / 2;
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
};

/** Half-moon used by blackjack tables. The curved side faces the players at +z. */
export const halfMoon = (rx: number, rz: number, back: number): THREE.Shape => {
  const s = new THREE.Shape();
  const n = 40;
  const r = 0.12;
  s.moveTo(rx - r, back);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    s.lineTo(Math.cos(a) * rx, back - r - Math.sin(a) * rz);
  }
  s.lineTo(-rx + r, back);
  s.closePath();
  return s;
};

/** Cloth thrown over something boxy: soft corners, a draped skirt and folds. */
export function drape(w: number, h: number, d: number, seed: number): THREE.BufferGeometry {
  const n = 40;
  const rows: [number, number][] = [[1.12, 0], [1.05, 0.25], [1.0, 0.7], [0.97, 0.9], [0.86, 1], [0.4, 1.03], [0, 1.02]];
  const g = new THREE.LatheGeometry(rows.map(([r, y]) => new THREE.Vector2(r, y)), n);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) { p.setXYZ(i, 0, y * h, 0); continue; }
    const a = Math.atan2(z, x);
    const c = Math.cos(a), s = Math.sin(a);
    const k = (Math.abs(c) ** 5 + Math.abs(s) ** 5) ** (-1 / 5);
    const fold = 1 + Math.sin(a * 13 + seed) * 0.05 * Math.max(0, 1 - y) + Math.sin(a * 5 + seed * 2) * 0.03;
    p.setXYZ(i, (c * k * r * fold * w) / 2, y * h + Math.sin(a * 3 + seed) * 0.03 * y, (s * k * r * fold * d) / 2);
  }
  g.computeVertexNormals();
  return g;
}
