'use strict';
/* Studio UI: layers, symmetry/kaleidoscope, reactions, time-lapse,
   command palette, prompts, presets. Loaded after app.js; uses its
   globals (crdt, emit, snapshot, toast, showPanel, addAction, ...).
   All board mutations are plain CRDT ops — layers are elements,
   mirrored strokes are ordinary strokes — so offline merge, presenter,
   animation and exports keep working unchanged. */

/* ---------- op log for time-lapse ---------- */
const opLog = [];
const opLogSeen = new Set();
function recordOp(op) {
  if (!op || !op.opId || opLogSeen.has(op.opId)) return;
  opLogSeen.add(op.opId); opLog.push(op);
}
const _apply = crdt.apply.bind(crdt);
crdt.apply = (op) => { recordOp(op); return _apply(op); };
function timelapseOps() {
  const logged = [...opLog].sort((a, b) =>
    ((a.stamp?.clock || 0) - (b.stamp?.clock || 0)) ||
    String(a.stamp?.actor).localeCompare(String(b.stamp?.actor)) ||
    a.opId.localeCompare(b.opId));
  // Elements restored from localStorage may have no ops in the log
  // (server never saw them). Synthesise their history BEFORE the
  // logged ops so drawing one new stroke does not erase the past.
  const loggedAdds = new Set(logged.filter((o) => o.type === 'add').map((o) => o.id));
  const synth = [];
  snapshot().forEach((s, i) => {
    if (loggedAdds.has(s.id)) return;
    const { id, points, ...props } = s;
    synth.push({ opId: 'synth:' + id, type: 'add', id, kind: s.kind, props,
      stamp: { clock: -100000 + i * 2, actor: 'replay' } });
    for (let j = 0; j < (points || []).length; j += 400) {
      synth.push({ opId: `synth-pts:${id}:${j}`, type: 'points', id,
        stamp: { clock: -100000 + i * 2 + 1, actor: 'replay' },
        points: points.slice(j, j + 400).map((pt, k) =>
          ({ ...pt, pid: pt.pid || `synth-pt:${id}:${j + k}` })) });
    }
  });
  return [...synth, ...logged];
}

