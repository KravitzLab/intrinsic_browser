import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAbf } from './abf.mjs';
import { demoBuffer } from './demo.mjs';
import { analyzeStep, currentSteps, detectSpikes } from './analysis.mjs';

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
  assert.ok(Number.isNaN(rows[2].resistance));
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
