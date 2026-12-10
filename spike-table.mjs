const columns = [
  ['recording', 'recording'],
  ['sweep', 'sweep'],
  ['spike_index', 'spikeIndex'],
  ['epoch', 'epoch'],
  ['step_current_pA', 'stepCurrentPa'],
  ['during_step', 'duringStep'],
  ['peak_time_s', 'peakTimeS'],
  ['time_from_step_onset_ms', 'timeFromStepOnsetMs'],
  ['threshold_time_s', 'thresholdTimeS'],
  ['threshold_voltage_mV', 'thresholdMv'],
  ['peak_voltage_mV', 'peakMv'],
  ['trough_time_s', 'troughTimeS'],
  ['trough_voltage_mV', 'troughMv'],
  ['height_mV', 'heightMv'],
  ['half_width_ms', 'widthMs'],
  ['ahp_depth_mV', 'ahpDepthMv'],
  ['rise_time_ms', 'riseMs'],
  ['decay_time_ms', 'decayMs'],
  ['upstroke_mV_per_ms', 'upstrokeMvMs'],
  ['downstroke_mV_per_ms', 'downstrokeMvMs'],
  ['isi_from_previous_ms', 'isiFromPreviousMs'],
];

function csvCell(value) {
  if (value == null || typeof value === 'number' && !Number.isFinite(value)) return '';
  let text = String(value);
  if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function spikeEventRows({ recording, sweep, spikes, shapes, rate, step = null, epoch = '' }) {
  return spikes.map((spike, index) => {
    const shape = shapes[index];
    const duringStep = Boolean(step && spike.peak >= step.start && spike.peak < step.end);
    const previous = spikes[index - 1];
    return {
      recording,
      sweep: sweep + 1,
      spikeIndex: index + 1,
      epoch,
      stepCurrentPa: step ? step.deltaPa : NaN,
      duringStep,
      peakTimeS: spike.peak / rate,
      timeFromStepOnsetMs: duringStep ? (spike.peak - step.start) * 1000 / rate : NaN,
      thresholdTimeS: shape.threshold / rate,
      thresholdMv: shape.thresholdMv,
      peakMv: shape.peakMv,
      troughTimeS: shape.trough / rate,
      troughMv: shape.troughMv,
      heightMv: shape.heightMv,
      widthMs: shape.widthMs,
      ahpDepthMv: shape.ahpDepthMv,
      riseMs: shape.riseMs,
      decayMs: shape.decayMs,
      upstrokeMvMs: shape.upstrokeMvMs,
      downstrokeMvMs: shape.downstrokeMvMs,
      isiFromPreviousMs: previous ? (spike.peak - previous.peak) * 1000 / rate : NaN,
    };
  });
}

export function spikeTableCsv(rows) {
  return [
    columns.map(([heading]) => csvCell(heading)).join(',') + '\n',
    ...rows.map(row => columns.map(([, key]) => csvCell(row[key])).join(',') + '\n'),
  ];
}
