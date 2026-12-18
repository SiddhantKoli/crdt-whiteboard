'use strict';
/* Client: local CRDT replica + WebSocket relay + presence.
   Offline = socket closed on purpose; ops queue locally and replay on
   reconnect. Because apply() is idempotent/commutative, replay order
   vs. peers' ops does not matter — replicas converge. */

const params = new URLSearchParams(location.search);
const NAMES = ['Aarav', 'Meera', 'Kabir', 'Zoya', 'Dev', 'Ira'];
const COLORS = ['#7c3aed', '#e11d48', '#0891b2', '#16a34a', '#ea580c', '#2563eb'];
const me = {
  id: params.get('id') || Math.random().toString(36).slice(2, 9),
  name: params.get('name') || NAMES[Math.floor(Math.random() * NAMES.length)],
  color: params.get('color') || COLORS[Math.floor(Math.random() * COLORS.length)],
};
const room = params.get('room') || 'main';
const crdt = new WhiteboardCRDT(me.id);

let ws = null, online = false, queue = [], tool = 'select', ink = '#7c3aed', manualOffline = false;
let reconnectAttempt = 0, reconnectTimer = null;
let selected = null, drag = null, peers = new Map();

const $ = (s) => document.querySelector(s);
/* Peer names/colours and element text come from other clients — never
   interpolate them into innerHTML unescaped. */
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#7c3aed');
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
    `&name=${encodeURIComponent(me.name)}&color=${encodeURIComponent(me.color)}`);
  ws.onopen = () => {
    online = true; reconnectAttempt = 0; renderStatus();
    const pending = queue; queue = [];
    ws.send(JSON.stringify({ type: 'hello', seen: [...crdt.seenOps] }));
    pending.forEach((op) => ws.send(JSON.stringify({ type: 'op', op })));
    renderStatus();
  };
  ws.onclose = () => {
    online = false; renderStatus();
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
    else if (msg.type === 'presence-join') { peers.set(msg.peer.id, msg.peer); renderPeers(); }
    else if (msg.type === 'presence-leave') { peers.delete(msg.peer.id); renderPeers(); renderCursors(); }
    else if (msg.type === 'presence') {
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
        selection: msg.selection, seenAt: Date.now(), recvAt: now, vx, vy,
        display: prev.display || (msg.cursor ? { ...msg.cursor } : null) });
      renderPeers(); renderCursors();
    }
  };
}
function sendOp(op) {
  if (online && ws.readyState === 1) ws.send(JSON.stringify({ type: 'op', op }));
  else { queue.push(op); renderStatus(); }
}
function emit(op) { render(); sendOp(op); }
/* Dragging fires pointermove ~60-120x/sec; broadcasting an op for each
   floods the relay and every peer's render loop. Throttle drag ops to
   ~30/sec and always flush the final position on pointerup, so the
   resting state is exact. Local replica already applied the op inside
   the CRDT call, so local feedback stays at full frame rate. */
