const NS = 'http://www.w3.org/2000/svg';

export function lineChart(
  points: { label: string; value: number; sick?: boolean }[],
  options: { min?: number; max?: number; zones?: boolean } = {},
): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 320 168');
  svg.setAttribute('role', 'img');
  svg.classList.add('chart');
  const width = 320;
  const height = 168;
  const padX = 8;
  const padY = 12;
  const min = options.min ?? Math.min(...points.map((point) => point.value));
  const max = options.max ?? Math.max(...points.map((point) => point.value));
  const span = max - min || 1;
  const xAt = (index: number) => padX + (points.length === 1 ? (width - padX * 2) / 2 : (index / (points.length - 1)) * (width - padX * 2));
  const yAt = (value: number) => padY + (1 - (value - min) / span) * (height - padY * 2);

  if (options.zones) {
    band(svg, yAt(100), yAt(65), '#1a2e24');
    band(svg, yAt(65), yAt(40), '#2a2418');
    band(svg, yAt(40), yAt(0), '#2c1c1a');
  }

  const path = document.createElementNS(NS, 'path');
  const d = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(index).toFixed(1)} ${yAt(point.value).toFixed(1)}`).join(' ');
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', '#f3f1ec');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);

  for (const [index, point] of points.entries()) {
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', xAt(index).toFixed(1));
    dot.setAttribute('cy', yAt(point.value).toFixed(1));
    dot.setAttribute('r', points.length > 40 ? '2' : '3');
    dot.setAttribute('fill', point.sick ? '#e08a7a' : '#f3f1ec');
    if (point.sick) {
      dot.setAttribute('r', points.length > 40 ? '3.5' : '5');
      dot.setAttribute('stroke', '#f3d2c8');
      dot.setAttribute('stroke-width', '1.5');
    }
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${point.label}: ${point.value}${point.sick ? ' · sick' : ''}`;
    dot.append(title);
    svg.append(dot);
  }
  return svg;
}

function band(svg: SVGSVGElement, y1: number, y2: number, fill: string) {
  const rect = document.createElementNS(NS, 'rect');
  const top = Math.min(y1, y2);
  rect.setAttribute('x', '0');
  rect.setAttribute('y', top.toFixed(1));
  rect.setAttribute('width', '320');
  rect.setAttribute('height', Math.abs(y2 - y1).toFixed(1));
  rect.setAttribute('fill', fill);
  svg.append(rect);
}

export type BandPoint = { date: string; daily: number; signal: number; base: number; lo: number; hi: number; below: boolean };

/**
 * 7-day signal against a rolling normal band. Dots are single mornings.
 * Days where the signal is under the band are drawn red.
 */
export function bandChart(points: BandPoint[], dayIndex: (date: string) => number): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 320 168');
  svg.setAttribute('role', 'img');
  svg.classList.add('chart');
  const width = 320;
  const height = 168;
  const padX = 8;
  const padY = 12;
  const lows = points.flatMap((point) => [point.lo, point.signal, point.daily]);
  const highs = points.flatMap((point) => [point.hi, point.signal, point.daily]);
  const min = Math.min(...lows) * 0.95;
  const max = Math.max(...highs) * 1.05;
  const span = max - min || 1;
  const first = dayIndex(points[0].date);
  const last = dayIndex(points[points.length - 1].date);
  const xSpan = last - first || 1;
  const xAt = (date: string) => points.length === 1 ? width / 2 : padX + ((dayIndex(date) - first) / xSpan) * (width - padX * 2);
  const yAt = (value: number) => padY + (1 - (value - min) / span) * (height - padY * 2);

  if (points.length > 1) {
    const upper = points.map((point) => `${xAt(point.date).toFixed(1)} ${yAt(point.hi).toFixed(1)}`);
    const lower = [...points].reverse().map((point) => `${xAt(point.date).toFixed(1)} ${yAt(point.lo).toFixed(1)}`);
    const area = document.createElementNS(NS, 'path');
    area.setAttribute('d', `M ${upper.join(' L ')} L ${lower.join(' L ')} Z`);
    area.setAttribute('fill', '#9ddeb8');
    area.setAttribute('fill-opacity', '0.16');
    area.setAttribute('stroke', 'none');
    svg.append(area);
    const baseline = document.createElementNS(NS, 'path');
    baseline.setAttribute('d', points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(point.date).toFixed(1)} ${yAt(point.base).toFixed(1)}`).join(' '));
    baseline.setAttribute('fill', 'none');
    baseline.setAttribute('stroke', '#9ddeb8');
    baseline.setAttribute('stroke-opacity', '0.6');
    baseline.setAttribute('stroke-dasharray', '3 3');
    baseline.setAttribute('stroke-width', '1');
    svg.append(baseline);
  }

  for (const point of points) {
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', xAt(point.date).toFixed(1));
    dot.setAttribute('cy', yAt(point.daily).toFixed(1));
    dot.setAttribute('r', '2');
    dot.setAttribute('fill', '#c8c2b8');
    dot.setAttribute('fill-opacity', '0.55');
    svg.append(dot);
  }

  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(point.date).toFixed(1)} ${yAt(point.signal).toFixed(1)}`).join(' '));
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', '#f3f1ec');
  line.setAttribute('stroke-width', '2');
  line.setAttribute('stroke-linejoin', 'round');
  line.setAttribute('stroke-linecap', 'round');
  svg.append(line);

  for (const point of points) {
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', xAt(point.date).toFixed(1));
    dot.setAttribute('cy', yAt(point.signal).toFixed(1));
    dot.setAttribute('r', points.length > 40 ? '2' : '3');
    dot.setAttribute('fill', point.below ? '#f0b2aa' : '#f3f1ec');
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${point.date}: 7-day ${point.signal.toFixed(0)} ms · band ${point.lo.toFixed(0)}–${point.hi.toFixed(0)} ms · that morning ${point.daily.toFixed(0)} ms`;
    dot.append(title);
    svg.append(dot);
  }
  return svg;
}
