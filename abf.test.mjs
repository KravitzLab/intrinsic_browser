import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAbf } from './abf.mjs';
import { demoBuffer } from './demo.mjs';

test('reads ABF1 interleaved channels with separate gains and sweep boundaries', () => {
  const recording = readAbf(demoBuffer());
  assert.equal(recording.rate, 10000);
  assert.equal(recording.sweeps.length, 7);
  assert.deepEqual(recording.channels.map(channel => channel.unit), ['mV', 'pA']);
  assert.equal(recording.readSweep(0, 0).length, 10000);
  assert.ok(Math.abs(recording.readSweep(0, 0)[0] + 69) < .2);
  assert.ok(Math.abs(recording.readSweep(0, 1)[2500] + 90) < .02);
  assert.ok(Math.abs(recording.readSweep(6, 1)[2500] - 180) < .02);
});

test('reads ABF2 variable-length sweeps and float samples without ADC gains', () => {
  const buffer = new ArrayBuffer(3072);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode('ABF2'));
  bytes[7] = 2;
  view.setUint32(12, 2, true);
  view.setUint16(30, 1, true);
  const setSection = (offset, block, size, count) => {
    view.setUint32(offset, block, true);
    view.setUint32(offset + 4, size, true);
    view.setBigInt64(offset + 8, BigInt(count), true);
  };
  setSection(76, 1, 128, 1);
  setSection(92, 2, 96, 1);
  setSection(220, 3, 32, 1);
  setSection(236, 4, 4, 5);
  setSection(316, 5, 8, 2);
  view.setInt16(512, 1, true);
  view.setFloat32(514, 100, true);
  view.setInt32(1024 + 74, 1, true);
  view.setInt32(1024 + 78, 2, true);
  bytes.fill(32, 1536, 1568);
  bytes.set(new TextEncoder().encode('prefix\0\0Vm\0mV\0'), 1536);
  view.setInt32(2564, 2, true);
  view.setInt32(2572, 3, true);
  [-70, -69, -67, -64, -61].forEach((value, index) => view.setFloat32(2048 + 4 * index, value, true));
  const recording = readAbf(buffer);
  assert.equal(recording.rate, 10000);
  assert.equal(recording.channels[0].unit, 'mV');
  assert.deepEqual(Array.from(recording.readSweep(0, 0)), [-70, -69]);
  assert.deepEqual(Array.from(recording.readSweep(1, 0)), [-67, -64, -61]);
});

test('rejects truncated data and files without an ABF signature', () => {
  assert.throws(() => readAbf(demoBuffer().slice(0, -1)), /truncated/);
  assert.throws(() => readAbf(new ArrayBuffer(512)), /Axon Binary Format/);
});
