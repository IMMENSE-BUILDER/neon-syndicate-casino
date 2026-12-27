import type { ViewFactory } from '../engine/view';
import { WorldView } from './worldView';

export const createWorldViews: ViewFactory = (ctx) => [new WorldView(ctx)];
export { startPainting as preloadWorld } from './textures';
