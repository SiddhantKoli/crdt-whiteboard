'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { isValidOp, sanitizePeer, server } = require('../server');

const good = {
  opId: 'op:a:1', id: 'el:a:1', type: 'add', kind: 'rect',
  props: { x: 10, y: 20, deleted: false },
  stamp: { clock: 1, actor: 'a' },
};

test('isValidOp accepts well-formed ops, rejects junk', () => {
  assert.equal(isValidOp(good, 100), true);
  assert.equal(isValidOp(null, 10), false);
  assert.equal(isValidOp({ ...good, type: 'drop-table' }, 100), false);
  assert.equal(isValidOp({ ...good, stamp: null }, 100), false);
  assert.equal(isValidOp(good, 999999), false);
  assert.equal(isValidOp({ ...good, kind: 'script' }, 100), false);
  assert.equal(isValidOp({ ...good, props: { x: Infinity } }, 100), false);
  assert.equal(isValidOp({ ...good, props: { onclick: 'x' } }, 100), false);
  assert.equal(isValidOp({ ...good, props: { text: 'x'.repeat(3000) } }, 100), false);
  assert.equal(isValidOp({ opId: 'op:a:2', id: 'el:a:1', type: 'points',
    points: [{ pid: 'pt:a:1', x: 1, y: 2 }], stamp: { clock: 2, actor: 'a' } }, 100), true);
  assert.equal(isValidOp({ opId: 'op:a:2', id: 'el:a:1', type: 'points',
    points: [{ pid: 'pt:a:1', x: NaN, y: 2 }], stamp: { clock: 2, actor: 'a' } }, 100), false);
});

test('sanitizePeer strips markup and validates colour', () => {
  const peer = sanitizePeer(new URLSearchParams(
    'id=a1&name=%3Cscript%3EEvil&color=red'));
  assert.equal(peer.name, 'scriptEvil');
  assert.equal(peer.color, '#7c3aed');
  const ok = sanitizePeer(new URLSearchParams('name=Alice&color=%23e11d48'));
  assert.equal(ok.name, 'Alice');
  assert.equal(ok.color, '#e11d48');
});

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health endpoint and security headers', async () => {
  const res = await fetch(base + '/health');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  const page = await fetch(base + '/');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
});

test('static path traversal is refused', async () => {
  const res = await fetch(base + '/../server.js');
  assert.notEqual(res.status, 200);
  const res2 = await fetch(base + '/%2e%2e/package.json');
  assert.notEqual(res2.status, 200);
});

test('websocket: op relay, sync replay, presence sanitised', async () => {
  const room = 'test-' + Date.now();
  const connect = (name) => new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace('http', 'ws') +
      `/?room=${room}&id=${name}&name=${name}&color=%237c3aed`);
    const inbox = [];
    ws.on('message', (raw) => inbox.push(JSON.parse(raw)));
    ws.on('open', () => resolve({ ws, inbox }));
    ws.on('error', reject);
  });
  const waitFor = async (inbox, pred) => {
    for (let i = 0; i < 100; i++) {
      const hit = inbox.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('timed out waiting for message');
  };
  const alice = await connect('alice');
  const bob = await connect('bob');
  await waitFor(alice.inbox, (m) => m.type === 'presence-join');
  alice.ws.send(JSON.stringify({ type: 'op', op: good }));
  const relayed = await waitFor(bob.inbox, (m) => m.type === 'op');
  assert.equal(relayed.op.opId, 'op:a:1');
  // Junk op must not relay.
  alice.ws.send(JSON.stringify({ type: 'op', op: { ...good, opId: 'op:a:9', kind: 'script' } }));
  alice.ws.send(JSON.stringify({ type: 'presence', cursor: { x: 'x', y: 1 }, selection: 42 }));
  const presence = await waitFor(bob.inbox, (m) => m.type === 'presence');
  assert.equal(presence.cursor, null);
  assert.equal(presence.selection, null);
  assert.equal(bob.inbox.filter((m) => m.type === 'op').length, 1);
  // Late joiner replays the op log.
  const carol = await connect('carol');
  const sync = await waitFor(carol.inbox, (m) => m.type === 'sync');
  assert.equal(sync.ops.length, 1);
  alice.ws.close(); bob.ws.close(); carol.ws.close();
});

test('sticker ops accept catalog ids and reject artwork URLs', () => {
  const sticker = { ...good, kind: 'sticker', props: {
    x: 1, y: 2, w: 160, h: 160, rotation: 12,
    stickerId: 'space-rocket', packId: 'space', alt: 'Rocket sticker',
  } };
  assert.equal(isValidOp(sticker, 300), true);
  assert.equal(isValidOp({ ...sticker, props: {
    ...sticker.props, stickerId: 'https://example.com/tracker.svg',
  } }, 300), false);
  assert.equal(isValidOp({ ...sticker, props: {
    ...sticker.props, packId: '../space',
  } }, 300), false);
});

test('moderation policy disables public unreviewed sharing; report removes by hash', async () => {
  const policy = await (await fetch(base + '/moderation/policy')).json();
  assert.equal(policy.customPacks, 'private-by-default');
  assert.equal(policy.publicSharing, 'disabled-for-unreviewed-uploads');
  const bad = await fetch(base + '/moderation/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetHash: 'nope', reason: 'copyright' }),
  });
  assert.equal(bad.status, 400);
  const hash = 'a'.repeat(64);
  const res = await fetch(base + '/moderation/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetHash: hash, reason: 'copyright', room: 'test-room', elementId: 'el:x:1' }),
  });
  assert.equal(res.status, 202);
  assert.equal((await res.json()).status, 'removed-pending-review');
});
