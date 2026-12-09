import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { cvOfLn, hrvIndicator, hrvMessages, type HrvReading } from './hrv-trend';

const START = '2026-01-01';

function days(values: Array<number | null>, extra: (index: number) => Partial<HrvReading> = () => ({})): HrvReading[] {
  return values.map((value, index) => ({ date: addDays(START, index), hrvRmssd: value, ...extra(index) }));
}

/** Alternating around `center` so the SD is not zero. */
function steady(count: number, center = 50, swing = 5): number[] {
  return Array.from({ length: count }, (_, index) => (index % 2 === 0 ? center + swing : center - swing));
}

const lastDate = (readings: HrvReading[]) => readings[readings.length - 1].date;

describe('HRV indicator', () => {
  it('has nothing to say without rMSSD', () => {
    expect(hrvIndicator([], '2026-02-01').status).toBe('empty');
    expect(hrvIndicator(days([null, null, 0, -5]), '2026-01-10').status).toBe('empty');
  });

  it('shows building baseline until 14 mornings, counting what exists', () => {
    const readings = days(steady(13));
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.status).toBe('building');
    expect(result.n).toBe(13);
    expect(result.now).toBeNull();
    expect(result.flags.sustainedDrop).toBe(false);
    expect(result.signalWhileBuilding).not.toBeNull();

    const fourteen = days(steady(14));
    const ready = hrvIndicator(fourteen, lastDate(fourteen));
    expect(ready.status).toBe('ready');
    expect(ready.n).toBe(14);
    expect(ready.now).not.toBeNull();
  });

  it('uses ln rMSSD: baseline, ±0.5 SD band, and 7-day signal', () => {
    const values = steady(20, 50, 5);
    const readings = days(values);
    const result = hrvIndicator(readings, lastDate(readings));
    const logs = values.map(Math.log);
    const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
    const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1));
    expect(result.now!.base).toBeCloseTo(Math.exp(mean), 6);
    expect(result.now!.lo).toBeCloseTo(Math.exp(mean - 0.5 * sd), 6);
    expect(result.now!.hi).toBeCloseTo(Math.exp(mean + 0.5 * sd), 6);
    const recent = logs.slice(-7);
    expect(result.now!.signal).toBeCloseTo(Math.exp(recent.reduce((a, b) => a + b, 0) / 7), 6);
    expect(result.now!.position).toBe('within');
  });

  it('only counts the 60 days ending on the day being read', () => {
    const values = [...Array.from({ length: 30 }, () => 500), ...steady(60, 50, 5)];
    const readings = days(values);
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.n).toBe(60);
    expect(result.now!.base).toBeLessThan(60);
  });

  it('flags a sustained drop after 3 mornings with the 7-day mean below the band', () => {
    const calm = steady(40, 60, 4);
    const drop = [30, 28, 26, 25, 25, 24, 24];
    const readings = days([...calm, ...drop]);
    const results = drop.map((_, index) => hrvIndicator(readings, addDays(START, calm.length + index)));
    const streaks = results.map((item) => item.streak);
    // 7-day mean needs time to sink under the band; once it does the streak climbs by one a day.
    const firstBelow = streaks.findIndex((value) => value > 0);
    expect(firstBelow).toBeGreaterThanOrEqual(0);
    const final = results[results.length - 1];
    expect(final.streak).toBeGreaterThanOrEqual(3);
    expect(final.flags.sustainedDrop).toBe(true);
    expect(results.find((item) => item.streak === 2)?.flags.sustainedDrop ?? false).toBe(false);
    const messages = hrvMessages(final);
    expect(messages[0].title).toBe('Sustained HRV drop: consider extended rest');
    expect(messages[0].level).toBe('warn');
  });

  it('does not flag a single low day or a quick bounce back', () => {
    const readings = days([...steady(40, 60, 4), 20]);
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.flags.sustainedDrop).toBe(false);
    expect(hrvMessages(result).map((m) => m.title)).not.toContain('Sustained HRV drop: consider extended rest');
  });

  it('makes the drop stronger when resting HR is also above its 60-day baseline', () => {
    const calm = steady(40, 60, 4);
    const drop = [30, 28, 26, 25, 25, 24, 24, 24];
    const values = [...calm, ...drop];
    const withRaisedHr = days(values, (index) => ({ restingHr: index < calm.length ? 50 + (index % 2) : 58 }));
    const flat = days(values, (index) => ({ restingHr: 50 + (index % 2) }));
    const strong = hrvIndicator(withRaisedHr, lastDate(withRaisedHr));
    const plain = hrvIndicator(flat, lastDate(flat));
    expect(strong.flags.sustainedDrop).toBe(true);
    expect(strong.rhr?.raised).toBe(true);
    expect(strong.flags.strong).toBe(true);
    expect(hrvMessages(strong)[0].level).toBe('strong');
    expect(plain.flags.sustainedDrop).toBe(true);
    expect(plain.rhr?.raised).toBe(false);
    expect(plain.flags.strong).toBe(false);
  });

  it('notes possible overreach when the 7-day mean is above the band and fatigue is high', () => {
    const calm = steady(40, 50, 4);
    const high = [90, 92, 95, 95, 96, 96, 96];
    const values = [...calm, ...high];
    const tired = days(values, (index) => ({ fatigue: index >= values.length - 2 ? 4 : 2 }));
    const fine = days(values, () => ({ fatigue: 1 }));
    const a = hrvIndicator(tired, lastDate(tired));
    const b = hrvIndicator(fine, lastDate(fine));
    expect(a.now!.position).toBe('above');
    expect(a.flags.overreach).toBe(true);
    expect(hrvMessages(a).map((m) => m.title)).toContain('Possible overreach');
    expect(b.flags.overreach).toBe(false);
  });

  it('notes rising day-to-day variation against the 60-day typical', () => {
    const calm = steady(50, 55, 1.5);
    const wild = [40, 75, 38, 80, 42, 78, 40];
    const readings = days([...calm, ...wild]);
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.cv).not.toBeNull();
    expect(result.cv!.rising).toBe(true);
    expect(result.flags.cvRising).toBe(true);
    const quiet = days(steady(57, 55, 1.5));
    expect(hrvIndicator(quiet, lastDate(quiet)).cv!.rising).toBe(false);
    expect(cvOfLn(days([50, 50, 50]), '2026-01-03')).toBeNull();
  });

  it('pauses flags when the latest rMSSD is stale and ignores later days', () => {
    const readings = days([...steady(40, 60, 4), 30, 28, 26, 25, 25, 24, 24]);
    const end = lastDate(readings);
    expect(hrvIndicator(readings, end).flags.sustainedDrop).toBe(true);
    const later = hrvIndicator(readings, addDays(end, 6));
    expect(later.stale).toBe(true);
    expect(later.flags.sustainedDrop).toBe(false);
    const earlier = hrvIndicator(readings, addDays(START, 39));
    expect(earlier.latestDate).toBe(addDays(START, 39));
    expect(earlier.flags.sustainedDrop).toBe(false);
  });

  it('skips missing mornings instead of filling them', () => {
    const values: Array<number | null> = steady(40, 50, 5).map((value, index) => (index % 5 === 3 ? null : value));
    const readings = days(values);
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.n).toBe(values.filter((value) => value != null).length);
    expect(result.status).toBe('ready');
  });
});

