import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import {
  applySuggestion,
  bandFor,
  defaultWeights,
  mainWorkoutByDate,
  MIN_BASELINE_DAYS,
  sampleStd,
  scoreDay,
  suggestWeights,
  type MetricReading,
  type WorkoutPair,
} from './score';
import { FATIGUE, FEELING, METRICS, MOOD, SLEEP_QUALITY, SORENESS, STRESS, metricMeta } from './scales';
import type { MetricKey, Settings } from './types';

function settings(weights = defaultWeights()): Settings {
  return { baselineDays: 42, weights, weeklyKjTarget: null };
}

function series(key: MetricKey, dates: string[], values: number[], today: { date: string; value: number }): MetricReading[] {
  return [
    ...dates.map((date, index) => ({ date, [key]: values[index] })),
    { date: today.date, [key]: today.value },
  ];
}

describe('score math', () => {
  it('keeps Kaden’s scale labels and the readiness direction', () => {
    expect(SLEEP_QUALITY.map((option) => `${option.value} ${option.label}`)).toEqual([
      '1 Horrible',
      '2 Poor',
      '3 Bad',
      '4 Average',
      '5 Good',
      '6 Better',
      '7 Best',
    ]);
    expect(SORENESS.map((option) => `${option.value} ${option.label}`)).toEqual([
      '1 None',
      '2 Extremely Low',
      '3 Very Low',
      '4 Low',
      '5 Moderately Low',
      '6 Moderate',
      '7 Moderately High',
      '8 High',
    ]);
    expect(FATIGUE.map((option) => `${option.value} ${option.label}`)).toEqual([
      '0 None',
      '1 Very Low',
      '2 Low',
      '3 Average',
      '4 High',
      '5 Very High',
    ]);
    expect(STRESS.map((option) => `${option.value} ${option.label}`)).toEqual([
      '1 None',
      '2 Very Low',
      '3 Low',
      '4 Average',
      '5 High',
      '6 Very High',
      '7 Extreme',
    ]);
    expect(MOOD.map((option) => `${option.value} ${option.label}`)).toEqual([
      '1 Worse than normal',
      '2 Normal',
      '3 Better than normal',
    ]);
    expect(FEELING.map((option) => `${option.value} ${option.label}`)).toEqual([
      '1 Horrible',
      '2 Extremely Poor',
      '3 Poor',
      '4 Bad',
      '5 Below Average',
      '6 Above Average',
      '7 Good',
      '8 Superior',
    ]);
    expect(metricMeta('sleepQuality').higherIsBetter).toBe(true);
    expect(metricMeta('soreness').higherIsBetter).toBe(false);
    expect(metricMeta('fatigue').higherIsBetter).toBe(false);
    expect(metricMeta('fatigue').defaultWeight).toBe(metricMeta('soreness').defaultWeight);
    expect(metricMeta('stress').higherIsBetter).toBe(false);
    expect(metricMeta('mood').higherIsBetter).toBe(true);
    expect(metricMeta('feeling').higherIsBetter).toBe(true);
    expect(defaultWeights().fatigue).toBe(1.5);
  });

  it('starts with overall feeling weighted highest and leaves HRV out of the score', () => {
    const weights = defaultWeights() as Record<string, number>;
    const highest = Math.max(...Object.values(weights));
    expect(weights.feeling).toBe(highest);
    expect(weights.feeling).toBeGreaterThan(weights.restingHr);
    expect(weights.hrvRmssd).toBeUndefined();
    expect(weights.hrvSdnn).toBeUndefined();
    expect(Object.keys(weights).sort()).toEqual(['feeling', 'fatigue', 'mood', 'restingHr', 'sleepQuality', 'soreness', 'stress'].sort());
  });

  it('ignores rMSSD and SDNN even when a day has them and a stale weight is saved', () => {
    const dates = Array.from({ length: 10 }, (_, index) => addDays('2026-08-01', index));
    const base: MetricReading[] = dates.map((date, index) => ({ date, restingHr: 50 + (index % 3), feeling: 5 + (index % 2) }));
    const today = { date: '2026-08-11', restingHr: 52, feeling: 6 };
    const plain = scoreDay([...base, today], '2026-08-11', settings());
    const staleSettings: Settings = { baselineDays: 42, weights: { ...defaultWeights(), hrvRmssd: 3, hrvSdnn: 1.5 } as Settings['weights'], weeklyKjTarget: null };
    const withHrv = scoreDay(
      [
        ...base.map((entry, index) => ({ ...entry, hrvRmssd: 40 + index * 3, hrvSdnn: 60 + index })),
        { ...today, hrvRmssd: 5, hrvSdnn: 10 },
      ],
      '2026-08-11',
      staleSettings,
    );
    expect(withHrv.score).toBe(plain.score);
    expect(withHrv.contributions.map((item) => item.key as string)).not.toContain('hrvRmssd');
    expect(withHrv.contributions.map((item) => item.key as string)).not.toContain('hrvSdnn');
  });

  it('keeps the scale: remaining weights are normalized so points still sum to score minus 50', () => {
    const dates = Array.from({ length: 10 }, (_, index) => addDays('2026-09-01', index));
    const entries: MetricReading[] = dates.map((date, index) => ({
      date,
      restingHr: 50 + (index % 4),
      sleepQuality: 3 + (index % 3),
      soreness: 1 + (index % 4),
      fatigue: index % 3,
      stress: 2 + (index % 3),
      mood: 1 + (index % 3),
      feeling: 4 + (index % 4),
    }));
    entries.push({ date: '2026-09-11', restingHr: 49, sleepQuality: 6, soreness: 2, fatigue: 1, stress: 2, mood: 3, feeling: 7 });
    const result = scoreDay(entries, '2026-09-11', settings());
    expect(result.contributions).toHaveLength(7);
    const total = result.contributions.reduce((sum, item) => sum + item.points, 0);
    expect(result.score).toBeCloseTo(50 + total, 8);
  });

  it('computes a hand-checked z-score and maps it to 50 + 15z', () => {
    const dates = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07'];
    const values = [40, 50, 60, 70, 80, 90, 100];
    const entries = series('feeling', dates, values, { date: '2026-01-08', value: 100 });
    const sd = Math.sqrt(2800 / 6);
    expect(sampleStd(values)).toBeCloseTo(sd, 8);
    const z = 30 / sd;
    const result = scoreDay(entries, '2026-01-08', settings());
    expect(result.status).toBe('ready');
    expect(result.weightedMeanZ).toBeCloseTo(z, 8);
    expect(result.score).toBeCloseTo(50 + 15 * z, 8);
    expect(result.contributions).toHaveLength(1);
    expect(result.contributions[0].points).toBeCloseTo(15 * z, 8);
    expect(result.contributions[0].points).toBeCloseTo((result.score ?? 0) - 50, 8);
    expect(result.band).toBe('green');
  });

  it('inverts soreness and resting HR so worse values lower the score', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-02-01', index));
    const sore = scoreDay(
      series('soreness', dates, [1, 2, 1, 2, 1, 2, 1], { date: '2026-02-08', value: 8 }),
      '2026-02-08',
      settings(),
    );
    expect(sore.status).toBe('ready');
    expect(sore.contributions[0].z).toBeLessThan(0);
    expect(sore.contributions[0].points).toBeLessThan(0);
    expect(sore.score).toBeLessThan(50);

    const hr = scoreDay(
      series('restingHr', dates, [45, 46, 44, 45, 46, 45, 44], { date: '2026-02-08', value: 60 }),
      '2026-02-08',
      settings(),
    );
    expect(hr.contributions[0].points).toBeLessThan(0);
    expect(metricMeta('soreness').higherIsBetter).toBe(false);
    expect(metricMeta('fatigue').higherIsBetter).toBe(false);
    expect(metricMeta('stress').higherIsBetter).toBe(false);
    expect(metricMeta('hrvRmssd').higherIsBetter).toBe(true);
    expect(METRICS.map((metric) => metric.key as string)).not.toContain('hrvRmssd');
  });

  it('inverts fatigue so a higher value lowers the score', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-07-01', index));
    const high = scoreDay(
      series('fatigue', dates, [1, 2, 1, 2, 1, 2, 1], { date: '2026-07-08', value: 5 }),
      '2026-07-08',
      settings(),
    );
    expect(high.status).toBe('ready');
    expect(high.contributions[0].key).toBe('fatigue');
    expect(high.contributions[0].z).toBeLessThan(0);
    expect(high.contributions[0].points).toBeLessThan(0);
    expect(high.score).toBeLessThan(50);

    const low = scoreDay(
      series('fatigue', dates, [4, 5, 4, 5, 4, 5, 4], { date: '2026-07-08', value: 1 }),
      '2026-07-08',
      settings(),
    );
    expect(low.contributions[0].z).toBeGreaterThan(0);
    expect(low.score).toBeGreaterThan(50);
  });

  it('treats fatigue 0 as None, better than Very Low, without remapping 1–5', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-07-01', index));
    const baseline = [2, 3, 2, 3, 2, 3, 2];
    const none = scoreDay(
      series('fatigue', dates, baseline, { date: '2026-07-08', value: 0 }),
      '2026-07-08',
      settings(),
    );
    const veryLow = scoreDay(
      series('fatigue', dates, baseline, { date: '2026-07-08', value: 1 }),
      '2026-07-08',
      settings(),
    );
    expect(none.status).toBe('ready');
    expect(none.contributions[0].value).toBe(0);
    expect(none.contributions[0].z).toBeGreaterThan(veryLow.contributions[0].z);
    expect(none.score).toBeGreaterThan(veryLow.score!);
    expect(none.score).toBeGreaterThanOrEqual(0);
    expect(none.score).toBeLessThanOrEqual(100);

    // Stored 1 still means Very Low and scores the same as it did on the 1–5 scale.
    expect(veryLow.contributions[0].value).toBe(1);
    expect(veryLow.score).toBeGreaterThan(50);
  });

  it('scores the other metrics when fatigue is missing', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-08-01', index));
    const entries = series('feeling', dates, [50, 52, 48, 51, 49, 50, 53], { date: '2026-08-08', value: 60 });
    const result = scoreDay(entries, '2026-08-08', settings());
    expect(result.status).toBe('ready');
    expect(result.contributions.map((item) => item.key)).toEqual(['feeling']);
    expect(result.score).toBeGreaterThan(50);

    const explicit = entries.map((entry) => ({ ...entry, fatigue: null }));
    expect(scoreDay(explicit, '2026-08-08', settings()).score).toBe(result.score);
  });

  it('suggests a fatigue weight from the inverted scale', () => {
    const entries: MetricReading[] = [];
    const workouts: WorkoutPair[] = [];
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-09-01', i);
      const quality = (i % 5) + 1;
      entries.push({ date, fatigue: 6 - quality });
      workouts.push({ date, quality });
    }
    const suggestion = suggestWeights(entries, workouts, settings());
    const fatigue = suggestion.rows.find((row) => row.key === 'fatigue')!;
    expect(fatigue.pairs).toBe(40);
    expect(fatigue.r).toBeGreaterThan(0.9);
    expect(fatigue.proposed).toBeGreaterThan(0);
  });

  it('uses only the previous window and ignores the morning being scored', () => {
    const entries: MetricReading[] = [
      { date: '2026-01-17', feeling: 999 },
      ...Array.from({ length: 7 }, (_, index) => ({ date: addDays('2026-01-18', index), feeling: 50 })),
      { date: '2026-03-01', feeling: 50 },
    ];
    const result = scoreDay(entries, '2026-03-01', settings());
    expect(result.status).toBe('ready');
    expect(result.score).toBe(50);
    expect(result.contributions[0].baselineN).toBe(7);
    expect(result.contributions[0].mean).toBe(50);
  });

  it('says building baseline before seven prior days', () => {
    const dates = Array.from({ length: MIN_BASELINE_DAYS - 1 }, (_, index) => addDays('2026-04-01', index));
    const result = scoreDay(
      series('feeling', dates, dates.map(() => 6), { date: addDays(dates.at(-1)!, 1), value: 8 }),
      addDays(dates.at(-1)!, 1),
      settings(),
    );
    expect(result.status).toBe('building');
    expect(result.score).toBeNull();
    expect(result.waiting[0].have).toBe(6);
    expect(result.waiting[0].reason).toBe('baseline');
  });

  it('splits points across weights and clamps the ends', () => {
    const dates = Array.from({ length: 7 }, (_, index) => addDays('2026-05-01', index));
    const entries: MetricReading[] = dates.map((date, index) => ({
      date,
      sleepQuality: 3 + (index % 3),
      feeling: index % 2 === 0 ? 5 : 3,
    }));
    entries.push({ date: '2026-05-08', sleepQuality: 7, feeling: 1 });
    const weights = defaultWeights();
    weights.sleepQuality = 3;
    weights.feeling = 1;
    for (const key of Object.keys(weights) as (keyof typeof weights)[]) {
      if (key !== 'sleepQuality' && key !== 'feeling') weights[key] = 0;
    }
    const result = scoreDay(entries, '2026-05-08', settings(weights));
    expect(result.status).toBe('ready');
    const points = result.contributions.reduce((sum, item) => sum + item.points, 0);
    const raw = 50 + points;
    expect(result.score).toBeCloseTo(Math.min(100, Math.max(0, raw)), 8);
    expect(result.contributions.find((item) => item.key === 'sleepQuality')!.points).toBeGreaterThan(0);
    expect(result.contributions.find((item) => item.key === 'feeling')!.points).toBeLessThan(0);

    const extreme = scoreDay(
      series('feeling', dates, [40, 42, 38, 41, 39, 40, 43], { date: '2026-05-08', value: 400 }),
      '2026-05-08',
      settings(),
    );
    expect(extreme.score).toBe(100);
    const floor = scoreDay(
      series('feeling', dates, [80, 82, 78, 81, 79, 80, 83], { date: '2026-05-08', value: 5 }),
      '2026-05-08',
      settings(),
    );
    expect(floor.score).toBe(0);
    expect(bandFor(0)).toBe('red');
    expect(bandFor(39.9)).toBe('red');
    expect(bandFor(40)).toBe('amber');
    expect(bandFor(64.9)).toBe('amber');
    expect(bandFor(65)).toBe('green');
  });

  it('suggests weights from 40 paired days and does not apply them', () => {
    const entries: MetricReading[] = [];
    const workouts: { date: string; quality: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-01-01', i);
      const feeling = (i % 8) + 1;
      entries.push({ date, feeling, soreness: 9 - feeling });
      workouts.push({ date, quality: feeling });
    }
    const current = settings();
    const snapshot = structuredClone(current);
    const suggestion = suggestWeights(entries, workouts, current);
    expect(current).toEqual(snapshot);
    expect(suggestion.ready).toBe(true);
    expect(suggestion.pairedDays).toBe(40);
    const feeling = suggestion.rows.find((row) => row.key === 'feeling')!;
    const soreness = suggestion.rows.find((row) => row.key === 'soreness')!;
    expect(feeling.r).toBeGreaterThan(0.9);
    expect(feeling.proposed).toBeGreaterThan(0);
    expect(soreness.r).toBeGreaterThan(0.9);
    expect(soreness.proposed).toBeGreaterThan(0);

    const tooSoon = suggestWeights(entries.slice(0, 39), workouts.slice(0, 39), current);
    expect(tooSoon.ready).toBe(false);
    expect(tooSoon.rows.every((row) => row.proposed == null)).toBe(true);

    const applied = applySuggestion(current, suggestion);
    expect(applied).not.toBe(current);
    expect(applied.weights.feeling).toBe(feeling.proposed);
    expect(current.weights.feeling).toBe(snapshot.weights.feeling);
  });

  it('gives a negative correlation a proposed weight of zero', () => {
    const entries: MetricReading[] = [];
    const workouts: { date: string; quality: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-06-01', i);
      const feeling = (i % 8) + 1;
      entries.push({ date, feeling });
      workouts.push({ date, quality: 10 - feeling });
    }
    const suggestion = suggestWeights(entries, workouts, settings());
    const feeling = suggestion.rows.find((row) => row.key === 'feeling')!;
    expect(feeling.r).toBeLessThan(0);
    expect(feeling.proposed).toBe(0);
  });

  it('uses only the higher-kilojoule workout when a day has two sessions', () => {
    const entries: MetricReading[] = [];
    const workouts: WorkoutPair[] = [];
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-03-01', i);
      const feeling = (i % 8) + 1;
      entries.push({ date, feeling });
      workouts.push({
        date,
        quality: 10 - feeling,
        kj: 40,
        movingSeconds: 600,
        updatedAt: `${date}T18:00:00.000Z`,
      });
      workouts.push({
        date,
        quality: feeling,
        kj: 900,
        movingSeconds: 5400,
        updatedAt: `${date}T07:00:00.000Z`,
      });
    }
    const suggestion = suggestWeights(entries, workouts, settings());
    const feeling = suggestion.rows.find((row) => row.key === 'feeling')!;
    expect(suggestion.pairedDays).toBe(40);
    expect(feeling.r).toBeGreaterThan(0.9);
    expect(feeling.proposed).toBeGreaterThan(0);
  });
});

