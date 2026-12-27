import type { ViewFactory } from '../../engine/view';
import { CombatFxView } from './combatFx';
import { LockdownView } from './lockdown';
import { SurveillanceView } from './surveillance';

export const createSecurityViews: ViewFactory = (ctx) => [new SurveillanceView(ctx), new LockdownView(ctx), new CombatFxView(ctx)];