let lastDragEmit = 0, pendingDragOp = null, dragTimer = null;
function emitDrag(op) {
  render();
  const now = performance.now();
  if (now - lastDragEmit >= 33) {
    lastDragEmit = now; pendingDragOp = null; sendOp(op); return;
  }
  pendingDragOp = op;
  clearTimeout(dragTimer);
  dragTimer = setTimeout(() => {
    if (pendingDragOp) { lastDragEmit = performance.now(); sendOp(pendingDragOp); pendingDragOp = null; }
  }, 34);
}
function flushDrag() {
  clearTimeout(dragTimer);
  if (pendingDragOp) { sendOp(pendingDragOp); pendingDragOp = null; }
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
function snapshot() {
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
function buildNode(s) {
    let node;
    const common = { class: 'shape' + (s.id === selected ? ' selected' : ''), 'data-id': s.id };
    if (s.kind === 'rect') {
      node = el('rect', { ...common, x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
        rx: 14, fill: s.fill, stroke: s.color, 'stroke-width': s.strokeWidth });
    } else if (s.kind === 'ellipse') {
      node = el('ellipse', { ...common, cx: s.x + s.w / 2, cy: s.y + s.h / 2,
        rx: Math.abs(s.w) / 2, ry: Math.abs(s.h) / 2, fill: s.fill, stroke: s.color, 'stroke-width': 3 });
    } else if (s.kind === 'line') {
      node = el('line', { ...common, x1: s.x, y1: s.y, x2: s.x2, y2: s.y2,
        stroke: s.color, 'stroke-width': 3, 'stroke-linecap': 'round' });
    } else if (s.kind === 'text') {
      node = el('text', { ...common, x: s.x, y: s.y, fill: s.color,
        'font-size': s.fontSize, 'font-weight': 700 });
      node.textContent = s.text || 'Text';
    } else if (s.kind === 'sticky') {
      const g = el('g', common);
      g.appendChild(el('rect', { x: s.x, y: s.y, width: Math.abs(s.w), height: Math.abs(s.h),
        rx: 6, fill: '#fde68a', stroke: '#f59e0b', 'stroke-width': 2 }));
      const t = el('text', { x: s.x + 14, y: s.y + 34, fill: '#78350f',
        'font-size': 18, 'font-weight': 700 });
      t.textContent = s.text || 'Note'; g.appendChild(t); node = g;
    } else if (s.kind === 'arrow') {
      const g = el('g', common);
      g.appendChild(el('line', { x1: s.x, y1: s.y, x2: s.x2, y2: s.y2,
        stroke: s.color, 'stroke-width': s.strokeWidth, 'stroke-linecap': 'round' }));
      const ang = Math.atan2(s.y2 - s.y, s.x2 - s.x);
      const hx = s.x2 - 14 * Math.cos(ang - 0.42), hy = s.y2 - 14 * Math.sin(ang - 0.42);
      const hx2 = s.x2 - 14 * Math.cos(ang + 0.42), hy2 = s.y2 - 14 * Math.sin(ang + 0.42);
      g.appendChild(el('path', { d: `M${s.x2},${s.y2} L${hx},${hy} L${hx2},${hy2} Z`, fill: s.color }));
      node = g;
    } else if (s.kind === 'comment') {
      const g = el('g', common);
      g.appendChild(el('circle', { cx: s.x, cy: s.y, r: 15, fill: s.color, stroke: '#fff', 'stroke-width': 2.5 }));
      const t = el('text', { x: s.x - 6, y: s.y + 6, fill: '#fff', 'font-size': 15, 'font-weight': 800 });
      t.textContent = '!'; g.appendChild(t);
      const label = el('text', { x: s.x + 20, y: s.y + 5, fill: '#14161f', 'font-size': 15, 'font-weight': 600 });
      label.textContent = s.text || ''; g.appendChild(label); node = g;
    } else if (s.kind === 'stroke') {
      node = el('polyline', { ...common, fill: 'none', stroke: s.color, 'stroke-width': 3.5,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        points: (s.points || []).map((p) => `${p.x},${p.y}`).join(' ') });
    }
    if (node) {
      node.setAttribute('opacity', s.opacity);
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
    return `stroke|${pts.length}|${last ? last.x + ',' + last.y : ''}|${s.color}|${s.opacity}|${s.id === selected}`;
  }
  return JSON.stringify(s) + '|' + (s.id === selected);
}
function renderBoard() {
  minimapDirty = true;
  const items = snapshot();
  const seen = new Set();
  const order = [];
  for (const s of items) {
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
  $('#empty').classList.toggle('hidden', items.length > 0);
  if (typeof handle !== 'undefined') updateHandle();
}
/* Remote cursors: presence arrives ~60x/sec but network jitter makes
   raw positions steppy. Each cursor node is built once; per frame we
   only update its transform, easing the displayed position toward a
   velocity-predicted target. No DOM rebuilds, no layout. */
const cursorNodes = new Map(); // peerId -> { g, sel }
let cursorLoopRunning = false, lastCursorTick = 0;
function ensureCursorNode(p) {
  let entry = cursorNodes.get(p.id);
  if (entry) return entry;
  const g = el('g', { class: 'remote-cursor' });
  g.appendChild(el('path', { d: 'M0,0 L0,18 L5,13 L8,20 L11,18 L8,12 L14,12 Z',
    fill: safeColor(p.color), stroke: '#fff', 'stroke-width': 1.5 }));
  const labelW = (p.name || '').length * 7.5 + 14;
  g.appendChild(el('rect', { x: 14, y: 14, width: labelW, height: 20, rx: 10, fill: safeColor(p.color) }));
  const t = el('text', { x: 21, y: 28, class: 'cursor-label' });
  t.textContent = p.name || '';
  g.appendChild(t);
  const sel = el('rect', { rx: 16, fill: 'none', stroke: safeColor(p.color),
    'stroke-width': 2, 'stroke-dasharray': '7 6', display: 'none' });
  cursorsG.append(sel, g);
  entry = { g, sel };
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
  if (selected) emit(crdt.setColor(selected, c));
};
document.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => setTool(b.dataset.tool);
});
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === t);
    b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  });
  svg.classList.toggle('selecting', t === 'select');
}
$('#deleteBtn').onclick = () => {
  const s = getEl(selected);
  if (selected && !(s && s.locked)) { emit(crdt.deleteElement(selected)); selected = null; }
};
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea, [contenteditable]')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') $('#deleteBtn').click();
  const map = { v: 'select', r: 'rect', o: 'ellipse', l: 'line', t: 'text', p: 'pen', s: 'sticky', a: 'arrow', c: 'comment' };
  if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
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
  const p = pos(e);
  const now = Date.now();
  if (online && now - lastPresence > 16) {
    lastPresence = now;
    ws.send(JSON.stringify({ type: 'presence', cursor: p, selection: selected, sentAt: Date.now() }));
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
    if (s && s.kind === 'line') {
      emitDrag(crdt.setProps(drag.id, {
        x: drag.orig.x + p.x - drag.start.x, y: drag.orig.y + p.y - drag.start.y,
        x2: drag.orig.x2 + p.x - drag.start.x, y2: drag.orig.y2 + p.y - drag.start.y }));
    } else if (s) {
      emitDrag(crdt.move(drag.id, drag.orig.x + p.x - drag.start.x, drag.orig.y + p.y - drag.start.y));
    }
  } else if (drag.mode === 'pen') {
    const last = drag.lastPoint;
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
    drag.lastPoint = p;
    drag.seq += 1;
    drag.pendingPoints.push({ x: p.x, y: p.y, seq: drag.seq });
    if (drag.pendingPoints.length >= 6) {
      emitDrag(crdt.addPoints(drag.id, drag.pendingPoints));
      drag.pendingPoints = [];
    } else render();
  }
});
svg.addEventListener('pointerdown', (e) => {
  const p = pos(e);
  const hitId = e.target.dataset && e.target.dataset.id;
  if (tool === 'select') {
    selected = hitId || null; render();
    if (hitId) {
      const s = getEl(hitId);
      if (s && s.locked) return;
      drag = { mode: 'move', id: hitId, start: p, orig: { ...s } };
    }
    return;
  }
  if (tool === 'sticky' || tool === 'comment' || tool === 'text') {
    const kind = tool;
    editText(kind === 'sticky' ? 'Sticky note' : kind === 'comment' ? 'Comment' : 'Text',
      kind === 'text' ? 'Hello' : '').then((text) => {
      if (text) emit(crdt.addElement(kind, { x: p.x, y: p.y, w: 180, h: 130,
        text, color: ink, z: Date.now() % 100000 }));
    });
    setTool('select'); return;
  }
  if (tool === 'pen') {
    const op = crdt.addElement('stroke', { color: ink, z: Date.now() % 100000 });
    emit(op);
    drag = { mode: 'pen', id: op.id, seq: 0, pendingPoints: [], lastPoint: p };
    emit(crdt.addPoints(op.id, [{ x: p.x, y: p.y, seq: 0 }]));
    return;
  }
  const op = crdt.addElement(tool, {
    x: p.x, y: p.y, w: 1, h: 1, x2: p.x, y2: p.y, color: ink,
    fill: ink + '22', z: Date.now() % 100000 });
  emit(op);
  selected = op.id;
  drag = { mode: 'create', kind: tool, id: op.id, start: p };
});
addEventListener('pointerup', () => {
  if (drag && drag.mode === 'pen' && drag.pendingPoints.length) {
    emit(crdt.addPoints(drag.id, drag.pendingPoints));
  }
  flushDrag(); drag = null;
});
addEventListener('pointercancel', () => { flushDrag(); drag = null; });
svg.addEventListener('dblclick', (e) => {
  const id = e.target.dataset && e.target.dataset.id;
  if (!id) return;
  const s = getEl(id);
  editText('Edit text', s.text || '').then((text) => {
    if (text != null) emit(crdt.setText(id, text));
  });
});

