'use strict';
/**
 * Sync server: deliberately dumb. It keeps an op log per room and relays
 * ops + presence between clients. All merge logic lives in the CRDT on
 * each client, so the server never resolves conflicts — convergence is
 * a property of the data type, not of the server. New/reconnecting
 * clients receive the full op log and replay it (idempotent apply).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 4173;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml' };

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self' ws: wss:; base-uri 'self'",
};
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  }
  let file = new URL(req.url, 'http://x').pathname;
  if (file === '/') file = '/index.html';
  if (file === '/crdt.js') file = '/../src/crdt.js';
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(__dirname) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404); return res.end('not found');
  }
  const ext = path.extname(full);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'text/plain',
    // HTML must revalidate so deploys land; assets are small and unfingerprinted.
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    ...SECURITY_HEADERS,
  });
  fs.createReadStream(full).pipe(res);
});

/** room -> { ops: [], clients: Set<ws> } */
const rooms = new Map();
const DATA_DIR = path.join(__dirname, '.data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const persistTimers = new Map();
function persist(name, r) {
  // Debounce + write-temp-then-rename: a crash mid-write must not
  // truncate the room's op log.
  clearTimeout(persistTimers.get(name));
  persistTimers.set(name, setTimeout(() => {
    const file = path.join(DATA_DIR, encodeURIComponent(name) + '.json');
    const tmp = file + '.tmp';
    fs.writeFile(tmp, JSON.stringify(r.ops), (err) => {
      if (!err) fs.rename(tmp, file, () => {});
    });
  }, 400));
}
function loadRoom(name) {
  try {
    const file = path.join(DATA_DIR, encodeURIComponent(name) + '.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return []; }
}
function room(name) {
  if (!rooms.has(name)) rooms.set(name, { ops: loadRoom(name), clients: new Set() });
  return rooms.get(name);
}

const PROP_KEYS = new Set(['x', 'y', 'w', 'h', 'x2', 'y2', 'text', 'color', 'fill',
  'z', 'rotation', 'opacity', 'strokeWidth', 'fontSize', 'locked', 'deleted',
  'stickerId', 'packId', 'alt']);
const CATALOG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function isValidProps(props) {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
  for (const [k, v] of Object.entries(props)) {
    if (!PROP_KEYS.has(k)) return false;
    if (typeof v === 'number' && !Number.isFinite(v)) return false;
    if (typeof v === 'string' && v.length > 2000) return false;
    if (!['number', 'string', 'boolean'].includes(typeof v)) return false;
    // Stickers reference the bundled catalog by id only. Rejecting URLs and
    // paths here prevents a peer from making other clients fetch arbitrary
    // remote artwork through a sticker op.
    if ((k === 'stickerId' || k === 'packId') &&
        (typeof v !== 'string' || v.length > 80 || !CATALOG_ID.test(v))) return false;
    if (k === 'alt' && (typeof v !== 'string' || v.length > 120)) return false;
  }
  return true;
}
function isValidOp(op, rawLength) {
  if (!op || rawLength >= 65536) return false;
  if (typeof op.opId !== 'string' || op.opId.length > 128) return false;
  if (typeof op.id !== 'string' || op.id.length > 128) return false;
  if (!['add', 'set', 'points'].includes(op.type)) return false;
  if (!op.stamp || !Number.isFinite(op.stamp.clock) ||
      typeof op.stamp.actor !== 'string' || op.stamp.actor.length > 64) return false;
  if (op.type === 'points') {
    return Array.isArray(op.points) && op.points.length <= 500 &&
      op.points.every((pt) => pt && typeof pt.pid === 'string' &&
        Number.isFinite(pt.x) && Number.isFinite(pt.y));
  }
  if (op.kind && !['rect', 'ellipse', 'line', 'arrow', 'text', 'sticky', 'comment', 'stroke', 'sticker']
    .includes(op.kind)) return false;
  return isValidProps(op.props);
}
function sanitizePeer(params) {
  const clean = (v, max) => String(v || '').replace(/[<>&"']/g, '').slice(0, max);
  const color = params.get('color') || '';
  return {
    id: clean(params.get('id'), 64) || Math.random().toString(36).slice(2),
    name: clean(params.get('name'), 40) || 'Guest',
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : '#7c3aed',
  };
}
const MAX_OPS_PER_ROOM = 50000;
const wss = new WebSocketServer({ server, maxPayload: 65536 });
wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://x').searchParams;
  const roomName = String(params.get('room') || 'main').slice(0, 80);
  const r = room(roomName);
  ws.peer = sanitizePeer(params);
  ws.bucket = { tokens: 240, last: Date.now() }; // op rate limit
  ws.presenceAt = 0;
  r.clients.add(ws);
  ws.send(JSON.stringify({ type: 'sync', ops: r.ops }));
  broadcast(r, ws, { type: 'presence-join', peer: ws.peer });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'presence') {
      const now = Date.now();
      if (now - ws.presenceAt < 8) return; // cap presence at ~120/sec/client
      ws.presenceAt = now;
    }
    if (msg.type === 'op') {
      const now = Date.now();
      ws.bucket.tokens = Math.min(240, ws.bucket.tokens + (now - ws.bucket.last) / 1000 * 90);
      ws.bucket.last = now;
      if (ws.bucket.tokens < 1) return;
      ws.bucket.tokens -= 1;
    }
    if (msg.type === 'op' && isValidOp(msg.op, raw.length)) {
      if (!r.ops.some((o) => o.opId === msg.op.opId)) {
        if (r.ops.length < MAX_OPS_PER_ROOM) { r.ops.push(msg.op); persist(roomName, r); }
      }
      broadcast(r, ws, { type: 'op', op: msg.op });
    } else if (msg.type === 'hello' && Array.isArray(msg.seen) && msg.seen.length <= 100000) {
      const seen = new Set(msg.seen);
      ws.send(JSON.stringify({ type: 'sync',
        ops: r.ops.filter((o) => !seen.has(o.opId)) }));
    } else if (msg.type === 'presence') {
      const c = msg.cursor;
      const cursor = c && Number.isFinite(c.x) && Number.isFinite(c.y)
        ? { x: c.x, y: c.y } : null;
      broadcast(r, ws, { type: 'presence', peer: ws.peer, cursor,
        selection: typeof msg.selection === 'string' ? msg.selection.slice(0, 128) : null });
    }
  });
  ws.on('close', () => {
    r.clients.delete(ws);
    broadcast(r, ws, { type: 'presence-leave', peer: ws.peer });
  });
});

function broadcast(r, except, msg) {
  const data = JSON.stringify(msg);
  for (const c of r.clients) if (c !== except && c.readyState === 1) c.send(data);
}

if (require.main === module) server.listen(PORT, () => console.log(`crdt-whiteboard http://localhost:${PORT}`));

setInterval(() => {
  for (const r of rooms.values()) for (const c of r.clients) {
    if (c.readyState === 1) c.ping();
  }
}, 30000).unref();

if (require.main === module) {
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
}
module.exports = { isValidOp, sanitizePeer, server, rooms };
