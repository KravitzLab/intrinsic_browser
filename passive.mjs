function mean(samples, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i];
  return sum / (to - from);
}

function minimumIndex(samples, end) {
  let index = 0;
  for (let i = 1; i < end; i++) {
    if (samples[i] < samples[index]) index = i;
  }
  return index;
}

function fitTau(samples, rate, baseline) {
  const peak = minimumIndex(samples, samples.length);
  const threshold = baseline + .1 * (samples[peak] - baseline);
  const start = samples.findIndex(value => value <= threshold);
  if (start < 0 || peak - start < 5) return {};
  const length = peak - start + 1;
  const center = mean(samples, start, peak + 1);
  const centered = Float64Array.from(samples.subarray(start, peak + 1), value => value - center);
  let variance = 0;
  for (const value of centered) variance += value * value;
  if (variance <= 0) return {};

  // At fixed tau, the offset and amplitude are linear least-squares terms.
  // Search log(tau) over the desktop fitter's bounds, minimizing the residual.
  function fitScore(logTau) {
    const decay = -1 / (rate * Math.exp(logTau));
    let sum = 0;
    let sumSquares = 0;
    let cross = 0;
    for (let i = 0; i < length; i++) {
      const term = Math.expm1(i * decay);
      sum += term;
      sumSquares += term * term;
      cross += centered[i] * term;
    }
    const modelVariance = sumSquares - sum * sum / length;
    return cross * cross / (variance * modelVariance);
  }

  const lower = Math.log(1e-5);
  const upper = Math.log(10);
  const width = (upper - lower) / 32;
  let best = lower;
  let score = fitScore(best);
  for (let i = 1; i <= 32; i++) {
    const candidate = lower + i * width;
    const quality = fitScore(candidate);
    if (quality > score) { best = candidate; score = quality; }
  }
  let a = Math.max(lower, best - width);
  let b = Math.min(upper, best + width);
  const fraction = (Math.sqrt(5) - 1) / 2;
  let c = b - fraction * (b - a);
  let d = a + fraction * (b - a);
  let leftScore = fitScore(c);
  let rightScore = fitScore(d);
  for (let i = 0; i < 36; i++) {
    if (leftScore > rightScore) {
      b = d;
      d = c;
      rightScore = leftScore;
      c = b - fraction * (b - a);
      leftScore = fitScore(c);
    } else {
      a = c;
      c = d;
      leftScore = rightScore;
      d = a + fraction * (b - a);
      rightScore = fitScore(d);
    }
  }
  const refined = (a + b) / 2;
  const refinedScore = fitScore(refined);
  if (refinedScore > score) { best = refined; score = refinedScore; }
  return { tauMs: 1000 * Math.exp(best), tauR2: Math.min(1, score) };
}

export function membraneProperties(samples, rate, baseline) {
  if (samples.length < 10 || !Number.isFinite(baseline)
    || !(mean(samples, 0, samples.length) < baseline)) return {};
  const steadyStart = Math.floor(.8 * samples.length);
  const minimum = samples[minimumIndex(samples, Math.max(5, steadyStart))];
  const deflection = baseline - minimum;
  const steady = mean(samples, steadyStart, samples.length);
  const sagRatio = deflection > 0 ? Math.max(0, Math.min(1, (steady - minimum) / deflection)) : undefined;
  return { sagRatio, ...fitTau(samples, rate, baseline) };
}
