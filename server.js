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
const crypto = require('crypto');
const { LIMITS: CUSTOM_LIMITS, isValidAssetData } = require('./public/custom-stickers');
const Studio = require('./public/studio');

const PORT = process.env.PORT || 4173;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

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
  const pathname = new URL(req.url, 'http://x').pathname;
  if (pathname === '/moderation/policy' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
    return res.end(JSON.stringify({
      customPacks: 'private-by-default',
      publicSharing: 'disabled-for-unreviewed-uploads',
      limits: CUSTOM_LIMITS,
      reportEndpoint: '/moderation/report',
    }));
  }
  if (pathname === '/moderation/report' && req.method === 'POST') {
    return handleModerationReport(req, res);
  }
  let file = pathname;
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

/** room -> { ops: [], clients: Set<ws>, presenceColors, presenceConnections } */
const rooms = new Map();

/* Presence colours are assigned by the server, per room, in join order:
   the first person is always hot pink and the second electric blue —
   the two logo cursors. Later joiners get the next distinct palette
   colour; beyond the palette we generate hues by golden-angle steps so
   colours stay distinct no matter how many people join. A colour is
   held for as long as that peer id is present in the room (duplicate
   tabs / reconnects of the same id keep it), and freed only when their
   last connection leaves, so nobody's cursor changes colour mid-room
   and two people never share one. */
const PRESENCE_COLORS = [
  '#ff0fa3', // 1st person — hot pink
  '#007dff', // 2nd person — electric blue
  '#00a651', '#f59e0b', '#7c3aed', '#00a3a3',
  '#e11d48', '#65a30d', '#9333ea', '#0ea5e9',
  '#b45309', '#15803d',
];
function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0]
    : h < 180 ? [0, c, x] : h < 240 ? [0, x, c]
    : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b]
    .map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0'))
    .join('');
}
function choosePresenceColor(usedColors) {
  const used = new Set([...usedColors].map((c) => String(c).toLowerCase()));
  for (const color of PRESENCE_COLORS) {
    if (!used.has(color)) return color;
  }
  for (let i = 0; ; i += 1) {
    const color = hslToHex((140 + i * 137.508) % 360, 0.75, 0.45);
    if (!used.has(color)) return color;
  }
}
const DATA_DIR = path.join(__dirname, '.data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const BLOCKLIST_FILE = path.join(DATA_DIR, 'moderation-blocklist.json');
const REPORTS_FILE = path.join(DATA_DIR, 'moderation-reports.json');
function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
const blockedAssetHashes = new Set(loadJson(BLOCKLIST_FILE, []));
const moderationReports = loadJson(REPORTS_FILE, []);
function saveJsonAtomic(file, value) {
  const tmp = file + '.tmp';
  fs.writeFile(tmp, JSON.stringify(value), (err) => {
    if (!err) fs.rename(tmp, file, () => {});
  });
}
const reportBuckets = new Map();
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
  if (!rooms.has(name)) {
    rooms.set(name, {
      ops: loadRoom(name), clients: new Set(),
      presenceColors: new Map(),      // peerId -> assigned colour
      presenceConnections: new Map(), // peerId -> open connection count
    });
  }
  return rooms.get(name);
}

const PROP_KEYS = new Set(['x', 'y', 'w', 'h', 'x2', 'y2', 'text', 'color', 'fill',
  'z', 'rotation', 'opacity', 'strokeWidth', 'fontSize', 'locked', 'deleted',
  'stickerId', 'packId', 'alt', 'assetData', 'assetHash',
  'brush', 'brushSize', 'resolved', 'layerId', 'blend', 'visible']);