describe('sick days in the HRV indicator', () => {
  it('leaves sick days out of the 60-day baseline but keeps them in the 7-day signal', () => {
    const healthy = steady(30, 50, 4);
    const readings: HrvReading[] = healthy.map((value, index) => ({ date: addDays(START, index), hrvRmssd: value }));
    const end = lastDate(readings);
    const plain = hrvIndicator(readings, end);

    // Same values, but mark three of them sick: baseline should match a set with those readings removed.
    const marked = readings.map((reading, index) => (index < 3 ? { ...reading, sick: true } : reading));
    const removed = readings.filter((_, index) => index >= 3);
    const flagged = hrvIndicator(marked, end);
    const without = hrvIndicator(removed, end);
    expect(flagged.n).toBe(27);
    expect(flagged.now!.base).toBeCloseTo(without.now!.base, 8);
    expect(flagged.now!.lo).toBeCloseTo(without.now!.lo, 8);
    expect(flagged.now!.signal).toBeCloseTo(plain.now!.signal, 8);
  });

  it('keeps a sick day in the 7-day signal so illness still shows as a drop', () => {
    const values = [...steady(30, 60, 3), 30, 28, 27, 26, 26, 25, 25];
    const readings: HrvReading[] = values.map((value, index) => ({
      date: addDays(START, index),
      hrvRmssd: value,
      sick: index >= 30,
    }));
    const result = hrvIndicator(readings, lastDate(readings));
    expect(result.now!.position).toBe('below');
    expect(result.flags.sustainedDrop).toBe(true);
  });
});
