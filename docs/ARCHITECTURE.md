# Architecture

`src/core` holds shared contracts, the player's commands and headless helpers. Simulation systems (`System`) mutate `GameState` at a fixed 30 Hz and never touch the DOM or three.js. Views (`View`) read state every frame. Subsystems talk through `GameState`, `game.bus` and `Game` commands, not by importing each other, except where listed below.

| Folder | Owns | Entry points |
| --- | --- | --- |
| `src/world` | Floor shells, building, character and ghost visuals, lighting, PBR textures | `createWorldViews` |
| `src/sim` | Patrons, betting rounds, bars, cages, all staff except guards | `createSimSystems` |
| `src/security` | CCTV, alerts, guards, lockdown, power, intruders, heists, and their visuals | `createSecuritySystems`, `createSecurityViews` |
| `src/meta` | Stars, wages, upkeep, scheduled events, milestones, saves, audio | `createMetaSystems`, `loadSave` |
| `src/ui` | HUD, panels, alert feed; starts audio | `createUiViews` |

Conventions: 1 cell = 1 m, characters about 1.75 m tall, y up, buildings rotate by `rot * PI / 2` about y with their front at +z. Seats, crew spots, costs and odds live in `core/catalog.ts`; use `spotToWorld`. Landmarks, wings, elevator shafts and checkpoints live in `core/floors.ts`. Only the active floor is visible (`stage.setFloor`). Movement uses `game.nav.path` and `game.nav.follow`; repath when `nav.version` changes and the route is affected.

## Field ownership

- **sim** writes `patrons`, non-guard `staff`, `building.seats/crew/round/condition/stats`, `economy.cageCash`. It creates and removes patrons, including cheaters, and drives `patron.suspicion` tells through real betting history. Gaming results use `game.earn('gaming', net)`; about 30% of positive takings also moves to `cageCash` (subtract it from `cash`), which couriers wheel to B1 and add to `economy.vault`, emitting `vaultDeposit`, up to `vaultCapacity`.
- **security** writes `state.security`, `intruders`, staff with `controller === 'security'`, and patrons whose `state === 'escorted'`. To intercept, it sets `patron.interceptedBy`; the sim keeps that patron at the table until security sets `state = 'escorted'`. Security moves the patron to the entrance, then sets `state = 'gone'`; the sim removes patrons in state `gone` and emits `patronLeft`.
- **sim technicians** repair any building whose status is `jammed` or `sabotaged`, and restore `security.power[floor]` at the B1 power junction (emit `power`). Unpowered floors stop games and cameras.
- **meta** writes `economy.stars/netPerMin/milestones/loan` and `events`. The sim reads active `events` to change arrivals: `whaleBus` brings whales, `pokerNight` raises poker demand. Meta emits `eventStarted`; security handles `powerSurge` by cutting power and `tipOff` by raising heist threat.

## Danger

The sim reacts to `shot`, `explosion`, `lockdown`, `power` and `heistEnded`, and to armed intruders in `state.intruders`. Guests startle (`hit`), run (`run`) and hide (`sneak`); staff other than guards do the same and return to work by themselves. Buildings in a danger area take no new guests, and arrivals dip for a few minutes afterwards.

The sim adds three optional saved fields to `Patron`: `party` (shared by friends), `visits` (set from the second visit) and `favourite`. `GameState.guestBook` holds guests who may return. `scared` on `Patron` and `Staff` marks somebody running or hiding. All of them must survive a save.

## Cross-system commands

Reached with `game.system<T>(name)`:

- `security`: `dispatch(alertId: number): boolean`, `dispatchTo(patronId: number): boolean`, `dismiss(alertId: number): void`, `setLockdown(on: boolean): boolean`, `rally(place: Place | null): void`
- `meta`: `save(): void`, `takeLoan(amount: number): boolean`, `repayLoan(amount: number): boolean`

## Debugging

`window.__nsc` exposes `{ game, stage, rig, views, skip(seconds) }`. `?new` starts a new casino, asking first if it would replace a save, and `?seed=7` fixes the seed.
