import { describe, expect, it } from 'vitest';
import { blankCheckIn } from './intervals-map';
import { detectImport, exportBackup, exportCheckinsCsv, mergeHrvRows } from './exchange';
import { mainWorkoutByDate } from './score';
import { defaultSettings } from './storage';

describe('backup exchange', () => {
  it('round-trips a check-in without writing an API key', () => {
    const checkin = blankCheckIn('2026-11-21');
    checkin.restingHr = 47;
    checkin.weightLb = 165;
    checkin.note = 'easy, slept well';
    checkin.feeling = 6;
    const settings = defaultSettings();
    const json = exportBackup({ settings, checkins: [checkin], workouts: [], benchmarks: [] });
    expect(json).not.toMatch(/apiKey/i);
    const detected = detectImport(json);
    expect(detected.kind).toBe('json');
    if (detected.kind !== 'json') return;
    expect(detected.backup.checkins[0].restingHr).toBe(47);
    expect(detected.backup.checkins[0].feeling).toBe(6);
    expect(detected.backup.checkins[0].note).toBe('easy, slept well');

    const csv = exportCheckinsCsv([checkin]);
    const fromCsv = detectImport(csv);
    expect(fromCsv.kind).toBe('checkins');
    if (fromCsv.kind !== 'checkins') return;
    expect(fromCsv.checkins[0].weightLb).toBe(165);
    expect(fromCsv.checkins[0].note).toBe('easy, slept well');
  });

  it('ignores a key stuffed into a backup and merges HRV rows', () => {
    const detected = detectImport(JSON.stringify({
      kind: 'daily-readiness',
      version: 1,
      apiKey: 'do-not-keep',
      checkins: [{ date: '2026-11-01', restingHr: 44 }],
    }));
    expect(detected.kind).toBe('json');
    if (detected.kind !== 'json') return;
    expect(JSON.stringify(detected.backup)).not.toContain('do-not-keep');
    expect(detected.backup.warnings.join(' ')).toMatch(/ignored/i);

    const merged = mergeHrvRows(detected.backup.checkins, [
      { date: '2026-11-01', rmssd: 70, sdnn: 90 },
      { date: '2026-11-02', rmssd: 68, sdnn: null },
    ], '2026-11-21T00:00:00.000Z');
    expect(merged.updated).toBe(1);
    expect(merged.created).toBe(1);
    expect(merged.checkins[0].restingHr).toBe(44);
    expect(merged.checkins[0].hrvRmssd).toBe(70);
    expect(merged.checkins[1].hrvSdnn).toBeNull();
  });

  it('exports fatigue and still loads a check-in that has no fatigue field', () => {
    const checkin = blankCheckIn('2026-11-21');
    checkin.restingHr = 47;
    checkin.fatigue = 4;
    const csv = exportCheckinsCsv([checkin]);
    expect(csv.split('\n')[0].split(',')).toContain('fatigue');
    const fromCsv = detectImport(csv);
    expect(fromCsv.kind).toBe('checkins');
    if (fromCsv.kind !== 'checkins') return;
    expect(fromCsv.checkins[0].fatigue).toBe(4);
    expect(fromCsv.checkins[0].restingHr).toBe(47);

    const oldJson = detectImport(JSON.stringify({
      kind: 'daily-readiness',
      version: 1,
      checkins: [{ date: '2026-11-01', restingHr: 44, soreness: 2 }],
      settings: { baselineDays: 42, weights: { hrvRmssd: 3 } },
    }));
    expect(oldJson.kind).toBe('json');
    if (oldJson.kind !== 'json') return;
    expect(oldJson.backup.checkins[0].restingHr).toBe(44);
    expect(oldJson.backup.checkins[0].soreness).toBe(2);
    expect(oldJson.backup.checkins[0].fatigue).toBeNull();
    expect(oldJson.backup.settings?.weights.fatigue).toBe(1.5);
    expect((oldJson.backup.settings?.weights as Record<string, number>).hrvRmssd).toBeUndefined();

    const oldCsv = detectImport('date,resting_hr_bpm,soreness\n2026-11-02,46,3\n');
    expect(oldCsv.kind).toBe('checkins');
    if (oldCsv.kind !== 'checkins') return;
    expect(oldCsv.checkins[0].restingHr).toBe(46);
    expect(oldCsv.checkins[0].soreness).toBe(3);
    expect(oldCsv.checkins[0].fatigue).toBeNull();
  });

  it('round-trips fatigue 0 as None and leaves existing 1–5 values alone', () => {
    const none = blankCheckIn('2026-11-30');
    none.fatigue = 0;
    const veryLow = blankCheckIn('2026-11-29');
    veryLow.fatigue = 1;
    const json = detectImport(exportBackup({
      settings: defaultSettings(),
      checkins: [none, veryLow],
      workouts: [],
      benchmarks: [],
    }));
    expect(json.kind).toBe('json');
    if (json.kind !== 'json') return;
    expect(json.backup.checkins.find((row) => row.date === '2026-11-30')?.fatigue).toBe(0);
    expect(json.backup.checkins.find((row) => row.date === '2026-11-29')?.fatigue).toBe(1);

    const csv = detectImport(exportCheckinsCsv([none, veryLow]));
    expect(csv.kind).toBe('checkins');
    if (csv.kind !== 'checkins') return;
    expect(csv.checkins.find((row) => row.date === '2026-11-30')?.fatigue).toBe(0);
    expect(csv.checkins.find((row) => row.date === '2026-11-29')?.fatigue).toBe(1);

    const rejected = detectImport(JSON.stringify({
      kind: 'daily-readiness',
      version: 1,
      checkins: [
        { date: '2026-11-28', fatigue: 6 },
        { date: '2026-11-27', fatigue: -1 },
      ],
    }));
    expect(rejected.kind).toBe('json');
    if (rejected.kind !== 'json') return;
    expect(rejected.backup.checkins[0].fatigue).toBeNull();
    expect(rejected.backup.checkins[1].fatigue).toBeNull();
  });

  it('loads old workout logs and keeps kilojoules when a newer log has them', () => {
    const detected = detectImport(JSON.stringify({
      kind: 'daily-readiness',
      version: 1,
      workouts: [
        { id: 'old', date: '2026-11-21', quality: 3, note: 'row', updatedAt: '2026-11-21T08:00:00.000Z' },
        { id: 'also-old', date: '2026-11-21', quality: 9, updatedAt: '2026-11-21T19:00:00.000Z' },
        {
          id: 'new',
          date: '2026-11-22',
          quality: 7,
          kj: 840,
          movingSeconds: 5400,
          isMain: true,
          activityId: '99',
          activityName: 'Ride',
        },
      ],
    }));
    expect(detected.kind).toBe('json');
    if (detected.kind !== 'json') return;
    const old = detected.backup.workouts.find((workout) => workout.id === 'old');
    const newerOld = detected.backup.workouts.find((workout) => workout.id === 'also-old');
    const saved = detected.backup.workouts.find((workout) => workout.id === 'new');
    expect(old?.quality).toBe(3);
    expect(old?.kj).toBeNull();
    expect(old?.movingSeconds).toBeNull();
    expect(old?.isMain).toBeUndefined();
    expect(newerOld?.kj).toBeNull();
    expect(saved?.kj).toBe(840);
    expect(saved?.movingSeconds).toBe(5400);
    expect(saved?.isMain).toBe(true);
    expect(mainWorkoutByDate(detected.backup.workouts).get('2026-11-21')?.id).toBe('also-old');
  });
});

