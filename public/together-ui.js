'use strict';
/* Together UI: jam 🎸, spectator 👀, portal 🌀, remix 🌿, haptics 📳.
   Loaded after playground-ui.js. Jam is a local timer (drawings are
   ordinary strokes), spectator is a local view lock that follows the
   action, portals are render-only rings — teleporting commits ONE
   ordinary CRDT move op, remix seeds a new room with ordinary ops
   and remembers the family tree locally, haptics is local vibration.
   Feature flag: ?together=0 disables. Reduced motion: no portal spin,
   no confetti, spectator pans jump instead of gliding. */
if (params.get('together') !== '0') {

const tgReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tgState = { jam: false, spectating: false, portals: false,
  haptics: localStorage.getItem('crdt-whiteboard:haptics') !== '0' };
let tgLastTick = 0;
function tgHaptic(event) {
  const pattern = Together.hapticPattern(event, tgState.haptics);
  if (pattern == null) return null;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
  return pattern;
}
function tgVisibleCentre() {
  const r = svg.getBoundingClientRect();
  const z = typeof zoom !== 'undefined' ? zoom : 1;
  const px = typeof panX !== 'undefined' ? panX : 0;
  const py = typeof panY !== 'undefined' ? panY : 0;
  return { x: (r.width / 2 - px) / z, y: (r.height / 2 - py) / z,
    w: r.width / z, h: r.height / z };
}

/* ---------- haptics 📳 (opt-out, persisted) ---------- */
function setHaptics(on) {
  tgState.haptics = !!on;
  try {
    localStorage.setItem('crdt-whiteboard:haptics', on ? '1' : '0');
  } catch (e) {}
  if (on) tgHaptic('place');
  toast(on ? '📳 Haptics on — little buzzes for taps and teleports'
    : '📳 Haptics off');
  return tgState.haptics;
}
// Gentle tick while drawing (throttled), tap buzz on tool switches.
svg.addEventListener('pointermove', (e) => {
  if (!(e.buttons & 1) || !tgState.haptics) return;
  const now = performance.now();
  if (Together.shouldTick(tgLastTick, now)) {
    tgLastTick = now;
    tgHaptic('tap');
  }
});
document.querySelectorAll('[data-tool]').forEach((b) => {
  b.addEventListener('click', () => tgHaptic('tap'));
});

/* ---------- jam 🎸 (local timer, ordinary strokes) ---------- */
let tgJam = null; // {round, prompt, startedAt, durationMs, beforeIds, timer}
const tgJamBar = document.createElement('div');
tgJamBar.id = 'jamBar';
tgJamBar.className = 'hidden';
tgJamBar.setAttribute('role', 'status');
document.querySelector('#stage').appendChild(tgJamBar);
function tgRenderJamBar(phase) {
  const mm = Math.floor(phase.remainSec / 60);
  const ss = String(phase.remainSec % 60).padStart(2, '0');
  tgJamBar.innerHTML = `<span class="jam-prompt">🎸 Jam: draw <b>${escapeHtml(tgJam.prompt)}</b></span>
    <span class="jam-clock${phase.finalStretch ? ' jam-final' : ''}">${mm}:${ss}</span>
    <span class="jam-track"><i style="width:${Math.round(phase.frac * 100)}%"></i></span>
    <button class="btn btn-outline" data-jam="stop">Stop</button>`;
  tgJamBar.querySelector('[data-jam="stop"]').onclick = () => stopJam(false);
}
function startJam(durationSec = 90) {
  if (tgJam) stopJam(false);
  const round = Together.jamRound(Date.now()); // same 5-min round = same prompt
  tgJam = {
    round,
    prompt: Together.jamPrompt(room, round),
    startedAt: Date.now(),
    durationMs: Math.max(15, durationSec) * 1000,
    beforeIds: snapshot().map((i) => i.id),
    timer: null,
  };
  tgState.jam = true;
  tgJamBar.classList.remove('hidden');
  setTool('pen');
  tgRenderJamBar(Together.jamPhase(tgJam.startedAt, Date.now(), tgJam.durationMs));
  tgJam.timer = setInterval(() => {
    const phase = Together.jamPhase(tgJam.startedAt, Date.now(), tgJam.durationMs);
    tgRenderJamBar(phase);
    if (phase.phase === 'finished') stopJam(true);
  }, 250);
  toast(`🎸 Jam started — draw ${tgJam.prompt}! Friends starting in this round get the same prompt`);
  tgHaptic('place');
  return tgJam.prompt;
}
function stopJam(finished) {
  if (!tgJam) return null;
  clearInterval(tgJam.timer);
  const score = Together.jamScore(tgJam.beforeIds, snapshot());
  const prompt = tgJam.prompt;
  tgJam = null;
  tgState.jam = false;
  tgJamBar.classList.add('hidden');
  if (finished) {
    if (!tgReducedMotion && typeof confettiBurst === 'function') confettiBurst(70);
    tgHaptic('jamFinish');
    toast(`🎸 Jam done — “${prompt}” got ${score.added} new thing${score.added === 1 ? '' : 's'} (${score.strokes} strokes). Screenshot it!`);
  } else {
    toast('🎸 Jam stopped — your drawing stays, of course');
  }
  return score;
}

/* ---------- spectator 👀 (local view lock, follows the action) ---------- */
let tgSpectateTimer = null;
const tgSpectateBar = document.createElement('div');
tgSpectateBar.id = 'spectateBar';
tgSpectateBar.className = 'hidden';
tgSpectateBar.innerHTML = `<span>👀 Watching — drag to pan, view follows the drawing</span>
  <button class="btn btn-outline" data-spectate="pan" aria-pressed="true" title="Pan / hand — drag the canvas (H, or hold Space)">✋ Pan</button>
  <button class="btn btn-primary" data-spectate="join">Join in ✏️</button>`;
document.querySelector('#stage').appendChild(tgSpectateBar);
tgSpectateBar.querySelector('[data-spectate="join"]').onclick =
  () => setSpectator(false);
const tgPanBtn = tgSpectateBar.querySelector('[data-spectate="pan"]');
function tgSyncPanBtn() {
  tgPanBtn.setAttribute('aria-pressed', String(tool === 'hand'));
  tgPanBtn.classList.toggle('btn-primary', tool === 'hand');
  tgPanBtn.classList.toggle('btn-outline', tool !== 'hand');
}
tgPanBtn.onclick = () => { setTool(tool === 'hand' ? 'select' : 'hand'); tgSyncPanBtn(); };
// While spectating, board input is swallowed before app.js sees it —
// a spectator can never accidentally draw, move or delete anything.
svg.addEventListener('pointerdown', (e) => {
  // Pan is view-only, so spectators may always drag the canvas.
  const panning = (typeof panToolActive === 'function' && panToolActive()) ||
    e.button === 1;
  if (tgState.spectating && !panning) { e.stopPropagation(); e.preventDefault(); }
}, true);
svg.addEventListener('dblclick', (e) => {
  if (tgState.spectating) { e.stopPropagation(); e.preventDefault(); }
}, true);
// Watch-only must cover keyboard and toolbar too, not just pointer:
// Delete/Backspace and undo/redo used to mutate the board while
// spectating, and menu actions (clear board, templates) still ran.
addEventListener('keydown', (e) => {
  if (!tgState.spectating) return;
  if (e.target && e.target.matches &&
      e.target.matches('input, textarea, [contenteditable]')) return;
  if (Together.spectatorBlockedKey(e)) {
    e.stopPropagation(); e.preventDefault();
    toast('👀 Spectator mode — join in to edit');
  }
}, true);
document.addEventListener('click', (e) => {
  if (!tgState.spectating) return;
  const t = e.target;
  if (t.closest && (t.closest('#spectateBar') || t.closest('#reactionBar') ||
      t.closest('[data-tool="hand"]'))) return;
  if (t.closest && (t.closest('[data-tool]') || t.closest('#deleteBtn') ||
      t.closest('.menu-item'))) {
    e.stopPropagation(); e.preventDefault();
    toast('👀 Spectator mode — join in to edit');
  }
}, true);
let tgManualPanUntil = 0;
addEventListener('pointerup', () => {
  if (tgState.spectating && typeof drag !== 'undefined' &&
      drag && drag.mode === 'pan') tgManualPanUntil = Date.now() + 30000;
}, true);
function tgFollowAction() {
  tgSyncPanBtn();
  // Never fight a spectator who is panning by hand (30s grace).
  if (Date.now() < tgManualPanUntil ||
      (typeof drag !== 'undefined' && drag && drag.mode === 'pan')) return;
  const cursors = [...peers.values()].map((p) => p.cursor).filter(Boolean);
  const focus = Together.activityFocus(snapshot(), cursors);
  if (!focus) return;
  const r = svg.getBoundingClientRect();
  const target = Together.spectatorPan(focus,
    { width: r.width, height: r.height },
    typeof zoom !== 'undefined' ? zoom : 1);
  if (!target) return;
  if (tgReducedMotion) {
    panX = target.panX; panY = target.panY; applyZoom();
  } else {
    panX += (target.panX - panX) * 0.35; // glide, never yank
    panY += (target.panY - panY) * 0.35;
    applyZoom();
  }
}
function setSpectator(on) {
  tgState.spectating = !!on;
  document.body.classList.toggle('spectating', !!on);
  tgSpectateBar.classList.toggle('hidden', !on);
  clearInterval(tgSpectateTimer);
  if (on) {
    setTool('hand'); tgSyncPanBtn();
    tgFollowAction();
    tgSpectateTimer = setInterval(tgFollowAction, 900);
    toast('👀 Spectator mode — watch only, the view follows your friends');
  } else {
    if (tool === 'hand') setTool('select');
    toast('✏️ You are drawing again');
  }
  tgHaptic('tap');
  return tgState.spectating;
}
function spectatorLink() {
  const url = location.origin + location.pathname +
    '?room=' + encodeURIComponent(room) + '&spectate=1';
  if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
  toast('👀 Watch-only link copied — friends can watch, not touch');
  return url;
}

/* ---------- portal 🌀 (render-only rings, one explicit move op) ---------- */
let tgPortals = null; // [{x,y} pink, {x,y} blue] in board coords
const tgPortalG = el('g', { id: 'portals' });
svg.insertBefore(tgPortalG, cursorsG);
function tgPaintPortals() {
  tgPortalG.innerHTML = '';
  if (!tgPortals) return;
  const colours = ['#ff0fa3', '#007dff'];
  tgPortals.forEach((p, i) => {
    const g = el('g', { class: 'portal', 'data-portal': i,
      transform: `translate(${p.x},${p.y})` });
    g.appendChild(el('circle', { r: 52, fill: colours[i], opacity: 0.12 }));
    g.appendChild(el('circle', { r: 44, fill: 'none', stroke: colours[i],
      'stroke-width': 5, 'stroke-dasharray': '14 10', class: 'portal-ring' }));
    g.appendChild(el('circle', { r: 30, fill: 'none', stroke: colours[i],
      'stroke-width': 2.5, opacity: 0.65, class: 'portal-ring-rev' }));
    const label = el('text', { y: 72, 'text-anchor': 'middle',
      class: 'portal-label', fill: colours[i] });
    label.textContent = i === 0 ? '🌀 portal' : '🌀 portal';
    g.appendChild(label);
    g.addEventListener('dblclick', () => teleportSelected());
    tgPortalG.appendChild(g);
  });
  // Keep rings glued to the board through pan/zoom.
  const t = `translate(${typeof panX !== 'undefined' ? panX : 0},` +
    `${typeof panY !== 'undefined' ? panY : 0}) scale(${typeof zoom !== 'undefined' ? zoom : 1})`;
  tgPortalG.setAttribute('transform', t);
}
setInterval(() => { if (tgPortals) tgPaintPortals(); }, 400);
function placePortals() {
  const c = tgVisibleCentre();
  tgPortals = [
    { x: Math.round(c.x - c.w * 0.28), y: Math.round(c.y) },
    { x: Math.round(c.x + c.w * 0.28), y: Math.round(c.y) },
  ];
  tgState.portals = true;
  tgPaintPortals();
  toast('🌀 Portals open — select a sticker or shape, then Teleport (or double-click a ring)');
  tgHaptic('place');
  return tgPortals;
}
function removePortals() {
  tgPortals = null;
  tgState.portals = false;
  tgPaintPortals();
  toast('🌀 Portals closed');
}
function teleportSelected() {
  if (!tgPortals) { placePortals(); return null; }
  const item = selected ? getEl(selected) : null;
  if (!item) {
    toast('🌀 Select a sticker or shape first, then teleport it');
    tgHaptic('error');
    return null;
  }
  if (item.locked) {
    toast('🔒 That item is locked — unlock it before teleporting');
    tgHaptic('error');
    return null;
  }
  const plan = Together.teleportPlan(item, tgPortals);
  if (!plan) return null;
  emit(crdt.move(plan.id, plan.x, plan.y)); // ordinary CRDT move
  tgHaptic('teleport');
  toast(plan.to === 1 ? '🌀 Whoosh — through the pink portal, out the blue!'
    : '🌀 Whoosh — back through to the pink side!');
  return plan;
}

/* ---------- remix 🌿 + family tree ---------- */
function tgLineage() {
  try {
    return JSON.parse(localStorage.getItem('crdt-whiteboard:lineage') || '[]');
  } catch (e) { return []; }
}
function tgSaveLineage(records) {
  try {
    localStorage.setItem('crdt-whiteboard:lineage', JSON.stringify(records));
  } catch (e) {}
}
// Remember how we got here (branch/remix links carry their parent).
(function tgNoteArrival() {
  const parent = params.get('remixFrom') || params.get('branchFrom');
  if (parent && parent !== room) {
    tgSaveLineage(Together.recordLineage(tgLineage(), parent, room,
      new Date().toISOString()));
  }
})();
function remixBoard() {
  const items = snapshot();
  if (!items.length) { toast('Draw something first, then remix it 🌿'); return null; }
  const seed = (typeof Wow !== 'undefined' && Wow.branchSeed)
    ? Wow.branchSeed(items)
    : items.map((i) => ({ id: i.id, kind: i.kind, props: { ...i },
      points: i.points || [] }));
  const newRoom = Together.remixRoomName(room);
  try {
    localStorage.setItem('crdt-whiteboard:branch-seed:' + newRoom, JSON.stringify({
      from: room, atCount: items.length, totalOps: items.length, seed,
      createdAt: new Date().toISOString(),
    }));
  } catch (e) { toast('Board too big to remix from this browser'); return null; }
  tgSaveLineage(Together.recordLineage(tgLineage(), room, newRoom,
    new Date().toISOString()));
  const url = location.origin + location.pathname +
    '?room=' + encodeURIComponent(newRoom) + '&remixFrom=' + encodeURIComponent(room);
  if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
  toast('🌿 Remix created — same board, fresh room, link copied');
  tgHaptic('place');
  window.open(url, '_blank', 'noopener');
  return { newRoom, url, count: items.length };
}
function openFamilyTree() {
  const chain = Together.lineageChain(tgLineage(), room);
  const rows = chain.map((node) => {
    const url = location.origin + location.pathname +
      '?room=' + encodeURIComponent(node.room);
    return `<li style="margin-left:${node.depth * 22}px">
      ${node.depth ? '🌿 ' : '🌱 '}<a href="${url}" target="_blank" rel="noopener">${escapeHtml(node.room)}</a>
      ${node.current ? '<b>← you are here</b>' : ''}</li>`;
  }).join('');
  showPanel(`<h3>🌿 Board family tree</h3>
    <p>Every remix and branch remembers its parent, so you can always
    walk back to the original board.</p>
    <ul class="lineage-list">${rows}</ul>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-tg="remix">🌿 Remix this board</button>
    </div></div>`);
  document.querySelector('#panel [data-tg="remix"]').onclick = () => remixBoard();
}

/* ---------- Together hub ---------- */
function openTogether() {
  showPanel(`<h3>🎉 Together</h3>
    <p>Play with friends: race a jam prompt, watch without touching,
    teleport stickers through portals, or remix the board into a new
    room and keep the family tree.${tgReducedMotion
      ? ' Reduced motion is on, so portals stay still and the spectator view jumps gently.' : ''}</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-outline" data-tg="jam">🎸 Start a jam (90s)</button>
      <button class="btn ${tgState.spectating ? 'btn-primary' : 'btn-outline'}" data-tg="spectate">👀 Spectator ${tgState.spectating ? 'on' : 'off'}</button>
      <button class="btn btn-outline" data-tg="watchlink">🔗 Copy watch-only link</button>
      <button class="btn btn-outline" data-tg="portals">🌀 ${tgPortals ? 'Close portals' : 'Open portals'}</button>
      <button class="btn btn-outline" data-tg="teleport">✨ Teleport selected</button>
      <button class="btn btn-outline" data-tg="remix">🌿 Remix this board</button>
      <button class="btn btn-outline" data-tg="tree">🌱 Family tree</button>
      <button class="btn ${tgState.haptics ? 'btn-primary' : 'btn-outline'}" data-tg="haptics">📳 Haptics ${tgState.haptics ? 'on' : 'off'}</button>
    </div></div>
    <p>Jam prompts match for friends who start in the same 5-minute round.
    Teleporting is one ordinary move everyone sees; portals themselves
    are only on your screen. Disable this layer with
    <code>?together=0</code>.</p>`);
  const panel = document.querySelector('#panel');
  const wire = (name, fn, reopen = true) => {
    panel.querySelector(`[data-tg="${name}"]`).onclick = () => {
      fn();
      if (reopen) openTogether();
      else panel.classList.add('hidden');
    };
  };
  wire('jam', () => startJam(90), false);
  wire('spectate', () => setSpectator(!tgState.spectating), false);
  wire('watchlink', () => spectatorLink());
  wire('portals', () => (tgPortals ? removePortals() : placePortals()), false);
  wire('teleport', () => teleportSelected(), false);
  wire('remix', () => remixBoard(), false);
  wire('tree', () => openFamilyTree(), false);
  wire('haptics', () => setHaptics(!tgState.haptics));
}
addAction('Together 🎉', 'Jam, spectator, portals, remix, haptics', openTogether);
addAction('Jam 🎸', '90-second drawing sprint, same prompt for friends',
  () => startJam(90));
addAction('Spectator 👀', 'Watch only — view follows the drawing',
  () => setSpectator(!tgState.spectating));
addAction('Portals 🌀', 'Open pink/blue portals, teleport the selected thing',
  () => (tgPortals ? teleportSelected() : placePortals()));
addAction('Remix board 🌿', 'Fork this board into a new room, keep the family tree',
  () => remixBoard());
addAction('Family tree 🌱', 'Walk back to the original board', openFamilyTree);
addAction('Haptics 📳', 'Little buzzes for taps and teleports (phones)',
  () => setHaptics(!tgState.haptics));

if (params.get('spectate') === '1') setSpectator(true);
if (!localStorage.getItem('crdt-whiteboard:together-seen')) {
  try { localStorage.setItem('crdt-whiteboard:together-seen', '1'); } catch (e) {}
  setTimeout(() => toast('🎉 New: Jam 🎸, Spectator 👀, Portals 🌀, Remix 🌿 — menu → Together'), 3400);
}
window.__board.together = { startJam, stopJam, setSpectator, spectatorLink,
  placePortals, removePortals, teleportSelected, remixBoard,
  openFamilyTree, openTogether, setHaptics, tgHaptic, state: tgState,
  get jam() { return tgJam; },
  get portals() { return tgPortals; },
  get lineage() { return tgLineage(); } };
}
