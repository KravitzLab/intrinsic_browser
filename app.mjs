import { readAbf } from './abf.mjs?v=0.5.0';
import { createPlot } from './plot.mjs';
import { afterhyperpolarization, analyzeStep, baselineQc, currentSteps, detectSpikes, frequencyCurrentSummary, spikeShape, voltageScale } from './analysis.mjs?v=0.6.2';
import { fiPlot } from './fi-plot.mjs?v=0.6.1';
import { spikeEventRows, spikeTableCsv } from './spike-table.mjs?v=0.6.3';

const byId = id => document.getElementById(id);
const canvas = byId('trace');
const files = [];
const format = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
let current;
let samples;
let visibleTraces = [];
let fullDuration = 1;
let range = [0, 1];
let busy = false;
let spikes = [];
let stepPlans = [];
let fiRows = [];
let spikeRows = [];
let analysisRevision = 0;

const plot = createPlot(canvas, setRange);

function notify(messages = []) {
  const notice = byId('notice');
  notice.textContent = messages.join('\n');
  notice.hidden = !messages.length;
}

function shortNumber(value) {
  if (Number.isFinite(value)) {
    if (value !== 0 && Math.abs(value) < .001) return value.toExponential(2);
    return format.format(value);
  }
  return '—';
}

function setRange(start, end) {
  if (!(end > start)) return;
  const span = Math.min(fullDuration, Math.max(end - start, 2 / current.recording.rate));
  const left = Math.min(Math.max(0, (start + end - span) / 2), fullDuration - span);
  range = [left, left + span];
  renderPlot();
}

function renderPlot() {
  const { recording, channel } = current;
  const { name, unit } = recording.channels[channel];
  plot({
    rate: recording.rate, ylabel: unit ? `${name} (${unit})` : name, traces: visibleTraces, range,
    spikes: byId('show-spikes').checked ? spikes : [],
    step: voltageScale(unit) && selectedStep()?.rows[current.sweep],
  });
  const span = range[1] - range[0];
  byId('zoom-in').disabled = span <= 2 / recording.rate;
  byId('zoom-out').disabled = span >= fullDuration;
  byId('reset').disabled = span >= fullDuration;
}

function renderSweep() {
  const { recording, sweep, channel, overlays, cache } = current;
  const { unit, name } = recording.channels[channel];
  const visible = [...overlays].filter(index => index !== sweep);
  visible.push(sweep);
  for (const index of cache.keys()) {
    if (!visible.includes(index)) cache.delete(index);
  }
  visibleTraces = visible.map(index => {
    if (!cache.has(index)) cache.set(index, recording.readSweep(index, channel));
    return { index, active: index === sweep, samples: cache.get(index) };
  });
  samples = cache.get(sweep);
  fullDuration = visibleTraces.reduce((longest, { samples }) =>
    Math.max(longest, Math.max(1, samples.length - 1) / recording.rate), 0);
  range = [0, fullDuration];
  renderSpikes();
  renderPlot();
  if (fiRows.length) byId('fi-chart').replaceChildren(fiPlot(fiRows, sweep, activateSweep));

  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const value of samples) {
    if (!Number.isFinite(value)) continue;
    count++;
    sum += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const metrics = { mean: sum / count, minimum: min, maximum: max };
  for (const [key, value] of Object.entries(metrics)) {
    byId(key).textContent = Number.isFinite(value) && unit ? `${shortNumber(value)} ${unit}` : shortNumber(value);
  }
  byId('duration').textContent = `${shortNumber(samples.length / recording.rate)} s`;
  byId('finite').textContent = `${format.format(count)} / ${format.format(samples.length)}`;
  byId('qc-selection').textContent = `Sweep ${sweep + 1} · ${name}`;
  const qc = current.baselines[sweep];
  for (const [id, value, label] of [
    ['baseline-voltage', qc.baselineMv, 'mV'],
    ['baseline-noise', qc.noiseMv, 'mV'],
    ['holding-current', qc.holdingPa, 'pA'],
  ]) byId(id).textContent = Number.isFinite(value) ? `${shortNumber(value)} ${label}` : '—';
  const window = qc.preamble ? 'Command preamble' : 'Start of sweep (fallback)';
  const qcChannel = recording.channels[current.baselineChannel]?.name;
  byId('baseline-window').textContent = `${window} · ${shortNumber(qc.windowMs)} ms${qcChannel ? ' · ' + qcChannel : ''}`;
  byId('baseline-window').hidden = false;
}

