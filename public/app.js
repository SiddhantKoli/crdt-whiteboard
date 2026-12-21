'use strict';
/* Client: local CRDT replica + WebSocket relay + presence.
   Offline = socket closed on purpose; ops queue locally and replay on
   reconnect. Because apply() is idempotent/commutative, replay order
   vs. peers' ops does not matter — replicas converge. */

const params = new URLSearchParams(location.search);
const NAMES = ['Aarav', 'Meera', 'Kabir', 'Zoya', 'Dev', 'Ira'];
const me = {
  id: params.get('id') || Math.random().toString(36).slice(2, 9),
  name: params.get('name') || NAMES[Math.floor(Math.random() * NAMES.length)],
  // Cursor colour is assigned by the server per room in join order:
  // first person hot pink, second electric blue, then a distinct
  // palette. Pink is only the placeholder until 'presence-self' lands.
  color: '#ff0fa3',
};
const room = params.get('room') || 'main';
const crdt = new WhiteboardCRDT(me.id);

let ws = null, online = false, tool = 'select', ink = '#7c3aed', manualOffline = false;
let reconnectAttempt = 0, reconnectTimer = null, retryTimer = null;
/* Offline/unacked ops persist across refresh. Before this, going
   offline, drawing, then refreshing restored the board locally but
   the queued ops were gone — peers never received those strokes. */
const QUEUE_KEY = 'crdt-whiteboard:queue:' + room;
let queue = [];
try {
  const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  if (Array.isArray(saved)) {
    queue = saved.filter((op) => op && typeof op.opId === 'string');
  }
} catch (e) {}
const unacked = new Map(); // opId -> op sent, awaiting server ack
queue.forEach((op) => crdt.apply(op));
function persistQueue() {
  try {
    const byId = new Map();
    for (const op of [...unacked.values(), ...queue]) byId.set(op.opId, op);
    localStorage.setItem(QUEUE_KEY, JSON.stringify([...byId.values()]));
  } catch (e) {}
}
function enqueue(op, front = false) {
  if (!op || queue.some((q) => q.opId === op.opId) || unacked.has(op.opId)) return;
  if (front) queue.unshift(op); else queue.push(op);
  persistQueue(); renderStatus();
}
function flushQueue() {
  if (!online || !ws || ws.readyState !== 1 || !queue.length) return;
  const pending = queue; queue = [];
  pending.forEach((op) => sendOp(op));
  persistQueue(); renderStatus();
}
let selected = null, drag = null, peers = new Map();
const BUILTIN_STICKERS = new Map((window.STICKER_PACKS || [])
  .flatMap((pack) => pack.stickers.map((sticker) => [sticker.id, sticker])));
let customPacks = [];
let activeStickerPack = 'christmas';
const stickerChoices = new Map();
const blockedAssetHashes = new Set(JSON.parse(
  localStorage.getItem('crdt-whiteboard:blocked-stickers') || '[]'));

const $ = (s) => document.querySelector(s);
/* Peer names/colours and element text come from other clients — never
   interpolate them into innerHTML unescaped. */
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#ff0fa3');
// Dark board: near-black ink would vanish, so display it light. The
// stored CRDT colour is untouched — this is render-only.
function displayColor(c) {
  const col = safeColor(c);
  if (!document.body.classList.contains('dark')) return col;
  const n = parseInt(col.slice(1), 16);
  const lum = 0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255);
  return lum < 45 ? '#fafafa' : col;
}
const svg = $('#board'), shapesG = $('#shapes'), cursorsG = $('#cursors');
const SVGNS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

