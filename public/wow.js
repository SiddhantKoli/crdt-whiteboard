'use strict';
/* WOW engine: pure helpers for time-travel branching (A1), auto
   highlight reel (D1) and Telephone Pictionary (C1). No DOM, no CRDT
   import — the CRDT constructor is passed in, so this runs identically
   in Node tests and the browser. Nothing here writes to the CRDT:
   scrubbing/ghosts/reels are render-only; a branch seeds a NEW room
   with ordinary ops, so convergence rules are untouched. */

/* Props a branch seed may carry — mirrors the server whitelist so a
   seeded board can never smuggle a prop the relay would reject. */
const SEED_PROPS = ['x', 'y', 'w', 'h', 'x2', 'y2', 'text', 'color', 'fill',
  'z', 'rotation', 'opacity', 'strokeWidth', 'fontSize', 'locked', 'deleted',
  'stickerId', 'packId', 'alt', 'assetData', 'assetHash',
  'brush', 'brushSize', 'resolved', 'layerId', 'blend', 'visible'];

/** Canonical op order for history: lamport clock, actor, opId. */
function sortOps(ops) {
  return [...ops].sort((a, b) =>
    ((a.stamp?.clock || 0) - (b.stamp?.clock || 0)) ||
    String(a.stamp?.actor).localeCompare(String(b.stamp?.actor)) ||
    String(a.opId).localeCompare(String(b.opId)));
}

/**
 * A1: board state after the first `count` ops. Scrubbing to any index
 * yields exactly replaying the log to that index (tested). Snapshots in
 * the UI are just memoised calls of this — history is never destroyed.
 */
function stateAt(ops, count, CRDT) {
  const doc = new CRDT('time-travel');
  sortOps(ops).slice(0, Math.max(0, count)).forEach((op) => doc.apply(op));
  return doc;
}

/**
 * A1: seed for a branched board — the snapshot at the branch moment as
 * plain element descriptors (ids preserved, so layers/strokes keep
 * their identity and layerId links). Initial state of the branch
 * equals the snapshot it forked from (tested).
 */
function branchSeed(items) {
  return items.map((item) => {
    const props = {};
    for (const key of SEED_PROPS) {
      if (item[key] !== undefined && item[key] !== '') props[key] = item[key];
    }
    if (props.deleted === undefined) props.deleted = false;
    return {
      id: item.id, kind: item.kind, props,
      // Deterministic point ids: seeding the same branch/remix twice
      // (slow sync, two tabs) unions by pid instead of duplicating
      // every stroke point.
      points: (item.points || []).map((p, i) => ({
        pid: 'seed-pt:' + item.id + ':' + i,
        x: p.x, y: p.y, seq: i, p: p.p != null ? p.p : 0.5 })),
    };
  });
}

function branchRoomName(room, suffix) {
  const clean = String(room || 'main').replace(/[^a-z0-9-]/gi, '-').slice(0, 40);
  const tail = String(suffix || Math.random().toString(36).slice(2, 7))
    .replace(/[^a-z0-9-]/gi, '').slice(0, 12) || 'fork';
  return `${clean}-branch-${tail}`;
}

/**
 * D1: highlight-reel frame plan. Frames are sampled evenly in
 * "interest" space, not op space: new elements (add) weigh most,
 * stroke points next, tweaks least — so the reel lingers where the
 * drawing actually happens and races through repetitive edits.
 * Returns [{count, holdMs}] monotonic, ending at the full board,
 * total hold ≈ seconds (minus the end card the UI appends).
 */
