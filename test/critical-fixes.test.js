'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(__dirname + '/../public/app.js', 'utf8');
const studioUi = fs.readFileSync(__dirname + '/../public/studio-ui.js', 'utf8');

test('picking brush/colour/size does not restyle previous stroke', () => {
  assert.match(app, /selected && tool === 'select'\) emit\(crdt\.setColor/);
  assert.match(app, /tool === 'select' && s && s\.kind === 'stroke'/);
  assert.match(studioUi, /selected && tool === 'select'\) emit\(crdt\.setColor/);
  assert.doesNotMatch(app, /if \(selected\) emit\(crdt\.setColor/);
});

test('locked layer items cannot be deleted or edited', () => {
  assert.match(app, /layerLockedFor\(s\)\) \{\n    toast\('Locked — unlock it in Layers to delete'\)/);
  assert.match(app, /unlock it in Layers to edit/);
});
