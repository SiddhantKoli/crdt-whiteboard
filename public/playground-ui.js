'use strict';
/* Playground UI: light painting 🌠, physics stickers 🧲, audio
   brushes 🎵, pocket mode 📱. Loaded after encore-ui.js.
   Render-only / local-only except ONE explicit write: "Keep them
   there" after a gravity drop commits final positions as ordinary
   CRDT move ops. Light trails never touch the op log, audio is
   local sound (opt-in, created on tap), pocket mode is local layout.
   Feature flag: ?playground=0 disables. Reduced motion: no light
   trail, gravity settles instantly instead of animating.
   Low quality (?quality=low / save-data / ≤2 cores): smaller trail,
   softer glow, slower melody. */
if (params.get('playground') !== '0') {

const pgReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pgLowQuality = params.get('quality') === 'low' ||
  (navigator.connection && navigator.connection.saveData) ||
  (navigator.hardwareConcurrency || 8) <= 2;
const pgState = { light: false, audio: false, pocket: false,
  gravity: false, gravitySettled: false };
function pgHaptic(pattern) {
  if (pgReducedMotion) return;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}
function pgDrawingActive() {
  if (typeof panToolActive === 'function' && panToolActive()) return false;
  return tool === 'pen' && !(typeof eraserOn !== 'undefined' && eraserOn) &&
    !(typeof activeLayerLocked === 'function' && activeLayerLocked());
}
function pgBoardPos(e) {
  const r = svg.getBoundingClientRect();
  const z = typeof zoom !== 'undefined' ? zoom : 1;
  const px = typeof panX !== 'undefined' ? panX : 0;
  const py = typeof panY !== 'undefined' ? panY : 0;
  return { x: (e.clientX - r.left - px) / z, y: (e.clientY - r.top - py) / z };
}
function pgVisibleRect() {
  const r = svg.getBoundingClientRect();
  const z = typeof zoom !== 'undefined' ? zoom : 1;
  const px = typeof panX !== 'undefined' ? panX : 0;
  const py = typeof panY !== 'undefined' ? panY : 0;
  // Gravity floor = just above whatever bottom UI is showing, so
  // stickers land where you can see them, not behind the brush dock.
  let floorClient = r.bottom;
  for (const sel of ['#brushDock', '#presetBar', '#pocketBar']) {
    const dock = document.querySelector(sel);
    if (dock && !dock.classList.contains('hidden')) {
      const dr = dock.getBoundingClientRect();
      const cs = getComputedStyle(dock);
      if (cs.display !== 'none' && cs.visibility !== 'hidden' &&
          dr.height > 0 && dr.top > r.top) {
        floorClient = Math.min(floorClient, dr.top);
      }
    }
  }
  return { left: -px / z, top: -py / z,
    right: (r.width - px) / z,
    floor: (floorClient - r.top - py) / z - 6,
    width: r.width / z, height: r.height / z };
}

/* ---------- light painting 🌠 (render-only trail + glow) ---------- */
const pgTrailG = el('g', { id: 'lightTrail', 'pointer-events': 'none' });
svg.insertBefore(pgTrailG, cursorsG);
let pgTrail = [];        // {node, born, life}
let pgTrailRaf = null;
let pgLastTrail = null;  // {x, y, t}
function pgTrailTick(now) {
  pgTrail = pgTrail.filter((d) => {
    const s = Playground.trailDot(now - d.born, d.life);
    if (!s.alive) { d.node.remove(); return false; }
    d.node.setAttribute('r', s.radius.toFixed(1));
    d.node.setAttribute('opacity', (s.alpha * 0.92).toFixed(3));
    return true;
  });
  pgTrailRaf = pgTrail.length ? requestAnimationFrame(pgTrailTick) : null;
}
function pgSpawnTrail(p, speed) {
  const cap = Playground.trailCap(pgLowQuality, pgReducedMotion);
  if (!cap || pgTrail.length >= cap) return;
  const node = el('circle', { cx: p.x, cy: p.y, r: 3,
    fill: Playground.lightColorAt(speed, ink), class: 'light-dot' });
  pgTrailG.appendChild(node);
  pgTrail.push({ node, born: performance.now(),
    life: pgLowQuality ? 900 : 1400 });
  if (!pgTrailRaf) pgTrailRaf = requestAnimationFrame(pgTrailTick);
}
svg.addEventListener('pointermove', (e) => {
  if (!pgState.light || !(e.buttons & 1) || !pgDrawingActive()) { pgLastTrail = null; return; }
  const p = pgBoardPos(e);
  const now = performance.now();
  if (pgLastTrail) {
    const dist = Math.hypot(p.x - pgLastTrail.x, p.y - pgLastTrail.y);
    const speed = dist / Math.max(1, now - pgLastTrail.t);
    if (dist >= 7) { pgSpawnTrail(p, speed); pgLastTrail = { ...p, t: now }; }
  } else pgLastTrail = { ...p, t: now };
});
function setLight(on) {
  pgState.light = on;
  document.body.classList.toggle('light-painting', on);
  document.body.classList.toggle('pg-low', pgLowQuality);
  if (on) {
    setTool('pen');
    toast(pgReducedMotion
      ? '🌠 Light painting on — glow strokes, no trail (reduced motion)'
      : '🌠 Light painting on — draw fast for neon trails, slow for your ink');
  } else {
    pgTrail.forEach((d) => d.node.remove());
    pgTrail = [];
    toast('Light painting off');
  }
  pgHaptic(10);
  return on;
}

/* ---------- physics stickers 🧲 (render-only until you keep them) ---------- */
let pgBodies = [];
let pgOriginals = [];
let pgPhysicsRaf = null;
let pgPhysicsLast = 0;
function pgNodeFor(id) {
  return shapesG.querySelector(`:scope > [data-id="${CSS.escape(id)}"]`);
}
function pgPaintBodies() {
  const orig = new Map(pgOriginals.map((o) => [o.id, o]));
  for (const b of pgBodies) {
    const node = pgNodeFor(b.id);
    const o = orig.get(b.id);
    if (!node || !o) continue;
    node.classList.add('physics-body');
    const dRot = b.rot - (o.rotation || 0);
    node.style.transform =
      `translate(${(b.x - o.x).toFixed(1)}px, ${(b.y - o.y).toFixed(1)}px)` +
      ` rotate(${b.rot.toFixed(1)}deg)`;
  }
}
function pgClearPhysicsPaint() {
  for (const b of pgBodies) {
    const node = pgNodeFor(b.id);
    if (node) { node.style.transform = ''; node.classList.remove('physics-body'); }
  }
}
function pgSettlePhysics() {
  clearTimeout(pgSafetyTimer);
  pgState.gravity = false;
  pgState.gravitySettled = true;
  pgPhysicsRaf = null;
  const plan = Playground.commitPlan(pgOriginals, pgBodies);
  pgHaptic([14, 40, 14]);
  showPanel(`<h3>🧲 Gravity drop</h3>
    <p>They fell, bounced and settled — but only on <b>your</b> screen
    so far. Nothing has been written to the board yet.</p>
    <p>${plan.length
      ? `${plan.length} item${plan.length === 1 ? '' : 's'} moved. Keep them there for everyone, or put them back?`
      : 'Nothing really moved, so there is nothing to keep.'}</p>
    <div class="anim-controls"><div class="row">
      ${plan.length ? '<button class="btn btn-primary" data-pg="keep">Keep them there ✓</button>' : ''}
      <button class="btn btn-outline" data-pg="putback">Put them back</button>
    </div></div>`);
  const panel = document.querySelector('#panel');
  const keep = panel.querySelector('[data-pg="keep"]');
  if (keep) keep.onclick = () => { keepPhysics(); panel.classList.add('hidden'); };
  panel.querySelector('[data-pg="putback"]').onclick = () => {
    putBackPhysics(); panel.classList.add('hidden');
  };
  const closeBtn = panel.querySelector('.panel-close');
  if (closeBtn) closeBtn.onclick = () => { putBackPhysics(); panel.classList.add('hidden'); };
}
function pgPhysicsTick(now) {
  if (!pgState.gravity) { pgPhysicsRaf = null; return; }
  // Advance by real elapsed time in fixed substeps: a backgrounded
  // or janky tab must not slow gravity down (rAF throttling would
  // otherwise stretch a 1.6s drop past the safety timeout).
  let remaining = Math.min(1000, now - pgPhysicsLast || 16.7);
  pgPhysicsLast = now;
  const bounds = pgVisibleRect();
  while (remaining > 0 && !Playground.allSleeping(pgBodies)) {
    const step = Math.min(16.7, remaining);
    pgBodies = Playground.stepPhysics(pgBodies, step, bounds);
    remaining -= step;
  }
  pgPaintBodies();
  if (Playground.allSleeping(pgBodies)) { pgSettlePhysics(); return; }
  pgPhysicsRaf = requestAnimationFrame(pgPhysicsTick);
}
let pgSafetyTimer = null;
function dropStickers(fling = false) {
  clearTimeout(pgSafetyTimer);
  const rect = pgVisibleRect();
  const hidden = new Set(snapshot()
    .filter((i) => i.kind === 'layer' && i.visible === false).map((i) => i.id));
  const items = snapshot().filter((i) =>
    (i.kind === 'sticker' || i.kind === 'sticky') && !i.locked &&
    !(i.layerId && hidden.has(i.layerId)) &&
    !(typeof layerLockedFor === 'function' && layerLockedFor(i)) &&
    i.x + (Math.abs(i.w) || 80) > rect.left && i.x < rect.right &&
    i.y + (Math.abs(i.h) || 80) > rect.top && i.y < rect.floor + 200);
  if (!items.length) {
    toast('No stickers or sticky notes to drop yet 🧲 place a sticker first');
    return 0;
  }
  pgClearPhysicsPaint();
  pgOriginals = items.map((i) => ({ ...i }));
  pgBodies = items.map((i, idx) => Playground.makeBody(i, fling
    ? { vx: (Math.random() - 0.5) * 520, vy: -420 - Math.random() * 260,
        vrot: (Math.random() - 0.5) * 260 }
    : { vx: ((idx % 5) - 2) * 26, vrot: ((idx % 3) - 1) * 36 }));
  pgState.gravitySettled = false;
  pgHaptic(16);
  if (pgReducedMotion) {
    // Calm version: settle instantly, no falling animation.
    const bounds = pgVisibleRect();
    for (let i = 0; i < 900 && !Playground.allSleeping(pgBodies); i += 1) {
      pgBodies = Playground.stepPhysics(pgBodies, 16.7, bounds);
    }
    pgPaintBodies();
    pgSettlePhysics();
    return items.length;
  }
  pgState.gravity = true;
  pgPhysicsLast = performance.now();
  if (!pgPhysicsRaf) pgPhysicsRaf = requestAnimationFrame(pgPhysicsTick);
  toast(fling ? '🧲 Fling! Stickers everywhere' : '🧲 Gravity on — watch them fall');
  // Safety: never animate forever on a huge board.
  const gen = (pgState.gravityGen = (pgState.gravityGen || 0) + 1);
  pgSafetyTimer = setTimeout(() => {
    if (pgState.gravity && pgState.gravityGen === gen && !document.hidden) {
      pgState.gravity = false; pgSettlePhysics();
    }
  }, 8000);
  return items.length;
}
function keepPhysics() {
  const now = new Map(snapshot().map((i) => [i.id, i]));
  const plan = Playground.commitPlan(pgOriginals, pgBodies).filter((p) => {
    const cur = now.get(p.id);
    const orig = pgOriginals.find((o) => o.id === p.id);
    return cur && orig && Math.abs((cur.x || 0) - (orig.x || 0)) < 1 &&
      Math.abs((cur.y || 0) - (orig.y || 0)) < 1;
  });
  pgClearPhysicsPaint();
  for (const p of plan) {
    emit(crdt.move(p.id, p.x, p.y));
    const orig = pgOriginals.find((o) => o.id === p.id);
    if (orig && ((orig.rotation || 0) % 360) !== p.rotation) {
      emit(crdt.setProps(p.id, { rotation: p.rotation }));
    }
  }
  pgBodies = []; pgOriginals = [];
  pgState.gravitySettled = false;
  toast(plan.length
    ? `🧲 Kept — ${plan.length} item${plan.length === 1 ? '' : 's'} moved for everyone`
    : 'Nothing to keep');
  return plan.length;
}
function putBackPhysics() {
  clearTimeout(pgSafetyTimer);
  pgClearPhysicsPaint();
  pgBodies = []; pgOriginals = [];
  pgState.gravity = false;
  pgState.gravitySettled = false;
  toast('Put back — board unchanged 🧲');
}

/* ---------- audio brushes 🎵 (local sound, opt-in) ---------- */
let pgAudioCtx = null;
let pgVoice = null;      // {osc, gain, pan}
let pgLastAudioPos = null;
function pgEnsureAudio() {
  if (!pgAudioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    pgAudioCtx = new AC();
  }
  if (pgAudioCtx.state === 'suspended') pgAudioCtx.resume();
  return pgAudioCtx;
}
function pgNote(freq, gainValue, panValue, when = 0, dur = 0.32) {
  const ctx = pgEnsureAudio();
  if (!ctx) return false;
  const t = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainValue), t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let tail = gain;
  if (ctx.createStereoPanner) {
    const pan = ctx.createStereoPanner();
    pan.pan.value = panValue;
    gain.connect(pan); tail = pan;
  }
  osc.connect(gain); tail.connect(ctx.destination);
  osc.start(t); osc.stop(t + dur + 0.05);
  return true;
}
function setAudio(on) {
  if (on && !pgEnsureAudio()) {
    toast('Audio is not available in this browser 🎵');
    return false;
  }
  pgState.audio = on;
  if (!on && typeof pgStopVoice === 'function') pgStopVoice();
  if (on) {
    setTool('pen');
    // A friendly two-note hello so you know it works, quietly.
    const rect = pgVisibleRect();
    pgNote(Playground.noteForY(rect.height * 0.35, rect.height).freq, 0.12, -0.2);
    pgNote(Playground.noteForY(rect.height * 0.2, rect.height).freq, 0.12, 0.2, 0.14);
    toast('🎵 Audio brushes on — high on the board sings high, fast is louder');
  } else toast('Audio brushes off');
  pgHaptic(10);
  return on;
}
svg.addEventListener('pointerdown', (e) => {
  if (!pgState.audio || !pgDrawingActive()) return;
  pgStopVoice();
  const ctx = pgEnsureAudio();
  if (!ctx) return;
  const p = pgBoardPos(e);
  const rect = pgVisibleRect();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = Playground.noteForY(p.y - rect.top, rect.height).freq;
  gain.gain.value = 0.0001;
  let tail = gain;
  let pan = null;
  if (ctx.createStereoPanner) {
    pan = ctx.createStereoPanner();
    pan.pan.value = Playground.panForX(p.x - rect.left, rect.width);
    gain.connect(pan); tail = pan;
  }
  osc.connect(gain); tail.connect(ctx.destination);
  osc.start();
  pgVoice = { osc, gain, pan };
  pgLastAudioPos = { ...p, t: performance.now() };
});
svg.addEventListener('pointermove', (e) => {
  if (!pgVoice || !pgState.audio) return;
  const p = pgBoardPos(e);
  const rect = pgVisibleRect();
  const now = performance.now();
  const dist = pgLastAudioPos
    ? Math.hypot(p.x - pgLastAudioPos.x, p.y - pgLastAudioPos.y) : 0;
  const speed = dist / Math.max(1, now - (pgLastAudioPos?.t || now));
  const ctx = pgAudioCtx;
  pgVoice.osc.frequency.setTargetAtTime(
    Playground.noteForY(p.y - rect.top, rect.height).freq, ctx.currentTime, 0.03);
  pgVoice.gain.gain.setTargetAtTime(
    Playground.gainForSpeed(speed) * 0.55, ctx.currentTime, 0.05);
  if (pgVoice.pan) pgVoice.pan.pan.setTargetAtTime(
    Playground.panForX(p.x - rect.left, rect.width), ctx.currentTime, 0.05);
  pgLastAudioPos = { ...p, t: now };
});
function pgStopVoice() {
  if (!pgVoice) return;
  const { osc, gain } = pgVoice;
  pgVoice = null;
  try {
    gain.gain.setTargetAtTime(0.0001, pgAudioCtx.currentTime, 0.04);
    osc.stop(pgAudioCtx.currentTime + 0.18);
  } catch (e) {}
}
addEventListener('pointerup', pgStopVoice);
addEventListener('pointercancel', pgStopVoice);
addEventListener('blur', pgStopVoice);
document.addEventListener('visibilitychange', () => { if (document.hidden) pgStopVoice(); });
let pgPlayingUntil = 0;
function playDrawing() {
  if (performance.now() < pgPlayingUntil) { toast('Already playing 🎶'); return 0; }
  if (!pgEnsureAudio()) { toast('Audio is not available here 🎵'); return 0; }
  const rect = pgVisibleRect();
  const plan = Playground.melodyPlan(snapshot(), {
    slices: pgLowQuality ? 20 : 32, height: rect.height, top: rect.top });
  const notes = plan.filter((n) => !n.rest);
  if (!notes.length) {
    toast('Draw something first, then I will play it 🎶');
    return 0;
  }
  const stepSec = pgLowQuality ? 0.24 : 0.18;
  pgPlayingUntil = performance.now() + (plan.length * stepSec + 0.4) * 1000;
  for (const n of notes) {
    pgNote(n.freq, 0.2, Playground.panForX(n.x - rect.left, rect.width),
      n.at * stepSec, 0.34);
  }
  toast(`🎶 Playing your drawing — ${notes.length} notes, left to right`);
  pgHaptic([10, 60, 10]);
  return notes.length;
}

