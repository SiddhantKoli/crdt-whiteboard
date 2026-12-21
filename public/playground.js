'use strict';
/* Playground engine: pure helpers for light painting 🌠, physics
   stickers 🧲, audio brushes 🎵 and pocket mode 📱. No DOM, no CRDT
   import — runs identically in Node tests and the browser.
   Nothing here writes to the CRDT: light trails and gravity are
   render-only simulations, audio is local sound, pocket mode is
   local layout. The ONE write path is explicit: the user presses
   "Keep them there" after gravity, and the UI commits final x/y as
   ordinary move ops (per-field LWW, so peers converge as usual). */

/* ---------- light painting 🌠 ---------- */
/* Long-exposure trail: each pointer sample spawns a glow dot that
   fades over `lifeMs`. Alpha/radius are pure functions of age so the
   UI just paints what this returns. Reduced-motion / low-quality
   callers use a shorter life and fewer dots (see trailCap). */
const LIGHT_COLORS = ['#ff0fa3', '#007dff', '#00e5ff', '#a3e635',
  '#facc15', '#fb7185', '#c084fc'];
function lightColorAt(speedPxMs, ink) {
  // Slow = your chosen ink, fast = cycle the neon palette: whipping
  // the pen paints rainbows, careful strokes stay your colour.
  if (!Number.isFinite(speedPxMs) || speedPxMs < 0.55) return ink || LIGHT_COLORS[0];
  const idx = Math.floor(speedPxMs * 4) % LIGHT_COLORS.length;
  return LIGHT_COLORS[idx];
}
function trailDot(ageMs, lifeMs = 1400) {
  const t = Math.max(0, Math.min(1, ageMs / Math.max(1, lifeMs)));
  return {
    alpha: (1 - t) * (1 - t),          // ease-out fade, like real light
    radius: 4.5 + t * 20,                 // glow blooms as it fades
    alive: t < 1,
  };
}
function trailCap(lowQuality, reducedMotion) {
  if (reducedMotion) return 0;          // no trail at all
  return lowQuality ? 60 : 220;
}

/* ---------- physics stickers 🧲 ---------- */
/* Tiny deterministic gravity sim over element boxes. Bodies are
   {id, x, y, w, h, vx, vy, rot, vrot} in board coords; stepPhysics
   returns NEW bodies (input untouched) so tests can replay a drop
   and get bit-identical results. Floor/walls come from the visible
   board rect the UI passes in. Bodies rest (sleep) when slow on the
   floor, so the animation loop can stop instead of jittering. */
const GRAVITY = 2400;        // px/s^2 — snappy, cartoonish, not floaty
const RESTITUTION = 0.42;    // bounce energy kept
const FLOOR_FRICTION = 0.78; // horizontal speed kept per bounce
function makeBody(item, fling = {}) {
  return {
    id: item.id,
    x: item.x || 0, y: item.y || 0,
    w: Math.abs(item.w) || 80, h: Math.abs(item.h) || 80,
    vx: fling.vx || 0, vy: fling.vy || 0,
    rot: item.rotation || 0, vrot: fling.vrot || 0,
    sleeping: false,
  };
}
function stepPhysics(bodies, dtMs, bounds) {
  const dt = Math.max(0, Math.min(50, dtMs)) / 1000; // clamp tab-switch jumps
  const floor = bounds.floor;
  const left = bounds.left == null ? -Infinity : bounds.left;
  const right = bounds.right == null ? Infinity : bounds.right;
  return (bodies || []).map((b) => {
    if (b.sleeping) return { ...b };
    if (![b.x, b.y, b.vx, b.vy, b.rot].every(Number.isFinite)) {
      return { ...b, vx: 0, vy: 0, vrot: 0, sleeping: true };
    }
    let { x, y, vx, vy, rot, vrot } = b;
    vy += GRAVITY * dt;
    x += vx * dt;
    y += vy * dt;
    rot += vrot * dt;
    // Walls: bounce back in, lose a little spin.
    if (x < left) { x = left; vx = Math.abs(vx) * RESTITUTION; vrot *= 0.6; }
    if (x + b.w > right) {
      x = Math.max(left, right - b.w); vx = -Math.abs(vx) * RESTITUTION; vrot *= 0.6;
    }
    let sleeping = false;
    if (y + b.h >= floor) {
      y = floor - b.h;
      if (Math.abs(vy) > 140) {
        vy = -vy * RESTITUTION;
        vx *= FLOOR_FRICTION;
        vrot = (vrot + vx * 0.04) * 0.55; // landing kicks a little spin
      } else {
        // Settle: slide to a stop, ease rotation to the nearest
        // quarter turn so stickers land readable, then sleep.
        vy = 0;
        vx *= Math.pow(0.02, dt);        // strong ground friction
        const target = Math.round(rot / 90) * 90;
        rot += (target - rot) * Math.min(1, dt * 10);
        vrot = 0;
        if (Math.abs(vx) < 6 && Math.abs(target - rot) < 0.6) {
          vx = 0; rot = target; sleeping = true;
        }
      }
    }
    return { ...b, x, y, vx, vy, rot, vrot, sleeping };
  });
}
function allSleeping(bodies) {
  return (bodies || []).every((b) => b.sleeping);
}
/* Which bodies actually moved enough to be worth a CRDT commit?
   Sub-pixel settles must not spam ops to every peer. */
