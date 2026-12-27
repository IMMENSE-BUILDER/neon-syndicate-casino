import type { Building, GameKind, Patron, PatronTier, Staff } from '../core/types';
import { money } from './context';
import { firstName } from './guests';
import { rigging } from './odds';

/** Stable choice that still changes from one hand to the next. */
const say = (p: Patron, lines: string[]): string => lines[(p.look + p.hands * 7) % lines.length];

const ARRIVE: Record<PatronTier, string[]> = {
  tourist: ['What a place. Where do I start?', 'Look at those chandeliers!', 'One photo of the fountain, then the slots.', 'I set aside this much and not a dollar more.'],
  regular: ['Tonight feels lucky.', 'Let me see who is dealing.', 'A quick lap, then a proper table.', 'Work is done. Cards now.'],
  whale: ['I trust my usual table is ready.', 'Somebody take my coat.', 'The private room had better be quiet.'],
  cheater: ['Tonight feels lucky.', 'Busy night. Good.', 'Just here to relax.'],
};
export const arriving = (p: Patron): string => {
  if (p.visits) return p.tier === 'whale' ? `Visit number ${p.visits}. They should know my drink by now.` : say(p, [`Back again. Visit number ${p.visits}.`, 'Same place, new luck.', 'It feels like home in here.']);
  return p.party !== undefined && p.tier === 'tourist' ? say(p, ['Stay close, everyone!', 'First round is on whoever wins.', 'This was a great idea.']) : say(p, ARRIVE[p.tier]);
};

const WIN: Record<PatronTier, string[]> = {
  tourist: ['I actually won!', 'Wait until I tell them at home.', 'That pays for dinner.'],
  regular: ['That is how you play it.', 'Good. Now build on it.', 'Paid at last.'],
  whale: ['Acceptable. Again.', 'Now we are playing.', 'A fair start.'],
  cheater: ['Nice and easy.', 'Not bad.', 'I will take it.'],
};
const LOSE: Record<PatronTier, string[]> = {
  tourist: ['Oh well, it is a holiday.', 'That went fast.', 'Maybe the next one.'],
  regular: ['The next one is mine.', 'I have seen worse shoes.', 'Patience.'],
  whale: ['Pocket change.', 'The night is long.', 'Raise the limit and I will get it back.'],
  cheater: ['Fine. It happens.', 'Next one.', 'No matter.'],
};
const GAME_WIN: Partial<Record<GameKind, string>> = { blackjack: 'Dealer busts. Beautiful.', roulette: 'My number came in!', poker: 'They folded to nothing.', slots: 'Three in a row!' };
const GAME_LOSE: Partial<Record<GameKind, string>> = { blackjack: 'Another twenty-one for the dealer.', roulette: 'One pocket off.', poker: 'I should have folded.', slots: 'So close on that last reel.' };

export function playing(p: Patron, b: Building, net: number, streak: number, dealer: Staff | null): string {
  const kind = b.kind as GameKind;
  if (rigging(kind, b.houseEdge) > 0.7 && p.mood < 0.5) return 'These odds feel rigged.';
  if (streak <= -4) return dealer ? `Four in a row. ${firstName(dealer.name)} is bad luck.` : 'Four in a row. This machine hates me.';
  if (streak >= 3) return 'I cannot lose tonight!';
  if (p.thirst > 0.6 && p.hands % 3 === 1) return 'Where does a player get a drink around here?';
  if (p.hands % 5 === 2) {
    if (p.bankroll > p.startBankroll * 1.5) return `Up ${money(p.bankroll - p.startBankroll)}. Keep it going.`;
    if (p.bankroll < p.startBankroll * 0.4) return 'I should slow down before it is all gone.';
  }
  if (dealer && p.hands % 6 === 4) {
    if (dealer.skill > 0.72) return say(p, [`${firstName(dealer.name)} deals a lovely game.`, `I would follow ${firstName(dealer.name)} to any table.`]);
    if (dealer.skill < 0.48) return say(p, [`${firstName(dealer.name)} must be new. This is slow.`, 'Come on, deal already.']);
  }
  if (!net) return 'A push. Still in it.';
  if (p.hands % 3 === 0) return net > 0 ? `Won ${money(net)}. Nice.` : `There goes ${money(-net)}.`;
  const own = net > 0 ? GAME_WIN[kind] : GAME_LOSE[kind];
  return say(p, [...(net > 0 ? WIN : LOSE)[p.tier], ...(own ? [own] : [])]);
}

export const strolling = (p: Patron, what: string): string => say(p, [`Hold on, look at this ${what}.`, `Take my picture with the ${what}!`, 'You do not see that at home.']);
export const watching = (p: Patron): string => say(p, ['Just watching for now.', 'I like to see how a table runs first.', 'Let me get a feel for this one.']);
