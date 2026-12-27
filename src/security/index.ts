import type { System } from '../core/types';
import { SecuritySystem } from './system';

export { createSecurityViews } from './views';
export const createSecuritySystems = (): System[] => [new SecuritySystem()];
