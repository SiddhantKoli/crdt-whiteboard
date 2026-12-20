'use strict';
/* Encore engine: pure helpers for ghost collaborators, the merge
   visualizer, living strokes, magic hold, mood themes and Drawing
   DNA. No DOM, no CRDT import — runs identically in Node tests and
   the browser. Nothing here writes to the CRDT: ghosts/living/magic/
   moods are render-only or local-only, merge events only *observe*
   ops that already merged, so convergence rules are untouched. */

const GHOST_COLORS = ['#ff0fa3', '#007dff', '#f59e0b', '#16a34a',
  '#7c3aed', '#e11d48', '#0891b2', '#ea580c'];

/**
 * Ghost collaborators: rebuild each author's hand path from the op
 * log — stroke points in op order, plus add/set positions for shapes.
 * Returns [{actor, color, points:[{x,y}], ops}] capped for perf
 * (maxActors, maxPoints per ghost, evenly downsampled). A ghost is a
 * replay of history, never a presence claim: authors may be long gone.
 */
function ghostTracks(ops, opts = {}) {
  const maxActors = Math.max(1, Math.min(12, opts.maxActors || 6));
  const maxPoints = Math.max(8, Math.min(2000, opts.maxPoints || 600));
  const byActor = new Map();
  const sorted = [...(ops || [])].sort((a, b) =>
    ((a.stamp?.clock || 0) - (b.stamp?.clock || 0)) ||
    String(a.opId).localeCompare(String(b.opId)));
  for (const op of sorted) {
    const actor = op.stamp?.actor;
    if (!actor) continue;
    if (!byActor.has(actor)) byActor.set(actor, { actor, points: [], ops: 0 });
    const track = byActor.get(actor);
    track.ops += 1;
    if (op.type === 'points') {
      for (const p of op.points || []) {
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
          track.points.push({ x: p.x, y: p.y });
        }
      }
    } else if (op.props && Number.isFinite(op.props.x) &&
               Number.isFinite(op.props.y) &&
               // Stroke/layer adds carry x/y as offset/origin, not a hand
               // position — including them draws a trail to (0,0).
               !(op.type === 'add' &&
                 (op.kind === 'stroke' || op.kind === 'layer'))) {
      track.points.push({ x: op.props.x, y: op.props.y });
    }
  }
  return [...byActor.values()]
    .filter((t) => t.points.length >= 2)
    .sort((a, b) => b.ops - a.ops)
    .slice(0, maxActors)
    .map((t, i) => {
      let points = t.points;
      if (points.length > maxPoints) {
        const step = points.length / maxPoints;
        points = Array.from({ length: maxPoints },
          (_, j) => t.points[Math.floor(j * step)]);
      }
      return { actor: t.actor, color: GHOST_COLORS[i % GHOST_COLORS.length],
        points, ops: t.ops };
    });
}