describe('sick flag in backups', () => {
  it('round-trips sick and symptoms through JSON and CSV', () => {
    const checkin = blankCheckIn('2026-12-08');
    checkin.feeling = 4;
    checkin.sick = true;
    checkin.symptoms = 'sore throat, chills';
    const json = exportBackup({ settings: defaultSettings(), checkins: [checkin], workouts: [], benchmarks: [] });
    const detected = detectImport(json);
    expect(detected.kind).toBe('json');
    if (detected.kind !== 'json') return;
    expect(detected.backup.checkins[0].sick).toBe(true);
    expect(detected.backup.checkins[0].symptoms).toBe('sore throat, chills');

    const csv = exportCheckinsCsv([checkin]);
    expect(csv.split('\n')[0].split(',')).toContain('sick');
    const fromCsv = detectImport(csv);
    expect(fromCsv.kind).toBe('checkins');
    if (fromCsv.kind !== 'checkins') return;
    expect(fromCsv.checkins[0].sick).toBe(true);
    expect(fromCsv.checkins[0].symptoms).toBe('sore throat, chills');
  });

  it('loads older entries with no sick field as not sick', () => {
    const old = JSON.stringify({
      kind: 'daily-readiness',
      checkins: [{ date: '2026-11-23', restingHr: 55, feeling: 5 }],
    });
    const detected = detectImport(old);
    expect(detected.kind).toBe('json');
    if (detected.kind !== 'json') return;
    expect(detected.backup.checkins[0].sick).toBe(false);

    const csv = 'date,resting_hr_bpm,feeling\n2026-11-23,55,5\n';
    const fromCsv = detectImport(csv);
    expect(fromCsv.kind).toBe('checkins');
    if (fromCsv.kind !== 'checkins') return;
    expect(fromCsv.checkins[0].sick).toBe(false);
    expect(fromCsv.checkins[0].symptoms).toBe('');
  });
});
