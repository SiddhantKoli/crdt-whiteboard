'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Studio = require('../public/studio');
const { WhiteboardCRDT } = require('../src/crdt');

const near = (a, b) => Math.abs(a - b) < 1e-9;

test('symmetry: mirror/quad/radial copies around movable centre', () => {
  const c = { x: 100, y: 100 };
  assert.deepEqual(Studio.symmetryPoints({ x: 130, y: 90 }, { mode: 'off', centre: c }),
    [{ x: 130, y: 90 }]);
  const mv = Studio.symmetryPoints({ x: 130, y: 90 }, { mode: 'mirror-v', centre: c });
  assert.equal(mv.length, 2); assert.ok(near(mv[1].x, 70) && near(mv[1].y, 90));
  const quad = Studio.symmetryPoints({ x: 130, y: 90 }, { mode: 'quad', centre: c });
  assert.equal(quad.length, 4);
  const radial = Studio.symmetryPoints({ x: 160, y: 100 },
    { mode: 'radial', centre: c, segments: 8 });
  assert.equal(radial.length, 8);
  // every copy stays on the same radius from the centre
  for (const p of radial) assert.ok(near(Math.hypot(p.x - 100, p.y - 100), 60));
  // segments clamp to 2..32
  assert.equal(Studio.symmetryPoints({ x: 1, y: 1 },
    { mode: 'radial', centre: c, segments: 99 }).length, 32);
  assert.equal(Studio.symmetryPoints({ x: 1, y: 1 },
    { mode: 'kaleidoscope', centre: c, segments: 1 }).length, 2);
});

test('kaleidoscope mirror differs from plain radial and keeps radius', () => {
  const c = { x: 0, y: 0 }; const pt = { x: 50, y: 18 };
  const plain = Studio.symmetryPoints(pt, { mode: 'radial', centre: c, segments: 6 });
  const kal = Studio.symmetryPoints(pt,
    { mode: 'kaleidoscope', centre: c, segments: 6, mirror: true });
  assert.equal(kal.length, 6);
  assert.notDeepEqual(kal.map((p) => [p.x.toFixed(3), p.y.toFixed(3)]),
    plain.map((p) => [p.x.toFixed(3), p.y.toFixed(3)]));
  for (const p of kal) assert.ok(near(Math.hypot(p.x, p.y), Math.hypot(50, 18)));
  assert.ok(Studio.symmetryGuides({ mode: 'kaleidoscope', centre: c, segments: 6 }).length >= 3);
  assert.deepEqual(Studio.symmetryGuides({ mode: 'off', centre: c }), []);
});

test('layers: implicit base, ordering, hidden filtered, unknown -> base', () => {
  const items = [
    { id: 'a', kind: 'rect', z: 5 },
    { id: 'L2', kind: 'layer', text: 'Top', z: 20, visible: true, opacity: 0.5, blend: 'multiply' },
    { id: 'b', kind: 'stroke', z: 1, layerId: 'L2' },
    { id: 'L1', kind: 'layer', text: 'Hidden', z: 10, visible: false },
    { id: 'c', kind: 'rect', z: 99, layerId: 'L1' },
    { id: 'd', kind: 'rect', z: 2, layerId: 'gone' },
  ];
  const layers = Studio.layerList(items);
  assert.equal(layers[0].id, Studio.BASE_LAYER_ID);
  assert.equal(layers.find((l) => l.id === 'L2').blend, 'multiply');
  const order = Studio.renderOrder(items).map(({ item }) => item.id);
  assert.deepEqual(order, ['d', 'a', 'b']); // base (z2,z5) then top layer; hidden c gone
});

test('layer ops converge: concurrent rename/reorder/visibility merge', () => {
  const a = new WhiteboardCRDT('alice'); const b = new WhiteboardCRDT('bob');
  const layer = a.addElement('layer', { text: 'Ink', z: 10, visible: true, blend: 'normal' });
  const stroke = a.addElement('stroke', { color: '#111111', layerId: layer.id, z: 1 });
  b.apply(layer); b.apply(stroke);
  // concurrent: alice renames + hides, bob reorders + blends
  const ops = [
    a.setProps(layer.id, { text: 'Ink final', visible: false }),
    b.setProps(layer.id, { z: 30, blend: 'screen', opacity: 0.6 }),
  ];
  ops.forEach((op) => { a.apply(op); b.apply(op); });
  assert.equal(a.canonical(), b.canonical());
  const snap = a.snapshot().find((i) => i.kind === 'layer');
  assert.equal(snap.text, 'Ink final'); assert.equal(snap.visible, false);
  assert.equal(snap.blend, 'screen'); assert.equal(snap.opacity, 0.6);
  assert.equal(a.snapshot().find((i) => i.kind === 'stroke').layerId, layer.id);
});

test('reactions validated; timelapse steps bounded and monotonic', () => {
  assert.ok(Studio.isValidReaction({ emoji: '🔥', at: { x: 1, y: 2 } }));
  assert.ok(!Studio.isValidReaction({ emoji: '<script>', at: { x: 1, y: 2 } }));
  assert.ok(!Studio.isValidReaction({ emoji: '🔥', at: { x: NaN, y: 2 } }));
  const steps = Studio.timelapseSteps(5000, 240);
  assert.ok(steps.length <= 240 && steps[steps.length - 1] === 5000);
  assert.ok(steps.every((s, i) => i === 0 || s > steps[i - 1]));
  assert.deepEqual(Studio.timelapseSteps(0), []);
  assert.equal(steps[0], 0, 'scrub can reach the very start');
  assert.deepEqual(Studio.timelapseSteps(1), [0, 1]);
  assert.ok(Studio.PROMPTS.includes(Studio.surprisePrompt(() => 0.5)));
});

test('fractional layer index sits strictly between neighbours', () => {
  assert.equal(Studio.layerZBetween(10, 20), 15);
  assert.ok(Studio.layerZBetween(null, 20) < 20);
  assert.ok(Studio.layerZBetween(10, null) > 10);
  let lo = 0, hi = 10;
  for (let i = 0; i < 40; i += 1) { const mid = Studio.layerZBetween(lo, hi); assert.ok(mid > lo && mid < hi); hi = mid; }
});
