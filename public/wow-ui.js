'use strict';
/* WOW UI: A1 time-travel branching, D1 auto highlight reel,
   C1 Telephone Pictionary. Loaded after studio-ui.js; reuses its op
   log + replay bar. Scrubbing/reels are render-only; branching seeds
   a brand-new room with ordinary CRDT ops; pictionary game state is
   local to the host, drawings are ordinary frames/strokes.
   Feature flag: ?wow=0 disables this whole layer. */
if (params.get('wow') !== '0') {

/* ---------- A1: branch from any moment ---------- */
function branchFromHere() {
  const ops = timelapseOps();
  if (!ops.length) { toast('Draw something first, then branch from a moment'); return null; }
  const count = tl.steps.length ? (tl.steps[tl.index] || ops.length) : ops.length;
  const doc = Wow.stateAt(ops, count, WhiteboardCRDT);
  const seed = Wow.branchSeed(doc.snapshot());
  const newRoom = Wow.branchRoomName(room);
  try {
    localStorage.setItem('crdt-whiteboard:branch-seed:' + newRoom, JSON.stringify({
      from: room, atCount: count, totalOps: ops.length, seed,
      createdAt: new Date().toISOString(),
    }));
  } catch (e) { toast('Board too big to branch from this browser'); return null; }
  const url = location.origin + location.pathname +
    '?room=' + encodeURIComponent(newRoom) + '&branchFrom=' + encodeURIComponent(room);
  if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
  toast(`Branched at op ${count}/${ops.length} — opening it here (seed lives in this browser) ⑂`);
  window.open(url, '_blank', 'noopener');
  return { newRoom, url, count };
}
/* Seed a freshly branched room (once, only if it is still empty). */
(function applyBranchSeed() {
  const key = 'crdt-whiteboard:branch-seed:' + room;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}
  if (!saved || !Array.isArray(saved.seed)) return;
  // Seed immediately (slow sync must not discard it), paced under the
  // server rate bucket, points chunked; deterministic ids make it idempotent.
  (async () => {
    const have = new Set(crdt.snapshot().map((i) => i.id));
    let sent = 0;
    const pace = async () => { sent += 1; if (sent % 80 === 0) await new Promise((r) => setTimeout(r, 1000)); };
    for (const item of saved.seed) {
      if (!have.has(item.id)) { emit(crdt.addNamedElement(item.id, item.kind, item.props)); await pace(); }
      const pts = item.points || [];
      for (let i = 0; i < pts.length; i += 400) { emit(crdt.addPoints(item.id, pts.slice(i, i + 400))); await pace(); }
    }
    try { localStorage.removeItem(key); } catch (e) {}
    confettiBurst(45);
    toast(`Branched from “${saved.from}” at op ${saved.atCount}/${saved.totalOps} — this timeline is yours now ⑂`);
  })();
})();

