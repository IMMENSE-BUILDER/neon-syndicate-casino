import { Game } from './core/game';
import type { GameState } from './core/types';
import { createMetaSystems } from './meta';
import { createSecuritySystems } from './security';
import { createSimSystems } from './sim';

/** Full simulation without any rendering, used by main.ts and tests. */
export const createGame = (state: GameState): Game =>
  new Game(state).use(...createSimSystems(), ...createSecuritySystems(), ...createMetaSystems());
