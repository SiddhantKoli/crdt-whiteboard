'use strict';
/* WOW proof: draw, time-travel scrub + branch into a seeded new room,
   Telephone Pictionary through to the reveal, highlight-reel download.
   Asserts state, not just pixels. */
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
  const room = 'wow-' + Date.now();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.error('PAGEERROR', e.message); process.exitCode = 1; });
  await page.goto(`http://localhost:4173/?room=${room}&name=Siddhant`);
  await page.waitForFunction(() => window.__board && window.__board.wow && window.__board.online);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__board && window.__board.wow && window.__board.online);
  await page.click('#emptyDraw');
  await page.click('[data-tool="pen"]');
  for (const [x0, y0] of [[500, 300], [700, 500]]) {
    await page.mouse.move(x0, y0); await page.mouse.down();
    for (let i = 0; i <= 24; i++) {
      await page.mouse.move(x0 + i * 7, y0 + Math.sin(i / 4) * 55);
    }
    await page.mouse.up();
  }
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => ({
    strokes: window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length,
    ops: window.__board.studio.opLogLength,
  }));
  console.log('drawn:', before);
  if (before.strokes !== 2 || before.ops < 4) { console.error('DRAW FAILED'); process.exit(1); }

  // A1: scrub to ~half, branch, new room seeds from that moment.
  await page.evaluate(() => window.__board.studio.openTimelapse());
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const bar = document.querySelector('#timelapseBar');
    bar.querySelector('[data-tl="play"]').click(); // pause
    const scrub = bar.querySelector('[data-tl="scrub"]');
    scrub.value = 50; scrub.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-timetravel.png') });
  const [branchPage] = await Promise.all([
    ctx.waitForEvent('page'),
    page.evaluate(() => window.__board.wow.branchFromHere()),
  ]);
  await branchPage.waitForFunction(() => window.__board && window.__board.online);
  await branchPage.waitForTimeout(1800);
  const branchInfo = await branchPage.evaluate(() => ({
    room: new URLSearchParams(location.search).get('room'),
    elements: window.__board.crdt.snapshot().length,
    strokes: window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length,
  }));
  console.log('branch:', branchInfo);
  if (!/branch/.test(branchInfo.room) || branchInfo.strokes < 1) {
    console.error('BRANCH FAILED'); process.exit(1);
  }
  await branchPage.screenshot({ path: path.join(__dirname, '..', 'screenshot-branch.png') });
  await branchPage.close();
  await page.evaluate(() => window.__board.studio.closeTimelapse());

  // C1: pictionary lobby -> draw -> guess -> draw -> guess -> reveal.
  await page.evaluate(() => window.__board.wow.openPictionary());
  await page.waitForTimeout(300);
  await page.fill('#picPlayers', 'Siddhant\nMeera\nKabir\nZoya');
  await page.click('[data-pic="start"]');
  await page.waitForTimeout(700);
  const turn1 = await page.evaluate(() => document.querySelector('#panel h3').textContent);
  console.log('pictionary turn1:', turn1);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-pictionary.png') });
  await page.click('[data-pic="done"]'); // draw done
  await page.waitForTimeout(400);
  await page.fill('#picGuess', 'a dancing robot');
  await page.click('[data-pic="done"]'); // guess
  await page.waitForTimeout(400);
  await page.click('[data-pic="done"]'); // draw the guess
  await page.waitForTimeout(400);
  await page.fill('#picGuess', 'a robot dancing');
  await page.click('[data-pic="done"]'); // final guess -> reveal
  await page.waitForTimeout(600);
  const reveal = await page.evaluate(() => document.querySelector('#panel').textContent);
  console.log('reveal has chain:', /Started as/.test(reveal), /guessed/.test(reveal));
  if (!/The reveal/.test(reveal)) { console.error('PICTIONARY FAILED'); process.exit(1); }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-pictionary-reveal.png') });

  // D1: highlight reel records and downloads a real WebM.
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.evaluate(() => window.__board.wow.exportHighlightReel()),
  ]);
  const file = await download.path();
  const size = fs.statSync(file).size;
  console.log('highlight reel bytes:', size, download.suggestedFilename());
  if (size < 10000) { console.error('HIGHLIGHT FAILED'); process.exit(1); }
  fs.copyFileSync(file, path.join(__dirname, '..', 'highlight-reel-proof.webm'));

  await browser.close();
  console.log('WOW PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
