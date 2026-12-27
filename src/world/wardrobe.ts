import * as THREE from 'three';
import type { Agent } from '../core/types';
import type { Hair, Outfit, Prop } from './body';

/** Everything about a person that does not change from frame to frame. */
export interface Look {
  outfit: Outfit; hair: Hair; female: boolean;
  /** Skin, hair, main, second, shirt, accent. */
  colors: THREE.Color[];
  height: number; girth: number;
  extras: Prop[];
}

const SKIN = ['#f0c8a8', '#e4b08a', '#d29a70', '#b87a4e', '#8e5a36', '#6a4028', '#4a2c1c'];
const HAIR = ['#14100e', '#241812', '#3c2414', '#5e3a1e', '#8a5a2a', '#c49a56', '#8a8782', '#c8c4bc', '#6e2412'];
const SUIT = ['#1a1c24', '#22262e', '#1c2438', '#2e2c30', '#3a3630', '#3c3f46', '#4a3a2c', '#28323a', '#4a4e56'];
const GOWN = ['#8a0c1c', '#0f2f5e', '#123c2c', '#1a1218', '#b08a3e', '#5a1450', '#c8c2b6', '#0e4a58', '#a02c4e', '#7a6ab0'];
const CASUAL = ['#7a8a9c', '#b8a88a', '#5c6e54', '#a4503c', '#d4cec0', '#2e4a6a', '#8a3a48', '#c49038', '#3c3c42', '#6a94a8', '#d8b0a0', '#4a6a5a'];
const TROUSER = ['#2a3448', '#3a3a3e', '#6a5e4a', '#1c1e24', '#8a7e68', '#45506a'];
const TIE = ['#7a1020', '#1c3a6a', '#5a4a1c', '#2c5a3c', '#3c2050', '#a08030'];

const rnd = (look: number, k: number): number => { const s = Math.sin((look % 99991) * 0.7391 + k * 19.19) * 43758.5453; return s - Math.floor(s); };

export function lookOf(a: Agent, underground: boolean): Look {
  const r = (k: number): number => rnd(a.look, k);
  const pick = <T>(l: readonly T[], k: number): T => l[Math.floor(r(k) * l.length)];
  let female = r(1) < 0.48;
  let outfit: Outfit = 'suit';
  let hair: Hair | null = null;
  let main = pick(SUIT, 5), second = '', shirt = pick(['#f2f0ea', '#e6ecf4', '#efe6dc', '#ccd8ea'], 6), accent = pick(TIE, 7);
  const extras: Prop[] = [];
  if (a.type === 'patron') {
    // Trench coats are a tell, not proof: a few honest regulars wear one too.
    const shady = a.tier === 'cheater' ? a.exposed || r(9) < 0.75 : a.tier === 'regular' && r(9) < 0.07;
    const tier = a.tier === 'cheater' ? a.coverTier : a.tier;
    if (shady) { female = false; outfit = 'trench'; hair = 'fedora'; main = pick(['#7a6444', '#5e5440', '#4a463e'], 5); second = '#26262a'; accent = pick(['#4a3c2a', '#38342e'], 7); }
    else if (tier === 'whale') { outfit = female ? 'gown' : 'tux'; if (female) { main = pick(GOWN, 5); accent = pick(['#d8b050', '#d8d4cc', main], 7); } else { main = pick(['#0f1014', '#0f1014', '#141a2c', '#e8e2d4', '#3a0c18'], 5); second = '#0f1014'; accent = '#0c0c0e'; } }
    else if (tier === 'tourist') { outfit = female ? (r(10) < 0.4 ? 'cocktail' : 'blouse') : 'casual'; main = pick(CASUAL, 5); second = pick(TROUSER, 8); accent = female ? '#2a1c18' : pick(CASUAL, 7); shirt = '#e8e4da'; }
    else if (female) { outfit = r(10) < 0.35 ? 'gown' : r(10) < 0.75 ? 'cocktail' : 'blouse'; main = pick(GOWN, 5); second = pick(TROUSER, 8); accent = pick(['#1a1416', '#c8a040', '#6a1a24'], 7); }
    else { outfit = r(10) < 0.72 ? 'suit' : r(10) < 0.84 ? 'tux' : 'casual'; second = r(11) < 0.7 ? main : pick(TROUSER, 8); if (outfit === 'casual') main = pick(CASUAL, 5); }
  } else if (a.type === 'staff') switch (a.role) {
    case 'dealer': outfit = 'waistcoat'; main = '#14141a'; second = '#17171c'; shirt = '#f4f1ea'; accent = '#0f0f12'; break;
    case 'cashier': outfit = 'waistcoat'; main = '#5a0f1e'; second = '#1a1a20'; shirt = '#f4f1ea'; accent = '#c79a3e'; break;
    case 'waitress': female = true; outfit = 'waitress'; main = '#141318'; second = '#141318'; shirt = '#f2eee6'; accent = '#0f0e12'; hair = pick(['bun', 'bob', 'long'], 3); break;
    case 'pitBoss': female = false; outfit = 'suit'; main = '#26304a'; second = '#26304a'; shirt = '#f2f0ea'; accent = '#c89a3a'; extras.push('earpiece'); break;
    case 'courier': outfit = 'coverall'; main = '#2c3a4a'; accent = '#c8982c'; hair = 'cap'; female = false; break;
    case 'technician': outfit = 'coverall'; main = '#3a5a86'; accent = '#e07a1c'; hair = 'cap'; female = false; break;
    case 'guard':
      female = false; extras.push('earpiece');
      if (underground) { outfit = 'tactical'; main = '#23344c'; second = '#18202c'; accent = '#d8e2ec'; hair = 'cap'; }
      else { outfit = 'suit'; main = '#101216'; second = '#101216'; shirt = '#e8eaee'; accent = '#101216'; }
  } else if (a.disguised) {
    outfit = a.job === 'saboteur' ? 'coverall' : 'suit'; female = false;
    if (outfit === 'coverall') { main = '#4a5058'; accent = '#8a8f96'; hair = 'cap'; } else second = main;
  } else {
    outfit = 'tactical'; female = false; hair = 'mask'; accent = a.job === 'boss' ? '#d02030' : '#3a3f46';
    main = a.job === 'boss' ? '#3a0d14' : '#1c1f1e'; second = '#16181a';
    if (a.loot > 0) extras.push('bag');
  }
  second ||= main;
  hair ??= female ? pick(['long', 'long', 'bun', 'bob'], 3) : pick(['crop', 'crop', 'part', 'part', 'bald'], 3);
  const old = hair === 'bald' ? 0.4 : 0.16;
  const tone = Math.floor(r(2) * SKIN.length);
  const strand = r(4) < old ? pick(['#8a8782', '#c8c4bc'], 12) : tone > 3 ? HAIR[Math.floor(r(4) * 3)] : pick(HAIR, 4);
  return {
    outfit, hair, female, extras,
    colors: [SKIN[tone], strand, main, second, shirt, accent].map((c) => new THREE.Color(c)),
    height: (female ? 0.945 : 1.0) + (r(13) - 0.5) * 0.11, girth: 0.94 + r(14) ** 2 * (female ? 0.16 : 0.3),
  };
}
