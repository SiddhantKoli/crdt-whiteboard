'use strict';
/* Finale engine: pure helpers for the prompt wheel 🎡, keyboard
   drawing ⌨️, zen focus 🧘 and the keepsake postcard 🖼️. No DOM.
   The wheel, zen ring and postcard write zero CRDT ops; keyboard
   drawing only *plans* points — the UI turns them into ordinary
   stroke ops, exactly like a mouse would. Everything deterministic
   for a given seed so tests can lock it down. */

function finaleHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ---------- prompt wheel 🎡 ---------- */
/* Twelve wedges: a short label for the wheel face, a full prompt to
   draw, and the wedge colour (pink/blue family, logo colours first). */
const WHEEL_SEGMENTS = [
  { icon: '🐱', label: 'Cat', prompt: 'a cat astronaut planting a flag on the moon', color: '#ff0fa3' },
  { icon: '🏰', label: 'Castle', prompt: 'a castle with a waterslide instead of stairs', color: '#007dff' },
  { icon: '🍕', label: 'Pizza', prompt: 'a pizza delivery scooter racing a cheetah', color: '#f59e0b' },
  { icon: '🌋', label: 'Volcano', prompt: 'a volcano erupting popcorn for a movie night', color: '#e11d48' },
  { icon: '🤖', label: 'Robot', prompt: 'a robot learning to dance in the rain', color: '#0891b2' },
  { icon: '🌳', label: 'Tree', prompt: 'a treehouse city with tiny bridges and lanterns', color: '#16a34a' },
  { icon: '🚀', label: 'Rocket', prompt: 'a rocket powered by fizzy soda and hope', color: '#7c3aed' },
  { icon: '🐙', label: 'Octopus', prompt: 'an octopus playing eight instruments at once', color: '#db2777' },
  { icon: '🏝️', label: 'Island', prompt: 'a floating island with a waterfall into the sky', color: '#0ea5e9' },
  { icon: '🦄', label: 'Unicorn', prompt: 'a unicorn running a tiny ice-cream cart', color: '#a855f7' },
  { icon: '🎪', label: 'Circus', prompt: 'a circus tent on top of a double-decker bus', color: '#ea580c' },
  { icon: '🌙', label: 'Moon', prompt: 'the moon and sun sharing a cup of chai', color: '#334155' },
];
/* One spin: same seed + spin number, same wedge, so a friend can
   reproduce your spin. `rotation` is where the wheel face should
   end up (degrees, clockwise) for the winning wedge to sit under
   the pointer at the top, after whole extra turns for drama.
   Reduced motion passes turns: 0 and lands instantly. */
function spinWheel(seed, spinCount, opts) {
  const turns = Math.max(0, Math.floor((opts && opts.turns) ?? 5));
  const n = WHEEL_SEGMENTS.length;
  const index = finaleHash(`wheel#${seed}#${spinCount}`) % n;
  const wedge = 360 / n;
  // Wedge i is centred at i*wedge degrees clockwise from the top in
  // the unrotated face; rotating by -that (plus whole turns) brings
  // its centre under the pointer.
  const landing = ((360 - index * wedge) % 360 + 360) % 360;
  return { index, segment: WHEEL_SEGMENTS[index], wedge,
    rotation: turns * 360 + landing };
}

/* ---------- keyboard drawing ⌨️ ---------- */
const KEY_STEPS = { normal: 8, fast: 32 };
/* Move the keyboard pen one key press. Pure: returns the next
   position (clamped to optional bounds), or null for keys that are
   not pen movement so the UI can let them through. */
function keyboardStep(pos, key, opts) {
  const o = opts || {};
  const step = o.shift ? KEY_STEPS.fast : KEY_STEPS.normal;
  const delta = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0],
    ArrowUp: [0, -step], ArrowDown: [0, step],
    a: [-step, 0], d: [step, 0], w: [0, -step], s: [0, step],
  }[key];
  if (!delta) return null;
  let x = (pos && pos.x || 0) + delta[0];
  let y = (pos && pos.y || 0) + delta[1];
  if (o.bounds) {
    x = Math.max(o.bounds.minX, Math.min(o.bounds.maxX, x));
    y = Math.max(o.bounds.minY, Math.min(o.bounds.maxY, y));
  }
  return { x, y };
}
/* Points along the way from a to b (excluding a, including b), so a
   fast Shift-step never leaves a dotted gap in the stroke. */
function pointsBetween(a, b, maxGap) {
  const gap = Math.max(1, maxGap || 4);
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist / gap));
  const out = [];
  for (let i = 1; i <= steps; i += 1) {
    out.push({ x: a.x + (b.x - a.x) * i / steps,
      y: a.y + (b.y - a.y) * i / steps });
  }
  return out;
}

/* ---------- zen focus 🧘 ---------- */
/* An 8-second breath: 4s in, 4s out, smooth sine scale for the ring.
   Reduced motion shows the ring still (scale 1) but the words still
   guide the breath. */
