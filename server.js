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
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  }
  let file = new URL(req.url, 'http://x').pathname;
  if (file === '/') file = '/index.html';
  if (file === '/crdt.js') file = '/../src/crdt.js';
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(__dirname) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'text/plain' });
  fs.createReadStream(full).pipe(res);
});

/** room -> { ops: [], clients: Set<ws> } */
const rooms = new Map();
const DATA_DIR = path.join(__dirname, '.data');
fs.mkdirSync(DATA_DIR, { recursive: true });
function persist(name, r) {
  const file = path.join(DATA_DIR, encodeURIComponent(name) + '.json');
  fs.writeFile(file, JSON.stringify(r.ops), () => {});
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

function isValidOp(op, rawLength) {
  return !!op && typeof op.opId === 'string' && typeof op.id === 'string' &&
    ['add', 'set', 'points'].includes(op.type) && rawLength < 65536 &&
    !!op.stamp && typeof op.stamp.clock === 'number';
}
const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://x').searchParams;
  const r = room(params.get('room') || 'main');
  ws.peer = {
    id: params.get('id') || Math.random().toString(36).slice(2),
    name: params.get('name') || 'Guest',
    color: params.get('color') || '#7c3aed',
  };
  r.clients.add(ws);
  ws.send(JSON.stringify({ type: 'sync', ops: r.ops }));
  broadcast(r, ws, { type: 'presence-join', peer: ws.peer });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'op' && isValidOp(msg.op, raw.length)) {
      if (!r.ops.some((o) => o.opId === msg.op.opId)) {
        r.ops.push(msg.op); persist(params.get('room') || 'main', r);
      }
      broadcast(r, ws, { type: 'op', op: msg.op });
    } else if (msg.type === 'hello' && Array.isArray(msg.seen)) {
      const seen = new Set(msg.seen);
      ws.send(JSON.stringify({ type: 'sync',
        ops: r.ops.filter((o) => !seen.has(o.opId)) }));
    } else if (msg.type === 'presence') {
      broadcast(r, ws, { type: 'presence', peer: ws.peer, cursor: msg.cursor, selection: msg.selection });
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

module.exports = { isValidOp };