/* Exposed for the two-client verification script. */
window.__board = { crdt, me, emit, connect,
  get online() { return online; }, get queueLength() { return queue.length; },
  cursorState() { return [...peers.values()].map((p) => ({
    id: p.id, target: p.cursor, display: p.display, seenAt: p.seenAt })); } };

$('#shareBtn').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + encodeURIComponent(room);
  if (navigator.share) { try { await navigator.share({ title: 'CRDT Whiteboard', url }); return; } catch (e) {} }
  try { await navigator.clipboard.writeText(url); toast('Room link copied — send it to a friend'); }
  catch (e) { await editText('Room link', url); }
};
$('#emptyDraw').onclick = () => setTool('pen');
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
  ['Board', ['Share room link', 'Rename me', 'Layers', 'Search', 'Stats', 'History',
    'Flowchart template', 'Retro template', 'Seed demo shapes', 'Send reaction']],
  ['View', ['Grid', 'Dark mode', 'Zoom +', 'Zoom -', 'Snap to grid']],
  ['Export', ['Export JSON', 'Export SVG', 'Export PNG', 'Import']],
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
  if (e.key === 'Escape') document.querySelector('#panel').classList.add('hidden');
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

addAction('Export SVG','Download SVG',()=>{
  const clone=svg.cloneNode(true); clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  download('board.svg',new XMLSerializer().serializeToString(clone),'image/svg+xml');
});

