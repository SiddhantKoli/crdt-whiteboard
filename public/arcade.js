'use strict';
/* Arcade engine: pure helpers for the drawing games 🙈〰️, the
   colour lab 🎨, achievements 🏆 and ambience weather 🌦️. No DOM,
   no CRDT writes — games only *watch* the strokes you draw (those
   are ordinary ops you make yourself), palettes and badges are
   local, weather is render-only particles. Everything here is
   deterministic for a given seed so tests can lock it down. */

function arcadeHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/* Small seeded PRNG (mulberry32) — same seed, same shuffle/weather. */
function arcadeRng(seed) {
  let a = arcadeHash(seed) || 1;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- drawing games 🙈〰️ ---------- */
const GAME_PROMPTS = [
  'a cat wearing sunglasses', 'a rocket made of bananas',
  'your house in 100 years', 'a dancing cactus', 'a fish on a bicycle',
  'the moon eating noodles', 'a superhero potato', 'a castle on a cloud',
  'a robot drinking chai', 'a penguin at the beach', 'a flying auto-rickshaw',
  'a dragon blowing bubbles', 'a tree with eyes', 'a snail superhero',
  'an elephant on a skateboard', 'a lighthouse in a teacup',
  'a frog playing guitar', 'a spaceship shaped like a shoe',
  'a bear in a raincoat', 'a jellyfish disco',
];
function pickPrompt(seed) {
  return GAME_PROMPTS[arcadeHash(`prompt#${seed}`) % GAME_PROMPTS.length];
}
/* Blind draw: you drew without seeing a thing. Effort counts —
   strokes and points — finishing inside the minute earns a bonus.
   No strokes, no points: the reveal is the reward, not a freebie. */
function blindScore(input) {
  const strokes = Math.max(0, Math.floor((input && input.strokes) || 0));
  const points = Math.max(0, Math.floor((input && input.points) || 0));
  const seconds = Math.max(0, Number((input && input.seconds) || 0));
  if (!strokes) return { score: 0, grade: 'Blank canvas', strokes, points };
  const effort = Math.min(70, strokes * 6 + Math.floor(points / 12));
  const speed = seconds > 0 && seconds <= 60
    ? Math.round(30 * (1 - seconds / 75)) : 0;
  const score = Math.min(100, effort + speed);
  const grade = score >= 85 ? 'Blindfold master 🙈'
    : score >= 65 ? 'Eyes-closed artist'
    : score >= 40 ? 'Brave scribbler' : 'Warm-up wobble';
  return { score, grade, strokes, points };
}
/* One-line: the whole drawing without lifting your hand. One stroke
   is perfection; every extra lift costs a little, never everything. */
function oneLineScore(input) {
  const strokes = Math.max(0, Math.floor((input && input.strokes) || 0));
  const points = Math.max(0, Math.floor((input && input.points) || 0));
  if (!strokes) return { score: 0, grade: 'Nothing drawn yet', strokes, points };
  const liftPenalty = (strokes - 1) * 12;
  const detail = Math.min(20, Math.floor(points / 25));
  const score = Math.max(5, Math.min(100, 80 + detail - liftPenalty));
  const grade = strokes === 1 ? 'One perfect line 〰️'
    : strokes <= 3 ? 'Almost no lifts'
    : strokes <= 6 ? 'A few sneaky lifts' : 'Lifted a lot — still fun';
  return { score, grade, strokes, points };
}

/* ---------- colour lab 🎨 ---------- */
function hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  const rgb = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0]
    : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c]
    : hue < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + rgb.map((v) =>
    Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
function normalizeHex(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color || '').trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}
const PALETTE_STYLES = {
  analogous: { label: 'Analogous 🌈', offsets: [0, 30, 60, 90, 120],
    sat: [78, 72, 80, 68, 76], lig: [52, 58, 46, 62, 50] },
  complementary: { label: 'Complementary ⚡', offsets: [0, 24, 180, 204, 348],
    sat: [82, 70, 80, 66, 74], lig: [50, 60, 52, 62, 44] },
  triadic: { label: 'Triadic 🔺', offsets: [0, 120, 240, 60, 300],
    sat: [80, 76, 82, 68, 72], lig: [52, 50, 54, 60, 46] },
  pastel: { label: 'Pastel 🍬', offsets: [0, 45, 110, 190, 290],
    sat: [72, 68, 64, 70, 66], lig: [80, 84, 78, 82, 86] },
  neon: { label: 'Neon 🌃', offsets: [0, 55, 130, 200, 305],
    sat: [100, 100, 96, 100, 98], lig: [58, 55, 60, 57, 62] },
  sunset: { label: 'Sunset 🌅', offsets: [8, 28, 48, 340, 315],
    sat: [92, 88, 84, 76, 62], lig: [56, 60, 64, 52, 44] },
};
/* A five-colour harmony from any seed: same seed + style, same
   palette, so a friend typing the same seed sees your colours. */
