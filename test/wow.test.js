'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Wow = require('../public/wow');
const { WhiteboardCRDT } = require('../src/crdt');

function sampleOps() {
  const a = new WhiteboardCRDT('alice'); const b = new WhiteboardCRDT('bob');
  const ops = [];
  const layer = a.addElement('layer', { text: 'Ink', z: 10, visible: true, blend: 'normal' });
  const stroke = a.addElement('stroke', { color: '#ff0fa3', brush: 'brush', layerId: layer.id, z: 1 });
  ops.push(layer, stroke,
    a.addPoints(stroke.id, [{ x: 10, y: 10, seq: 0, p: 0.4 }, { x: 40, y: 30, seq: 1, p: 0.9 }]));
  b.apply(layer); b.apply(stroke);
  const rect = b.addElement('rect', { x: 100, y: 80, w: 60, h: 40, color: '#007dff', layerId: layer.id });
  ops.push(rect, b.setProps(rect.id, { x: 130 }), a.setProps(stroke.id, { opacity: 0.7 }));
  return { ops, layer, stroke, rect };
}

test('A1 time-travel: scrubbing to any index equals replaying to it', () => {
  const { ops } = sampleOps();
  const shuffled = [...ops].reverse();
  for (let count = 0; count <= ops.length; count += 1) {
    const viaScrub = Wow.stateAt(shuffled, count, WhiteboardCRDT);
    const manual = new WhiteboardCRDT('manual');
    Wow.sortOps(ops).slice(0, count).forEach((op) => manual.apply(op));
    assert.equal(viaScrub.canonical(), manual.canonical(), `count=${count}`);
  }
  assert.equal(Wow.stateAt(ops, 0, WhiteboardCRDT).snapshot().length, 0);
  assert.equal(Wow.stateAt(ops, 999, WhiteboardCRDT).snapshot().length, 3);
});

test('A1 branch: seeded board initial state equals the fork snapshot', () => {
  const { ops } = sampleOps();
  const atFork = Wow.stateAt(ops, 4, WhiteboardCRDT).snapshot(); // before move/opacity
  const seed = Wow.branchSeed(atFork);
  const branch = new WhiteboardCRDT('brancher');
  for (const item of seed) {
    branch.apply(branch.addNamedElement(item.id, item.kind, item.props));
    if (item.points.length) branch.apply(branch.addPoints(item.id, item.points));
  }
  const strip = (items) => items.map(({ points, ...rest }) => ({
    ...rest, points: (points || []).map((p) => [p.x, p.y, p.p]) }));
  assert.deepEqual(strip(branch.snapshot()), strip(atFork));
  // Re-seeding (slow sync / second tab) must not duplicate points.
  for (const item of seed) {
    if (item.points.length) branch.addPoints(item.id, item.points);
  }
  assert.deepEqual(strip(branch.snapshot()), strip(atFork));
  // seed carries only whitelisted props
  for (const item of seed) {
    for (const key of Object.keys(item.props)) assert.ok(Wow.SEED_PROPS.includes(key));
  }
  assert.equal(Wow.branchRoomName('My Room!', 'x7'), 'My-Room--branch-x7');
  assert.match(Wow.branchRoomName('main'), /^main-branch-[a-z0-9]+$/);
});

test('D1 highlight plan: monotonic, ends complete, interest-paced', () => {
  const { ops } = sampleOps();
  const many = [...ops];
  const a = new WhiteboardCRDT('carol');
  for (let i = 0; i < 60; i += 1) many.push(a.setProps('el:x', { x: i })); // repetitive tweaks
  const plan = Wow.highlightPlan(many, { seconds: 10, fps: 12 });
  assert.ok(plan.length >= 2 && plan.length <= 120);
  assert.equal(plan[plan.length - 1].count, many.length);
  assert.ok(plan.every((f, i) => i === 0 || f.count > plan[i - 1].count));
  const totalMs = plan.reduce((s, f) => s + f.holdMs, 0);
  assert.ok(Math.abs(totalMs - 10000) <= 200, `total ${totalMs}ms`);
  // Interest pacing: the first second of frames covers fewer ops than a
  // linear plan would, because early adds weigh more than later tweaks.
  const early = plan.slice(0, 12).at(-1).count;
  assert.ok(early < many.length * 0.35, `early count ${early}`);
  assert.deepEqual(Wow.highlightPlan([], {}), []);
  const stats = Wow.drawingStats(Wow.stateAt(ops, ops.length, WhiteboardCRDT).snapshot(), ops);
  assert.equal(stats.strokes, 1); assert.equal(stats.favouriteBrush, 'brush');
  assert.equal(stats.collaborators, 2);
});

test('C1 pictionary: chain alternates draw/guess, loose guess matching', () => {
  const chain = Wow.pictionaryChain(['Aarav', 'Meera', 'Kabir', 'Zoya'], 'a cat astronaut');
  assert.deepEqual(chain.map((s) => s.action), ['draw', 'guess', 'draw', 'guess']);
  assert.equal(chain[0].shows, 'a cat astronaut');
  assert.equal(chain[1].shows, 'previous-drawing');
  assert.equal(chain[2].shows, 'previous-guess');
  assert.deepEqual(Wow.pictionaryChain(['Solo'], 'x'), []);
  assert.ok(Wow.PICTIONARY_PROMPTS.includes(Wow.pictionaryPrompt(() => 0.5)));
  assert.ok(Wow.guessMatches('a cat astronaut', 'Cat Astronaut!!'));
  assert.ok(Wow.guessMatches('a robot dancing', 'dancing robot'));
  assert.ok(!Wow.guessMatches('a cat astronaut', 'a dog on a boat'));
  assert.ok(!Wow.guessMatches('a cat astronaut', ''));
});

test('wow: branch seed point ids are deterministic (double-seed is a no-op)', () => {
  const item = { id: 's1', kind: 'stroke', x: 0, y: 0,
    points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] };
  const a = Wow.branchSeed([item])[0].points.map((p) => p.pid);
  const b = Wow.branchSeed([item])[0].points.map((p) => p.pid);
  assert.deepEqual(a, b);
  assert.ok(a.every(Boolean));
});