/* ---------- layers ---------- */
let activeLayerId = localStorage.getItem('crdt-whiteboard:active-layer') || Studio.BASE_LAYER_ID;
function layersNow() { return Studio.layerList(snapshot()); }
function activeLayer() {
  return layersNow().find((l) => l.id === activeLayerId) ||
    layersNow().find((l) => l.id === Studio.BASE_LAYER_ID);
}
function setActiveLayer(id) {
  activeLayerId = id;
  try { localStorage.setItem('crdt-whiteboard:active-layer', id); } catch (e) {}
}
function activeLayerLocked() { const l = activeLayer(); return !!(l && l.locked); }
function layerLockedFor(item) {
  const l = Studio.elementLayer(item, layersNow());
  return !!(l && l.locked);
}
// New elements land on the active layer (unless they already name one).
const _addElement = crdt.addElement.bind(crdt);
crdt.addElement = (kind, props = {}) => {
  if (kind !== 'layer' && props.layerId === undefined) {
    const l = activeLayer();
    props = { ...props, layerId: l && l.visible ? l.id : Studio.BASE_LAYER_ID };
  }
  return _addElement(kind, props);
};
function materialiseLayer(layer) {
  if (!layer.implicit) return layer.id;
  emit(crdt.addNamedElement(layer.id, 'layer', {
    text: layer.name, z: layer.z, visible: layer.visible,
    locked: layer.locked, opacity: layer.opacity, blend: layer.blend,
    x: 0, y: 0, w: 0, h: 0, color: '#14161f',
  }));
  return layer.id;
}
function layerElements(id) {
  const layers = layersNow();
  return snapshot().filter((i) => i.kind !== 'layer' &&
    Studio.elementLayer(i, layers).id === id);
}
function layerThumb(id) {
  const els = layerElements(id).slice(0, 60);
  if (!els.length) return '<svg viewBox="0 0 44 30" class="layer-thumb"><rect width="44" height="30" fill="var(--muted)"/></svg>';
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  const bounds = els.map((s) => elementBounds(s));
  bounds.forEach((b) => { minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); });
  const sc = Math.min(40 / Math.max(1, maxX - minX), 26 / Math.max(1, maxY - minY));
  const rects = bounds.map((b, i) =>
    `<rect x="${2 + (b.x - minX) * sc}" y="${2 + (b.y - minY) * sc}" width="${Math.max(2, b.w * sc)}" height="${Math.max(2, b.h * sc)}" rx="1.5" fill="${safeColor(els[i].color)}" opacity="0.85"/>`).join('');
  return `<svg viewBox="0 0 44 30" class="layer-thumb" aria-hidden="true">${rects}</svg>`;
}
function openLayersPanel() {
  const layers = layersNow().slice().reverse(); // top layer first
  const active = activeLayer();
  showPanel(`<h3>Layers</h3>
    <p>New drawing goes on the active layer. Layers sync and merge like everything else.</p>
    <div class="layer-actions">
      <button class="btn btn-primary" data-layer-act="add">+ New layer</button>
    </div>
    <div class="layer-list">${layers.map((l) => `
      <div class="layer-row${l.id === active.id ? ' active' : ''}" data-layer-row="${escapeHtml(l.id)}">
        ${layerThumb(l.id)}
        <button class="layer-name" data-layer-act="activate" title="Make active layer">
          ${escapeHtml(l.name)}<span>${layerElements(l.id).length} items${l.id === active.id ? ' · active' : ''}</span>
        </button>
        <button data-layer-act="visible" aria-pressed="${l.visible}" title="${l.visible ? 'Hide' : 'Show'} layer">${l.visible ? '👁' : '🙈'}</button>
        <button data-layer-act="lock" aria-pressed="${l.locked}" title="${l.locked ? 'Unlock' : 'Lock'} layer">${l.locked ? '🔒' : '🔓'}</button>
        <button data-layer-act="up" title="Move layer up">↑</button>
        <button data-layer-act="down" title="Move layer down">↓</button>
        <button data-layer-act="rename" title="Rename layer">✎</button>
        <button data-layer-act="duplicate" title="Duplicate layer">⧉</button>
        <button data-layer-act="merge" title="Merge into layer below">⇓</button>
        <button data-layer-act="delete" title="Delete layer and its items">🗑</button>
        <label class="layer-opacity">Opacity
          <input type="range" min="5" max="100" value="${Math.round(l.opacity * 100)}" data-layer-opacity aria-label="Layer opacity">
        </label>
        <label class="layer-blend">Blend
          <select data-layer-blend aria-label="Layer blend mode">
            ${Studio.BLEND_MODES.map((m) => `<option value="${m}"${m === l.blend ? ' selected' : ''}>${m}</option>`).join('')}
          </select>
        </label>
      </div>`).join('')}
    </div>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-layer-act="add"]').onclick = () => {
    const op = crdt.addElement('layer', {
      text: `Layer ${layersNow().length}`, z: Studio.layerZFor(layersNow(), 'top'),
      visible: true, locked: false, opacity: 1, blend: 'normal',
      x: 0, y: 0, w: 0, h: 0, color: '#14161f' });
    emit(op); setActiveLayer(op.id); openLayersPanel();
    toast('New layer on top — draw away');
  };
  panel.querySelectorAll('[data-layer-row]').forEach((row) => {
    const id = row.dataset.layerRow;
    const layer = () => layersNow().find((l) => l.id === id);
    const act = async (name) => {
      const l = layer(); if (!l) return;
      if (name === 'activate') { setActiveLayer(id); openLayersPanel(); return; }
      if (name === 'visible') { materialiseLayer(l); emit(crdt.setProps(id, { visible: !l.visible })); }
      else if (name === 'lock') { materialiseLayer(l); emit(crdt.setProps(id, { locked: !l.locked })); }
      else if (name === 'rename') {
        const name2 = await editText('Layer name', l.name);
        if (name2) { materialiseLayer(l); emit(crdt.setProps(id, { text: name2 })); }
      } else if (name === 'up' || name === 'down') {
        const ordered = layersNow();
        const i = ordered.findIndex((x) => x.id === id);
        const j = name === 'up' ? i + 1 : i - 1;
        if (j < 0 || j >= ordered.length) { toast('Already at the ' + (name === 'up' ? 'top' : 'bottom')); return; }
        materialiseLayer(l);
        const beyond = ordered[name === 'up' ? j + 1 : j - 1];
        const z = name === 'up'
          ? Studio.layerZBetween(ordered[j].z, beyond ? beyond.z : null)
          : Studio.layerZBetween(beyond ? beyond.z : null, ordered[j].z);
        emit(crdt.setProps(id, { z }));
      } else if (name === 'duplicate') {
        const op = crdt.addElement('layer', { text: l.name + ' copy',
          z: Studio.layerZFor(layersNow(), 'top'), visible: true,
          locked: false, opacity: l.opacity, blend: l.blend,
          x: 0, y: 0, w: 0, h: 0, color: '#14161f' });
        emit(op);
        for (const s of layerElements(id)) {
          const { id: _drop, points, ...props } = s;
          const copy = crdt.addElement(s.kind, { ...props, layerId: op.id });
          emit(copy);
          if (points && points.length) {
            emit(crdt.addPoints(copy.id, points.map((p, k) => ({ ...p, seq: k }))));
          }
        }
        setActiveLayer(op.id); toast('Layer duplicated');
      } else if (name === 'merge') {
        const ordered = layersNow();
        const i = ordered.findIndex((x) => x.id === id);
        if (i <= 0) { toast('Nothing below to merge into'); return; }
        const below = ordered[i - 1];
        layerElements(id).forEach((s) => emit(crdt.setProps(s.id, { layerId: below.id })));
        if (!l.implicit) emit(crdt.deleteElement(id));
        setActiveLayer(below.id); toast(`Merged into ${below.name}`);
      } else if (name === 'delete') {
        if (l.implicit && layerElements(id).length === 0) { toast('Base layer stays'); return; }
        if (!confirm(`Delete “${l.name}” and its ${layerElements(id).length} items for everyone?`)) return;
        layerElements(id).forEach((s) => emit(crdt.deleteElement(s.id)));
        if (!l.implicit) emit(crdt.deleteElement(id));
        if (activeLayerId === id) setActiveLayer(Studio.BASE_LAYER_ID);
        toast('Layer deleted');
      }
      openLayersPanel();
    };
    row.querySelectorAll('[data-layer-act]').forEach((b) => {
      b.onclick = () => act(b.dataset.layerAct);
    });
    row.querySelector('[data-layer-opacity]').addEventListener('change', (e) => {
      const l = layer(); materialiseLayer(l);
      emit(crdt.setProps(id, { opacity: Number(e.target.value) / 100 }));
    });
    row.querySelector('[data-layer-blend]').addEventListener('change', (e) => {
      const l = layer(); materialiseLayer(l);
      emit(crdt.setProps(id, { blend: e.target.value }));
      toast('Blend: ' + e.target.value);
    });
  });
}

/* ---------- symmetry + kaleidoscope ---------- */
const symState = { mode: 'off', segments: 8, mirror: true, rotationDeg: 0,
  centre: null, rainbow: false };
try { Object.assign(symState,
  JSON.parse(localStorage.getItem('crdt-whiteboard:symmetry') || '{}')); } catch (e) {}
function saveSym() {
  try { localStorage.setItem('crdt-whiteboard:symmetry', JSON.stringify(symState)); } catch (e) {}
}
function symCentre() {
  if (symState.centre) return symState.centre;
  const r = svg.getBoundingClientRect();
  return { x: (r.width / 2 - panX) / zoom, y: (r.height / 2 - panY) / zoom };
}
function symmetryCopies(pt) {
  return Studio.symmetryPoints(pt, { ...symState, centre: symCentre() });
}
function flushPenPoints(dragState) {
  const pts = dragState.pendingPoints;
  dragState.pendingPoints = [];
  (dragState.ids || [dragState.id]).forEach((id, copyIdx) => {
    const transformed = pts.map((p) => {
      const copies = symmetryCopies(p);
      const cp = copies[Math.min(copyIdx, copies.length - 1)];
      return { x: cp.x, y: cp.y, seq: p.seq, p: p.p };
    });
    emitDrag(crdt.addPoints(id, transformed));
  });
}
const guidesG = document.createElementNS(SVGNS, 'g');
guidesG.id = 'guides'; guidesG.setAttribute('pointer-events', 'none');
svg.insertBefore(guidesG, cursorsG);
function renderGuides() {
  guidesG.innerHTML = '';
  if (symState.mode === 'off') return;
  const centre = symCentre();
  for (const g of Studio.symmetryGuides({ ...symState, centre })) {
    guidesG.appendChild(el('line', { ...g, class: 'sym-guide' }));
  }
  const handleDot = el('circle', { cx: centre.x, cy: centre.y, r: 9 / zoom,
    class: 'sym-centre', 'pointer-events': 'all' });
  handleDot.style.cursor = 'grab';
  handleDot.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); e.preventDefault();
    const move = (ev) => { symState.centre = pos(ev); renderGuides(); };
    const up = () => { saveSym();
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  guidesG.appendChild(handleDot);
  const label = el('text', { x: centre.x + 14 / zoom, y: centre.y - 10 / zoom,
    class: 'sym-label' });
  label.textContent = symState.mode === 'kaleidoscope'
    ? `kaleidoscope ×${symState.segments}` : symState.mode;
  guidesG.appendChild(label);
}
let centrePickArmed = false;
svg.addEventListener('pointerdown', (e) => {
  if (typeof panToolActive === 'function' && panToolActive()) return;
  if (centrePickArmed || (e.altKey && symState.mode !== 'off')) {
    e.stopPropagation(); e.preventDefault();
    symState.centre = pos(e); centrePickArmed = false; saveSym(); renderGuides();
    toast('Symmetry centre moved — drag the dot anytime');
  }
}, true);
function openSymmetryPanel() {
  const modes = [['off', 'Off'], ['mirror-v', 'Mirror left–right'],
    ['mirror-h', 'Mirror top–bottom'], ['quad', 'Quad (4-way)'],
    ['radial', 'Radial'], ['kaleidoscope', 'Kaleidoscope ✨']];
  showPanel(`<h3>Symmetry studio</h3>
    <p>Draw once, bloom everywhere. Works with every brush; each copy is a real synced stroke. Alt-click the board (or drag the centre dot) to move the centre.</p>
    <div class="sym-modes">${modes.map(([m, label]) =>
      `<button class="btn ${symState.mode === m ? 'btn-primary' : 'btn-outline'}" data-sym-mode="${m}" aria-pressed="${symState.mode === m}">${label}</button>`).join('')}
    </div>
    <div class="anim-controls">
      <label>Segments <input type="range" min="2" max="32" step="1" value="${symState.segments}" data-sym="segments">
        <output>${symState.segments}</output></label>
      <label>Rotation <input type="range" min="0" max="180" step="5" value="${symState.rotationDeg}" data-sym="rotationDeg">
        <output>${symState.rotationDeg}°</output></label>
      <label><input type="checkbox" data-sym="mirror" ${symState.mirror ? 'checked' : ''}> Kaleidoscope mirror weave</label>
      <label><input type="checkbox" data-sym="rainbow" ${symState.rainbow ? 'checked' : ''}> Rainbow copies 🌈</label>
      <div class="row">
        <button class="btn btn-outline" data-sym-act="centre">📍 Move centre</button>
        <button class="btn btn-primary" data-sym-act="draw">Draw with it</button>
      </div>
    </div>`);
  const panel = document.querySelector('#panel');
  panel.querySelectorAll('[data-sym-mode]').forEach((b) => {
    b.onclick = () => {
      symState.mode = b.dataset.symMode;
      if (!symState.centre) symState.centre = symCentre();
      saveSym(); renderGuides(); openSymmetryPanel();
      if (symState.mode !== 'off') setTool('pen');
    };
  });
  panel.querySelectorAll('[data-sym]').forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.sym;
      symState[key] = input.type === 'checkbox' ? input.checked : Number(input.value);
      const out = input.parentElement.querySelector('output');
      if (out) out.textContent = key === 'rotationDeg' ? input.value + '°' : input.value;
      saveSym(); renderGuides();
    });
  });
  panel.querySelector('[data-sym-act="centre"]').onclick = () => {
    centrePickArmed = true; toast('Click anywhere to place the centre');
  };
  panel.querySelector('[data-sym-act="draw"]').onclick = () => {
    if (symState.mode === 'off') { symState.mode = 'kaleidoscope'; saveSym(); renderGuides(); }
    setTool('pen'); document.querySelector('#panel').classList.add('hidden');
    toast('Draw — watch it bloom ✨');
  };
}
addAction('Symmetry studio', 'Mirror, radial and kaleidoscope drawing', openSymmetryPanel);
renderGuides();

/* ---------- reactions ---------- */
let lastPointerWorld = null;
svg.addEventListener('pointermove', (e) => { lastPointerWorld = pos(e); }, true);
const reactionBar = document.createElement('div');
reactionBar.id = 'reactionBar';
reactionBar.setAttribute('role', 'toolbar');
reactionBar.setAttribute('aria-label', 'Send a reaction');
reactionBar.innerHTML = Studio.REACTIONS.map((emoji, i) =>
  `<button data-reaction="${emoji}" title="React ${emoji} (Shift+${i + 1})" aria-label="React ${emoji}">${emoji}</button>`).join('');
document.querySelector('#stage').appendChild(reactionBar);
reactionBar.querySelectorAll('[data-reaction]').forEach((b) => {
  b.onclick = () => sendReaction(b.dataset.reaction);
});
function showReaction(emoji, at, peer) {
  if (!Studio.REACTIONS.includes(emoji)) return;
  const stage = document.querySelector('#stage');
  const x = at ? at.x * zoom + panX : stage.clientWidth / 2;
  const y = at ? at.y * zoom + panY : stage.clientHeight / 2;
  for (let i = 0; i < 7; i += 1) {
    const s = document.createElement('span');
    s.className = 'reaction-float';
    s.textContent = emoji;
    s.style.left = (x + (Math.random() - 0.5) * 70) + 'px';
    s.style.top = (y + (Math.random() - 0.5) * 30) + 'px';
    s.style.fontSize = (22 + Math.random() * 26) + 'px';
    s.style.animationDelay = (i * 70) + 'ms';
    s.style.setProperty('--drift', ((Math.random() - 0.5) * 90) + 'px');
    stage.appendChild(s);
    setTimeout(() => s.remove(), 2100 + i * 70);
  }
  if (peer && peer.name) toast(`${peer.name} reacted ${emoji}`);
}
function sendReaction(emoji) {
  const at = lastPointerWorld || symCentre();
  showReaction(emoji, at, null);
  if (online && ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'reaction', emoji, at }));
  } else {
    toast('Offline — reaction shown only to you');
  }
}
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea, [contenteditable]')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.shiftKey && /^Digit[1-8]$/.test(e.code)) {
    sendReaction(Studio.REACTIONS[Number(e.code.slice(5)) - 1]);
  }
});

/* ---------- time-lapse replay ---------- */
const tl = { steps: [], ops: [], index: 0, playing: false, timer: null, speed: 1 };
const tlBar = document.createElement('div');
tlBar.id = 'timelapseBar'; tlBar.className = 'hidden';
tlBar.setAttribute('role', 'toolbar'); tlBar.setAttribute('aria-label', 'Time-lapse replay');
tlBar.innerHTML = `
  <button data-tl="play" aria-label="Play or pause replay">▶</button>
  <input type="range" min="0" max="100" value="0" data-tl="scrub" aria-label="Replay position">
  <span data-tl="label">0%</span>
  <select data-tl="speed" aria-label="Replay speed">
    <option value="0.5">0.5×</option><option value="1" selected>1×</option>
    <option value="2">2×</option><option value="4">4×</option>
  </select>
  <button data-tl="export">Export WebM</button>
  <button data-tl="exit" aria-label="Exit replay">✕</button>`;
document.querySelector('#stage').appendChild(tlBar);
function tlSetStep(i) {
  tl.index = Math.max(0, Math.min(tl.steps.length - 1, i));
  const count = tl.steps[tl.index] || 0;
  const doc = new WhiteboardCRDT('replay');
  tl.ops.slice(0, count).forEach((op) => doc.apply(op));
  replaySnapshot = doc.snapshot();
  snapshotCache = null; renderBoard();
  tlBar.querySelector('[data-tl="scrub"]').value =
    tl.steps.length > 1 ? Math.round((tl.index / (tl.steps.length - 1)) * 100) : 100;
  tlBar.querySelector('[data-tl="label"]').textContent =
    `${count}/${tl.ops.length} ops`;
}
function tlStop() {
  tl.playing = false; clearInterval(tl.timer);
  tlBar.querySelector('[data-tl="play"]').textContent = '▶';
}
function tlPlay() {
  if (tl.index >= tl.steps.length - 1) tlSetStep(0);
  tl.playing = true;
  tlBar.querySelector('[data-tl="play"]').textContent = '⏸';
  clearInterval(tl.timer);
  tl.timer = setInterval(() => {
    if (tl.index >= tl.steps.length - 1) { tlStop(); confettiBurst(); return; }
    tlSetStep(tl.index + 1);
  }, 90 / tl.speed);
}
function openTimelapse() {
  tl.ops = timelapseOps();
  if (!tl.ops.length) { toast('Draw something first, then replay it'); return; }
  tl.steps = Studio.timelapseSteps(tl.ops.length, 240);
  tlBar.classList.remove('hidden');
  document.body.classList.add('replaying');
  tlSetStep(0); tlPlay();
  toast('Replaying your drawing 🎬');
}
function closeTimelapse() {
  tl.exportCancelled = true;
  tlStop(); replaySnapshot = null; snapshotCache = null;
  tlBar.classList.add('hidden');
  document.body.classList.remove('replaying');
  renderBoard();
}
tlBar.querySelector('[data-tl="play"]').onclick = () => (tl.playing ? tlStop() : tlPlay());
tlBar.querySelector('[data-tl="exit"]').onclick = closeTimelapse;
tlBar.querySelector('[data-tl="scrub"]').addEventListener('input', (e) => {
  tlStop();
  tlSetStep(Math.round((Number(e.target.value) / 100) * (tl.steps.length - 1)));
});
tlBar.querySelector('[data-tl="speed"]').addEventListener('change', (e) => {
  tl.speed = Number(e.target.value);
  if (tl.playing) tlPlay();
});
async function exportTimelapseWebm() {
  if (tl.exporting) return;
  const mime = window.MediaRecorder &&
    ['video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) { toast('WebM export not supported in this browser'); return; }
  tl.exporting = true; tl.exportCancelled = false;
  try {
  tlStop();
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 600;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  if (!canvas.captureStream) { toast('WebM export not supported in this browser'); return; }
  const rec = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  rec.start();
  const exportSteps = Studio.timelapseSteps(tl.ops.length, 120);
  for (const count of exportSteps) {
    if (tl.exportCancelled) break;
    const doc = new WhiteboardCRDT('replay');
    tl.ops.slice(0, count).forEach((op) => doc.apply(op));
    replaySnapshot = doc.snapshot(); snapshotCache = null; renderBoard();
    const clone = await exportSvgClone();
    clone.setAttribute('width', 960); clone.setAttribute('height', 600);
    const img = new Image();
    await new Promise((resolve) => {
      img.onload = resolve; img.onerror = resolve;
      img.src = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
    });
    ctx.fillStyle = '#fafafa'; ctx.fillRect(0, 0, 960, 600);
    ctx.drawImage(img, 0, 0, 960, 600);
    await new Promise((r) => setTimeout(r, 60));
  }
  rec.stop(); await done;
  if (!tl.exportCancelled) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
    a.download = 'drawing-timelapse.webm'; a.click();
    tlSetStep(tl.steps.length - 1);
    toast('Time-lapse exported 🎬');
  }
  } catch (e) { toast('Time-lapse export failed'); }
  finally { tl.exporting = false; }
}
tlBar.querySelector('[data-tl="export"]').onclick = exportTimelapseWebm;
addAction('Replay my drawing', 'Time-lapse replay of the whole board', openTimelapse);

/* ---------- confetti + surprise prompt ---------- */
let confettiActive = 0;
function confettiBurst(n = 70) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (confettiActive > 240) return;
  confettiActive += n;
  const stage = document.querySelector('#stage');
  const colors = ['#ff0fa3', '#007dff', '#f59e0b', '#16a34a', '#7c3aed', '#e11d48'];
  for (let i = 0; i < n; i += 1) {
    const s = document.createElement('span');
    s.className = 'confetti';
    s.style.left = (20 + Math.random() * 60) + '%';
    s.style.background = colors[i % colors.length];
    s.style.animationDelay = (Math.random() * 0.35) + 's';
    s.style.setProperty('--drift', ((Math.random() - 0.5) * 260) + 'px');
    s.style.setProperty('--spin', (Math.random() * 720 - 360) + 'deg');
    stage.appendChild(s);
    setTimeout(() => { s.remove(); confettiActive -= 1; }, 2600);
  }
}
function surprisePromptCard() {
  const prompt = Studio.surprisePrompt();
  showPanel(`<h3>🎲 Surprise prompt</h3><p class="prompt-text">${escapeHtml(prompt)}</p>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-prompt="draw">Draw it</button>
      <button class="btn btn-outline" data-prompt="again">Another</button>
      <button class="btn btn-outline" data-prompt="kaleido">Kaleidoscope it ✨</button>
    </div></div>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-prompt="draw"]').onclick = () => {
    setTool('pen'); panel.classList.add('hidden'); confettiBurst(35);
  };
  panel.querySelector('[data-prompt="again"]').onclick = surprisePromptCard;
  panel.querySelector('[data-prompt="kaleido"]').onclick = () => {
    symState.mode = 'kaleidoscope'; symState.centre = symCentre();
    saveSym(); renderGuides(); setTool('pen');
    panel.classList.add('hidden'); confettiBurst(35);
    toast(prompt);
  };
}
addAction('Surprise prompt', 'Random drawing prompt', surprisePromptCard);

