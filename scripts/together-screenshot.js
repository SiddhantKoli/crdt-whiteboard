'use strict';
/* Together proof: two real clients — jam prompt matches across
   clients and its bar shows, portals teleport the selected sticker
   as one CRDT move Bob converges to, spectator mode blocks drawing
   (op log frozen) and hides tools, remix records lineage + seeds a
   new room, haptics toggle truly disables patterns, ?together=0
   disables the layer. Screenshots: jam, portal, spectator. */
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
  const room = 'together-' + Date.now();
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
    window.__board && window.__board.together && window.__board.online);
  await alice.evaluate(() => localStorage.clear());
  await alice.reload();
  await alice.waitForFunction(() =>
    window.__board && window.__board.together && window.__board.online);
  await bob.goto(`http://localhost:4173/?room=${room}&name=Bob`);
  await bob.waitForFunction(() =>
    window.__board && window.__board.together && window.__board.online);

  // Seed: a sticker near where the pink portal will open + a stroke.
  const stickerId = await alice.evaluate(() => {
    const pack = window.STICKER_PACKS[0];
    const op = window.__board.placeSticker(
      { ...pack.stickers[0], packId: pack.id }, { x: 430, y: 450 });
    return op.id;
  });
  await alice.click('#emptyDraw').catch(() => {});
  await alice.waitForTimeout(500);

  // Jam: both clients starting now agree on the prompt; bar visible.
  const jamA = await alice.evaluate(() => window.__board.together.startJam(90));
  const jamB = await bob.evaluate(() => window.__board.together.startJam(90));
  const jamBar = await alice.evaluate(() => ({
    visible: !document.querySelector('#jamBar').classList.contains('hidden'),
    text: document.querySelector('#jamBar').textContent,
  }));
  console.log('jam:', { jamA, jamB, jamBar });
  if (jamA !== jamB || !jamBar.visible || !jamBar.text.includes(jamA)) {
    console.error('JAM FAILED'); process.exit(1);
  }
  await alice.click('[data-tool="pen"]');
  await alice.mouse.move(500, 620); await alice.mouse.down();
  for (let i = 0; i <= 20; i++) {
    await alice.mouse.move(500 + i * 16, 620 - Math.sin(i / 4) * 90);
  }
  await alice.mouse.up();
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-jam.png') });
  const jamScore = await alice.evaluate(() =>
    window.__board.together.stopJam(true));
  await bob.evaluate(() => window.__board.together.stopJam(false));
  console.log('jamScore:', jamScore);
  if (!jamScore || jamScore.added < 1) {
    console.error('JAM SCORE FAILED'); process.exit(1);
  }

  // Portals: teleport the sticker pink -> blue; Bob converges.
  const before = await alice.evaluate((id) => {
    const item = window.__board.crdt.snapshot().find((i) => i.id === id);
    return { x: item.x, y: item.y };
  }, stickerId);
  await alice.evaluate(() => window.__board.together.placePortals());
  await alice.click('[data-tool="select"]');
  const box = await alice.evaluate((id) => {
    const r = document.querySelector(`[data-id="${id}"]`)
      .getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, stickerId);
  await alice.mouse.click(box.x, box.y);
  await alice.waitForTimeout(200);
  const plan = await alice.evaluate(() =>
    window.__board.together.teleportSelected());
  await alice.waitForTimeout(700);
  const after = await bob.evaluate((id) => {
    const item = window.__board.crdt.snapshot().find((i) => i.id === id);
    return item ? { x: item.x, y: item.y } : null;
  }, stickerId);
  const portalRings = await alice.evaluate(() =>
    document.querySelectorAll('#portals .portal').length);
  console.log('portal:', { before, plan, after, portalRings });
  if (!plan || portalRings !== 2 || !after ||
      after.x !== plan.x || after.y !== plan.y ||
      Math.abs(after.x - before.x) < 200) {
    console.error('PORTAL FAILED'); process.exit(1);
  }
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-portal.png') });

  // Spectator: tools hidden, drawing attempt writes nothing.
  const opsBefore = await bob.evaluate(() =>
    window.__board.crdt.seenOps.size);
  await bob.evaluate(() => window.__board.together.setSpectator(true));
  await bob.mouse.move(600, 500); await bob.mouse.down();
  for (let i = 0; i <= 10; i++) await bob.mouse.move(600 + i * 20, 500 + i * 6);
  await bob.mouse.up();
  await bob.waitForTimeout(400);
  const spectate = await bob.evaluate(() => ({
    spectating: window.__board.together.state.spectating,
    toolbarHidden: getComputedStyle(document.querySelector('#toolbar'))
      .display === 'none',
    barVisible: !document.querySelector('#spectateBar')
      .classList.contains('hidden'),
    ops: window.__board.crdt.seenOps.size,
  }));
  console.log('spectator:', { opsBefore, ...spectate });
  if (!spectate.spectating || !spectate.toolbarHidden ||
      !spectate.barVisible || spectate.ops !== opsBefore) {
    console.error('SPECTATOR FAILED'); process.exit(1);
  }
  await bob.screenshot({
    path: path.join(__dirname, '..', 'screenshot-spectator.png') });
  await bob.evaluate(() => window.__board.together.setSpectator(false));

  // Remix: new room seeded in localStorage, lineage recorded.
  const remix = await alice.evaluate(() => {
    window.open = () => null; // proof must not spawn tabs
    const result = window.__board.together.remixBoard();
    return {
      ...result,
      seedSaved: !!localStorage.getItem(
        'crdt-whiteboard:branch-seed:' + result.newRoom),
      lineage: window.__board.together.lineage,
      watchLink: window.__board.together.spectatorLink(),
    };
  });
  console.log('remix:', remix);
  if (!remix.newRoom.includes('-remix-') || !remix.seedSaved ||
      !remix.lineage.some((r) => r.child === remix.newRoom) ||
      !remix.watchLink.includes('spectate=1')) {
    console.error('REMIX FAILED'); process.exit(1);
  }

  // Haptics: off means no pattern at all.
  const haptics = await alice.evaluate(() => {
    window.__board.together.setHaptics(false);
    const off = window.__board.together.tgHaptic('teleport');
    window.__board.together.setHaptics(true);
    const on = window.__board.together.tgHaptic('teleport');
    return { off, on };
  });
  console.log('haptics:', haptics);
  if (haptics.off !== null || !Array.isArray(haptics.on)) {
    console.error('HAPTICS FAILED'); process.exit(1);
  }

  // Feature flag kills the whole layer.
  const flagPage = await ctx.newPage();
  await flagPage.goto(
    `http://localhost:4173/?room=${room}-flag&name=Flag&together=0`);
  await flagPage.waitForFunction(() => window.__board && window.__board.online);
  const flagOff = await flagPage.evaluate(() => !window.__board.together);
  console.log('flag together=0 disables:', flagOff);
  if (!flagOff) { console.error('FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('TOGETHER PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
