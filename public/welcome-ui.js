'use strict';
/* Welcome UI: first-visit tour 🌈, Share panel with a locally drawn
   QR code 📷 (qr.js, from scratch — works offline), and the daily
   drawing challenge 📅 with a streak. Loaded last. Everything here
   is local/render-only: zero CRDT writes. Feature flag ?welcome=0.
   Reduced motion: no confetti, no card slide-in. */
if (params.get('welcome') !== '0') {

const wlReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wlState = { tourStep: -1, shareMode: 'draw' };
function wlLinks() {
  return Welcome.shareLinks(location.origin, location.pathname, room);
}
async function wlCopy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch (e) {
    toast(text);
  }
  return text;
}

/* ---------- Share panel 📷 (QR + draw/watch links) ---------- */
function wlQrSvg(url) {
  const qr = (typeof Qr !== 'undefined') ? Qr.encode(url) : null;
  if (!qr) return '<p>Link too long for a QR code — copy it instead.</p>';
  const { d } = Welcome.qrSvgPath(qr.modules);
  const size = qr.size + 8; // 4-module quiet zone each side
  return `<svg class="qr-code" viewBox="-4 -4 ${size} ${size}" ` +
    `role="img" aria-label="QR code for this room">` +
    `<rect x="-4" y="-4" width="${size}" height="${size}" fill="#fff"/>` +
    `<path d="${d}" fill="#111"/></svg>`;
}
function openShare(mode) {
  wlState.shareMode = mode === 'watch' ? 'watch' : 'draw';
  const links = wlLinks();
  const url = links[wlState.shareMode];
  showPanel(`<h3>📷 Share this board</h3>
    <p>Friends scan the code or open the link and they are in —
    no sign-up. Room: <b>${escapeHtml(room)}</b></p>
    <div class="share-toggle" role="tablist" aria-label="Link type">
      <button class="btn ${wlState.shareMode === 'draw' ? 'btn-primary' : 'btn-outline'}" data-wl="mode-draw">✏️ Draw together</button>
      <button class="btn ${wlState.shareMode === 'watch' ? 'btn-primary' : 'btn-outline'}" data-wl="mode-watch">👀 Watch only</button>
    </div>
    <div class="qr-wrap">${wlQrSvg(url)}</div>
    <p class="share-url">${escapeHtml(url)}</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-wl="copy">🔗 Copy ${wlState.shareMode === 'draw' ? 'draw' : 'watch-only'} link</button>
      ${navigator.share ? '<button class="btn btn-outline" data-wl="native">📤 Share…</button>' : ''}
    </div></div>
    <p>${wlState.shareMode === 'draw'
      ? 'Anyone with this link can draw, move and delete things.'
      : 'Watch-only guests see everything live but cannot touch the board.'}
    The QR code is drawn on your device, so it works offline too.</p>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-wl="mode-draw"]').onclick = () => openShare('draw');
  panel.querySelector('[data-wl="mode-watch"]').onclick = () => openShare('watch');
  panel.querySelector('[data-wl="copy"]').onclick = () => wlCopy(url,
    wlState.shareMode === 'draw'
      ? '🔗 Draw link copied — send it to a friend'
      : '👀 Watch-only link copied — friends can watch, not touch');
  const native = panel.querySelector('[data-wl="native"]');
  if (native) {
    native.onclick = async () => {
      try {
        await navigator.share({ title: 'CRDT Whiteboard', url });
      } catch (e) { /* user cancelled */ }
    };
  }
  return url;
}
// The header Share button now opens the full panel (QR + both links).
document.querySelector('#shareBtn').onclick = () => openShare('draw');

/* ---------- first-visit tour 🌈 ---------- */
const wlTour = document.createElement('div');
wlTour.id = 'tourCard';
wlTour.className = 'hidden';
wlTour.setAttribute('role', 'dialog');
wlTour.setAttribute('aria-label', 'Welcome tour');
document.querySelector('#stage').appendChild(wlTour);
function wlRenderTour() {
  const step = Welcome.TOUR_STEPS[wlState.tourStep];
  const last = wlState.tourStep === Welcome.TOUR_STEPS.length - 1;
  const dots = Welcome.TOUR_STEPS.map((_, i) =>
    `<i class="${i === wlState.tourStep ? 'on' : ''}"></i>`).join('');
  wlTour.innerHTML = `<div class="tour-icon" aria-hidden="true">${step.icon}</div>
    <h3>${escapeHtml(step.title)}</h3>
    <p>${escapeHtml(step.body)}</p>
    <div class="tour-dots" aria-hidden="true">${dots}</div>
    <div class="tour-actions">
      <button class="btn btn-outline" data-tour="skip">Skip</button>
      ${wlState.tourStep > 0
        ? '<button class="btn btn-outline" data-tour="back">Back</button>' : ''}
      <button class="btn btn-primary" data-tour="next">${last ? 'Start drawing 🎨' : 'Next'}</button>
    </div>`;
  wlTour.querySelector('[data-tour="skip"]').onclick = () => closeTour(false);
  const back = wlTour.querySelector('[data-tour="back"]');
  if (back) back.onclick = () => { wlState.tourStep -= 1; wlRenderTour(); };
  wlTour.querySelector('[data-tour="next"]').onclick = () => {
    if (last) closeTour(true);
    else { wlState.tourStep += 1; wlRenderTour(); }
  };
}
function openTour() {
  wlState.tourStep = 0;
  const empty = document.querySelector('#empty');
  if (empty) empty.classList.add('hidden'); // tour replaces the empty card
  wlTour.classList.remove('hidden');
  wlRenderTour();
  const next = wlTour.querySelector('[data-tour="next"]');
  if (next) next.focus();
  return Welcome.TOUR_STEPS.length;
}
function closeTour(finished) {
  wlTour.classList.add('hidden');
  wlState.tourStep = -1;
  try { localStorage.setItem('crdt-whiteboard:tour-seen', '1'); } catch (e) {}
  if (!finished && typeof snapshot === 'function' && !snapshot().length) {
    const empty = document.querySelector('#empty');
    if (empty) empty.classList.remove('hidden');
  }
  if (finished) {
    setTool('pen');
    if (!wlReducedMotion && typeof confettiBurst === 'function') {
      confettiBurst(45);
    }
    toast('🎨 All yours — draw something, then tap Share to invite a friend');
  }
  return finished;
}

/* ---------- daily challenge 📅 ---------- */
function wlDoneDays() {
  try {
    const v = JSON.parse(localStorage.getItem('crdt-whiteboard:daily-done') || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}
function openDaily() {
  const challenge = Welcome.dailyChallenge();
  const done = wlDoneDays();
  const doneToday = done.includes(challenge.day);
  const streak = Welcome.challengeStreak(done);
  showPanel(`<h3>📅 Today's drawing challenge</h3>
    <p class="prompt-text">${escapeHtml(challenge.text)}</p>
    <p>${doneToday
      ? '✅ Done for today — nice work! A new challenge arrives at midnight.'
      : 'Everyone who opens the board today gets this same challenge.'}
    ${streak ? `🔥 Streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>` : ''}</p>
    <div class="anim-controls"><div class="row mood-row">
      <button class="btn btn-primary" data-wl="daily-start">✏️ Start drawing</button>
      ${doneToday ? '' : '<button class="btn btn-outline" data-wl="daily-done">✅ I drew it</button>'}
      <button class="btn btn-outline" data-wl="daily-share">📷 Invite a friend</button>
    </div></div>
    <p>Want a race instead? Menu → Together → 🎸 Jam is the same
    idea with a 90-second timer.</p>`);
  const panel = document.querySelector('#panel');
  panel.querySelector('[data-wl="daily-start"]').onclick = () => {
    panel.classList.add('hidden');
    setTool('pen');
    toast(`📅 ${challenge.text} — go!`);
  };
  const doneBtn = panel.querySelector('[data-wl="daily-done"]');
  if (doneBtn) {
    doneBtn.onclick = () => {
      const next = Welcome.recordChallengeDay(wlDoneDays(), Welcome.dateKey());
      try {
        localStorage.setItem('crdt-whiteboard:daily-done', JSON.stringify(next));
      } catch (e) {}
      if (!wlReducedMotion && typeof confettiBurst === 'function') {
        confettiBurst(60);
      }
      toast(`✅ Challenge done — streak ${Welcome.challengeStreak(next)} day(s) 🔥`);
      openDaily();
    };
  }
  panel.querySelector('[data-wl="daily-share"]').onclick = () => openShare('draw');
  return challenge;
}

addAction('Share + QR 📷', 'QR code, draw link and watch-only link',
  () => openShare('draw'));
addAction('Daily challenge 📅', "Today's drawing prompt and your streak",
  () => openDaily());
addAction('Welcome tour 🌈', 'The 30-second tour of the board',
  () => openTour());

// First visit (and not a watch-only guest): say hello properly.
let wlTourSeen = true;
try { wlTourSeen = !!localStorage.getItem('crdt-whiteboard:tour-seen'); } catch (e) {}
if (params.get('spectate') !== '1' && !wlTourSeen) {
  let wlInteracted = false;
  const wlMark = () => { wlInteracted = true; };
  addEventListener('pointerdown', wlMark, { capture: true, once: true });
  addEventListener('keydown', wlMark, { capture: true, once: true });
  setTimeout(() => {
    const panelOpen = !document.querySelector('#panel')?.classList.contains('hidden') ||
      !document.querySelector('#stickerPanel')?.classList.contains('hidden');
    const boardBusy = document.body.classList.contains('spectating') ||
      (typeof snapshot === 'function' && snapshot().length > 0);
    if (!wlInteracted && !panelOpen && !boardBusy && wlState.tourStep < 0) openTour();
  }, 900);
}
window.__board.welcome = { openShare, openTour, closeTour, openDaily,
  links: wlLinks, state: wlState,
  daily: () => Welcome.dailyChallenge(),
  get tourVisible() { return !wlTour.classList.contains('hidden'); } };
}
