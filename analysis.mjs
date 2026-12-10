import { membraneProperties } from './passive.mjs';

const voltageUnits = { V: 1000, mV: 1, uV: .001 };
const currentUnits = { A: 1e12, mA: 1e9, uA: 1e6, nA: 1000, pA: 1 };

export const voltageScale = unit => Object.hasOwn(voltageUnits, unit) ? voltageUnits[unit] : undefined;

export function baselineQc(recording, sweep, channel) {
  const scale = voltageScale(recording.channels[channel]?.unit);
  const command = recording.commands.find(output => output.id === 0);
  const length = recording.sweeps[sweep].length;
  const preamble = command?.epochs.length ? Math.floor(length / 64) : 0;
  const end = preamble || Math.max(1, Math.floor(.1 * recording.rate));
  const samples = scale ? recording.readSweep(sweep, channel, end) : [];
  let mean = 0;
  let squares = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const delta = sample - mean;
    mean += delta / (i + 1);
    squares += delta * (sample - mean);
  }
  const previousEpoch = command?.epochs.at(-1);
  const level = command?.retainLast && sweep > 0 && previousEpoch
    ? previousEpoch.level + (sweep - 1) * previousEpoch.levelDelta
    : command?.holding;
  const holdingPa = preamble && Object.hasOwn(currentUnits, command.unit) ? level * currentUnits[command.unit] : NaN;
  return {
    baselineMv: samples.length ? mean * scale : NaN,
    noiseMv: scale * Math.sqrt(squares / samples.length),
    holdingPa,
    windowMs: Math.min(end, length) / recording.rate * 1000,
    preamble: Boolean(preamble),
  };
}

export function detectSpikes(voltage, rate, scale, dvdtThreshold = 20, minPeak = -20) {
  if (voltage.length < 2) return [];
  const slope = new Float64Array(voltage.length);
  const factor = scale * rate / 1000;
  let globalMaxSlope = -Infinity;
  for (let i = 0; i < voltage.length; i++) {
    const left = Math.max(0, i - 1);
    const right = Math.min(voltage.length - 1, i + 1);
    slope[i] = factor * (voltage[right] - voltage[left]) / (right - left);
    globalMaxSlope = Math.max(globalMaxSlope, slope[i]);
  }

  const refractory = Math.max(1, Math.floor(rate * .002));
  const peakWindow = Math.max(1, Math.floor(rate * .020));
  const localWindow = Math.max(1, Math.floor(rate * .010));
  const globalThreshold = .05 * globalMaxSlope;
  let lastPeak = -refractory;
  const spikes = [];
  for (let i = 1; i < voltage.length; i++) {
    if (!(slope[i - 1] < dvdtThreshold && slope[i] >= dvdtThreshold) || i - lastPeak < refractory) continue;
    let peak = i;
    for (let j = i + 1; j < Math.min(i + peakWindow, voltage.length); j++) {
      if (voltage[j] > voltage[peak]) peak = j;
    }
    if (!(voltage[peak] * scale >= minPeak)) continue;
    const troughEnd = Math.min(peak + Math.floor(rate * .1), voltage.length);
    let trough = peak, rises = 0, foundTrough = false;
    for (let j = peak; j < troughEnd - 1; j++) {
      if (voltage[j + 1] > voltage[j]) {
        rises++;
        if (rises >= 3) { trough = j - 2; foundTrough = true; break; }
      } else rises = 0;
    }
    if (!foundTrough) for (let j = peak + 1; j < troughEnd; j++) if (voltage[j] < voltage[trough]) trough = j;
    const localStart = Math.max(0, i - localWindow);
    const localEnd = Math.min(slope.length, i + localWindow);
    let localMax = -Infinity;
    for (let j = localStart; j < localEnd; j++) localMax = Math.max(localMax, slope[j]);
    const thresholdSlope = localMax >= 50 ? .05 * localMax : globalThreshold;
    const thresholdStart = Math.max(0, i - refractory);
    let threshold = thresholdStart;
    for (let j = i; j >= thresholdStart; j--) {
      if (slope[j] < thresholdSlope) { threshold = j + 1; break; }
    }
    spikes.push({ peak, threshold, trough });
    lastPeak = peak;
  }
  return spikes;
}