/* ---------- D1: auto highlight reel (9:16 vertical) ---------- */
let highlightBusy = false;
async function exportHighlightReel() {
  if (highlightBusy) return;
  const ops = timelapseOps();
  if (!ops.length) { toast('Draw something first, then make a highlight reel'); return; }
  const mime0 = window.MediaRecorder &&
    ['video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime0) { toast('Highlight reel needs WebM recording — try Chrome/Edge'); return; }
  highlightBusy = true;
  try {
  tlStop();
  const plan = Wow.highlightPlan(ops, { seconds: 10, fps: 12 });
  const W = 540, H = 960;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!canvas.captureStream) { toast('Highlight reel not supported in this browser'); return; }
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: mime0, videoBitsPerSecond: 4_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  const stats = Wow.drawingStats(crdt.snapshot(), ops);
  const drawChrome = (progress, label) => {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#ff0fa3'); grad.addColorStop(1, '#007dff');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('CRDT Whiteboard', W / 2, 64);
    ctx.font = '600 20px system-ui, sans-serif';
    ctx.fillText(label, W / 2, 98);
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.fillRect(40, H - 56, W - 80, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(40, H - 56, (W - 80) * progress, 8);
  };
  rec.start();
  toast('Making your highlight reel 🎬 (10s vertical)');
  for (let f = 0; f < plan.length; f += 1) {
    const doc = Wow.stateAt(ops, plan[f].count, WhiteboardCRDT);
    replaySnapshot = doc.snapshot(); snapshotCache = null; renderBoard();
    await new Promise((r) => requestAnimationFrame(r));
    drawChrome(plan[f].count / ops.length, `“${room}” · drawing itself`);
    const clone = await exportSvgClone();
    const bw = svg.clientWidth || 960, bh = svg.clientHeight || 600;
    clone.setAttribute('width', bw); clone.setAttribute('height', bh);
    const img = new Image();
    await new Promise((resolve) => {
      img.onload = resolve; img.onerror = resolve;
      img.src = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
    });
    const boxW = W - 48, boxH = 640;
    const scale = Math.min(boxW / bw, boxH / bh);
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(24, 130, boxW, boxH, 24); else ctx.rect(24, 130, boxW, boxH);
    ctx.clip();
    ctx.fillStyle = document.body.classList.contains('dark') ? '#09090b' : '#fafafa';
    ctx.fillRect(24, 130, boxW, boxH);
    ctx.drawImage(img, 24 + (boxW - bw * scale) / 2, 130 + (boxH - bh * scale) / 2,
      bw * scale, bh * scale);
    ctx.restore();
    await new Promise((r) => setTimeout(r, plan[f].holdMs));
  }
  // End card: Drawing DNA.
  drawChrome(1, 'Drawing DNA 🧬');
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
  ctx.font = '800 44px system-ui, sans-serif';
  ctx.fillText(`${stats.strokes} strokes`, W / 2, 360);
  ctx.font = '600 26px system-ui, sans-serif';
  ctx.fillText(`${stats.colors} colours · favourite ${stats.favouriteBrush}`, W / 2, 420);
  ctx.fillText(`${stats.collaborators} collaborator${stats.collaborators > 1 ? 's' : ''} · ${stats.ops} ops merged`, W / 2, 466);
  ctx.font = '700 24px system-ui, sans-serif';
  ctx.fillText('Draw together. Merge automatically.', W / 2, 560);
  await new Promise((r) => setTimeout(r, 1400));
  rec.stop(); await done;
  replaySnapshot = null; snapshotCache = null; renderBoard();
  const blob = new Blob(chunks, { type: 'video/webm' });
  const file = new File([blob], 'highlight-reel.webm', { type: 'video/webm' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'My drawing highlight reel' });
      confettiBurst(60); toast('Highlight reel shared 🎬');
      return blob;
    } catch (e) { /* user cancelled share — fall through to download */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'highlight-reel.webm'; a.click();
  confettiBurst(60);
  toast('Highlight reel ready 🎬 9:16, share it anywhere');
  return blob;
  } catch (e) {
    toast('Highlight reel failed — board is back to normal');
  } finally {
    highlightBusy = false;
    replaySnapshot = null; snapshotCache = null; renderBoard();
  }
}

/* Branch + Highlight buttons inside the existing replay bar. */
const branchBtn = document.createElement('button');
branchBtn.textContent = '⑂ Branch';
branchBtn.title = 'Fork the board at this exact moment into a new room';
branchBtn.setAttribute('aria-label', 'Branch from here');
branchBtn.onclick = branchFromHere;
const highlightBtn = document.createElement('button');
highlightBtn.textContent = '🎬 Highlight';
highlightBtn.title = 'Auto 10-second vertical highlight reel';
highlightBtn.setAttribute('aria-label', 'Export highlight reel');
highlightBtn.onclick = exportHighlightReel;
tlBar.insertBefore(branchBtn, tlBar.querySelector('[data-tl="exit"]'));
tlBar.insertBefore(highlightBtn, tlBar.querySelector('[data-tl="exit"]'));
addAction('Time travel ⏳', 'Scrub board history, branch from any moment', openTimelapse);
addAction('Highlight reel 🎬', 'Auto 10s vertical video of the drawing', exportHighlightReel);

/* ---------- C1: Telephone Pictionary ---------- */
const PIC_KEY = 'crdt-whiteboard:pictionary:' + room;
let pic = null; let picTimerInt = null;
function picSave() {
  try { localStorage.setItem(PIC_KEY, JSON.stringify(pic)); } catch (e) {}
}
function picLoad() {
  try { return JSON.parse(localStorage.getItem(PIC_KEY) || 'null'); } catch (e) { return null; }
}
function picStopTimer() { clearInterval(picTimerInt); picTimerInt = null; }
function openPictionary() {
  picStopTimer(); // a running turn timer must not advance the lobby
  const saved = picLoad();
  const names = [me.name, ...[...peers.values()].map((p) => p.name)];
  if (names.length < 3) names.push('Friend', 'Guest');
  showPanel(`<h3>📞 Telephone Pictionary</h3>
    <p>Draw → guess → draw the guess → guess again. The final reveal
    shows how gloriously wrong it went. Pass the device, or share the
    room link and take turns on the same board.</p>
    <label class="pic-label">Players (one per line, 3–8)
      <textarea id="picPlayers" rows="4">${escapeHtml(names.slice(0, 4).join('\n'))}</textarea></label>
    <label class="pic-label">Seconds per turn
      <select id="picSeconds"><option>30</option><option selected>60</option><option>90</option></select></label>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-pic="start">Start chain</button>
      <button class="btn btn-outline" data-pic="invite">Copy invite link</button>
      ${saved && saved.step < saved.chain.length ? '<button class="btn btn-outline" data-pic="resume">Resume game</button>' : ''}
    </div></div>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-pic="invite"]').onclick = async () => {
    const url = location.origin + location.pathname + '?room=' + encodeURIComponent(room);
    try { await navigator.clipboard.writeText(url); toast('Invite link copied 📞'); }
    catch (e) { toast(url); }
  };
  panel.querySelector('[data-pic="start"]').onclick = () => {
    const players = panel.querySelector('#picPlayers').value.split('\n')
      .map((s) => s.trim()).filter(Boolean).slice(0, 8);
    if (players.length < 3) { toast('Add at least 3 players'); return; }
    const prompt = Wow.pictionaryPrompt();
    pic = { players, prompt, chain: Wow.pictionaryChain(players, prompt),
      step: 0, guesses: [], frames: [],
      seconds: Number(panel.querySelector('#picSeconds').value) || 60,
      startedAt: Date.now() };
    picSave(); picShowStep();
  };
  const resume = panel.querySelector('[data-pic="resume"]');
  if (resume) resume.onclick = () => { pic = saved; picShowStep(); };
}
function picFrameFor(stepIdx) {
  const drawIdx = Math.floor(stepIdx / 2);
  const frame = { x: 80 + drawIdx * 880, y: 120, w: 780, h: 520 };
  const existing = snapshot().find((i) => i.id === pic.frames[drawIdx]);
  if (!existing) {
    const op = crdt.addElement('frame', { ...frame,
      text: `📞 Pictionary ${drawIdx + 1} — ${pic.chain[stepIdx].player} draws`,
      color: drawIdx % 2 ? '#007dff' : '#ff0fa3', z: -950 + drawIdx });
    emit(op); pic.frames[drawIdx] = op.id; picSave();
  }
  fitFrame({ ...frame });
  return frame;
}
function picShowStep() {
  picStopTimer();
  if (!pic || pic.step >= pic.chain.length) return picReveal();
  const turn = pic.chain[pic.step];
  const isDraw = turn.action === 'draw';
  // Skipped/timed-out guesses are placeholders, not drawing prompts.
  const realGuesses = pic.guesses.filter(
    (g) => g && g !== '(skipped)' && g !== '(ran out of time)' && g !== '(no guess)');
  const shown = pic.step === 0 ? pic.prompt
    : (isDraw ? (realGuesses[realGuesses.length - 1] || pic.prompt) : null);
  if (isDraw) picFrameFor(pic.step);
  else picFrameFor(pic.step - 1);
  showPanel(`<h3>📞 Turn ${pic.step + 1}/${pic.chain.length} — ${escapeHtml(turn.player)}</h3>
    ${isDraw
      ? `<p>Pass to <b>${escapeHtml(turn.player)}</b>. Draw this inside the frame:</p>
         <p class="prompt-text">${escapeHtml(shown || '')}</p>`
      : `<p>Pass to <b>${escapeHtml(turn.player)}</b>. What is this drawing?</p>
         <label class="pic-label">Your guess
           <input id="picGuess" type="text" autocomplete="off" placeholder="a cat astronaut…"></label>`}
    <p class="pic-timer" role="timer">⏱ <span id="picTimer">${pic.seconds}</span>s</p>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-pic="done">${isDraw ? 'Done drawing' : 'Submit guess'}</button>
      <button class="btn btn-outline" data-pic="skip">Skip turn</button>
    </div></div>`);
  if (isDraw) setTool('pen');
  const panel = document.querySelector('#panel');
  const stepAtStart = pic.step;
  const advance = (guess) => {
    // Timer and click can race at zero; only advance this turn once.
    if (!pic || pic.step !== stepAtStart) return;
    picStopTimer();
    if (!isDraw) pic.guesses.push(guess || '(no guess)');
    pic.step += 1; picSave(); picShowStep();
  };
  panel.querySelector('[data-pic="done"]').onclick = () => {
    if (isDraw) advance();
    else {
      const value = panel.querySelector('#picGuess').value.trim();
      if (!value) { toast('Type a guess first — wild guesses welcome'); return; }
      advance(value);
    }
  };
  panel.querySelector('[data-pic="skip"]').onclick = () => advance('(skipped)');
  let left = pic.seconds;
  picTimerInt = setInterval(() => {
    left -= 1;
    const node = document.querySelector('#picTimer');
    if (node) node.textContent = Math.max(0, left);
    if (left <= 0) { toast('Time! ⏱'); advance(isDraw ? undefined : '(ran out of time)'); }
  }, 1000);
}
function picReveal() {
  picStopTimer();
  if (!pic) return;
  const realGuesses = pic.guesses.filter(
    (g) => g && g !== '(skipped)' && g !== '(ran out of time)' && g !== '(no guess)');
  const finalGuess = realGuesses[realGuesses.length - 1] || '';
  const matched = Wow.guessMatches(pic.prompt, finalGuess);
  const rows = pic.chain.map((turn, i) => {
    const guessIdx = Math.floor(i / 2);
    return `<li><b>${escapeHtml(turn.player)}</b> ${turn.action === 'draw'
      ? `drew ${i === 0 ? `“${escapeHtml(pic.prompt)}”` : `“${escapeHtml(pic.guesses[guessIdx - 1] || '')}”`}`
      : `guessed “${escapeHtml(pic.guesses[guessIdx] || '')}”`}</li>`;
  }).join('');
  showPanel(`<h3>📞 The reveal</h3>
    <p>Started as <b>“${escapeHtml(pic.prompt)}”</b>, ended as
    <b>“${escapeHtml(finalGuess)}”</b> — ${matched
      ? 'it survived the telephone! 🎉' : 'beautifully mangled 😂'}</p>
    <ol class="pic-chain">${rows}</ol>
    <p>Send reactions (Shift+1…8), replay the whole thing with
    <b>Time travel ⏳</b>, or export a highlight reel.</p>
    <div class="anim-controls"><div class="row">
      <button class="btn btn-primary" data-pic="again">Play again</button>
      <button class="btn btn-outline" data-pic="reel">🎬 Highlight reel</button>
    </div></div>`);
  confettiBurst(matched ? 90 : 50);
  sendReaction(matched ? '🎉' : '😂');
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-pic="again"]').onclick = openPictionary;
  panel.querySelector('[data-pic="reel"]').onclick = exportHighlightReel;
  try { localStorage.removeItem(PIC_KEY); } catch (e) {}
}
addAction('Telephone Pictionary 📞', 'Draw → guess → draw the guess', openPictionary);

/* ---------- what's new ---------- */
function openWhatsNew() {
  showPanel(`<h3>✨ What's new — WOW</h3><ul class="shortcut-list">
    <li><b>⏳ Time travel</b> — scrub the board's whole history, then
      <b>⑂ Branch</b> forks that exact moment into a new board.</li>
    <li><b>🎬 Highlight reel</b> — one tap makes a 10-second vertical
      video of your drawing, with a Drawing DNA end card.</li>
    <li><b>📞 Telephone Pictionary</b> — draw, guess, draw the guess,
      reveal how wrong it went.</li>
    <li><b>🎡 Finale</b> — prompt wheel, keyboard drawing, zen focus,
      keepsake postcard, confetti cannon.</li>
    <li><b>🎮 Arcade + 🎪 Playground</b> — blind draw, one-line,
      colour lab, light painting, gravity stickers, audio brushes,
      pocket mode.</li>
    <li>Plus layers, kaleidoscope, reactions and replay — press
      <kbd>?</kbd> for shortcuts.</li></ul>`);
}
addAction("What's new ✨", 'New WOW features', openWhatsNew);
let wowSeen = true;
try { wowSeen = !!localStorage.getItem('crdt-whiteboard:wow-seen'); } catch (e) {}
if (!wowSeen) {
  try { localStorage.setItem('crdt-whiteboard:wow-seen', '1'); } catch (e) {}
  setTimeout(() => toast('✨ New: Time travel ⏳ + Branch ⑂, Highlight reel 🎬, Telephone Pictionary 📞 — menu → What\'s new'), 1400);
}

window.__board.wow = { branchFromHere, exportHighlightReel, openPictionary,
  openWhatsNew, get pic() { return pic; } };
}
