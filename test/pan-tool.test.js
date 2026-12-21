'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = (f) => fs.readFileSync(__dirname + '/../' + f, 'utf8');
const app = read('public/app.js');
const html = read('public/index.html');
const css = read('public/style.css');
const together = read('public/together-ui.js');
const playground = read('public/playground-ui.js');

test('toolbar has a clear labelled Pan / hand button', () => {
  assert.match(html, /data-tool="hand"[^>]*aria-label="Pan \/ hand"/);
  assert.match(html, /tool-hand[\s\S]*?<span>Pan<\/span>/);
  assert.match(html, /hold Space/);
});

test('dragging with hand pans by client delta, pointer-captured', () => {
  assert.match(app, /function startPan\(e\)/);
  assert.match(app, /mode: 'pan', pointerId: e\.pointerId/);
  assert.match(app, /setPointerCapture\(e\.pointerId\)/);
  assert.match(app, /panX = drag\.origPanX \+ e\.clientX - drag\.startClientX/);
  assert.match(app, /panY = drag\.origPanY \+ e\.clientY - drag\.startClientY/);
  assert.match(app, /e\.pointerId !== drag\.pointerId/);
  assert.match(app, /lostpointercapture/);
});

test('grab cursor while armed, grabbing while dragging', () => {
  assert.match(css, /#board\.panning[^{]*\{ cursor: grab; \}/);
  assert.match(css, /#board\.pan-dragging[^{]*\{ cursor: grabbing; \}/);
  assert.match(app, /classList\.toggle\('pan-dragging'/);
});

test('H selects hand; hold Space is temporary pan from any tool', () => {
  assert.match(app, /h: 'hand'/);
  assert.match(app, /if \(e\.key === ' '\) \{[\s\S]*?spacePan = true; updatePanCursor\(\);/);
  assert.match(app, /addEventListener\('keyup'[\s\S]*?spacePan = false/);
  // Presenter Space (next frame) and button Space stay native.
  assert.match(app, /presenting !== 'undefined' && presenting/);
  assert.match(app, /matches\('button, select, a/);
  // Middle-drag pans too; tools never switch mid-drag.
  assert.match(app, /panToolActive\(\) \|\| e\.button === 1/);
  assert.match(app, /if \(drag\) return; \/\/ never switch tools mid-drag/);
});

test('pan never edits: no create/move/delete path while panning', () => {
  const down = app.slice(app.indexOf("svg.addEventListener('pointerdown', (e) => {\n  if (panToolActive()"));
  assert.match(down, /^svg\.addEventListener\('pointerdown', \(e\) => \{\n  if \(panToolActive\(\) \|\| e\.button === 1\) \{ startPan\(e\); return; \}/);
  assert.match(app, /if \(panToolActive\(\)\) return;\n  const id = e\.target\.dataset/);
});

test('spectators can pan; auto-follow pauses after manual pan', () => {
  assert.match(together, /data-spectate="pan"[^>]*>✋ Pan<\/button>/);
  assert.match(together, /tgState\.spectating && !panning/);
  assert.match(together, /setTool\('hand'\); tgSyncPanBtn\(\);/);
  assert.match(together, /tgManualPanUntil = Date\.now\(\) \+ 30000/);
  assert.match(together, /Date\.now\(\) < tgManualPanUntil/);
});

test('pocket mode has a Pan button for touch', () => {
  assert.match(playground, /data-pocket="pan" aria-label="Pan \/ hand">✋<span>Pan<\/span>/);
  assert.match(playground, /action === 'pan'\) setTool\('hand'\)/);
});

test('zoom and minimap still share the same pan state', () => {
  assert.match(app, /\$\('#zoomIn'\)\.onclick=\(\)=>setZoom\(zoom\*1\.2\)/);
  assert.match(app, /minimap\.addEventListener\('pointerdown'/);
  assert.match(app, /panX=stage\.width\/2-wx\*zoom; panY=stage\.height\/2-wy\*zoom;/);
  assert.match(app, /try \{ minimapDirty = true; \} catch \(e\) \{\}/);
});
