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

let ws = null, online = false, queue = [], tool = 'select', ink = '#7c3aed';
let selected = null, drag = null, peers = new Map();

const $ = (s) => document.querySelector(s);
const svg = $('#board'), shapesG = $('#shapes'), cursorsG = $('#cursors');
const SVGNS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

/* ---------- networking ---------- */
function connect() {
  ws = new WebSocket(`ws://${location.host}/?room=${room}&id=${me.id}` +
    `&name=${encodeURIComponent(me.name)}&color=${encodeURIComponent(me.color)}`);
  ws.onopen = () => {
    online = true; renderStatus();
    const pending = queue; queue = [];
    pending.forEach((op) => ws.send(JSON.stringify({ type: 'op', op })));
    renderStatus();
  };
  ws.onclose = () => { online = false; renderStatus(); };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'sync') { msg.ops.forEach((op) => crdt.apply(op)); render(); }
    else if (msg.type === 'op') { crdt.apply(msg.op); render(); }
    else if (msg.type === 'presence-join') { peers.set(msg.peer.id, msg.peer); renderPeers(); }
    else if (msg.type === 'presence-leave') { peers.delete(msg.peer.id); renderPeers(); renderCursors(); }
    else if (msg.type === 'presence') {
      peers.set(msg.peer.id, { ...msg.peer, cursor: msg.cursor, selection: msg.selection });
      renderPeers(); renderCursors();
    }
  };
}
function sendOp(op) {
  if (online && ws.readyState === 1) ws.send(JSON.stringify({ type: 'op', op }));
  else { queue.push(op); renderStatus(); }
}
function emit(op) { render(); sendOp(op); }

$('#offlineBtn').onclick = () => {
  if (online) { ws.close(); $('#offlineBtn').textContent = 'Reconnect'; }
  else { connect(); $('#offlineBtn').textContent = 'Go offline'; }
};
function renderStatus() {
  const pill = $('#status');
  pill.textContent = online ? '● live' : '● offline — edits queue locally';
  pill.className = 'pill ' + (online ? 'online' : 'offline');
  const q = $('#queue');
  q.classList.toggle('hidden', queue.length === 0);
  q.textContent = `${queue.length} op${queue.length === 1 ? '' : 's'} queued — will merge on reconnect`;
}
function renderPeers() {
  const all = [{ ...me, self: true }, ...peers.values()];
  $('#peers').innerHTML = all.map((p) =>
    `<div class="avatar" style="background:${p.color}" title="${p.name}${p.self ? ' (you)' : ''}">${p.name[0]}</div>`).join('');
}

/* ---------- rendering ---------- */
function render() {
  shapesG.innerHTML = '';
  for (const s of crdt.snapshot()) {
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
    } else if (s.kind === 'stroke') {
      node = el('polyline', { ...common, fill: 'none', stroke: s.color, 'stroke-width': 3.5,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        points: (s.points || []).map((p) => `${p.x},${p.y}`).join(' ') });
    }
    if (node) {
      node.setAttribute('opacity', s.opacity);
      if (s.rotation) node.setAttribute('transform',
        `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})`);
      shapesG.appendChild(node);
    }
  }
}
function renderCursors() {
  cursorsG.innerHTML = '';
  for (const p of peers.values()) {
    if (!p.cursor) continue;
    const g = el('g', { transform: `translate(${p.cursor.x},${p.cursor.y})` });
    g.appendChild(el('path', { d: 'M0,0 L0,18 L5,13 L8,20 L11,18 L8,12 L14,12 Z',
      fill: p.color, stroke: '#fff', 'stroke-width': 1.5 }));
    const labelW = p.name.length * 7.5 + 14;
    g.appendChild(el('rect', { x: 14, y: 14, width: labelW, height: 20, rx: 10, fill: p.color }));
    const t = el('text', { x: 21, y: 28, class: 'cursor-label' });
    t.textContent = p.name;
    g.appendChild(t);
    cursorsG.appendChild(g);
  }
}

