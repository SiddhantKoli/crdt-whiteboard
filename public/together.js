'use strict';
/* Together engine: pure helpers for jam 🎸, spectator 👀, portal 🌀,
   remix 🌿 and haptics 📳. No DOM, no CRDT import — runs identically
   in Node tests and the browser. Nothing here writes to the CRDT:
   jam is a local timer over ordinary strokes, spectator is a local
   view lock, portals are render-only rings, remix seeds a new room
   with ordinary ops (UI), haptics is local vibration. The ONE write
   path is explicit: teleporting through a portal commits the final
   x/y as an ordinary move op (per-field LWW, peers converge). */

/* ---------- jam 🎸 ---------- */
/* A timed drawing sprint everyone can join: the prompt is derived
   deterministically from room + round, so friends who start the same
   round see the same prompt with no server state. */
const JAM_PROMPTS = [
  'a cat astronaut', 'a house that can fly', 'your dream treehouse',
  'a robot learning to dance', 'an underwater city', 'a dragon barista',
  'a bicycle for a fish', 'the moon having a birthday party',
  'a superhero vegetable', 'a castle made of pillows',
  'a penguin DJ', 'a garden on a cloud', 'a train to the stars',
  'a monster who loves flowers', 'your favourite snack as a character',
  'a lighthouse in the desert', 'a frog king', 'a musical mountain',
  'a cozy cabin in the snow', 'an alien picnic',
];
function jamHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/* 5-minute rounds: with 1-minute rounds, friends starting a jam 20s
   apart across a minute boundary got different prompts. */
function jamRound(now) { return Math.floor((now || 0) / 300000); }
function jamPrompt(room, round) {
  const idx = jamHash(`${room || 'main'}#${round || 1}`) % JAM_PROMPTS.length;
  return JAM_PROMPTS[idx];
}
function jamPhase(startedAt, now, durationMs) {
  const dur = Math.max(1000, durationMs || 90000);
  const elapsed = Math.max(0, (now || 0) - (startedAt || 0));
  const remainMs = Math.max(0, dur - elapsed);
  return {
    phase: elapsed >= dur ? 'finished' : 'running',
    elapsedMs: Math.min(elapsed, dur),
    remainMs,
    remainSec: Math.ceil(remainMs / 1000),
    frac: Math.min(1, elapsed / dur),
    finalStretch: remainMs > 0 && remainMs <= 10000,
  };
}
/* How much did the jam add? Counted from element ids, so deletions
   mid-jam never make the score negative or lie. */
function jamScore(beforeIds, items) {
  const before = new Set(beforeIds || []);
  let added = 0; let strokes = 0;
  for (const item of items || []) {
    if (before.has(item.id) || item.deleted) continue;
    added += 1;
    if (item.kind === 'stroke') strokes += 1;
  }
  return { added, strokes };
}

/* ---------- spectator 👀 ---------- */
/* Watch-only view that follows the action: focus = weighted centroid
   of live peer cursors (weight 3, they are where hands are) and the
   newest elements (weight 1). Pan puts that focus mid-screen. */
/* Real centre of an item. Strokes carry absolute points and x/y is
   only a render offset, so x+w/2 pointed at empty board near origin
   and spectator/portal picked the wrong place for drawings. */
function itemCentre(item) {
  if (item && Array.isArray(item.points) && item.points.length) {
    let minX = Infinity; let maxX = -Infinity;
    let minY = Infinity; let maxY = -Infinity;
    for (const p of item.points) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    if (Number.isFinite(minX)) {
      return { x: (item.x || 0) + (minX + maxX) / 2,
        y: (item.y || 0) + (minY + maxY) / 2 };
    }
  }
  return { x: (item.x || 0) + (Math.abs(item.w) || 0) / 2,
    y: (item.y || 0) + (Math.abs(item.h) || 0) / 2 };
}
function activityFocus(items, cursors) {
  let sx = 0; let sy = 0; let w = 0;
  for (const c of cursors || []) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    sx += c.x * 3; sy += c.y * 3; w += 3;
  }
  const recent = [...(items || [])]
    .filter((i) => i && !i.deleted && Number.isFinite(i.x))
    .slice(-8);
  for (const i of recent) {
    const c = itemCentre(i);
    sx += c.x; sy += c.y; w += 1;
  }
  if (!w) return null;
  return { x: sx / w, y: sy / w };
}
function spectatorPan(focus, viewport, zoom) {
  if (!focus) return null;
  const z = Math.max(0.15, Math.min(2.5, zoom || 1));
  return {
    panX: (viewport.width || 800) / 2 - focus.x * z,
    panY: (viewport.height || 600) / 2 - focus.y * z,
  };
}