function renderSweeps() {
  const { recording, sweep, overlays, excluded, baselines } = current;
  const list = byId('sweep-list');
  const scrollTop = list.scrollTop;
  const content = document.createDocumentFragment();
  recording.sweeps.forEach((_, index) => {
    const row = document.createElement('div');
    row.className = index === sweep ? 'sweep-row active' : 'sweep-row';
    row.classList.toggle('excluded', excluded.has(index));
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `Sweep ${index + 1}`;
    const { baselineMv, noiseMv } = baselines[index];
    if (Number.isFinite(baselineMv)) {
      const label = document.createElement('span');
      label.className = 'sweep-baseline';
      label.textContent = `${shortNumber(baselineMv)} mV · RMS ${shortNumber(noiseMv)}`;
      label.title = 'Baseline voltage and RMS noise (mV)';
      button.append(label);
    }
    button.setAttribute('aria-label', `Sweep ${index + 1}`);
    button.setAttribute('aria-pressed', String(index === sweep));
    button.addEventListener('click', () => activateSweep(index));
    const exclude = document.createElement('button');
    exclude.type = 'button';
    exclude.className = 'exclude-sweep';
    updateExcludeButton(exclude, index, excluded.has(index));
    exclude.addEventListener('click', () => {
      const remove = !excluded.has(index);
      if (remove) excluded.add(index);
      else excluded.delete(index);
      row.classList.toggle('excluded', remove);
      updateExcludeButton(exclude, index, remove);
      updateInclusion();
      runAnalysis();
    });
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'overlay-sweep';
    check.checked = overlays.has(index);
    check.setAttribute('aria-label', `Overlay sweep ${index + 1}`);
    check.addEventListener('change', () => {
      if (check.checked) overlays.add(index);
      else overlays.delete(index);
      updateOverlays();
      renderSweep();
    });
    row.append(button, exclude, check);
    content.append(row);
  });
  list.replaceChildren(content);
  list.scrollTop = scrollTop;
  byId('sweep-headings').hidden = false;
  byId('sweep-help').textContent = 'Exclude removes a sweep from analysis.';
  updateInclusion();
  updateOverlays();
}

function updateExcludeButton(button, index, excluded) {
  const action = excluded ? 'Include' : 'Exclude';
  button.textContent = action;
  button.setAttribute('aria-label', `${action} sweep ${index + 1}`);
}

function updateInclusion() {
  const total = current.recording.sweeps.length;
  const excluded = current.excluded.size;
  byId('sweep-count').textContent = `${format.format(total - excluded)} / ${format.format(total)} included`;
  byId('include-all').hidden = !excluded;
}

function updateBaselines() {
  const { recording, channel } = current;
  const source = voltageScale(recording.channels[channel].unit) ? channel
    : recording.channels.findIndex(item => voltageScale(item.unit));
  if (current.baselineChannel === source) return;
  current.baselineChannel = source;
  current.baselines = recording.sweeps.map((_, sweep) => baselineQc(recording, sweep, source));
}

function updateOverlays() {
  const { overlays } = current;
  const boxes = byId('sweep-list').querySelectorAll('.overlay-sweep');
  boxes.forEach((box, index) => {
    box.checked = overlays.has(index);
  });
  byId('overlay-all').hidden = overlays.size === boxes.length;
  byId('clear-overlays').hidden = !overlays.size;
  byId('clear-overlays').textContent = `Clear overlays (${overlays.size})`;
}

function activateSweep(index) {
  const list = byId('sweep-list');
  const previous = list.children[current.sweep];
  current.sweep = index;
  previous.classList.remove('active');
  previous.firstElementChild.setAttribute('aria-pressed', 'false');
  const row = list.children[index];
  row.classList.add('active');
  row.firstElementChild.setAttribute('aria-pressed', 'true');
  row.firstElementChild.focus();
  renderSweep();
}

function renderFiles() {
  byId('files').replaceChildren(...files.map(entry => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'file';
    button.textContent = entry.name;
    button.title = entry.name;
    button.setAttribute('aria-pressed', String(entry === current));
    button.addEventListener('click', () => activate(entry, true));
    return button;
  }));
}