/* ---------- command palette + shortcuts ---------- */
const paletteEl = document.createElement('div');
paletteEl.id = 'commandPalette'; paletteEl.className = 'hidden';
paletteEl.setAttribute('role', 'dialog'); paletteEl.setAttribute('aria-label', 'Command palette');
paletteEl.innerHTML = `<input type="search" placeholder="Type a tool or action… (Esc to close)" aria-label="Search actions">
  <div class="palette-list" role="listbox"></div>`;
document.querySelector('#stage').appendChild(paletteEl);
function paletteItems() {
  const tools = [...document.querySelectorAll('[data-tool]')].map((b) => ({
    label: 'Tool: ' + (b.getAttribute('aria-label') || b.dataset.tool),
    run: () => setTool(b.dataset.tool) }));
  const actions = [...document.querySelectorAll('.menu-item')].map((b) => ({
    label: b.textContent, run: () => b.click() }));
  return [...tools, ...actions,
    { label: 'Layers panel', run: openLayersPanel },
    { label: 'Symmetry studio', run: openSymmetryPanel },
    { label: 'Replay my drawing', run: openTimelapse },
    { label: 'Surprise prompt', run: surprisePromptCard }];
}
function openPalette() {
  paletteEl.classList.remove('hidden');
  const input = paletteEl.querySelector('input');
  const list = paletteEl.querySelector('.palette-list');
  const renderList = () => {
    const q = input.value.toLowerCase();
    const items = paletteItems().filter((i) => i.label.toLowerCase().includes(q)).slice(0, 14);
    list.innerHTML = items.map((i, idx) =>
      `<button role="option" data-idx="${idx}">${escapeHtml(i.label)}</button>`).join('')
      || '<p>No matches</p>';
    list.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { closePalette(); items[Number(b.dataset.idx)].run(); };
    });
    list._items = items;
  };
  input.oninput = renderList;
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && list._items && list._items[0]) {
      closePalette(); list._items[0].run();
    }
    if (e.key === 'Escape') closePalette();
  };
  renderList(); input.value = ''; renderList(); input.focus();
}
function closePalette() { paletteEl.classList.add('hidden'); }
paletteEl.addEventListener('click', (e) => { if (e.target === paletteEl) closePalette(); });
addAction('Command palette', 'Find any tool or action (Ctrl/Cmd+K)', openPalette);
function openShortcuts() {
  showPanel(`<h3>Keyboard shortcuts</h3><ul class="shortcut-list">
    <li><kbd>Ctrl/Cmd+K</kbd> command palette</li>
    <li><kbd>?</kbd> this cheat-sheet</li>
    <li><kbd>P</kbd> draw · <kbd>E</kbd> eraser · <kbd>[</kbd><kbd>]</kbd> brush size</li>
    <li><kbd>H</kbd> pan / hand · hold <kbd>Space</kbd> temporary pan · middle-drag pans too</li>
    <li><kbd>V</kbd> select · <kbd>R</kbd> rect · <kbd>O</kbd> ellipse · <kbd>L</kbd> line · <kbd>A</kbd> arrow</li>
    <li><kbd>F</kbd> frame · <kbd>T</kbd> text · <kbd>S</kbd> sticky · <kbd>C</kbd> comment · <kbd>K</kbd> stickers</li>
    <li><kbd>Shift+1…8</kbd> send reaction ❤️🔥👏😂😮🎉⭐🙌</li>
    <li><kbd>Alt+click</kbd> move symmetry centre</li>
    <li><kbd>Ctrl/Cmd+Z</kbd> undo · <kbd>Shift+Ctrl/Cmd+Z</kbd> redo</li>
    <li><kbd>Ctrl/Cmd+D</kbd> duplicate · <kbd>Del</kbd> delete · arrows nudge</li>
    <li><kbd>Esc</kbd> deselect / close / exit replay</li></ul>`);
}
addAction('Shortcuts', 'Keyboard cheat-sheet (?)', openShortcuts);
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault(); openPalette(); return;
  }
  if (e.target.matches('input, textarea, [contenteditable]')) return;
  if (e.key === '?') openShortcuts();
  if (e.key === 'Escape' && !tlBar.classList.contains('hidden')) closeTimelapse();
});

