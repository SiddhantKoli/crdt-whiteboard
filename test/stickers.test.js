'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { STICKER_PACKS } = require('../public/stickers/catalog');

const EXPECTED = ['christmas', 'y2k', 'scrapbook', 'anime', 'gaming',
  'retro-tech', 'space', 'food', 'nature', 'music', 'school', 'birthday',
  'halloween', 'animals', 'travel', 'sports'];

test('catalog contains all 16 packs with eight stickers each', () => {
  assert.deepEqual(STICKER_PACKS.map((p) => p.id), EXPECTED);
  const ids = new Set();
  for (const pack of STICKER_PACKS) {
    assert.equal(pack.stickers.length, 8, pack.id);
    for (const sticker of pack.stickers) {
      assert.equal(sticker.packId, pack.id);
      assert.ok(!ids.has(sticker.id), `duplicate ${sticker.id}`);
      ids.add(sticker.id);
      assert.match(sticker.src, /^\/stickers\/[a-z0-9-]+\/[a-z0-9-]+\.svg$/);
      assert.ok(sticker.alt.endsWith('sticker'));
    }
  }
  assert.equal(ids.size, 128);
});

test('every sticker asset is a transparent, padded, die-cut SVG', () => {
  for (const pack of STICKER_PACKS) {
    for (const sticker of pack.stickers) {
      const file = path.join(__dirname, '..', 'public', sticker.src);
      const svg = fs.readFileSync(file, 'utf8');
      assert.match(svg, /viewBox="0 0 256 256"/, sticker.id);
      assert.match(svg, /<filter id="diecut"/, sticker.id);
      assert.match(svg, new RegExp(`<title>${sticker.name} sticker</title>`), sticker.id);
      assert.doesNotMatch(svg, /<rect[^>]+width="256"[^>]+height="256"/, sticker.id);
      assert.doesNotMatch(svg, /<script|href="https?:|url\(https?:/i, sticker.id);
      assert.ok(svg.length > 500, `${sticker.id} looks empty`);
    }
  }
});