function activate(entry, focus = false) {
  if (current !== entry) current?.cache.clear();
  current = entry;
  const { recording, channel } = entry;
  const channelSelect = byId('channel');
  channelSelect.replaceChildren(...recording.channels.map(({ name, unit }, index) =>
    new Option(unit ? `${name} (${unit})` : name, index)));
  channelSelect.value = channel;
  channelSelect.disabled = false;
  const details = [entry.name, `ABF ${recording.version}`, `${shortNumber(recording.rate / 1000)} kHz`, recording.protocol];
  byId('recording-meta').textContent = details.filter(Boolean).join(' · ');
  byId('plot-empty').hidden = true;
  byId('export').disabled = false;
  canvas.classList.add('ready');
  renderFiles();
  updateBaselines();
  renderSweeps();
  stepPlans = currentSteps(recording);
  resetAnalysisControls();
  renderSweep();
  runAnalysis();
  if (focus) byId('files').children[files.indexOf(entry)].focus({ preventScroll: true });
}

function newEntry(name, recording) {
  return {
    name, recording, sweep: 0, overlays: new Set(), excluded: new Set(), cache: new Map(),
    channel: Math.max(0, recording.channels.findIndex(item => voltageScale(item.unit))),
  };
}

async function runLoad(load) {
  if (busy) return;
  busy = true;
  byId('open').disabled = true;
  byId('demo').disabled = true;
  notify();
  try { await load(); }
  catch (error) { notify([error.message]); }
  finally {
    busy = false;
    byId('open').disabled = false;
    byId('demo').disabled = false;
  }
}