// Shape measures follow the desktop package's definitions: threshold-to-peak
// height, half-amplitude width, rise/decay time, and peak-to-fast-trough depth.
export function spikeShape(voltage, spikes, rate, scale) {
  const dtMs = 1000 / rate;
  const slope = new Float64Array(voltage.length);
  for (let i = 0; i < voltage.length; i++) {
    const left = Math.max(0, i - 1), right = Math.min(voltage.length - 1, i + 1);
    slope[i] = scale * (voltage[right] - voltage[left]) * rate / (right - left) / 1000;
  }
  return spikes.map((spike, index) => {
    const peak = spike.peak;
    const trough = Math.max(peak, Math.min(voltage.length - 1, spike.trough ?? peak));
    const threshold = Math.max(0, Math.min(peak, spike.threshold ?? peak));
    const thresholdMv = voltage[threshold] * scale;
    const peakMv = voltage[peak] * scale;
    const troughMv = voltage[trough] * scale;
    const half = (thresholdMv + peakMv) / 2;
    let rise = NaN, fall = NaN;
    for (let i = threshold; i < peak; i++) {
      const a = voltage[i] * scale, b = voltage[i + 1] * scale;
      if (a <= half && b >= half && b !== a) { rise = i + (half - a) / (b - a); break; }
    }
    for (let i = peak; i < trough; i++) {
      const a = voltage[i] * scale, b = voltage[i + 1] * scale;
      if (a >= half && b <= half && b !== a) { fall = i + (a - half) / (a - b); break; }
    }
    let upstroke = -Infinity, downstroke = Infinity;
    for (let i = threshold; i < peak; i++) upstroke = Math.max(upstroke, slope[i]);
    for (let i = peak; i < trough; i++) downstroke = Math.min(downstroke, slope[i]);
    return {
      peak, threshold, trough, thresholdMv, peakMv, troughMv,
      heightMv: peakMv - thresholdMv,
      widthMs: Number.isFinite(rise) && Number.isFinite(fall) ? (fall - rise) * dtMs : NaN,
      riseMs: (peak - threshold) * dtMs,
      decayMs: (trough - peak) * dtMs,
      ahpDepthMv: thresholdMv - troughMv,
      upstrokeMvMs: Number.isFinite(upstroke) ? upstroke : NaN,
      downstrokeMvMs: Number.isFinite(downstroke) ? downstroke : NaN,
    };
  });
}

// Desktop-compatible post-step AHP windows begin exactly at current-off.
function lowpassZeroPhase(samples, rate, cutoff = 2000) {
  if (cutoff >= rate / 2 || samples.length < 32 || samples.some(value => !Number.isFinite(value))) return samples;
  const w = 2 * Math.PI * cutoff / rate;
  const cosine = Math.cos(w), sine = Math.sin(w);
  let data = Float64Array.from(samples);
  // Cascaded fourth-order Butterworth sections, applied forward and backward.
  for (const q of [.5411961, 1.306563]) {
    const alpha = sine / (2 * q), a0 = 1 + alpha;
    const b0 = (1 - cosine) / (2 * a0), b1 = (1 - cosine) / a0, b2 = b0;
    const a1 = -2 * cosine / a0, a2 = (1 - alpha) / a0;
    const filter = input => {
      const output = new Float64Array(input.length);
      const x0 = input[0];
      let y1 = x0, z1 = x0 * (1 - b0), z2 = x0 * (b2 - a2);
      for (let i = 0; i < input.length; i++) {
        const y = b0 * input[i] + z1;
        z1 = b1 * input[i] - a1 * y + z2;
        z2 = b2 * input[i] - a2 * y;
        output[i] = y;
      }
      return output;
    };
    data = filter(data);
    data.reverse();
    data = filter(data);
    data.reverse();
  }
  return data;
}

export function afterhyperpolarization(voltage, step, rate, scale) {
  const { start, end, baselineStart } = step;
  const baseline = mean(voltage, baselineStart, start) * scale;
  const filtered = lowpassZeroPhase(voltage, rate);
  const measure = windowMs => {
    const stop = Math.min(voltage.length, end + Math.round(rate * windowMs / 1000));
    if (stop <= end) return { voltageMv: NaN, deltaMv: NaN, timeMs: NaN, searchedMs: 0, truncated: true };
    let at = end;
    for (let i = end + 1; i < stop; i++) if (filtered[i] < filtered[at]) at = i;
    const value = filtered[at] * scale;
    return { voltageMv: value, deltaMv: value - baseline, timeMs: (at - end) * 1000 / rate,
      searchedMs: (stop - end) * 1000 / rate, truncated: stop < end + Math.round(rate * windowMs / 1000) };
  };
  return { baselineMv: baseline, mahp: measure(100), sahp: measure(1000) };
}