const CATALOG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function isValidProps(props) {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
  for (const [k, v] of Object.entries(props)) {
    if (!PROP_KEYS.has(k)) return false;
    if (typeof v === 'number' && !Number.isFinite(v)) return false;
    if (k !== 'assetData' && typeof v === 'string' && v.length > 2000) return false;
    if (!['number', 'string', 'boolean'].includes(typeof v)) return false;
    // Stickers reference the bundled catalog by id only. Rejecting URLs and
    // paths here prevents a peer from making other clients fetch arbitrary
    // remote artwork through a sticker op.
    if ((k === 'stickerId' || k === 'packId') &&
        (typeof v !== 'string' || v.length > 80 || !CATALOG_ID.test(v))) return false;
    if (k === 'brush' && !['pencil','pen','marker','brush','crayon','watercolor'].includes(v)) return false;
    if (k === 'blend' && !Studio.BLEND_MODES.includes(v)) return false;
    if (k === 'layerId' && (typeof v !== 'string' || v.length > 128)) return false;
    if (k === 'visible' && typeof v !== 'boolean') return false;
    if (k === 'alt' && (typeof v !== 'string' || v.length > 120)) return false;
    if (k === 'assetData' && !isValidAssetData(v)) return false;
    if (k === 'assetHash' && (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v))) return false;
  }
  return true;
}
function isValidOp(op, rawLength) {
  if (!op) return false;
  const hasAsset = !!(op.props && op.props.assetData);
  if (rawLength >= (hasAsset ? CUSTOM_LIMITS.maxAssetDataChars + 65536 : 65536)) return false;
  if (typeof op.opId !== 'string' || op.opId.length > 128) return false;
  if (typeof op.id !== 'string' || op.id.length > 128) return false;
  if (!['add', 'set', 'points'].includes(op.type)) return false;
  if (!op.stamp || !Number.isFinite(op.stamp.clock) ||
      typeof op.stamp.actor !== 'string' || op.stamp.actor.length > 64) return false;
  if (op.type === 'points') {
    return Array.isArray(op.points) && op.points.length <= 500 &&
      op.points.every((pt) => pt && typeof pt.pid === 'string' &&
        Number.isFinite(pt.x) && Number.isFinite(pt.y) &&
        (pt.p == null || (Number.isFinite(pt.p) && pt.p >= 0 && pt.p <= 1)));
  }
  if (op.kind && !['rect', 'ellipse', 'line', 'arrow', 'text', 'sticky', 'comment', 'stroke', 'sticker', 'frame', 'layer']
    .includes(op.kind)) return false;
  if (!isValidProps(op.props)) return false;
  if (op.props && op.props.assetData) {
    if (op.kind !== 'sticker' || !op.props.assetHash) return false;
    if (blockedAssetHashes.has(op.props.assetHash)) return false;
    const base64 = op.props.assetData.slice(op.props.assetData.indexOf(',') + 1);
    const digest = crypto.createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
    if (digest !== op.props.assetHash) return false;
  }
  return true;
}
function sanitizePeer(params) {
  const clean = (v, max) => String(v || '').replace(/[<>&"']/g, '').slice(0, max);
  return {
    id: clean(params.get('id'), 64) || Math.random().toString(36).slice(2),
    name: clean(params.get('name'), 40) || 'Guest',
    // Colour is server-assigned per room (see PRESENCE_COLORS); any
    // client-supplied colour is ignored so join order decides it.
    color: PRESENCE_COLORS[0],
  };
}
const MAX_OPS_PER_ROOM = 50000;
const wss = new WebSocketServer({ server, maxPayload: CUSTOM_LIMITS.maxAssetDataChars + 65536 });
// An oversized frame (or any socket error) must kill only that socket,
// never the whole server and every room in it.
wss.on('error', () => {});
wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://x').searchParams;
  const roomName = String(params.get('room') || 'main').slice(0, 80);
  const r = room(roomName);
  ws.peer = sanitizePeer(params);
  // Stable per-room colour: reuse this peer id's colour if they are
  // already present (second tab / reconnect), otherwise take the
  // lowest free slot — pink first, then blue, then the palette.
  if (!r.presenceColors.has(ws.peer.id)) {
    r.presenceColors.set(ws.peer.id,
      choosePresenceColor(r.presenceColors.values()));
  }
  ws.peer.color = r.presenceColors.get(ws.peer.id);
  r.presenceConnections.set(ws.peer.id,
    (r.presenceConnections.get(ws.peer.id) || 0) + 1);
  ws.bucket = { tokens: 240, last: Date.now() }; // op rate limit
  ws.presenceAt = 0;
  r.clients.add(ws);
  ws.on('error', () => { try { ws.terminate(); } catch (e) {} });
  ws.send(JSON.stringify({ type: 'sync', ops: r.ops }));
  // Tell the joiner their own assigned colour, and who is already here
  // (with their colours) — previously a joiner only learned about
  // existing peers when those peers next moved their cursor.
  ws.send(JSON.stringify({ type: 'presence-self', peer: ws.peer }));
  const roster = new Map();
  for (const c of r.clients) {
    if (c !== ws && c.peer.id !== ws.peer.id) roster.set(c.peer.id, c.peer);
  }
  ws.send(JSON.stringify({ type: 'presence-roster', peers: [...roster.values()] }));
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
      const cost = msg.op && msg.op.props && msg.op.props.assetData ? 30 : 1;
      if (ws.bucket.tokens < cost) {
        // Never drop silently: the sender already applied this op
        // locally, so a silent drop permanently diverges replicas.
        // Reject explicitly so the client requeues and retries.
        if (msg.op && typeof msg.op.opId === 'string') {
          ws.send(JSON.stringify({ type: 'op-rejected',
            opId: msg.op.opId, reason: 'rate-limit' }));
        }
        return;
      }
      ws.bucket.tokens -= cost;
    }
    if (msg.type === 'op' && isValidOp(msg.op, raw.length)) {
      if (r.ops.some((o) => o.opId === msg.op.opId)) {
        ws.send(JSON.stringify({ type: 'op-ack', opId: msg.op.opId }));
      } else if (r.ops.length >= MAX_OPS_PER_ROOM) {
        ws.send(JSON.stringify({ type: 'op-rejected',
          opId: msg.op.opId, reason: 'room-full' }));
      } else {
        r.ops.push(msg.op); persist(roomName, r);
        broadcast(r, ws, { type: 'op', op: msg.op });
        ws.send(JSON.stringify({ type: 'op-ack', opId: msg.op.opId }));
      }
    } else if (msg.type === 'op') {
      if (msg.op && typeof msg.op.opId === 'string') {
        ws.send(JSON.stringify({ type: 'op-rejected',
          opId: msg.op.opId, reason: 'invalid' }));
      }
    } else if (msg.type === 'hello' && Array.isArray(msg.seen) && msg.seen.length <= 100000) {
      const seen = new Set(msg.seen);
      ws.send(JSON.stringify({ type: 'sync',
        ops: r.ops.filter((o) => !seen.has(o.opId)) }));
    } else if (msg.type === 'reaction' && Studio.isValidReaction(msg)) {
      // Ephemeral joy: validated emoji + finite position, rate-limited
      // with presence so a script cannot flood the room with bursts.
      const now = Date.now();
      if (now - (ws.reactionAt || 0) < 120) return;
      ws.reactionAt = now;
      broadcast(r, ws, { type: 'reaction', emoji: msg.emoji,
        at: { x: msg.at.x, y: msg.at.y }, peer: ws.peer });
    } else if (msg.type === 'presence') {
      const c = msg.cursor;
      const cursor = c && Number.isFinite(c.x) && Number.isFinite(c.y)
        ? { x: c.x, y: c.y } : null;
      const vp = msg.viewport;
      const viewport = vp && [vp.panX, vp.panY, vp.zoom].every(Number.isFinite)
        ? { panX: vp.panX, panY: vp.panY,
            zoom: Math.max(0.1, Math.min(4, vp.zoom)),
            presenting: !!vp.presenting } : null;
      broadcast(r, ws, { type: 'presence', peer: ws.peer, cursor, viewport,
        selection: typeof msg.selection === 'string' ? msg.selection.slice(0, 128) : null });
    }
  });
  ws.on('close', () => {
    r.clients.delete(ws);
    const remaining = (r.presenceConnections.get(ws.peer.id) || 1) - 1;
    if (remaining > 0) {
      // Same person still present in another tab: keep their colour
      // reserved and don't tell the room they left.
      r.presenceConnections.set(ws.peer.id, remaining);
      return;
    }
    r.presenceConnections.delete(ws.peer.id);
    r.presenceColors.delete(ws.peer.id); // slot frees for the next joiner
    broadcast(r, ws, { type: 'presence-leave', peer: ws.peer });
  });
});

