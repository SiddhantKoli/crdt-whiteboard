'use strict';
/* Two-client verification: Alice draws, Bob joins (live cursor),
   Bob goes offline and edits, Alice edits too, Bob reconnects —
   both replicas must converge to identical canonical state. */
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
  const room = 'verify-' + Date.now();
  const mk = async (name) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => console.error('PAGEERROR', name, e.message));
    page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE', name, m.text()); });
    await page.goto(`http://localhost:4173/?room=${room}&name=${name}`);
    await page.waitForFunction(() => window.__board && window.__board.online);
    return page;
  };
  // Cursor colours are server-assigned by join order: Alice first =
  // hot pink, Bob second = electric blue. Assert both directions.
  const alice = await mk('Alice');
  const bob = await mk('Bob');
  const assertColors = async (label) => {
    const [a, b] = await Promise.all([
      alice.evaluate(() => ({ me: window.__board.me.color,
        peers: window.__board.cursorState().map((p) => [p.name, p.color]) })),
      bob.evaluate(() => ({ me: window.__board.me.color,
        peers: window.__board.cursorState().map((p) => [p.name, p.color]) })),
    ]);
    const ok = a.me === '#ff0fa3' && b.me === '#007dff' &&
      a.peers.some(([n, c]) => n === 'Bob' && c === '#007dff') &&
      b.peers.some(([n, c]) => n === 'Alice' && c === '#ff0fa3');
    if (!ok) { console.error('CURSOR COLOURS WRONG', label, a, b); process.exit(1); }
    console.log(`CURSOR COLOURS (${label}): Alice #ff0fa3, Bob #007dff`);
  };
  await bob.waitForFunction(() => window.__board.cursorState().length >= 1);
  await assertColors('join');

  await alice.evaluate(() => {
    const b = window.__board;
    const r = b.crdt.addElement('rect', { x: 240, y: 150, w: 300, h: 170, color: '#7c3aed', fill: '#7c3aed22', z: 1 });
    b.emit(r);
    b.emit(b.crdt.setText(r.id, 'CRDT merge demo'));
    const e = b.crdt.addElement('ellipse', { x: 640, y: 180, w: 220, h: 150, color: '#0891b2', fill: '#0891b222', z: 2 });
    b.emit(e);
    const t = b.crdt.addElement('text', { x: 270, y: 245, text: 'offline edits merge', color: '#14161f', z: 3 });
    b.emit(t);
    const s = b.crdt.addElement('stroke', { color: '#e11d48', z: 4 });
    b.emit(s);
    b.emit(b.crdt.addPoints(s.id, Array.from({ length: 24 }, (_, i) =>
      ({ x: 260 + i * 16, y: 430 + Math.sin(i / 3) * 34, seq: i }))));
  });
  await bob.waitForFunction(() => window.__board.crdt.snapshot().length >= 4);
  await bob.mouse.move(760, 300); // presence cursor for Alice's screenshot

  // Bob offline: adds a shape + moves Alice's rect. Alice recolours it meanwhile.
  await bob.click('#offlineBtn');
  await bob.waitForFunction(() => !window.__board.online);
  await bob.evaluate(() => {
    const b = window.__board;
    const rect = b.crdt.snapshot().find((s) => s.kind === 'rect');
    b.emit(b.crdt.move(rect.id, 280, 190));
    b.emit(b.crdt.addElement('text', { x: 660, y: 420, text: 'Bob was offline', color: '#e11d48', z: 5 }));
  });
  await alice.evaluate(() => {
    const b = window.__board;
    const rect = b.crdt.snapshot().find((s) => s.kind === 'rect');
    b.emit(b.crdt.setColor(rect.id, '#16a34a'));
  });
  await bob.click('#offlineBtn'); // reconnect -> queue replays
  await bob.waitForFunction(() => window.__board.online && window.__board.queueLength === 0);
  await alice.waitForFunction(() => window.__board.crdt.snapshot().length >= 5);
  await bob.waitForFunction(() => window.__board.cursorState().length >= 1);
  await assertColors('after reconnect');
  await alice.mouse.move(430, 300); // pink cursor on Bob's screen
  await bob.mouse.move(820, 360);   // blue cursor on Alice's screen
  await alice.waitForTimeout(1200); // let cursor settle + status pill tick

  const [ca, cb] = await Promise.all([
    alice.evaluate(() => window.__board.crdt.canonical()),
    bob.evaluate(() => window.__board.crdt.canonical()),
  ]);
  if (ca !== cb) { console.error('DIVERGED'); process.exit(1); }
  console.log('CONVERGED: both replicas identical after offline merge,',
    await alice.evaluate(() => window.__board.crdt.snapshot().length), 'elements');
  await alice.screenshot({ path: path.join(__dirname, '..', 'screenshot.png') });
  // Side-by-side proof: Alice's screen (Bob's blue cursor) next to
  // Bob's screen (Alice's pink cursor).
  const [shotA, shotB] = await Promise.all([alice.screenshot(), bob.screenshot()]);
  const proof = await browser.newPage({ viewport: { width: 1600, height: 560 } });
  await proof.setContent(`<body style="margin:0;font-family:system-ui;background:#111">
    <div style="display:flex">
      <figure style="margin:0;width:50%">
        <img style="width:100%;display:block" src="data:image/png;base64,${shotA.toString('base64')}">
        <figcaption style="color:#fff;padding:10px 14px;font-size:15px">
          Alice joined 1st — <b style="color:#ff0fa3">hot pink #ff0fa3</b> · sees Bob's blue cursor</figcaption>
      </figure>
      <figure style="margin:0;width:50%">
        <img style="width:100%;display:block" src="data:image/png;base64,${shotB.toString('base64')}">
        <figcaption style="color:#fff;padding:10px 14px;font-size:15px">
          Bob joined 2nd — <b style="color:#007dff">electric blue #007dff</b> · sees Alice's pink cursor</figcaption>
      </figure>
    </div></body>`);
  await proof.screenshot({
    path: path.join(__dirname, '..', 'screenshot-cursor-colors.png') });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
