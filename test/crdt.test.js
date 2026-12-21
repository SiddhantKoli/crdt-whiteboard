'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WhiteboardCRDT } = require('../src/crdt');

function shuffled(arr, seed) {
  const a = [...arr]; let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

test('concurrent edits to different fields both survive', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('rect', { x: 0, y: 0, text: 'hi' });
  b.apply(add);
  const move = a.move(add.id, 50, 60);          // alice moves
  const recolor = b.setColor(add.id, '#ff0000'); // bob recolours, concurrently
  a.apply(recolor); b.apply(move);
  assert.equal(a.canonical(), b.canonical());
  const [el] = a.snapshot();
  assert.equal(el.x, 50); assert.equal(el.color, '#ff0000');
});

test('concurrent writes to same field resolve deterministically', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('text', { text: 'start' }); b.apply(add);
  const o1 = a.setText(add.id, 'alice version');
  const o2 = b.setText(add.id, 'bob version');
  a.apply(o2); b.apply(o1);
  assert.equal(a.canonical(), b.canonical());
  assert.equal(a.snapshot()[0].text, b.snapshot()[0].text);
});

test('delete racing a move converges (tombstone, no resurrection flip-flop)', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('ellipse', { x: 1, y: 2 }); b.apply(add);
  const del = a.deleteElement(add.id);
  const move = b.move(add.id, 99, 99);
  a.apply(move); b.apply(del);
  assert.equal(a.canonical(), b.canonical());
  assert.equal(a.snapshot().length, 0);
});

test('stroke points from two offline authors union', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('stroke', { color: '#000' }); b.apply(add);
  const p1 = a.addPoints(add.id, [{ x: 0, y: 0, seq: 1 }, { x: 1, y: 1, seq: 2 }]);
  const p2 = b.addPoints(add.id, [{ x: 2, y: 2, seq: 3 }]);
  a.apply(p2); b.apply(p1);
  assert.equal(a.canonical(), b.canonical());
  assert.equal(a.snapshot()[0].points.length, 3);
});

test('apply is idempotent (duplicate delivery is a no-op)', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('rect', { x: 5 });
  assert.equal(b.apply(add), true);
  assert.equal(b.apply(add), false);
  assert.equal(b.snapshot().length, 1);
});

test('property: random concurrent ops converge under any delivery order', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const actors = ['alice', 'bob', 'carol'].map((n) => new WhiteboardCRDT(n));
    const ops = [];
    let s = seed * 7919;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const ids = [];
    for (let i = 0; i < 120; i++) {
      const actor = actors[Math.floor(rnd() * 3)];
      const r = rnd();
      if (r < 0.35 || ids.length === 0) {
        const kind = ['rect', 'ellipse', 'text', 'stroke'][Math.floor(rnd() * 4)];
        const op = actor.addElement(kind, { x: rnd() * 500, y: rnd() * 500, text: `t${i}` });
        ids.push(op.id); ops.push(op);
      } else {
        const id = ids[Math.floor(rnd() * ids.length)];
        if (r < 0.55) ops.push(actor.move(id, rnd() * 500, rnd() * 500));
        else if (r < 0.7) ops.push(actor.setText(id, `edit-${seed}-${i}`));
        else if (r < 0.8) ops.push(actor.setColor(id, `#${Math.floor(rnd() * 0xffffff).toString(16)}`));
        else if (r < 0.9) ops.push(actor.addPoints(id, [{ x: rnd() * 9, y: rnd() * 9, seq: i }]));
        else ops.push(actor.deleteElement(id));
      }
    }
    // Three fresh replicas receive every op in different shuffled orders,
    // with duplicates sprinkled in.
    const replicas = ['r1', 'r2', 'r3'].map((n) => new WhiteboardCRDT(n));
    replicas.forEach((rep, idx) => {
      const delivery = shuffled(ops, seed * 31 + idx);
      for (const op of delivery) { rep.apply(op); if (idx === 0) rep.apply(op); }
    });
    assert.equal(replicas[0].canonical(), replicas[1].canonical(), `seed ${seed} r1!=r2`);
    assert.equal(replicas[1].canonical(), replicas[2].canonical(), `seed ${seed} r2!=r3`);
    // And the original authors converge after exchanging everything.
    for (const actor of actors) for (const op of ops) actor.apply(op);
    assert.equal(actors[0].canonical(), replicas[0].canonical(), `seed ${seed} author!=replica`);
  }
});

test('offline queue replay: edits made apart merge on reconnect', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const shared = a.addElement('rect', { x: 0, y: 0, text: 'shared' });
  b.apply(shared);
  // Both go offline and keep working.
  const aOps = [a.move(shared.id, 10, 10), a.addElement('text', { text: 'alice offline' })];
  const bOps = [b.setColor(shared.id, '#00aa00'), b.addElement('ellipse', { x: 3, y: 4 })];
  // Reconnect: exchange queued ops.
  bOps.forEach((op) => a.apply(op));
  aOps.forEach((op) => b.apply(op));
  assert.equal(a.canonical(), b.canonical());
  assert.equal(a.snapshot().length, 3);
});

