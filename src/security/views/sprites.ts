import * as THREE from 'three';

export type LabelStyle = 'target' | 'streak' | 'rally';
const STYLES: Record<LabelStyle, { ink: string; edge: string; fill: string }> = {
  target: { ink: '#ffe3e0', edge: '#ff4a42', fill: 'rgba(48,6,8,0.88)' },
  streak: { ink: '#ffe9b0', edge: '#e0b04a', fill: 'rgba(18,14,8,0.85)' },
  rally: { ink: '#fff0c4', edge: '#f0c25a', fill: 'rgba(24,18,6,0.88)' },
};
const FONT = '600 34px "Rajdhani","Roboto Condensed","Arial Narrow",Arial,sans-serif';
const H = 60;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function texture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const spriteMaterial = (map: THREE.Texture | null): THREE.SpriteMaterial => new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });

function drawLabel(text: string, style: LabelStyle): THREE.CanvasTexture {
  const s = STYLES[style];
  const probe = canvas(1, 1)[1];
  probe.font = FONT;
  const [c, g] = canvas(Math.ceil(probe.measureText(text).width) + 44, H);
  g.fillStyle = s.fill;
  g.fillRect(2, 2, c.width - 4, H - 4);
  g.strokeStyle = s.edge;
  g.lineWidth = 3;
  g.strokeRect(3, 3, c.width - 6, H - 6);
  g.font = FONT;
  g.fillStyle = s.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, H / 2 + 2);
  return texture(c);
}

/** Pool of screen-facing text tags. Call `begin`, `put` for each tag, then `end`. */
export class Labels {
  private cache = new Map<string, { map: THREE.CanvasTexture; used: number }>();
  private pool: THREE.Sprite[] = [];
  private n = 0;
  private frame = 0;

  constructor(private parent: THREE.Object3D) {}

  begin(): void { this.n = 0; this.frame++; }

  put(text: string, style: LabelStyle, x: number, y: number, z: number, height: number): void {
    const key = `${style}|${text}`;
    let e = this.cache.get(key);
    if (!e) this.cache.set(key, (e = { map: drawLabel(text, style), used: 0 }));
    e.used = this.frame;
    let s = this.pool[this.n];
    if (!s) {
      s = new THREE.Sprite(spriteMaterial(e.map));
      s.renderOrder = 60;
      this.pool.push(s);
      this.parent.add(s);
    }
    this.n++;
    s.material.map = e.map;
    s.visible = true;
    s.position.set(x, y, z);
    const img = e.map.image as HTMLCanvasElement;
    s.scale.set((height * img.width) / img.height, height, 1);
  }

  end(): void {
    for (let i = this.n; i < this.pool.length; i++) this.pool[i].visible = false;
    if (this.cache.size < 80) return;
    for (const [k, e] of this.cache) if (e.used < this.frame) { e.map.dispose(); this.cache.delete(k); }
  }
}

/** Thin corner brackets with a faint frame, like a CCTV tracking box. */
export function bracketSprite(): THREE.Sprite {
  const [c, g] = canvas(160, 256);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  g.fillRect(6, 6, 148, 244);
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 2;
  g.strokeRect(6, 6, 148, 244);
  g.strokeStyle = '#fff';
  g.lineWidth = 6;
  for (const [x, y, dx, dy] of [[6, 6, 1, 1], [154, 6, -1, 1], [6, 250, 1, -1], [154, 250, -1, -1]]) {
    g.beginPath();
    g.moveTo(x + dx * 36, y);
    g.lineTo(x, y);
    g.lineTo(x, y + dy * 36);
    g.stroke();
  }
  const s = new THREE.Sprite(spriteMaterial(texture(c)));
  s.renderOrder = 58;
  return s;
}