async function notifyModerationHook(report) {
  const url = process.env.MODERATION_WEBHOOK_URL;
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Metadata only: the hook never receives the uploaded image bytes.
      body: JSON.stringify({ type: 'sticker-report', ...report }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch { return false; }
}
function handleModerationReport(req, res) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const bucket = reportBuckets.get(ip) || { tokens: 10, last: now };
  bucket.tokens = Math.min(10, bucket.tokens + (now - bucket.last) / 60000 * 10);
  bucket.last = now;
  if (bucket.tokens < 1) {
    reportBuckets.set(ip, bucket);
    res.writeHead(429, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
    return res.end(JSON.stringify({ ok: false, error: 'rate-limited' }));
  }
  bucket.tokens -= 1;
  reportBuckets.set(ip, bucket);
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 16384) req.destroy();
  });
  req.on('end', async () => {
    let msg; try { msg = JSON.parse(body); } catch { msg = null; }
    const reasons = ['copyright', 'abuse', 'sexual-content', 'violence', 'spam', 'other'];
    if (!msg || !/^[a-f0-9]{64}$/.test(msg.assetHash || '') || !reasons.includes(msg.reason)) {
      res.writeHead(400, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      return res.end(JSON.stringify({ ok: false, error: 'invalid-report' }));
    }
    const report = {
      id: crypto.randomUUID(),
      assetHash: msg.assetHash,
      reason: msg.reason,
      room: String(msg.room || '').slice(0, 80),
      elementId: String(msg.elementId || '').slice(0, 128),
      createdAt: new Date().toISOString(),
      status: 'removed-pending-review',
    };
    moderationReports.push(report);
    if (moderationReports.length > 5000) moderationReports.splice(0, moderationReports.length - 5000);
    blockedAssetHashes.add(report.assetHash);
    saveJsonAtomic(REPORTS_FILE, moderationReports);
    saveJsonAtomic(BLOCKLIST_FILE, [...blockedAssetHashes]);
    const r = rooms.get(report.room);
    if (r) broadcast(r, null, { type: 'moderation-remove', assetHash: report.assetHash });
    const hookDelivered = await notifyModerationHook(report);
    res.writeHead(202, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
    res.end(JSON.stringify({ ok: true, status: report.status, hookDelivered }));
  });
}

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
module.exports = { isValidOp, sanitizePeer, server, rooms, blockedAssetHashes, Studio,
  PRESENCE_COLORS, choosePresenceColor };