function opInterest(op) {
  if (!op) return 1;
  if (op.type === 'add') return op.kind === 'stroke' ? 5 : 4;
  if (op.type === 'points') return 2;
  return 1;
}
function highlightPlan(ops, opts = {}) {
  const sorted = sortOps(ops);
  if (!sorted.length) return [];
  const seconds = Math.max(2, Math.min(30, opts.seconds || 10));
  const fps = Math.max(4, Math.min(30, opts.fps || 12));
  const frames = Math.max(2, Math.min(sorted.length, Math.round(seconds * fps)));
  const cumulative = [];
  let total = 0;
  for (const op of sorted) { total += opInterest(op); cumulative.push(total); }
  const holdMs = Math.round((seconds * 1000) / frames);
  const plan = [];
  let cursor = 0;
  for (let f = 1; f <= frames; f += 1) {
    const target = (f / frames) * total;
    while (cursor < sorted.length - 1 && cumulative[cursor] < target) cursor += 1;
    const count = f === frames ? sorted.length : cursor + 1;
    if (!plan.length || plan[plan.length - 1].count !== count) {
      plan.push({ count, holdMs });
    } else {
      plan[plan.length - 1].holdMs += holdMs;
    }
  }
  return plan;
}

/** Session stats for the highlight end card / Drawing DNA. */
function drawingStats(items, ops) {
  const strokes = items.filter((i) => i.kind === 'stroke');
  const colors = [...new Set(items.map((i) => i.color).filter(Boolean))];
  const brushes = {};
  strokes.forEach((s) => { brushes[s.brush || 'pen'] = (brushes[s.brush || 'pen'] || 0) + 1; });
  const favouriteBrush = Object.entries(brushes).sort((a, b) => b[1] - a[1])[0]?.[0] || 'pen';
  const actors = new Set((ops || []).map((o) => o.stamp?.actor).filter(Boolean));
  return {
    elements: items.length, strokes: strokes.length,
    colors: colors.length, favouriteBrush,
    collaborators: Math.max(1, actors.size), ops: (ops || []).length,
  };
}

/* ---------- C1: Telephone Pictionary ---------- */
const PICTIONARY_PROMPTS = [
  'a cat astronaut', 'a house on a floating island', 'a robot dancing',
  'an underwater city', 'a dragon made of clouds', 'a penguin bakery',
  'a train through the sky', 'a lighthouse for spaceships',
  'a superhero whose power is snacks', 'a treehouse to the moon',
  'a fish riding a bicycle', 'a haunted sandwich',
  'a giraffe in a library', 'a volcano ice-cream sundae',
  'a snail race car', 'a wizard losing his hat',
];
function pictionaryPrompt(rand = Math.random) {
  return PICTIONARY_PROMPTS[Math.floor(rand() * PICTIONARY_PROMPTS.length) % PICTIONARY_PROMPTS.length];
}

/**
 * Chain plan: player 0 draws the prompt, player 1 guesses the drawing,
 * player 2 draws the guess, … Each player acts once per chain; the
 * reveal compares the final guess with the original prompt.
 */
function pictionaryChain(players, prompt) {
  const names = (players || []).map((p) => String(p).trim()).filter(Boolean);
  if (names.length < 2) return [];
  return names.map((player, i) => ({
    index: i, player,
    action: i % 2 === 0 ? 'draw' : 'guess',
    // What this player is shown: the prompt, the previous drawing, or
    // the previous guess. Filled in live for guess steps.
    shows: i === 0 ? prompt : (i % 2 === 1 ? 'previous-drawing' : 'previous-guess'),
  }));
}

function normalizeGuess(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(a|an|the|of|on|in|to|with|is)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
/** Loose match: every meaningful prompt word appears in the guess. */
function guessMatches(prompt, guess) {
  const want = normalizeGuess(prompt).split(' ').filter(Boolean);
  const got = new Set(normalizeGuess(guess).split(' ').filter(Boolean));
  if (!want.length || !got.size) return false;
  const hits = want.filter((w) => got.has(w) ||
    [...got].some((g) => g.length > 3 && (g.startsWith(w) || w.startsWith(g))));
  return hits.length >= Math.ceil(want.length * 0.6);
}

const Wow = { SEED_PROPS, sortOps, stateAt, branchSeed, branchRoomName,
  opInterest, highlightPlan, drawingStats,
  PICTIONARY_PROMPTS, pictionaryPrompt, pictionaryChain,
  normalizeGuess, guessMatches };

if (typeof module !== 'undefined' && module.exports) module.exports = Wow;
if (typeof window !== 'undefined') window.Wow = Wow;