/* ---------- networking ---------- */
function connect() {
  clearTimeout(reconnectTimer);
  renderStatus('connecting');
  // Render (and any HTTPS host) requires wss:// — ws:// is blocked as
  // mixed content, which would silently kill sync in production.
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/?room=${encodeURIComponent(room)}&id=${encodeURIComponent(me.id)}` +
    `&name=${encodeURIComponent(me.name)}`);
  ws.onopen = () => {
    online = true; reconnectAttempt = 0; renderStatus();
    // Server already sends full sync on connect; hello only trims it.
    // Cap it: seenOps on a big board exceeds maxPayload and the frame
    // would get this socket dropped (full sync dedupes anyway).
    if (crdt.seenOps.size <= 2000) {
      ws.send(JSON.stringify({ type: 'hello', seen: [...crdt.seenOps] }));
    }
    flushQueue();
    renderStatus();
  };
  ws.onclose = () => {
    online = false;
    // Sent-but-unacked ops may never have reached the server: requeue
    // them (server dedupes by opId if they did arrive).
    const lost = [...unacked.values()]; unacked.clear();
    lost.reverse().forEach((op) => enqueue(op, true));
    persistQueue(); renderStatus();
    if (!manualOffline) {
      // Exponential backoff with jitter: a restarting Render dyno should
      // not get hammered by every open tab at the same instant.
      const delay = Math.min(15000, 600 * 2 ** reconnectAttempt) + Math.random() * 400;
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(connect, delay);
    }
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'sync') { msg.ops.forEach((op) => crdt.apply(op)); render(); }
    else if (msg.type === 'op') { crdt.apply(msg.op); render(); }
    else if (msg.type === 'op-ack') {
      if (unacked.delete(msg.opId)) persistQueue();
    }
    else if (msg.type === 'op-rejected') {
      const op = unacked.get(msg.opId);
      unacked.delete(msg.opId);
      if (op && msg.reason === 'rate-limit') {
        enqueue(op, true);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(flushQueue, 1100);
      } else {
        persistQueue();
        if (op) toast('An edit could not sync (' + msg.reason + ')');
      }
    }
    else if (msg.type === 'moderation-remove') {
      blockedAssetHashes.add(msg.assetHash);
      localStorage.setItem('crdt-whiteboard:blocked-stickers',
        JSON.stringify([...blockedAssetHashes]));
      snapshot().filter((item) => item.assetHash === msg.assetHash)
        .forEach((item) => emit(crdt.deleteElement(item.id)));
      toast('A reported sticker was removed from this room');
      render();
    }
    else if (msg.type === 'reaction') { if (typeof showReaction === 'function') showReaction(msg.emoji, msg.at, msg.peer); }
    else if (msg.type === 'presence-self') {
      // Server-assigned identity for this room (colour by join order).
      me.color = safeColor(msg.peer.color);
      renderPeers();
    }
    else if (msg.type === 'presence-roster') {
      for (const peer of msg.peers || []) {
        if (peer.id === me.id) continue;
        peers.set(peer.id, { ...(peers.get(peer.id) || {}), ...peer });
      }
      renderPeers(); renderCursors();
    }
    else if (msg.type === 'presence-join') {
      if (msg.peer.id !== me.id) {
        peers.set(msg.peer.id, { ...(peers.get(msg.peer.id) || {}), ...msg.peer });
        renderPeers(); renderCursors();
      }
    }
    else if (msg.type === 'presence-leave') {
      peers.delete(msg.peer.id); renderPeers(); renderCursors();
      if (typeof followId !== 'undefined' && followId === msg.peer.id) {
        followId = null;
        document.querySelectorAll('.menu-item').forEach((b) => {
          if (b.textContent === 'Stop following') b.textContent = 'Follow presenter';
        });
        toast('Presenter left — stopped following');
      }
    }
    else if (msg.type === 'presence') {
      if (msg.peer.id === me.id) return;
      const prev = peers.get(msg.peer.id) || {};
      const now = performance.now();
      let vx = prev.vx || 0, vy = prev.vy || 0;
      if (msg.cursor && prev.cursor && prev.recvAt) {
        const dt = Math.max(1, now - prev.recvAt);
        // Clamp velocity so a teleport (tab refocus) doesn't fling the cursor.
        vx = Math.max(-3, Math.min(3, (msg.cursor.x - prev.cursor.x) / dt));
        vy = Math.max(-3, Math.min(3, (msg.cursor.y - prev.cursor.y) / dt));
      }
      peers.set(msg.peer.id, { ...prev, ...msg.peer, cursor: msg.cursor,
        selection: msg.selection, viewport: msg.viewport || prev.viewport,
        seenAt: Date.now(), recvAt: now, vx, vy,
        display: prev.display || (msg.cursor ? { ...msg.cursor } : null) });
      renderPeers(); renderCursors();
      if (typeof followId !== 'undefined' && followId === msg.peer.id && msg.viewport) {
        applyRemoteViewport(msg.viewport);
      }
    }
  };
}
function sendOp(op) {
  if (online && ws && ws.readyState === 1) {
    unacked.set(op.opId, op); persistQueue();
    ws.send(JSON.stringify({ type: 'op', op }));
  } else enqueue(op);
}
function emit(op) { render(); sendOp(op); }
/* Dragging fires pointermove ~60-120x/sec; broadcasting an op for each
   floods the relay and every peer's render loop. Throttle drag ops to
   ~30/sec and always flush the final position on pointerup, so the
   resting state is exact. Local replica already applied the op inside
   the CRDT call, so local feedback stays at full frame rate. */
let lastDragEmit = 0, pendingDragOps = [], dragTimer = null;
function emitDrag(op) {
  render();
  const now = performance.now();
  if (now - lastDragEmit >= 33 && pendingDragOps.length === 0) {
    lastDragEmit = now; sendOp(op); return;
  }
  // Queue, never overwrite: symmetry emits one points op per mirrored
  // copy in the same tick, and dropping any of them loses stroke
  // points on peers permanently. Throttling delays ops, never drops.
  pendingDragOps.push(op);
  clearTimeout(dragTimer);
  dragTimer = setTimeout(flushDrag, 34);
}
function flushDrag() {
  clearTimeout(dragTimer);
  if (pendingDragOps.length) {
    lastDragEmit = performance.now();
    const ops = pendingDragOps; pendingDragOps = [];
    ops.forEach(sendOp);
  }
}

function currentViewport() {
  return { panX: typeof panX !== 'undefined' ? panX : 0,
    panY: typeof panY !== 'undefined' ? panY : 0,
    zoom: typeof zoom !== 'undefined' ? zoom : 1,
    presenting: typeof presenting !== 'undefined' && presenting };
}
function sendPresence(cursor = null) {
  if (online && ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'presence', cursor, selection: selected,
      viewport: currentViewport() }));
  }
}
$('#offlineBtn').onclick = () => {
  if (!manualOffline) {
    manualOffline = true; clearTimeout(reconnectTimer);
    if (ws) ws.close();
    online = false; renderStatus();
    $('#offlineBtn').textContent = 'Reconnect';
    $('#offlineBtn').setAttribute('aria-pressed', 'true');
  } else {
    manualOffline = false; reconnectAttempt = 0; connect();
    $('#offlineBtn').textContent = 'Go offline';
    $('#offlineBtn').setAttribute('aria-pressed', 'false');
  }
};
function renderStatus(state) {
  const pill = $('#status');
  if (state === 'connecting' && !online) {
    pill.textContent = manualOffline ? 'offline — edits queue locally' : 'connecting…';
    pill.className = 'pill ' + (manualOffline ? 'offline' : 'connecting');
  } else {
    pill.textContent = online ? 'live' : 'offline — edits queue locally';
    pill.className = 'pill ' + (online ? 'online' : 'offline');
  }
  const q = $('#queue');
  q.classList.toggle('hidden', queue.length === 0);
  q.textContent = `${queue.length} op${queue.length === 1 ? '' : 's'} queued — will merge on reconnect`;
}
function renderPeers() {
  const all = [{ ...me, self: true }, ...peers.values()];
  $('#peers').innerHTML = all.map((p) =>
    `<div class="avatar" style="background:${safeColor(p.color)}" title="${escapeHtml(p.name)}${p.self ? ' (you)' : ''}">${escapeHtml((p.name || '?')[0])}</div>`).join('');
}

/* ---------- rendering ---------- */
/* Ops can arrive in bursts (sync replay, a peer dragging). Coalesce all
   renders into one animation frame and cache the snapshot so pointer
   handlers don't re-sort the whole board on every mousemove. */
let renderQueued = false, snapshotCache = null, boardDirty = true;
let replaySnapshot = null;
function snapshot() {
  if (replaySnapshot) return replaySnapshot;
  if (!snapshotCache) snapshotCache = crdt.snapshot();
  return snapshotCache;
}
function getEl(id) { return snapshot().find((i) => i.id === id); }
function render() {
  snapshotCache = null; boardDirty = true;
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderBoard(); });
}
// Word-wrap SVG text into tspans (SVG <text> never wraps on its own,
// so long notes used to spill hundreds of px outside the sticky).
function wrapLines(text, maxChars) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = []; let line = '';
  for (const w of words) {
    const chunks = w.length > maxChars
      ? w.match(new RegExp('.{1,' + maxChars + '}', 'g')) : [w];
    for (const chunk of chunks) {
      if (line && (line + ' ' + chunk).length > maxChars) { lines.push(line); line = chunk; }
      else line = line ? line + ' ' + chunk : chunk;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}
function appendWrapped(t, text, x, maxChars, lineHeight) {
  wrapLines(text, maxChars).forEach((ln, i) => {
    const ts = el('tspan', { x, dy: i === 0 ? 0 : lineHeight });
    ts.textContent = ln; t.appendChild(ts);
  });
}
function buildNode(s) {
    let node;
    const common = { class: 'shape' + (s.id === selected ? ' selected' : ''), 'data-id': s.id };
    if (s.kind === 'rect') {
      node = el('rect', { ...common, x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
        rx: 14, fill: s.fill, stroke: displayColor(s.color), 'stroke-width': s.strokeWidth });
    } else if (s.kind === 'ellipse') {
      node = el('ellipse', { ...common, cx: s.x + s.w / 2, cy: s.y + s.h / 2,
        rx: Math.abs(s.w) / 2, ry: Math.abs(s.h) / 2, fill: s.fill, stroke: displayColor(s.color), 'stroke-width': 3 });
    } else if (s.kind === 'line') {
      node = el('line', { ...common, x1: s.x, y1: s.y, x2: s.x2, y2: s.y2,
        stroke: displayColor(s.color), 'stroke-width': 3, 'stroke-linecap': 'round' });
    } else if (s.kind === 'text') {
      node = el('text', { ...common, x: s.x, y: s.y, fill: displayColor(s.color),
        'font-size': s.fontSize, 'font-weight': 700 });
      appendWrapped(node, s.text || 'Text', s.x,
        Math.max(8, Math.floor((Math.abs(s.w) || 260) / (s.fontSize * 0.55))),
        s.fontSize * 1.25);
    } else if (s.kind === 'sticky') {
      const g = el('g', common);
      g.appendChild(el('rect', { x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
        rx: 6, fill: '#fde68a', stroke: '#f59e0b', 'stroke-width': 2 }));
      const t = el('text', { x: s.x + 14, y: s.y + 34, fill: '#78350f',
        'font-size': 18, 'font-weight': 700 });
      appendWrapped(t, s.text || 'Note', s.x + 14,
        Math.max(6, Math.floor((Math.abs(s.w) - 28) / 10)), 23);
      g.appendChild(t); node = g;
    } else if (s.kind === 'arrow') {
      const g = el('g', common);
      g.appendChild(el('line', { x1: s.x, y1: s.y, x2: s.x2, y2: s.y2,
        stroke: displayColor(s.color), 'stroke-width': s.strokeWidth, 'stroke-linecap': 'round' }));
      const ang = Math.atan2(s.y2 - s.y, s.x2 - s.x);
      const hx = s.x2 - 14 * Math.cos(ang - 0.42), hy = s.y2 - 14 * Math.sin(ang - 0.42);
      const hx2 = s.x2 - 14 * Math.cos(ang + 0.42), hy2 = s.y2 - 14 * Math.sin(ang + 0.42);
      g.appendChild(el('path', { d: `M${s.x2},${s.y2} L${hx},${hy} L${hx2},${hy2} Z`, fill: s.color }));
      node = g;
    } else if (s.kind === 'comment') {
      const g = el('g', common);
      g.appendChild(el('circle', { cx: s.x, cy: s.y, r: 15, fill: s.color, stroke: '#fff', 'stroke-width': 2.5 }));
      const t = el('text', { x: s.x - 6, y: s.y + 6, fill: '#fff', 'font-size': 15, 'font-weight': 800 });
      t.textContent = s.resolved ? '✓' : '!'; g.appendChild(t);
      const label = el('text', { x: s.x + 20, y: s.y + 5, fill: s.resolved ? '#71717a' : displayColor('#14161f'), 'font-size': 15, 'font-weight': 600, 'text-decoration': s.resolved ? 'line-through' : 'none' });
      appendWrapped(label, s.text || '', s.x + 20, 34, 19); g.appendChild(label); node = g;
    } else if (s.kind === 'sticker') {
      const builtin = BUILTIN_STICKERS.get(s.stickerId);
      const src = s.assetData || (builtin && builtin.src);
      if (src && !blockedAssetHashes.has(s.assetHash)) {
        node = el('image', { ...common, class: 'shape sticker-shape' + (s.id === selected ? ' selected' : ''),
          x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
          href: src, preserveAspectRatio: 'xMidYMid meet', draggable: 'false' });
        const title = el('title'); title.textContent = s.alt || s.text || 'Sticker';
        node.appendChild(title);
      } else {
        const g = el('g', common);
        g.appendChild(el('rect', { x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
          rx: 16, fill: '#fef2f2', stroke: '#dc2626', 'stroke-width': 2, 'stroke-dasharray': '7 7' }));
        const t = el('text', { x: s.x + Math.abs(s.w)/2, y: s.y + Math.abs(s.h)/2,
          'text-anchor': 'middle', fill: '#991b1b', 'font-size': 15, 'font-weight': 700 });
        t.textContent = blockedAssetHashes.has(s.assetHash) ? 'Removed' : 'Missing sticker';
        g.appendChild(t); node = g;
      }
    } else if (s.kind === 'frame') {
      const g = el('g', common);
      g.appendChild(el('rect', { x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
        rx: 18, fill: '#ffffff', 'fill-opacity': 0.35, stroke: s.color,
        'stroke-width': 2, 'stroke-dasharray': '10 7' }));
      const label = s.text || 'Frame';
      g.appendChild(el('rect', { x: s.x, y: s.y - 30, width: label.length * 8.6 + 26,
        height: 26, rx: 8, fill: s.color }));
      const t = el('text', { x: s.x + 13, y: s.y - 12, fill: '#fff', class: 'frame-label' });
      t.textContent = label; g.appendChild(t); node = g;
    } else if (s.kind === 'stroke') {
      // Designer brush: filled variable-width outline layers rebuilt
      // deterministically from CRDT points + pressure (see brushes.js).
      const g = el('g', common);
      const pts = (s.points || []).map((pt) => ({ ...pt, x: pt.x + s.x, y: pt.y + s.y }));
      const brush = BrushEngine.getBrush(s.brush);
      g.style.mixBlendMode = document.body.classList.contains('dark') ? 'normal' : ((s._blend && s._blend !== 'normal') ? s._blend : brush.blend);
      for (const layer of BrushEngine.strokeLayers(pts, s.brush, s.brushSize || brush.defaultSize)) {
        g.appendChild(el('path', layer.kind === 'fill'
          ? { d: layer.d, fill: displayColor(s.color), opacity: layer.opacity * s.opacity }
          : { d: layer.d, fill: 'none', stroke: displayColor(s.color),
              'stroke-width': layer.width, 'stroke-dasharray': layer.dash || 'none',
              'stroke-linecap': 'round', opacity: layer.opacity * s.opacity }));
      }
      node = g;
    }
    if (node) {
      if (node.tagName === 'g') node.querySelectorAll('*')
        .forEach((child) => child.setAttribute('data-id', s.id));
      node.setAttribute('opacity', (s.kind === 'stroke' ? 1 : s.opacity) * (s._layerOpacity == null ? 1 : s._layerOpacity));
      if (s._blend && s._blend !== 'normal' && s.kind !== 'stroke') node.style.mixBlendMode = s._blend;
      if (s.rotation) node.setAttribute('transform',
        `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})`);
    }
    return node;
}

/* Keyed rendering: rebuilding 600 SVG nodes per pointermove is what
   dropped frames while drawing. Unchanged shapes keep their node;
   only changed/new shapes are rebuilt and stale ones removed. */
const nodeCache = new Map(); // id -> { node, sig }
let renderedOrder = [];
function shapeSig(s) {
  if (s.kind === 'stroke') {
    const pts = s.points || [];
    const last = pts[pts.length - 1];
    return `stroke|${document.body.classList.contains('dark')}|${pts.length}|${last ? last.x + ',' + last.y + ',' + last.p : ''}|${s.color}|${s.opacity}|${s.brush}|${s.brushSize}|${s.x},${s.y}|${s._layerOpacity}|${s._blend}|${s.id === selected}`;
  }
  return JSON.stringify(s) + '|' + (s.id === selected) + '|' + document.body.classList.contains('dark');
}
function renderBoard() {
  minimapDirty = true;
  const items = snapshot();
  const seen = new Set();
  const order = [];
  const ordered = (typeof Studio !== 'undefined')
    ? Studio.renderOrder(items).map(({ item, layer }) =>
        ({ ...item, _layerOpacity: layer.opacity, _blend: layer.blend }))
    : items;
  for (const s of ordered) {
    seen.add(s.id); order.push(s.id);
    const sig = shapeSig(s);
    const cached = nodeCache.get(s.id);
    if (cached && cached.sig === sig) continue;
    const node = buildNode(s);
    if (!node) continue;
    if (cached) cached.node.replaceWith(node);
    else shapesG.appendChild(node);
    nodeCache.set(s.id, { node, sig });
  }
  for (const [id, entry] of nodeCache) {
    if (!seen.has(id)) { entry.node.remove(); nodeCache.delete(id); }
  }
  const orderChanged = order.length !== renderedOrder.length ||
    order.some((id, i) => id !== renderedOrder[i]);
  if (orderChanged) {
    for (const id of order) {
      const entry = nodeCache.get(id);
      if (entry) shapesG.appendChild(entry.node); // moves node to end, in z order
    }
    renderedOrder = order;
  }
  $('#empty').classList.toggle('hidden', items.some((i) => i.kind !== 'layer'));
  const selectedItem = items.find((item) => item.id === selected);
  $('#stickerReport').classList.toggle('hidden',
    !(selectedItem && selectedItem.kind === 'sticker' && selectedItem.assetHash));
  if (typeof handle !== 'undefined') updateHandle();
  if (typeof renderOnion === 'function') renderOnion();
}
/* Remote cursors: presence arrives ~60x/sec but network jitter makes
   raw positions steppy. Each cursor node is built once; per frame we
   only update its transform, easing the displayed position toward a
   velocity-predicted target. No DOM rebuilds, no layout. */
const cursorNodes = new Map(); // peerId -> { g, sel }
let cursorLoopRunning = false, lastCursorTick = 0;
function ensureCursorNode(p) {
  const color = safeColor(p.color);
  let entry = cursorNodes.get(p.id);
  if (entry) {
    // Nodes are built once for 60fps transforms, but repaint if the
    // peer's assigned colour/name ever updates (e.g. roster arriving
    // after a presence frame created the node).
    if (entry.color !== color || entry.name !== (p.name || '')) {
      entry.color = color; entry.name = p.name || '';
      entry.arrow.setAttribute('fill', color);
      entry.labelBg.setAttribute('fill', color);
      entry.labelBg.setAttribute('width', entry.name.length * 7.5 + 14);
      entry.label.textContent = entry.name;
      entry.sel.setAttribute('stroke', color);
    }
    return entry;
  }
  const g = el('g', { class: 'remote-cursor' });
  const arrow = el('path', { d: 'M0,0 L0,18 L5,13 L8,20 L11,18 L8,12 L14,12 Z',
    fill: color, stroke: '#fff', 'stroke-width': 1.5 });
  g.appendChild(arrow);
  const labelW = (p.name || '').length * 7.5 + 14;
  const labelBg = el('rect', { x: 14, y: 14, width: labelW, height: 20, rx: 10, fill: color });
  g.appendChild(labelBg);
  const label = el('text', { x: 21, y: 28, class: 'cursor-label' });
  label.textContent = p.name || '';
  g.appendChild(label);
  const sel = el('rect', { rx: 16, fill: 'none', stroke: color,
    'stroke-width': 2, 'stroke-dasharray': '7 6', display: 'none' });
  cursorsG.append(sel, g);
  entry = { g, sel, arrow, labelBg, label, color, name: p.name || '' };
  cursorNodes.set(p.id, entry);
  return entry;
}
function renderCursors() {
  for (const [id, entry] of cursorNodes) {
    if (!peers.has(id)) { entry.g.remove(); entry.sel.remove(); cursorNodes.delete(id); }
  }
  for (const p of peers.values()) {
    const entry = ensureCursorNode(p);
    const target = p.selection ? getEl(p.selection) : null;
    if (target) {
      entry.sel.removeAttribute('display');
      entry.sel.setAttribute('x', target.x - 6);
      entry.sel.setAttribute('y', target.y - 6);
      entry.sel.setAttribute('width', Math.abs(target.w) + 12);
      entry.sel.setAttribute('height', Math.abs(target.h) + 12);
    } else entry.sel.setAttribute('display', 'none');
    if (!p.cursor) entry.g.setAttribute('display', 'none');
    else entry.g.removeAttribute('display');
  }
  startCursorLoop();
}
function startCursorLoop() {
  if (cursorLoopRunning) return;
  cursorLoopRunning = true;
  lastCursorTick = performance.now();
  requestAnimationFrame(cursorTick);
}
function cursorTick(now) {
  const dt = Math.min(50, now - lastCursorTick);
  lastCursorTick = now;
  let active = false;
  for (const p of peers.values()) {
    if (!p.cursor || !p.display) continue;
    if (Date.now() - p.seenAt > 8000) {
      const entry = cursorNodes.get(p.id);
      if (entry) entry.g.setAttribute('display', 'none');
      continue;
    }
    // Predict ahead by the sample age (capped), then ease toward it:
    // hides network jitter without overshooting when the peer stops.
    const rawAge = now - (p.recvAt || now);
    // Predict only while samples are fresh; decay the horizon to zero
    // after ~130ms of silence so the cursor settles on the real target
    // instead of hovering past it when the peer stops moving.
    const horizon = rawAge < 80 ? Math.min(rawAge, 50)
      : Math.max(0, 50 - (rawAge - 80));
    const tx = p.cursor.x + (p.vx || 0) * horizon;
    const ty = p.cursor.y + (p.vy || 0) * horizon;
    const k = 1 - Math.exp(-dt / 28);
    p.display.x += (tx - p.display.x) * k;
    p.display.y += (ty - p.display.y) * k;
    if (Math.hypot(tx - p.display.x, ty - p.display.y) > 0.15) active = true;
    else { p.display.x = tx; p.display.y = ty; }
    const entry = cursorNodes.get(p.id);
    if (entry) entry.g.style.transform =
      `translate3d(${p.display.x.toFixed(1)}px, ${p.display.y.toFixed(1)}px, 0)`;
  }
  if (active || [...peers.values()].some((p) => p.cursor && Date.now() - p.seenAt < 8000)) {
    requestAnimationFrame(cursorTick);
  } else cursorLoopRunning = false;
}

/* ---------- inline editor (replaces blocking prompt()) ---------- */
let editorResolve = null;
function editText(label, initial = '') {
  const dlg = $('#editor'), input = $('#editorInput');
  $('#editorLabel').textContent = label;
  input.value = initial;
  dlg.showModal();
  input.focus(); input.select();
  return new Promise((resolve) => { editorResolve = resolve; });
}
document.addEventListener('DOMContentLoaded', () => {});
$('#editor').addEventListener('close', () => {
  const ok = $('#editor').returnValue === 'ok';
  if (editorResolve) editorResolve(ok ? $('#editorInput').value : null);
  editorResolve = null;
});
function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2600);
}

/* ---------- tools & input ---------- */
const palette = [['#7c3aed', 'Purple'], ['#e11d48', 'Rose'], ['#0891b2', 'Cyan'],
  ['#16a34a', 'Green'], ['#ea580c', 'Orange'], ['#14161f', 'Black']];
$('#palette').innerHTML = palette.map(([c, name]) =>
  `<button class="swatch${c === ink ? ' active' : ''}" data-color="${c}" style="background:${c}" title="${name}" aria-label="${name}" aria-pressed="${c === ink}"></button>`).join('');
$('#palette').onclick = (e) => {
  const c = e.target.dataset.color; if (!c) return;
  ink = c;
  document.querySelectorAll('.swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.color === c);
    s.setAttribute('aria-pressed', String(s.dataset.color === c));
  });
  // Picking a colour for the NEXT stroke must not recolour the last one:
  // only restyle when the user explicitly selected an element.
  if (selected && tool === 'select') emit(crdt.setColor(selected, c));
  if (typeof renderBrushPreview === 'function') renderBrushPreview();
};
document.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => setTool(b.dataset.tool);
});
let spacePan = false, eraserOn = false;
function panToolActive() { return tool === 'hand' || spacePan; }
function updatePanCursor() {
  svg.classList.toggle('panning', panToolActive());
  svg.classList.toggle('pan-dragging', !!(drag && drag.mode === 'pan'));
  if (panToolActive() || (drag && drag.mode === 'pan')) svg.style.cursor = '';
  else if (eraserOn && tool === 'pen') svg.style.cursor = 'cell';
  else svg.style.cursor = '';
}
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === t);
    b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  });
  svg.classList.toggle('selecting', t === 'select');
  document.querySelector('#brushDock').classList.toggle('hidden', t !== 'pen');
  document.body.classList.toggle('drawing', t === 'pen');
  document.querySelector('#presetBar')?.classList.toggle('hidden', t !== 'pen');
  if (t === 'pen') document.querySelector('#empty')?.classList.add('hidden');
  updatePanCursor();
  if (typeof updateHandle === 'function') updateHandle();
}

/* ---------- designer brushes ---------- */
const brushState = { id: 'pen', size: 4, opacity: 100 };
try {
  const saved = JSON.parse(localStorage.getItem('crdt-whiteboard:brush') || 'null');
  if (saved && BrushEngine.BRUSHES[saved.id]) Object.assign(brushState, saved);
} catch (e) {}
const brushSample = Array.from({ length: 12 }, (_, i) => ({
  x: 3 + i * 3.6, y: 13 + Math.sin(i / 2.1) * 6.5, seq: i,
  p: 0.25 + Math.sin((i / 11) * Math.PI) * 0.75,
}));
function brushPreviewSvg(id, size) {
  const paths = BrushEngine.strokeLayers(brushSample, id, Math.min(size, 13))
    .map((l) => l.kind === 'fill'
      ? `<path d="${l.d}" fill="currentColor" opacity="${l.opacity}"/>`
      : `<path d="${l.d}" fill="none" stroke="currentColor" stroke-width="${l.width}" stroke-dasharray="${l.dash || 'none'}" stroke-linecap="round" opacity="${l.opacity}"/>`)
    .join('');
  return `<svg viewBox="0 0 46 26" aria-hidden="true">${paths}</svg>`;
}
function renderBrushPreview() {
  const sample = brushSample.map((pt) => ({ ...pt, x: pt.x * 2.5, y: pt.y * 1.05 }));
  const svgEl = document.querySelector('#brushPreview svg');
  svgEl.innerHTML = BrushEngine.strokeLayers(sample, brushState.id, brushState.size)
    .map((l) => l.kind === 'fill'
      ? `<path d="${l.d}" fill="${ink}" opacity="${l.opacity * brushState.opacity / 100}"/>`
      : `<path d="${l.d}" fill="none" stroke="${ink}" stroke-width="${l.width}" stroke-dasharray="${l.dash || 'none'}" stroke-linecap="round" opacity="${l.opacity * brushState.opacity / 100}"/>`)
    .join('');
}
function syncBrushDock() {
  const b = BrushEngine.getBrush(brushState.id);
  brushState.size = BrushEngine.clamp(brushState.size, b.minSize, b.maxSize);
  document.querySelectorAll('.brush-btn').forEach((btn) => {
    const active = btn.dataset.brush === brushState.id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
  const size = document.querySelector('#brushSize');
  size.min = b.minSize; size.max = b.maxSize; size.value = brushState.size;
  document.querySelector('#brushSizeOut').textContent =
    `${Math.round(brushState.size * 10) / 10}`;
  const dot = Math.max(3, Math.min(22, brushState.size));
  const dotEl = document.querySelector('#brushSizeDot');
  dotEl.style.width = dot + 'px'; dotEl.style.height = dot + 'px';
  dotEl.style.background = ink;
  document.querySelector('#brushOpacity').value = brushState.opacity;
  document.querySelector('#brushOpacityOut').textContent = brushState.opacity + '%';
  renderBrushPreview();
  try { localStorage.setItem('crdt-whiteboard:brush', JSON.stringify(brushState)); } catch (e) {}
}
function selectBrush(id) {
  const b = BrushEngine.getBrush(id);
  brushState.id = id; brushState.size = b.defaultSize;
  brushState.opacity = Math.round(b.defaultOpacity * 100);
  setEraser(false); syncBrushDock();
  const s = getEl(selected);
  if (tool === 'select' && s && s.kind === 'stroke') emit(crdt.setProps(selected,
    { brush: id, brushSize: brushState.size, opacity: brushState.opacity / 100 }));
}
function setEraser(on) {
  eraserOn = on;
  const btn = document.querySelector('#eraserBtn');
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
  updatePanCursor();
}
document.querySelector('#brushList').innerHTML = BrushEngine.BRUSH_IDS.map((id) => {
  const b = BrushEngine.BRUSHES[id];
  return `<button class="brush-btn" role="radio" data-brush="${id}" aria-checked="false"
    title="${b.label} — ${b.hint}">${brushPreviewSvg(id, b.defaultSize)}<span>${b.label}</span></button>`;
}).join('');
document.querySelectorAll('.brush-btn').forEach((btn) => {
  btn.onclick = () => selectBrush(btn.dataset.brush);
});
document.querySelector('#brushSize').addEventListener('input', (e) => {
  brushState.size = Number(e.target.value); syncBrushDock();
});
document.querySelector('#brushOpacity').addEventListener('input', (e) => {
  brushState.opacity = Number(e.target.value); syncBrushDock();
});
for (const id of ['#brushSize', '#brushOpacity']) {
  document.querySelector(id).addEventListener('change', () => {
    const s = getEl(selected);
    if (tool === 'select' && s && s.kind === 'stroke') emit(crdt.setProps(selected,
      { brushSize: brushState.size, opacity: brushState.opacity / 100 }));
  });
}
document.querySelector('#eraserBtn').onclick = () => setEraser(!eraserOn);
syncBrushDock();

$('#deleteBtn').onclick = () => {
  const s = getEl(selected);
  const layerLocked = s && typeof layerLockedFor === 'function' && layerLockedFor(s);
  if (selected && s && (s.locked || layerLocked)) {
    toast('Locked — unlock it in Layers to delete'); return;
  }
  if (selected) { emit(crdt.deleteElement(selected)); selected = null; }
};
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea, [contenteditable]')) return;
  // Ctrl/Cmd/Alt combos belong to the browser/app shortcuts (copy,
  // select-all, save...), never to single-letter tool switching.
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Hold Space = temporary Pan/Hand from any tool. Buttons/fields keep
  // their native Space behaviour, presenter keeps Space = next frame,
  // and keyboard drawing (finale, capture phase) owns Space while on.
  if (e.key === ' ') {
    if (drag || (typeof presenting !== 'undefined' && presenting)) return;
    if (e.target.matches('button, select, a, [role="button"]') ||
        document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (!e.repeat) { spacePan = true; updatePanCursor(); }
    return;
  }
  if (drag) return; // never switch tools mid-drag
  if (e.key === 'Delete' || e.key === 'Backspace') $('#deleteBtn').click();
  const map = { v: 'select', h: 'hand', r: 'rect', o: 'ellipse', l: 'line', t: 'text', p: 'pen', s: 'sticky', a: 'arrow', c: 'comment', f: 'frame' };
  if (e.key.toLowerCase() === 'k') toggleStickerPanel();
  if (e.key.toLowerCase() === 'e') { setTool('pen'); setEraser(!eraserOn); }
  if (e.key === '[' || e.key === ']') {
    setTool('pen');
    const b = BrushEngine.getBrush(brushState.id);
    brushState.size = BrushEngine.clamp(brushState.size + (e.key === ']' ? 1 : -1), b.minSize, b.maxSize);
    syncBrushDock();
  }
  if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
});

addEventListener('keyup', (e) => {
  if (e.key === ' ' && spacePan) { spacePan = false; updatePanCursor(); }
});
addEventListener('blur', () => {
  if (spacePan) { spacePan = false; updatePanCursor(); }
});

const pos = (e) => {
  const r = svg.getBoundingClientRect();
  const z = typeof zoom !== 'undefined' ? zoom : 1;
  const px = typeof panX !== 'undefined' ? panX : 0;
  const py = typeof panY !== 'undefined' ? panY : 0;
  return { x: (e.clientX - r.left - px) / z, y: (e.clientY - r.top - py) / z };
};
let lastPresence = 0;
svg.addEventListener('pointermove', (e) => {
  if (drag && drag.mode === 'pan') {
    if (e.pointerId !== drag.pointerId) return;
    panX = drag.origPanX + e.clientX - drag.startClientX;
    panY = drag.origPanY + e.clientY - drag.startClientY;
    applyZoom();
    const now = Date.now();
    if (online && now - lastPresence > 90) {
      lastPresence = now; sendPresence(pos(e));
    }
    return;
  }
  const p = pos(e);
  const now = Date.now();
  if (online && now - lastPresence > 16) {
    lastPresence = now;
    ws.send(JSON.stringify({ type: 'presence', cursor: p, selection: selected, viewport: currentViewport(), sentAt: Date.now() }));
  }
  if (!drag) return;
  if (drag.mode === 'create') {
    const w = p.x - drag.start.x, h = p.y - drag.start.y;
    if (drag.kind === 'line' || drag.kind === 'arrow') emitDrag(crdt.setProps(drag.id, { x2: p.x, y2: p.y }));
    else emitDrag(crdt.setProps(drag.id, {
      x: Math.min(drag.start.x, p.x), y: Math.min(drag.start.y, p.y),
      w: Math.abs(w), h: Math.abs(h) }));
  } else if (drag.mode === 'move') {
    const s = getEl(drag.id);
    if (s && s.kind === 'frame' && drag.contained) {
      const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      emitDrag(crdt.move(drag.id, drag.orig.x + dx, drag.orig.y + dy));
      const now = performance.now();
      if (now - (drag.lastContained || 0) > 50) {
        drag.lastContained = now;
        for (const c of drag.contained) {
          if (c.kind === 'line' || c.kind === 'arrow') emit(crdt.setProps(c.id,
            { x: c.x + dx, y: c.y + dy, x2: c.x2 + dx, y2: c.y2 + dy }));
          else if (c.kind !== 'stroke') emit(crdt.move(c.id, c.x + dx, c.y + dy));
          else emit(crdt.move(c.id, c.x + dx, c.y + dy)); // stroke x/y = offset
        }
      }
      drag.lastDelta = { dx, dy };
    } else if (s && (s.kind === 'line' || s.kind === 'arrow')) {
      emitDrag(crdt.setProps(drag.id, {
        x: drag.orig.x + p.x - drag.start.x, y: drag.orig.y + p.y - drag.start.y,
        x2: drag.orig.x2 + p.x - drag.start.x, y2: drag.orig.y2 + p.y - drag.start.y }));
    } else if (s) {
      emitDrag(crdt.move(drag.id, drag.orig.x + p.x - drag.start.x, drag.orig.y + p.y - drag.start.y));
    }
  } else if (drag.mode === 'pen') {
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const pt = pos(ev);
      const last = drag.lastPoint;
      const dist = last ? Math.hypot(pt.x - last.x, pt.y - last.y) : 0;
      if (last && dist < Math.max(1.1, brushState.size * 0.1)) continue;
      const now = performance.now();
      const speed = dist / Math.max(1, now - drag.lastTime);
      drag.lastPoint = pt; drag.lastTime = now;
      drag.seq += 1;
      drag.pendingPoints.push({ x: pt.x, y: pt.y, seq: drag.seq,
        p: BrushEngine.pressureFromEvent(ev, speed) });
    }
    if (drag.pendingPoints.length >= 6) {
      flushPenPoints(drag);
    } else if (drag.pendingPoints.length) render();
  } else if (drag.mode === 'erase') {
    eraseStrokesAt(p);
  }
});
function startPan(e) {
  if (drag) return false;
  drag = { mode: 'pan', pointerId: e.pointerId,
    startClientX: e.clientX, startClientY: e.clientY,
    origPanX: panX, origPanY: panY };
  try { svg.setPointerCapture(e.pointerId); } catch (err) {}
  updatePanCursor();
  e.preventDefault();
  return true;
}
svg.addEventListener('pointerdown', (e) => {
  if (panToolActive() || e.button === 1) { startPan(e); return; }
  const spectating = params.get('spectate') === '1' ||
    document.body.classList.contains('spectating');
  if (spectating && tool !== 'select') {
    toast('👀 Watch-only — join with the draw link to touch the board');
    return;
  }
  const p = pos(e);
  const hitId = e.target.dataset && e.target.dataset.id;
  if (tool === 'select') {
    selected = hitId || null; render(); sendPresence(p);
    if (hitId) {
      const s = getEl(hitId);
      if (s && (s.locked || (typeof layerLockedFor === 'function' && layerLockedFor(s)))) { if (s.locked || layerLockedFor(s)) toast('Locked — unlock in Layers to move'); return; }
      if (spectating) return;
      drag = { mode: 'move', id: hitId, start: p, orig: { ...s } };
      if (s.kind === 'frame') {
        drag.contained = snapshot().filter((item) => {
          if (item.id === s.id || item.kind === 'frame') return false;
          const b = elementBounds(item);
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          return cx >= s.x && cx <= s.x + Math.abs(s.w) &&
            cy >= s.y && cy <= s.y + Math.abs(s.h);
        }).map((item) => ({ ...item }));
      }
    }
    return;
  }
  if (typeof activeLayerLocked === 'function' && activeLayerLocked()) {
    toast('Active layer is locked — unlock it in Layers'); return;
  }
  if (tool === 'sticky' || tool === 'comment' || tool === 'text') {
    const kind = tool;
    editText(kind === 'sticky' ? 'Sticky note' : kind === 'comment' ? 'Comment' : 'Text',
      kind === 'text' ? 'Hello' : '').then((text) => {
      if (text) { const op = crdt.addElement(kind, { x: p.x, y: p.y, w: 180, h: 130,
        text, color: ink, z: Date.now() % 100000 }); emit(op); pushUndoCreation([op.id]); }
    });
    setTool('select'); return;
  }
  if (tool === 'pen') {
    if (eraserOn) { drag = { mode: 'erase' }; eraseStrokesAt(p); return; }
    const copies = (typeof symmetryCopies === 'function') ? symmetryCopies(p) : [p];
    const rainbow = ['#e11d48','#ea580c','#f59e0b','#16a34a','#0891b2','#007dff','#7c3aed','#ff0fa3'];
    const ids = copies.map((cp, i) => {
      const op = crdt.addElement('stroke', { x: 0, y: 0,
        color: (typeof symState !== 'undefined' && symState.rainbow)
          ? rainbow[i % rainbow.length] : ink,
        brush: brushState.id, brushSize: brushState.size,
        opacity: brushState.opacity / 100, z: Date.now() % 100000 });
      emit(op); return op.id;
    });
    selected = ids[0];
    pushUndoCreation(ids);
    drag = { mode: 'pen', id: ids[0], ids, seq: 0, pendingPoints: [],
      lastPoint: p, lastTime: performance.now() };
    copies.forEach((cp, i) => emit(crdt.addPoints(ids[i], [{ x: cp.x, y: cp.y, seq: 0,
      p: BrushEngine.pressureFromEvent(e, 0.1) }])));
    return;
  }
  const isFrame = tool === 'frame';
  const op = crdt.addElement(tool, {
    x: p.x, y: p.y, w: isFrame ? 640 : 1, h: isFrame ? 400 : 1, x2: p.x, y2: p.y,
    color: ink, fill: isFrame ? 'transparent' : ink + '22',
    text: isFrame ? `Frame ${snapshot().filter((i) => i.kind === 'frame').length + 1}` : '',
    z: isFrame ? -1000 + snapshot().length : Date.now() % 100000 });
  emit(op);
  selected = op.id;
  pushUndoCreation([op.id]);
  drag = { mode: 'create', kind: tool, id: op.id, start: p };
});
function eraseStrokesAt(p) {
  const radius = 20 / (typeof zoom !== 'undefined' ? zoom : 1);
  for (const s of snapshot()) {
    if (s.kind !== 'stroke' || s.locked || (typeof layerLockedFor === 'function' && layerLockedFor(s))) continue;
    const hit = (s.points || []).some((pt) =>
      Math.hypot(pt.x + s.x - p.x, pt.y + s.y - p.y) < radius + (s.brushSize || 4) / 2);
    if (hit) { emit(crdt.deleteElement(s.id)); if (selected === s.id) selected = null; }
  }
}
addEventListener('pointerup', (e) => {
  if (drag && drag.mode === 'pan') {
    if (e.pointerId !== drag.pointerId) return;
    drag = null; updatePanCursor(); sendPresence(); return;
  }
  if (drag && drag.mode === 'move' && drag.contained && drag.lastDelta) {
    const { dx, dy } = drag.lastDelta;
    for (const c of drag.contained) {
      if (c.kind === 'line' || c.kind === 'arrow') emit(crdt.setProps(c.id,
        { x: c.x + dx, y: c.y + dy, x2: c.x2 + dx, y2: c.y2 + dy }));
      else emit(crdt.move(c.id, c.x + dx, c.y + dy));
    }
  }
  if (drag && drag.mode === 'pen' && drag.pendingPoints.length) {
    flushPenPoints(drag);
  }
  flushDrag(); drag = null;
});
addEventListener('pointercancel', (e) => {
  if (drag && drag.mode === 'pan' && e.pointerId !== drag.pointerId) return;
  flushDrag(); drag = null; updatePanCursor();
});
svg.addEventListener('lostpointercapture', (e) => {
  if (drag && drag.mode === 'pan' && e.pointerId === drag.pointerId) {
    drag = null; updatePanCursor(); sendPresence();
  }
});
svg.addEventListener('dblclick', (e) => {
  if (panToolActive()) return;
  const id = e.target.dataset && e.target.dataset.id;
  if (!id) return;
  const s = getEl(id);
  if (s && (s.locked || (typeof layerLockedFor === 'function' && layerLockedFor(s)))) {
    toast('Locked — unlock it in Layers to edit'); return;
  }
  editText('Edit text', s.text || '').then((text) => {
    if (text != null) emit(crdt.setText(id, text));
  });
});

/* Exposed for the two-client verification script. */
window.__board = { crdt, me, emit, connect, placeSticker, toggleStickerPanel, get customPacks() { return customPacks; },
  get online() { return online; }, get queueLength() { return queue.length; },
  get tool() { return tool; }, get viewport() { return currentViewport(); },
  cursorState() { return [...peers.values()].map((p) => ({
    id: p.id, name: p.name, color: p.color,
    target: p.cursor, display: p.display, seenAt: p.seenAt })); } };


/* ---------- sticker packs ---------- */
function stickerChoiceKey(choice) {
  return `${choice.packId}:${choice.id}:${choice.assetHash || ''}`;
}
function registerStickerChoice(choice) {
  const key = stickerChoiceKey(choice);
  stickerChoices.set(key, choice);
  return key;
}
function placeSticker(choice, point) {
  if (typeof activeLayerLocked === 'function' && activeLayerLocked()) {
    toast('Active layer is locked — unlock it in Layers'); return null;
  }
  const aspect = Math.max(.25, Math.min(4, choice.aspect || 1));
  let w = 168, h = w / aspect;
  if (h > 220) { h = 220; w = h * aspect; }
  if (h < 72) { h = 72; w = h * aspect; }
  let center = point;
  if (!center) {
    const r = svg.getBoundingClientRect();
    const cascade = (snapshot().filter((item) => item.kind === 'sticker').length % 5) * 20;
    center = pos({ clientX: r.left + r.width / 2 + cascade,
      clientY: r.top + r.height / 2 + cascade });
  }
  const props = {
    x: center.x - w / 2, y: center.y - h / 2, w, h, rotation: 0,
    stickerId: choice.id, packId: choice.packId,
    alt: choice.alt || `${choice.name} sticker`, text: choice.name,
    color: ink, z: Date.now() % 100000,
  };
  if (choice.assetData) {
    props.assetData = choice.assetData;
    props.assetHash = choice.assetHash;
  }
  const op = crdt.addElement('sticker', props);
  selected = op.id;
  emit(op);
  if (typeof pushUndoCreation === 'function') pushUndoCreation([op.id]);
  sendPresence(center);
  return op;
}
function stickerButton(choice, customPackId = null) {
  const key = registerStickerChoice(choice);
  const wrap = document.createElement('div');
  wrap.className = 'sticker-item';
  wrap.draggable = true;
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'button');
  wrap.setAttribute('aria-label', `Place ${choice.name} sticker`);
  wrap.title = `${choice.name} — drag or tap to place`;
  const img = document.createElement('img');
  img.src = choice.assetData || choice.src;
  img.alt = '';
  img.draggable = false;
  const label = document.createElement('span');
  label.textContent = choice.name;
  wrap.append(img, label);
  wrap.addEventListener('click', () => {
    if (placeSticker(choice) && innerWidth <= 760) toggleStickerPanel(false);
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault();
      if (placeSticker(choice) && innerWidth <= 760) toggleStickerPanel(false); }
  });
  wrap.addEventListener('dragstart', (e) => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-crdt-sticker', key);
    e.dataTransfer.setData('text/plain', choice.name);
  });
  if (customPackId) {
    const del = document.createElement('button');
    del.className = 'sticker-delete';
    del.textContent = '×';
    del.title = `Remove ${choice.name} from this private pack`;
    del.setAttribute('aria-label', del.title);
    del.onclick = async (e) => {
      e.stopPropagation();
      const pack = customPacks.find((item) => item.id === customPackId);
      if (!pack) return;
      pack.stickers = pack.stickers.filter((item) => item.id !== choice.id);
      await CustomStickers.saveCustomPack(pack);
      customPacks = await CustomStickers.listCustomPacks();
      renderStickerContent();
      toast('Sticker removed from your private pack');
    };
    wrap.appendChild(del);
  }
  return wrap;
}
function stickerGrid(choices, customPackId = null) {
  const grid = document.createElement('div');
  grid.className = 'sticker-grid';
  choices.forEach((choice) => grid.appendChild(stickerButton(choice, customPackId)));
  return grid;
}
let uploadReportHtml = '';
function uploadReport(items) {
  if (!items.length) return '';
  return '<div class="upload-report" role="status">' + items.map((item) =>
    `<div class="${item.ok ? 'ok' : 'bad'}">${item.ok ? '✓' : '✕'} ` +
    `${escapeHtml(item.name)} — ${escapeHtml(item.message)}</div>`).join('') + '</div>';
}
async function processUploadBatch(files, existingCount) {
  const list = [...files];
  const report = [];
  const accepted = [];
  if (list.length > CustomStickers.LIMITS.maxFilesPerBatch) {
    report.push({ ok: false, name: 'Batch',
      message: `Only the first ${CustomStickers.LIMITS.maxFilesPerBatch} files were checked` });
  }
  for (const file of list.slice(0, CustomStickers.LIMITS.maxFilesPerBatch)) {
    if (existingCount + accepted.length >= CustomStickers.LIMITS.maxStickersPerPack) {
      report.push({ ok: false, name: file.name,
        message: `Pack limit is ${CustomStickers.LIMITS.maxStickersPerPack} stickers` });
      continue;
    }
    try {
      const sticker = await CustomStickers.processImageFile(file);
      if (blockedAssetHashes.has(sticker.assetHash)) {
        report.push({ ok: false, name: file.name, message: 'This image was reported and is blocked' });
        continue;
      }
      accepted.push(sticker);
      report.push({ ok: true, name: file.name,
        message: `${sticker.width}×${sticker.height}, ${(sticker.bytes / 1024).toFixed(0)} KB, transparent` });
    } catch (err) {
      report.push({ ok: false, name: file.name, message: err.message || 'Rejected' });
    }
  }
  return { accepted, report };
}
function renderCustomPacks(content) {
  const intro = document.createElement('p');
  intro.className = 'pack-blurb';
  intro.textContent = 'Private by default. Packs stay in this browser; only a sticker you place is shared with this room. No public sharing for unreviewed uploads.';
  content.appendChild(intro);

  const form = document.createElement('form');
  form.className = 'custom-create';
  form.innerHTML = `
    <label>New pack name
      <input type="text" name="packName" maxlength="48" placeholder="My stickers" autocomplete="off">
    </label>
    <label class="dropzone" tabindex="0">
      <strong>Drop PNG, WebP or SVG stickers</strong><br>
      or tap to choose multiple files<br>
      <small>Max 24 files · 8 MB each · full image kept, never cropped</small>
      <input type="file" name="files" accept="image/png,image/webp,image/svg+xml,.png,.webp,.svg" multiple>
    </label>
    <div class="upload-slot">${uploadReportHtml}</div>
    <button class="btn btn-primary" type="submit">Create private pack</button>`;
  const dropzone = form.querySelector('.dropzone');
  const fileInput = form.querySelector('input[type="file"]');
  let droppedFiles = [];
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragging'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault(); dropzone.classList.remove('dragging');
    droppedFiles = [...e.dataTransfer.files];
    dropzone.querySelector('strong').textContent = `${droppedFiles.length} file(s) ready`;
  });
  fileInput.addEventListener('change', () => {
    droppedFiles = [...fileInput.files];
    if (droppedFiles.length) {
      dropzone.querySelector('strong').textContent = `${droppedFiles.length} file(s) ready`;
    }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const files = droppedFiles.length ? droppedFiles : [...fileInput.files];
    if (!files.length) { toast('Choose at least one sticker image'); return; }
    if (customPacks.length >= CustomStickers.LIMITS.maxPacks) {
      toast(`Private pack limit is ${CustomStickers.LIMITS.maxPacks}`); return;
    }
    const { accepted, report } = await processUploadBatch(files, 0);
    uploadReportHtml = uploadReport(report);
    if (!accepted.length) { renderStickerContent(); return; }
    const name = CustomStickers.packName(form.packName.value) || 'My stickers';
    const pack = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name, createdAt: Date.now(), visibility: 'private',
      stickers: accepted.map((sticker) => ({ ...sticker, packId: null })),
    };
    pack.stickers.forEach((sticker) => { sticker.packId = pack.id; });
    await CustomStickers.saveCustomPack(pack);
    customPacks = await CustomStickers.listCustomPacks();
    toast(`Private pack “${name}” saved in this browser`);
    renderStickerContent();
  };
  content.appendChild(form);

  if (!customPacks.length) {
    const empty = document.createElement('p');
    empty.className = 'pack-blurb';
    empty.style.marginTop = '16px';
    empty.textContent = 'No custom packs yet.';
    content.appendChild(empty);
    return;
  }
  for (const pack of customPacks) {
    const section = document.createElement('section');
    section.className = 'custom-pack';
    const head = document.createElement('div');
    head.className = 'custom-pack-head';
    head.innerHTML = `<h3>${escapeHtml(pack.name)}</h3><span class="private-badge">Private</span>`;
    section.appendChild(head);
    section.appendChild(stickerGrid(pack.stickers.map((sticker) => ({
      ...sticker, packId: pack.id, alt: `${sticker.name} sticker`,
    })), pack.id));
    const actions = document.createElement('div');
    actions.className = 'report-row';
    const addLabel = document.createElement('label');
    addLabel.className = 'btn btn-outline';
    addLabel.textContent = 'Add stickers';
    const addInput = document.createElement('input');
    addInput.type = 'file';
    addInput.multiple = true;
    addInput.accept = 'image/png,image/webp,image/svg+xml,.png,.webp,.svg';
    addInput.hidden = true;
    addInput.onchange = async () => {
      const { accepted, report } = await processUploadBatch(addInput.files, pack.stickers.length);
      uploadReportHtml = uploadReport(report);
      accepted.forEach((sticker) => pack.stickers.push({ ...sticker, packId: pack.id }));
      if (accepted.length) await CustomStickers.saveCustomPack(pack);
      customPacks = await CustomStickers.listCustomPacks();
      renderStickerContent();
    };
    addLabel.appendChild(addInput);
    const deletePack = document.createElement('button');
    deletePack.className = 'btn btn-outline';
    deletePack.textContent = 'Delete pack';
    deletePack.onclick = async () => {
      if (!confirm(`Delete private pack “${pack.name}” from this browser?`)) return;
      await CustomStickers.deleteCustomPack(pack.id);
      customPacks = await CustomStickers.listCustomPacks();
      renderStickerContent();
    };
    actions.append(addLabel, deletePack);
    section.appendChild(actions);
    content.appendChild(section);
  }
}
function renderStickerTabs() {
  const tabs = $('#stickerTabs');
  tabs.innerHTML = '';
  const all = [{ id: 'custom', name: 'My packs' },
    ...(window.STICKER_PACKS || []).map((pack) => ({ id: pack.id, name: pack.name }))];
  for (const pack of all) {
    const tab = document.createElement('button');
    tab.className = 'sticker-tab' + (pack.id === activeStickerPack ? ' active' : '');
    tab.textContent = pack.name;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(pack.id === activeStickerPack));
    tab.onclick = () => {
      activeStickerPack = pack.id;
      $('#stickerSearch').value = '';
      renderStickerTabs(); renderStickerContent();
    };
    tabs.appendChild(tab);
  }
}
function renderStickerContent() {
  const content = $('#stickerContent');
  content.innerHTML = '';
  const query = $('#stickerSearch').value.trim().toLowerCase();
  if (query) {
    const builtin = (window.STICKER_PACKS || []).flatMap((pack) => pack.stickers)
      .filter((sticker) => `${sticker.name} ${sticker.keywords} ${sticker.packId}`
        .toLowerCase().includes(query));
    const custom = customPacks.flatMap((pack) => pack.stickers.map((sticker) => ({
      ...sticker, packId: pack.id, alt: `${sticker.name} sticker`,
    }))).filter((sticker) => sticker.name.toLowerCase().includes(query));
    const blurb = document.createElement('p');
    blurb.className = 'pack-blurb';
    blurb.textContent = `${builtin.length + custom.length} sticker(s) found`;
    content.append(blurb, stickerGrid([...custom, ...builtin]));
    return;
  }
  if (activeStickerPack === 'custom') { renderCustomPacks(content); return; }
  const pack = (window.STICKER_PACKS || []).find((item) => item.id === activeStickerPack);
  if (!pack) return;
  const blurb = document.createElement('p');
  blurb.className = 'pack-blurb';
  blurb.textContent = pack.blurb;
  content.append(blurb, stickerGrid(pack.stickers));
}
function toggleStickerPanel(force) {
  const panel = $('#stickerPanel');
  const open = force != null ? force : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !open);
  $('#stickerBtn').setAttribute('aria-expanded', String(open));
  $('#stickerBtn').classList.toggle('active', open);
  if (open) { renderStickerTabs(); renderStickerContent(); }
}
$('#stickerBtn').onclick = () => toggleStickerPanel();
$('#stickerClose').onclick = () => toggleStickerPanel(false);
$('#stickerSearch').addEventListener('input', renderStickerContent);
svg.addEventListener('dragover', (e) => {
  if ([...e.dataTransfer.types].includes('application/x-crdt-sticker')) {
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  }
});
svg.addEventListener('drop', (e) => {
  const key = e.dataTransfer.getData('application/x-crdt-sticker');
  const choice = stickerChoices.get(key);
  if (!choice) return;
  e.preventDefault();
  placeSticker(choice, pos(e));
});
$('#reportStickerBtn').onclick = async () => {
  const item = getEl(selected);
  if (!item || !item.assetHash) return;
  const reason = $('#reportReason').value;
  blockedAssetHashes.add(item.assetHash);
  localStorage.setItem('crdt-whiteboard:blocked-stickers',
    JSON.stringify([...blockedAssetHashes]));
  emit(crdt.deleteElement(item.id));
  selected = null;
  for (const pack of customPacks) {
    const before = pack.stickers.length;
    pack.stickers = pack.stickers.filter((sticker) => sticker.assetHash !== item.assetHash);
    if (pack.stickers.length !== before) await CustomStickers.saveCustomPack(pack);
  }
  customPacks = await CustomStickers.listCustomPacks();
  try {
    const res = await fetch('/moderation/report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetHash: item.assetHash, reason, room, elementId: item.id }),
    });
    toast(res.ok ? 'Reported, removed and blocked pending review'
      : 'Removed locally; moderation report could not be sent');
  } catch {
    toast('Removed locally; moderation report could not be sent');
  }
  render(); renderStickerContent();
};
CustomStickers.listCustomPacks().then((packs) => {
  customPacks = packs;
  if (!$('#stickerPanel').classList.contains('hidden')) renderStickerContent();
}).catch(() => {});

$('#shareBtn').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + encodeURIComponent(room);
  if (navigator.share) { try { await navigator.share({ title: 'CRDT Whiteboard', url }); return; } catch (e) {} }
  try { await navigator.clipboard.writeText(url); toast('Room link copied — send it to a friend'); }
  catch (e) { await editText('Room link', url); }
};
$('#emptyDraw').onclick = () => { $('#empty').classList.add('hidden'); setTool('pen'); };
$('#emptyDemo').onclick = () => {
  document.querySelectorAll('.menu-item').forEach((b) => {
    if (b.textContent === 'Seed demo shapes') b.click();
  });
};
renderPeers(); renderStatus(); connect();

/* ---------- header actions helper ---------- */
/* Board actions live in a Radix-style overflow menu, grouped by job,
   instead of ~30 buttons overflowing the header. */
const MENU_GROUPS = [
  ['Edit', ['Undo', 'Redo', 'Duplicate', 'Lock', 'Clear board']],
  ['Arrange', ['Bring to front', 'Send to back', 'Rotate', 'Fade', 'Stroke width',
    'Align left', 'Align top', 'Text larger', 'Text smaller']],
  ['Board', ['Share room link', 'Rename me', 'Layers', 'Search', 'Stats', 'History', 'Comments',
    'Present frames', 'Follow presenter', 'Animation', 'Symmetry studio', 'Replay my drawing', 'Surprise prompt', 'Shortcuts', 'Command palette',
    'Flowchart template', 'Retro template', 'Design sprint template', 'Mind map template', 'Seed demo shapes', 'Send reaction', 'Save sticker to my pack', 'Report sticker']],
  ['View', ['Grid', 'Dark mode', 'Zoom +', 'Zoom -', 'Snap to grid']],
  ['Export', ['Export JSON', 'Export SVG', 'Export PNG', 'Export PDF', 'Copy image', 'Import']],
];
const menuEl = document.querySelector('#menu');
const menuSections = {};
for (const [name] of MENU_GROUPS) {
  const label = document.createElement('div');
  label.className = 'menu-label'; label.textContent = name;
  const section = document.createElement('div'); section.className = 'menu-section';
  menuEl.append(label, section);
  const sep = document.createElement('div'); sep.className = 'menu-sep';
  menuEl.appendChild(sep);
  menuSections[name] = section;
}
menuEl.lastChild.remove();
function setMenu(open) {
  menuEl.classList.toggle('hidden', !open);
  document.querySelector('#menuBtn').setAttribute('aria-expanded', String(open));
}
document.querySelector('#menuBtn').onclick = (e) => {
  e.stopPropagation(); setMenu(menuEl.classList.contains('hidden'));
};
document.addEventListener('click', (e) => {
  if (!menuEl.contains(e.target)) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menuEl.classList.contains('hidden')) {
    setMenu(false); document.querySelector('#menuBtn').focus(); return;
  }
  if (menuEl.classList.contains('hidden')) return;
  const items = [...menuEl.querySelectorAll('.menu-item')];
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = e.key === 'ArrowDown'
      ? items[(idx + 1) % items.length]
      : items[(idx - 1 + items.length) % items.length];
    next.focus();
  } else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
});
function addAction(label, title, fn) {
  const b = document.createElement('button');
  b.className = 'menu-item'; b.setAttribute('role', 'menuitem');
  b.textContent = label; b.title = title;
  b.onclick = () => { setMenu(false); fn.call(b); };
  const [group, items] = MENU_GROUPS.find(([, list]) => list.includes(label)) || ['Board', []];
  b.style.order = items.indexOf(label);
  menuSections[group].appendChild(b);
  return b;
}
function showPanel(html) {
  if (typeof toggleStickerPanel === 'function') toggleStickerPanel(false);
  const p = document.querySelector('#panel');
  p.innerHTML = html; p.classList.remove('hidden');
  const close = document.createElement('button');
  close.className = 'panel-close'; close.textContent = '×';
  close.title = 'Close panel'; close.setAttribute('aria-label', 'Close panel');
  close.onclick = () => p.classList.add('hidden');
  p.appendChild(close);
  close.focus();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !(typeof playing !== 'undefined' && playing) &&
      !(typeof presenting !== 'undefined' && presenting))
    document.querySelector('#panel').classList.add('hidden');
});

addAction('Duplicate','Duplicate selected',()=>{ if(selected) crdt.duplicateElement(selected).forEach(emit); });
addAction('Bring to front','Bring to front',()=>{ if(selected) emit(crdt.bringForward(selected)); });
addAction('Send to back','Send to back',()=>{ if(selected) emit(crdt.sendBackward(selected)); });
addAction('Lock','Toggle lock',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{locked:!s.locked})); });

addAction('Rotate','Rotate selected 15 degrees',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{rotation:(s.rotation+15)%360})); });
addAction('Fade','Toggle opacity',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{opacity:s.opacity<1?1:0.45})); });
addAction('Stroke width','Cycle stroke width',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{strokeWidth:s.strokeWidth>=7?2:s.strokeWidth+2})); });

function download(name, text, type='application/json') {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([text],{type})); a.download=name; a.click();
}
addAction('Export JSON','Download CRDT state',()=>download('board.crdt.json',crdt.serialize()));

async function exportSvgClone(){
  const clone=svg.cloneNode(true); clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  clone.querySelector('#handles')?.remove();
  clone.querySelector('#cursors')?.remove();
  clone.querySelector('#guides')?.remove();
  clone.querySelector('#ghosts')?.remove();
  clone.querySelector('#magicLayer')?.remove();
  clone.querySelector('#lightTrail')?.remove();
  clone.querySelector('#onion')?.remove();
  clone.querySelector('#portals')?.remove();
  const ew = svg.clientWidth || 960, eh = svg.clientHeight || 600;
  clone.setAttribute('width', ew); clone.setAttribute('height', eh);
  if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', `0 0 ${ew} ${eh}`);
  clone.querySelectorAll('.shape').forEach((n) => { n.style.transform = ''; n.classList.remove('merge-flash'); n.classList.remove('physics-body'); });
  // Built-in stickers are external SVG files; embed them so exported
  // SVG/PNG files are self-contained and stickers do not disappear.
  for(const image of clone.querySelectorAll('image')){
    const href=image.getAttribute('href');
    if(href && !href.startsWith('data:')){
      try{
        const text=await (await fetch(href)).text();
        image.setAttribute('href','data:image/svg+xml;charset=utf-8,'+encodeURIComponent(text));
      }catch(e){}
    }
  }
  return clone;
}
addAction('Export SVG','Download SVG',async()=>{
  const clone=await exportSvgClone();
  download('board.svg',new XMLSerializer().serializeToString(clone),'image/svg+xml');
});

addAction('Import','Import CRDT JSON',()=>{
  const input=document.createElement('input'); input.type='file'; input.accept='.json';
  input.onchange=async()=>{ const text=await input.files[0].text();
    const doc=WhiteboardCRDT.deserialize(me.id,text);
    for(const s of doc.snapshot()){ const {id,points,...props}=s;
      const op=crdt.addElement(s.kind,props); emit(op);
      if(points&&points.length) for(let i=0;i<points.length;i+=400)
        emit(crdt.addPoints(op.id,points.slice(i,i+400).map((p,j)=>({...p,seq:i+j,p:p.p})))); } };
  input.click();
});

const LS_KEY='crdt-whiteboard:'+room;
try{ const saved=localStorage.getItem(LS_KEY);
  if(saved){ const doc=WhiteboardCRDT.deserialize(me.id,saved);
    crdt.elements=doc.elements; crdt.clock=doc.clock;
    crdt.counter=doc.counter; render(); } }catch(e){}
setInterval(()=>{ if(!boardDirty) return; boardDirty=false;
  try{localStorage.setItem(LS_KEY,crdt.serialize());}catch(e){} },2000);
addEventListener('beforeunload',()=>{ flushDrag(); persistQueue();
  try{localStorage.setItem(LS_KEY,crdt.serialize());}catch(e){} });

addAction('Share room link','Copy room link',async()=>{
  const url=location.origin+location.pathname+'?room='+encodeURIComponent(room);
  try{ await navigator.clipboard.writeText(url); toast('Room link copied'); }catch(e){ await editText('Room link',url); }
});

addAction('Rename me','Change display name',async()=>{
  const name=await editText('Your name',me.name); if(!name) return;
  me.name=name; renderPeers();
  if(online) ws.send(JSON.stringify({type:'presence',cursor:null,selection:selected}));
  toast('You are now ' + name);
});

let gridOn=true;
addAction('Grid','Toggle dot grid',()=>{ gridOn=!gridOn;
  svg.querySelector('rect').setAttribute('fill',gridOn?'url(#dots)':'transparent'); });

try { if (localStorage.getItem('crdt-whiteboard:dark') === '1') document.body.classList.add('dark'); } catch (e) {}
addAction('Dark mode','Toggle dark mode',()=>{
  const on = document.body.classList.toggle('dark');
  try { localStorage.setItem('crdt-whiteboard:dark', on ? '1' : '0'); } catch (e) {}
  render();
});

let zoom=1, panX=0, panY=0;
function applyZoom(){
  const t=`translate(${panX},${panY}) scale(${zoom})`;
  shapesG.setAttribute('transform',t);
  document.querySelector('#onion')?.setAttribute('transform',t);
  document.querySelector('#guides')?.setAttribute('transform',t);
  cursorsG.setAttribute('transform',t);
  document.querySelector('#handles').setAttribute('transform',t);
  document.querySelector('#lightTrail')?.setAttribute('transform',t);
  $('#zoomLevel').textContent=Math.round(zoom*100)+'%';
  try { minimapDirty = true; } catch (e) {}
}
function setZoom(z){ zoom=Math.max(0.15,Math.min(2.5,z)); applyZoom(); sendPresence(); }
addAction('Zoom +','Zoom in',()=>setZoom(zoom*1.2));
addAction('Zoom -','Zoom out',()=>setZoom(zoom/1.2));
$('#zoomIn').onclick=()=>setZoom(zoom*1.2);
$('#zoomOut').onclick=()=>setZoom(zoom/1.2);
$('#zoomLevel').onclick=()=>{ panX=0; panY=0; setZoom(1); };

let snap=false;
addAction('Snap to grid','Toggle snap to 28px grid',function(){ snap=!snap;
  this.textContent=snap?'Snap to grid: on':'Snap to grid'; });
const _pos=pos;

addEventListener('keydown',(e)=>{
  if(e.target.matches('input, textarea, [contenteditable]')) return;
  if(e.ctrlKey||e.metaKey||e.altKey) return;
  if(e.key==='Escape'){ selected=null; render(); }
  const step=e.shiftKey?10:1; const s=getEl(selected);
  if(!s) return;
  const d={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];
  if(d){ e.preventDefault(); emit(crdt.move(selected,s.x+d[0],s.y+d[1])); }
});

addEventListener('keydown',(e)=>{
  if(e.target.matches('input, textarea, [contenteditable]')) return;
  if((e.metaKey||e.ctrlKey)&&(e.key==='='||e.key==='+')){ e.preventDefault(); setZoom(zoom*1.2); return; }
  if((e.metaKey||e.ctrlKey)&&e.key==='-'){ e.preventDefault(); setZoom(zoom/1.2); return; }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault();
    const label=e.shiftKey?'Redo':'Undo';
    document.querySelectorAll('.menu-item').forEach((b)=>{ if(b.textContent===label) b.click(); });
    return;
  }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='d'&&selected){
    e.preventDefault(); crdt.duplicateElement(selected).forEach(emit); }
});

addAction('Layers','Layers: visibility, lock, opacity, blend',()=>openLayersPanel());

addAction('Search','Find text',async()=>{
  const q=((await editText('Search text',''))||'').toLowerCase(); if(!q) return;
  const hits=crdt.snapshot().filter(s=>((s.alt||'')+' '+(s.text||'')).toLowerCase().includes(q));
  showPanel('<h3>'+hits.length+' match(es)</h3><ul>'+hits.map(s=>`<li>${escapeHtml(s.kind)}: ${escapeHtml(s.alt||s.text)}</li>`).join('')+'</ul>');
  if(hits[0]){ selected=hits[0].id; render(); }
});

addAction('Stats','Board statistics',()=>{
  const items=crdt.snapshot(); const byKind={};
  items.forEach(s=>byKind[s.kind]=(byKind[s.kind]||0)+1);
  showPanel('<h3>Board stats</h3><p>'+items.length+' elements · clock '+crdt.clock+
    ' · '+crdt.seenOps.size+' ops seen · '+queue.length+' queued</p><ul>'+
    Object.entries(byKind).map(([k,v])=>`<li>${escapeHtml(k)}: ${v}</li>`).join('')+'</ul>');
});

addAction('Flowchart template','Insert flowchart template',()=>{
  const a=crdt.addElement('rect',{x:220,y:140,w:200,h:90,color:'#7c3aed',fill:'#7c3aed22',text:'Start',z:1}); emit(a);
  const b=crdt.addElement('rect',{x:220,y:320,w:200,h:90,color:'#0891b2',fill:'#0891b222',text:'Process',z:2}); emit(b);
  emit(crdt.addElement('arrow',{x:320,y:230,x2:320,y2:320,color:'#14161f',z:3}));
  emit(crdt.addElement('text',{x:245,y:195,text:'Start',color:'#14161f',z:4}));
  emit(crdt.addElement('text',{x:235,y:375,text:'Process',color:'#14161f',z:5}));
});
addAction('Retro template','Insert retro template',()=>{
  [['Went well',180,'#16a34a'],['To improve',440,'#ea580c'],['Actions',700,'#2563eb']]
  .forEach(([label,x,color])=>{
    emit(crdt.addElement('sticky',{x,y:150,w:220,h:260,text:label,color,z:1}));
    emit(crdt.addElement('text',{x:x+16,y:190,text:label,color:'#14161f',z:2}));
  });
});

addAction('Seed demo shapes','Seed demo shapes',()=>{
  const cx=Math.max(90,Math.min(420,innerWidth/2-150));
  emit(crdt.addElement('ellipse',{x:cx,y:150,w:260,h:160,color:'#e11d48',fill:'#e11d4822',z:1}));
  emit(crdt.addElement('text',{x:cx+40,y:240,text:'CRDT demo',color:'#14161f',z:2}));
  emit(crdt.addElement('arrow',{x:cx+280,y:230,x2:cx+430,y2:230,color:'#0891b2',z:3}));
  emit(crdt.addElement('sticky',{x:Math.min(cx+450,Math.max(70,innerWidth-230)),y:340,w:190,h:150,text:'merge me',color:'#f59e0b',z:4}));
});

addAction('Clear board','Delete everything (tombstones)',()=>{
  if(confirm('Clear the whole board for everyone?')) crdt.clearBoard().forEach(emit);
});

/* Undo/redo via inverse field writes (still plain CRDT ops). */
const undoStack=[], redoStack=[];
function snapshotFields(id){ const s=getEl(id); return s?{...s}:null; }
function pushUndoCreation(ids){
  undoStack.push({ids:[...ids],fieldsList:ids.map(()=>({deleted:true}))});
  redoStack.length=0;
}
function applyUndoItem(item, targetStack){
  const ids=item.ids||[item.id];
  const fieldsList=item.fieldsList||[item.fields];
  targetStack.push({ids,fieldsList:ids.map((id)=>snapshotFields(id))});
  ids.forEach((id,i)=>{
    const {id:_drop,points,kind,...props}=fieldsList[i]||{deleted:true};
    emit(crdt.setProps(id,props));
  });
}
addAction('Undo','Undo last change (including drawing)',()=>{
  const item=undoStack.pop(); if(!item) { toast('Nothing to undo'); return; }
  applyUndoItem(item, redoStack);
});
addAction('Redo','Redo',()=>{
  const item=redoStack.pop(); if(!item) return;
  applyUndoItem(item, undoStack);
});
svg.addEventListener('pointerdown',(e)=>{ if(panToolActive() || e.button===1) return; if(selected)
  undoStack.push({id:selected,fields:snapshotFields(selected)}); },true);

/* Resize + rotate handles for the selected element. Stickers keep their
   aspect ratio while resizing so artwork is never stretched or cropped. */
const handlesG=document.querySelector('#handles');
const rotateLine=el('line',{stroke:'#7c3aed','stroke-width':2,'stroke-dasharray':'4 4'});
const handle=el('rect',{width:16,height:16,rx:4,fill:'#7c3aed',stroke:'#fff','stroke-width':2,style:'cursor:nwse-resize'});
const rotateHandle=el('circle',{r:10,fill:'#fff',stroke:'#7c3aed','stroke-width':3,class:'rotate-handle'});
const rotateIcon=el('text',{'text-anchor':'middle',fill:'#7c3aed','font-size':13,'font-weight':800,class:'rotate-handle'});
rotateIcon.textContent='↻';
handlesG.append(rotateLine,handle,rotateHandle,rotateIcon);
function updateHandle() {
  const s = getEl(selected);
  const hidden = tool !== 'select' || !s || s.kind === 'stroke' || s.kind === 'text';
  for (const node of [handle,rotateHandle,rotateIcon,rotateLine]) {
    if (hidden) node.setAttribute('display', 'none');
    else node.removeAttribute('display');
  }
  if (hidden) return;
  const cx=s.x+Math.abs(s.w)/2, top=s.y;
  handle.setAttribute('x', s.x + Math.abs(s.w) - 8);
  handle.setAttribute('y', s.y + Math.abs(s.h) - 8);
  rotateLine.setAttribute('x1',cx); rotateLine.setAttribute('y1',top);
  rotateLine.setAttribute('x2',cx); rotateLine.setAttribute('y2',top-34);
  rotateHandle.setAttribute('cx',cx); rotateHandle.setAttribute('cy',top-42);
  rotateIcon.setAttribute('x',cx); rotateIcon.setAttribute('y',top-37);
}
handle.addEventListener('pointerdown',(e)=>{ if (tool !== 'select') return; e.stopPropagation();
  const s=getEl(selected); if(!s) return;
  drag={mode:'resize',id:selected,start:pos(e),orig:{...s}}; });
const startRotate=(e)=>{ if (tool !== 'select') return; e.stopPropagation();
  const s=getEl(selected); if(!s) return;
  drag={mode:'rotate',id:selected,orig:{...s},
    center:{x:s.x+Math.abs(s.w)/2,y:s.y+Math.abs(s.h)/2}}; };
rotateHandle.addEventListener('pointerdown',startRotate);
rotateIcon.addEventListener('pointerdown',startRotate);
svg.addEventListener('pointermove',(e)=>{
  if(!drag) return;
  const p=pos(e);
  if(drag.mode==='resize'){
    if(drag.orig.kind==='sticker'){
      const aspect=Math.max(.1,Math.abs(drag.orig.w)/Math.max(1,Math.abs(drag.orig.h)));
      const w=Math.max(36,drag.orig.w+p.x-drag.start.x);
      emitDrag(crdt.resize(drag.id,w,w/aspect));
    } else {
      emitDrag(crdt.resize(drag.id,Math.max(20,drag.orig.w+p.x-drag.start.x),
        Math.max(20,drag.orig.h+p.y-drag.start.y)));
    }
  } else if(drag.mode==='rotate'){
    let angle=Math.atan2(p.y-drag.center.y,p.x-drag.center.x)*180/Math.PI+90;
    if(e.shiftKey) angle=Math.round(angle/15)*15;
    angle=((angle%360)+360)%360;
    emitDrag(crdt.setProps(drag.id,{rotation:Math.round(angle*10)/10}));
  }
});

addAction('Send reaction','Send a reaction',()=>sendReaction('👏'));

addAction('Save sticker to my pack','Save selected custom sticker privately',async()=>{
  const s=getEl(selected);
  if(!s||s.kind!=='sticker'||!s.assetData){ toast('Select a custom sticker first'); return; }
  let pack=customPacks.find((item)=>item.name==='Saved stickers');
  if(!pack){
    if(customPacks.length>=CustomStickers.LIMITS.maxPacks){ toast('Private pack limit reached'); return; }
    pack={id:`custom-${Date.now().toString(36)}-saved`,name:'Saved stickers',createdAt:Date.now(),visibility:'private',stickers:[]};
  }
  if(pack.stickers.some((item)=>item.assetHash===s.assetHash)){ toast('Already in Saved stickers'); return; }
  if(pack.stickers.length>=CustomStickers.LIMITS.maxStickersPerPack){ toast('Saved stickers pack is full'); return; }
  pack.stickers.push({id:s.stickerId,name:s.text||'Saved sticker',assetData:s.assetData,
    assetHash:s.assetHash,width:Math.round(Math.abs(s.w)),height:Math.round(Math.abs(s.h)),
    aspect:Math.abs(s.w)/Math.max(1,Math.abs(s.h)),packId:pack.id});
  await CustomStickers.saveCustomPack(pack);
  customPacks=await CustomStickers.listCustomPacks();
  toast('Saved privately in this browser');
});
addAction('Report sticker','Report and remove selected custom sticker',()=>{
  const s=getEl(selected);
  if(!s||!s.assetHash){ toast('Select a custom sticker first'); return; }
  toggleStickerPanel(true);
  $('#stickerReport').classList.remove('hidden');
  $('#reportReason').focus();
});

const minimap=document.createElement('canvas');
minimap.width=180; minimap.height=110;
minimap.className='minimap'; minimap.title='Minimap — click to jump there';
minimap.setAttribute('aria-hidden','true');
document.querySelector('#stage').appendChild(minimap);
let minimapDirty=true, minimapView=null;
function elementBounds(s){
  if(s.kind==='stroke' && s.points && s.points.length){
    const xs=s.points.map(pt=>pt.x+s.x), ys=s.points.map(pt=>pt.y+s.y);
    return {x:Math.min(...xs),y:Math.min(...ys),
      w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
  }
  if(s.kind==='line'||s.kind==='arrow')
    return {x:Math.min(s.x,s.x2),y:Math.min(s.y,s.y2),
      w:Math.abs(s.x2-s.x),h:Math.abs(s.y2-s.y)};
  return {x:s.x,y:s.y,w:Math.abs(s.w)||40,h:Math.abs(s.h)||24};
}
function drawMinimap(){
  const ctx=minimap.getContext('2d'); ctx.clearRect(0,0,180,110);
  const items=crdt.snapshot();
  let minX=0,minY=0,maxX=1200,maxY=760;
  for(const s of items){ const b=elementBounds(s);
    minX=Math.min(minX,b.x); minY=Math.min(minY,b.y);
    maxX=Math.max(maxX,b.x+b.w); maxY=Math.max(maxY,b.y+b.h); }
  const scale=Math.min(168/(maxX-minX),98/(maxY-minY));
  minimapView={minX,minY,scale};
  const X=(x)=>6+(x-minX)*scale, Y=(y)=>6+(y-minY)*scale;
  for(const s of items){
    if(s.kind==='text'||s.kind==='comment'||s.kind==='layer') continue;
    const b=elementBounds(s);
    ctx.globalAlpha=s.kind==='frame'?0.25:0.8; ctx.fillStyle=s.color;
    ctx.beginPath();
    ctx.roundRect(X(b.x),Y(b.y),Math.max(3,b.w*scale),Math.max(3,b.h*scale),2);
    ctx.fill();
    if(s.kind==='frame'){ ctx.globalAlpha=0.9; ctx.strokeStyle=s.color;
      ctx.setLineDash([3,2]); ctx.stroke(); ctx.setLineDash([]); }
  }
  // Viewport rectangle: what this screen currently sees.
  const stage=document.querySelector('#stage').getBoundingClientRect();
  ctx.globalAlpha=1; ctx.strokeStyle='#7c3aed'; ctx.lineWidth=1.6;
  const vx=X(-panX/zoom), vy=Y(-panY/zoom);
  const vw=(stage.width/zoom)*scale, vh=(stage.height/zoom)*scale;
  const cx0=Math.max(1,vx), cy0=Math.max(1,vy);
  ctx.strokeRect(cx0,cy0,Math.min(179,vx+vw)-cx0,Math.min(109,vy+vh)-cy0);
}
setInterval(()=>{ if(!minimapDirty) return; minimapDirty=false; drawMinimap(); },400);
minimap.addEventListener('pointerdown',(e)=>{
  if(!minimapView) return;
  const r=minimap.getBoundingClientRect();
  const wx=minimapView.minX+(e.clientX-r.left-6)/minimapView.scale;
  const wy=minimapView.minY+(e.clientY-r.top-6)/minimapView.scale;
  const stage=document.querySelector('#stage').getBoundingClientRect();
  panX=stage.width/2-wx*zoom; panY=stage.height/2-wy*zoom;
  applyZoom(); sendPresence(); minimapDirty=true;
});

const multiSel=new Set();
svg.addEventListener('pointerdown',(e)=>{
  if(panToolActive() || e.button===1) return;
  const id=e.target.dataset&&e.target.dataset.id;
  if(e.shiftKey&&id){ multiSel.has(id)?multiSel.delete(id):multiSel.add(id); }
},true);
addAction('Align left','Align multi-selected (shift-click) left',()=>{
  const items=crdt.snapshot().filter(s=>multiSel.has(s.id));
  if(items.length<2) return;
  const minX=Math.min(...items.map(s=>s.x));
  items.forEach(s=>emit(crdt.move(s.id,minX,s.y)));
});
addAction('Align top','Align multi-selected top',()=>{
  const items=crdt.snapshot().filter(s=>multiSel.has(s.id));
  if(items.length<2) return;
  const minY=Math.min(...items.map(s=>s.y));
  items.forEach(s=>emit(crdt.move(s.id,s.x,minY)));
});

addAction('Text larger','Bigger text',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{fontSize:Math.min(72,s.fontSize+4)})); });
addAction('Text smaller','Smaller text',()=>{ const s=getEl(selected);
  if(s) emit(crdt.setProps(selected,{fontSize:Math.max(10,s.fontSize-4)})); });

addAction('Export PNG','Download PNG',async()=>{
  const clone=await exportSvgClone();
  const img=new Image();
  img.onerror=()=>toast('PNG export failed — try Export SVG instead');
  img.onload=()=>{ const c=document.createElement('canvas');
    c.width=svg.clientWidth; c.height=svg.clientHeight;
    const ctx=c.getContext('2d'); ctx.fillStyle='#f6f7fb'; ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(img,0,0,c.width,c.height);
    const a=document.createElement('a'); a.href=c.toDataURL('image/png');
    a.download='board.png'; a.click(); toast('PNG downloaded'); };
  img.src='data:image/svg+xml;charset=utf-8,'+
    encodeURIComponent(new XMLSerializer().serializeToString(clone));
});

const opHistory=[];
const _emit=emit;
emit=function(op){ opHistory.unshift(op.type+' '+(op.kind||'')+' '+op.id.split(':').slice(0,2).join(':'));
  if(opHistory.length>30) opHistory.pop(); _emit(op); };
addAction('History','Recent local ops',()=>{
  showPanel('<h3>Recent ops</h3><ul>'+(opHistory.map(h=>`<li>${escapeHtml(h)}</li>`).join('')||'<li>none yet</li>')+'</ul>');
});

setInterval(()=>{ if(online) $('#status').textContent=
  'live · '+crdt.snapshot().length+' elements · '+(peers.size+1)+' here'; },1000);

setInterval(()=>{ if (peers.size) renderCursors(); },4000);


svg.addEventListener('wheel',(e)=>{
  if(!e.shiftKey) return;
  e.preventDefault(); panX-=e.deltaX; panY-=e.deltaY; applyZoom();
},{passive:false});

/* ---------- presenter + follow ---------- */
let presenting = false, presentIndex = 0, followId = null;
const sortedFrames = () => snapshot().filter((i) => i.kind === 'frame')
  .sort((a, b) => (a.x - b.x) || (a.y - b.y));
function animateViewport(targetPanX, targetPanY, targetZoom) {
  const from = { panX, panY, zoom }, start = performance.now(), dur = 480;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const e = 1 - Math.pow(1 - t, 3);
    panX = from.panX + (targetPanX - from.panX) * e;
    panY = from.panY + (targetPanY - from.panY) * e;
    zoom = from.zoom + (targetZoom - from.zoom) * e;
    applyZoom();
    // Followers should glide with the presenter, not jump at the end.
    if (!step.lastPresence || now - step.lastPresence > 90) {
      step.lastPresence = now; sendPresence();
    }
    if (t < 1) requestAnimationFrame(step); else sendPresence();
  };
  requestAnimationFrame(step);
}
function fitFrame(frame) {
  const stage = document.querySelector('#stage').getBoundingClientRect();
  const z = Math.max(0.15, Math.min(2.5,
    Math.min(stage.width / (Math.abs(frame.w) + 90),
      stage.height / (Math.abs(frame.h) + 150))));
  animateViewport(stage.width / 2 - (frame.x + frame.w / 2) * z,
    stage.height / 2 - (frame.y + frame.h / 2) * z, z);
}
function showPresentFrame(i) {
  const frames = sortedFrames();
  if (!frames.length) return;
  presentIndex = Math.max(0, Math.min(frames.length - 1, i));
  document.querySelector('#presentLabel').textContent =
    `${frames[presentIndex].text || 'Frame'} · ${presentIndex + 1} / ${frames.length}`;
  fitFrame(frames[presentIndex]);
}
function setPresenting(on) {
  const frames = sortedFrames();
  if (on && !frames.length) {
    toast('Add a frame first (F), then present frame by frame'); return;
  }
  presenting = on; selected = null;
  document.body.classList.toggle('presenting', on);
  document.querySelector('#presentBar').classList.toggle('hidden', !on);
  if (on) showPresentFrame(0);
  sendPresence(); render();
}
addAction('Present frames', 'Present frame by frame (arrow keys)', () => setPresenting(true));
document.querySelector('#presentNext').onclick = () => showPresentFrame(presentIndex + 1);
document.querySelector('#presentPrev').onclick = () => showPresentFrame(presentIndex - 1);
document.querySelector('#presentExit').onclick = () => setPresenting(false);
addEventListener('keydown', (e) => {
  if (!presenting) return;
  if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); showPresentFrame(presentIndex + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); showPresentFrame(presentIndex - 1); }
  else if (e.key === 'Escape') setPresenting(false);
});
function applyRemoteViewport(vp) {
  panX = vp.panX; panY = vp.panY; zoom = vp.zoom; applyZoom();
}
addAction('Follow presenter', 'Follow a presenter\'s viewport', function () {
  if (followId) {
    followId = null; this.textContent = 'Follow presenter';
    toast('Stopped following'); return;
  }
  const peersList = [...peers.values()];
  const target = peersList.find((peer) => peer.viewport && peer.viewport.presenting);
  if (!target) {
    toast(peersList.length
      ? 'Nobody is presenting yet — ask a friend to Present frames'
      : 'Nobody else is in this room yet');
    return;
  }
  followId = target.id;
  this.textContent = 'Stop following';
  if (target.viewport) applyRemoteViewport(target.viewport);
  toast(`Following ${target.name} — your view moves with theirs`);
});

/* ---------- comments panel ---------- */
addAction('Comments', 'All comment pins', () => {
  const comments = snapshot().filter((i) => i.kind === 'comment')
    .sort((a, b) => (a.resolved - b.resolved) || (a.x - b.x));
  showPanel('<h3>Comments (' + comments.filter((c) => !c.resolved).length + ' open)</h3>' +
    (comments.length ? '<ul>' + comments.map((c) =>
      `<li data-comment="${escapeHtml(c.id)}">${c.resolved ? '✓' : '💬'} ${escapeHtml(c.text || 'Comment')} ` +
      `<button data-resolve="${escapeHtml(c.id)}" class="btn btn-outline" style="height:24px;padding:0 8px;font-size:11px">${c.resolved ? 'Reopen' : 'Resolve'}</button></li>`
    ).join('') + '</ul>' : '<p>No comments yet. Press C and click the board.</p>'));
  document.querySelectorAll('[data-comment]').forEach((li) => {
    li.onclick = (e) => {
      if (e.target.dataset.resolve) return;
      const c = getEl(li.dataset.comment); if (!c) return;
      selected = c.id;
      const stage = document.querySelector('#stage').getBoundingClientRect();
      animateViewport(stage.width / 2 - c.x * zoom, stage.height / 2 - c.y * zoom, zoom);
      render();
    };
  });
  document.querySelectorAll('[data-resolve]').forEach((btn) => {
    btn.onclick = () => {
      const c = getEl(btn.dataset.resolve);
      if (c) emit(crdt.setProps(c.id, { resolved: !c.resolved }));
      document.querySelectorAll('.menu-item').forEach((b) => {
        if (b.textContent === 'Comments') b.click();
      });
    };
  });
});

/* ---------- templates ---------- */
addAction('Design sprint template', 'Three frames: problem, ideas, decision', () => {
  const stages = [['1 · Problem', '#e11d48'], ['2 · Ideas', '#7c3aed'], ['3 · Decision', '#16a34a']];
  stages.forEach(([label, color], i) => {
    const x = 120 + i * 720;
    emit(crdt.addElement('frame', { x, y: 130, w: 640, h: 440, text: label, color, z: -900 + i }));
    emit(crdt.addElement('sticky', { x: x + 40, y: 190, w: 220, h: 150,
      text: i === 0 ? 'Who hurts?' : i === 1 ? 'Wild idea…' : 'We ship…', color, z: 10 + i }));
    emit(crdt.addElement('sticky', { x: x + 300, y: 190, w: 220, h: 150,
      text: i === 0 ? 'Evidence?' : i === 1 ? 'Sketch it' : 'Owner + date', color, z: 20 + i }));
  });
  toast('Design sprint ready — Present frames to walk through it');
});
addAction('Mind map template', 'Central idea with branches', () => {
  const cx = 640, cy = 400;
  emit(crdt.addElement('ellipse', { x: cx - 130, y: cy - 70, w: 260, h: 140,
    color: '#ff0fa3', fill: '#ff0fa322', z: 5 }));
  emit(crdt.addElement('text', { x: cx - 62, y: cy + 9, text: 'Big idea', color: '#14161f', z: 6 }));
  ['Users', 'Tech', 'Money', 'Risks', 'Launch', 'Wow'].forEach((label, i) => {
    const ang = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(ang) * 360, y = cy + Math.sin(ang) * 240;
    emit(crdt.addElement('arrow', { x: cx, y: cy, x2: x, y2: y, color: '#007dff', z: 4 }));
    emit(crdt.addElement('sticky', { x: x - 80, y: y - 45, w: 160, h: 90,
      text: label, color: '#f59e0b', z: 7 }));
  });
});

/* ---------- export PDF (minimal hand-rolled PDF with embedded JPEG) ---------- */
function makePdf(jpeg, imgW, imgH) {
  const pageW = 842, pageH = 595; // A4 landscape points
  const scale = Math.min(pageW / imgW, pageH / imgH);
  const w = Math.round(imgW * scale), h = Math.round(imgH * scale);
  const x = Math.round((pageW - w) / 2), y = Math.round((pageH - h) / 2);
  const enc = new TextEncoder();
  const parts = []; const offsets = []; let len = 0;
  const push = (data) => { const b = typeof data === 'string' ? enc.encode(data) : data;
    parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); push(body); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
    '/Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>');
  offsets[4] = len;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
    `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg); push('\nendstream\nendobj\n');
  const content = `q ${w} 0 0 ${h} ${x} ${y} cm /Im Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xrefAt = len;
  push('xref\n0 6\n0000000000 65535 f \n');
  for (let n = 1; n <= 5; n++) push(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
addAction('Export PDF', 'Download PDF', async () => {
  const clone = await exportSvgClone();
  const img = new Image();
  img.onerror = () => toast('PDF export failed — try Export PNG instead');
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = svg.clientWidth * 2; c.height = svg.clientHeight * 2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob(async (blob) => {
      if (!blob) { toast('PDF export failed — try Export PNG instead'); return; }
      const jpeg = new Uint8Array(await blob.arrayBuffer());
      const a = document.createElement('a');
      a.href = URL.createObjectURL(makePdf(jpeg, c.width, c.height));
      a.download = 'board.pdf'; a.click();
      toast('PDF downloaded');
    }, 'image/jpeg', 0.92);
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(new XMLSerializer().serializeToString(clone));
});

/* ---------- stop-motion animation (frames = animation frames) ---------- */
let onionOn = false, animFps = 8, playing = false, playTimer = null;
const frameContents = (frame) => {
  const hidden = new Set(snapshot()
    .filter((i) => i.kind === 'layer' && i.visible === false).map((i) => i.id));
  return snapshot().filter((item) => {
    if (item.id === frame.id || item.kind === 'frame' || item.kind === 'layer') return false;
    if (item.layerId && hidden.has(item.layerId)) return false;
    const b = elementBounds(item);
    return b.x < frame.x + Math.abs(frame.w) && b.x + b.w > frame.x &&
      b.y < frame.y + Math.abs(frame.h) && b.y + b.h > frame.y;
  });
};
function currentAnimFrame() {
  const frames = sortedFrames();
  if (!frames.length) return null;
  const sel = getEl(selected);
  if (sel && sel.kind === 'frame') return sel;
  if (sel) {
    const host = frames.find((f) => frameContents(f).some((i) => i.id === sel.id));
    if (host) return host;
  }
  return frames[frames.length - 1];
}
function renderOnion() {
  const g = document.querySelector('#onion');
  if (!g) return;
  g.innerHTML = '';
  if (!onionOn) return;
  const frames = sortedFrames();
  const current = currentAnimFrame();
  if (!current || frames.length < 2) return;
  const idx = frames.findIndex((f) => f.id === current.id);
  // Previous frame ghosted warm, next frame ghosted cool — classic onion skin.
  for (const [other, tint] of [[frames[idx - 1], '#e11d48'], [frames[idx + 1], '#007dff']]) {
    if (!other) continue;
    const dx = current.x - other.x, dy = current.y - other.y;
    for (const item of frameContents(other)) {
      const node = buildNode(item);
      if (!node) continue;
      node.querySelectorAll('*').forEach((n) => n.removeAttribute('data-id'));
      node.removeAttribute('data-id');
      const wrap = el('g', { transform: `translate(${dx},${dy})`, opacity: 0.32 });
      wrap.style.filter = `drop-shadow(0 0 0 ${tint}) saturate(1.6)`;
      wrap.appendChild(node);
      g.appendChild(wrap);
    }
    const outline = el('rect', { x: current.x, y: current.y,
      width: Math.abs(current.w), height: Math.abs(current.h), rx: 18,
      fill: 'none', stroke: tint, 'stroke-width': 1.5, 'stroke-dasharray': '3 6', opacity: 0.55 });
    g.appendChild(outline);
  }
}
async function frameImage(frame, width = 960) {
  const clone = await exportSvgClone();
  const frameIds = new Set(sortedFrames().map((f) => f.id));
  clone.querySelectorAll('[data-id]').forEach((n) => {
    if (frameIds.has(n.getAttribute('data-id'))) n.remove();
  });
  clone.querySelector('#onion')?.remove();
  clone.querySelector('#shapes')?.removeAttribute('transform');
  const w = Math.max(1, Math.abs(frame.w)), h = Math.max(1, Math.abs(frame.h));
  clone.setAttribute('viewBox', `${frame.x} ${frame.y} ${w} ${h}`);
  clone.setAttribute('width', width);
  clone.setAttribute('height', Math.max(1, Math.min(4096, Math.round(width * h / w))));
  const bg = document.createElementNS(SVGNS, 'rect');
  bg.setAttribute('x', frame.x); bg.setAttribute('y', frame.y);
  bg.setAttribute('width', w); bg.setAttribute('height', h);
  bg.setAttribute('fill', '#ffffff');
  clone.insertBefore(bg, clone.querySelector('#shapes'));
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve; img.onerror = reject;
    img.src = 'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(new XMLSerializer().serializeToString(clone));
  });
  return img;
}
function drawImageFit(ctx, img, cw, ch) {
  const iw = img.naturalWidth || cw, ih = img.naturalHeight || ch;
  const s = Math.min(cw / iw, ch / ih);
  ctx.drawImage(img, (cw - iw * s) / 2, (ch - ih * s) / 2, iw * s, ih * s);
}
async function playAnimation() {
  const frames = sortedFrames();
  if (!frames.length) { toast('Add frames first (F) — each frame is one animation frame'); return; }
  const images = [];
  for (const f of frames) images.push(await frameImage(f));
  const overlay = document.querySelector('#playback');
  const canvas = document.querySelector('#playbackCanvas');
  canvas.width = images[0].naturalWidth || 960;
  canvas.height = images[0].naturalHeight || 600;
  const ctx = canvas.getContext('2d');
  overlay.classList.remove('hidden');
  playing = true;
  let i = 0;
  const tick = () => {
    if (!playing) return;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawImageFit(ctx, images[i], canvas.width, canvas.height);
    document.querySelector('#playbackLabel').textContent =
      `${frames[i].text || 'Frame'} · ${i + 1} / ${frames.length} · ${animFps} fps · click or Esc to stop`;
    i = (i + 1) % images.length;
    playTimer = setTimeout(tick, 1000 / animFps);
  };
  tick();
}
function stopAnimation() {
  playing = false; clearTimeout(playTimer);
  document.querySelector('#playback').classList.add('hidden');
}
document.querySelector('#playback').addEventListener('click', stopAnimation);
addEventListener('keydown', (e) => { if (playing && e.key === 'Escape') stopAnimation(); });
async function exportSpriteSheet() {
  const frames = sortedFrames();
  if (!frames.length) { toast('Add frames first (F)'); return; }
  const images = [];
  for (const f of frames) images.push(await frameImage(f, 480));
  const cols = Math.ceil(Math.sqrt(images.length));
  const rows = Math.ceil(images.length / cols);
  const cw = Math.max(...images.map((i) => i.naturalWidth || 480));
  const ch = Math.max(...images.map((i) => i.naturalHeight || 300));
  const canvas = document.createElement('canvas');
  canvas.width = cols * cw; canvas.height = rows * ch;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  images.forEach((img, i) => {
    ctx.save(); ctx.translate((i % cols) * cw, Math.floor(i / cols) * ch);
    drawImageFit(ctx, img, cw, ch); ctx.restore();
  });
  canvas.toBlob((blob) => {
    if (!blob) { toast('Sprite sheet export failed'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'animation-sprite-sheet.png'; a.click();
    toast(`Sprite sheet exported (${frames.length} frames)`);
  }, 'image/png');
}
async function exportAnimationWebm() {
  const frames = sortedFrames();
  if (!frames.length) { toast('Add frames first (F)'); return; }
  if (!window.MediaRecorder) { toast('WebM not supported here — exporting sprite sheet instead'); return exportSpriteSheet(); }
  const images = [];
  for (const f of frames) images.push(await frameImage(f));
  const canvas = document.createElement('canvas');
  canvas.width = images[0].naturalWidth || 960;
  canvas.height = images[0].naturalHeight || 600;
  const ctx = canvas.getContext('2d');
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime || !canvas.captureStream) {
    toast('WebM not supported here — exporting sprite sheet instead');
    return exportSpriteSheet();
  }
  const recorder = new MediaRecorder(canvas.captureStream(animFps), { mimeType: mime });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  for (let loop = 0; loop < 2; loop++) {
    for (const img of images) {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawImageFit(ctx, img, canvas.width, canvas.height);
      await new Promise((r) => setTimeout(r, 1000 / animFps));
    }
  }
  recorder.stop(); await done;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
  a.download = 'animation.webm'; a.click();
  toast(`Animation exported (${frames.length} frames, ${animFps} fps)`);
}
function addAnimFrame(duplicate) {
  const frames = sortedFrames();
  const last = frames[frames.length - 1];
  const base = last || { x: 110, y: 95, w: 640, h: 400 };
  const x = last ? last.x + Math.abs(last.w) + 60 : base.x;
  const op = crdt.addElement('frame', { x, y: base.y, w: Math.abs(base.w),
    h: Math.abs(base.h), text: `Frame ${frames.length + 1}`,
    color: ink, z: -1000 + frames.length });
  emit(op); selected = op.id;
  if (duplicate && last) {
    for (const item of frameContents(last)) {
      const ops = crdt.duplicateElement(item.id, x - last.x, 0);
      if (ops) ops.forEach(emit);
    }
  }
  fitFrame(getEl(op.id));
  renderOnion();
  toast(duplicate && last ? 'Frame duplicated — nudge things, onion skin guides you'
    : 'New frame — draw the next pose');
}
addAction('Animation', 'Stop-motion: onion skin, playback, export', () => {
  const frames = sortedFrames();
  const current = currentAnimFrame();
  showPanel(`<h3>Stop-motion animation</h3>
    <p>${frames.length} frame(s)${current ? ` · current: ${escapeHtml(current.text || 'Frame')}` : ''}.
    Each frame on the board is one animation frame, left to right.</p>
    <div class="anim-controls">
      <div class="row">
        <button class="btn btn-primary" data-anim="play">▶ Play</button>
        <button class="btn btn-outline" data-anim="onion" aria-pressed="${onionOn}">${onionOn ? 'Onion skin: on' : 'Onion skin: off'}</button>
      </div>
      <label>FPS <input type="range" min="1" max="24" step="1" value="${animFps}" data-anim="fps">
        <output>${animFps}</output></label>
      <div class="row">
        <button class="btn btn-outline" data-anim="add">+ Blank frame</button>
        <button class="btn btn-outline" data-anim="dup">Duplicate frame</button>
      </div>
      <div class="row">
        <button class="btn btn-outline" data-anim="webm">Export WebM</button>
        <button class="btn btn-outline" data-anim="sprite">Sprite sheet</button>
      </div>
    </div>`);
  document.querySelectorAll('[data-anim]').forEach((node) => {
    const action = node.dataset.anim;
    if (action === 'fps') {
      node.addEventListener('input', () => {
        animFps = Number(node.value);
        node.nextElementSibling.textContent = animFps;
      });
      return;
    }
    node.onclick = () => {
      if (action === 'play') playAnimation();
      else if (action === 'onion') {
        onionOn = !onionOn; renderOnion();
        node.textContent = onionOn ? 'Onion skin: on' : 'Onion skin: off';
        node.setAttribute('aria-pressed', String(onionOn));
        toast(onionOn ? 'Onion skin on — previous frame ghosts through' : 'Onion skin off');
      } else if (action === 'add') addAnimFrame(false);
      else if (action === 'dup') addAnimFrame(true);
      else if (action === 'webm') exportAnimationWebm();
      else if (action === 'sprite') exportSpriteSheet();
    };
  });
});
window.__board.animation = { playAnimation, stopAnimation, exportSpriteSheet,
  exportAnimationWebm, addAnimFrame,
  setOnion(on) { onionOn = on; renderOnion(); },
  get onionOn() { return onionOn; }, get playing() { return playing; },
  focusFrame(i) { const f = sortedFrames()[i]; if (f) { selected = f.id; fitFrame(f); renderOnion(); } } };
