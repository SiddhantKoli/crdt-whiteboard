'use strict';
/* Designer-brush proof: seed one stroke per brush with pressure ramps,
   frames + template, open the dock, present, screenshot desktop+mobile. */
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
  const room = 'brushes-' + Date.now();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => { console.error('PAGEERROR', e.message); process.exitCode = 1; });
  page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE', m.text()); });
  await page.goto(`http://localhost:4173/?room=${room}&name=Siddhant`);
  await page.waitForFunction(() => window.__board && window.__board.online);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__board && window.__board.online);

  await page.evaluate(() => {
    const b = window.__board;
    const brushes = [
      ['pencil', '#14161f', 3, 0.85], ['pen', '#7c3aed', 5, 1],
      ['marker', '#f59e0b', 20, 0.5], ['brush', '#ff0fa3', 13, 0.95],
      ['crayon', '#16a34a', 10, 0.85], ['watercolor', '#007dff', 24, 0.55],
    ];
    brushes.forEach(([brush, color, size, opacity], row) => {
      const y = 170 + row * 92;
      const label = b.crdt.addElement('text', { x: 150, y: y + 8, text: brush, color: '#14161f', fontSize: 20, z: 2 });
      b.emit(label);
      const s = b.crdt.addElement('stroke', { x: 0, y: 0, color, brush, brushSize: size, opacity, z: 3 });
      b.emit(s);
      b.emit(b.crdt.addPoints(s.id, Array.from({ length: 42 }, (_, i) => ({
        x: 330 + i * 17, y: y + Math.sin(i / 4.6) * 26, seq: i,
        p: 0.15 + Math.sin((i / 41) * Math.PI) * 0.85,
      }))));
    });
    const f = b.crdt.addElement('frame', { x: 110, y: 95, w: 1120, h: 640,
      text: 'Designer brushes', color: '#7c3aed', z: -900 });
    b.emit(f);
    const c = b.crdt.addElement('comment', { x: 1090, y: 140, text: 'pressure taper!', color: '#e11d48', z: 9 });
    b.emit(c);
  });
  await page.waitForTimeout(700);
  // Open draw tool -> dock visible; pick watercolor.
  await page.click('[data-tool="pen"]');
  await page.click('[data-brush="watercolor"]');
  await page.waitForTimeout(400);
  const dockVisible = await page.evaluate(() =>
    !document.querySelector('#brushDock').classList.contains('hidden'));
  const strokeCount = await page.evaluate(() =>
    window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length);
  console.log('dock visible:', dockVisible, '| brush strokes:', strokeCount);
  if (!dockVisible || strokeCount !== 6) { console.error('BRUSH PROOF FAILED'); process.exit(1); }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-brushes.png') });

  // Draw a real mouse stroke with the brush tool, then erase it.
  await page.mouse.move(420, 800); await page.mouse.down();
  for (let i = 0; i <= 20; i++) await page.mouse.move(420 + i * 22, 800 + Math.sin(i / 3) * 22);
  await page.mouse.up();
  await page.waitForTimeout(400);
  const afterDraw = await page.evaluate(() =>
    window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length);
  await page.click('#eraserBtn');
  await page.mouse.click(640, 800);
  await page.waitForTimeout(400);
  const afterErase = await page.evaluate(() =>
    window.__board.crdt.snapshot().filter((i) => i.kind === 'stroke').length);
  console.log('mouse draw -> strokes:', afterDraw, '| eraser -> strokes:', afterErase);
  if (afterDraw !== 7 || afterErase !== 6) { console.error('DRAW/ERASE FAILED'); process.exit(1); }

  // Presenter fits the frame.
  await page.keyboard.press('v');
  await page.evaluate(() => {
    document.querySelectorAll('.menu-item').forEach((btn) => {
      if (btn.textContent === 'Present frames') btn.click();
    });
  });
  await page.waitForTimeout(900);
  const presenting = await page.evaluate(() => ({
    bar: !document.querySelector('#presentBar').classList.contains('hidden'),
    label: document.querySelector('#presentLabel').textContent,
  }));
  console.log('presenter:', presenting);
  if (!presenting.bar) { console.error('PRESENTER FAILED'); process.exit(1); }
  await page.screenshot({ path: path.join(__dirname, '..', 'screenshot-presenter.png') });
  await page.keyboard.press('Escape');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 760 }, hasTouch: true });
  await mobile.goto(`http://localhost:4173/?room=${room}&name=Mobile`);
  await mobile.waitForFunction(() => window.__board && window.__board.online);
  await mobile.waitForTimeout(600);
  await mobile.tap('[data-tool="pen"]');
  await mobile.waitForTimeout(400);
  console.log('mobile kinds:', await mobile.evaluate(() =>
    window.__board.crdt.snapshot().map((i) => i.kind + '@' + Math.round(i.x) + ',' + Math.round(i.y)).join(' ')));
  console.log('mobile element at 60,80:', await mobile.evaluate(() => {
    const e = document.elementFromPoint(60, 80);
    return e ? e.tagName + '#' + e.id + '.' + e.className + ' ' + e.outerHTML.slice(0, 200) : 'none';
  }));
  await mobile.screenshot({ path: path.join(__dirname, '..', 'screenshot-brushes-mobile.png') });
  await browser.close();
  console.log('BRUSH PROOF OK');
})().catch((e) => { console.error(e); process.exit(1); });