/* ---------- pocket mode 📱 (local layout, one thumb) ---------- */
const pgPocketBar = document.createElement('div');
pgPocketBar.id = 'pocketBar';
pgPocketBar.className = 'hidden';
pgPocketBar.setAttribute('role', 'toolbar');
pgPocketBar.setAttribute('aria-label', 'Pocket mode');
pgPocketBar.innerHTML = `
  <button data-pocket="draw" aria-label="Draw">✏️<span>Draw</span></button>
  <button data-pocket="select" aria-label="Select">👆<span>Select</span></button>
  <button data-pocket="pan" aria-label="Pan / hand">✋<span>Pan</span></button>
  <button data-pocket="colour" aria-label="Next colour"><i id="pocketInk"></i><span>Colour</span></button>
  <button data-pocket="sticker" aria-label="Stickers">⭐<span>Stickers</span></button>
  <button data-pocket="play" aria-label="Play my drawing">🎶<span>Play</span></button>
  <button data-pocket="exit" aria-label="Exit pocket mode">✕<span>Exit</span></button>`;
document.querySelector('#stage').appendChild(pgPocketBar);
function pgSyncPocketInk() {
  const dot = pgPocketBar.querySelector('#pocketInk');
  if (dot) dot.style.background = ink;
}
pgPocketBar.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pocket]');
  if (!btn) return;
  pgHaptic(10);
  const action = btn.dataset.pocket;
  if (action === 'draw') setTool('pen');
  else if (action === 'select') setTool('select');
  else if (action === 'pan') setTool('hand');
  else if (action === 'sticker') toggleStickerPanel();
  else if (action === 'play') playDrawing();
  else if (action === 'exit') setPocket(false);
  else if (action === 'colour') {
    const next = Playground.nextInk(ink, palette);
    ink = next; // next ink only — never recolour the selected element
    document.querySelectorAll('.swatch').forEach((s) => {
      s.classList.toggle('active', s.dataset.color === next);
      s.setAttribute('aria-pressed', String(s.dataset.color === next));
    });
    if (typeof renderBrushPreview === 'function') renderBrushPreview();
    pgSyncPocketInk();
    toast('Colour changed 🎨');
  }
});
addEventListener('resize', () => { if (pgState.pocket) setPocket(true); });
function setPocket(on) {
  pgState.pocket = on;
  const layout = Playground.pocketLayout(innerWidth);
  document.body.classList.toggle('pocket', on);
  document.body.classList.toggle('pocket-no-labels', on && !layout.showLabels);
  pgPocketBar.classList.toggle('hidden', !on);
  pgPocketBar.style.height = layout.barHeight + 'px';
  pgSyncPocketInk();
  if (on && !setPocket._wasOn) {
    setTool('pen');
    toast('📱 Pocket mode — big one-thumb bar, Exit brings everything back');
  } else if (!on && setPocket._wasOn) toast('Pocket mode off');
  setPocket._wasOn = on;
  pgHaptic(12);
  return on;
}

