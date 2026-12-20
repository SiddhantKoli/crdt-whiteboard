'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Arcade = require('../public/arcade.js');

test('arcade games: prompts are stable per seed and rotate', () => {
  assert.equal(Arcade.pickPrompt('room-1'), Arcade.pickPrompt('room-1'));
  const seen = new Set(Array.from({ length: 40 }, (_, i) =>
    Arcade.pickPrompt(`seed-${i}`)));
  assert.ok(seen.size >= 8, 'prompts vary with the seed');
  assert.ok(Arcade.GAME_PROMPTS.includes(Arcade.pickPrompt('anything')));
});

test('arcade games: blind score rewards effort, blank earns nothing', () => {
  assert.equal(Arcade.blindScore({ strokes: 0, points: 500 }).score, 0);
  const small = Arcade.blindScore({ strokes: 2, points: 60, seconds: 50 });
  const big = Arcade.blindScore({ strokes: 9, points: 700, seconds: 35 });
  assert.ok(big.score > small.score);
  assert.ok(big.score <= 100);
  assert.match(big.grade, /Blindfold|artist/);
  // Slower than the minute: no speed bonus, effort still counts.
  const slow = Arcade.blindScore({ strokes: 9, points: 700, seconds: 300 });
  assert.ok(slow.score < big.score && slow.score > 0);
});

test('arcade games: one-line score punishes lifts, never below a floor', () => {
  const perfect = Arcade.oneLineScore({ strokes: 1, points: 400 });
  assert.equal(perfect.score, 96);
  assert.match(perfect.grade, /One perfect line/);
  const lifted = Arcade.oneLineScore({ strokes: 5, points: 400 });
  assert.ok(lifted.score < perfect.score);
  assert.equal(Arcade.oneLineScore({ strokes: 0 }).score, 0);
  assert.ok(Arcade.oneLineScore({ strokes: 99, points: 10 }).score >= 5);
});

test('colour lab: hsl conversion and hex normalising are exact', () => {
  assert.equal(Arcade.hslToHex(0, 100, 50), '#ff0000');
  assert.equal(Arcade.hslToHex(120, 100, 25), '#008000');
  assert.equal(Arcade.hslToHex(360, 100, 50), '#ff0000'); // wraps
  assert.equal(Arcade.hslToHex(-120, 100, 50), '#0000ff');
  assert.equal(Arcade.normalizeHex('#FF0FA3'), '#ff0fa3');
  assert.equal(Arcade.normalizeHex('007dff'), '#007dff');
  assert.equal(Arcade.normalizeHex('not-a-colour'), null);
  assert.equal(Arcade.normalizeHex(null), null);
});

test('colour lab: palettes are deterministic harmonies of five', () => {
  for (const style of Object.keys(Arcade.PALETTE_STYLES)) {
    const a = Arcade.generatePalette('mumbai', style);
    const b = Arcade.generatePalette('mumbai', style);
    assert.deepEqual(a, b);
    assert.equal(a.colors.length, 5);
    for (const c of a.colors) assert.match(c, /^#[0-9a-f]{6}$/);
    assert.equal(new Set(a.colors).size, 5, `${style} colours distinct`);
  }
  assert.notDeepEqual(Arcade.generatePalette('a', 'neon').colors,
    Arcade.generatePalette('b', 'neon').colors);
  assert.equal(Arcade.generatePalette('x', 'bogus').style, 'analogous');
});

test('colour lab: board palette weights strokes by points, skips junk', () => {
  const els = [
    { kind: 'stroke', color: '#FF0FA3', points: Array(50) },
    { kind: 'stroke', color: '#007dff', points: Array(10) },
    { kind: 'rect', color: '#007dff' },
    { kind: 'sticker', color: 'banana' },
    { kind: 'text', color: '#16a34a', deleted: true },
  ];
  const palette = Arcade.boardPalette(els);
  assert.deepEqual(palette.map((p) => p.color), ['#ff0fa3', '#007dff']);
  assert.equal(palette[1].weight, 14); // 10 points + 4 for the rect
  assert.deepEqual(Arcade.boardPalette([]), []);
});

test('achievements: stats count kinds, colours and points honestly', () => {
  const els = [
    { kind: 'stroke', color: '#ff0fa3', points: Array(30) },
    { kind: 'stroke', color: '#007dff', points: Array(20) },
    { kind: 'sticker', color: '#ff0fa3' },
    { kind: 'sticky', color: '#fde68a' },
    { kind: 'frame' }, { kind: 'rect', color: '#16a34a' },
    { kind: 'layer' }, { kind: 'stroke', deleted: true, points: Array(9) },
  ];
  const stats = Arcade.boardStats(els);
  assert.deepEqual(stats, { strokes: 2, points: 50, colors: 4,
    stickers: 1, texts: 1, frames: 1, shapes: 1, comments: 0,
    elements: 6 });
});

test('achievements: earned badges stick, new ones are reported once', () => {
  const stats = { strokes: 30, points: 1200, colors: 2, stickers: 0,
    texts: 0, frames: 0, elements: 30 };
  const first = Arcade.evaluateAchievements(stats, []);
  assert.deepEqual(first.newlyEarned.sort(),
    ['first-stroke', 'marathon', 'sketcher']);
  assert.equal(first.earnedCount, 3);
  // Remembered badges survive an empty board; nothing re-earns.
  const later = Arcade.evaluateAchievements(
    { strokes: 0, points: 0, colors: 0, stickers: 0, texts: 0,
      frames: 0, elements: 0 },
    first.newlyEarned);
  assert.equal(later.earnedCount, 3);
  assert.deepEqual(later.newlyEarned, []);
  const rainbow = later.list.find((a) => a.id === 'rainbow');
  assert.equal(rainbow.earned, false);
  assert.equal(rainbow.progress, 0);
});

test('weather: budgets respect reduced motion and low quality', () => {
  assert.ok(Arcade.particleBudget({ reducedMotion: true }) <
    Arcade.particleBudget({ lowQuality: true }));
  assert.ok(Arcade.particleBudget({ lowQuality: true }) <
    Arcade.particleBudget({}));
});

test('weather: particles are seeded, bounded and wrap forever', () => {
  const a = Arcade.makeParticles('snow', 40, 800, 600, 'room');
  const b = Arcade.makeParticles('snow', 40, 800, 600, 'room');
  assert.deepEqual(a, b);
  assert.equal(Arcade.makeParticles('snow', 9999, 800, 600).length, 240);
  let particles = a;
  for (let t = 0; t < 600; t += 1) {
    particles = Arcade.stepParticles(particles, 'rain', 0.05,
      800, 600, t * 0.05);
    for (const p of particles) {
      assert.ok(p.y >= -24 && p.y <= 624, 'y stays wrapped');
      assert.ok(p.x >= -24 && p.x <= 824, 'x stays wrapped');
    }
  }
  // A huge dt (backgrounded tab) is clamped, not a teleport.
  const jumped = Arcade.stepParticles(a, 'rain', 60, 800, 600, 0);
  assert.ok(Math.abs(jumped[0].y - a[0].y) <= 40);
  // Fireflies drift up; snow falls down.
  const up = Arcade.stepParticles(
    [{ x: 100, y: 300, size: 10, speed: 1, phase: 0, opacity: 1 }],
    'fireflies', 0.05, 800, 600, 0);
  assert.ok(up[0].y < 300);
});