addAction('Import','Import CRDT JSON',()=>{
  const input=document.createElement('input'); input.type='file'; input.accept='.json';
  input.onchange=async()=>{ const text=await input.files[0].text();
    const doc=WhiteboardCRDT.deserialize(me.id,text);
    for(const s of doc.snapshot()){ const {id,points,...props}=s;
      const op=crdt.addElement(s.kind,props); emit(op);
      if(points&&points.length) emit(crdt.addPoints(op.id,points.map((p,i)=>({...p,seq:i})))); } };
  input.click();
});

const LS_KEY='crdt-whiteboard:'+room;
try{ const saved=localStorage.getItem(LS_KEY);
  if(saved){ const doc=WhiteboardCRDT.deserialize(me.id,saved);
    crdt.elements=doc.elements; crdt.clock=doc.clock; render(); } }catch(e){}
setInterval(()=>{ if(!boardDirty) return; boardDirty=false;
  try{localStorage.setItem(LS_KEY,crdt.serialize());}catch(e){} },2000);
addEventListener('beforeunload',()=>{ try{localStorage.setItem(LS_KEY,crdt.serialize());}catch(e){} });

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

addAction('Dark mode','Toggle dark mode',()=>document.body.classList.toggle('dark'));

let zoom=1, panX=0, panY=0;
function applyZoom(){
  const t=`translate(${panX},${panY}) scale(${zoom})`;
  shapesG.setAttribute('transform',t);
  cursorsG.setAttribute('transform',t);
  $('#zoomLevel').textContent=Math.round(zoom*100)+'%';
}
function setZoom(z){ zoom=Math.max(0.4,Math.min(2.5,z)); applyZoom(); }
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

addAction('Layers','List elements',()=>{
  const items=crdt.snapshot().slice().reverse();
  showPanel('<h3>Layers ('+items.length+')</h3><ul>'+items.map(s=>
    `<li data-layer="${escapeHtml(s.id)}">${escapeHtml(s.kind)}${s.text?' — '+escapeHtml(s.text):''}${s.locked?' · locked':''}</li>`).join('')+'</ul>');
  document.querySelectorAll('[data-layer]').forEach(li=>li.onclick=()=>{
    selected=li.dataset.layer; render(); });
});

