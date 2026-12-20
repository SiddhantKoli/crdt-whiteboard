'use strict';
/* Welcome proof: a brand-new visitor gets the tour, steps through it,
   opens Share and sees a real QR code (module count matches the
   encoder for the room link), flips to the watch-only QR, opens the
   daily challenge and marks it done (streak 1), and none of it
   writes a single CRDT op. ?welcome=0 disables the layer.
   Screenshots: tour, share QR, daily. Server on :4173 expected. */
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
  const room = 'welcome-' + Date.now();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => {
    console.error('PAGEERROR', e.message); process.exitCode = 1;
  });
  await page.goto(`http://localhost:4173/?room=${room}&name=Newbie`);
  await page.waitForFunction(() =>
    window.__board && window.__board.welcome && window.__board.online);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() =>
    window.__board && window.__board.welcome && window.__board.online);

  // Tour auto-shows for a first visitor; walk all four steps.
  await page.waitForFunction(() => window.__board.welcome.tourVisible);
  await page.waitForTimeout(600); // let the card settle for the shot
  const opsBefore = await page.evaluate(() => window.__board.crdt.seenOps.size);
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-tour.png') });
  const titles = [];
  for (let i = 0; i < 4; i += 1) {
    titles.push(await page.evaluate(() =>
      document.querySelector('#tourCard h3').textContent));
    await page.click('#tourCard [data-tour="next"]');
    await page.waitForTimeout(150);
  }
  const tourDone = await page.evaluate(() => ({
    visible: window.__board.welcome.tourVisible,
    seen: localStorage.getItem('crdt-whiteboard:tour-seen'),
  }));
  console.log('tour:', { titles, ...tourDone });
  if (titles.length !== 4 || tourDone.visible || !tourDone.seen) {
    console.error('TOUR FAILED'); process.exit(1);
  }

  // Share panel: QR modules match the encoder for the draw link,
  // then the watch-only toggle re-renders a different code.
  await page.click('#shareBtn');
  await page.waitForSelector('#panel .qr-code');
  const share = await page.evaluate(() => {
    const links = window.__board.welcome.links();
    const expected = window.Welcome.qrSvgPath(
      window.Qr.encode(links.draw).modules).count;
    const pathEl = document.querySelector('#panel .qr-code path');
    return {
      links,
      expected,
      drawn: (pathEl.getAttribute('d').match(/M/g) || []).length,
      urlShown: document.querySelector('.share-url').textContent,
    };
  });
  console.log('share:', share);
  if (share.drawn !== share.expected || share.urlShown !== share.links.draw) {
    console.error('SHARE QR FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-share.png') });
  await page.click('#panel [data-wl="mode-watch"]');
  await page.waitForTimeout(200);
  const watch = await page.evaluate(() => ({
    urlShown: document.querySelector('.share-url').textContent,
    mode: window.__board.welcome.state.shareMode,
  }));
  console.log('watch:', watch);
  if (!watch.urlShown.includes('spectate=1') || watch.mode !== 'watch') {
    console.error('WATCH LINK FAILED'); process.exit(1);
  }

  // Daily challenge: same prompt the engine derives, mark done.
  const daily = await page.evaluate(() => {
    const challenge = window.__board.welcome.openDaily();
    return { challenge,
      shown: document.querySelector('#panel .prompt-text').textContent };
  });
  console.log('daily:', daily);
  if (daily.shown !== daily.challenge.text) {
    console.error('DAILY FAILED'); process.exit(1);
  }
  await page.screenshot({
    path: path.join(__dirname, '..', 'screenshot-daily.png') });
  await page.click('#panel [data-wl="daily-done"]');
  await page.waitForTimeout(250);
  const streak = await page.evaluate(() =>
    document.querySelector('#panel').textContent.includes('Streak'));
  const opsAfter = await page.evaluate(() => window.__board.crdt.seenOps.size);
  console.log('streak shown:', streak, 'ops:', { opsBefore, opsAfter });
  if (!streak || opsAfter !== opsBefore) {
    console.error('DAILY DONE / OP-LOG FAILED'); process.exit(1);
  }

  // Feature flag kills the whole layer (and the tour never appears).
  const flagPage = await ctx.newPage();
  await flagPage.goto(
    `http://localhost:4173/?room=${room}-flag&name=Flag&welcome=0`);
  await flagPage.waitForFunction(() => window.__board && window.__board.online);
  await flagPage.waitForTimeout(1300);
  const flagOff = await flagPage.evaluate(() =>
    !window.__board.welcome && !document.querySelector('#tourCard'));
  console.log('flag welcome=0 disables:', flagOff);
  if (!flagOff) { console.error('FLAG FAILED'); process.exit(1); }

  await browser.close();
  console.log('WELCOME PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
