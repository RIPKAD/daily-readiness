import { addDays, daysBetween } from './dates';
import { mean, sampleStd } from './score';

/**
 * Long-term HRV indicator. It is not part of the readiness score.
 *
 * Everything runs on ln(rMSSD).
 *   baseline = mean of the 60 days ending on the day being read
 *   band     = baseline ± 0.5 SD (sample SD of the same 60 days)
 *   signal   = mean of the 7 days ending on the day being read
 * Missing days are skipped, not filled.
 */
export const HRV_BASELINE_DAYS = 60;
export const HRV_SIGNAL_DAYS = 7;
export const HRV_MIN_BASELINE_READINGS = 14;
export const HRV_MIN_SIGNAL_READINGS = 4;
export const HRV_BAND_SD = 0.5;
export const HRV_SUSTAINED_DAYS = 3;
/** The latest rMSSD must be this recent (days before the date being viewed) for a flag to show. */
export const HRV_MAX_STALE_DAYS = 3;
/** Resting HR counts as raised when its 7-day mean is above its 60-day mean by the larger of 0.5 SD and this many bpm. */
export const RHR_RAISED_MIN_BPM = 2;
/** 7-day CV of ln rMSSD is "rising" when it reaches this multiple of its typical (median) 60-day value. */
export const CV_RISE_RATIO = 1.5;
export const CV_MIN_READINGS = 5;
export const CV_MIN_HISTORY = 5;
export const FATIGUE_HIGH = 4;

export type HrvReading = {
  date: string;
  hrvRmssd?: number | null;
  restingHr?: number | null;
  fatigue?: number | null;
  /** Sick or symptomatic. Missing or false means not sick. Sick days are left out of the 60-day baselines. */
  sick?: boolean | null;
};

export type HrvPosition = 'below' | 'within' | 'above';

export type HrvPoint = {
  date: string;
  /** The day's own rMSSD in ms. */
  daily: number;
  /** 7-day mean, converted back to ms (geometric mean of rMSSD). */
  signal: number;
  base: number;
  lo: number;
  hi: number;
  position: HrvPosition;
};

export type HrvIndicator = {
  status: 'empty' | 'building' | 'ready';
  /** Readings inside the 60-day window ending on the latest rMSSD day. */
  n: number;
  baselineDays: number;
  minReadings: number;
  latestDate: string | null;
  /** True when the latest rMSSD is too old for a flag to mean anything today. */
  stale: boolean;
  /** Latest point. Null while the baseline is still building. */
  now: HrvPoint | null;
  /** 7-day mean in ms while building, when there are enough readings. */
  signalWhileBuilding: number | null;
  /** Consecutive logged mornings, ending on the latest, with the 7-day mean below the band. */
  streak: number;
  rhr: { signal: number; base: number; delta: number; raised: boolean } | null;
  cv: { current: number; typical: number; rising: boolean } | null;
  fatigue: number | null;
  flags: {
    sustainedDrop: boolean;
    /** Sustained drop plus a raised resting HR. */
    strong: boolean;
    overreach: boolean;
    cvRising: boolean;
  };
  trend: HrvPoint[];
};

type Stats = { n: number; mean: number; sd: number };

function validLn(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.log(value) : null;
}

function validNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function windowOf(
  readings: HrvReading[],
  pick: (reading: HrvReading) => number | null,
  end: string,
  days: number,
  skipSick = false,
): number[] {
  const start = addDays(end, -(days - 1));
  const out: number[] = [];
  for (const reading of readings) {
    if (reading.date < start || reading.date > end) continue;
    if (skipSick && reading.sick === true) continue;
    const value = pick(reading);
    if (value != null) out.push(value);
  }
  return out;
}

function stats(values: number[]): Stats {
  return { n: values.length, mean: values.length ? mean(values) : NaN, sd: sampleStd(values) };
}

function lnPick(reading: HrvReading): number | null {
  return validLn(reading.hrvRmssd);
}