describe('main workout of the day', () => {
  it('picks the higher-kj log when two workouts share a date', () => {
    const picked = mainWorkoutByDate([
      { id: 'row', date: '2026-11-21', quality: 5, kj: 80, movingSeconds: 600, updatedAt: '2026-11-21T20:00:00.000Z' },
      { id: 'ride', date: '2026-11-21', quality: 7, kj: 900, movingSeconds: 5400, updatedAt: '2026-11-21T07:00:00.000Z' },
    ]);
    expect(picked.get('2026-11-21')?.id).toBe('ride');
  });

  it('lets a manual main override a longer ride', () => {
    const picked = mainWorkoutByDate([
      { id: 'row', date: '2026-11-21', quality: 3, kj: 40, movingSeconds: 600, isMain: true, updatedAt: '2026-11-21T08:00:00.000Z' },
      { id: 'ride', date: '2026-11-21', quality: 9, kj: 1200, movingSeconds: 9000, updatedAt: '2026-11-21T18:00:00.000Z' },
    ]);
    expect(picked.get('2026-11-21')?.id).toBe('row');
  });

  it('uses the longest moving time when kilojoules are missing', () => {
    const picked = mainWorkoutByDate([
      { id: 'short', date: '2026-11-21', quality: 5, kj: null, movingSeconds: 600, updatedAt: '2026-11-21T20:00:00.000Z' },
      { id: 'long', date: '2026-11-21', quality: 7, movingSeconds: 5000, updatedAt: '2026-11-21T09:00:00.000Z' },
    ]);
    expect(picked.get('2026-11-21')?.id).toBe('long');

    const kjBeatsTime = mainWorkoutByDate([
      { id: 'spin', date: '2026-11-22', quality: 5, movingSeconds: 7200, updatedAt: '2026-11-22T12:00:00.000Z' },
      { id: 'ride', date: '2026-11-22', quality: 7, kj: 120, movingSeconds: 1800, updatedAt: '2026-11-22T08:00:00.000Z' },
    ]);
    expect(kjBeatsTime.get('2026-11-22')?.id).toBe('ride');
  });

  it('uses the most recently updated log when an old-format entry has neither kilojoules nor moving time', () => {
    const older = { id: 'old', date: '2026-11-21', quality: 5, updatedAt: '2026-11-21T08:00:00.000Z' };
    const newer = { id: 'new', date: '2026-11-21', quality: 9, updatedAt: '2026-11-21T19:00:00.000Z' };
    expect(mainWorkoutByDate([older, newer]).get('2026-11-21')?.id).toBe('new');
    expect(mainWorkoutByDate([newer, older]).get('2026-11-21')?.id).toBe('new');
  });
});

