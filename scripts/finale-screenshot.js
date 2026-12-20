'use strict';
/* Finale proof: the prompt wheel spins and lands on its prompt with
   a frozen op log, keyboard drawing lays a real stroke a second
   client receives, zen hides the chrome, the keepsake postcard
   renders at phone size and downloads, confetti fires, and
   ?finale=0 disables the whole layer. Server on :4173 expected.
   Screenshots: wheel, keyboard, zen, postcard. */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

(async () => {
  const exe = fs.readdirSync(path.join(process.env.HOME, '.cache/ms-playwright'))
    .filter((d) => d.startsWith('chromium-')).sort().pop();
  const browser = await chromium.launch({
    executablePath: path.join(process.env.HOME, '.cache/ms-playwright', exe,
      'chrome-linux64/chrome'),
    args: ['--no-sandbox'],
  });
  const room = 'finale-' + Date.now();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => {
    console.error('PAGEERROR', e.message); process.exitCode = 1;
  });
  await page.goto(`http://localhost:4173/?room=${room}&name=Player`);
  await page.waitForFunction(() =>
    window.__board && window.__board.finale && window.__board.online);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('crdt-whiteboard:tour-seen', '1');
  });
  await page.reload();
  await page.waitForFunction(() =>
    window.__board && window.__board.finale && window.__board.online);
  await page.waitForTimeout(400);
  const peer = await ctx.newPage();
  await peer.goto(`http://localhost:4173/?room=${room}&name=Friend`);
  await peer.waitForFunction(() => window.__board && window.__board.online);

  const ops0 = await page.evaluate(() => window.__board.crdt.seenOps.size);

  // Prompt wheel: spins, lands, reveals — zero CRDT writes.
  await page.evaluate(() => window.__board.finale.openWheel());
  await page.waitForSelector('#promptWheel');
  const spin = await page.evaluate(() => window.__board.finale.spinWheel());
  await page.waitForTimeout(3600);
  const wheel = await page.evaluate(() => ({
    prompt: document.querySelector('#wheelPrompt').textContent,
    drawEnabled: !document.querySelector('#panel [data-fn="draw"]').disabled,
    ops: window.__board.crdt.seenOps.size,
  }));
  console.log('wheel:', spin.segment, wheel);
  if (!wheel.prompt.includes(spin.segment.prompt) || !wheel.drawEnabled ||
      wheel.ops !== ops0) {
    console.error('WHEEL FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-wheel.png') });

  // Keyboard drawing: Space down, arrows draw, Space up, Esc done.
  // The stroke is an ordinary op — the friend must receive it.
  await page.evaluate(() => window.__board.finale.setKeyboardDrawing(true));
  await page.keyboard.press(' ');
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('Shift+ArrowDown');
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  const kbState = await page.evaluate(() => ({
    penDown: window.__board.finale.keyboard.penDown,
    ringVisible: !document.querySelector('#keyboardRing')
      .classList.contains('hidden'),
    bar: document.querySelector('#keyboardBar').textContent.includes('Space'),
  }));
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-keyboard.png') });
  await page.keyboard.press(' ');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  const kbStroke = await page.evaluate(() => {
    const strokes = window.__board.crdt.snapshot()
      .filter((el) => el.kind === 'stroke');
    return { count: strokes.length,
      points: strokes.reduce((n, s) => n + (s.points || []).length, 0),
      on: window.__board.finale.keyboard.on };
  });
  const peerStrokes = await peer.evaluate(() => window.__board.crdt
    .snapshot().filter((el) => el.kind === 'stroke')
    .reduce((n, s) => n + (s.points || []).length, 0));
  console.log('keyboard:', kbState, kbStroke, 'peer points:', peerStrokes);
  if (!kbState.penDown || !kbState.ringVisible || !kbState.bar ||
      kbStroke.count < 1 || kbStroke.points < 30 || kbStroke.on ||
      peerStrokes < 30) {
    console.error('KEYBOARD FAILED'); process.exit(1);
  }

  // Zen: chrome hides, breathing bar shows, ops untouched, Esc leaves.
  const opsBeforeZen = await page.evaluate(() =>
    window.__board.crdt.seenOps.size);
  await page.evaluate(() => window.__board.finale.setZen(true));
  await page.waitForTimeout(400);
  const zen = await page.evaluate(() => ({
    header: getComputedStyle(document.querySelector('header')).display,
    toolbar: getComputedStyle(document.querySelector('#toolbar')).display,
    bar: !document.querySelector('#zenBar').classList.contains('hidden'),
    label: document.querySelector('#zenLabel').textContent,
    ops: window.__board.crdt.seenOps.size,
  }));
  console.log('zen:', zen);
  if (zen.header !== 'none' || zen.toolbar !== 'none' || !zen.bar ||
      !/Breathe/.test(zen.label) || zen.ops !== opsBeforeZen) {
    console.error('ZEN FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-zen.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const zenOff = await page.evaluate(() => !window.__board.finale.zen &&
    getComputedStyle(document.querySelector('header')).display !== 'none');
  if (!zenOff) { console.error('ZEN EXIT FAILED'); process.exit(1); }

  // Postcard: phone size, real PNG, preview shows, download lands.
  const opsBeforeCard = await page.evaluate(() =>
    window.__board.crdt.seenOps.size);
  const card = await page.evaluate(() =>
    window.__board.finale.generatePostcard('phone', 'Drawn by keyboard ⌨️')
      .then((c) => ({ width: c.width, height: c.height, empty: c.empty,
        png: c.dataUrl.startsWith('data:image/png') })));
  await page.evaluate(() => window.__board.finale.openPostcard());
  await page.waitForFunction(() => {
    const img = document.querySelector('#postcardPreview');
    return img && img.src.startsWith('data:image/png');
  });
  const downloadPromise = page.waitForEvent('download');
  await page.click('#panel [data-fn="download"]');
  const download = await downloadPromise;
  const cardOps = await page.evaluate(() => window.__board.crdt.seenOps.size);
  console.log('postcard:', card, 'download:', download.suggestedFilename());
  if (card.width !== 1080 || card.height !== 1920 || card.empty ||
      !card.png || !download.suggestedFilename().endsWith('.png') ||
      cardOps !== opsBeforeCard) {
    console.error('POSTCARD FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-postcard.png') });

  // Confetti cannon fires real pieces.
  const confetti = await page.evaluate(() => ({
    count: window.__board.finale.fireConfetti(),
    pieces: document.querySelectorAll('.confetti').length,
  }));
  console.log('confetti:', confetti);
  if (confetti.count < 50 || confetti.pieces < 50) {
    console.error('CONFETTI FAILED'); process.exit(1);
  }

  // Feature flag kills the whole layer.
  const flagPage = await ctx.newPage();
  await flagPage.goto(
    `http://localhost:4173/?room=${room}-flag&name=Flag&finale=0`);
  await flagPage.waitForFunction(() => window.__board && window.__board.online);
  await flagPage.waitForTimeout(600);
  const flagOff = await flagPage.evaluate(() =>
    !window.__board.finale && !document.querySelector('#keyboardBar'));
  console.log('flag finale=0 disables:', flagOff);
  if (!flagOff) { console.error('FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('FINALE PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
