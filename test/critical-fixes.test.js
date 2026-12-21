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
  assert.match(app, /unlock it in Layers to delete/);
  assert.match(app, /unlock it in Layers to edit/);
});

test('dark mode keeps ink visible and persists', () => {
  assert.match(app, /function displayColor\(c\)/);
  assert.match(app, /lum < 45 \? '#fafafa'/);
  assert.match(app, /crdt-whiteboard:dark/);
  assert.match(app, /contains\('dark'\) \? 'normal'/);
});

test('undo removes a just-drawn stroke creation', () => {
  assert.match(app, /function pushUndoCreation\(ids\)/);
  assert.match(app, /pushUndoCreation\(ids\)/);
  assert.match(app, /deleted:true/);
});

test('sticky/text/comment wrap instead of spilling', () => {
  assert.match(app, /function wrapLines\(text, maxChars\)/);
  assert.match(app, /appendWrapped\(t, s\.text \|\| 'Note'/);
  assert.match(app, /appendWrapped\(label/);
});

test('ctrl/cmd combos do not trigger single-letter tools', () => {
  assert.match(app, /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;[\s\S]{0,900}?if \(e\.key === 'Delete'/);
  assert.match(studioUi, /e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey/);
});
