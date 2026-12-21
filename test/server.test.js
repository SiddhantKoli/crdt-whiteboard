'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { isValidOp, sanitizePeer, server,
  PRESENCE_COLORS, choosePresenceColor } = require('../server');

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
  // Designer brush + frame + resolved-comment ops must pass the relay,
  // or peers see orphan default rectangles instead of strokes.
  assert.equal(isValidOp({ ...good, kind: 'stroke',
    props: { brush: 'watercolor', brushSize: 22, opacity: 0.55 } }, 100), true);
  assert.equal(isValidOp({ ...good, kind: 'stroke',
    props: { brush: 'spray-can' } }, 100), false);
  assert.equal(isValidOp({ ...good, kind: 'frame',
    props: { x: 0, y: 0, w: 640, h: 400, text: 'Intro' } }, 100), true);
  assert.equal(isValidOp({ ...good, type: 'set', kind: undefined,
    props: { resolved: true } }, 100), true);
  assert.equal(isValidOp({ opId: 'op:a:3', id: 'el:a:1', type: 'points',
    points: [{ pid: 'pt:a:1', x: 1, y: 2, p: 0.8 }],
    stamp: { clock: 3, actor: 'a' } }, 100), true);
  assert.equal(isValidOp({ opId: 'op:a:3', id: 'el:a:1', type: 'points',
    points: [{ pid: 'pt:a:1', x: 1, y: 2, p: 9 }],
    stamp: { clock: 3, actor: 'a' } }, 100), false);
});

test('sanitizePeer strips markup; colour is server-assigned, not client-picked', () => {
  const peer = sanitizePeer(new URLSearchParams(
    'id=a1&name=%3Cscript%3EEvil&color=red'));
  assert.equal(peer.name, 'scriptEvil');
  assert.equal(peer.color, '#ff0fa3');
  const ok = sanitizePeer(new URLSearchParams('name=Alice&color=%23e11d48'));
  assert.equal(ok.name, 'Alice');
  assert.equal(ok.color, '#ff0fa3'); // supplied colour ignored
});

test('presence palette: pink first, blue second, then distinct colours', () => {
  assert.equal(PRESENCE_COLORS[0], '#ff0fa3');
  assert.equal(PRESENCE_COLORS[1], '#007dff');
  assert.equal(choosePresenceColor([]), '#ff0fa3');
  assert.equal(choosePresenceColor(['#ff0fa3']), '#007dff');
  assert.equal(choosePresenceColor(['#007dff']), '#ff0fa3'); // lowest free slot
  const used = new Set();
  for (let i = 0; i < 40; i += 1) {
    const color = choosePresenceColor(used);
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.equal(used.has(color), false, `duplicate colour ${color}`);
    used.add(color);
  }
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
  // Sender gets an ack, so it can drop the op from its retry queue.
  const ack = await waitFor(alice.inbox, (m) => m.type === 'op-ack');
  assert.equal(ack.opId, 'op:a:1');
  // Duplicate resend (reconnect replay) acks again, never re-relays.
  alice.ws.send(JSON.stringify({ type: 'op', op: good }));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(alice.inbox.filter((m) => m.type === 'op-ack').length, 2);
  assert.equal(bob.inbox.filter((m) => m.type === 'op').length, 1);
  // Junk op must not relay, and must be rejected explicitly (a silent
  // drop would leave the sender's replica permanently diverged).
  alice.ws.send(JSON.stringify({ type: 'op', op: { ...good, opId: 'op:a:9', kind: 'script' } }));
  const rejected = await waitFor(alice.inbox, (m) => m.type === 'op-rejected');
  assert.equal(rejected.opId, 'op:a:9');
  assert.equal(rejected.reason, 'invalid');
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

test('websocket: cursor colours by join order, stable per room', async () => {
  const room = 'colors-' + Date.now();
  const connect = (id, extra = '') => new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace('http', 'ws') +
      `/?room=${room}&id=${id}&name=${id}${extra}`);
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
  const selfColor = async (client) =>
    (await waitFor(client.inbox, (m) => m.type === 'presence-self')).peer.color;

  // First person hot pink, second electric blue — even if the second
  // tries to supply their own colour.
  const alice = await connect('alice');
  assert.equal(await selfColor(alice), '#ff0fa3');
  const bob = await connect('bob', '&color=%23ff0fa3');
  assert.equal(await selfColor(bob), '#007dff');
  // Bob's roster shows Alice already there, in pink; Alice sees Bob join blue.
  const roster = await waitFor(bob.inbox, (m) => m.type === 'presence-roster');
  assert.deepEqual(roster.peers.map((p) => [p.id, p.color]),
    [['alice', '#ff0fa3']]);
  const join = await waitFor(alice.inbox,
    (m) => m.type === 'presence-join' && m.peer.id === 'bob');
  assert.equal(join.peer.color, '#007dff');
  // Third person gets the next distinct palette colour.
  const carol = await connect('carol');
  assert.equal(await selfColor(carol), PRESENCE_COLORS[2]);
  // A second tab for Bob keeps blue and does not consume a slot.
  const bobTab = await connect('bob');
  assert.equal(await selfColor(bobTab), '#007dff');
  bobTab.ws.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(alice.inbox.some(
    (m) => m.type === 'presence-leave' && m.peer.id === 'bob'), false);
  // Alice leaves: Bob stays blue (stable), next joiner takes freed pink.
  alice.ws.close();
  await waitFor(bob.inbox, (m) => m.type === 'presence-leave' && m.peer.id === 'alice');
  const dave = await connect('dave');
  assert.equal(await selfColor(dave), '#ff0fa3');
  bob.ws.send(JSON.stringify({ type: 'presence', cursor: { x: 1, y: 2 }, selection: null }));
  const presence = await waitFor(dave.inbox,
    (m) => m.type === 'presence' && m.peer.id === 'bob');
  assert.equal(presence.peer.color, '#007dff');
  bob.ws.close(); carol.ws.close(); dave.ws.close();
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

test('websocket: oversized frame drops only that socket, server survives', async () => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/?room=big-frame&id=x&name=x');
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  const closed = new Promise((resolve) => ws.on('close', resolve));
  ws.send('x'.repeat(500000)); // > maxPayload (384KB)
  await closed;
  const res = await fetch(base + '/health');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});