function generatePalette(seed, style) {
  const spec = PALETTE_STYLES[style] || PALETTE_STYLES.analogous;
  const base = arcadeHash(`palette#${seed}`) % 360;
  const colors = spec.offsets.map((off, i) =>
    hslToHex(base + off, spec.sat[i], spec.lig[i]));
  return { seed: String(seed || ''), style: PALETTE_STYLES[style] ? style : 'analogous',
    label: spec.label, baseHue: base, colors };
}
/* The colours actually on this board, most-used first. Strokes count
   by points (a long line is more present than a dot), everything
   else counts once. Invalid/missing colours are ignored. */
function boardPalette(elements, limit) {
  const counts = new Map();
  for (const el of elements || []) {
    if (!el || el.deleted) continue;
    const color = normalizeHex(el.color);
    if (!color) continue;
    const weight = el.kind === 'stroke'
      ? Math.max(1, (el.points || []).length) : 4;
    counts.set(color, (counts.get(color) || 0) + weight);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, Math.min(12, limit || 8)))
    .map(([color, weight]) => ({ color, weight }));
}

/* ---------- achievements 🏆 ---------- */
function boardStats(elements) {
  const stats = { strokes: 0, points: 0, colors: 0, stickers: 0,
    texts: 0, frames: 0, shapes: 0, comments: 0, elements: 0 };
  const colors = new Set();
  for (const el of elements || []) {
    if (!el || el.deleted || el.kind === 'layer') continue;
    stats.elements += 1;
    const color = normalizeHex(el.color);
    if (color) colors.add(color);
    if (el.kind === 'stroke') {
      stats.strokes += 1;
      stats.points += (el.points || []).length;
    } else if (el.kind === 'sticker') stats.stickers += 1;
    else if (el.kind === 'text' || el.kind === 'sticky') stats.texts += 1;
    else if (el.kind === 'frame') stats.frames += 1;
    else if (el.kind === 'comment') stats.comments += 1;
    else stats.shapes += 1;
  }
  stats.colors = colors.size;
  return stats;
}
const ACHIEVEMENTS = [
  { id: 'first-stroke', icon: '✏️', title: 'First stroke',
    hint: 'Draw anything at all', metric: 'strokes', target: 1 },
  { id: 'sketcher', icon: '🎨', title: 'Sketcher',
    hint: '25 strokes on one board', metric: 'strokes', target: 25 },
  { id: 'marathon', icon: '🏃', title: 'Marathon hand',
    hint: '1,000 stroke points', metric: 'points', target: 1000 },
  { id: 'rainbow', icon: '🌈', title: 'Rainbow board',
    hint: 'Use 6 different colours', metric: 'colors', target: 6 },
  { id: 'sticker-fan', icon: '⭐', title: 'Sticker fan',
    hint: 'Place 5 stickers', metric: 'stickers', target: 5 },
  { id: 'wordsmith', icon: '📝', title: 'Wordsmith',
    hint: '3 text boxes or sticky notes', metric: 'texts', target: 3 },
  { id: 'director', icon: '🎬', title: 'Stop-motion director',
    hint: '3 frames ready to animate', metric: 'frames', target: 3 },
  { id: 'builder', icon: '🏗️', title: 'Board builder',
    hint: '40 elements on one board', metric: 'elements', target: 40 },
];
/* Merge live board stats with the locally remembered unlocks: a
   badge, once earned, stays earned even on a fresh empty board. */
