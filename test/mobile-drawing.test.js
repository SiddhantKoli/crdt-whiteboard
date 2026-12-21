'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('selection handles do not block shape creation outside select tool', () => {
  const app = read('public/app.js');
  assert.match(app, /const hidden = tool !== 'select'/);
  assert.match(app, /handle\.addEventListener\('pointerdown',\(e\)=>\{ if \(tool !== 'select'\) return;/);
});

test('locked active layer blocks shapes, text and stickers', () => {
  const app = read('public/app.js');
  assert.match(app, /activeLayerLocked\(\)\) \{\n    toast\('Active layer is locked/);
  assert.match(app, /function placeSticker\(choice, point\) \{\n  if \(typeof activeLayerLocked/);
});

test('mobile controls wrap instead of hiding in horizontal scroll', () => {
  const css = read('public/style.css');
  assert.match(css, /#toolbar \{\n    flex-wrap: wrap; justify-content: center; overflow: visible;/);
  assert.match(css, /#brushDock \{\n    flex-wrap: wrap; justify-content: center; overflow: visible;/);
});

test('welcome tour does not interrupt a user who already started', () => {
  const welcome = read('public/welcome-ui.js');
  assert.match(welcome, /let wlInteracted = false;/);
  assert.match(welcome, /if \(!wlInteracted && !panelOpen && !boardBusy/);
});

test('sticker panel closes after placing on mobile', () => {
  const app = read('public/app.js');
  assert.match(app, /placeSticker\(choice\) && innerWidth <= 760\) toggleStickerPanel\(false\)/);
});
