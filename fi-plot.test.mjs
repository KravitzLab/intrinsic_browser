import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fiPlot } from './fi-plot.mjs';

class Element {
  constructor(name) { this.nodeName = name; this.attributes = {}; this.children = []; this.listeners = {}; this.style = {}; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
}

test('F-I points select their sweep by click or keyboard', () => {
  globalThis.document = { createElementNS: (_namespace, name) => new Element(name) };
  const selected = [];
  const plot = fiPlot([
    { sweep: 2, deltaPa: 10, rate: 2 },
    { sweep: 5, deltaPa: 20, rate: 4 },
  ], 2, sweep => selected.push(sweep));
  const points = plot.children.filter(child => child.nodeName === 'circle');
  assert.equal(points.length, 2);
  assert.equal(points[0].attributes.role, 'button');
  assert.match(points[0].attributes['aria-label'], /Sweep 3/);
  points[1].listeners.click();
  points[0].listeners.keydown({ key: 'Enter', preventDefault() {} });
  points[1].listeners.keydown({ key: ' ', preventDefault() {} });
  assert.deepEqual(selected, [5, 2, 5]);
});
