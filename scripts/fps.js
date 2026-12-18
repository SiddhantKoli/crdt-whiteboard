'use strict';
/* Frame-time measurement: seed a crowded board, then drive pan / zoom /
   drag / pen through real pointer events while sampling rAF deltas.
   Reports median + p95 frame time per phase. Needs server on :4173. */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const ELEMENTS = Number(process.env.ELEMENTS || 600);

(async () => {
  const exe = fs.readdirSync(path.join(process.env.HOME, '.cache/ms-playwright'))
    .filter((d) => d.startsWith('chromium-')).sort().pop();
  const browser = await chromium.launch({
    executablePath: path.join(process.env.HOME, '.cache/ms-playwright', exe, 'chrome-linux64/chrome'),
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.error('PAGEERROR', e.message));
  const room = 'fps-' + Date.now();
  await page.goto(`http://localhost:4173/?room=${room}&name=Fps&color=%237c3aed`);
  await page.waitForFunction(() => window.__board && window.__board.online);

  await page.evaluate((n) => {
    const b = window.__board;
    const kinds = ['rect', 'ellipse', 'sticky', 'text'];
    for (let i = 0; i < n; i++) {
      const kind = kinds[i % kinds.length];
      b.emit(b.crdt.addElement(kind, {
        x: 80 + (i % 24) * 48, y: 60 + Math.floor(i / 24) * 30,
        w: 90, h: 56, text: kind === 'text' || kind === 'sticky' ? 'item ' + i : '',
        color: ['#7c3aed', '#e11d48', '#0891b2', '#16a34a'][i % 4],
        fill: '#7c3aed22', z: i,
      }));
    }
    const s = b.crdt.addElement('stroke', { color: '#e11d48', z: n + 1 });
    b.emit(s);
    b.emit(b.crdt.addPoints(s.id, Array.from({ length: 300 }, (_, i) =>
      ({ x: 100 + i * 3, y: 650 + Math.sin(i / 6) * 30, seq: i }))));
  }, ELEMENTS);
  await page.waitForTimeout(800);

  const measure = async (label, drive) => {
    await page.evaluate(() => {
      window.__frames = [];
      let last = performance.now();
      window.__sampling = true;
      const tick = (t) => {
        window.__frames.push(t - last); last = t;
        if (window.__sampling) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await drive();
    const frames = await page.evaluate(() => {
      window.__sampling = false;
      return window.__frames.slice(2);
    });
    frames.sort((a, b) => a - b);
    const med = frames[Math.floor(frames.length / 2)] || 0;
    const p95 = frames[Math.floor(frames.length * 0.95)] || 0;
    const dropped = frames.filter((f) => f > 25).length;
    console.log(`${label.padEnd(14)} frames=${frames.length} median=${med.toFixed(2)}ms ` +
      `p95=${p95.toFixed(2)}ms max=${(frames[frames.length - 1] || 0).toFixed(1)}ms ` +
      `>25ms=${dropped} (${(100 * dropped / Math.max(1, frames.length)).toFixed(1)}%)`);
    return { med, p95 };
  };

  // Drag an element across the crowded board (select tool, real pointer).
  await measure('drag', async () => {
    await page.mouse.move(140, 100);
    await page.mouse.down();
    for (let i = 0; i < 90; i++) {
      await page.mouse.move(140 + i * 9, 100 + Math.sin(i / 7) * 60);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
  });

  // Pen stroke over the board.
  await page.click('[data-tool="pen"]');
  await measure('pen', async () => {
    await page.mouse.move(120, 620);
    await page.mouse.down();
    for (let i = 0; i < 90; i++) {
      await page.mouse.move(120 + i * 11, 620 + Math.sin(i / 5) * 45);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
  });

  // Pan (shift+wheel) and zoom (menu actions drive the same transform).
  await measure('pan', async () => {
    await page.keyboard.down('Shift');
    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(i % 2 ? 40 : -40, 24);
      await page.waitForTimeout(16);
    }
    await page.keyboard.up('Shift');
  });
  await measure('zoom', async () => {
    for (let i = 0; i < 24; i++) {
      await page.evaluate(() => {
        document.querySelector('#menuBtn').click();
        [...document.querySelectorAll('.menu-item')]
          .find((b) => b.textContent === (window.__z = !window.__z) ? b.textContent === 'Zoom +' : b.textContent === 'Zoom -')?.click();
      });
      await page.waitForTimeout(50);
    }
  });

  console.log(`elements=${ELEMENTS}`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
