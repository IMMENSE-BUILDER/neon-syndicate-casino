import { describe, expect, it } from 'vitest';
import { starterState } from '../src/core/starter';
import { niceStep } from '../src/ui/charts';
import { clock, money, short, signed } from '../src/ui/dom';
import { FeedStore } from '../src/ui/feed';
import { expectedTake, stepBet } from '../src/ui/inspector';
import { readPrefs } from '../src/ui/prefs';

describe('formatting', () => {
  it('formats money, signs and times', () => {
    expect([money(-0.2), money(1234567), signed(-20), short(2_500_000), short(100_000), short(9_999), short(-12_340)]).toEqual(['$0', '$1,234,567', '-$20', '$2.5M', '$100K', '$9,999', '-$12.3K']);
    expect([clock(840), clock(1440), clock(1675)]).toEqual(['2:00 PM', '12:00 AM', '3:55 AM']);
    expect(niceStep(1000)).toBe(500);
  });
});

describe('bet controls', () => {
  it('steps along the scale and stops at the cap', () => {
    expect(stepBet(25, 1, 1000)).toBe(50);
    expect(stepBet(30, -1, 1000)).toBe(25);
    expect(stepBet(1000, 1, 1000)).toBe(1000);
    expect(stepBet(1, -1, 1000)).toBe(1);
  });
  it('predicts more take from a higher edge', () => {
    const b = starterState(7).buildings.find((x) => x.kind === 'roulette')!;
    expect(expectedTake(b, 0.1)).toBeCloseTo(expectedTake(b, 0.05) * 2);
  });
});

describe('feed', () => {
  it('merges two reports of one incident and expires old entries', () => {
    const f = new FeedStore();
    f.tick(0, new Set());
    f.push({ key: 'alert1', title: 'Card counting', severity: 'warn', icon: 'camera', alertId: 1 }, '');
    f.push({ told: true, key: 'CCTV alert', title: 'CCTV alert', severity: 'danger', icon: 'camera', alertId: 1 }, '');
    f.push({ key: 'x', title: 'Hello', severity: 'info', icon: 'bell' }, '');
    f.push({ key: 'x', title: 'Hello', severity: 'info', icon: 'bell' }, '');
    expect(f.live).toHaveLength(2);
    expect(f.log.find((x) => x.key === 'x')!.count).toBe(2);
    f.tick(500, new Set([1]));
    expect(f.live.map((x) => x.key)).toEqual(['alert1']);
    f.tick(501, new Set());
    expect(f.live).toHaveLength(0);
    expect(f.log).toHaveLength(2);
  });
});

describe('preferences', () => {
  it('ignores bad values', () => {
    const p = readPrefs('{"glow":"yes","guideDone":true,"lessons":["raid",4],"audio":{"master":9,"music":0.2,"muted":true}}');
    expect(p).toMatchObject({ glow: true, guideDone: true, lessons: ['raid'], audio: { master: 0.8, music: 0.2, muted: true } });
    expect(readPrefs('{bad').audio.master).toBe(0.8);
    expect(readPrefs('null').glow).toBe(true);
  });
});
