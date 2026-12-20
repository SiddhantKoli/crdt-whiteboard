'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Encore = require('../public/encore');
const { WhiteboardCRDT } = require('../src/crdt');

function strokeOps(actor, n = 5) {
  const doc = new WhiteboardCRDT(actor);
  const add = doc.addElement('stroke', { x: 0, y: 0, color: '#ff0fa3' });
  const pts = doc.addPoints(add.id,
    Array.from({ length: n }, (_, i) => ({ x: i * 10, y: i * 4, seq: i })));
  return { doc, ops: [add, pts], id: add.id };
}

test('ghosts: tracks rebuilt per author from the op log, capped', () => {
  const a = strokeOps('alice', 40);
  const b = strokeOps('bob', 3);
  const tracks = Encore.ghostTracks([...a.ops, ...b.ops],
    { maxActors: 6, maxPoints: 10 });
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].actor, 'alice'); // most ops first
  assert.ok(tracks[0].points.length <= 10); // downsampled cap
  assert.notEqual(tracks[0].color, tracks[1].color);
  // Stroke-add x/y is an offset, not a hand position: no trail to (0,0)
  // unless a real point was drawn there (first point here is (0,0) by
  // construction, so check the second track point is the next drawn pt).
  assert.deepEqual(tracks[1].points[1], { x: 10, y: 4 });
  // Phase wraps and interpolates inside the track bounds.
  const p0 = Encore.ghostAt(tracks[1], 0);
  const pWrap = Encore.ghostAt(tracks[1], 1);
  assert.deepEqual(pWrap, p0);
  assert.equal(Encore.ghostAt({ points: [] }, 0.5), null);
  assert.deepEqual(Encore.ghostTracks([]), []);
});

test('merge visualizer: summary counts remote/local, types, ids', () => {
  const a = strokeOps('alice');
  const b = strokeOps('me');
  const s = Encore.mergeSummary([...a.ops, ...b.ops], 'me');
  assert.equal(s.total, 4);
  assert.equal(s.remote, 2);
  assert.equal(s.local, 2);
  assert.equal(s.byType.add, 2);
  assert.equal(s.byType.points, 2);
  assert.equal(s.ids.length, 2);
});

test('fingerprint: converged replicas match, different boards differ', () => {
  const a = strokeOps('alice', 8);
  const b = strokeOps('bob', 8);
  const r1 = new WhiteboardCRDT('r1');
  const r2 = new WhiteboardCRDT('r2');
  // Same op set, opposite delivery order, with duplicates.
  [...a.ops, ...b.ops].forEach((op) => r1.apply(op));
  [...b.ops, ...a.ops, ...a.ops].forEach((op) => r2.apply(op));
  assert.equal(Encore.fingerprint(r1.snapshot()),
    Encore.fingerprint(r2.snapshot()));
  const shuffled = [...r1.snapshot()].reverse();
  assert.equal(Encore.fingerprint(shuffled),
    Encore.fingerprint(r1.snapshot()));
  r1.addElement('rect', { x: 5, y: 5 });
  assert.notEqual(Encore.fingerprint(r1.snapshot()),
    Encore.fingerprint(r2.snapshot()));
});

test('living strokes: bounded, phase-spread, deterministic', () => {
  for (let i = 0; i < 50; i += 1) {
    for (const t of [0, 500, 1234, 9999]) {
      const o = Encore.livingOffset(i, t);
      assert.ok(Math.abs(o.dx) <= 2.2 && Math.abs(o.dy) <= 2.2);
      assert.deepEqual(o, Encore.livingOffset(i, t));
    }
  }
  assert.notDeepEqual(Encore.livingOffset(0, 1000),
    Encore.livingOffset(3, 1000));
});

test('magic hold: still + long enough only', () => {
  assert.equal(Encore.isMagicHold(700, 3), true);
  assert.equal(Encore.isMagicHold(300, 3), false);
  assert.equal(Encore.isMagicHold(900, 40), false);
  assert.equal(Encore.magicProgress(0), 0);
  assert.equal(Encore.magicProgress(650), 1);
  assert.equal(Encore.magicProgress(99999), 1);
});

test('mood themes: known ids, paper fallback, dark flags', () => {
  assert.ok(Encore.MOODS.length >= 5);
  assert.equal(Encore.moodById('neon').dark, true);
  assert.equal(Encore.moodById('paper').dark, false);
  assert.equal(Encore.moodById('nope').id, 'paper');
  for (const m of Encore.MOODS) {
    for (const v of Object.values(m.vars)) assert.match(v, /^#[0-9a-f]{6}$/i);
  }
});

test('drawing DNA: distance, colours, author shares, share text', () => {
  const a = strokeOps('alice', 11); // 10 segments of hypot(10,4)
  const items = a.doc.snapshot();
  const dna = Encore.drawingDNA(items, a.ops);
  assert.equal(dna.strokes, 1);
  assert.equal(dna.distancePx, Math.round(10 * Math.hypot(10, 4)));
  assert.equal(dna.longestPx, dna.distancePx);
  assert.equal(dna.topColors[0].color, '#ff0fa3');
  assert.equal(dna.authors[0].actor, 'alice');
  assert.equal(dna.authors[0].share, 1);
  assert.match(Encore.dnaShareText(dna, 'demo'), /#([0-9a-f]{8})/);
  assert.equal(Encore.drawingDNA([], []).fingerprint,
    Encore.fingerprint([]));
});
