import { paintLayer } from './tiles';

const scope = self as unknown as { onmessage: ((e: MessageEvent<number[]>) => void) | null; postMessage(data: unknown, transfer: Transferable[]): void };

/** Paints a list of texture layers off the main thread. The first, null reply means work has begun. */
scope.onmessage = ({ data }) => {
  scope.postMessage(null, []);
  for (const l of data) {
    const layer = paintLayer(l);
    scope.postMessage({ l, ...layer }, [layer.albedo.buffer as ArrayBuffer, layer.normal.buffer as ArrayBuffer]);
  }
};
