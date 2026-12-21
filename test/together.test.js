'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Together = require('../public/together');
const { WhiteboardCRDT } = require('../src/crdt');

test('jam: same room + round = same prompt for everyone, rounds vary', () => {
  assert.equal(Together.jamPrompt('party', 3), Together.jamPrompt('party', 3));
  assert.ok(Together.JAM_PROMPTS.includes(Together.jamPrompt('party', 3)));
  const seen = new Set(Array.from({ length: 12 },
    (_, i) => Together.jamPrompt('party', i + 1)));
  assert.ok(seen.size > 4, 'different rounds give different prompts');
});

test('jam: phase runs, warns in the final stretch, then finishes', () => {
  const start = 100000;
  const mid = Together.jamPhase(start, start + 30000, 90000);
  assert.equal(mid.phase, 'running');
  assert.equal(mid.remainSec, 60);
  assert.equal(mid.finalStretch, false);
  const late = Together.jamPhase(start, start + 85000, 90000);
  assert.equal(late.finalStretch, true);
  const done = Together.jamPhase(start, start + 200000, 90000);
  assert.equal(done.phase, 'finished');
  assert.equal(done.remainMs, 0);
  assert.equal(done.frac, 1);
});

test('jam: score counts only what the jam added, never negative', () => {
  const before = ['a', 'b'];
  const items = [{ id: 'a', kind: 'stroke' },
    { id: 'c', kind: 'stroke' }, { id: 'd', kind: 'sticker' },
    { id: 'e', kind: 'stroke', deleted: true }];
  assert.deepEqual(Together.jamScore(before, items), { added: 2, strokes: 1 });
  assert.deepEqual(Together.jamScore(before, []), { added: 0, strokes: 0 });
});

test('spectator: focus follows hands first, pan centres it', () => {
  assert.equal(Together.activityFocus([], []), null);
  const focus = Together.activityFocus(
    [{ id: 's', x: 0, y: 0, w: 100, h: 100 }],
    [{ x: 400, y: 300 }]);
  // Cursor (weight 3) pulls focus well past the element centre (50,50).
  assert.ok(focus.x > 250 && focus.y > 180);
  const pan = Together.spectatorPan({ x: 400, y: 300 },
    { width: 1000, height: 700 }, 1);
  assert.deepEqual(pan, { panX: 100, panY: 50 });
  assert.equal(Together.spectatorPan(null, { width: 1, height: 1 }, 1), null);
});

test('portal: teleport preserves offset, twice returns home, peers converge', () => {
  const portals = [{ x: 200, y: 200 }, { x: 800, y: 500 }];
  const alice = new WhiteboardCRDT('alice');
  const add = alice.addElement('sticker', { x: 150, y: 160, w: 100, h: 80,
    stickerId: 'x', rotation: 0 });
  const bob = new WhiteboardCRDT('bob');
  bob.apply(add);

  const item = alice.snapshot().find((i) => i.id === add.id);
  const plan = Together.teleportPlan(item, portals);
  assert.equal(plan.from, 0);
  assert.equal(plan.to, 1);
  assert.equal(plan.x, 750);  // +600, the portal-to-portal delta
  assert.equal(plan.y, 460);  // +300

  const move = alice.move(plan.id, plan.x, plan.y);
  bob.apply(move);
  const bobItem = bob.snapshot().find((i) => i.id === add.id);
  assert.equal(bobItem.x, 750);
  assert.equal(bobItem.y, 460);

  // Teleporting again from the far side lands exactly back home.
  const back = Together.teleportPlan(bobItem, portals);
  assert.equal(back.from, 1);
  assert.equal(back.x, 150);
  assert.equal(back.y, 160);
  assert.equal(Together.teleportPlan(item, [portals[0]]), null);
});

test('remix: names are room-safe, lineage dedupes, caps and walks the tree', () => {
  assert.match(Together.remixRoomName('My Room!', 'abc12'),
    /^My-Room--remix-abc12$/);
  let records = [];
  records = Together.recordLineage(records, 'main', 'main-remix-a', 't1');
  records = Together.recordLineage(records, 'main', 'main-remix-a', 't2');
  assert.equal(records.length, 1, 'same remix recorded once');
  records = Together.recordLineage(records, 'main-remix-a', 'deep', 't3');
  records = Together.recordLineage(records, 'main', 'main-remix-b', 't4');
  const chain = Together.lineageChain(records, 'deep');
  assert.deepEqual(chain.map((c) => [c.room, c.depth, c.current]), [
    ['main', 0, false], ['main-remix-a', 1, false],
    ['main-remix-b', 1, false], ['deep', 2, true],
  ]);
  // A corrupt cycle cannot loop forever.
  const cyclic = Together.lineageChain(
    [{ parent: 'a', child: 'b' }, { parent: 'b', child: 'a' }], 'a');
  assert.ok(cyclic.length <= 2);
  let many = [];
  for (let i = 0; i < 90; i += 1) {
    many = Together.recordLineage(many, 'p' + i, 'c' + i);
  }
  assert.equal(many.length, 60, 'lineage storage is bounded');
});

test('haptics: off is truly off, patterns exist, ticks throttle', () => {
  assert.equal(Together.hapticPattern('teleport', false), null);
  assert.deepEqual(Together.hapticPattern('teleport', true),
    Together.HAPTIC_PATTERNS.teleport);
  assert.equal(Together.hapticPattern('mystery', true), 10);
  assert.equal(Together.shouldTick(1000, 1050), false);
  assert.equal(Together.shouldTick(1000, 1200), true);
});

test('jam round: starts across a minute boundary share a prompt', () => {
  const t = 300000 * 10 + 59000; // 59s into a minute, inside one round
  assert.equal(Together.jamRound(t), Together.jamRound(t + 20000));
});

test('stroke centre comes from points, not default w/h at origin', () => {
  const stroke = { id: 's', kind: 'stroke', x: 0, y: 0, w: 120, h: 80,
    points: [{ x: 700, y: 400 }, { x: 900, y: 600 }] };
  assert.deepEqual(Together.itemCentre(stroke), { x: 800, y: 500 });
  const plan = Together.teleportPlan(stroke,
    [{ x: 200, y: 200 }, { x: 800, y: 500 }]);
  assert.equal(plan.from, 1, 'nearest portal is the one by the drawing');
});

test('spectator blocked keys cover delete and undo/redo only', () => {
  assert.equal(Together.spectatorBlockedKey({ key: 'Delete' }), true);
  assert.equal(Together.spectatorBlockedKey({ key: 'Backspace' }), true);
  assert.equal(Together.spectatorBlockedKey({ key: 'z', ctrlKey: true }), true);
  assert.equal(Together.spectatorBlockedKey({ key: 'z' }), false);
  assert.equal(Together.spectatorBlockedKey({ key: 'Escape' }), false);
});
