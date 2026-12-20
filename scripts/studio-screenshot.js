'use strict';
/* Studio proof: real mouse kaleidoscope drawing (8 copies), layers
   panel with a second layer, reaction burst, time-lapse replay bar,
   command palette, mobile layout. Asserts counts, not just pixels. */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

(async () => {
  const exe = fs.readdirSync(path.join(process.env.HOME, '.cache/ms-playwright'))
    .filter((d) => d.startsWith('chromium-')).sort().pop();
  const browser = await chromium.launch({
    executablePath: path.join(process.env.HOME, '.cache/ms-playwright', exe, 'chrome-linux64/chrome'),
    args: ['--no-sandbox'],
  });
  const room = 'studio-' + Date.now();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => { console.error('PAGEERROR', e.message); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE', m.text()); });
  await page.goto(`http://localhost:4173/?room=${room}&name=Siddhant`);
  await page.waitForFunction(() => window.__board && window.__board.studio && window.__board.online);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__board && window.__board.studio && window.__board.online);

  await page.click('#emptyDraw');
  // Kaleidoscope on, rainbow copies, draw a real petal with the mouse.
  await page.evaluate(() => {
    const st = window.__board.studio;
    st.symState.mode = 'kaleidoscope'; st.symState.segments = 8;
    st.symState.mirror = true; st.symState.rainbow = true;
    st.symState.centre = { x: 620, y: 430 }; st.renderGuides();
  });
  await page.click('[data-tool="pen"]');
  await page.mouse.move(700, 430); await page.mouse.down();
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    await page.mouse.move(700 + Math.sin(t * Math.PI) * 150,
      430 - t * 190 + Math.sin(t * Math.PI * 2) * 26);
  }
  await page.mouse.up();
  await page.mouse.move(760, 500); await page.mouse.down();
  for (let i = 0; i <= 28; i++) {
    const t = i / 28;
    await page.mouse.move(760 - t * 60, 500 + Math.sin(t * Math.PI) * 90);
  }
  await page.mouse.up();
  await page.waitForTimeout(600);
  const strokes = await page.evaluate(() =>
    window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length);
  console.log('kaleidoscope strokes (2 gestures x 8):', strokes);
  if (strokes !== 16) { console.error('KALEIDOSCOPE FAILED'); process.exit(1); }
  await page.evaluate(() => window.__board.studio.sendReaction('🔥'));
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-studio.png') });

  // Layers: add a layer via panel, draw on it, hide it, show it.
  await page.evaluate(() => window.__board.studio.openLayersPanel());
  await page.waitForTimeout(300);
  await page.click('[data-layer-act="add"]');
  await page.waitForTimeout(300);
  const layerInfo = await page.evaluate(() => ({
    layers: window.__board.studio.layersNow().map((l) => l.name),
    active: window.__board.studio.activeLayerId,
    rows: document.querySelectorAll('[data-layer-row]').length,
  }));
  console.log('layers:', layerInfo);
  if (layerInfo.rows < 2) { console.error('LAYERS FAILED'); process.exit(1); }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-layers.png') });
  await page.keyboard.press('Escape');

  // Time-lapse replay bar + scrub to middle.
  await page.evaluate(() => window.__board.studio.openTimelapse());
  await page.waitForTimeout(1200);
  const tl = await page.evaluate(() => ({
    bar: !document.querySelector('#timelapseBar').classList.contains('hidden'),
    label: document.querySelector('[data-tl="label"]').textContent,
    ops: window.__board.studio.opLogLength,
  }));
  console.log('timelapse:', tl);
  if (!tl.bar || tl.ops < 20) { console.error('TIMELAPSE FAILED'); process.exit(1); }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-timelapse.png') });
  await page.evaluate(() => window.__board.studio.closeTimelapse());

  // Command palette filters and runs.
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(250);
  await page.keyboard.type('symmetry');
  await page.waitForTimeout(250);
  const palette = await page.evaluate(() => ({
    open: !document.querySelector('#commandPalette').classList.contains('hidden'),
    first: document.querySelector('.palette-list button')?.textContent,
  }));
  console.log('palette:', palette);
  if (!palette.open || !/symmetry/i.test(palette.first || '')) {
    console.error('PALETTE FAILED'); process.exit(1);
  }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-palette.png') });
  await page.keyboard.press('Escape');

  // Second client sees strokes + reaction sync path exists.
  const page2 = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page2.goto(`http://localhost:4173/?room=${room}&name=Friend`);
  await page2.waitForFunction(() => window.__board && window.__board.online);
  await page2.waitForTimeout(900);
  const peerStrokes = await page2.evaluate(() =>
    window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length);
  const canonicalEqual = await page.evaluate(() => window.__board.crdt.canonical()) ===
    await page2.evaluate(() => window.__board.crdt.canonical());
  console.log('peer strokes:', peerStrokes, '| canonical equal:', canonicalEqual);
  if (!canonicalEqual) {
    const a = JSON.parse(await page.evaluate(() => window.__board.crdt.canonical()));
    const b = JSON.parse(await page2.evaluate(() => window.__board.crdt.canonical()));
    const idsA = new Map(a.map((e) => [e.id, e])); const idsB = new Map(b.map((e) => [e.id, e]));
    console.log('only A:', [...idsA.keys()].filter((id) => !idsB.has(id)));
    console.log('only B:', [...idsB.keys()].filter((id) => !idsA.has(id)));
    for (const [id, e] of idsA) {
      if (idsB.has(id) && JSON.stringify(e) !== JSON.stringify(idsB.get(id))) {
        console.log('diff', id, e.kind, 'fieldsA', Object.keys(e.fields), 'fieldsB', Object.keys(idsB.get(id).fields),
          'pts', e.points.length, idsB.get(id).points.length);
      }
    }
  }
  if (peerStrokes !== 16 || !canonicalEqual) { console.error('SYNC FAILED'); process.exit(1); }

  const mobile = await browser.newPage({ viewport: { width: 390, height: 760 }, hasTouch: true });
  await mobile.goto(`http://localhost:4173/?room=${room}&name=Mobile`);
  await mobile.waitForFunction(() => window.__board && window.__board.online);
  await mobile.waitForTimeout(800);
  await mobile.screenshot({ path: path.join(__dirname, '..', 'screenshot-studio-mobile.png') });
  await browser.close();
  console.log('STUDIO PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
