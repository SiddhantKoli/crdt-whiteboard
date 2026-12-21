'use strict';
/* Arcade UI: blind draw 🙈, one-line challenge 〰️, colour lab 🎨,
   achievements 🏆, ambience weather 🌦️. Loaded last. The games only
   watch the strokes you draw yourself (ordinary CRDT ops); hiding
   the board, palettes, badges and weather are local/render-only and
   write nothing. Feature flag ?arcade=0. Reduced motion: no
   confetti, weather is a still sprinkle with no animation loop.
   Low quality: fewer weather particles. */
if (params.get('arcade') !== '0') {

const arReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const arLowQuality = params.get('quality') === 'low' ||
  (navigator.connection && navigator.connection.saveData) ||
  (navigator.hardwareConcurrency || 8) <= 2;
const arState = { game: null, weather: null, particles: [],
  paletteSeed: room, paletteStyle: 'analogous', lastResult: null };
function arStore(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* private mode: features still work, just forgetful */ }
  return value;
}

/* ---------- drawing games 🙈〰️ ---------- */
const arBar = document.createElement('div');
arBar.id = 'arcadeBar';
arBar.className = 'hidden';
arBar.setAttribute('role', 'status');
document.querySelector('#stage').appendChild(arBar);

function arStrokeBaseline() {
  const base = new Map();
  for (const el of snapshot()) {
    if (el.kind === 'stroke') base.set(el.id, (el.points || []).length);
  }
  return base;
}
function arGameDelta(game) {
  let strokes = 0;
  let points = 0;
  for (const el of snapshot()) {
    if (el.kind !== 'stroke') continue;
    // Only your own strokes count — friends drawing live are not you.
    if (!el.id.startsWith(`el:${me.id}:`)) continue;
    const before = game.baseline.get(el.id);
    const now = (el.points || []).length;
    if (before === undefined) { strokes += 1; points += now; }
    else points += Math.max(0, now - before);
  }
  return { strokes, points };
}
function arRenderBar() {
  const game = arState.game;
  if (!game) { arBar.classList.add('hidden'); arBar._game = null; return; }
  if (arBar._game === game && !arBar.classList.contains('hidden')) {
    const clock = arBar.querySelector('.arcade-clock');
    if (clock && game.deadline) {
      clock.textContent = `${Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000))}s`;
    }
    return; // never rebuild buttons under keyboard focus
  }
  arBar._game = game;
  const left = game.deadline
    ? Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000)) : null;
  arBar.innerHTML = `<span>${game.kind === 'blind' ? '🙈 Blind draw' : '〰️ One line'}:
    <b>${escapeHtml(game.prompt)}</b></span>` +
    (left !== null ? `<span class="arcade-clock">${left}s</span>` : '') +
    `<button class="btn btn-primary" data-ar="finish">${
      game.kind === 'blind' ? 'Reveal 👀' : 'Finish 🏁'}</button>` +
    `<button class="btn btn-outline" data-ar="cancel">Give up</button>`;
  arBar.classList.remove('hidden');
  arBar.querySelector('[data-ar="finish"]').onclick = () => finishGame();
  arBar.querySelector('[data-ar="cancel"]').onclick = () => cancelGame();
}
function startGame(kind) {
  if (params.get('spectate') === '1' ||
      document.body.classList.contains('spectating')) {
    toast('👀 Watch-only guests cannot play — join in first');
    return null;
  }
  if (typeof replaySnapshot !== 'undefined' && replaySnapshot) {
    toast('Exit time-travel replay before starting a game');
    return null;
  }
  cancelGame(true);
  if (typeof symState !== 'undefined') symState.mode = 'off';
  if (typeof setEraser === 'function') setEraser(false);
  const prompt = Arcade.pickPrompt(`${room}#${kind}#${Date.now()}`);
  arState.game = { kind, prompt, startedAt: Date.now(),
    deadline: kind === 'blind' ? Date.now() + 60000 : null,
    baseline: arStrokeBaseline(), timer: null };
  document.body.classList.toggle('arcade-blind', kind === 'blind');
  document.querySelector('#panel').classList.add('hidden');
  setTool('pen');
  arRenderBar();
  if (kind === 'blind') {
    arState.game.timer = setInterval(() => {
      if (!arState.game) return;
      if (Date.now() >= arState.game.deadline) finishGame();
      else arRenderBar();
    }, 500);
    toast(`🙈 Blind draw: ${prompt} — the board is hidden, trust your hand!`);
  } else {
    toast(`〰️ One line: ${prompt} — do not lift your hand!`);
  }
  return { kind, prompt };
}
function cancelGame(silent) {
  const game = arState.game;
  if (!game) return false;
  if (game.timer) clearInterval(game.timer);
  arState.game = null;
  document.body.classList.remove('arcade-blind');
  arRenderBar();
  if (!silent) toast('Game cancelled — board is back to normal');
  return true;
}
function finishGame() {
  const game = arState.game;
  if (!game) return null;
  const delta = arGameDelta(game);
  const seconds = (Date.now() - game.startedAt) / 1000;
  const result = game.kind === 'blind'
    ? Arcade.blindScore({ ...delta, seconds })
    : Arcade.oneLineScore(delta);
  cancelGame(true);
  const bestKey = `crdt-whiteboard:arcade-best-${game.kind}`;
  const best = Math.max(result.score, arStore(bestKey) || 0);
  arStore(bestKey, best);
  arState.lastResult = { kind: game.kind, prompt: game.prompt,
    ...result, best };
  if (result.score >= 40 && !arReducedMotion &&
      typeof confettiBurst === 'function') confettiBurst(70);
  showPanel(`<h3>${game.kind === 'blind' ? '🙈 Blind draw reveal' : '〰️ One-line result'}</h3>
    <p class="prompt-text">${escapeHtml(game.prompt)}</p>
    <p class="arcade-score">${result.score}<span>/100</span></p>
    <p><b>${escapeHtml(result.grade)}</b> — ${result.strokes} stroke${
      result.strokes === 1 ? '' : 's'}, ${result.points} points.
      Your best: <b>${best}</b>.</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-ar="again">🎲 Play again</button>
      <button class="btn btn-outline" data-ar="other">${
        game.kind === 'blind' ? '〰️ Try one-line' : '🙈 Try blind draw'}</button>
      <button class="btn btn-outline" data-ar="share">📷 Invite a friend</button>
    </div></div>
    <p>Your drawing is a normal part of the board — friends in the
    room watched it appear live, even when you could not see it.</p>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-ar="again"]').onclick = () => startGame(game.kind);
  panel.querySelector('[data-ar="other"]').onclick = () =>
    startGame(game.kind === 'blind' ? 'oneline' : 'blind');
  panel.querySelector('[data-ar="share"]').onclick = () => {
    if (window.__board.welcome) window.__board.welcome.openShare('draw');
  };
  return arState.lastResult;
}
function openGames() {
  const blindBest = arStore('crdt-whiteboard:arcade-best-blind') || 0;
  const lineBest = arStore('crdt-whiteboard:arcade-best-oneline') || 0;
  showPanel(`<h3>🎮 Arcade games</h3>
    <p>Two silly drawing challenges. Your strokes are real board
    strokes — friends see them live either way.</p>
    <div class="anim-controls">
      <button class="btn btn-primary" data-ar="blind">🙈 Blind draw — board hidden, 60 seconds${
        blindBest ? ` · best ${blindBest}` : ''}</button>
      <button class="btn btn-primary" data-ar="oneline">〰️ One line — never lift your hand${
        lineBest ? ` · best ${lineBest}` : ''}</button>
    </div>
    <p>Want a race instead? Menu → Together → 🎸 Jam. Want a daily
    prompt? Menu → Daily challenge 📅.</p>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-ar="blind"]').onclick = () => startGame('blind');
  panel.querySelector('[data-ar="oneline"]').onclick = () => startGame('oneline');
}

