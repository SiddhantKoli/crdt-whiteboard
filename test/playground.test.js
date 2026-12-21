'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Playground = require('../public/playground');
const { WhiteboardCRDT } = require('../src/crdt');

test('light painting: slow keeps ink, fast goes neon, trail fades out', () => {
  assert.equal(Playground.lightColorAt(0.1, '#123456'), '#123456');
  assert.ok(Playground.LIGHT_COLORS.includes(Playground.lightColorAt(2, '#123456')));
  const fresh = Playground.trailDot(0);
  const old = Playground.trailDot(1400);
  assert.equal(fresh.alpha, 1);
  assert.equal(old.alive, false);
  assert.ok(old.radius > fresh.radius); // glow blooms as it fades
  assert.ok(Playground.trailDot(700).alpha < fresh.alpha);
  assert.equal(Playground.trailCap(false, true), 0);   // reduced motion
  assert.ok(Playground.trailCap(true, false) < Playground.trailCap(false, false));
});

test('physics: stickers fall, bounce, settle and sleep deterministically', () => {
  const item = { id: 's1', x: 100, y: 0, w: 100, h: 100, rotation: 0 };
  const bounds = { floor: 600, left: 0, right: 800 };
  const run = () => {
    let bodies = [Playground.makeBody(item, { vx: 120, vrot: 90 })];
    let bounced = false;
    for (let i = 0; i < 600 && !Playground.allSleeping(bodies); i += 1) {
      const prevVy = bodies[0].vy;
      bodies = Playground.stepPhysics(bodies, 16.7, bounds);
      if (prevVy > 200 && bodies[0].vy < 0) bounced = true;
      assert.ok(bodies[0].y + bodies[0].h <= 600.001, 'never below floor');
      assert.ok(bodies[0].x >= 0 && bodies[0].x + bodies[0].w <= 800.001);
    }
    return { bodies, bounced };
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.bodies, b.bodies);        // deterministic replay
  assert.equal(a.bounced, true);               // it really bounced
  assert.equal(Playground.allSleeping(a.bodies), true);
  assert.equal(a.bodies[0].y, 500);            // resting on the floor
  assert.equal(a.bodies[0].rot % 90, 0);       // landed readable
  // Input bodies are never mutated by a step.
  const before = [Playground.makeBody(item)];
  Playground.stepPhysics(before, 16.7, bounds);
  assert.equal(before[0].y, 0);
});

test('physics commit plan: only real moves become CRDT ops, peers converge', () => {
  const alice = new WhiteboardCRDT('alice');
  const add = alice.addElement('sticker', { x: 100, y: 40, w: 120, h: 120,
    stickerId: 'x', rotation: 0 });
  const still = alice.addElement('sticker', { x: 400, y: 480, w: 120, h: 120,
    stickerId: 'y', rotation: 0 });
  const bob = new WhiteboardCRDT('bob');
  [add, still].forEach((op) => bob.apply(op));

  const items = alice.snapshot();
  let bodies = items.map((i) => Playground.makeBody(i));
  const bounds = { floor: 600, left: 0, right: 900 };
  for (let i = 0; i < 600 && !Playground.allSleeping(bodies); i += 1) {
    bodies = Playground.stepPhysics(bodies, 16.7, bounds);
  }
  const plan = Playground.commitPlan(items, bodies);
  // The high sticker fell ~440px; the one already on the floor barely
  // moved, so it must not spam an op.
  assert.deepEqual(plan.map((p) => p.id), [add.id]);
  assert.equal(plan[0].y, 480);
  // Committing = ordinary move ops; Bob converges to Alice exactly.
  for (const p of plan) {
    const op = alice.move(p.id, p.x, p.y);
    bob.apply(op);
    bob.apply(op); // duplicate delivery is harmless
  }
  assert.deepEqual(
    bob.snapshot().map((i) => [i.id, i.x, i.y]).sort(),
    alice.snapshot().map((i) => [i.id, i.x, i.y]).sort());
});

test('audio brushes: pentatonic pitch by height, speed gain, x pan', () => {
  const top = Playground.noteForY(0, 600);
  const bottom = Playground.noteForY(600, 600);
  assert.ok(top.midi > bottom.midi);           // higher on board = higher note
  assert.equal(bottom.midi, 60);               // middle C at the floor
  for (let y = 0; y <= 600; y += 37) {
    const { midi, freq } = Playground.noteForY(y, 600);
    assert.ok(Playground.PENTA.includes(((midi - 60) % 12 + 12) % 12),
      'every pitch is pentatonic — nothing sounds wrong');
    assert.ok(freq > 200 && freq < 2100);
  }
  assert.ok(Playground.gainForSpeed(2) > Playground.gainForSpeed(0.1));
  assert.ok(Playground.gainForSpeed(99) <= 0.5);
  assert.equal(Playground.panForX(0, 800), -0.85);
  assert.equal(Playground.panForX(800, 800), 0.85);
  assert.equal(Playground.panForX(400, 800), 0);
});

test('play my drawing: melody plan is ordered, capped, rests in gaps', () => {
  const stroke = { kind: 'stroke', x: 0, y: 0, points:
    Array.from({ length: 41 }, (_, i) => ({ x: i * 10, y: 100 + i * 8, seq: i })) };
  const plan = Playground.melodyPlan([stroke], { slices: 16, height: 600 });
  assert.equal(plan.length, 16);
  assert.ok(plan.every((n, i) => n.at === i));
  const notes = plan.filter((n) => !n.rest);
  assert.ok(notes.length >= 14);
  // The line descends left→right, so the melody descends too.
  assert.ok(notes[0].midi >= notes[notes.length - 1].midi);
  assert.deepEqual(Playground.melodyPlan([], {}), []);
  assert.deepEqual(Playground.melodyPlan([{ kind: 'rect', x: 0, y: 0 }], {}), []);
  // A gap in x becomes rests, not invented notes.
  const two = Playground.melodyPlan([
    { kind: 'stroke', x: 0, y: 0, points: [{ x: 0, y: 100 }, { x: 5, y: 100 }] },
    { kind: 'stroke', x: 0, y: 0, points: [{ x: 900, y: 100 }, { x: 905, y: 100 }] },
  ], { slices: 10, height: 600 });
  assert.ok(two.some((n) => n.rest));
});

test('pocket mode: layout decisions and colour cycling', () => {
  assert.equal(Playground.pocketLayout(390).compact, true);
  assert.equal(Playground.pocketLayout(1440).compact, false);
  assert.ok(Playground.pocketLayout(320).tapTarget >= 52);
  assert.equal(Playground.pocketLayout(320).showLabels, false);
  const pal = [['#111111'], ['#222222'], ['#333333']];
  assert.equal(Playground.nextInk('#111111', pal), '#222222');
  assert.equal(Playground.nextInk('#333333', pal), '#111111'); // wraps
  assert.equal(Playground.nextInk('#999999', pal), '#111111'); // unknown → first
});

test('playground: melody survives huge strokes and respects view top', () => {
  const huge = { kind: 'stroke', x: 0, y: 5000,
    points: Array.from({ length: 200000 }, (_, i) => ({ x: i % 800, y: 10 })) };
  const plan = Playground.melodyPlan([huge], { slices: 8, height: 600, top: 5000 });
  assert.ok(plan.some((n) => !n.rest && n.midi > 80));
});
