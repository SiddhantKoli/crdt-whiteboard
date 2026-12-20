'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../public/brushes');

const stroke = Array.from({ length: 14 }, (_, i) => ({
  x: i * 18, y: Math.sin(i / 2.4) * 30, seq: i, p: 0.25 + (i / 13) * 0.7,
}));

test('six designer brushes with sane size ranges', () => {
  assert.deepEqual(B.BRUSH_IDS,
    ['pencil', 'pen', 'marker', 'brush', 'crayon', 'watercolor']);
  for (const id of B.BRUSH_IDS) {
    const b = B.BRUSHES[id];
    assert.ok(b.minSize < b.defaultSize && b.defaultSize < b.maxSize, id);
    assert.ok(b.defaultOpacity > 0 && b.defaultOpacity <= 1, id);
  }
});

test('pressure: stylus wins, mouse simulates from speed', () => {
  assert.equal(B.pressureFromEvent({ pointerType: 'pen', pressure: 0.8 }, 2), 0.8);
  assert.ok(B.pressureFromEvent({ pointerType: 'pen', pressure: 0.5, tiltX: 60, tiltY: 0 }, 0) > 0.5);
  const slow = B.pressureFromEvent({ pointerType: 'mouse', pressure: 0.5 }, 0.05);
  const fast = B.pressureFromEvent({ pointerType: 'mouse', pressure: 0.5 }, 1.6);
  assert.ok(slow > fast, 'slow mouse = harder press');
});

test('width grows with pressure and tapers at brush tips', () => {
  assert.ok(B.widthAt('brush', 10, 1, 4, 10, 20) > B.widthAt('brush', 10, 0.1, 4, 10, 20));
  assert.ok(B.widthAt('brush', 10, 0.8, 4, 0, 20) < B.widthAt('brush', 10, 0.8, 4, 10, 20));
  // Marker stays flat: tip nearly as wide as middle.
  const tip = B.widthAt('marker', 16, 0.8, 4, 0, 20);
  const mid = B.widthAt('marker', 16, 0.8, 4, 10, 20);
  assert.ok(tip > mid * 0.85);
});

test('every brush builds deterministic layered paths', () => {
  for (const id of B.BRUSH_IDS) {
    const a = B.strokeLayers(stroke, id, B.BRUSHES[id].defaultSize);
    const b = B.strokeLayers(stroke, id, B.BRUSHES[id].defaultSize);
    assert.deepEqual(a, b, `${id} deterministic across replicas`);
    assert.ok(a.length >= 1 && a.every((l) => l.d.startsWith('M')), id);
  }
  assert.ok(B.strokeLayers(stroke, 'watercolor', 18).length >= 3);
  assert.ok(B.strokeLayers(stroke, 'crayon', 9).some((l) => l.dash));
});

test('single tap makes a dot; unknown brush falls back to pen', () => {
  assert.match(B.outlinePath([{ x: 5, y: 5, seq: 0, p: 0.6 }], 'pen', 4), /a/);
  assert.equal(B.getBrush('nope'), B.BRUSHES.pen);
  assert.equal(B.outlinePath([], 'pen', 4), '');
});
