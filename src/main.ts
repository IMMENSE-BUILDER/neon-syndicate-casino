import './style.css';
import { createGame } from './createGame';
import { starterState } from './core/starter';
import { CameraRig } from './engine/cameraRig';
import { floorHome, Input } from './engine/input';
import { Stage } from './engine/stage';
import type { FloorId } from './core/types';
import { loadSave } from './meta';
import { createSecurityViews } from './security';
import { createUiViews } from './ui';
import { createWorldViews, preloadWorld } from './world';

/** Lets the loading screen paint. The timer covers background tabs, which get no frames. */
const shown = new Promise<void>((go) => { requestAnimationFrame(() => setTimeout(go)); setTimeout(go, 200); });
await Promise.all([shown, preloadWorld()]);

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || Math.floor(Math.random() * 1e9);
const saved = loadSave();
const fresh = params.has('new') && (!saved || window.confirm('Start a new casino? It will replace your saved one.'));
if (params.has('new')) {
  params.delete('new');
  history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`);
}
const state = (fresh ? null : saved) ?? starterState(seed);
const game = createGame(state);
const stage = new Stage(document.querySelector<HTMLCanvasElement>('#stage')!);
const rig = new CameraRig(stage.camera);
const input = new Input(game, stage, rig);
const ctx = { game, stage, rig, input, hud: document.querySelector<HTMLElement>('#hud')! };

const home = (floor: FloorId): void => { const v = floorHome(floor); rig.floor = floor; rig.lookAt(v.x, v.z, v.size); };
game.bus.on('floorChanged', ({ floor }) => home(floor));
game.bus.on('focus', ({ place }) => rig.lookAt(place.x, place.z, 14));
home(game.ui.floor);
rig.snap();

const views = [...createWorldViews(ctx), ...createSecurityViews(ctx), ...createUiViews(ctx)];

await Promise.all(views.map((v) => v.ready));

/** Test hook: jump simulated seconds without rendering. */
const skip = (seconds: number): void => { for (let i = 0; i < seconds * 30; i++) game.step(1 / 30); };
Object.assign(window, { __nsc: { game, stage, rig, skip, views } });

const loading = document.querySelector<HTMLElement>('#loading');
loading?.addEventListener('transitionend', () => loading.remove());
let last = performance.now();
stage.renderer.setAnimationLoop((now: number) => {
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  input.update(dt);
  game.advance(dt);
  rig.update(dt);
  for (const v of views) v.update(dt, dt * game.state.speed);
  stage.render(dt);
  loading?.classList.add('done');
});