/* ---------- portal 🌀 ---------- */
/* Two rings, pink and blue (the logo arrows). Teleport preserves the
   element centre's offset from the entry ring, so things come out
   the other side in the same relative spot — and teleporting twice
   returns exactly where you started (tested). */
function portalCentre(item) { return itemCentre(item); }
/* Keys a spectator must not use to mutate the board (watch-only was
   only enforced for pointer input; Delete/undo still worked). */
function spectatorBlockedKey(e) {
  if (!e || !e.key) return false;
  if (e.key === 'Delete' || e.key === 'Backspace') return true;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && ['z', 'y'].includes(String(e.key).toLowerCase())) return true;
  return false;
}
function nearestPortal(point, portals) {
  if (!portals || portals.length < 2) return -1;
  const d0 = Math.hypot(point.x - portals[0].x, point.y - portals[0].y);
  const d1 = Math.hypot(point.x - portals[1].x, point.y - portals[1].y);
  return d0 <= d1 ? 0 : 1;
}
function teleportPlan(item, portals) {
  if (!item || !portals || portals.length < 2) return null;
  const centre = portalCentre(item);
  const from = nearestPortal(centre, portals);
  const entry = portals[from];
  const exit = portals[1 - from];
  return {
    id: item.id, from, to: 1 - from,
    x: Math.round(item.x + (exit.x - entry.x)),
    y: Math.round(item.y + (exit.y - entry.y)),
  };
}

/* ---------- remix 🌿 ---------- */
/* Remix = fork the current board into a new room and remember the
   family: lineage records {parent, child, at} in localStorage, the
   chain walk is cycle-safe and capped so a corrupt record can never
   loop the panel forever. */
function remixRoomName(room, suffix) {
  const clean = String(room || 'main').replace(/[^a-z0-9-]/gi, '-').slice(0, 40);
  const tail = String(suffix || Math.random().toString(36).slice(2, 7))
    .replace(/[^a-z0-9-]/gi, '').slice(0, 12) || 'remix';
  return `${clean}-remix-${tail}`;
}
function recordLineage(records, parent, child, at) {
  const list = (records || []).filter(
    (r) => r && r.parent && r.child && !(r.parent === parent && r.child === child));
  list.push({ parent, child, at: at || null });
  return list.slice(-60); // bounded: family tree, not a database
}
function lineageChain(records, room) {
  const parentOf = new Map();
  const childrenOf = new Map();
  for (const r of records || []) {
    if (!r || !r.parent || !r.child) continue;
    parentOf.set(r.child, r.parent);
    if (!childrenOf.has(r.parent)) childrenOf.set(r.parent, []);
    childrenOf.get(r.parent).push(r.child);
  }
  // Walk up to the oldest ancestor (cycle-safe).
  let root = room;
  const seenUp = new Set([root]);
  while (parentOf.has(root) && !seenUp.has(parentOf.get(root))) {
    root = parentOf.get(root);
    seenUp.add(root);
  }
  // Breadth-first down from the root, depth-tagged for indenting.
  const out = [];
  const seen = new Set();
  const queue = [{ room: root, depth: 0 }];
  while (queue.length && out.length < 80) {
    const { room: r, depth } = queue.shift();
    if (seen.has(r)) continue;
    seen.add(r);
    out.push({ room: r, depth, current: r === room });
    for (const child of childrenOf.get(r) || []) {
      queue.push({ room: child, depth: depth + 1 });
    }
  }
  return out;
}

/* ---------- haptics 📳 ---------- */
/* One vocabulary of buzzes. Off means truly off (null), draw ticks
   are throttled so a long stroke is a gentle purr, not a jackhammer. */
const HAPTIC_PATTERNS = {
  tap: 10, place: [12, 40, 12], teleport: [18, 50, 18, 50, 30],
  jamFinish: [30, 60, 30, 60, 60], reaction: 14, error: [40, 60, 40],
};
function hapticPattern(event, enabled) {
  if (!enabled) return null;
  return HAPTIC_PATTERNS[event] != null ? HAPTIC_PATTERNS[event] : 10;
}
function shouldTick(lastAt, now, minGapMs = 90) {
  return (now || 0) - (lastAt || 0) >= minGapMs;
}

const Together = { JAM_PROMPTS, jamRound, jamPrompt, jamPhase, jamScore,
  itemCentre, activityFocus, spectatorPan, spectatorBlockedKey,
  portalCentre, nearestPortal, teleportPlan,
  remixRoomName, recordLineage, lineageChain,
  HAPTIC_PATTERNS, hapticPattern, shouldTick };

if (typeof module !== 'undefined' && module.exports) module.exports = Together;
if (typeof window !== 'undefined') window.Together = Together;
