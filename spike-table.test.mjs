import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spikeEventRows, spikeTableCsv } from './spike-table.mjs';

test('creates a per-spike row for every detected spike and exports valid CSV', () => {
  const spikes = [{ peak: 20, threshold: 17, trough: 24 }, { peak: 40, threshold: 37, trough: 44 }];
  const shapes = [
    { threshold: 17, trough: 24, thresholdMv: -40, peakMv: 30, troughMv: -50, heightMv: 70, widthMs: .8, ahpDepthMv: 10, riseMs: .15, decayMs: .2, upstrokeMvMs: 300, downstrokeMvMs: -100 },
    { threshold: 37, trough: 44, thresholdMv: -38, peakMv: 32, troughMv: -48, heightMv: 70, widthMs: .9, ahpDepthMv: 10, riseMs: .15, decayMs: .2, upstrokeMvMs: 310, downstrokeMvMs: -110 },
  ];
  const rows = spikeEventRows({
    recording: '=cell,"A".abf', sweep: 2, spikes, shapes, rate: 10000,
    step: { start: 10, end: 30, deltaPa: 50 }, epoch: 'Current · Epoch 2',
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.spikeIndex), [1, 2]);
  assert.deepEqual(rows.map(row => row.duringStep), [true, false]);
  assert.equal(rows[0].timeFromStepOnsetMs, 1);
  assert.equal(rows[0].peakTimeS, .002);
  assert.ok(Number.isNaN(rows[0].isiFromPreviousMs));
  assert.equal(rows[1].isiFromPreviousMs, 2);
  const csv = spikeTableCsv(rows).join('');
  assert.match(csv, /"recording","sweep","spike_index"/);
  assert.match(csv, /"'=cell,""A""\.abf"/);
  assert.match(csv, /"true"/);
  assert.match(csv, /"false"/);
});

test('leaves step timing blank when the recording has no selected current step', () => {
  const [row] = spikeEventRows({
    recording: 'free_run.abf', sweep: 0, spikes: [{ peak: 5, threshold: 3, trough: 8 }],
    shapes: [{ threshold: 3, trough: 8, thresholdMv: -40, peakMv: 20, troughMv: -50,
      heightMv: 60, widthMs: .5, ahpDepthMv: 10, riseMs: .2, decayMs: .3,
      upstrokeMvMs: 200, downstrokeMvMs: -80 }],
    rate: 1000, step: null, epoch: '',
  });
  assert.equal(row.duringStep, false);
  assert.ok(Number.isNaN(row.stepCurrentPa));
  assert.ok(Number.isNaN(row.timeFromStepOnsetMs));
});
