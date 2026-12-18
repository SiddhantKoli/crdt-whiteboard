'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const C = require('../public/custom-stickers');
const { isValidOp } = require('../server');

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('upload validation enforces type, size and dimensions', () => {
  assert.deepEqual(C.validateUploadMeta({ name: 'cat.png', type: 'image/png', size: 100 }), []);
  assert.match(C.validateUploadMeta({ name: 'cat.gif', type: 'image/gif', size: 100 })[0], /Only PNG/);
  assert.match(C.validateUploadMeta({ name: 'big.webp', type: 'image/webp', size: 9 * 1048576 })[0], /limit is 8 MB/);
  assert.match(C.validateDimensions(5000, 10)[0], /4096/);
  assert.match(C.validateDimensions(5000, 5000).join(' '), /pixels/);
  assert.equal(C.sniffImageType(new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0])), 'png');
  assert.equal(C.sniffImageType(new TextEncoder().encode('RIFFxxxxWEBP')), 'webp');
  assert.equal(C.sniffImageType(new TextEncoder().encode('<svg xmlns="x"></svg>')), 'svg');
  assert.equal(C.sniffImageType(new TextEncoder().encode('not an image')), null);
});

test('raw SVG active content and external references are rejected', () => {
  assert.deepEqual(C.validateSvgText('<svg><circle r="4"/></svg>'), []);
  assert.match(C.validateSvgText('<svg><script>alert(1)</script></svg>')[0], /active/);
  assert.match(C.validateSvgText('<svg><circle onclick="x()"/></svg>')[0], /event/);
  assert.match(C.validateSvgText('<svg><image href="https://example.com/x.png"/></svg>')[0], /external/);
});

test('shared custom sticker asset must be bounded raster with matching hash', () => {
  const bytes = Buffer.from(PNG_1X1.split(',')[1], 'base64');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const op = {
    opId: 'op:a:custom', id: 'el:a:custom', type: 'add', kind: 'sticker',
    props: { x: 1, y: 2, w: 160, h: 160, stickerId: `custom-${hash.slice(0, 20)}`,
      packId: 'custom-my-pack', alt: 'Cat sticker', assetData: PNG_1X1, assetHash: hash },
    stamp: { clock: 1, actor: 'a' },
  };
  assert.equal(C.isValidAssetData(PNG_1X1), true);
  assert.equal(C.isValidAssetData('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isValidOp(op, JSON.stringify(op).length), true);
  const longBytes = Buffer.concat([bytes, Buffer.alloc(3000)]);
  const longData = 'data:image/png;base64,' + longBytes.toString('base64');
  const longHash = crypto.createHash('sha256').update(longBytes).digest('hex');
  assert.equal(isValidOp({ ...op, props: { ...op.props,
    assetData: longData, assetHash: longHash } }, longData.length + 500), true);
  assert.equal(isValidOp({ ...op, props: { ...op.props, assetHash: '0'.repeat(64) } }, 1000), false);
  assert.equal(isValidOp({ ...op, props: { ...op.props,
    assetData: 'data:image/png;base64,' + 'A'.repeat(C.LIMITS.maxAssetDataChars) } }, 400000), false);
});

test('pack and sticker names are cleaned and bounded', () => {
  assert.equal(C.packName('  My   Cats  '), 'My Cats');
  assert.equal(C.stickerNameFromFile('cool-cat_final.WEBP'), 'cool cat final');
  assert.ok(C.packName('x'.repeat(100)).length <= C.LIMITS.maxPackNameLength);
});
