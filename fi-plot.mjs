const svgNS = 'http://www.w3.org/2000/svg';

function svgElement(name, attributes, text) {
  const element = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function fiPlot(rows, activeSweep, onSelectSweep = () => {}) {
  rows = rows.filter(row => Number.isFinite(row.rate));
  const figure = svgElement('svg', {
    viewBox: '0 0 420 228', role: 'img',
    'aria-label': 'Firing rate by current step. The adjacent table lists each sweep.',
  });
  let min = 0;
  let max = 0;
  let highest = 1;
  for (const row of rows) {
    min = Math.min(min, row.deltaPa);
    max = Math.max(max, row.deltaPa);
    highest = Math.max(highest, row.rate);
  }
  max = Math.max(min + 1, max);
  const x = current => 51 + 342 * (current - min) / (max - min);
  const y = rate => 179 - 150 * rate / highest;
  const text = (x, y, label, anchor = 'middle') =>
    svgElement('text', { x, y, 'text-anchor': anchor, fill: 'var(--muted)' }, label);
  const formatter = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 });
  const number = value => formatter.format(value);
  for (let tick = 0; tick <= 4; tick++) {
    const current = min + tick * (max - min) / 4;
    const rate = tick * highest / 4;
    figure.append(svgElement('line', { x1: 51, x2: 393, y1: y(rate), y2: y(rate), stroke: 'var(--grid)' }),
      text(x(current), 198, number(current)), text(43, y(rate) + 4, number(rate), 'end'));
  }
  figure.append(text(222, 217, 'Current step (pA)'));
  const ylabel = text(13, 100, 'Firing rate (Hz)');
  ylabel.setAttribute('transform', 'rotate(-90 13 100)');
  figure.append(ylabel);

  const means = new Map();
  for (const row of rows) {
    const group = means.get(row.deltaPa) ?? { n: 0, sum: 0 };
    group.n++;
    group.sum += row.rate;
    means.set(row.deltaPa, group);
  }
  const points = Array.from(means).sort(([a], [b]) => a - b)
    .map(([current, group]) => `${x(current)},${y(group.sum / group.n)}`);
  figure.append(svgElement('polyline', { points: points.join(' '), fill: 'none', stroke: '#7963df', 'stroke-width': 2 }));
  for (const row of rows) {
    const active = row.sweep === activeSweep;
    const label = `Sweep ${row.sweep + 1}: ${number(row.deltaPa)} pA, ${number(row.rate)} Hz. Select to view this sweep.`;
    const circle = svgElement('circle', {
      cx: x(row.deltaPa), cy: y(row.rate), r: active ? 5 : 3, fill: active ? 'var(--spike)' : 'var(--accent)',
      role: 'button', tabindex: '0', 'aria-label': label,
    });
    circle.style.cursor = 'pointer';
    circle.append(svgElement('title', {}, label));
    circle.addEventListener('click', () => onSelectSweep(row.sweep));
    circle.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onSelectSweep(row.sweep);
    });
    figure.append(circle);
  }
  return figure;
}
