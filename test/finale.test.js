'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Finale = require('../public/finale.js');

test('finale wheel: twelve wedges, spin is reproducible per seed', () => {
  assert.equal(Finale.WHEEL_SEGMENTS.length, 12);
  for (const seg of Finale.WHEEL_SEGMENTS) {
    assert.ok(seg.icon && seg.label && seg.prompt.length > 10);
    assert.match(seg.color, /^#[0-9a-f]{6}$/);
  }
  const a = Finale.spinWheel('room-1', 3);
  const b = Finale.spinWheel('room-1', 3);
  assert.deepEqual(a, b);
  assert.equal(a.segment, Finale.WHEEL_SEGMENTS[a.index]);
  const seen = new Set(Array.from({ length: 60 }, (_, i) =>
    Finale.spinWheel('room-1', i).index));
  assert.ok(seen.size >= 8, 'spins visit many wedges');
});

test('finale wheel: rotation lands the winning wedge under the pointer', () => {
  for (let spin = 0; spin < 24; spin += 1) {
    const r = Finale.spinWheel('mumbai', spin);
    // Wedge centre starts at index*wedge; after rotating the face by
    // r.rotation it must sit at 0 (the top, under the pointer).
    const landed = (r.index * r.wedge + r.rotation) % 360;
    assert.equal(landed, 0, `spin ${spin}`);
    assert.ok(r.rotation >= 5 * 360, 'drama turns included');
  }
  const instant = Finale.spinWheel('mumbai', 1, { turns: 0 });
  assert.ok(instant.rotation < 360, 'reduced motion lands instantly');
  assert.equal((instant.index * instant.wedge + instant.rotation) % 360, 0);
});

test('finale keyboard: arrows and WASD step, shift strides, junk ignored', () => {
  assert.deepEqual(Finale.keyboardStep({ x: 100, y: 50 }, 'ArrowRight'),
    { x: 108, y: 50 });
  assert.deepEqual(Finale.keyboardStep({ x: 100, y: 50 }, 'ArrowUp'),
    { x: 100, y: 42 });
  assert.deepEqual(Finale.keyboardStep({ x: 100, y: 50 }, 'd', { shift: true }),
    { x: 132, y: 50 });
  assert.deepEqual(Finale.keyboardStep({ x: 100, y: 50 }, 'w'),
    { x: 100, y: 42 });
  assert.equal(Finale.keyboardStep({ x: 0, y: 0 }, 'Enter'), null);
  assert.equal(Finale.keyboardStep({ x: 0, y: 0 }, ' '), null);
  const clamped = Finale.keyboardStep({ x: 5, y: 5 }, 'ArrowLeft',
    { bounds: { minX: 0, minY: 0, maxX: 500, maxY: 400 } });
  assert.deepEqual(clamped, { x: 0, y: 5 });
});

test('finale keyboard: interpolated points never gap the stroke', () => {
  const pts = Finale.pointsBetween({ x: 0, y: 0 }, { x: 32, y: 0 });
  assert.equal(pts.length, 8);
  assert.deepEqual(pts[pts.length - 1], { x: 32, y: 0 });
  let prev = { x: 0, y: 0 };
  for (const p of pts) {
    assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y) <= 4.001);
    prev = p;
  }
  assert.deepEqual(Finale.pointsBetween({ x: 3, y: 3 }, { x: 3, y: 3 }),
    [{ x: 3, y: 3 }]);
});

test('finale zen: breathing guides in then out, still under reduced motion', () => {
  assert.match(Finale.breathingPhase(1).label, /in/);
  assert.match(Finale.breathingPhase(5).label, /out/);
  assert.equal(Finale.breathingPhase(0).scale, 1);
  assert.ok(Finale.breathingPhase(4).scale > 1.3);
  assert.equal(Finale.breathingPhase(4, { reducedMotion: true }).scale, 1);
  assert.equal(Finale.breathingPhase(-1).progress,
    Finale.breathingPhase(7).progress);
});

test('finale postcard: bounds hug the drawing, skip junk, pad honestly', () => {
  assert.equal(Finale.contentBounds([]), null);
  assert.equal(Finale.contentBounds([{ kind: 'layer', x: 0, y: 0 }]), null);
  const bounds = Finale.contentBounds([
    { kind: 'stroke', x: 10, y: 20,
      points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] },
    { kind: 'rect', x: 200, y: 10, w: 80, h: 60 },
    { kind: 'text', x: 0, y: 0, deleted: true },
    { kind: 'comment', x: -999, y: -999 },
    { kind: 'line', x: 300, y: 300, x2: 260, y2: 340 },
  ], 10);
  assert.deepEqual(bounds, { x: 0, y: 0, w: 310, h: 350 });
  const dot = Finale.contentBounds(
    [{ kind: 'stroke', x: 0, y: 0, points: [{ x: 5, y: 5 }] }], 0);
  assert.ok(dot.w >= 120 && dot.h >= 90, 'a dot still gets a card');
});

test('finale postcard: layout fits without cropping or stretching', () => {
  for (const format of Object.keys(Finale.POSTCARD_FORMATS)) {
    const layout = Finale.postcardLayout({ x: 0, y: 0, w: 800, h: 400 },
      format);
    assert.equal(layout.width, Finale.POSTCARD_FORMATS[format].width);
    assert.ok(layout.draw.x >= layout.frame.x);
    assert.ok(layout.draw.y >= layout.frame.y);
    assert.ok(layout.draw.x + layout.draw.w <=
      layout.frame.x + layout.frame.w + 0.001);
    assert.ok(layout.draw.y + layout.draw.h <=
      layout.frame.y + layout.frame.h + 0.001);
    // Aspect preserved exactly: fit, never stretch.
    assert.ok(Math.abs(layout.draw.w / layout.draw.h - 2) < 1e-9);
    // Caption room stays below the frame.
    assert.ok(layout.frame.y + layout.frame.h + layout.captionH <=
      layout.height);
  }
  assert.equal(Finale.postcardLayout(null, 'bogus').format, 'postcard');
  assert.equal(Finale.confettiCount({ reducedMotion: true }), 0);
  assert.ok(Finale.confettiCount({ lowQuality: true }) <
    Finale.confettiCount({}));
});

test('finale: postcard bounds ignore frames/hidden/empty, handle rotation+long text', () => {
  assert.equal(Finale.contentBounds([{ kind: 'frame', x: 0, y: 0, w: 640, h: 400 }]), null);
  assert.equal(Finale.contentBounds([
    { kind: 'layer', id: 'L1', visible: false },
    { kind: 'rect', x: 5000, y: 5000, w: 10, h: 10, layerId: 'L1' },
  ]), null);
  const rot = Finale.contentBounds([{ kind: 'rect', x: 0, y: 0, w: 400, h: 20, rotation: 90 }], 0);
  assert.ok(rot.h > 390 && rot.w < 130, `rotated bounds ${JSON.stringify(rot)}`);
  const txt = Finale.contentBounds([{ kind: 'text', x: 0, y: 0, w: 180, h: 40, text: 'x'.repeat(60), fontSize: 26 }], 0);
  assert.ok(txt.w > 900);
  const big = Finale.contentBounds([{ kind: 'stroke', x: 0, y: 0,
    points: Array.from({ length: 300000 }, (_, i) => ({ x: i % 100, y: i % 50 })) }]);
  assert.ok(big && big.w >= 120);
});