/* ---------- Playground hub ---------- */
function openPlayground() {
  showPanel(`<h3>🎪 Playground</h3>
    <p>Toys for the board. Light trails, gravity and music are only on
    your screen — the board itself changes only if you press
    <b>Keep them there</b> after a gravity drop.${pgReducedMotion
      ? ' Reduced motion is on, so trails stay off and gravity settles instantly.' : ''}</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn ${pgState.light ? 'btn-primary' : 'btn-outline'}" data-pg="light">🌠 Light painting ${pgState.light ? 'on' : 'off'}</button>
      <button class="btn btn-outline" data-pg="drop">🧲 Gravity drop</button>
      <button class="btn btn-outline" data-pg="fling">🌀 Fling stickers</button>
      <button class="btn ${pgState.audio ? 'btn-primary' : 'btn-outline'}" data-pg="audio">🎵 Audio brushes ${pgState.audio ? 'on' : 'off'}</button>
      <button class="btn btn-outline" data-pg="play">🎶 Play my drawing</button>
      <button class="btn ${pgState.pocket ? 'btn-primary' : 'btn-outline'}" data-pg="pocket">📱 Pocket mode ${pgState.pocket ? 'on' : 'off'}</button>
    </div></div>
    <p>Tips: draw <b>fast</b> in light mode for neon trails. In audio
    mode, higher on the board = higher note, and every note is
    pentatonic so nothing sounds wrong. Disable this layer with
    <code>?playground=0</code>.</p>`);
  const panel = document.querySelector('#panel');
  const wire = (name, fn, reopen = true) => {
    panel.querySelector(`[data-pg="${name}"]`).onclick = () => {
      fn();
      if (reopen) openPlayground();
      else panel.classList.add('hidden');
    };
  };
  wire('light', () => setLight(!pgState.light));
  wire('drop', () => dropStickers(false), false);
  wire('fling', () => dropStickers(true), false);
  wire('audio', () => setAudio(!pgState.audio));
  wire('play', () => playDrawing(), false);
  wire('pocket', () => setPocket(!pgState.pocket), false);
}
addAction('Playground 🎪', 'Light painting, gravity, audio brushes, pocket mode',
  openPlayground);
