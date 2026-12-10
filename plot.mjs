function axisText(value, step) {
  if (value !== 0 && (Math.abs(value) >= 1e5 || Math.abs(value) < 1e-4)) return value.toExponential(1);
  const digits = Math.max(0, Math.min(8, Math.ceil(-Math.log10(step))));
  return Number(value.toFixed(digits)).toString();
}

function ticks(min, max, count) {
  const rough = (max - min) / count;
  const scale = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find(candidate => candidate * scale >= rough) ?? 10) * scale;
  const first = Math.ceil(min / step);
  return Array.from({ length: Math.max(0, Math.floor(max / step) - first + 1) }, (_, i) => ({
    value: (first + i) * step, step,
  }));
}

function drawTrace(ctx, samples, rate, start, end, box, x, y) {
  const first = Math.max(0, Math.floor(start * rate));
  const last = Math.min(samples.length, Math.ceil(end * rate) + 1);
  const bucket = Math.max(1, Math.floor((last - first) / box.width));
  let connected = false;
  for (let from = first; from < last; from += bucket) {
    let minIndex = from;
    let maxIndex = from;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (let i = from; i < Math.min(from + bucket, last); i++) {
      const value = samples[i];
      if (!Number.isFinite(value)) continue;
      if (value < minimum) { minimum = value; minIndex = i; }
      if (value > maximum) { maximum = value; maxIndex = i; }
    }
    if (minimum === Infinity) {
      connected = false;
      continue;
    }
    const left = Math.min(minIndex, maxIndex);
    const right = Math.max(minIndex, maxIndex);
    if (connected) ctx.lineTo(x(left / rate), y(samples[left]));
    else ctx.moveTo(x(left / rate), y(samples[left]));
    ctx.lineTo(x(right / rate), y(samples[right]));
    connected = true;
  }
}

export function createPlot(canvas, onZoom) {
  const ctx = canvas.getContext('2d');
  let state;
  let box;
  let drag;

  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 100 || height < 100) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    box = { left: 72, top: 18, width: width - 89, height: height - 65 };
    const bottom = box.top + box.height;
    const right = box.left + box.width;
    const css = getComputedStyle(canvas);
    const color = key => css.getPropertyValue(key).trim();
    const colors = color('--trace-colors').split(',').map(value => value.trim());
    ctx.fillStyle = color('--panel');
    ctx.fillRect(box.left, box.top, box.width, box.height);
    ctx.font = '11px system-ui';
    const [start, end] = state?.range ?? [0, 1];
    const x = seconds => box.left + (seconds - start) / (end - start) * box.width;
    let low = Infinity;
    let high = -Infinity;
    for (const { samples } of state?.traces ?? []) {
      const first = Math.max(0, Math.floor(start * state.rate));
      const last = Math.min(samples.length, Math.ceil(end * state.rate) + 1);
      for (let i = first; i < last; i++) {
        const value = samples[i];
        if (!Number.isFinite(value)) continue;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    if (low === Infinity) { low = -1; high = 1; }
    const padding = high === low ? Math.max(Math.abs(high) * .05, .001) : (high - low) * .06;
    low -= padding;
    high += padding;
    const y = value => bottom - (value - low) / (high - low) * box.height;

    function gridLine(x1, y1, x2, y2) {
      ctx.strokeStyle = color('--grid');
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.fillStyle = color('--muted');
    ctx.textAlign = 'center';
    const timeUnit = end - start < 1 ? 'ms' : 's';
    const timeScale = timeUnit === 'ms' ? 1000 : 1;
    for (const { value, step } of ticks(start * timeScale, end * timeScale, Math.max(2, Math.floor(box.width / 85)))) {
      const pixel = x(value / timeScale);
      gridLine(pixel, box.top, pixel, bottom);
      if (state) ctx.fillText(axisText(value, step), pixel, bottom + 17);
    }
    ctx.textAlign = 'right';
    for (const { value, step } of ticks(low, high, 6)) {
      const pixel = y(value);
      gridLine(box.left, pixel, right, pixel);
      if (state) ctx.fillText(axisText(value, step), box.left - 7, pixel + 4, 48);
    }
    ctx.strokeStyle = color('--border');
    ctx.strokeRect(box.left, box.top, box.width, box.height);

    if (!state) return;
    ctx.textAlign = 'center';
    ctx.fillText(`Time (${timeUnit})`, (box.left + right) / 2, bottom + 36);
    ctx.save();
    ctx.translate(14, box.top + box.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(state.ylabel, 0, 0, box.height - 12);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.left, box.top, box.width, box.height);
    ctx.clip();
    if (state.step) {
      const stepStart = x(state.step.start / state.rate);
      const stepEnd = x(state.step.end / state.rate);
      ctx.fillStyle = '#7963df19';
      ctx.fillRect(stepStart, box.top, stepEnd - stepStart, box.height);
    }
    state.traces.forEach(({ samples, active, index }) => {
      ctx.beginPath();
      ctx.globalAlpha = active ? 1 : .58;
      ctx.strokeStyle = active ? colors[0] : colors[1 + index % (colors.length - 1)];
      ctx.lineWidth = active ? 1.55 : 1.05;
      drawTrace(ctx, samples, state.rate, start, end, box, x, y);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    ctx.fillStyle = color('--spike');
    const active = state.traces.at(-1).samples;
    for (const { peak } of state.spikes ?? []) {
      const time = peak / state.rate;
      if (time < start || time > end) continue;
      ctx.beginPath();
      ctx.arc(x(time), y(active[peak]), 3, 0, 2 * Math.PI);
      ctx.fill();
    }
    const selectedPeak = state.selectedSpike;
    if (Number.isInteger(selectedPeak) && selectedPeak >= 0 && selectedPeak < active.length) {
      const time = selectedPeak / state.rate;
      const value = active[selectedPeak];
      if (time >= start && time <= end && Number.isFinite(value)) {
        ctx.save();
        ctx.strokeStyle = color('--accent');
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x(time), box.top);
        ctx.lineTo(x(time), bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x(time), y(value), 7, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (drag) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#7963df33';
      ctx.fillRect(Math.min(drag.start, drag.end), box.top, Math.abs(drag.start - drag.end), box.height);
    }
    ctx.restore();
  }

  function relativeX(event) {
    const pixel = event.clientX - canvas.getBoundingClientRect().left;
    return Math.max(box.left, Math.min(box.left + box.width, pixel));
  }

  canvas.addEventListener('pointerdown', event => {
    if (!state || !box || event.button !== 0 || drag) return;
    const y = event.clientY - canvas.getBoundingClientRect().top;
    if (y < box.top || y > box.top + box.height) return;
    const x = relativeX(event);
    drag = { start: x, end: x, id: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    drag.end = relativeX(event);
    draw();
  });
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const end = relativeX(event);
    const left = Math.min(drag.start, end);
    const right = Math.max(drag.start, end);
    drag = null;
    if (right - left < 8) { draw(); return; }
    const [startTime, endTime] = state.range;
    const toTime = pixel => startTime + (pixel - box.left) / box.width * (endTime - startTime);
    onZoom(toTime(left), toTime(right));
  });
  canvas.addEventListener('lostpointercapture', () => {
    if (!drag) return;
    drag = null;
    draw();
  });
  new ResizeObserver(draw).observe(canvas);
  return next => { state = next; drag = null; draw(); };
}
