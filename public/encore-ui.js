'use strict';
/* Encore UI: ghost collaborators, merge visualizer, living strokes,
   magic hold (+haptics), mood themes, Drawing DNA panel.
   Loaded after wow-ui.js. Everything here is render-only, ephemeral
   or local-only — no CRDT writes at all — so offline merge and
   convergence are untouched. Feature flag: ?encore=0 disables.
   Reduced motion / ?quality=low disables animation loops. */
if (params.get('encore') !== '0') {

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lowQuality = params.get('quality') === 'low' ||
  (navigator.connection && navigator.connection.saveData) ||
  (navigator.hardwareConcurrency || 8) <= 2;
const encoreState = {
  ghosts: false, living: false, mergeViz: true,
  mood: localStorage.getItem('crdt-whiteboard:mood') || 'paper',
};
function haptic(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}
function boardPos(e) {
  const r = svg.getBoundingClientRect();
  const z = typeof zoom !== 'undefined' ? zoom : 1;
  const px = typeof panX !== 'undefined' ? panX : 0;
  const py = typeof panY !== 'undefined' ? panY : 0;
  return { x: (e.clientX - r.left - px) / z, y: (e.clientY - r.top - py) / z };
}

/* ---------- ghost collaborators 👻 (render-only replay) ---------- */
const ghostsG = el('g', { id: 'ghosts', 'pointer-events': 'none' });
svg.insertBefore(ghostsG, cursorsG);
let ghostNodes = [];
let ghostRaf = null;
function buildGhosts() {
  ghostsG.innerHTML = '';
  ghostNodes = Encore.ghostTracks(timelapseOps(), {
    maxActors: lowQuality ? 3 : 6,
    maxPoints: lowQuality ? 220 : 600,
  }).map((track) => {
    const g = el('g', { class: 'ghost', opacity: '0.55' });
    const trail = el('polyline', {
      points: track.points.map((p) => `${p.x},${p.y}`).join(' '),
      fill: 'none', stroke: track.color, 'stroke-width': 2,
      'stroke-dasharray': '2 7', 'stroke-linecap': 'round', opacity: '0.35',
    });
    const arrow = el('path', {
      d: 'M0,0 L0,18 L5,13 L8,20 L11,18 L8,12 L14,12 Z',
      fill: track.color, stroke: '#fff', 'stroke-width': 1.5,
    });
    const label = el('text', { x: 16, y: 24, class: 'ghost-label',
      fill: track.color });
    label.textContent = '👻 ' + String(track.actor).slice(0, 10);
    const hand = el('g', { class: 'ghost-hand' });
    hand.append(arrow, label);
    g.append(trail, hand);
    ghostsG.appendChild(g);
    return { track, hand };
  });
  return ghostNodes.length;
}
function ghostTick(now) {
  if (!encoreState.ghosts) { ghostRaf = null; return; }
  const phase = (now % 16000) / 16000;
  ghostNodes.forEach(({ track, hand }, i) => {
    const p = Encore.ghostAt(track, phase + i * 0.17);
    if (p) hand.style.transform =
      `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
  });
  ghostRaf = requestAnimationFrame(ghostTick);
}
function setGhosts(on) {
  encoreState.ghosts = on;
  if (on) {
    const n = buildGhosts();
    if (!n) {
      encoreState.ghosts = false;
      toast('No ghost history yet — draw something first 👻');
      return false;
    }
    if (reducedMotion || lowQuality) {
      // Static ghosts: hands parked mid-track, no animation loop.
      ghostNodes.forEach(({ track, hand }, i) => {
        const p = Encore.ghostAt(track, 0.3 + i * 0.17);
        if (p) hand.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
      });
    } else if (!ghostRaf) {
      ghostRaf = requestAnimationFrame(ghostTick);
    }
    toast(`Ghost collaborators on 👻 replaying ${n} author${n > 1 ? 's' : ''} (render-only)`);
  } else {
    ghostsG.innerHTML = '';
    ghostNodes = [];
    toast('Ghosts off');
  }
  return encoreState.ghosts;
}

/* ---------- merge visualizer 🔀 (observe-only) ---------- */
const mergeLog = [];
let mergePending = [];
let mergeTimer = null;
function flashMerged(ids) {
  if (reducedMotion) return;
  for (const id of ids.slice(0, 40)) {
    const node = shapesG.querySelector(`:scope > [data-id="${CSS.escape(id)}"]`);
    if (!node) continue;
    node.classList.add('merge-flash');
    setTimeout(() => node.classList.remove('merge-flash'), 950);
  }
}
function flushMergeViz() {
  mergeTimer = null;
  if (!mergePending.length) return;
  const batch = mergePending;
  mergePending = [];
  const summary = Encore.mergeSummary(batch, me.id);
  const entry = { at: new Date().toISOString(), ...summary,
    fingerprint: Encore.fingerprint(crdt.snapshot()) };
  mergeLog.unshift(entry);
  if (mergeLog.length > 8) mergeLog.length = 8;
  if (!encoreState.mergeViz) return;
  flashMerged(summary.ids);
  const authors = Object.keys(summary.byActor).length;
  if (summary.remote >= 5 || summary.ids.length >= 3) {
    haptic(12);
    toast(`🔀 Merged ${summary.remote} op${summary.remote === 1 ? '' : 's'} ` +
      `from ${authors} author${authors === 1 ? '' : 's'} · board #${entry.fingerprint}`);
  }
}
const _encoreApply = crdt.apply.bind(crdt);
crdt.apply = (op) => {
  const changed = _encoreApply(op);
  if (changed && op && op.stamp && op.stamp.actor !== me.id) {
    mergePending.push(op);
    clearTimeout(mergeTimer);
    mergeTimer = setTimeout(flushMergeViz, 500);
  }
  return changed;
};
function openMergeViz() {
  const fp = Encore.fingerprint(crdt.snapshot());
  const rows = mergeLog.length
    ? mergeLog.map((m) => `<li>🔀 <b>${m.remote} ops</b> from ` +
      `${Object.keys(m.byActor).length} author(s) · ` +
      `${Object.entries(m.byType).map(([t, n]) => `${t}×${n}`).join(', ')}` +
      ` · board <code>#${m.fingerprint}</code></li>`).join('')
    : '<li>No remote merges seen yet this session — go offline, draw, reconnect.</li>';
  showPanel(`<h3>🔀 Merge visualizer</h3>
    <p>Every remote batch that merges flashes on the board. Two screens
    showing the same fingerprint hold the same board — that is
    convergence, visible.</p>
    <p class="dna-big">Board fingerprint <code>#${fp}</code></p>
    <ul class="shortcut-list">${rows}</ul>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-outline" data-encore="merge-toggle">
        ${encoreState.mergeViz ? 'Mute merge flashes' : 'Unmute merge flashes'}</button>
    </div></div>`);
  document.querySelector('#panel [data-encore="merge-toggle"]').onclick = () => {
    encoreState.mergeViz = !encoreState.mergeViz;
    toast(encoreState.mergeViz ? 'Merge flashes on 🔀' : 'Merge flashes muted');
    openMergeViz();
  };
}

/* ---------- living strokes 🌊 (render-only breathing) ---------- */
let livingRaf = null;
function livingTick(now) {
  if (!encoreState.living) { livingRaf = null; return; }
  const strokes = snapshot().filter((i) => i.kind === 'stroke' && !i.rotation);
  const cap = lowQuality ? 40 : 140;
  strokes.slice(0, cap).forEach((s, i) => {
    const node = shapesG.querySelector(`:scope > [data-id="${CSS.escape(s.id)}"]`);
    if (!node) return;
    const o = Encore.livingOffset(i, now);
    node.style.transform = `translate(${o.dx.toFixed(2)}px, ${o.dy.toFixed(2)}px)`;
  });
  livingRaf = requestAnimationFrame(livingTick);
}
function clearLivingTransforms() {
  shapesG.querySelectorAll(':scope > .shape').forEach((n) => {
    n.style.transform = '';
  });
}
function setLiving(on) {
  if (on && (reducedMotion || lowQuality)) {
    toast('Living strokes stay off with reduced motion / low quality 🌊');
    return false;
  }
  encoreState.living = on;
  if (on && !livingRaf) livingRaf = requestAnimationFrame(livingTick);
  if (!on) clearLivingTransforms();
  toast(on ? 'Living strokes on 🌊 your drawing breathes (render-only)'
           : 'Living strokes off');
  return on;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearLivingTransforms();
});

/* ---------- magic hold ✨ (+ haptics, render-only) ---------- */
const magicG = el('g', { id: 'magicLayer', 'pointer-events': 'none' });
svg.insertBefore(magicG, cursorsG);
let magic = null;
function magicRing(p, progress) {
  magicG.innerHTML = '';
  const ring = el('circle', { cx: p.x, cy: p.y,
    r: 12 + progress * 46, fill: 'none',
    stroke: progress >= 1 ? '#ff0fa3' : '#007dff',
    'stroke-width': 3, opacity: 0.35 + progress * 0.6,
    'stroke-dasharray': '6 5' });
  magicG.appendChild(ring);
}
function magicBurst(p) {
  magicG.innerHTML = '';
  if (!reducedMotion) {
    for (let i = 0; i < (lowQuality ? 8 : 18); i += 1) {
      const ang = (i / 18) * Math.PI * 2;
      const star = el('circle', { cx: p.x, cy: p.y, r: 3.5,
        fill: i % 2 ? '#ff0fa3' : '#007dff', class: 'magic-spark' });
      star.style.setProperty('--mx', `${Math.cos(ang) * 74}px`);
      star.style.setProperty('--my', `${Math.sin(ang) * 74}px`);
      magicG.appendChild(star);
    }
  }
  haptic([18, 40, 28]);
  toast('✨ Magic hold! (press-and-hold still, select tool)');
  setTimeout(() => { magicG.innerHTML = ''; }, 900);
}
svg.addEventListener('pointerdown', (e) => {
  if (typeof panToolActive === 'function' && panToolActive()) return;
  if (typeof tool !== 'undefined' && tool !== 'select') return;
  magic = { start: performance.now(), at: boardPos(e),
    client: { x: e.clientX, y: e.clientY }, fired: false,
    timer: setInterval(() => {
      if (!magic || magic.fired) return;
      const held = performance.now() - magic.start;
      magicRing(magic.at, Encore.magicProgress(held));
      if (Encore.isMagicHold(held, 0)) {
        magic.fired = true;
        magicBurst(magic.at);
      }
    }, 50) };
});
svg.addEventListener('pointermove', (e) => {
  if (!magic) return;
  const moved = Math.hypot(e.clientX - magic.client.x,
    e.clientY - magic.client.y);
  if (moved > 9 && !magic.fired) {
    clearInterval(magic.timer);
    magic = null;
    magicG.innerHTML = '';
  }
});
addEventListener('pointerup', () => {
  if (magic) { clearInterval(magic.timer); magic = null; }
});

/* ---------- mood themes 🎨 (local-only) ---------- */
const MOOD_VARS = ['--background', '--card', '--muted', '--border',
  '--dot', '--accent', '--foreground', '--muted-foreground',
  '--primary', '--primary-foreground', '--input'];
function applyMood(id, announce = true) {
  const mood = Encore.moodById(id);
  encoreState.mood = mood.id;
  // Theme swaps are instant: per-button colour transitions otherwise
  // leave header buttons unreadable mid-fade.
  document.body.classList.add('no-transitions');
  for (const v of MOOD_VARS) {
    if (mood.vars[v]) document.body.style.setProperty(v, mood.vars[v]);
    else document.body.style.removeProperty(v);
  }
  document.body.classList.toggle('dark', mood.dark);
  document.body.dataset.mood = mood.id;
  try { localStorage.setItem('crdt-whiteboard:mood', mood.id); } catch (e) {}
  void document.body.offsetHeight;
  requestAnimationFrame(() =>
    document.body.classList.remove('no-transitions'));
  if (announce) toast(`${mood.emoji} ${mood.name} mood`);
  return mood;
}
applyMood(encoreState.mood, false);

/* ---------- Drawing DNA 🧬 + Encore hub ---------- */
function openDNA() {
  const dna = Encore.drawingDNA(crdt.snapshot(), timelapseOps());
  const colors = dna.topColors.map((c) =>
    `<span class="dna-swatch" style="background:${escapeHtml(c.color)}" ` +
    `title="${escapeHtml(c.color)} ×${c.count}"></span>`).join('') ||
    'no colours yet';
  const authors = dna.authors.length
    ? dna.authors.map((a) => `<li><b>${escapeHtml(String(a.actor).slice(0, 14))}</b>` +
      ` — ${a.ops} ops (${Math.round(a.share * 100)}%)</li>`).join('')
    : '<li>Just you so far</li>';
  showPanel(`<h3>🧬 Drawing DNA</h3>
    <p class="dna-big">${dna.strokes} strokes · ${dna.distancePx.toLocaleString()}px drawn</p>
    <ul class="shortcut-list">
      <li>Longest stroke: ${dna.longestPx.toLocaleString()}px</li>
      <li>Elements: ${dna.elements} · ops merged: ${dna.ops}</li>
      <li>Top colours: ${colors}</li>
      <li>Board fingerprint: <code>#${dna.fingerprint}</code></li>
    </ul>
    <h4>Authors (ids from the op log)</h4><ul class="shortcut-list">${authors}</ul>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-encore="dna-copy">Copy DNA card</button>
      <button class="btn btn-outline" data-encore="hub">Encore hub ✨</button>
    </div></div>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-encore="dna-copy"]').onclick = async () => {
    const text = Encore.dnaShareText(dna, room);
    try { await navigator.clipboard.writeText(text); toast('DNA card copied 🧬'); }
    catch (e) { toast(text); }
  };
  panel.querySelector('[data-encore="hub"]').onclick = openEncoreHub;
}
function openEncoreHub() {
  const moods = Encore.MOODS.map((m) =>
    `<button class="btn ${encoreState.mood === m.id ? 'btn-primary' : 'btn-outline'}"
      data-mood="${m.id}">${m.emoji} ${m.name}</button>`).join('');
  showPanel(`<h3>✨ Encore</h3>
    <p>Render-only magic — none of this writes to the board, so merging
    stays exactly as safe as before.${reducedMotion || lowQuality
      ? ' Reduced motion / low quality is on, so animations stay calm.' : ''}</p>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-outline" data-encore="ghosts">👻 Ghosts ${encoreState.ghosts ? 'on' : 'off'}</button>
      <button class="btn btn-outline" data-encore="living">🌊 Living ${encoreState.living ? 'on' : 'off'}</button>
      <button class="btn btn-outline" data-encore="merge">🔀 Merge viz</button>
      <button class="btn btn-outline" data-encore="dna">🧬 Drawing DNA</button>
    </div></div>
    <h4>Mood theme 🎨</h4>
    <div class="anim-controls"><div class="row mood-row">${moods}</div></div>
    <p>Tip: with the select tool, <b>press and hold still</b> for a magic
    hold ✨. Disable this whole layer with <code>?encore=0</code>.</p>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-encore="ghosts"]').onclick = () => {
    setGhosts(!encoreState.ghosts); openEncoreHub();
  };
  panel.querySelector('[data-encore="living"]').onclick = () => {
    setLiving(!encoreState.living); openEncoreHub();
  };
  panel.querySelector('[data-encore="merge"]').onclick = openMergeViz;
  panel.querySelector('[data-encore="dna"]').onclick = openDNA;
  panel.querySelectorAll('[data-mood]').forEach((b) => {
    b.onclick = () => { applyMood(b.dataset.mood); openEncoreHub(); };
  });
}
addAction('Encore ✨', 'Ghosts, living strokes, moods, DNA', openEncoreHub);
addAction('Ghost collaborators 👻', 'Replay past authors as ghosts',
  () => setGhosts(!encoreState.ghosts));
addAction('Merge visualizer 🔀', 'See merges + convergence fingerprint',
  openMergeViz);
addAction('Living strokes 🌊', 'Your drawing gently breathes',
  () => setLiving(!encoreState.living));
addAction('Drawing DNA 🧬', 'Stroke distance, colours, authors, fingerprint',
  openDNA);
addAction('Mood themes 🎨', 'Paper, midnight, sunset, forest, neon, candy',
  openEncoreHub);

if (!localStorage.getItem('crdt-whiteboard:encore-seen')) {
  try { localStorage.setItem('crdt-whiteboard:encore-seen', '1'); } catch (e) {}
  setTimeout(() => toast('✨ New: Ghosts 👻, Merge visualizer 🔀, Living strokes 🌊, moods 🎨, Drawing DNA 🧬 — menu → Encore'), 2200);
}
window.__board.encore = { setGhosts, setLiving, applyMood, openDNA,
  openMergeViz, openEncoreHub, state: encoreState,
  get mergeLog() { return mergeLog; },
  get ghostCount() { return ghostNodes.length; } };
}