function pointAt(readings: HrvReading[], date: string): { point: HrvPoint | null; n: number } {
  const base = stats(windowOf(readings, lnPick, date, HRV_BASELINE_DAYS, true));
  if (base.n < HRV_MIN_BASELINE_READINGS) return { point: null, n: base.n };
  const recent = windowOf(readings, lnPick, date, HRV_SIGNAL_DAYS);
  if (recent.length < HRV_MIN_SIGNAL_READINGS) return { point: null, n: base.n };
  const signal = mean(recent);
  const lo = base.mean - HRV_BAND_SD * base.sd;
  const hi = base.mean + HRV_BAND_SD * base.sd;
  const own = readings.find((reading) => reading.date === date);
  const position: HrvPosition = signal < lo ? 'below' : signal > hi ? 'above' : 'within';
  return {
    n: base.n,
    point: {
      date,
      daily: validNumber(own?.hrvRmssd) ?? Math.exp(signal),
      signal: Math.exp(signal),
      base: Math.exp(base.mean),
      lo: Math.exp(lo),
      hi: Math.exp(hi),
      position,
    },
  };
}

/** Coefficient of variation (%) of ln rMSSD over the 7 days ending on `date`. */
export function cvOfLn(readings: HrvReading[], date: string): number | null {
  const values = windowOf(readings, lnPick, date, HRV_SIGNAL_DAYS);
  if (values.length < CV_MIN_READINGS) return null;
  const center = mean(values);
  if (!(center > 0)) return null;
  return (sampleStd(values) / center) * 100;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Read the indicator as of `asOf` using only readings on or before that date.
 * `trendDays` limits how far back the chart points go.
 */
export function hrvIndicator(all: HrvReading[], asOf: string, trendDays = 90): HrvIndicator {
  const readings = all.filter((reading) => reading.date <= asOf);
  const rmssdDates = readings
    .filter((reading) => validLn(reading.hrvRmssd) != null)
    .map((reading) => reading.date)
    .sort();
  const empty: HrvIndicator = {
    status: 'empty',
    n: 0,
    baselineDays: HRV_BASELINE_DAYS,
    minReadings: HRV_MIN_BASELINE_READINGS,
    latestDate: null,
    stale: false,
    now: null,
    signalWhileBuilding: null,
    streak: 0,
    rhr: null,
    cv: null,
    fatigue: null,
    flags: { sustainedDrop: false, strong: false, overreach: false, cvRising: false },
    trend: [],
  };
  if (!rmssdDates.length) return empty;

  const latestDate = rmssdDates[rmssdDates.length - 1];
  const stale = daysBetween(latestDate, asOf) > HRV_MAX_STALE_DAYS;
  const latest = pointAt(readings, latestDate);

  if (!latest.point) {
    const recent = windowOf(readings, lnPick, latestDate, HRV_SIGNAL_DAYS);
    return {
      ...empty,
      status: latest.n < HRV_MIN_BASELINE_READINGS ? 'building' : 'ready',
      n: latest.n,
      latestDate,
      stale,
      signalWhileBuilding: recent.length >= HRV_MIN_SIGNAL_READINGS ? Math.exp(mean(recent)) : null,
    };
  }

  const trendStart = addDays(asOf, -trendDays);
  const trend: HrvPoint[] = [];
  const positions: Array<HrvPosition | null> = [];
  for (const date of rmssdDates) {
    const { point } = pointAt(readings, date);
    positions.push(point ? point.position : null);
    if (point && date >= trendStart) trend.push(point);
  }
  let streak = 0;
  for (let i = positions.length - 1; i >= 0 && positions[i] === 'below'; i--) streak += 1;

  const rhrAll = windowOf(readings, (reading) => validNumber(reading.restingHr), latestDate, HRV_BASELINE_DAYS, true);
  const rhrRecent = windowOf(readings, (reading) => validNumber(reading.restingHr), latestDate, HRV_SIGNAL_DAYS);
  let rhr: HrvIndicator['rhr'] = null;
  if (rhrAll.length >= HRV_MIN_BASELINE_READINGS && rhrRecent.length >= HRV_MIN_SIGNAL_READINGS) {
    const baseStats = stats(rhrAll);
    const signal = mean(rhrRecent);
    const delta = signal - baseStats.mean;
    rhr = {
      signal,
      base: baseStats.mean,
      delta,
      raised: delta >= Math.max(HRV_BAND_SD * baseStats.sd, RHR_RAISED_MIN_BPM),
    };
  }

  let cv: HrvIndicator['cv'] = null;
  const current = cvOfLn(readings, latestDate);
  if (current != null) {
    const windowStart = addDays(latestDate, -(HRV_BASELINE_DAYS - 1));
    const history = rmssdDates
      .filter((date) => date >= windowStart && date < latestDate)
      .map((date) => cvOfLn(readings, date))
      .filter((value): value is number => value != null);
    if (history.length >= CV_MIN_HISTORY) {
      const typical = median(history);
      cv = { current, typical, rising: typical > 0 && current >= CV_RISE_RATIO * typical };
    }
  }

  const recentFatigue = readings
    .filter((reading) => reading.date >= addDays(latestDate, -2) && reading.date <= asOf && validNumber(reading.fatigue) != null)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const fatigue = recentFatigue ? validNumber(recentFatigue.fatigue) : null;

  const live = !stale;
  const sustainedDrop = live && streak >= HRV_SUSTAINED_DAYS;
  return {
    status: 'ready',
    n: latest.n,
    baselineDays: HRV_BASELINE_DAYS,
    minReadings: HRV_MIN_BASELINE_READINGS,
    latestDate,
    stale,
    now: latest.point,
    signalWhileBuilding: null,
    streak,
    rhr,
    cv,
    fatigue,
    flags: {
      sustainedDrop,
      strong: sustainedDrop && rhr?.raised === true,
      overreach: live && latest.point.position === 'above' && fatigue != null && fatigue >= FATIGUE_HIGH,
      cvRising: live && cv?.rising === true,
    },
    trend,
  };
}

export type HrvMessage = { level: 'warn' | 'strong' | 'note'; title: string; detail: string };

export function hrvMessages(indicator: HrvIndicator): HrvMessage[] {
  const messages: HrvMessage[] = [];
  const { flags, now, rhr, cv } = indicator;
  if (flags.sustainedDrop && now) {
    const rhrText = rhr?.raised
      ? ` Resting HR is also up: 7-day mean ${rhr.signal.toFixed(1)} bpm vs ${rhr.base.toFixed(1)} bpm usual (+${rhr.delta.toFixed(1)}).`
      : '';
    messages.push({
      level: flags.strong ? 'strong' : 'warn',
      title: 'Sustained HRV drop: consider extended rest',
      detail: `7-day rMSSD ${now.signal.toFixed(0)} ms has been below your normal band (${now.lo.toFixed(0)}–${now.hi.toFixed(0)} ms, centered on ${now.base.toFixed(0)} ms) for ${indicator.streak} mornings in a row.${rhrText}${flags.strong ? ' Resting HR raised too, so this one is stronger.' : ''}`,
    });
  }
  if (flags.overreach && now) {
    messages.push({
      level: 'note',
      title: 'Possible overreach',
      detail: `7-day rMSSD ${now.signal.toFixed(0)} ms is above your band (${now.lo.toFixed(0)}–${now.hi.toFixed(0)} ms) while fatigue is ${indicator.fatigue}. A high HRV with heavy legs and flat work can mean you're overreaching, not recovered.`,
    });
  }
  if (flags.cvRising && cv) {
    messages.push({
      level: 'note',
      title: 'HRV is swinging more than usual',
      detail: `7-day variation in ln rMSSD is ${cv.current.toFixed(1)}%, against ${cv.typical.toFixed(1)}% typical for you. Bigger swings can show up before the average moves.`,
    });
  }
  return messages;
}