/* ---------- colour lab 🎨 ---------- */
function arSetInk(color) {
  ink = color;
  document.querySelectorAll('.swatch').forEach((s) => {
    const on = s.dataset.color === color;
    s.classList.toggle('active', on);
    s.setAttribute('aria-pressed', String(on));
  });
  if (typeof renderBrushPreview === 'function') renderBrushPreview();
  toast(`🎨 Ink is now ${color} — your next stroke uses it`);
  return color;
}
function arSwatches(colors, source) {
  const safe = (colors || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  return `<div class="arcade-swatches">${safe.map((c) =>
    `<button class="arcade-swatch" data-ar-swatch="${c}" data-ar-source="${source}"
      style="background:${c}" title="Use ${c}" aria-label="Use colour ${c}">
      <span>${c}</span></button>`).join('')}</div>`;
}
function openColourLab() {
  const palette = Arcade.generatePalette(arState.paletteSeed,
    arState.paletteStyle);
  const board = Arcade.boardPalette(snapshot());
  const favourites = (Array.isArray(arStore('crdt-whiteboard:palettes'))
    ? arStore('crdt-whiteboard:palettes') : [])
    .filter((f) => f && Array.isArray(f.colors));
  const styleChips = Object.entries(Arcade.PALETTE_STYLES).map(([id, s]) =>
    `<button class="btn ${id === arState.paletteStyle ? 'btn-primary' : 'btn-outline'}"
      data-ar-style="${id}">${s.label}</button>`).join('');
  showPanel(`<h3>🎨 Colour lab</h3>
    <p>Tap a colour to load it into your pen. Same seed + style =
    same palette, so friends can match you exactly.</p>
    <div class="share-toggle">${styleChips}</div>
    ${arSwatches(palette.colors, 'lab')}
    <p class="share-url">seed “${escapeHtml(arState.paletteSeed)}” · ${palette.label}</p>
    <label class="finale-caption">Friend's seed
      <input id="arSeedInput" type="text" placeholder="Paste a seed to match">
    </label>
    <button class="btn btn-outline" data-ar="use-seed">Use this seed</button>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-ar="shuffle">🎲 Shuffle colours</button>
      <button class="btn btn-outline" data-ar="copy-palette">🔗 Copy hex codes</button>
      <button class="btn btn-outline" data-ar="save-palette">💾 Save palette</button>
    </div></div>
    ${board.length ? `<h4>Colours on this board</h4>
      ${arSwatches(board.map((b) => b.color), 'board')}` : ''}
    ${favourites.length ? `<h4>Saved palettes</h4>${favourites.map((f, i) =>
      `<div class="arcade-fav"><span>${escapeHtml(f.label)}</span>
       ${arSwatches(f.colors, `fav-${i}`)}</div>`).join('')}` : ''}`);
  const panel = document.querySelector('#panel');
  panel.querySelectorAll('[data-ar-style]').forEach((b) => {
    b.onclick = () => { arState.paletteStyle = b.dataset.arStyle; openColourLab(); };
  });
  panel.querySelectorAll('[data-ar-swatch]').forEach((b) => {
    b.onclick = () => arSetInk(b.dataset.arSwatch);
  });
  panel.querySelector('[data-ar="use-seed"]').onclick = () => {
    const v = panel.querySelector('#arSeedInput').value.trim();
    if (v) { arState.paletteSeed = v.slice(0, 40); openColourLab(); }
  };
  panel.querySelector('[data-ar="shuffle"]').onclick = () => {
    arState.paletteSeed = Math.random().toString(36).slice(2, 8);
    openColourLab();
  };
  panel.querySelector('[data-ar="copy-palette"]').onclick = async () => {
    const text = palette.colors.join(' ');
    try { await navigator.clipboard.writeText(text); toast(`🔗 Copied ${text}`); }
    catch (e) { toast(text); }
  };
  panel.querySelector('[data-ar="save-palette"]').onclick = () => {
    const list = Array.isArray(arStore('crdt-whiteboard:palettes'))
      ? arStore('crdt-whiteboard:palettes') : [];
    list.unshift({ label: `${palette.label} · ${arState.paletteSeed}`,
      colors: palette.colors });
    arStore('crdt-whiteboard:palettes', list.slice(0, 6));
    toast('💾 Palette saved on this device');
    openColourLab();
  };
  return palette;
}

/* ---------- achievements 🏆 ---------- */
function checkAchievements(announce) {
  const unlocked = Array.isArray(arStore('crdt-whiteboard:achievements'))
    ? arStore('crdt-whiteboard:achievements') : [];
  const result = Arcade.evaluateAchievements(
    Arcade.boardStats(snapshot()), unlocked);
  if (result.newlyEarned.length) {
    arStore('crdt-whiteboard:achievements',
      [...new Set([...unlocked, ...result.newlyEarned])]);
    if (announce) {
      const names = result.list.filter((a) => a.newlyEarned)
        .map((a) => `${a.icon} ${a.title}`).join(', ');
      toast(`🏆 Achievement unlocked: ${names}`);
      if (!arReducedMotion && typeof confettiBurst === 'function') {
        confettiBurst(50);
      }
    }
  }
  return result;
}
function openAchievements() {
  const result = checkAchievements(true);
  showPanel(`<h3>🏆 Achievements</h3>
    <p><b>${result.earnedCount} of ${result.list.length}</b> badges earned.
    Badges are remembered on this device, even on a fresh board.</p>
    <div class="arcade-badges">${result.list.map((a) =>
      `<div class="arcade-badge ${a.earned ? 'earned' : 'locked'}">
        <span class="arcade-badge-icon" aria-hidden="true">${a.icon}</span>
        <div><b>${escapeHtml(a.title)}</b>
        <small>${escapeHtml(a.hint)}</small>
        <span class="arcade-progress"><i style="width:${
          Math.round(a.progress * 100)}%"></i></span>
        <small>${a.earned ? '✅ Earned' :
          `${Math.min(a.value, a.target)} / ${a.target}`}</small></div>
      </div>`).join('')}</div>`);
  return result;
}

