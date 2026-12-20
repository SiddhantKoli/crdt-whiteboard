'use strict';
/* Stop-motion proof: 4 frames, bouncing ball, onion skin, playback,
   sprite-sheet + WebM export downloads. */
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
  const room = 'anim-' + Date.now();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on('console', (m) => console.log('CONSOLE', m.type(), m.text()));
  page.on('pageerror', (e) => { console.error('PAGEERROR', e.message); process.exitCode = 1; });
  await page.goto(`http://localhost:4173/?room=${room}&name=Animator`);
  await page.waitForFunction(() => window.__board && window.__board.online);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__board && window.__board.online);

  await page.evaluate(() => {
    const b = window.__board;
    const heights = [140, 300, 430, 300];
    heights.forEach((ballY, i) => {
      const x = 90 + i * 700;
      b.emit(b.crdt.addElement('frame', { x, y: 110, w: 640, h: 520,
        text: `Frame ${i + 1}`, color: '#7c3aed', z: -900 + i }));
      b.emit(b.crdt.addElement('ellipse', { x: x + 250, y: ballY, w: 130, h: 130,
        color: '#ff0fa3', fill: '#ff0fa333', z: 5 }));
      const s = b.crdt.addElement('stroke', { x: 0, y: 0, color: '#007dff',
        brush: 'brush', brushSize: 9, opacity: 0.95, z: 6 });
      b.emit(s);
      b.emit(b.crdt.addPoints(s.id, Array.from({ length: 30 }, (_, j) => ({
        x: x + 60 + j * 18, y: 570 + Math.sin(j / 4) * 12, seq: j, p: 0.7,
      }))));
    });
  });
  await page.waitForTimeout(600);
  // Select frame 3, onion skin on: frame 2/4 balls ghost through.
  await page.evaluate(() => {
    const frames = window.__board.crdt.snapshot().filter((i) => i.kind === 'frame')
      .sort((a, b) => a.x - b.x);
    window.__board.animation.setOnion(true);
    window.__board.animation.focusFrame(1);
    document.querySelectorAll('.menu-item').forEach((btn) => {
      if (btn.textContent === 'Animation') btn.click();
    });
    return frames.length;
  });
  await page.waitForTimeout(900);
  const onionNodes = await page.evaluate(() =>
    document.querySelectorAll('#onion > g').length);
  console.log('onion ghost groups:', onionNodes);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-animation.png') });

  await page.click('[data-anim="play"]');
  await page.waitForTimeout(900);
  const playing = await page.evaluate(() => window.__board.animation.playing);
  console.log('playing:', playing);
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-playback.png') });
  await page.keyboard.press('Escape');

  // Headless Chromium swallows blob downloads; capture the anchor
  // click + blob instead — that is exactly what a real browser saves.
  await page.evaluate(() => {
    window.__downloads = []; window.__blobs = new Map();
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = origCreate(blob); window.__blobs.set(url, blob); return url;
    };
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__downloads.push({ name: this.download, href: this.href });
        return;
      }
      return orig.call(this);
    };
  });
  await page.evaluate(() => document.querySelectorAll('.menu-item')
    .forEach((btn) => { if (btn.textContent === 'Animation') btn.click(); }));
  await page.click('[data-anim="sprite"]');
  await page.waitForFunction(() => window.__downloads.length >= 1, null, { timeout: 15000 });
  await page.click('[data-anim="webm"]');
  await page.waitForFunction(() => window.__downloads.length >= 2, null, { timeout: 30000 });
  const downloads = await page.evaluate(async () => {
    const out = [];
    for (const d of window.__downloads) {
      const blob = window.__blobs.get(d.href);
      out.push({ name: d.name, type: blob ? blob.type : '?', bytes: blob ? blob.size : 0 });
    }
    return out;
  });
  console.log('exports:', downloads);
  if (!downloads.some((d) => d.name.endsWith('.png') && d.bytes > 5000) ||
      !downloads.some((d) => d.name.endsWith('.webm') && d.bytes > 1000)) {
    console.error('EXPORT FAILED'); process.exit(1);
  }
  if (!playing || onionNodes < 1) { console.error('ANIMATION PROOF FAILED'); process.exit(1); }
  await browser.close();
  console.log('ANIMATION PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