function commitPlan(originals, bodies, minMovePx = 2) {
  const byId = new Map((originals || []).map((o) => [o.id, o]));
  const plan = [];
  for (const b of bodies || []) {
    const o = byId.get(b.id);
    if (!o) continue;
    const dx = b.x - (o.x || 0);
    const dy = b.y - (o.y || 0);
    const dRot = ((b.rot - (o.rotation || 0)) % 360 + 360) % 360;
    if (Math.hypot(dx, dy) >= minMovePx || (dRot > 1 && dRot < 359)) {
      plan.push({ id: b.id, x: Math.round(b.x), y: Math.round(b.y),
        rotation: Math.round(((b.rot % 360) + 360) % 360) % 360 });
    }
  }
  return plan;
}

/* ---------- audio brushes 🎵 ---------- */
/* Drawing is an instrument: height = pitch on a C-major pentatonic
   scale (nothing you draw can sound wrong), speed = loudness,
   horizontal position = stereo pan. Pure mapping; the UI owns the
   WebAudio graph and only creates it on a user tap (autoplay-safe,
   sound is opt-in and off by default). */
const PENTA = [0, 2, 4, 7, 9]; // C D E G A
function noteForY(y, height, baseMidi = 60) {
  const h = Math.max(1, height || 600);
  const frac = Math.max(0, Math.min(1, 1 - (y || 0) / h)); // top = high
  const steps = 15;                       // three pentatonic octaves-ish
  const step = Math.round(frac * (steps - 1));
  const midi = baseMidi + PENTA[step % 5] + 12 * Math.floor(step / 5);
  return { midi, step, freq: 440 * Math.pow(2, (midi - 69) / 12) };
}
function gainForSpeed(speedPxMs) {
  if (!Number.isFinite(speedPxMs) || speedPxMs <= 0) return 0.04;
  return Math.max(0.04, Math.min(0.5, 0.05 + speedPxMs * 0.22));
}
function panForX(x, width) {
  const w = Math.max(1, width || 800);
  return Math.max(-0.85, Math.min(0.85, ((x || 0) / w) * 2 - 1));
}
/* "Play my drawing": turn strokes into a melody plan — points sorted
   left-to-right, one note per x-slice (the highest point in the slice
   sings), rests where the board is empty. Deterministic + capped. */
function melodyPlan(items, opts = {}) {
  const slices = Math.max(4, Math.min(64, opts.slices || 32));
  const height = opts.height || 600;
  const pts = [];
  for (const item of items || []) {
    if (item.kind !== 'stroke') continue;
    for (const p of item.points || []) {
      pts.push({ x: p.x + (item.x || 0), y: p.y + (item.y || 0) });
    }
  }
  if (!pts.length) return [];
  let minX = Infinity, maxX = -Infinity;
  for (const p of pts) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; }
  const span = Math.max(1, maxX - minX);
  const best = new Array(slices).fill(null);
  for (const p of pts) {
    const i = Math.min(slices - 1, Math.floor(((p.x - minX) / span) * slices));
    if (!best[i] || p.y < best[i].y) best[i] = p; // highest point sings
  }
  return best.map((p, i) => p
    ? { at: i, rest: false, ...noteForY(p.y - (opts.top || 0), height), x: p.x, y: p.y }
    : { at: i, rest: true });
}

/* ---------- pocket mode 📱 ---------- */
/* One-thumb layout decisions, pure so they are testable: on narrow
   screens the pocket bar replaces the side toolbar; the colour
   button cycles the palette; tap targets stay ≥52px. */
function pocketLayout(viewportWidth) {
  const w = viewportWidth || 390;
  return {
    compact: w <= 760,
    barHeight: w <= 380 ? 68 : 76,
    tapTarget: 52,
    showLabels: w > 340,
  };
}
function nextInk(current, palette) {
  const list = (palette || []).map((p) => (Array.isArray(p) ? p[0] : p));
  if (!list.length) return current;
  const i = list.indexOf(current);
  return list[(i + 1) % list.length];
}

const Playground = { LIGHT_COLORS, lightColorAt, trailDot, trailCap,
  GRAVITY, RESTITUTION, makeBody, stepPhysics, allSleeping, commitPlan,
  PENTA, noteForY, gainForSpeed, panForX, melodyPlan,
  pocketLayout, nextInk };

if (typeof module !== 'undefined' && module.exports) module.exports = Playground;
if (typeof window !== 'undefined') window.Playground = Playground;
