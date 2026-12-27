import { paintLayer } from './tiles';

const scope = self as unknown as { onmessage: ((e: MessageEvent<number[]>) => void) | null; postMessage(data: unknown, transfer: Transferable[]): void };

/** Paints a list of texture layers off the main thread. The first, null reply means work has begun. */
scope.onmessage = ({ data }) => {
  // A worker's first canvas needs the main thread, so open one while the page is still free.
  new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, 1, 1);
  scope.postMessage(null, []);
  for (const l of data) {
    const layer = paintLayer(l);
    scope.postMessage({ l, ...layer }, [layer.albedo.buffer as ArrayBuffer, layer.normal.buffer as ArrayBuffer]);
  }
};
