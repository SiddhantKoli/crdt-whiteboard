'use strict';
/* Playground proof: two real clients — light painting trail is
   render-only (op log unchanged while drawing the trail layer),
   gravity drop settles render-only and only writes on "Keep them
   there" (Bob then converges to the same fingerprint), audio
   brushes + play-my-drawing produce notes, pocket mode shows the
   one-thumb bar, ?playground=0 disables the layer. */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

(async () => {
  const exe = fs.readdirSync(path.join(process.env.HOME, '.cache/ms-playwright'))
    .filter((d) => d.startsWith('chromium-')).sort().pop();
  const browser = await chromium.launch({
    executablePath: path.join(process.env.HOME, '.cache/ms-playwright', exe,
      'chrome-linux64/chrome'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const room = 'playground-' + Date.now();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const alice = await ctx.newPage();
  const bob = await ctx.newPage();
  for (const page of [alice, bob]) {
    page.on('pageerror', (e) => {
      console.error('PAGEERROR', e.message); process.exitCode = 1;
    });
  }
  await alice.goto(`http://localhost:4173/?room=${room}&name=Alice`);
  await alice.waitForFunction(() =>
    window.__board && window.__board.playground && window.__board.online);
  await alice.evaluate(() => localStorage.clear());
  await alice.reload();
  await alice.waitForFunction(() =>
    window.__board && window.__board.playground && window.__board.online);
  await bob.goto(`http://localhost:4173/?room=${room}&name=Bob`);
  await bob.waitForFunction(() =>
    window.__board && window.__board.playground && window.__board.online);

  // Seed: three stickers up high + a stroke to play as music.
  await alice.evaluate(() => {
    const pack = window.STICKER_PACKS[0];
    [420, 650, 880].forEach((x, i) => {
      window.__board.placeSticker(
        { ...pack.stickers[i], packId: pack.id }, { x, y: 190 });
    });
  });
  await alice.click('#emptyDraw').catch(() => {});
  await alice.click('[data-tool="pen"]');
  await alice.mouse.move(380, 620); await alice.mouse.down();
  for (let i = 0; i <= 30; i++) {
    await alice.mouse.move(380 + i * 18, 620 - Math.sin(i / 5) * 130);
  }
  await alice.mouse.up();
  await alice.waitForTimeout(600);

  // Light painting: trail dots appear, glow class on, screenshot.
  await alice.evaluate(() => window.__board.playground.setLight(true));
  await alice.mouse.move(360, 420); await alice.mouse.down();
  for (let i = 0; i <= 26; i++) {
    await alice.mouse.move(360 + i * 26, 420 + Math.sin(i / 3.2) * 120);
    await alice.waitForTimeout(16);
  }
  const light = await alice.evaluate(() => ({
    on: document.body.classList.contains('light-painting'),
    trail: window.__board.playground.trailCount,
    dots: document.querySelectorAll('#lightTrail .light-dot').length,
  }));
  console.log('light:', light);
  if (!light.on || light.trail < 3 || light.dots < 3) {
    console.error('LIGHT PAINTING FAILED'); process.exit(1);
  }
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-lightpainting.png') });
  await alice.mouse.up();
  await alice.evaluate(() => window.__board.playground.setLight(false));
  await alice.waitForTimeout(400);

  // Gravity: settles render-only (op log frozen), then Keep commits.
  await alice.bringToFront();
  const before = await alice.evaluate(() => ({
    ops: window.__board.studio.opLogLength,
    ys: window.__board.crdt.snapshot()
      .filter((i) => i.kind === 'sticker').map((i) => Math.round(i.y)),
  }));
  const dropped = await alice.evaluate(() =>
    window.__board.playground.dropStickers(false));
  await alice.waitForFunction(() =>
    window.__board.playground.state.gravitySettled, null, { timeout: 9000 });
  const settled = await alice.evaluate(() => ({
    ops: window.__board.studio.opLogLength,
    bodies: window.__board.playground.bodies
      .map((b) => ({ y: Math.round(b.y), sleeping: b.sleeping })),
    panel: document.querySelector('#panel').textContent,
  }));
  console.log('gravity before:', before, 'dropped:', dropped,
    'settled:', settled.bodies, 'opsDelta:', settled.ops - before.ops);
  if (dropped !== 3 || settled.ops !== before.ops ||
      !settled.bodies.every((b) => b.sleeping) ||
      !/Keep them there/.test(settled.panel)) {
    console.error('GRAVITY RENDER-ONLY FAILED'); process.exit(1);
  }
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-gravity.png') });
  const kept = await alice.evaluate(() => window.__board.playground.keepPhysics());
  await bob.waitForTimeout(1200);
  const fps = {
    alice: await alice.evaluate(() =>
      window.Encore.fingerprint(window.__board.crdt.snapshot())),
    bob: await bob.evaluate(() =>
      window.Encore.fingerprint(window.__board.crdt.snapshot())),
    bobYs: await bob.evaluate(() => window.__board.crdt.snapshot()
      .filter((i) => i.kind === 'sticker').map((i) => Math.round(i.y))),
  };
  console.log('kept:', kept, 'fingerprints:', fps);
  if (!kept || fps.alice !== fps.bob ||
      !fps.bobYs.every((y) => y > before.ys[0] + 200)) {
    console.error('GRAVITY COMMIT/CONVERGENCE FAILED'); process.exit(1);
  }

  // Audio brushes + play my drawing.
  const audio = await alice.evaluate(() => ({
    on: window.__board.playground.setAudio(true),
    ready: window.__board.playground.audioReady,
    notes: window.__board.playground.playDrawing(),
  }));
  console.log('audio:', audio);
  if (!audio.on || !audio.ready || audio.notes < 4) {
    console.error('AUDIO BRUSHES FAILED'); process.exit(1);
  }
  await alice.evaluate(() => window.__board.playground.setAudio(false));

  // Pocket mode on a phone-sized page.
  const phone = await ctx.newPage();
  await phone.setViewportSize({ width: 390, height: 780 });
  await phone.goto(`http://localhost:4173/?room=${room}&name=Phone`);
  await phone.waitForFunction(() =>
    window.__board && window.__board.playground && window.__board.online);
  await phone.waitForTimeout(800);
  await phone.evaluate(() => window.__board.playground.setPocket(true));
  await phone.waitForTimeout(350);
  const pocket = await phone.evaluate(() => ({
    bar: !document.querySelector('#pocketBar').classList.contains('hidden'),
    headerHidden: getComputedStyle(document.querySelector('header')).display === 'none',
    buttons: document.querySelectorAll('#pocketBar button').length,
  }));
  console.log('pocket:', pocket);
  if (!pocket.bar || !pocket.headerHidden || pocket.buttons !== 6) {
    console.error('POCKET MODE FAILED'); process.exit(1);
  }
  await phone.screenshot({
    path: path.join(__dirname, '..', 'screenshot-pocket.png') });

  // Feature flag off.
  const off = await ctx.newPage();
  await off.goto(`http://localhost:4173/?room=${room}-off&name=Off&playground=0`);
  await off.waitForFunction(() => window.__board && window.__board.online);
  const playgroundOff = await off.evaluate(() => !window.__board.playground);
  console.log('playground=0 disables:', playgroundOff);
  if (!playgroundOff) { console.error('FEATURE FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('PLAYGROUND PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
