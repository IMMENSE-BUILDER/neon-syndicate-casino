import { WINGS } from '../core/floors';
import type { Game } from '../core/game';
import type { GameState } from '../core/types';

export interface Milestone {
  id: string;
  title: string;
  goal: string;
  reward: number;
  /** Current value and target. Done when current >= target. */
  progress: (s: GameState) => [number, number];
  format?: 'money' | 'stars';
}
export interface Chapter { id: string; name: string; summary: string; items: Milestone[] }

const vaultLevels = (s: GameState): number[] => Object.values(s.security.vaultUpgrades);
const atLevel = (s: GameState, n: number): number => s.buildings.filter((b) => b.level >= n).length;
const starGoal = (id: string, title: string, stars: number, reward: number): Milestone => ({
  id, title, goal: `Reach a ${stars}-star rating`, reward, format: 'stars',
  progress: (s) => [s.economy.stars >= stars - 0.05 ? stars : s.economy.stars, stars],
});

export const CHAPTERS: Chapter[] = [
  {
    id: 'open', name: 'Open for Business', summary: 'Fill the floor and find your footing.', items: [
      { id: 'guests-50', title: 'First Crowd', goal: 'Welcome 50 guests', reward: 15_000, progress: (s) => [s.totals.patrons, 50] },
      { id: 'jackpot-1', title: 'Bells Ringing', goal: 'Pay out a jackpot', reward: 10_000, progress: (s) => [s.totals.jackpots, 1] },
      { id: 'staff-32', title: 'Full House Staff', goal: 'Employ 32 people', reward: 20_000, progress: (s) => [s.staff.length, 32] },
      starGoal('star-3', 'Worth the Trip', 3, 60_000),
    ],
  },
  {
    id: 'name', name: 'Make a Name', summary: 'Grow past the lobby and stop the cheats.', items: [
      { id: 'cheats-3', title: 'Eye in the Sky', goal: 'Eject 3 cheats', reward: 40_000, progress: (s) => [s.totals.ejected, 3] },
      { id: 'wing-1', title: 'New Wing', goal: 'Open an expansion wing', reward: 50_000, progress: (s) => [s.wings.length, 1] },
      { id: 'level-20', title: 'Refurbished', goal: 'Have 20 items at level 2 or above', reward: 60_000, progress: (s) => [atLevel(s, 2), 20] },
      starGoal('star-3-5', 'Talk of the Strip', 3.5, 100_000),
    ],
  },
  {
    id: 'house', name: 'House of Whales', summary: 'Attract big money and protect it.', items: [
      { id: 'vault-5m', title: 'Heavy Pallets', goal: 'Hold $5M in the vault', reward: 80_000, format: 'money', progress: (s) => [s.economy.vault, 5_000_000] },
      { id: 'heist-1', title: 'Not Tonight', goal: 'Repel a rival heist', reward: 120_000, progress: (s) => [s.totals.heistsRepelled, 1] },
      { id: 'vault-kit', title: 'Hardened Vault', goal: 'Buy every vault upgrade once', reward: 100_000, progress: (s) => [vaultLevels(s).filter((v) => v > 0).length, 4] },
      starGoal('star-4', 'Four-Star Palace', 4, 250_000),
    ],
  },
  {
    id: 'crown', name: 'The Syndicate Crown', summary: 'Finish the resort and hold five stars.', items: [
      { id: 'wings-all', title: 'Every Door Open', goal: 'Open all wings', reward: 200_000, progress: (s) => [s.wings.length, WINGS.length] },
      { id: 'level3-20', title: 'Nothing but the Best', goal: 'Have 20 items at level 3', reward: 250_000, progress: (s) => [atLevel(s, 3), 20] },
      { id: 'vault-20m', title: 'Twenty Million Deep', goal: 'Hold $20M in the vault', reward: 400_000, format: 'money', progress: (s) => [s.economy.vault, 20_000_000] },
      starGoal('star-5', 'Five-Star Syndicate', 5, 1_000_000),
    ],
  },
];

export const MILESTONES = CHAPTERS.flatMap((c) => c.items);

export const currentChapter = (s: GameState): Chapter =>
  CHAPTERS.find((c) => c.items.some((m) => !s.economy.milestones.includes(m.id))) ?? CHAPTERS[CHAPTERS.length - 1];

export function checkMilestones(game: Game): void {
  const e = game.state.economy;
  for (const m of MILESTONES) {
    if (e.milestones.includes(m.id)) continue;
    const [now, target] = m.progress(game.state);
    if (now < target) continue;
    e.milestones.push(m.id);
    game.earn('event', m.reward);
    game.bus.emit('notify', { title: `Milestone: ${m.title}`, body: `${m.goal}. Reward $${m.reward.toLocaleString('en-US')}.`, severity: 'good' });
  }
}
