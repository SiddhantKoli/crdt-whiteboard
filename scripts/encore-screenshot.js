'use strict';
/* Encore proof: two real clients — Bob's ops merge into Alice with a
   merge-visualizer entry and matching convergence fingerprints;
   ghosts + living strokes turn on render-only (op log unchanged);
   mood theme + DNA panel render; magic hold fires; ?encore=0
   disables the layer. Asserts state, not just pixels. */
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
  const room = 'encore-' + Date.now();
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
    window.__board && window.__board.encore && window.__board.online);
  await alice.evaluate(() => localStorage.clear());
  await alice.reload();
  await alice.waitForFunction(() =>
    window.__board && window.__board.encore && window.__board.online);

  async function draw(page, x0, y0) {
    await page.click('[data-tool="pen"]');
    await page.mouse.move(x0, y0); await page.mouse.down();
    for (let i = 0; i <= 24; i++) {
      await page.mouse.move(x0 + i * 7, y0 + Math.sin(i / 4) * 55);
    }
    await page.mouse.up();
    await page.waitForTimeout(350);
  }
  await alice.click('#emptyDraw').catch(() => {});
  await draw(alice, 420, 320);

  await bob.goto(`http://localhost:4173/?room=${room}&name=Bob`);
  await bob.waitForFunction(() =>
    window.__board && window.__board.encore && window.__board.online);
  await bob.waitForTimeout(900);
  await draw(bob, 760, 520);
  await alice.waitForTimeout(1400); // merge debounce 500ms + relay

  const merged = await alice.evaluate(() => ({
    log: window.__board.encore.mergeLog.map((m) =>
      ({ remote: m.remote, fingerprint: m.fingerprint })),
    fingerprint: window.Encore.fingerprint(window.__board.crdt.snapshot()),
    strokes: window.__board.crdt.snapshot()
      .filter((i) => i.kind === 'stroke').length,
    ops: window.__board.studio.opLogLength,
  }));
  const bobFp = await bob.evaluate(() =>
    window.Encore.fingerprint(window.__board.crdt.snapshot()));
  console.log('merged:', merged, 'bobFingerprint:', bobFp);
  if (!merged.log.length || merged.log[0].remote < 1) {
    console.error('MERGE VIZ FAILED'); process.exit(1);
  }
  if (merged.fingerprint !== bobFp || merged.strokes < 2) {
    console.error('CONVERGENCE FINGERPRINT MISMATCH'); process.exit(1);
  }

  // Ghosts + living are render-only: op log must not grow.
  const renderOnly = await alice.evaluate(async () => {
    const before = window.__board.studio.opLogLength;
    const ghosts = window.__board.encore.setGhosts(true);
    const living = window.__board.encore.setLiving(true);
    await new Promise((r) => setTimeout(r, 700));
    return { before, after: window.__board.studio.opLogLength, ghosts,
      living, ghostCount: window.__board.encore.ghostCount,
      ghostNodes: document.querySelectorAll('#ghosts .ghost').length };
  });
  console.log('renderOnly:', renderOnly);
  if (!renderOnly.ghosts || !renderOnly.living ||
      renderOnly.ghostCount < 1 || renderOnly.after !== renderOnly.before) {
    console.error('GHOSTS/LIVING FAILED'); process.exit(1);
  }

  // Mood + DNA panel.
  await alice.evaluate(() => {
    window.__board.encore.applyMood('neon');
    window.__board.encore.openDNA();
  });
  await alice.waitForTimeout(900); // let mood colour transitions settle
  const dna = await alice.evaluate(() => ({
    mood: document.body.dataset.mood,
    dark: document.body.classList.contains('dark'),
    panel: document.querySelector('#panel').textContent,
  }));
  console.log('dna panel has fingerprint:', /#[0-9a-f]{8}/.test(dna.panel),
    'mood:', dna.mood);
  if (dna.mood !== 'neon' || !dna.dark ||
      !/Drawing DNA/.test(dna.panel) || !/px drawn/.test(dna.panel)) {
    console.error('MOOD/DNA FAILED'); process.exit(1);
  }
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-encore.png') });

  // Magic hold: select tool, press and hold still >650ms.
  await alice.evaluate(() => {
    document.querySelector('#panel').classList.add('hidden');
    window.__board.encore.applyMood('paper');
  });
  await alice.click('[data-tool="select"]');
  await alice.mouse.move(600, 420);
  await alice.mouse.down();
  await alice.waitForTimeout(950);
  const magic = await alice.evaluate(() => ({
    sparks: document.querySelectorAll('#magicLayer .magic-spark').length,
    toast: document.querySelector('#toast').textContent,
  }));
  await alice.mouse.up();
  console.log('magic:', magic);
  if (!/Magic hold/.test(magic.toast)) {
    console.error('MAGIC HOLD FAILED'); process.exit(1);
  }
  await alice.screenshot({
    path: path.join(__dirname, '..', 'screenshot-magic.png') });

  // Feature flag off.
  const off = await ctx.newPage();
  await off.goto(`http://localhost:4173/?room=${room}-off&name=Off&encore=0`);
  await off.waitForFunction(() => window.__board && window.__board.online);
  const encoreOff = await off.evaluate(() => !window.__board.encore);
  console.log('encore=0 disables:', encoreOff);
  if (!encoreOff) { console.error('FEATURE FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('ENCORE PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