addAction('Light painting 🌠', 'Neon glow strokes with fading light trails',
  () => setLight(!pgState.light));
addAction('Gravity drop 🧲', 'Stickers fall and bounce — keep or put back',
  () => dropStickers(false));
addAction('Audio brushes 🎵', 'Draw music: height is pitch, speed is loudness',
  () => setAudio(!pgState.audio));
addAction('Play my drawing 🎶', 'Hear your strokes as a melody, left to right',
  () => playDrawing());
addAction('Pocket mode 📱', 'Big one-thumb bar for phones',
  () => setPocket(!pgState.pocket));

let pgSeen = true;
try { pgSeen = !!localStorage.getItem('crdt-whiteboard:playground-seen'); } catch (e) {}
if (!pgSeen) {
  try { localStorage.setItem('crdt-whiteboard:playground-seen', '1'); } catch (e) {}
  setTimeout(() => toast('🎪 New: Light painting 🌠, Gravity drop 🧲, Audio brushes 🎵, Pocket mode 📱 — menu → Playground'), 2600);
}
window.__board.playground = { setLight, dropStickers, keepPhysics,
  putBackPhysics, setAudio, playDrawing, setPocket, openPlayground,
  state: pgState,
  get bodies() { return pgBodies; },
  get trailCount() { return pgTrail.length; },
  get audioReady() { return !!pgAudioCtx; } };
}