test('z-order: bringForward/sendBackward reorder deterministically', () => {
  const a = new WhiteboardCRDT('alice');
  const o1 = a.addElement('rect', { z: 1 }); const o2 = a.addElement('rect', { z: 2 });
  a.bringForward(o1.id);
  assert.equal(a.snapshot().at(-1).id, o1.id);
  a.sendBackward(o1.id);
  assert.equal(a.snapshot()[0].id, o1.id);
});

test('duplicate copies fields and stroke points with offset', () => {
  const a = new WhiteboardCRDT('alice');
  const s = a.addElement('stroke', { color: '#f00' });
  a.addPoints(s.id, [{ x: 0, y: 0, seq: 0 }]);
  const ops = a.duplicateElement(s.id, 10, 10);
  assert.equal(ops.length, 2);
  assert.equal(a.snapshot().length, 2);
  assert.equal(a.snapshot()[1].points[0].x, 10);
});

test('clearBoard tombstones everything and converges', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const o = a.addElement('rect', {}); b.apply(o);
  a.clearBoard().forEach((op) => b.apply(op));
  assert.equal(b.snapshot().length, 0);
  assert.equal(a.canonical(), b.canonical());
});

test('serialize/deserialize round-trips canonical state', () => {
  const a = new WhiteboardCRDT('alice');
  const o = a.addElement('text', { text: 'persist me' });
  a.addPoints(o.id, [{ x: 1, y: 2, seq: 0 }]);
  a.setProps(o.id, { x: 5 }); a.setProps(o.id, { x: 6 });
  const b = WhiteboardCRDT.deserialize('bob', a.serialize());
  assert.equal(b.canonical(), a.canonical());
  // Same actor after a refresh must not reuse ids peers already saw.
  const restored = WhiteboardCRDT.deserialize('alice', a.serialize());
  const next = restored.addElement('rect', {});
  assert.ok(![o.id, o.opId].includes(next.id));
  assert.ok(next.id.endsWith(':' + (a.counter + 2)) || restored.counter > a.counter);
});

test('duplicate of missing element returns null; restore undeletes', () => {
  const a = new WhiteboardCRDT('alice');
  assert.equal(a.duplicateElement('el:nope:1'), null);
  const o = a.addElement('rect', {});
  a.deleteElement(o.id); assert.equal(a.snapshot().length, 0);
  a.restoreElement(o.id); assert.equal(a.snapshot().length, 1);
});

test('lamport clock advances past remote stamps', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  for (let i = 0; i < 5; i++) b.addElement('rect', {});
  const op = b.addElement('rect', {});
  a.apply(op);
  assert.ok(a.clock >= op.stamp.clock);
  const mine = a.addElement('rect', {});
  assert.ok(mine.stamp.clock > op.stamp.clock);
});

test('sticker catalog fields converge through move, resize and rotate', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('sticker', {
    x: 10, y: 20, w: 160, h: 160, rotation: 0,
    stickerId: 'christmas-tree', packId: 'christmas', alt: 'Christmas tree sticker',
  });
  b.apply(add);
  const move = a.move(add.id, 80, 90);
  const resize = b.resize(add.id, 220, 220);
  const rotate = b.setProps(add.id, { rotation: 24 });
  a.apply(resize); a.apply(rotate); b.apply(move);
  assert.equal(a.canonical(), b.canonical());
  assert.deepEqual(
    (({ kind, stickerId, packId, x, w, rotation }) =>
      ({ kind, stickerId, packId, x, w, rotation }))(a.snapshot()[0]),
    { kind: 'sticker', stickerId: 'christmas-tree', packId: 'christmas',
      x: 80, w: 220, rotation: 24 });
  const dup = a.duplicateElement(add.id, 12, 12);
  assert.equal(dup.length, 1);
  assert.equal(a.snapshot().filter((s) => s.stickerId === 'christmas-tree').length, 2);
});

test('brush strokes keep brush, size, opacity and per-point pressure', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const add = a.addElement('stroke', { color: '#123456', brush: 'watercolor', brushSize: 22, opacity: 0.55 });
  const pts = a.addPoints(add.id, [{ x: 0, y: 0, seq: 0, p: 0.2 }, { x: 9, y: 4, seq: 1, p: 1.7 }]);
  b.apply(add); b.apply(pts);
  const [s] = b.snapshot();
  assert.equal(s.brush, 'watercolor'); assert.equal(s.brushSize, 22);
  assert.equal(s.opacity, 0.55);
  assert.equal(s.points[0].p, 0.2);
  assert.equal(s.points[1].p, 1); // clamped
  const dup = a.duplicateElement(add.id, 5, 5);
  assert.ok(dup.length === 2);
  assert.equal(a.snapshot().at(-1).points[0].p, 0.2);
});

test('frames are ordinary elements (move/resize/delete converge)', () => {
  const a = new WhiteboardCRDT('alice'), b = new WhiteboardCRDT('bob');
  const f = a.addElement('frame', { x: 0, y: 0, w: 640, h: 400, text: 'Intro', z: -10 });
  b.apply(f); b.apply(a.move(f.id, 40, 30));
  assert.equal(b.snapshot()[0].kind, 'frame');
  assert.equal(b.snapshot()[0].text, 'Intro');
  assert.equal(a.canonical(), b.canonical());
});