/* ---------- tools & input ---------- */
const palette = ['#7c3aed', '#e11d48', '#0891b2', '#16a34a', '#ea580c', '#14161f'];
$('#palette').innerHTML = palette.map((c) =>
  `<button class="swatch${c === ink ? ' active' : ''}" data-color="${c}" style="background:${c}"></button>`).join('');
$('#palette').onclick = (e) => {
  const c = e.target.dataset.color; if (!c) return;
  ink = c;
  document.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s.dataset.color === c));
  if (selected) emit(crdt.setColor(selected, c));
};
document.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => setTool(b.dataset.tool);
});
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) =>
    b.classList.toggle('active', b.dataset.tool === t));
  svg.classList.toggle('selecting', t === 'select');
}
$('#deleteBtn').onclick = () => { if (selected) { emit(crdt.deleteElement(selected)); selected = null; } };
addEventListener('keydown', (e) => {
  if (e.key === 'Delete' || e.key === 'Backspace') $('#deleteBtn').click();
  const map = { v: 'select', r: 'rect', o: 'ellipse', l: 'line', t: 'text', p: 'pen' };
  if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
});

const pos = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
let lastPresence = 0;
svg.addEventListener('pointermove', (e) => {
  const p = pos(e);
  const now = Date.now();
  if (online && now - lastPresence > 40) {
    lastPresence = now;
    ws.send(JSON.stringify({ type: 'presence', cursor: p, selection: selected }));
  }
  if (!drag) return;
  if (drag.mode === 'create') {
    const w = p.x - drag.start.x, h = p.y - drag.start.y;
    if (drag.kind === 'line') emit(crdt.setProps(drag.id, { x2: p.x, y2: p.y }));
    else emit(crdt.setProps(drag.id, {
      x: Math.min(drag.start.x, p.x), y: Math.min(drag.start.y, p.y),
      w: Math.abs(w), h: Math.abs(h) }));
  } else if (drag.mode === 'move') {
    const s = crdt.snapshot().find((i) => i.id === drag.id);
    if (s && s.kind === 'line') {
      emit(crdt.setProps(drag.id, {
        x: drag.orig.x + p.x - drag.start.x, y: drag.orig.y + p.y - drag.start.y,
        x2: drag.orig.x2 + p.x - drag.start.x, y2: drag.orig.y2 + p.y - drag.start.y }));
    } else if (s) {
      emit(crdt.move(drag.id, drag.orig.x + p.x - drag.start.x, drag.orig.y + p.y - drag.start.y));
    }
  } else if (drag.mode === 'pen') {
    drag.seq += 1;
    emit(crdt.addPoints(drag.id, [{ x: p.x, y: p.y, seq: drag.seq }]));
  }
});
svg.addEventListener('pointerdown', (e) => {
  const p = pos(e);
  const hitId = e.target.dataset && e.target.dataset.id;
  if (tool === 'select') {
    selected = hitId || null; render();
    if (hitId) {
      const s = crdt.snapshot().find((i) => i.id === hitId);
      drag = { mode: 'move', id: hitId, start: p, orig: { ...s } };
    }
    return;
  }
  if (tool === 'text') {
    const text = prompt('Text:', 'Hello');
    if (text) emit(crdt.addElement('text', { x: p.x, y: p.y, text, color: ink, z: Date.now() % 100000 }));
    setTool('select'); return;
  }
  if (tool === 'pen') {
    const op = crdt.addElement('stroke', { color: ink, z: Date.now() % 100000 });
    emit(op);
    drag = { mode: 'pen', id: op.id, seq: 0 };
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
addEventListener('pointerup', () => { drag = null; });
svg.addEventListener('dblclick', (e) => {
  const id = e.target.dataset && e.target.dataset.id;
  if (!id) return;
  const s = crdt.snapshot().find((i) => i.id === id);
  const text = prompt('Edit text:', s.text || '');
  if (text != null) emit(crdt.setText(id, text));
});

/* Exposed for the two-client verification script. */
window.__board = { crdt, me, emit, connect,
  get online() { return online; }, get queueLength() { return queue.length; } };

renderPeers(); renderStatus(); connect();