/** Position along a ghost track at loop phase 0..1 (wraps). */
function ghostAt(track, phase) {
  const pts = track?.points || [];
  if (!pts.length) return null;
  if (pts.length === 1) return pts[0];
  const pos = (((phase % 1) + 1) % 1) * (pts.length - 1);
  const i = Math.floor(pos);
  const f = pos - i;
  const a = pts[i];
  const b = pts[Math.min(pts.length - 1, i + 1)];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/**
 * Merge visualizer summary: what a batch of incoming ops actually did.
 * Pure counting — the UI flashes `ids` and shows the counts; the merge
 * itself already happened inside the CRDT before anyone visualizes it.
 */
function mergeSummary(ops, selfId) {
  const byActor = {};
  const byType = {};
  const ids = new Set();
  let remote = 0;
  let local = 0;
  for (const op of ops || []) {
    if (!op) continue;
    const actor = op.stamp?.actor || 'unknown';
    byActor[actor] = (byActor[actor] || 0) + 1;
    byType[op.type || 'op'] = (byType[op.type || 'op'] || 0) + 1;
    if (op.id) ids.add(op.id);
    if (selfId && actor === selfId) local += 1; else remote += 1;
  }
  return { total: (ops || []).length, remote, local, byActor, byType,
    ids: [...ids] };
}

/**
 * Convergence fingerprint: a short deterministic hash of the visible
 * board. Two replicas showing the same fingerprint hold the same
 * elements/points — the merge panel's "we converged" proof. Order of
 * items/points in the input must not matter (tested).
 */
function fingerprint(items) {
  const canon = [...(items || [])]
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((i) => {
      const pts = [...(i.points || [])]
        .sort((a, b) => (a.seq || 0) - (b.seq || 0))
        .map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';');
      return [i.id, i.kind, Math.round(i.x || 0), Math.round(i.y || 0),
        i.color || '', i.text || '', pts].join('|');
    }).join('\n');
  // FNV-1a 32-bit, hex — tiny, deterministic, no crypto needed here.
  let hash = 0x811c9dc5;
  for (let i = 0; i < canon.length; i += 1) {
    hash ^= canon.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Living strokes: gentle render-only breathing offset for stroke i at
 * time t (ms). Amplitude is tiny (≤2.2px) so art never looks broken;
 * phase is spread by index so the board ripples instead of jumping.
 * Reduced-motion / low-quality callers simply never call this.
 */
function livingOffset(index, tMs, amplitude = 2.2) {
  const phase = index * 0.9;
  const t = tMs / 1000;
  return {
    dx: Math.sin(t * 1.6 + phase) * amplitude,
    dy: Math.cos(t * 1.3 + phase * 1.7) * amplitude * 0.7,
  };
}

/** Magic hold: still pointer held long enough = magic, not a drag. */
function isMagicHold(durationMs, movedPx, opts = {}) {
  const needMs = opts.needMs || 650;
  const maxMove = opts.maxMove == null ? 9 : opts.maxMove;
  return durationMs >= needMs && movedPx <= maxMove;
}
function magicProgress(durationMs, needMs = 650) {
  return Math.max(0, Math.min(1, durationMs / needMs));
}

/* Mood themes: local-only CSS variable sets. `dark` tells the UI to
   flip the existing dark class so exports/brushes stay readable. */
const MOODS = [
  { id: 'paper', name: 'Paper', emoji: '🤍', dark: false, vars: {} },
  { id: 'midnight', name: 'Midnight', emoji: '🌌', dark: true, vars: {
    '--background': '#070812', '--card': '#12122b', '--muted': '#1b1b38',
    '--border': '#2a2a52', '--dot': '#33335e', '--accent': '#1e1e40',
    '--foreground': '#f4f4ff', '--muted-foreground': '#a5a5c8',
    '--primary': '#ff0fa3', '--primary-foreground': '#ffffff', '--input': '#2a2a52' } },
  { id: 'sunset', name: 'Sunset', emoji: '🌇', dark: false, vars: {
    '--background': '#fff4e8', '--card': '#fffaf2', '--muted': '#ffe8d2',
    '--border': '#f3d3ae', '--dot': '#eec39a', '--accent': '#ffe3c4' } },
  { id: 'forest', name: 'Forest', emoji: '🌲', dark: false, vars: {
    '--background': '#eef6ee', '--card': '#f7fbf5', '--muted': '#ddeeda',
    '--border': '#c2dcbc', '--dot': '#a9cda0', '--accent': '#e2f0dc' } },
  { id: 'neon', name: 'Neon', emoji: '💜', dark: true, vars: {
    '--background': '#0d0217', '--card': '#1c0533', '--muted': '#2a0a4a',
    '--border': '#45157a', '--dot': '#5b21b6', '--accent': '#330b5c',
    '--foreground': '#fdf4ff', '--muted-foreground': '#c4b5fd',
    '--primary': '#ff0fa3', '--primary-foreground': '#ffffff', '--input': '#45157a' } },
  { id: 'candy', name: 'Candy', emoji: '🍬', dark: false, vars: {
    '--background': '#fff0f7', '--card': '#fff8fc', '--muted': '#ffe0f0',
    '--border': '#fbc7e2', '--dot': '#f49ac8', '--accent': '#ffe6f4' } },
];
function moodById(id) {
  return MOODS.find((m) => m.id === id) || MOODS[0];
}

/**
 * Drawing DNA: the board's fingerprint stats — stroke distance,
 * longest stroke, top colours, author shares (from ops), fingerprint.
 * Shareable as one line of text; computed locally, nothing uploaded.
 */
function drawingDNA(items, ops) {
  const list = items || [];
  const strokes = list.filter((i) => i.kind === 'stroke');
  let distance = 0;
  let longest = 0;
  for (const s of strokes) {
    const pts = s.points || [];
    let len = 0;
    for (let i = 1; i < pts.length; i += 1) {
      len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    distance += len;
    longest = Math.max(longest, len);
  }
  const colorCounts = {};
  for (const i of list) {
    if (i.color) colorCounts[i.color] = (colorCounts[i.color] || 0) + 1;
  }
  const topColors = Object.entries(colorCounts)
    .sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([color, count]) => ({ color, count }));
  const authorCounts = {};
  for (const op of ops || []) {
    const actor = op.stamp?.actor;
    if (actor) authorCounts[actor] = (authorCounts[actor] || 0) + 1;
  }
  const totalOps = Object.values(authorCounts).reduce((a, b) => a + b, 0);
  const authors = Object.entries(authorCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([actor, count]) => ({ actor, ops: count,
      share: totalOps ? count / totalOps : 0 }));
  return {
    elements: list.length,
    strokes: strokes.length,
    distancePx: Math.round(distance),
    longestPx: Math.round(longest),
    topColors,
    authors,
    ops: (ops || []).length,
    fingerprint: fingerprint(list),
  };
}
function dnaShareText(dna, roomName) {
  return `🧬 Drawing DNA — “${roomName || 'main'}”: ${dna.strokes} strokes, ` +
    `${dna.distancePx}px drawn, ${dna.authors.length || 1} author` +
    `${dna.authors.length === 1 ? '' : 's'}, fingerprint #${dna.fingerprint}. ` +
    'Draw together. Merge automatically.';
}

const Encore = { GHOST_COLORS, ghostTracks, ghostAt, mergeSummary,
  fingerprint, livingOffset, isMagicHold, magicProgress,
  MOODS, moodById, drawingDNA, dnaShareText };

if (typeof module !== 'undefined' && module.exports) module.exports = Encore;
if (typeof window !== 'undefined') window.Encore = Encore;
