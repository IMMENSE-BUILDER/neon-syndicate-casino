import * as THREE from 'three';
import { LAYERS, ORDER, paintLayer, TILE, type Layer } from './tiles';

export interface TextureSet {
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /** Resolves once every layer is painted. Nothing may be drawn with the textures before that. */
  ready: Promise<void>;
}

/** Two texture arrays whose layers are painted in parallel by workers. */
export function buildTextures(anisotropy: number): TextureSet {
  const size = TILE * TILE * 4;
  const array = (srgb: boolean): THREE.DataArrayTexture => {
    const t = new THREE.DataArrayTexture(new Uint8Array(size * LAYERS), TILE, TILE, LAYERS);
    t.format = THREE.RGBAFormat;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const albedo = array(true), normal = array(false);
  const ready = (job ??= paintAll()).done.then((layers) => {
    for (const p of layers) {
      (albedo.image.data as Uint8Array).set(p.albedo, p.l * size);
      (normal.image.data as Uint8Array).set(p.normal, p.l * size);
    }
    albedo.needsUpdate = normal.needsUpdate = true;
    job = null;
  });
  return { albedo, normal, ready };
}

type Painted = Layer & { l: number };
let job: { up: Promise<unknown>; done: Promise<Painted[]> } | null = null;

/**
 * Starts painting and resolves once every worker has begun. Browsers finish starting a
 * worker only while the main thread is free, so call this before the heavy set-up begins.
 */
export async function startPainting(): Promise<void> { await (job ??= paintAll()).up; }

function paintAll(): { up: Promise<unknown>; done: Promise<Painted[]> } {
  const lanes = Math.max(1, Math.min(LAYERS, (navigator.hardwareConcurrency || 4) - 1));
  const lists: number[][] = Array.from({ length: lanes }, () => []);
  ORDER.forEach((l, i) => { const k = i % (lanes * 2); lists[k < lanes ? k : lanes * 2 - 1 - k].push(l); });
  const runs = lists.map((list) => {
    let up!: () => void;
    const started = new Promise<void>((r) => { up = r; });
    const done = new Promise<Painted[]>((resolve) => {
      const out: Painted[] = [];
      let worker: Worker | undefined;
      const finish = (): void => { worker?.terminate(); up(); resolve(out); };
      // Without a working worker the layers are painted here instead.
      const local = (): void => { for (const l of list) if (!out.some((p) => p.l === l)) out.push({ l, ...paintLayer(l) }); finish(); };
      try { worker = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' }); } catch { local(); return; }
      worker.onmessage = ({ data }: MessageEvent<Painted | null>) => { if (!data) { up(); return; } out.push(data); if (out.length === list.length) finish(); };
      worker.onerror = local;
      worker.postMessage(list);
    });
    return { started, done };
  });
  return { up: Promise.all(runs.map((r) => r.started)), done: Promise.all(runs.map((r) => r.done)).then((all) => all.flat()) };
}
