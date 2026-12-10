/**
 * Read the acquired ADC samples from uncompressed Axon ABF files.
 * Header field layouts are documented by the ABF SDK and pyABF.
 */
export function readAbf(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('windows-1252');
  const i16 = offset => view.getInt16(offset, true);
  const i32 = offset => view.getInt32(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  const f32 = offset => view.getFloat32(offset, true);
  const label = (offset, size) => decoder.decode(bytes.subarray(offset, offset + size))
    .split('\0')[0].trim().replaceAll('µ', 'u');

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function region(offset, size) {
    check(Number.isSafeInteger(size) && offset >= 0 && size >= 0 && offset + size <= bytes.length,
      'The ABF file is truncated or has an invalid section.');
  }

  function section(header, minimumSize) {
    const offset = u32(header) * 512;
    const size = u32(header + 4);
    const count = Number(view.getBigInt64(header + 8, true));
    check(Number.isSafeInteger(count) && count >= 0, 'Invalid ABF section count.');
    if (count) {
      check(offset >= 512 && size >= minimumSize, 'Invalid ABF section layout.');
      region(offset, size * count);
    }
    return { offset, size, count };
  }

  function strings({ offset, size, count }) {
    if (!count) return [];
    const raw = bytes.subarray(offset, offset + size);
    for (let i = raw.length - 2; i >= 0; i--) {
      if (raw[i] === 0 && raw[i + 1] === 0) {
        return decoder.decode(raw.subarray(i + 1)).split('\0')
          .map(value => value.trim().replaceAll('µ', 'u'));
      }
    }
    return [];
  }

  region(0, 512);
  const signature = label(0, 4);
  let header;
  if (signature === 'ABF2') {
    const protocol = section(76, 122);
    const adc = section(92, 82);
    const names = strings(section(220, 1));
    const data = section(236, 2);
    const sync = section(316, 8);
    const base = protocol.offset;
    check(protocol.count === 1 && adc.count >= 1 && adc.count <= 32, 'Invalid ABF2 channel or protocol information.');
    check(bytes[base + 6] === 0, 'This viewer supports uncompressed ABF recordings.');
    header = {
      version: Array.from(bytes.subarray(4, 8)).reverse().join('.'),
      mode: i16(base),
      rate: 1e6 / f32(base + 2),
      range: f32(base + 110),
      resolution: i32(base + 118),
      protocol: names[u32(72)],
      format: i16(30),
      dataOffset: data.offset,
      dataCount: data.count,
      dataSize: data.size,
      episodes: u32(12),
      sync,
      readCommands() {
        if (i16(base + 182) || section(172, 10).count) return [];
        const outputs = section(108, 46);
        const epochs = section(156, 22);
        const definitions = Array.from({ length: epochs.count }, (_, index) => {
          const offset = epochs.offset + index * epochs.size;
          return {
            id: i16(offset), dac: i16(offset + 2), type: i16(offset + 4),
            level: f32(offset + 6), levelDelta: f32(offset + 10),
            duration: i32(offset + 14), durationDelta: i32(offset + 18),
          };
        });
        return Array.from({ length: outputs.count }, (_, index) => {
          const offset = outputs.offset + index * outputs.size;
          const id = i16(offset);
          return {
            id, name: names[i32(offset + 24)], unit: names[i32(offset + 28)],
            enabled: i16(offset + 40) === 1 && i16(offset + 42) === 1,
            holding: f32(offset + 12), retainLast: i16(offset + 44) !== 0,
            epochs: definitions.filter(epoch => epoch.dac === id),
          };
        });
      },
      channels: Array.from({ length: adc.count }, (_, index) => {
        const offset = adc.offset + index * adc.size;
        return {
          name: names[i32(offset + 74)],
          unit: names[i32(offset + 78)],
          gains: [f32(offset + 40), f32(offset + 48), f32(offset + 28),
            i16(offset + 2) === 1 ? f32(offset + 6) : 1],
          offset: f32(offset + 44) - f32(offset + 52),
        };
      }),
    };
  } else if (signature === 'ABF') {
    region(0, 2048);
    const channelCount = i16(120);
    const dataOffset = i32(40) * 512 + i16(14);
    check(channelCount >= 1 && channelCount <= 16, 'Invalid ABF1 channel count.');
    const format = i16(100);
    const hasTelegraph = i32(40) * 512 >= 6144;
    if (hasTelegraph) region(0, 6144);
    header = {
      version: f32(4).toFixed(3),
      mode: i16(8),
      rate: 1e6 / (f32(122) * channelCount),
      range: f32(244),
      resolution: i32(252),
      protocol: hasTelegraph ? label(4898, 256) : '',
      format,
      dataOffset,
      dataCount: i32(10),
      dataSize: format === 1 ? 4 : 2,
      episodes: i32(16),
      sync: { offset: i32(92) * 512, size: 8, count: i32(96) },
      readCommands() {
        if (!hasTelegraph || Array.from({ length: 4 }, (_, index) => i16(3360 + index * 2)).some(Boolean)) return [];
        return Array.from({ length: 2 }, (_, id) => ({
          id, name: label(1306 + id * 10, 10), unit: label(1346 + id * 8, 8),
          enabled: i16(2296 + id * 2) === 1 && i16(2300 + id * 2) === 1,
          holding: f32(5298 + 4 * id), retainLast: i16(2304 + id * 2) !== 0,
          epochs: Array.from({ length: 10 }, (_, index) => {
            const slot = id * 10 + index;
            return {
              id: index, type: i16(2308 + 2 * slot), level: f32(2348 + 4 * slot),
              levelDelta: f32(2428 + 4 * slot), duration: i32(2508 + 4 * slot),
              durationDelta: i32(2588 + 4 * slot),
            };
          }),
        }));
      },
      channels: Array.from({ length: channelCount }, (_, index) => {
        const adc = i16(410 + 2 * index);
        check(adc >= 0 && adc < 16, 'Invalid ABF1 channel order.');
        const slot = 4 * adc;
        return {
          name: label(442 + 10 * adc, 10),
          unit: label(602 + 8 * adc, 8),
          gains: [f32(922 + slot), f32(1050 + slot), f32(730 + slot),
            hasTelegraph && i16(4512 + 2 * adc) === 1 ? f32(4576 + slot) : 1],
          offset: f32(986 + slot) - f32(1114 + slot),
        };
      }),
    };
  } else {
    throw new Error('Choose an Axon Binary Format (.abf) file.');
  }

  const { format, rate, dataSize, dataOffset, dataCount, channels, sync } = header;
  check((format === 0 && dataSize === 2) || (format === 1 && dataSize === 4),
    'Unsupported ABF sample encoding.');
  check(Number.isFinite(rate) && rate > 0, 'Invalid ABF sampling rate.');
  check(dataOffset >= 512 && dataCount > 0, 'This ABF does not contain recorded samples.');
  check(sync.count >= 0 && (!sync.count || sync.offset >= 512), 'Invalid ABF sweep table.');
  if (sync.count) region(sync.offset, sync.count * sync.size);

  const sweepCount = header.mode === 3 ? 1 : header.episodes;
  check(sweepCount > 0 && sweepCount <= 100000, 'Invalid or unsupported ABF sweep count.');
  const hasSweepLengths = header.mode !== 3 && sync.count === sweepCount;
  check(header.mode === 3 || !sync.count || hasSweepLengths,
    'The ABF sweep table does not match its episode count.');
  let sampleOffset = 0;
  const sweeps = Array.from({ length: sweepCount }, (_, index) => {
    const length = hasSweepLengths ? i32(sync.offset + sync.size * index + 4) : dataCount / sweepCount;
    check(length > 0 && Number.isInteger(length / channels.length), 'Invalid ABF sweep length.');
    const sweep = { offset: sampleOffset, length: length / channels.length };
    sampleOffset += length;
    return sweep;
  });
  region(dataOffset, sampleOffset * dataSize);
  const sampleLimit = sync.count && sync.offset > dataOffset ? sync.offset : bytes.length;
  check(dataOffset + sampleOffset * dataSize <= sampleLimit, 'ABF samples overlap the sweep table.');

  const scaledChannels = channels.map(({ name, unit, gains, offset }, index) => {
    const gain = format === 0 ? gains.reduce((scale, factor) => scale / factor, 1)
      * header.range / header.resolution : 1;
    check(Number.isFinite(gain) && gain !== 0 && (format !== 0 || Number.isFinite(offset)),
      'Invalid ABF channel calibration.');
    return { name: name || `ADC ${index + 1}`, unit: unit || '', gain, offset: format === 0 ? offset : 0 };
  });

  let commands = [];
  if (header.mode === 5) {
    try {
      commands = header.readCommands().filter(output => output.enabled).map(output => ({
        ...output,
        name: output.name || `DAC ${output.id + 1}`,
        epochs: output.epochs.filter(epoch => epoch.type !== 0).sort((a, b) => a.id - b.id),
      }));
    } catch {
      // A missing or invalid optional DAC table does not prevent ADC inspection.
    }
  }

  return {
    version: header.version,
    protocol: (header.protocol || '').split(/[\\/]/).at(-1),
    rate,
    channels: scaledChannels,
    sweeps,
    commands,
    readSweep(index, channelIndex, maxSamples = Infinity) {
      const sweep = sweeps[index];
      const channel = scaledChannels[channelIndex];
      if (!sweep || !channel) throw new RangeError('Sweep or channel out of range.');
      const samples = new Float64Array(Math.min(sweep.length, maxSamples));
      const readSample = format === 0 ? i16 : f32;
      let offset = dataOffset + (sweep.offset + channelIndex) * dataSize;
      const stride = channels.length * dataSize;
      for (let i = 0; i < samples.length; i++, offset += stride) {
        samples[i] = readSample(offset) * channel.gain + channel.offset;
      }
      return samples;
    },
  };
}
