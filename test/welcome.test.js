'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Qr = require('../public/qr.js');
const Welcome = require('../public/welcome.js');

function matrixHash(modules) {
  return crypto.createHash('sha256')
    .update(modules.map((r) => r.map((c) => (c ? '1' : '0')).join('')).join('\n'))
    .digest('hex');
}

test('qr: version picks smallest fit, byte capacities at level M', () => {
  // Known QR byte-mode capacities at ECC M, versions 1..10.
  const caps = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
  caps.forEach((cap, i) => {
    assert.equal(Qr.versionFor('x'.repeat(cap)), i + 1);
    assert.equal(Qr.versionFor('x'.repeat(cap + 1)),
      i + 2 <= 10 ? i + 2 : null);
  });
  assert.equal(Qr.encode('x'.repeat(214)), null);
  assert.equal(Qr.encode('https://crdt-whiteboard.onrender.com/?room=main').version, 4);
});

test('qr: format bits match the spec table for level M, all masks', () => {
  const expected = ['101010000010010', '101000100100101', '101111001111100',
    '101101101001011', '100010111111001', '100000011001110',
    '100111110010111', '100101010100000'];
  expected.forEach((bits, mask) => {
    assert.equal(Qr.formatBits(mask).toString(2).padStart(15, '0'), bits);
  });
});

test('qr: matrices are locked to decoder-verified output', () => {
  // These hashes were verified by decoding the rendered codes with a
  // real QR reader (OpenCV) across versions 1-10 and all 8 masks,
  // and byte-for-byte against a reference encoder at exact capacity.
  const room = Qr.encode('https://crdt-whiteboard.onrender.com/?room=main');
  assert.equal(room.mask, 3);
  assert.equal(matrixHash(room.modules),
    '7afc4564b176b20291d19022d8709b2515a49e61d1f7cbc35bda2dd41f4d7cf0');
  const small = Qr.encode('x'.repeat(14), { mask: 0 });
  assert.equal(matrixHash(small.modules),
    'ca4e5f8669011ed0429dc7e4cd16862f3ce8cc6b446acc97446b0bd6815d9c36');
});

test('qr: finder, timing and dark modules sit where scanners expect', () => {
  const { modules, size } = Qr.encode('hello board, friends!');
  assert.equal(size, 25); // version 2
  assert.deepEqual(modules[0].slice(0, 7), [1, 1, 1, 1, 1, 1, 1].map(Boolean));
  assert.equal(modules[3][3], true); // finder centre
  assert.equal(modules[1][1], false); // finder ring gap
  assert.equal(modules[6][8], true); // timing alternates
  assert.equal(modules[6][9], false);
  assert.equal(modules[size - 8][8], true); // dark module
});

test('qr: data codewords start with byte mode, length, payload, pads', () => {
  const cw = Qr.codewords('x', 1);
  assert.deepEqual(cw.slice(0, 8),
    [0x40, 0x17, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec]);
  assert.equal(cw.length, 26); // version 1 total codewords
});

test('welcome: daily challenge is same for everyone today, varies by day', () => {
  const a = Welcome.dailyChallenge('2026-12-20');
  const b = Welcome.dailyChallenge('2026-12-20');
  assert.deepEqual(a, b);
  const week = Array.from({ length: 14 }, (_, i) =>
    Welcome.dailyChallenge(`2026-12-${String(i + 1).padStart(2, '0')}`).text);
  assert.ok(new Set(week).size >= 10, 'prompts rotate');
  assert.match(a.text, /^Draw .+, .+/);
});

test('welcome: streak counts back from today or yesterday, record dedupes', () => {
  const done = ['2026-12-17', '2026-12-18', '2026-12-19'];
  assert.equal(Welcome.challengeStreak(done, '2026-12-20'), 3); // alive
  assert.equal(Welcome.challengeStreak([...done, '2026-12-20'],
    '2026-12-20'), 4);
  assert.equal(Welcome.challengeStreak(done, '2026-12-22'), 0); // broken
  assert.equal(Welcome.challengeStreak([], '2026-12-20'), 0);
  assert.deepEqual(Welcome.recordChallengeDay(done, '2026-12-19'), done);
  assert.equal(Welcome.recordChallengeDay(
    Array.from({ length: 200 }, (_, i) => `d${i}`), '2026-12-20').length, 201);
  assert.equal(Welcome.challengeStreak({ nope: 1 }, '2026-12-20'), 0);
  assert.deepEqual(Welcome.recordChallengeDay(42, '2026-12-20'), ['2026-12-20']);
});

test('welcome: share links encode the room, watch link spectates', () => {
  const links = Welcome.shareLinks('https://example.com', '/', 'my room&x');
  assert.equal(links.draw, 'https://example.com/?room=my%20room%26x');
  assert.equal(links.watch, 'https://example.com/?room=my%20room%26x&spectate=1');
});

test('welcome: qr svg path covers exactly the dark modules', () => {
  const qr = Qr.encode('https://crdt-whiteboard.onrender.com/?room=main');
  const dark = qr.modules.flat().filter(Boolean).length;
  const { d, count } = Welcome.qrSvgPath(qr.modules);
  assert.equal(count, dark);
  assert.equal((d.match(/M/g) || []).length, dark);
});

test('welcome: tour has four friendly steps with actions in the copy', () => {
  assert.equal(Welcome.TOUR_STEPS.length, 4);
  for (const step of Welcome.TOUR_STEPS) {
    assert.ok(step.icon && step.title.length > 5 && step.body.length > 40);
  }
});