function breathingPhase(seconds, opts) {
  const cycle = 8;
  const t = ((seconds % cycle) + cycle) % cycle;
  const inhaling = t < cycle / 2;
  const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * t / cycle);
  return { label: inhaling ? 'Breathe in…' : 'Breathe out…',
    scale: (opts && opts.reducedMotion) ? 1 : 1 + 0.35 * wave,
    progress: t / cycle };
}

/* ---------- keepsake postcard 🖼️ ---------- */
/* Tight bounds of everything visible on the board (stroke points
   included, deleted/layer/comment elements skipped), padded. Null
   for an empty board so the UI can say so honestly. */
function contentBounds(elements, pad) {
  const padding = Math.max(0, pad ?? 40);
  const hiddenLayers = new Set((elements || [])
    .filter((el) => el && el.kind === 'layer' && el.visible === false)
    .map((el) => el.id));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let found = false;
  const grow = (x, y) => {
    found = true;
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  };
  for (const el of elements || []) {
    if (!el || el.deleted || el.visible === false ||
        el.kind === 'layer' || el.kind === 'comment' || el.kind === 'frame' ||
        (el.layerId && hiddenLayers.has(el.layerId))) continue;
    let box = null;
    if (el.kind === 'stroke') {
      if (!(el.points || []).length) continue;
      for (const pt of el.points) grow(pt.x + (el.x || 0), pt.y + (el.y || 0));
      continue;
    } else if (el.kind === 'line' || el.kind === 'arrow') {
      box = { x: Math.min(el.x, el.x2), y: Math.min(el.y, el.y2),
        w: Math.abs(el.x2 - el.x), h: Math.abs(el.y2 - el.y) };
    } else if (Number.isFinite(el.x) && Number.isFinite(el.y)) {
      let w = Math.abs(el.w) || 40;
      const h = Math.abs(el.h) || 24;
      if (el.kind === 'text' && el.text) {
        w = Math.max(w, String(el.text).length * (el.fontSize || 26) * 0.62);
      }
      box = { x: el.x, y: el.y, w, h };
    }
    if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) continue;
    const rot = ((el.rotation || 0) * Math.PI) / 180;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    for (const [px, py] of [[box.x, box.y], [box.x + box.w, box.y],
        [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
      const dx = px - cx, dy = py - cy;
      grow(cx + dx * Math.cos(rot) - dy * Math.sin(rot),
        cy + dx * Math.sin(rot) + dy * Math.cos(rot));
    }
  }
  if (!found) return null;
  const w = Math.max(120, maxX - minX);
  const h = Math.max(90, maxY - minY);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return { x: cx - w / 2 - padding, y: cy - h / 2 - padding,
    w: w + padding * 2, h: h + padding * 2 };
}
const POSTCARD_FORMATS = {
  postcard: { label: 'Postcard 🖼️', width: 1600, height: 1000 },
  phone: { label: 'Phone wallpaper 📱', width: 1080, height: 1920 },
  square: { label: 'Square ⬛', width: 1400, height: 1400 },
};
/* Where the drawing lands inside the framed card: fit the board
   bounds into the frame (never crop, never stretch), centred, with
   room under the frame for the caption. Pure geometry — the UI
   just paints it. */
function postcardLayout(bounds, format) {
  const spec = POSTCARD_FORMATS[format] || POSTCARD_FORMATS.postcard;
  const b = bounds || { x: 0, y: 0, w: 1200, h: 760 };
  const margin = Math.round(spec.width * 0.055);
  const captionH = Math.round(spec.height * 0.11);
  const frame = { x: margin, y: margin,
    w: spec.width - margin * 2, h: spec.height - margin * 2 - captionH };
  const scale = Math.min(frame.w / b.w, frame.h / b.h);
  const drawW = b.w * scale;
  const drawH = b.h * scale;
  return { format: POSTCARD_FORMATS[format] ? format : 'postcard',
    width: spec.width, height: spec.height, frame, captionH,
    scale, draw: { x: frame.x + (frame.w - drawW) / 2,
      y: frame.y + (frame.h - drawH) / 2, w: drawW, h: drawH } };
}
/* Confetti budget: none under reduced motion (the toast still
   celebrates), a sprinkle on low quality, a cannon otherwise. */
function confettiCount(opts) {
  const o = opts || {};
  if (o.reducedMotion) return 0;
  if (o.lowQuality) return 50;
  return 160;
}

const Finale = { WHEEL_SEGMENTS, spinWheel, KEY_STEPS, keyboardStep,
  pointsBetween, breathingPhase, contentBounds, POSTCARD_FORMATS,
  postcardLayout, confettiCount };

if (typeof module !== 'undefined' && module.exports) module.exports = Finale;
if (typeof window !== 'undefined') window.Finale = Finale;