function evaluateAchievements(stats, unlocked) {
  const remembered = new Set(unlocked || []);
  const list = ACHIEVEMENTS.map((a) => {
    const value = Math.max(0, (stats && stats[a.metric]) || 0);
    const earned = remembered.has(a.id) || value >= a.target;
    return { ...a, value, earned,
      newlyEarned: earned && !remembered.has(a.id),
      progress: Math.min(1, value / a.target) };
  });
  return { list,
    earnedCount: list.filter((a) => a.earned).length,
    newlyEarned: list.filter((a) => a.newlyEarned).map((a) => a.id) };
}

/* ---------- ambience weather 🌦️ ---------- */
const WEATHER_KINDS = {
  snow: { label: 'Snow ❄️', glyph: '❄', fall: 34, sway: 18, size: [10, 20] },
  rain: { label: 'Rain 🌧️', glyph: '╱', fall: 340, sway: 4, size: [12, 20] },
  petals: { label: 'Petals 🌸', glyph: '🌸', fall: 42, sway: 30, size: [12, 22] },
  fireflies: { label: 'Fireflies ✨', glyph: '✦', fall: -12, sway: 26, size: [8, 15] },
  stars: { label: 'Stars 🌠', glyph: '★', fall: 16, sway: 8, size: [9, 18] },
};
/* Particle budget: calm for reduced motion (a still sprinkle, no
   animation loop), light for low quality, full otherwise. */
function particleBudget(opts) {
  const o = opts || {};
  if (o.reducedMotion) return 14;
  if (o.lowQuality) return 36;
  return 90;
}
function makeParticles(kind, count, width, height, seed) {
  const spec = WEATHER_KINDS[kind] || WEATHER_KINDS.snow;
  const rng = arcadeRng(`weather#${kind}#${seed || ''}`);
  const w = Math.max(50, width || 800);
  const h = Math.max(50, height || 600);
  return Array.from({ length: Math.max(0, Math.min(240, count || 0)) },
    () => ({
      x: rng() * w, y: rng() * h,
      size: spec.size[0] + rng() * (spec.size[1] - spec.size[0]),
      speed: 0.6 + rng() * 0.8, phase: rng() * Math.PI * 2,
      opacity: 0.35 + rng() * 0.6,
    }));
}
/* Advance particles dt seconds; they wrap around the stage so the
   weather never runs out. Pure: returns new positions, mutates
   nothing the caller still holds. */
function stepParticles(particles, kind, dt, width, height, time) {
  const spec = WEATHER_KINDS[kind] || WEATHER_KINDS.snow;
  const w = Math.max(50, width || 800);
  const h = Math.max(50, height || 600);
  const step = Math.max(0, Math.min(0.1, dt || 0)); // tab-switch safe
  return (particles || []).map((p) => {
    let y = p.y + spec.fall * p.speed * step;
    let x = p.x + Math.sin((time || 0) * 1.4 + p.phase) *
      spec.sway * step;
    if (y > h + 24) { y = -24; }
    if (y < -24) { y = h + 24; }
    if (x > w + 24) x = -24;
    if (x < -24) x = w + 24;
    return { ...p, x, y };
  });
}

const Arcade = { GAME_PROMPTS, pickPrompt, blindScore, oneLineScore,
  hslToHex, normalizeHex, PALETTE_STYLES, generatePalette, boardPalette,
  boardStats, ACHIEVEMENTS, evaluateAchievements,
  WEATHER_KINDS, particleBudget, makeParticles, stepParticles };

if (typeof module !== 'undefined' && module.exports) module.exports = Arcade;
if (typeof window !== 'undefined') window.Arcade = Arcade;