describe('sick days', () => {
  const dates = Array.from({ length: 9 }, (_, index) => addDays('2026-10-01', index));

  function history(sickIndex: number | null): MetricReading[] {
    return dates.map((date, index) => ({
      date,
      restingHr: index === sickIndex ? 80 : 50 + (index % 3),
      feeling: index === sickIndex ? 1 : 5 + (index % 2),
      ...(index === sickIndex ? { sick: true } : {}),
    }));
  }

  it('treats a missing or false sick flag as not sick', () => {
    const plain = history(null);
    const explicit = plain.map((entry) => ({ ...entry, sick: false }));
    const today = { date: '2026-10-10', restingHr: 51, feeling: 6 };
    const a = scoreDay([...plain, today], '2026-10-10', settings());
    const b = scoreDay([...explicit, today], '2026-10-10', settings());
    expect(a.status).toBe('ready');
    expect(b.score).toBe(a.score);
  });

  it('leaves sick days out of the baseline but still scores the sick morning itself', () => {
    const clean = history(null).map((entry, index) => ({ ...entry, restingHr: 50 + (index % 3), feeling: 5 + (index % 2) }));
    const withSick = history(3);
    const today = { date: '2026-10-10', restingHr: 51, feeling: 6 };
    const expected = scoreDay([...clean.filter((_, index) => index !== 3), today], '2026-10-10', settings());
    const actual = scoreDay([...withSick, today], '2026-10-10', settings());
    expect(actual.score).toBeCloseTo(expected.score!, 10);
    expect(actual.contributions.every((item) => item.baselineN === 8)).toBe(true);

    // The sick morning keeps its own raw score, computed against the healthy baseline.
    const sickToday = { date: '2026-10-10', restingHr: 62, feeling: 3, sick: true };
    const healthyToday = { date: '2026-10-10', restingHr: 62, feeling: 3 };
    const sickScored = scoreDay([...clean, sickToday], '2026-10-10', settings());
    const healthyScored = scoreDay([...clean, healthyToday], '2026-10-10', settings());
    expect(sickScored.status).toBe('ready');
    expect(sickScored.score).toBeCloseTo(healthyScored.score!, 10);
  });

  it('leaves sick days out of the paired days for weight suggestions', () => {
    const entries: MetricReading[] = [];
    const workouts: WorkoutPair[] = [];
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-03-01', i);
      const feeling = (i % 8) + 1;
      entries.push({ date, feeling });
      workouts.push({ date, quality: feeling });
    }
    const before = suggestWeights(entries, workouts, settings());
    expect(before.ready).toBe(true);
    expect(before.pairedDays).toBe(40);

    const sickEntries = entries.map((entry, index) => (index < 3 ? { ...entry, sick: true } : entry));
    const after = suggestWeights(sickEntries, workouts, settings());
    expect(after.pairedDays).toBe(37);
    expect(after.ready).toBe(false);
  });
});
