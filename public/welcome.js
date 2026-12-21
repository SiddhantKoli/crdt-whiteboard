'use strict';
/* Welcome engine: pure helpers for the first-visit tour 🌈, the
   Share panel (draw + watch-only links, QR drawn by qr.js) and the
   daily drawing challenge 📅. No DOM, no CRDT writes — the tour and
   challenge are local, sharing is just links. The daily prompt is
   derived from the date, so everyone who opens the board today gets
   the same challenge with no server state. */

const TOUR_STEPS = [
  { icon: '✏️', title: 'Draw anything, instantly',
    body: 'Pick the pen and go — designer brushes, stickers, sticky ' +
      'notes, shapes and frames are all on the left. Nothing to ' +
      'sign up for, your board just works.' },
  { icon: '👥', title: 'Invite friends with one link',
    body: 'Tap Share and send the link (or let them scan the QR ' +
      'code). Everyone sees live cursors in pink and blue, and ' +
      'every stroke appears as it is drawn.' },
  { icon: '🎉', title: 'It is a playground, not just a board',
    body: 'Race a 90-second Jam, teleport stickers through portals, ' +
      'drop them with gravity, paint with light, or turn your ' +
      'drawing into music — all in the menu.' },
  { icon: '🔀', title: 'Offline edits merge themselves',
    body: 'Go offline, keep drawing, reconnect — everything merges ' +
      'automatically with no conflicts and no lost strokes. That ' +
      'is the from-scratch CRDT doing its magic.' },
];

const DAILY_PROMPTS = [
  'a cat astronaut', 'a house that can fly', 'your dream treehouse',
  'a robot learning to dance', 'an underwater city', 'a dragon barista',
  'a bicycle for a fish', 'the moon having a birthday party',
  'a superhero vegetable', 'a castle made of pillows', 'a penguin DJ',
  'a garden on a cloud', 'a train to the stars',
  'a monster who loves flowers', 'your favourite snack as a character',
  'a lighthouse in the desert', 'a frog king', 'a musical mountain',
  'a cozy cabin in the snow', 'an alien picnic', 'a snail race car',
  'a library inside a whale', 'a tree that grows umbrellas',
  'a lighthouse keeper cat', 'a city on a turtle', 'a rainbow factory',
  'a bear baking bread', 'a spaceship made of cardboard',
];
const DAILY_TWISTS = [
  'using only three colours', 'in under two minutes',
  'with one continuous line', 'as if it were a movie poster',
  'with a friend drawing half of it', 'using only circles and lines',
  'in kaleidoscope mode', 'with stickers as the main characters',
  'as a stop-motion animation', 'while the audio brushes sing',
  'in light-painting mode', 'with your non-dominant hand',
  'as tiny as you can', 'filling the whole board',
];
function welcomeHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/* Local calendar day as YYYY-MM-DD (the challenge flips at your
   midnight, and friends in the same timezone share it). */
function dateKey(date) {
  const d = date || new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function dailyChallenge(key) {
  const day = key || dateKey();
  const prompt = DAILY_PROMPTS[welcomeHash(`daily#${day}`) % DAILY_PROMPTS.length];
  const twist = DAILY_TWISTS[welcomeHash(`twist#${day}`) % DAILY_TWISTS.length];
  return { day, prompt, twist, text: `Draw ${prompt}, ${twist}` };
}
/* Consecutive-day streak ending today (or yesterday, so the streak
   is still alive before you have drawn today). */
function challengeStreak(doneDays, today) {
  const done = new Set(Array.isArray(doneDays) ? doneDays : []);
  const cursor = new Date(`${today || dateKey()}T12:00:00`);
  if (!done.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (done.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
function recordChallengeDay(doneDays, day) {
  const prev = Array.isArray(doneDays) ? doneDays : [];
  const list = [...new Set([...prev, day || dateKey()])].sort();
  return list.slice(-400); // bounded, but a year-plus streak survives
}

/* The two links worth sharing: draw together, or watch only. */
function shareLinks(origin, pathname, room) {
  const base = `${origin || ''}${pathname || '/'}?room=` +
    encodeURIComponent(room || 'main');
  return { draw: base, watch: `${base}&spectate=1` };
}
/* Dark QR modules as one SVG path (quiet zone included in viewBox by
   the caller). Pure string building, unit-tested by module count. */
function qrSvgPath(modules) {
  let d = '';
  let count = 0;
  (modules || []).forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) { d += `M${x} ${y}h1v1h-1z`; count += 1; }
    });
  });
  return { d, count };
}

const Welcome = { TOUR_STEPS, DAILY_PROMPTS, DAILY_TWISTS, dateKey,
  dailyChallenge, challengeStreak, recordChallengeDay, shareLinks,
  qrSvgPath };

if (typeof module !== 'undefined' && module.exports) module.exports = Welcome;
if (typeof window !== 'undefined') window.Welcome = Welcome;