/* ---------- brush presets + colour tools ---------- */
const presetBar = document.createElement('div');
presetBar.id = 'presetBar'; presetBar.className = 'hidden';
presetBar.setAttribute('role', 'toolbar'); presetBar.setAttribute('aria-label', 'Brush presets');
const PRESETS = [
  ['Neon', 'pen', '#ff0fa3', 5, 100], ['Glow', 'brush', '#007dff', 20, 55],
  ['Chalk', 'crayon', '#14161f', 11, 85], ['Sparkle', 'pencil', '#f59e0b', 3, 100],
  ['Wash', 'watercolor', '#0891b2', 26, 45], ['Marker pop', 'marker', '#e11d48', 14, 80],
];
presetBar.innerHTML = PRESETS.map(([name], i) =>
  `<button data-preset="${i}">${name}</button>`).join('') +
  '<button data-preset="rainbow">🌈 Rainbow</button>';
document.querySelector('#stage').appendChild(presetBar);
presetBar.querySelectorAll('[data-preset]').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.preset === 'rainbow') {
      symState.rainbow = !symState.rainbow; saveSym();
      if (symState.mode === 'off') { symState.mode = 'quad'; symState.centre = symCentre(); renderGuides(); }
      toast(symState.rainbow ? 'Rainbow copies on 🌈' : 'Rainbow copies off');
      return;
    }
    const [name, brush, color, size, opacity] = PRESETS[Number(b.dataset.preset)];
    selectBrush(brush);
    brushState.size = size; brushState.opacity = opacity;
    ink = color; syncBrushDock();
    document.querySelectorAll('.swatch').forEach((s) =>
      s.classList.toggle('active', s.dataset.color === color));
    toast(name + ' preset');
    if (name === 'Sparkle') confettiBurst(30);
  };
});
const recentColors = JSON.parse(localStorage.getItem('crdt-whiteboard:recent-colors') || '[]');
function rememberColor(c) {
  const list = [c, ...recentColors.filter((x) => x !== c)].slice(0, 5);
  recentColors.length = 0; recentColors.push(...list);
  try { localStorage.setItem('crdt-whiteboard:recent-colors', JSON.stringify(list)); } catch (e) {}
  renderRecentColors();
}
function renderRecentColors() {
  document.querySelectorAll('.swatch.recent').forEach((n) => n.remove());
  const palette = document.querySelector('#palette');
  for (const c of recentColors) {
    const b = document.createElement('button');
    b.className = 'swatch recent'; b.dataset.color = c;
    b.style.background = c; b.title = 'Recent ' + c;
    b.setAttribute('aria-label', 'Recent colour ' + c);
    palette.appendChild(b);
  }
}
const customColor = document.createElement('input');
customColor.type = 'color'; customColor.className = 'custom-color';
customColor.title = 'Custom colour'; customColor.setAttribute('aria-label', 'Custom colour');
customColor.value = ink;
customColor.addEventListener('input', () => {
  ink = customColor.value; renderBrushPreview();
  if (selected && tool === 'select') emit(crdt.setColor(selected, ink));
});
customColor.addEventListener('change', () => rememberColor(customColor.value));
document.querySelector('#palette').appendChild(customColor);
if (window.EyeDropper) {
  const eye = document.createElement('button');
  eye.className = 'tool'; eye.textContent = '💧';
  eye.title = 'Eyedropper'; eye.setAttribute('aria-label', 'Eyedropper');
  eye.onclick = async () => {
    try {
      const res = await new EyeDropper().open();
      ink = res.sRGBHex; customColor.value = ink;
      rememberColor(ink); renderBrushPreview(); toast('Picked ' + ink);
    } catch (e) {}
  };
  document.querySelector('#palette').appendChild(eye);
}
renderRecentColors();
document.querySelector('#palette').addEventListener('click', (e) => {
  if (e.target.dataset && e.target.dataset.color) rememberColor(e.target.dataset.color);
});

/* ---------- welcome + test hooks ---------- */
if (!localStorage.getItem('crdt-whiteboard:studio-seen')) {
  try { localStorage.setItem('crdt-whiteboard:studio-seen', '1'); } catch (e) {}
  setTimeout(() => toast('New studio: Layers, Symmetry ✨, reactions, Replay — press ? for shortcuts'), 900);
}
window.__board.studio = { openLayersPanel, openSymmetryPanel, openTimelapse,
  closeTimelapse, sendReaction, showReaction, surprisePromptCard, openPalette,
  symState, renderGuides, layersNow, setActiveLayer,
  get activeLayerId() { return activeLayerId; },
  get opLogLength() { return opLog.length; } };

addAction('Copy image', 'Copy board as PNG image', async () => {
  try {
    const clone = await exportSvgClone();
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve; img.onerror = reject;
      img.src = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
    });
    const c = document.createElement('canvas');
    c.width = svg.clientWidth; c.height = svg.clientHeight;
    const ctx = c.getContext('2d');
    ctx.fillStyle = document.body.classList.contains('dark') ? '#09090b' : '#fafafa';
    ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Board copied as image 📋');
  } catch (e) { toast('Copy image not supported here — use Export PNG'); }
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