addAction('Search','Find text',async()=>{
  const q=((await editText('Search text',''))||'').toLowerCase(); if(!q) return;
  const hits=crdt.snapshot().filter(s=>(s.text||'').toLowerCase().includes(q));
  showPanel('<h3>'+hits.length+' match(es)</h3><ul>'+hits.map(s=>`<li>${escapeHtml(s.kind)}: ${escapeHtml(s.text)}</li>`).join('')+'</ul>');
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
addAction('Undo','Undo last selection change',()=>{
  const item=undoStack.pop(); if(!item) return;
  redoStack.push({id:item.id,fields:snapshotFields(item.id)});
  const {id,points,...props}=item.fields||{deleted:true};
  emit(crdt.setProps(item.id,props));
});
addAction('Redo','Redo',()=>{
  const item=redoStack.pop(); if(!item||!item.fields) return;
  undoStack.push({id:item.id,fields:snapshotFields(item.id)});
  const {id,points,...props}=item.fields;
  emit(crdt.setProps(item.id,props));
});
svg.addEventListener('pointerdown',()=>{ if(selected)
  undoStack.push({id:selected,fields:snapshotFields(selected)}); },true);

/* SE resize handle for the selected element. */
const handle=el('rect',{width:14,height:14,rx:3,fill:'#7c3aed',stroke:'#fff','stroke-width':2,style:'cursor:nwse-resize'});
svg.appendChild(handle);
function updateHandle() {
  const s = getEl(selected);
  if (!s || s.kind === 'stroke' || s.kind === 'text') {
    handle.setAttribute('display', 'none'); return;
  }
  handle.removeAttribute('display');
  handle.setAttribute('x', s.x + Math.abs(s.w) - 7);
  handle.setAttribute('y', s.y + Math.abs(s.h) - 7);
}
handle.addEventListener('pointerdown',(e)=>{ e.stopPropagation();
  const s=getEl(selected); if(!s) return;
  drag={mode:'resize',id:selected,start:pos(e),orig:{...s}}; });
svg.addEventListener('pointermove',(e)=>{
  if(drag&&drag.mode==='resize'){ const p=pos(e);
    emitDrag(crdt.resize(drag.id,Math.max(20,drag.orig.w+p.x-drag.start.x),
      Math.max(20,drag.orig.h+p.y-drag.start.y))); }
});

addAction('Send reaction','Send a reaction',()=>{
  const burst=document.createElement('div');
  burst.textContent='👏'; burst.className='reaction-burst';
  document.querySelector('#stage').appendChild(burst);
  requestAnimationFrame(()=>{ burst.style.transform='translateY(-90px) scale(1.5)'; burst.style.opacity='0'; });
  setTimeout(()=>burst.remove(),1300);
  if(online) ws.send(JSON.stringify({type:'presence',cursor:null,selection:selected,reaction:'👏'}));
});

const minimap=document.createElement('canvas');
minimap.width=180; minimap.height=110;
minimap.className='minimap'; minimap.setAttribute('aria-hidden','true');
document.querySelector('#stage').appendChild(minimap);
let minimapDirty=true;
setInterval(()=>{ if(!minimapDirty) return; minimapDirty=false;
  const ctx=minimap.getContext('2d'); ctx.clearRect(0,0,180,110);
  for(const s of crdt.snapshot()){
    if(s.kind==='text'||s.kind==='comment') continue;
    ctx.globalAlpha=0.75; ctx.fillStyle=s.color;
    const x=Math.max(2,Math.min(172,s.x/8)), y=Math.max(2,Math.min(102,s.y/8));
    const w=Math.max(4,Math.min(176-x,Math.abs(s.w||40)/8));
    const h=Math.max(4,Math.min(106-y,Math.abs(s.h||24)/8));
    ctx.beginPath(); ctx.roundRect(x,y,w,h,2); ctx.fill(); }
  ctx.globalAlpha=1;
},500);

const multiSel=new Set();
svg.addEventListener('pointerdown',(e)=>{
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

addAction('Export PNG','Download PNG',()=>{
  const clone=svg.cloneNode(true); clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  const img=new Image();
  img.onload=()=>{ const c=document.createElement('canvas');
    c.width=svg.clientWidth; c.height=svg.clientHeight;
    const ctx=c.getContext('2d'); ctx.fillStyle='#f6f7fb'; ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(img,0,0);
    const a=document.createElement('a'); a.href=c.toDataURL('image/png');
    a.download='board.png'; a.click(); };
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
