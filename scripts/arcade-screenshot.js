'use strict';
/* Arcade proof: blind draw really hides the board while you draw
   (and reveals + scores after), one-line counts your lifts, the
   colour lab loads a palette colour into the pen, achievements
   unlock from real board content, weather renders particles, and
   none of the layer itself writes a CRDT op (only your own strokes
   do). ?arcade=0 disables it. Server on :4173 expected.
   Screenshots: blind, colour lab, achievements, weather. */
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
  const room = 'arcade-' + Date.now();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => {
    console.error('PAGEERROR', e.message); process.exitCode = 1;
  });
  await page.goto(`http://localhost:4173/?room=${room}&name=Player`);
  await page.waitForFunction(() =>
    window.__board && window.__board.arcade && window.__board.online);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('crdt-whiteboard:tour-seen', '1');
  });
  await page.reload();
  await page.waitForFunction(() =>
    window.__board && window.__board.arcade && window.__board.online);
  await page.waitForTimeout(400);

  const ops0 = await page.evaluate(() => window.__board.crdt.seenOps.size);

  // Blind draw: starting writes nothing, board hides, drawing still
  // lands as ordinary strokes, reveal scores it.
  const blindStart = await page.evaluate(() =>
    window.__board.arcade.startGame('blind'));
  const blindState = await page.evaluate(() => ({
    bodyBlind: document.body.classList.contains('arcade-blind'),
    shapesOpacity: getComputedStyle(
      document.querySelector('#shapes')).opacity,
    bar: document.querySelector('#arcadeBar').textContent,
    ops: window.__board.crdt.seenOps.size,
  }));
  console.log('blind start:', blindStart, blindState);
  if (!blindState.bodyBlind || blindState.shapesOpacity !== '0' ||
      blindState.ops !== ops0) {
    console.error('BLIND START FAILED'); process.exit(1);
  }
  await page.mouse.move(500, 420);
  await page.mouse.down();
  for (let i = 1; i <= 24; i += 1) {
    await page.mouse.move(500 + i * 14, 420 + Math.sin(i / 3) * 70);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-blind.png') });
  const blindResult = await page.evaluate(() =>
    window.__board.arcade.finishGame());
  const revealed = await page.evaluate(() => ({
    bodyBlind: document.body.classList.contains('arcade-blind'),
    panel: document.querySelector('#panel').textContent.includes('/100'),
  }));
  console.log('blind result:', blindResult, revealed);
  if (!blindResult || blindResult.strokes < 1 || blindResult.score <= 0 ||
      revealed.bodyBlind || !revealed.panel) {
    console.error('BLIND REVEAL FAILED'); process.exit(1);
  }

  // One-line: a single stroke is a perfect line.
  await page.evaluate(() => window.__board.arcade.startGame('oneline'));
  await page.mouse.move(480, 620);
  await page.mouse.down();
  for (let i = 1; i <= 20; i += 1) {
    await page.mouse.move(480 + i * 16, 620 - i * 4);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
  const lineResult = await page.evaluate(() =>
    window.__board.arcade.finishGame());
  console.log('one-line result:', lineResult);
  if (!lineResult || lineResult.strokes !== 1 || lineResult.score < 80) {
    console.error('ONE-LINE FAILED'); process.exit(1);
  }

  // Colour lab: palette renders, tapping a swatch loads the pen,
  // and none of it writes ops.
  const opsBeforeLab = await page.evaluate(() =>
    window.__board.crdt.seenOps.size);
  const palette = await page.evaluate(() =>
    window.__board.arcade.openColourLab());
  await page.waitForSelector('#panel .arcade-swatch');
  await page.click('#panel [data-ar-source="lab"]');
  const lab = await page.evaluate(() => ({
    previewHasInk: document.querySelector('#brushPreview svg')
      .innerHTML.toLowerCase().includes(
        document.querySelector('#panel [data-ar-source="lab"]')
          .dataset.arSwatch),
    toast: document.querySelector('#toast').textContent,
    ops: window.__board.crdt.seenOps.size,
    swatches: document.querySelectorAll('#panel .arcade-swatch').length,
  }));
  console.log('colour lab:', palette, lab);
  if (lab.swatches < 5 || lab.ops !== opsBeforeLab || !lab.previewHasInk) {
    console.error('COLOUR LAB FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-colourlab.png') });

  // Achievements: real strokes unlock First stroke; remembered.
  const badges = await page.evaluate(() =>
    window.__board.arcade.openAchievements());
  const badgeDom = await page.evaluate(() => ({
    earned: document.querySelectorAll('.arcade-badge.earned').length,
    stored: JSON.parse(localStorage.getItem(
      'crdt-whiteboard:achievements') || '[]'),
  }));
  console.log('achievements:', badges.earnedCount, badgeDom);
  if (badges.earnedCount < 1 || !badgeDom.stored.includes('first-stroke')) {
    console.error('ACHIEVEMENTS FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-achievements.png') });

  // Weather: particles render on the overlay canvas, ops untouched.
  const opsBeforeWeather = await page.evaluate(() =>
    window.__board.crdt.seenOps.size);
  await page.evaluate(() => window.__board.arcade.setWeather('snow'));
  await page.waitForTimeout(700);
  const weather = await page.evaluate(() => ({
    kind: window.__board.arcade.weather,
    particles: window.__board.arcade.particleCount,
    canvasVisible: !document.querySelector('#weatherCanvas')
      .classList.contains('hidden'),
    ops: window.__board.crdt.seenOps.size,
  }));
  console.log('weather:', weather);
  if (weather.kind !== 'snow' || weather.particles < 10 ||
      !weather.canvasVisible || weather.ops !== opsBeforeWeather) {
    console.error('WEATHER FAILED'); process.exit(1);
  }
  await page.evaluate(() => document.querySelector('#panel')
    .classList.add('hidden'));
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-weather.png') });
  await page.evaluate(() => window.__board.arcade.setWeather(null));

  // Feature flag kills the whole layer.
  const flagPage = await ctx.newPage();
  await flagPage.goto(
    `http://localhost:4173/?room=${room}-flag&name=Flag&arcade=0`);
  await flagPage.waitForFunction(() => window.__board && window.__board.online);
  await flagPage.waitForTimeout(600);
  const flagOff = await flagPage.evaluate(() =>
    !window.__board.arcade && !document.querySelector('#arcadeBar'));
  console.log('flag arcade=0 disables:', flagOff);
  if (!flagOff) { console.error('FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('ARCADE PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
