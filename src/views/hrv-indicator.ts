import { bandChart } from '../chart';
import { daysBetween, formatShort } from '../dates';
import { HRV_SUSTAINED_DAYS, hrvIndicator, hrvMessages, type HrvIndicator, type HrvReading } from '../hrv-trend';
import { el } from '../ui';

/** Prominent warning cards for Today. Returns null unless something is triggered. */
export function hrvAlertCards(readings: HrvReading[], asOf: string): HTMLElement | null {
  const indicator = hrvIndicator(readings, asOf);
  const messages = hrvMessages(indicator);
  if (!messages.length) return null;
  const wrap = el('div', 'stack tight');
  for (const message of messages) {
    const card = el('section', `hrv-alert ${message.level}`);
    card.setAttribute('role', 'status');
    card.append(el('p', 'hrv-alert-kicker', message.level === 'note' ? 'HRV note' : 'HRV warning'));
    card.append(el('h2', 'hrv-alert-title', message.title));
    card.append(el('p', 'lede', message.detail));
    if (message.level !== 'note') {
      card.append(el('p', 'hint', 'This is a long-term signal and is not part of today’s score.'));
    }
    const link = el('a', 'text-link', 'See the HRV trend');
    link.href = '#history';
    card.append(link);
    wrap.append(card);
  }
  return wrap;
}

/** Always-visible status and chart for History. */
export function hrvTrendSection(parent: HTMLElement, readings: HrvReading[], asOf: string): void {
  const indicator = hrvIndicator(readings, asOf);
  parent.append(el('h2', 'section-title', 'HRV trend'));
  parent.append(el('p', 'hint', 'Long-term rMSSD signal. Not part of the readiness score.'));
  const panel = el('section', 'panel');
  parent.append(panel);

  if (indicator.status === 'empty') {
    panel.append(el('p', 'lede', 'Log rMSSD each morning. After 14 mornings this shows your 7-day average against a normal band built from the last 60 days.'));
    return;
  }

  if (indicator.status === 'building' || !indicator.now) {
    panel.append(el('p', 'lede', `Building baseline (${indicator.n}/${indicator.baselineDays} days)`));
    const need = Math.max(0, indicator.minReadings - indicator.n);
    panel.append(el('p', 'hint', need > 0
      ? `The band and warnings start at ${indicator.minReadings} mornings with rMSSD; ${need} more to go. It keeps using up to ${indicator.baselineDays} days as they come in.`
      : 'Need at least 4 mornings with rMSSD in the last 7 days to read the 7-day average.'));
    if (indicator.signalWhileBuilding != null) {
      panel.append(el('p', 'hint', `7-day average so far: ${indicator.signalWhileBuilding.toFixed(0)} ms (no band yet).`));
    }
    return;
  }

  const now = indicator.now;
  panel.append(el('p', 'lede', statusLine(indicator)));
  panel.append(el('p', 'hint', `7-day ${now.signal.toFixed(0)} ms · normal band ${now.lo.toFixed(0)}–${now.hi.toFixed(0)} ms (baseline ${now.base.toFixed(0)} ms) · ${indicator.n}/${indicator.baselineDays} days of rMSSD${indicator.n < indicator.baselineDays ? ', still filling' : ''}`));
  if (indicator.stale && indicator.latestDate) {
    panel.append(el('p', 'hint', `Latest rMSSD is from ${formatShort(indicator.latestDate)}, ${daysBetween(indicator.latestDate, asOf)} days ago, so warnings are paused.`));
  }
  if (indicator.rhr) {
    const delta = indicator.rhr.delta;
    panel.append(el('p', 'hint', `Resting HR 7-day ${indicator.rhr.signal.toFixed(1)} bpm vs ${indicator.rhr.base.toFixed(1)} usual (${delta >= 0 ? '+' : ''}${delta.toFixed(1)})${indicator.rhr.raised ? ' · raised' : ''}`));
  }
  if (indicator.cv) {
    panel.append(el('p', 'hint', `7-day swing (CV of ln rMSSD) ${indicator.cv.current.toFixed(1)}% vs ${indicator.cv.typical.toFixed(1)}% typical${indicator.cv.rising ? ' · rising' : ''}`));
  }
  for (const message of hrvMessages(indicator)) {
    const note = el('p', message.level === 'note' ? 'hint' : 'hrv-inline-warn');
    note.textContent = `${message.title}. ${message.detail}`;
    panel.append(note);
  }

  if (indicator.trend.length) {
    const first = indicator.trend[0].date;
    const chart = bandChart(
      indicator.trend.map((point) => ({ ...point, below: point.position === 'below' })),
      (date) => daysBetween(first, date),
    );
    const last = indicator.trend[indicator.trend.length - 1];
    chart.setAttribute('aria-label', `7-day rMSSD against its normal band from ${formatShort(first)} to ${formatShort(last.date)}. Latest ${last.signal.toFixed(0)} ms, band ${last.lo.toFixed(0)} to ${last.hi.toFixed(0)}.`);
    panel.append(chart);
    panel.append(el('p', 'hint', `${formatShort(first)} to ${formatShort(last.date)} · line is the 7-day average, shaded area is the normal band, dots are single mornings`));
  }
}

function statusLine(indicator: HrvIndicator): string {
  const now = indicator.now!;
  if (indicator.flags.sustainedDrop) return `Below your band for ${indicator.streak} mornings: sustained drop.`;
  if (now.position === 'below') {
    return `Below your band for ${indicator.streak} morning${indicator.streak === 1 ? '' : 's'}. A warning appears at ${HRV_SUSTAINED_DAYS}.`;
  }
  if (now.position === 'above') return 'Above your normal band.';
  return 'Inside your normal band.';
}