export function currentSteps(recording) {
  // Sweep timing of an internal episodic waveform uses a 1/64-sweep preamble.
  const points = recording.sweeps[0].length;
  if (recording.sweeps.some(sweep => sweep.length !== points)) return [];
  const plans = [];
  for (const command of recording.commands) {
    if (!Object.hasOwn(currentUnits, command.unit) || !command.epochs.length
      || command.epochs.some(epoch => epoch.type !== 1)) continue;
    const scale = currentUnits[command.unit];
    const steps = command.epochs.map(() => []);
    const holding = command.holding * scale;
    let initialLevel = holding;
    for (let sweep = 0; sweep < recording.sweeps.length; sweep++) {
      let start = Math.floor(points / 64);
      let baselineStart = 0;
      let previous = initialLevel;
      let lastLevel = holding;
      for (const [index, epoch] of command.epochs.entries()) {
        const duration = epoch.duration + sweep * epoch.durationDelta;
        const level = scale * (epoch.level + sweep * epoch.levelDelta);
        const end = start + duration;
        const valid = duration >= 0 && end <= points && Number.isFinite(level);
        if (!valid) break;
        if (!duration) continue;
        if (start > baselineStart && Number.isFinite(previous)) {
          steps[index].push({ sweep, start, end, baselineStart, previous, deltaPa: level - previous });
        }
        baselineStart = start;
        previous = lastLevel = level;
        start = end;
      }
      initialLevel = command.retainLast ? lastLevel : holding;
    }
    for (const [index, rows] of steps.entries()) {
      if (rows.length !== recording.sweeps.length || !rows.some(row => Math.abs(row.deltaPa) > 1e-6)) continue;
      const baselineVaries = rows.some(row => Math.abs(row.previous - rows[0].previous) > 1e-6);
      const amplitudeVaries = rows.some(row => Math.abs(row.deltaPa - rows[0].deltaPa) > 1e-6);
      plans.push({
        label: `${command.name} · Epoch ${command.epochs[index].id + 1}`,
        rows, priority: (baselineVaries ? 0 : 2) + (amplitudeVaries ? 1 : 0),
      });
    }
  }
  return plans.sort((a, b) => b.priority - a.priority);
}

function mean(samples, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i];
  return end > start ? sum / (end - start) : NaN;
}

export function analyzeStep(voltage, spikes, step, rate, scale) {
  const { sweep, start, end, baselineStart, deltaPa } = step;
  const evoked = spikes.filter(spike => spike.peak >= start && spike.peak < end);
  const duration = (end - start) / rate;
  const epoch = voltage.subarray(start, end);
  const valid = epoch.every(Number.isFinite);
  const count = valid ? evoked.length : NaN;
  const row = { sweep, deltaPa, duration, count, rate: count / duration, resistance: NaN };
  if (!(deltaPa < -1e-6 && count === 0)) return row;
  const baseline = mean(voltage, baselineStart, start);
  const steady = mean(epoch, Math.floor(.9 * epoch.length), epoch.length);
  row.resistance = 1000 * scale * (steady - baseline) / deltaPa;
  return { ...row, ...membraneProperties(epoch, rate, baseline) };
}

export function frequencyCurrentSummary(rows) {
  const ordered = rows.filter(row => Number.isFinite(row.deltaPa)).sort((a, b) => a.deltaPa - b.deltaPa);
  const firing = ordered.filter(row => row.count > 0 && Number.isFinite(row.rate));
  const maxRate = firing.length ? Math.max(...firing.map(row => row.rate)) : NaN;
  const peakInstantaneous = firing.reduce((max, row) => Number.isFinite(row.peakRateHz) ? Math.max(max, row.peakRateHz) : max, -Infinity);
  const best = firing.reduce((selected, row) => !selected || row.rate > selected.rate ? row : selected, null);
  const fitRows = [];
  if (firing.length && maxRate > 0) {
    for (const row of firing) {
      fitRows.push(row);
      if (row.rate >= .8 * maxRate) break;
    }
  }
  let slope = NaN, r2 = NaN;
  if (fitRows.length >= 2) {
    const meanX = mean(fitRows.map(row => row.deltaPa), 0, fitRows.length);
    const meanY = mean(fitRows.map(row => row.rate), 0, fitRows.length);
    let covariance = 0, varianceX = 0, varianceY = 0;
    for (const row of fitRows) {
      const dx = row.deltaPa - meanX, dy = row.rate - meanY;
      covariance += dx * dy;
      varianceX += dx * dx;
      varianceY += dy * dy;
    }
    slope = varianceX > 0 ? covariance / varianceX : NaN;
    r2 = varianceX > 0 && varianceY > 0 ? covariance * covariance / (varianceX * varianceY) : NaN;
  }
  return {
    rheobasePa: firing.length ? firing[0].deltaPa : NaN,
    fiSlopeHzPerPa: slope,
    fiSlopeR2: r2,
    fiSlopePoints: fitRows.length,
    maxFiringRateHz: maxRate,
    currentAtMaxFiringPa: best?.deltaPa ?? NaN,
    maxPeakInstantaneousRateHz: Number.isFinite(peakInstantaneous) ? peakInstantaneous : NaN,
    stepsAnalyzed: ordered.length,
  };
}
