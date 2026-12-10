import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAbf } from './abf.mjs';
import { demoBuffer } from './demo.mjs';
import { afterhyperpolarization, analyzeStep, baselineQc, currentSteps, detectSpikes, frequencyCurrentSummary, spikeShape } from './analysis.mjs';
import { membraneProperties } from './passive.mjs';

test('baseline QC uses the command preamble or a bounded start-of-sweep fallback', () => {
  const recording = readAbf(demoBuffer());
  const qc = baselineQc(recording, 0, 0);
  assert.equal(qc.preamble, true);
  assert.equal(qc.windowMs, 15.6);
  assert.equal(qc.holdingPa, 0);
  const samples = recording.readSweep(0, 0).slice(0, 156);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const rms = Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length);
  assert.ok(Math.abs(qc.baselineMv - mean) < 1e-10);
  assert.ok(Math.abs(qc.noiseMv - rms) < 1e-10);
  recording.commands.length = 0;
  const fallback = baselineQc(recording, 0, 0);
  assert.equal(fallback.preamble, false);
  assert.equal(fallback.windowMs, 100);
  assert.ok(Number.isNaN(fallback.holdingPa));
});

test('uses the variable command epoch, including the zero-current sweep', () => {
  const recording = readAbf(demoBuffer());
  const [step] = currentSteps(recording);
  assert.equal(step.label, 'Current · Epoch 2');
  assert.deepEqual(step.rows.map(row => row.deltaPa), [-90, -45, 0, 45, 90, 135, 180]);
  assert.ok(step.rows.every(row => row.start === 2000 && row.end === 7600));
});

test('counts in-epoch peaks and computes resistance for a nonspiking negative step', () => {
  const recording = readAbf(demoBuffer());
  const [step] = currentSteps(recording);
  const rows = step.rows.map(row => {
    const voltage = recording.readSweep(row.sweep, 0);
    return analyzeStep(voltage, detectSpikes(voltage, recording.rate, 1), row, recording.rate, 1);
  });
  assert.deepEqual(rows.map(row => row.count), [0, 0, 0, 0, 2, 3, 3]);
  assert.equal(rows[4].rate, 2 / .56);
  assert.ok(Math.abs(rows[0].resistance - 93.68) < .02);
  assert.ok(Number.isFinite(rows[0].tauMs));
  assert.ok(rows[0].sagRatio > 0 && rows[0].sagRatio < 1);
  assert.ok(Number.isNaN(rows[2].resistance));
  assert.equal(rows[2].tauMs, undefined);
});

test('recovers a known membrane time constant and the fraction of voltage recovered', () => {
  const rate = 10000;
  const voltage = Float64Array.from({ length: 3000 }, (_, index) => index < 1800
    ? -70 - 20 * (1 - Math.exp(-index / (rate * .025))) : -82);
  const row = membraneProperties(voltage, rate, -70);
  assert.ok(Math.abs(row.tauMs - 25) < .001);
  assert.ok(row.tauR2 > .999999);
  const trough = voltage[1799];
  assert.ok(Math.abs(row.sagRatio - (-82 - trough) / (-70 - trough)) < 1e-10);
  assert.deepEqual(membraneProperties(Float64Array.from({ length: 100 }, () => -60), rate, -70), {});
});

test('extracts spike shape and separate fast and slow post-step AHP windows', () => {
  const voltage = Float64Array.from([-70, -60, -40, 0, 30, 0, -30, -50, -60, -55, -50, -65]);
  const [shape] = spikeShape(voltage, [{ peak: 4, threshold: 2, trough: 8 }], 10000, 1);
  assert.ok(shape.heightMv > 60);
  assert.ok(shape.widthMs > 0);
  assert.ok(shape.riseMs > 0);
  assert.ok(shape.decayMs > 0);
  assert.ok(shape.ahpDepthMv > 0);

  const rate = 1000;
  const trace = Float64Array.from({ length: 1300 }, (_, i) => i < 100 ? -70 : i < 200 ? -60
    : i < 260 ? -75 : i < 700 ? -70 : i < 760 ? -82 : -70);
  const result = afterhyperpolarization(trace, { start: 100, end: 200, baselineStart: 0 }, rate, 1);
  assert.equal(result.baselineMv, -70);
  assert.equal(result.mahp.deltaMv, -5);
  assert.equal(result.sahp.deltaMv, -12);
  assert.ok(result.mahp.timeMs <= 100);
  assert.ok(result.sahp.timeMs <= 1000);
});

test('summarizes rheobase and the desktop ascending-branch F-I fit', () => {
  const summary = frequencyCurrentSummary([
    { deltaPa: 0, count: 0, rate: 0, peakRateHz: NaN },
    { deltaPa: 10, count: 1, rate: 1.5, peakRateHz: NaN },
    { deltaPa: 20, count: 2, rate: 3, peakRateHz: 5 },
    { deltaPa: 30, count: 4, rate: 4.5, peakRateHz: 10 },
    { deltaPa: 40, count: 5, rate: 4.75, peakRateHz: 12 },
  ]);
  assert.equal(summary.rheobasePa, 10);
  assert.equal(summary.fiSlopeHzPerPa, .15);
  assert.ok(Math.abs(summary.fiSlopeR2 - 1) < 1e-12);
  assert.equal(summary.fiSlopePoints, 3);
  assert.equal(summary.maxFiringRateHz, 4.75);
  assert.equal(summary.currentAtMaxFiringPa, 40);
  assert.equal(summary.maxPeakInstantaneousRateHz, 12);
});

test('skips ramp commands and treats incomplete voltage epochs as missing', () => {
  const recording = readAbf(demoBuffer());
  const [step] = currentSteps(recording);
  const voltage = recording.readSweep(0, 0);
  voltage[3000] = NaN;
  assert.ok(Number.isNaN(analyzeStep(voltage, [], step.rows[0], recording.rate, 1).rate));
  recording.commands[0].epochs[1].type = 2;
  assert.deepEqual(currentSteps(recording), []);
});
