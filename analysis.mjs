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

export function detectSpikes(voltage, rate, scale, threshold = 20, minPeak = -20) {
  if (voltage.length < 2) return [];
  const slope = new Float64Array(voltage.length);
  const factor = scale * rate / 1000;
  for (let i = 0; i < voltage.length; i++) {
    const left = Math.max(0, i - 1);
    const right = Math.min(voltage.length - 1, i + 1);
    slope[i] = factor * (voltage[right] - voltage[left]) / (right - left);
  }

  const refractory = Math.max(1, Math.floor(rate * .002));
  const peakWindow = Math.max(1, Math.floor(rate * .020));
  let lastPeak = -refractory;
  const spikes = [];
  for (let i = 1; i < voltage.length; i++) {
    if (!(slope[i - 1] < threshold && slope[i] >= threshold) || i - lastPeak < refractory) continue;
    let peak = i;
    for (let j = i + 1; j < Math.min(i + peakWindow, voltage.length); j++) {
      if (voltage[j] > voltage[peak]) peak = j;
    }
    if (!(voltage[peak] * scale >= minPeak)) continue;
    spikes.push({ peak });
    lastPeak = peak;
  }
  return spikes;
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
