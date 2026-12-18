'use strict';
/* Two-client remote-cursor measurement: Bob sweeps his mouse, Alice
   samples frame times + displayed-vs-target cursor error, then we time
   how long Alice's interpolated cursor takes to settle after Bob stops. */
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
  const room = 'cursor-' + Date.now();
  const mk = async (name, color) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => console.error('PAGEERROR', name, e.message));
    await page.goto(`http://localhost:4173/?room=${room}&name=${name}&color=${encodeURIComponent(color)}`);
    await page.waitForFunction(() => window.__board && window.__board.online);
    return page;
  };
  const alice = await mk('Alice', '#7c3aed');
  const bob = await mk('Bob', '#e11d48');
  await alice.evaluate(() => {
    window.__frames = []; window.__errs = [];
    let last = performance.now();
    const tick = (t) => {
      window.__frames.push(t - last); last = t;
      const c = window.__board.cursorState()[0];
      if (c && c.target && c.display) {
        window.__errs.push(Math.hypot(c.target.x - c.display.x, c.target.y - c.display.y));
      }
      if (window.__sampling) requestAnimationFrame(tick);
    };
    window.__sampling = true;
    requestAnimationFrame(tick);
  });
  for (let i = 0; i < 120; i++) {
    await bob.mouse.move(150 + i * 8, 300 + Math.sin(i / 6) * 120);
    await bob.waitForTimeout(16);
  }
  const stopAt = Date.now();
  await alice.waitForFunction(() => {
    const c = window.__board.cursorState()[0];
    return c && c.target && c.display &&
      Math.hypot(c.target.x - c.display.x, c.target.y - c.display.y) < 2;
  }, null, { timeout: 3000 }).catch(() => {});
  const settleMs = Date.now() - stopAt;
  const { frames, errs } = await alice.evaluate(() => {
    window.__sampling = false;
    return { frames: window.__frames.slice(2), errs: window.__errs };
  });
  const stat = (a) => {
    a.sort((x, y) => x - y);
    return `median=${(a[Math.floor(a.length / 2)] || 0).toFixed(2)} p95=${(a[Math.floor(a.length * 0.95)] || 0).toFixed(2)}`;
  };
  console.log(`alice frames n=${frames.length} ${stat(frames)}ms dropped>25ms=${frames.filter((f) => f > 25).length}`);
  console.log(`cursor error px n=${errs.length} ${stat(errs)}`);
  console.log(`settle after stop: ${settleMs}ms`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
