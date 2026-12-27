import { afterEach, expect, it, vi } from 'vitest';
import { LAYERS, paintLayer, TILE } from '../src/world/tiles';

afterEach(() => vi.unstubAllGlobals());

it('paints every texture on the main thread without OffscreenCanvas', () => {
  const pixels = { data: new Uint8ClampedArray(TILE * TILE * 4) };
  const c = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => (k === 'getImageData' ? () => pixels : o[k] ?? (() => {})) });
  vi.stubGlobal('OffscreenCanvas', undefined);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => c }) });
  for (let l = 0; l < LAYERS; l++) expect(paintLayer(l).albedo).toHaveLength(TILE * TILE * 4);
}, 60_000);