/* ---------- ambience weather 🌦️ ---------- */
const arCanvas = document.createElement('canvas');
arCanvas.id = 'weatherCanvas';
arCanvas.setAttribute('aria-hidden', 'true');
document.querySelector('#stage').appendChild(arCanvas);
let arWeatherRaf = null;
let arWeatherLast = 0;
function arDrawWeather(time) {
  const stage = document.querySelector('#stage');
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (arCanvas.width !== w || arCanvas.height !== h) {
    arCanvas.width = w; arCanvas.height = h;
  }
  const ctx = arCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const spec = Arcade.WEATHER_KINDS[arState.weather];
  if (!spec) return;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const p of arState.particles) {
    ctx.globalAlpha = p.opacity;
    ctx.font = `${p.size}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(spec.glyph, p.x, p.y);
  }
  ctx.globalAlpha = 1;
  if (arReducedMotion) return; // still sprinkle, no loop
  const dt = arWeatherLast ? (time - arWeatherLast) / 1000 : 0.016;
  arWeatherLast = time;
  arState.particles = Arcade.stepParticles(arState.particles,
    arState.weather, dt, w, h, time / 1000);
  arWeatherRaf = requestAnimationFrame(arDrawWeather);
}
function setWeather(kind) {
  if (arWeatherRaf) cancelAnimationFrame(arWeatherRaf);
  arWeatherRaf = null;
  arWeatherLast = 0;
  arState.weather = Arcade.WEATHER_KINDS[kind] ? kind : null;
  const stage = document.querySelector('#stage');
  arState.particles = arState.weather
    ? Arcade.makeParticles(arState.weather,
      Arcade.particleBudget({ reducedMotion: arReducedMotion,
        lowQuality: arLowQuality }),
      stage.clientWidth, stage.clientHeight, room)
    : [];
  arCanvas.classList.toggle('hidden', !arState.weather);
  if (arState.weather) {
    arDrawWeather(performance.now());
    toast(`${Arcade.WEATHER_KINDS[arState.weather].label} ambience on — ` +
      'just for your screen, the board itself is untouched');
  } else {
    const ctx = arCanvas.getContext('2d');
    ctx.clearRect(0, 0, arCanvas.width, arCanvas.height);
    toast('🌦️ Ambience off');
  }
  return arState.weather;
}
function openWeather() {
  const buttons = Object.entries(Arcade.WEATHER_KINDS).map(([id, s]) =>
    `<button class="btn ${id === arState.weather ? 'btn-primary' : 'btn-outline'}"
      data-ar-weather="${id}">${s.label}</button>`).join('');
  showPanel(`<h3>🌦️ Ambience weather</h3>
    <p>Gentle weather over your board — only on your screen, never
    saved into the drawing, and friends keep their own sky.</p>
    <div class="share-toggle">${buttons}
      <button class="btn btn-outline" data-ar-weather="off">🚫 Off</button>
    </div>
    <p>${arReducedMotion
      ? 'Reduced motion is on, so the weather sits still instead of falling.'
      : 'Snow for cozy, fireflies for magic, rain for focus.'}</p>`);
  document.querySelectorAll('#panel [data-ar-weather]').forEach((b) => {
    b.onclick = () => { setWeather(b.dataset.arWeather); openWeather(); };
  });
}

addEventListener('resize', () => {
  if (arState.weather) setWeather(arState.weather);
});
setInterval(() => checkAchievements(true), 8000);
addAction('Arcade games 🎮', 'Blind draw and one-line drawing challenges',
  () => openGames());
addAction('Colour lab 🎨', 'Harmony palettes, board colours, saved palettes',
  () => openColourLab());
addAction('Achievements 🏆', 'Badges for drawing, stickers, frames and more',
  () => openAchievements());
addAction('Ambience weather 🌦️', 'Snow, rain, petals, fireflies over your board',
  () => openWeather());

window.__board.arcade = { openGames, startGame, finishGame, cancelGame,
  openColourLab, openAchievements, checkAchievements, openWeather,
  setWeather, setInk: arSetInk, state: arState,
  get game() { return arState.game; },
  get weather() { return arState.weather; },
  get particleCount() { return arState.particles.length; } };
}