function loadFiles(incoming) {
  if (!incoming.length) return;
  return runLoad(async () => {
    const errors = [];
    let first;
    for (const file of incoming) {
      try {
        const entry = newEntry(file.name, readAbf(await file.arrayBuffer()));
        files.push(entry);
        first ??= entry;
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    if (first) activate(first);
    notify(errors);
  });
}

byId('demo').addEventListener('click', () => runLoad(async () => {
  let entry = files.find(item => item.demo);
  if (!entry) {
    const { demoBuffer } = await import('./demo.mjs');
    entry = newEntry('Synthetic current steps.abf', readAbf(demoBuffer()));
    entry.demo = true;
    files.push(entry);
  }
  activate(entry);
}));
byId('open').addEventListener('click', () => byId('file-input').click());
byId('file-input').addEventListener('change', event => {
  loadFiles(Array.from(event.target.files));
  event.target.value = '';
});
const drop = byId('drop');
drop.addEventListener('dragover', event => {
  event.preventDefault();
  drop.classList.add('dragging');
});
drop.addEventListener('dragleave', event => {
  if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
});
drop.addEventListener('drop', event => {
  event.preventDefault();
  drop.classList.remove('dragging');
  loadFiles(Array.from(event.dataTransfer.files));
});
window.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
window.addEventListener('drop', event => {
  if (event.dataTransfer.files.length) event.preventDefault();
});

byId('channel').addEventListener('change', event => {
  current.channel = Number(event.target.value);
  current.cache.clear();
  updateBaselines();
  renderSweeps();
  resetAnalysisControls();
  renderSweep();
  runAnalysis();
});
byId('include-all').addEventListener('click', () => {
  current.excluded.clear();
  Array.from(byId('sweep-list').children).forEach((row, index) => {
    row.classList.remove('excluded');
    updateExcludeButton(row.querySelector('.exclude-sweep'), index, false);
  });
  updateInclusion();
  byId('sweep-list').children[current.sweep].querySelector('.exclude-sweep').focus();
  runAnalysis();
});
byId('overlay-all').addEventListener('click', () => {
  current.recording.sweeps.forEach((_, index) => current.overlays.add(index));
  updateOverlays();
  byId('clear-overlays').focus();
  renderSweep();
});
byId('clear-overlays').addEventListener('click', () => {
  current.overlays.clear();
  updateOverlays();
  byId('overlay-all').focus();
  renderSweep();
});
byId('sweep-list').addEventListener('keydown', event => {
  const shift = { ArrowUp: -1, ArrowDown: 1 }[event.key];
  if (!shift || event.target.tagName !== 'BUTTON' || event.target.classList.contains('exclude-sweep')) return;
  event.preventDefault();
  const next = current.sweep + shift;
  if (next >= 0 && next < current.recording.sweeps.length) activateSweep(next);
});
byId('zoom-in').addEventListener('click', () => {
  const margin = (range[1] - range[0]) / 4;
  setRange(range[0] + margin, range[1] - margin);
});
byId('zoom-out').addEventListener('click', () => {
  const margin = (range[1] - range[0]) / 2;
  setRange(range[0] - margin, range[1] + margin);
});
byId('reset').addEventListener('click', () => setRange(0, fullDuration));
canvas.addEventListener('dblclick', () => {
  if (current) setRange(0, fullDuration);
});
function downloadCsv(chunks, filename) {
  const url = URL.createObjectURL(new Blob(chunks, { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

byId('export').addEventListener('click', () => {
  const { name, unit } = current.recording.channels[current.channel];
  const column = unit ? `${name} (${unit})` : name;
  const safeColumn = /^[=+@\-\t\r\n]/.test(column) ? "'" + column : column;
  const chunks = [`time_s,"${safeColumn.replaceAll('"', '""')}"\n`];
  let rows = '';
  samples.forEach((value, index) => {
    rows += `${index / current.recording.rate},${Number.isFinite(value) ? value : ''}\n`;
    if (index % 4096 === 4095) {
      chunks.push(rows);
      rows = '';
    }
  });
  chunks.push(rows);
  downloadCsv(chunks, `${current.name.replace(/\.abf$/i, '')}_sweep-${current.sweep + 1}_ch-${current.channel + 1}.csv`);
});

function selectedStep() {
  return stepPlans[Number(byId('step-epoch').value) - 1];
}

function getSpikeSettings() {
  const threshold = byId('spike-threshold');
  const peak = byId('minimum-peak');
  if (!threshold.checkValidity() || !Number.isFinite(threshold.valueAsNumber)) threshold.value = 20;
  if (!peak.checkValidity() || !Number.isFinite(peak.valueAsNumber)) peak.value = -20;
  return [threshold.valueAsNumber, peak.valueAsNumber];
}

function clearAnalysis() {
  fiRows = [];
  spikeRows = [];
  byId('fi-results').hidden = true;
  byId('feature-results').hidden = true;
  byId('export-analysis').disabled = true;
  byId('export-spikes').disabled = true;
  byId('export-spikes').textContent = 'Download spike table CSV';
  const scale = voltageScale(current.recording.channels[current.channel].unit);
  byId('step-summary').textContent = selectedStep()
    ? 'Shading marks the selected command epoch. Firing rate counts peaks within that epoch.'
    : scale && !stepPlans.length ? 'No supported current-step command found. Spike detection is available for the full sweep.' : '';
}

function resetAnalysisControls() {
  const scale = voltageScale(current.recording.channels[current.channel].unit);
  for (const id of ['show-spikes', 'spike-threshold', 'minimum-peak']) byId(id).disabled = !scale;
  const selector = byId('step-epoch');
  selector.replaceChildren(...[new Option('None', 0), ...stepPlans.map((plan, index) => new Option(plan.label, index + 1))]);
  selector.value = stepPlans.length && scale ? '1' : '0';
  selector.disabled = !scale || !stepPlans.length;
}

function renderSpikes() {
  const { recording, channel, sweep } = current;
  const scale = voltageScale(recording.channels[channel].unit);
  spikes = scale ? detectSpikes(samples, recording.rate, scale, ...getSpikeSettings()) : [];
  const step = selectedStep()?.rows[sweep];
  const inStep = step && spikes.filter(({ peak }) => peak >= step.start && peak < step.end).length;
  const extra = step ? ` · ${inStep} during step` : '';
  byId('spike-summary').textContent = scale
    ? `Sweep ${sweep + 1} · ${spikes.length} spike${spikes.length === 1 ? '' : 's'}${extra}`
    : 'Select a voltage channel to detect spikes.';
}

for (const id of ['spike-threshold', 'minimum-peak', 'step-epoch']) {
  byId(id).addEventListener('change', () => {
    renderSpikes();
    renderPlot();
    runAnalysis();
  });
}
byId('show-spikes').addEventListener('change', renderPlot);

function showFiResults(rows) {
  fiRows = rows;
  spikeRows = rows.flatMap(row => row.spikeRows);
  updateSpikeExport();
  const summary = frequencyCurrentSummary(rows);
  for (const [id, value, unit] of [
    ['rheobase-summary', summary.rheobasePa, 'pA'],
    ['fi-slope-summary', summary.fiSlopeHzPerPa, 'Hz/pA'],
    ['fi-r2-summary', summary.fiSlopeR2, ''],
    ['max-rate-summary', summary.maxFiringRateHz, 'Hz'],
    ['instant-rate-summary', summary.maxPeakInstantaneousRateHz, 'Hz'],
  ]) byId(id).textContent = Number.isFinite(value) ? `${shortNumber(value)}${unit ? ' ' + unit : ''}` : '—';
  byId('fi-fit-points').textContent = summary.fiSlopePoints ? `${summary.fiSlopePoints} points on ascending branch` : 'F–I slope needs at least two firing steps';
  const firing = rows.filter(row => row.count > 0);
  const lowest = firing.reduce((min, row) => Math.min(min, row.deltaPa), Infinity);
  const valid = rows.filter(row => Number.isFinite(row.rate));
  const firingSummary = firing.length ? `Lowest tested current with a spike: ${shortNumber(lowest)} pA.`
    : valid.length ? 'No spikes detected within the valid steps.' : 'No steps have a complete voltage trace.';
  const missing = valid.length < rows.length ? ` ${rows.length - valid.length} steps contain missing samples.` : '';
  byId('step-summary').textContent = `${firingSummary}${missing} Passive measurements use nonspiking hyperpolarizing steps. Fit R² describes the membrane time constant fit.`;
  byId('fi-chart').replaceChildren(fiPlot(rows, current.sweep, activateSweep));
  const table = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `Sweep ${row.sweep + 1}`;
    button.addEventListener('click', () => activateSweep(row.sweep));
    tr.insertCell().append(button);
    const values = [row.deltaPa, row.count, row.rate, row.peakRateHz, row.resistance, row.tauMs, row.tauR2, row.sagRatio];
    for (const value of values) tr.insertCell().textContent = shortNumber(value);
    table.append(tr);
  }
  byId('fi-rows').replaceChildren(table);
  byId('fi-results').hidden = false;
  const featureTable = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = 'Sweep ' + (row.sweep + 1);
    button.addEventListener('click', () => activateSweep(row.sweep));
    tr.insertCell().append(button);
    tr.insertCell().textContent = shortNumber(row.deltaPa);
    tr.insertCell().textContent = String(row.shapeCount ?? 0);
    for (const key of ['meanHeightMv', 'meanWidthMs', 'meanRiseMs', 'meanDecayMs', 'meanAhpDepthMv', 'mahpDeltaMv', 'sahpDeltaMv']) {
      tr.insertCell().textContent = shortNumber(row[key]);
    }
    featureTable.append(tr);
  }
  byId('feature-rows').replaceChildren(featureTable);
  byId('feature-results').hidden = false;
  byId('export-analysis').disabled = false;
}

function updateSpikeExport() {
  byId('export-spikes').disabled = !spikeRows.length;
  byId('export-spikes').textContent = spikeRows.length
    ? `Download spike table CSV (${format.format(spikeRows.length)})`
    : 'Download spike table CSV';
}

async function runAnalysis() {
  const revision = ++analysisRevision;
  clearAnalysis();
  const { recording, channel } = current;
  const plan = selectedStep();
  const scale = voltageScale(recording.channels[channel].unit);
  if (!scale) return;
  const steps = plan ? plan.rows.filter(step => !current.excluded.has(step.sweep))
    : recording.sweeps.map((_, sweep) => ({ sweep })).filter(step => !current.excluded.has(step.sweep));
  if (!steps.length) {
    byId('step-summary').textContent = 'Include at least one sweep to run current-clamp analysis.';
    return;
  }
  const settings = getSpikeSettings();
  byId('step-summary').textContent = 'Analyzing sweeps…';
  const rows = [];
  let yieldAfter = 0;
  try {
    for (const step of steps) {
      if (performance.now() >= yieldAfter) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (revision !== analysisRevision) return;
        yieldAfter = performance.now() + 12;
      }
      const voltage = recording.readSweep(step.sweep, channel);
      const detected = detectSpikes(voltage, recording.rate, scale, ...settings);
      const row = plan
        ? analyzeStep(voltage, detected, step, recording.rate, scale)
        : { sweep: step.sweep, deltaPa: NaN, duration: voltage.length / recording.rate, count: detected.length, rate: detected.length / (voltage.length / recording.rate) };
      const shapesAll = spikeShape(voltage, detected, recording.rate, scale);
      row.spikeRows = spikeEventRows({
        recording: current.name, sweep: step.sweep, spikes: detected, shapes: shapesAll,
        rate: recording.rate, step: plan ? step : null, epoch: plan?.label ?? '',
      });
      const evokedIndices = plan ? detected.map((spike, index) => ({ spike, index }))
        .filter(({ spike }) => spike.peak >= step.start && spike.peak < step.end).map(({ index }) => index) : [];
      const evoked = evokedIndices.map(index => detected[index]);
      const shapes = evokedIndices.map(index => shapesAll[index]);
      const isis = evoked.slice(1).map((spike, index) => (spike.peak - evoked[index].peak) * 1000 / recording.rate);
      row.minIsiMs = isis.length ? isis.reduce((min, value) => Math.min(min, value), Infinity) : NaN;
      row.meanIsiMs = isis.length ? isis.reduce((sum, value) => sum + value, 0) / isis.length : NaN;
      row.peakRateHz = Number.isFinite(row.minIsiMs) && row.minIsiMs > 0 ? 1000 / row.minIsiMs : NaN;
      const average = key => {
        const values = shapes.map(item => item[key]).filter(Number.isFinite);
        return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
      };
      row.shapeCount = shapes.length;
      row.meanHeightMv = average('heightMv');
      row.meanWidthMs = average('widthMs');
      row.meanRiseMs = average('riseMs');
      row.meanDecayMs = average('decayMs');
      row.meanAhpDepthMv = average('ahpDepthMv');
      row.meanUpstrokeMvMs = average('upstrokeMvMs');
      row.meanDownstrokeMvMs = average('downstrokeMvMs');
      if (step.deltaPa > 0) {
        const ahp = afterhyperpolarization(voltage, step, recording.rate, scale);
        row.mahpDeltaMv = ahp.mahp.deltaMv;
        row.mahpTimeMs = ahp.mahp.timeMs;
        row.sahpDeltaMv = ahp.sahp.deltaMv;
        row.sahpTimeMs = ahp.sahp.timeMs;
      } else {
        row.mahpDeltaMv = row.sahpDeltaMv = row.mahpTimeMs = row.sahpTimeMs = NaN;
      }
      rows.push(row);
    }
    if (plan) showFiResults(rows);
    else {
      spikeRows = rows.flatMap(row => row.spikeRows);
      updateSpikeExport();
      const included = rows.length;
      byId('step-summary').textContent = `Detected ${format.format(spikeRows.length)} spikes across ${format.format(included)} included sweeps. Use Download spike table CSV for individual measurements.`;
    }
  } catch (error) {
    if (revision === analysisRevision) byId('step-summary').textContent = 'Analysis failed: ' + error.message;
  }
}

byId('export-analysis').addEventListener('click', () => {
  const [threshold, peak] = getSpikeSettings();
  const epoch = '"' + selectedStep().label.replaceAll('"', '""') + '"';
  const csv = ['sweep,epoch,threshold_mV_per_ms,min_peak_mV,step_pA,duration_s,spikes,rate_Hz,peak_instantaneous_rate_Hz,mean_isi_ms,min_isi_ms,input_resistance_MOhm,time_constant_ms,time_constant_r2,sag_ratio,mean_spike_height_mV,mean_spike_half_width_ms,mean_spike_rise_ms,mean_spike_decay_ms,mean_fast_ahp_depth_mV,mean_upstroke_mV_per_ms,mean_downstroke_mV_per_ms,medium_ahp_delta_mV,medium_ahp_time_ms,slow_ahp_delta_mV,slow_ahp_time_ms\n'];
  for (const row of fiRows) {
    const measures = [row.count, row.rate, row.peakRateHz, row.meanIsiMs, row.minIsiMs,
      row.resistance, row.tauMs, row.tauR2, row.sagRatio,
      row.meanHeightMv, row.meanWidthMs, row.meanRiseMs, row.meanDecayMs, row.meanAhpDepthMv,
      row.meanUpstrokeMvMs, row.meanDownstrokeMvMs, row.mahpDeltaMv, row.mahpTimeMs, row.sahpDeltaMv, row.sahpTimeMs]
      .map(value => Number.isFinite(value) ? value : '');
    csv.push([row.sweep + 1, epoch, threshold, peak, row.deltaPa, row.duration, ...measures].join(',') + '\n');
  }
  downloadCsv(csv, `${current.name.replace(/\.abf$/i, '')}_ch-${current.channel + 1}_current_clamp.csv`);
});

byId('export-spikes').addEventListener('click', () => {
  downloadCsv(spikeTableCsv(spikeRows), `${current.name.replace(/\.abf$/i, '')}_ch-${current.channel + 1}_spikes.csv`);
});

document.addEventListener('themechange', () => {
  if (current) renderPlot();
  else plot();
});
