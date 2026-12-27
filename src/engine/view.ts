import type { Game } from '../core/game';
import type { CameraRig } from './cameraRig';
import type { Input } from './input';
import type { Stage } from './stage';

export interface ViewContext { game: Game; stage: Stage; rig: CameraRig; input: Input; hud: HTMLElement }

/** Per-frame presentation. Reads state, never mutates simulation fields. */
export interface View {
  name: string;
  /** The first frame waits for this, when present. */
  ready?: Promise<void>;
  /** `dt` is real seconds, `simDt` is scaled by game speed and 0 while paused. */
  update(dt: number, simDt: number): void;
}
export type ViewFactory = (ctx: ViewContext) => View[];
