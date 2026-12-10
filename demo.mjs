/** Generate a small deterministic ABF1 recording with voltage and current channels. */
export function demoBuffer() {
  const header = 6144;
  const rate = 10000;
  const points = 10000;
  const sweeps = 7;
  const channels = 2;
  const total = points * sweeps * channels;
  const buffer = new ArrayBuffer(header + 2 * total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const put = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  const i16 = (offset, value) => view.setInt16(offset, value, true);
  const i32 = (offset, value) => view.setInt32(offset, value, true);
  const f32 = (offset, value) => view.setFloat32(offset, value, true);

  put(0, 'ABF ');
  f32(4, 1.83);
  i16(8, 5);
  i32(10, total);
  i32(16, sweeps);
  i32(40, header / 512);
  i16(120, channels);
  f32(122, 1e6 / (rate * channels));
  i32(138, points * channels);
  f32(244, 10);
  i32(252, 32768);
  i16(410, 0);
  i16(412, 1);
  put(442, 'Voltage');
  put(452, 'Current');
  put(602, 'mV');
  put(610, 'pA');
  put(1306, 'Current');
  put(1346, 'pA');
  i16(2296, 1);
  i16(2300, 1);
  i16(2308, 1);
  i16(2310, 1);
  i16(2312, 1);
  f32(2352, -90);
  f32(2432, 45);
  i32(2508, 2000 - Math.floor(points / 64));
  i32(2512, 5600);
  i32(2516, 2400);
  put(4898, 'Synthetic current steps');
  for (let channel = 0; channel < channels; channel++) {
    const slot = channel * 4;
    f32(730 + slot, 1);
    f32(922 + slot, channel === 0 ? .1 : .01);
    f32(1050 + slot, 1);
  }

  let seed = 4834;
  let byteOffset = header;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const amplitude = -90 + 45 * sweep;
    for (let i = 0; i < points; i++) {
      const t = i / rate;
      const onset = .2;
      const stepEnd = .76;
      const elapsed = t - onset;
      const stepping = t >= onset && t < stepEnd;
      const response = stepping ? 1 - Math.exp(-elapsed / .021) : t >= stepEnd ? Math.exp(-(t - stepEnd) / .021) : 0;
      const sag = amplitude < 0 && stepping ? -amplitude * .026 * (1 - Math.exp(-elapsed / .16)) : 0;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      let voltage = -69 + amplitude * .12 * response + sag + .22 * (seed / 2 ** 32 - .5) + .18 * Math.sin(t * 29);
      if (stepping && amplitude >= 90 && t > .29) {
        const period = .27 - (amplitude - 90) * .0011;
        const phase = (t - .29) % period;
        voltage += 87 * Math.exp(-(((phase - .012) / .00125) ** 2))
          - 14 * Math.exp(-(((phase - .018) / .005) ** 2));
      }
      i16(byteOffset, Math.round(voltage * 327.68));
      i16(byteOffset + 2, Math.round((stepping ? amplitude : 0) * 32.768));
      byteOffset += 4;
    }
  }
  return buffer;
}
