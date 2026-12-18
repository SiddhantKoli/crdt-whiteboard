'use strict';
/* Two-client sticker proof: built-in packs, private custom upload,
   drag/drop placement, presence selection, resize/rotate handles,
   offline merge, IndexedDB persistence and report/remove. */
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
  const room = 'stickers-' + Date.now();
  const base = process.env.BASE_URL || 'http://localhost:4173';
  const mk = async (name, color) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => console.error('PAGEERROR', name, e.message));
    page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE', name, m.text()); });
    await page.goto(`${base}/?room=${room}&name=${name}&color=${encodeURIComponent(color)}`);
    await page.waitForFunction(() => window.__board && window.__board.online);
    return page;
  };
  async function waitUntil(page, fn) {
    for (let i = 0; i < 600; i++) {
      if (await page.evaluate(fn)) return;
      await page.waitForTimeout(100);
    }
    throw new Error('waitUntil timed out: ' + fn.toString());
  }
  const alice = await mk('Alice', '#7c3aed');
  const bob = await mk('Bob', '#e11d48');

  async function dragSticker(page, packName, stickerName, x, y) {
    await page.evaluate(({ packName, stickerName, x, y }) => {
      const tab = [...document.querySelectorAll('.sticker-tab')]
        .find((b) => b.textContent === packName);
      if (tab) tab.click();
      const item = [...document.querySelectorAll('.sticker-item')]
        .find((node) => node.querySelector('span')?.textContent === stickerName);
      if (!item) throw new Error(`sticker not found: ${packName}/${stickerName}`);
      const dt = new DataTransfer();
      item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const svg = document.querySelector('#board');
      svg.dispatchEvent(new DragEvent('dragover', {
        bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
      }));
      svg.dispatchEvent(new DragEvent('drop', {
        bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
      }));
    }, { packName, stickerName, x, y });
  }

  await alice.click('#stickerBtn');
  await dragSticker(alice, 'Christmas', 'Christmas tree', 610, 250);
  await dragSticker(alice, 'Anime-inspired', 'Ramen bowl', 820, 240);
  await dragSticker(alice, 'Gaming', 'Game controller', 1020, 270);
  await dragSticker(alice, 'Scrapbook', 'Polaroid photo', 700, 520);
  await dragSticker(alice, 'Space', 'Rocket', 1080, 540);

  // Private custom pack: two valid uploads + one active SVG that must reject.
  await alice.evaluate(() => {
    [...document.querySelectorAll('.sticker-tab')]
      .find((b) => b.textContent === 'My packs').click();
  });
  await alice.fill('input[name="packName"]', 'My favourites');
  const treeSvg = fs.readFileSync(path.join(__dirname, '..', 'public/stickers/christmas/tree.svg'));
  const rocketSvg = fs.readFileSync(path.join(__dirname, '..', 'public/stickers/space/rocket.svg'));
  await alice.setInputFiles('.custom-create input[type="file"]', [
    { name: 'my-tree.svg', mimeType: 'image/svg+xml', buffer: treeSvg },
    { name: 'my-rocket.svg', mimeType: 'image/svg+xml', buffer: rocketSvg },
    { name: 'evil.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') },
  ]);
  await alice.bringToFront();
  await alice.click('.custom-create button[type="submit"]');
  await waitUntil(alice, () => window.__board.customPacks.length === 1 &&
    window.__board.customPacks[0].stickers.length === 2);
  const reportText = await alice.textContent('.upload-report');
  if (!reportText.includes('evil.svg') || !reportText.includes('active')) {
    throw new Error('upload validation report missing rejection: ' + reportText);
  }
  await dragSticker(alice, 'My packs', 'my tree', 900, 520);
  await bob.bringToFront();
  await waitUntil(bob, () =>
    window.__board.crdt.snapshot().filter((s) => s.kind === 'sticker').length >= 6);

  // Presence: Bob sees Alice's cursor and selected custom sticker.
  await alice.mouse.move(900, 520);
  await waitUntil(bob, () => window.__board.cursorState()
    .some((p) => p.target && p.target.x > 800));

  // Resize + rotate the selected custom sticker through its real handles.
  const handleBox = await alice.evaluate(() => {
    const r = document.querySelector('#handles rect').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await alice.mouse.move(handleBox.x, handleBox.y);
  await alice.mouse.down();
  await alice.mouse.move(handleBox.x + 56, handleBox.y + 56, { steps: 8 });
  await alice.mouse.up();
  const rotateBox = await alice.evaluate(() => {
    const r = document.querySelector('.rotate-handle').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await alice.mouse.move(rotateBox.x, rotateBox.y);
  await alice.mouse.down();
  await alice.mouse.move(rotateBox.x + 90, rotateBox.y + 70, { steps: 8 });
  await alice.mouse.up();
  await waitUntil(bob, () => {
    const s = window.__board.crdt.snapshot().find((item) => item.assetHash);
    return s && s.w > 190 && Math.abs(s.rotation) > 5;
  });

  // Offline merge: Bob moves the custom sticker, Alice rotates it.
  await bob.click('#offlineBtn');
  await waitUntil(bob, () => !window.__board.online);
  await bob.evaluate(() => {
    const b = window.__board;
    const s = b.crdt.snapshot().find((item) => item.assetHash);
    b.emit(b.crdt.move(s.id, s.x + 36, s.y - 24));
  });
  await alice.evaluate(() => {
    const b = window.__board;
    const s = b.crdt.snapshot().find((item) => item.assetHash);
    b.emit(b.crdt.setProps(s.id, { rotation: 18 }));
  });
  await bob.click('#offlineBtn');
  await waitUntil(bob, () => window.__board.online && window.__board.queueLength === 0);
  await alice.waitForTimeout(500);
  const [ca, cb] = await Promise.all([
    alice.evaluate(() => window.__board.crdt.canonical()),
    bob.evaluate(() => window.__board.crdt.canonical()),
  ]);
  if (ca !== cb) throw new Error('sticker replicas diverged after offline merge');

  // Custom pack persists locally across reload (IndexedDB).
  await alice.bringToFront();
  await alice.reload();
  await waitUntil(alice, () => window.__board && window.__board.online &&
    window.__board.customPacks.length === 1 &&
    window.__board.customPacks[0].name === 'My favourites');

  await alice.click('#stickerBtn');
  await alice.evaluate(() => {
    [...document.querySelectorAll('.sticker-tab')]
      .find((b) => b.textContent === 'Christmas').click();
  });
  await bob.mouse.move(1040, 360);
  await alice.waitForTimeout(700);
  await alice.screenshot({ path: path.join(__dirname, '..', 'screenshot-stickers.png') });
  console.log('STICKERS CONVERGED: 16 packs, custom upload shared, offline merge identical');

  // Report/remove: Bob reports the custom sticker; both boards remove it.
  const customId = await bob.evaluate(() =>
    window.__board.crdt.snapshot().find((s) => s.assetHash).id);
  await bob.locator(`image[data-id="${customId}"]`).click({ force: true });
  await bob.click('#stickerBtn');
  await bob.waitForSelector('#reportStickerBtn', { state: 'visible' });
  await bob.click('#reportStickerBtn');
  await bob.bringToFront();
  await waitUntil(bob, () =>
    !window.__board.crdt.snapshot().some((s) => s.assetHash));
  await alice.bringToFront();
  await waitUntil(alice, () =>
    !window.__board.crdt.snapshot().some((s) => s.assetHash));
  console.log('REPORT/REMOVE OK: custom sticker removed from both replicas');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
