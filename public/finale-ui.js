'use strict';
/* Finale UI: prompt wheel 🎡, keyboard drawing ⌨️, zen focus 🧘,
   keepsake postcard 🖼️, confetti cannon 🎉. Loaded last. The wheel,
   zen ring, postcard and confetti write zero CRDT ops; keyboard
   drawing emits ordinary stroke ops through the same path as the
   mouse, so friends and offline merge see no difference.
   Feature flag ?finale=0. Reduced motion: wheel lands instantly,
   zen ring sits still, confetti rests. Low quality: less confetti. */
if (params.get('finale') !== '0') {

const fnReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fnLowQuality = params.get('quality') === 'low' ||
  (navigator.connection && navigator.connection.saveData) ||
  (navigator.hardwareConcurrency || 8) <= 2;
const fnState = { spins: 0, rotation: 0, lastSpin: null,
  kb: { on: false, x: 0, y: 0, penDown: false, strokeId: null, seq: 0 },
  zen: false, postcard: null, postcardFormat: 'postcard' };
function fnSpectating() {
  return params.get('spectate') === '1' ||
    document.body.classList.contains('spectating');
}

/* ---------- prompt wheel 🎡 ---------- */
function openWheel() {
  const stops = Finale.WHEEL_SEGMENTS.map((seg, i) =>
    `${seg.color} ${i * 30}deg ${(i + 1) * 30}deg`).join(', ');
  const labels = Finale.WHEEL_SEGMENTS.map((seg, i) =>
    `<span class="wheel-label" style="transform:rotate(${i * 30}deg)">
       <i>${seg.icon}</i></span>`).join('');
  showPanel(`<h3>🎡 Prompt wheel</h3>
    <p>Spin for a drawing idea. Same room, same spin number, same
    wedge — friends can spin along with you.</p>
    <div class="wheel-wrap"><div class="wheel-pointer" aria-hidden="true">▼</div>
      <div id="promptWheel" role="img" aria-label="Prompt wheel with twelve drawing ideas"
        style="background:conic-gradient(from -15deg, ${stops});transform:rotate(${fnState.rotation}deg)">
        ${labels}<span class="wheel-hub">🎨</span></div></div>
    <p class="prompt-text" id="wheelPrompt">${fnState.lastSpin
      ? escapeHtml(fnState.lastSpin.segment.prompt)
      : 'Spin the wheel…'}</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-fn="spin">🎡 Spin</button>
      <button class="btn btn-outline" data-fn="draw" ${fnState.lastSpin ? '' : 'disabled'}>✏️ Draw it</button>
    </div></div>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-fn="spin"]').onclick = () => spinWheel();
  panel.querySelector('[data-fn="draw"]').onclick = () => {
    if (!fnState.lastSpin) return;
    setTool('pen');
    panel.classList.add('hidden');
    toast(`✏️ Draw: ${fnState.lastSpin.segment.prompt}`);
  };
  return fnState.lastSpin;
}
function spinWheel() {
  if (fnState.spinning) return fnState.lastSpin;
  fnState.spinning = true;
  const spinBtn = document.querySelector('#panel [data-fn="spin"]');
  const drawBtn0 = document.querySelector('#panel [data-fn="draw"]');
  if (spinBtn) spinBtn.disabled = true;
  if (drawBtn0) drawBtn0.disabled = true;
  fnState.spins += 1;
  const result = Finale.spinWheel(room, fnState.spins,
    { turns: fnReducedMotion ? 0 : 5 });
  const landing = result.rotation % 360;
  const delta = ((landing - fnState.rotation) % 360 + 360) % 360 +
    (fnReducedMotion ? 0 : 5 * 360);
  fnState.rotation += delta;
  fnState.lastSpin = result;
  const disc = document.querySelector('#promptWheel');
  const promptEl = document.querySelector('#wheelPrompt');
  if (disc) {
    disc.style.transition = fnReducedMotion
      ? 'none' : 'transform 3.2s cubic-bezier(.12,.8,.08,1)';
    disc.style.transform = `rotate(${fnState.rotation}deg)`;
  }
  const reveal = () => {
    fnState.spinning = false;
    if (spinBtn) spinBtn.disabled = false;
    if (promptEl) {
      promptEl.textContent =
        `${result.segment.icon} ${result.segment.prompt}`;
    }
    const drawBtn = document.querySelector('#panel [data-fn="draw"]');
    if (drawBtn) drawBtn.disabled = false;
    if (!fnReducedMotion && typeof confettiBurst === 'function') {
      confettiBurst(35);
    }
  };
  if (fnReducedMotion || !disc) reveal();
  else setTimeout(reveal, 3300);
  return result;
}

/* ---------- keyboard drawing ⌨️ ---------- */
const fnKbBar = document.createElement('div');
fnKbBar.id = 'keyboardBar';
fnKbBar.className = 'hidden';
fnKbBar.setAttribute('role', 'status');
document.querySelector('#stage').appendChild(fnKbBar);
const fnKbRing = document.createElement('div');
fnKbRing.id = 'keyboardRing';
fnKbRing.className = 'hidden';
fnKbRing.setAttribute('aria-hidden', 'true');
document.querySelector('#stage').appendChild(fnKbRing);
let fnKbTicker = null;

function fnKbRender() {
  const kb = fnState.kb;
  fnKbBar.classList.toggle('hidden', !kb.on);
  fnKbRing.classList.toggle('hidden', !kb.on);
  if (!kb.on) return;
  if (!fnKbBar.querySelector('[data-fn="kb-exit"]')) {
    fnKbBar.innerHTML = `<span id="kbStatus"></span>
      <button class="btn btn-outline" data-fn="kb-exit">Done</button>`;
    fnKbBar.querySelector('[data-fn="kb-exit"]').onclick = () =>
      setKeyboardDrawing(false);
  }
  fnKbBar.querySelector('#kbStatus').innerHTML =
    `⌨️ Keyboard pen <b>${kb.penDown ? 'DOWN ✏️' : 'up'}</b>` +
    ' — arrows/WASD move (Shift = stride), <b>Space</b> pen down/up,' +
    ' <b>C</b> next colour, <b>Esc</b> done';
  fnKbRing.style.left = `${kb.x * zoom + panX}px`;
  fnKbRing.style.top = `${kb.y * zoom + panY}px`;
  fnKbRing.classList.toggle('pen-down', kb.penDown);
  fnKbRing.style.borderColor = ink;
}
function fnKbPenToggle() {
  if (fnSpectating()) { setKeyboardDrawing(false); return false; }
  const kb = fnState.kb;
  if (!kb.penDown) {
    if (typeof activeLayerLocked === 'function' && activeLayerLocked()) {
      toast('Active layer is locked — unlock it in Layers');
      return false;
    }
    const op = crdt.addElement('stroke', { x: 0, y: 0, color: ink,
      brush: brushState.id, brushSize: brushState.size,
      opacity: brushState.opacity / 100, z: Date.now() % 100000 });
    emit(op);
    kb.strokeId = op.id;
    kb.seq = 0;
    emit(crdt.addPoints(op.id, [{ x: kb.x, y: kb.y, seq: kb.seq, p: 0.6 }]));
    kb.penDown = true;
  } else {
    kb.penDown = false;
    kb.strokeId = null;
  }
  fnKbRender();
  return kb.penDown;
}
function fnKbMove(key, shift) {
  if (fnSpectating()) { setKeyboardDrawing(false); return null; }
  const kb = fnState.kb;
  const stage = document.querySelector('#stage');
  const bounds = { minX: -panX / zoom, minY: -panY / zoom,
    maxX: (stage.clientWidth - panX) / zoom,
    maxY: (stage.clientHeight - panY) / zoom };
  const next = Finale.keyboardStep({ x: kb.x, y: kb.y }, key, { shift, bounds });
  if (!next) return null;
  if (kb.penDown && kb.strokeId) {
    const pts = Finale.pointsBetween({ x: kb.x, y: kb.y }, next, 4)
      .map((p) => ({ x: p.x, y: p.y, seq: ++kb.seq, p: 0.6 }));
    emit(crdt.addPoints(kb.strokeId, pts));
  }
  kb.x = next.x;
  kb.y = next.y;
  fnKbRender();
  return next;
}
function fnCycleColour() {
  const swatches = [...document.querySelectorAll('.swatch')];
  const colours = swatches.length
    ? swatches.map((s) => s.dataset.color)
    : ['#ff0fa3', '#007dff', '#16a34a', '#f59e0b', '#7c3aed'];
  const idx = colours.indexOf(ink);
  ink = colours[(idx + 1) % colours.length];
  swatches.forEach((s) => {
    const on = s.dataset.color === ink;
    s.classList.toggle('active', on);
    s.setAttribute('aria-pressed', String(on));
  });
  if (typeof renderBrushPreview === 'function') renderBrushPreview();
  toast(`🎨 Ink is now ${ink}`);
  fnKbRender();
  return ink;
}
function setKeyboardDrawing(on) {
  const kb = fnState.kb;
  if (on && fnSpectating()) {
    toast('👀 Watch-only guests cannot draw — join in first');
    return false;
  }
  kb.on = !!on;
  if (kb.on) {
    const stage = document.querySelector('#stage');
    kb.x = (stage.clientWidth / 2 - panX) / zoom;
    kb.y = (stage.clientHeight / 2 - panY) / zoom;
    kb.penDown = false;
    kb.strokeId = null;
    document.querySelector('#panel').classList.add('hidden');
    if (fnKbTicker) clearInterval(fnKbTicker);
    fnKbTicker = setInterval(fnKbRender, 300); // follow zoom/pan
    toast('⌨️ Keyboard drawing on — Space puts the pen down');
  } else {
    kb.penDown = false;
    kb.strokeId = null;
    if (fnKbTicker) { clearInterval(fnKbTicker); fnKbTicker = null; }
    toast('⌨️ Keyboard drawing off');
  }
  fnKbRender();
  return kb.on;
}

/* ---------- zen focus 🧘 ---------- */
const fnZen = document.createElement('div');
fnZen.id = 'zenBar';
fnZen.className = 'hidden';
fnZen.innerHTML = `<span id="zenRing" aria-hidden="true"></span>
  <span id="zenLabel">Breathe in…</span>
  <button class="btn btn-outline" data-fn="zen-exit">Exit zen</button>`;
document.querySelector('#stage').appendChild(fnZen);
let fnZenTimer = null;
let fnZenStart = 0;
function fnZenTick() {
  const phase = Finale.breathingPhase((Date.now() - fnZenStart) / 1000,
    { reducedMotion: fnReducedMotion });
  const ring = document.querySelector('#zenRing');
  const label = document.querySelector('#zenLabel');
  if (ring) ring.style.transform = `scale(${phase.scale})`;
  if (label) label.textContent = phase.label;
}
function setZen(on) {
  fnState.zen = !!on;
  document.body.classList.toggle('finale-zen', fnState.zen);
  fnZen.classList.toggle('hidden', !fnState.zen);
  if (fnState.zen) {
    document.querySelector('#panel').classList.add('hidden');
    fnZenStart = Date.now();
    fnZenTick();
    if (fnZenTimer) clearInterval(fnZenTimer);
    fnZenTimer = setInterval(fnZenTick, 250);
    toast('🧘 Zen focus — just you and the drawing. Esc to leave.');
  } else if (fnZenTimer) {
    clearInterval(fnZenTimer);
    fnZenTimer = null;
  }
  return fnState.zen;
}
fnZen.querySelector('[data-fn="zen-exit"]').onclick = () => setZen(false);

/* One capture-phase key handler: keyboard pen first (it owns the
   arrows/Space while on), then zen's Esc. Typing in a field always
   wins over both. */
document.addEventListener('keydown', (e) => {
  const target = e.target;
  if (target && (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' ||
      target.isContentEditable)) return;
  const kb = fnState.kb;
  if (kb.on) {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      setKeyboardDrawing(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) fnKbPenToggle();
      return;
    }
    if (e.key.toLowerCase() === 'c') {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) fnCycleColour();
      return;
    }
    const moved = fnKbMove(
      e.key.length === 1 ? e.key.toLowerCase() : e.key, e.shiftKey);
    e.preventDefault(); e.stopPropagation();
    return;
  }
  if (fnState.zen && e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    setZen(false);
  }
}, true);

/* ---------- keepsake postcard 🖼️ ---------- */
async function generatePostcard(format, caption) {
  const bounds = Finale.contentBounds(snapshot(), 40);
  const layout = Finale.postcardLayout(bounds, format);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, layout.width, layout.height);
  grad.addColorStop(0, '#ff0fa3');
  grad.addColorStop(0.55, '#7c3aed');
  grad.addColorStop(1, '#007dff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, layout.width, layout.height);
  const f = layout.frame;
  ctx.fillStyle = '#ffffff';
  const rr = () => { ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(f.x, f.y, f.w, f.h, 36);
    else ctx.rect(f.x, f.y, f.w, f.h); };
  rr(); ctx.fill();
  ctx.save(); rr(); ctx.clip();
  ctx.fillStyle = '#f6f7fb';
  ctx.fillRect(f.x, f.y, f.w, f.h);
  if (bounds && typeof exportSvgClone === 'function') {
    const clone = await exportSvgClone();
    clone.querySelector(':scope > rect')?.remove();
    clone.querySelector('#onion')?.remove();
    clone.querySelector('#shapes')?.removeAttribute('transform');
    clone.setAttribute('viewBox',
      `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`);
    clone.setAttribute('width', layout.draw.w);
    clone.setAttribute('height', layout.draw.h);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
    });
    ctx.drawImage(img, layout.draw.x, layout.draw.y,
      layout.draw.w, layout.draw.h);
  } else {
    ctx.fillStyle = '#71717a';
    ctx.font = `600 ${Math.round(layout.width * 0.032)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('A blank board, full of promise ✨',
      layout.width / 2, f.y + f.h / 2);
  }
  ctx.restore();
  const text = [...String(caption || 'Drawn together 💖')].slice(0, 60).join('');
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  let capSize = Math.round(layout.width * 0.034);
  ctx.font = `800 ${capSize}px ui-sans-serif, system-ui, sans-serif`;
  while (ctx.measureText(text).width > layout.width * 0.9 && capSize > 14) {
    capSize -= 2;
    ctx.font = `800 ${capSize}px ui-sans-serif, system-ui, sans-serif`;
  }
  ctx.fillText(text, layout.width / 2,
    f.y + f.h + layout.captionH * 0.52);
  ctx.globalAlpha = 0.85;
  ctx.font = `600 ${Math.round(layout.width * 0.018)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(`room “${room}” · ${new Date().toLocaleDateString()}`,
    layout.width / 2, f.y + f.h + layout.captionH * 0.85);
  ctx.globalAlpha = 1;
  fnState.postcard = { dataUrl: canvas.toDataURL('image/png'),
    width: layout.width, height: layout.height,
    format: layout.format, empty: !bounds };
  return fnState.postcard;
}
async function openPostcard() {
  const chips = Object.entries(Finale.POSTCARD_FORMATS).map(([id, s]) =>
    `<button class="btn ${id === fnState.postcardFormat ? 'btn-primary' : 'btn-outline'}"
      data-fn-format="${id}">${s.label}</button>`).join('');
  showPanel(`<h3>🖼️ Keepsake postcard</h3>
    <p>Your whole board, framed pink-to-blue with a caption — a
    postcard, a phone wallpaper, or a square for sharing. Made on
    your device; the board itself is untouched.</p>
    <div class="share-toggle">${chips}</div>
    <label class="finale-caption">Caption
      <input id="postcardCaption" type="text" maxlength="60"
        value="${escapeHtml(fnState.postcardCaption || 'Drawn together 💖')}"></label>
    <img id="postcardPreview" class="postcard-preview"
      alt="Preview of your framed board postcard">
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-fn="download">⬇️ Download PNG</button>
      <button class="btn btn-outline" data-fn="refresh">🔄 Refresh preview</button>
    </div></div>`);
  const panel = document.querySelector('#panel');
  const refresh = async () => {
    const caption = panel.querySelector('#postcardCaption').value;
    fnState.postcardCaption = caption;
    let card;
    try { card = await generatePostcard(fnState.postcardFormat, caption); }
    catch (e) { toast('Postcard failed — try Refresh preview'); return null; }
    const preview = panel.querySelector('#postcardPreview');
    if (preview) preview.src = card.dataUrl;
    return card;
  };
  panel.querySelectorAll('[data-fn-format]').forEach((b) => {
    b.onclick = async () => {
      fnState.postcardFormat = b.dataset.fnFormat;
      await openPostcard();
    };
  });
  panel.querySelector('[data-fn="refresh"]').onclick = refresh;
  panel.querySelector('#postcardCaption')
    .addEventListener('change', refresh);
  panel.querySelector('[data-fn="download"]').onclick = async () => {
    const card = await refresh();
    if (!card) return;
    const a = document.createElement('a');
    a.href = card.dataUrl;
    a.download = `postcard-${room}.png`;
    a.click();
    toast('🖼️ Postcard downloaded — send it to someone you like');
  };
  return refresh();
}

/* ---------- confetti cannon 🎉 ---------- */
function fireConfetti() {
  const count = Finale.confettiCount({ reducedMotion: fnReducedMotion,
    lowQuality: fnLowQuality });
  if (!count) {
    toast('🎉 Hooray! (Confetti rests while reduced motion is on.)');
    return 0;
  }
  if (typeof confettiBurst === 'function') confettiBurst(count);
  toast('🎉 Confetti cannon!');
  return count;
}

addAction('Prompt wheel 🎡', 'Spin for a drawing idea',
  () => openWheel());
addAction('Keyboard drawing ⌨️', 'Draw with arrows/WASD and Space',
  () => setKeyboardDrawing(true));
addAction('Zen focus 🧘', 'Hide everything but the drawing, breathe',
  () => setZen(true));
addAction('Keepsake postcard 🖼️', 'Frame the board as a postcard or wallpaper',
  () => openPostcard());
addAction('Confetti cannon 🎉', 'Celebrate the board',
  () => fireConfetti());

window.__board.finale = { openWheel, spinWheel, setKeyboardDrawing,
  setZen, openPostcard, generatePostcard, fireConfetti,
  state: fnState,
  get lastSpin() { return fnState.lastSpin; },
  get keyboard() { return fnState.kb; },
  get zen() { return fnState.zen; },
  get postcard() { return fnState.postcard; } };
}
