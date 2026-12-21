'use strict';
/* Studio engine: pure helpers for layers, symmetry/kaleidoscope,
   reactions and time-lapse. No DOM, no CRDT imports — runs identically
   in Node (tests) and the browser (app.js). */

const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay',
  'darken', 'lighten', 'difference', 'soft-light'];
const REACTIONS = ['❤️', '🔥', '👏', '😂', '😮', '🎉', '⭐', '🙌'];
const BASE_LAYER_ID = 'layer:base';
const SYMMETRY_MODES = ['off', 'mirror-v', 'mirror-h', 'quad', 'radial', 'kaleidoscope'];

const clampSeg = (n) => Math.max(2, Math.min(32, Math.round(Number(n) || 8)));

/**
 * Transform one point into every symmetry copy.
 * mode: off | mirror-v | mirror-h | quad | radial | kaleidoscope
 * centre {x,y}; segments 2..32 (radial/kaleidoscope);
 * mirror: kaleidoscope reflects alternate wedges; rotationDeg rotates axes.
 * Returns array of {x,y} including the original point first.
 */
function symmetryPoints(pt, opts = {}) {
  const mode = SYMMETRY_MODES.includes(opts.mode) ? opts.mode : 'off';
  const c = opts.centre || { x: 0, y: 0 };
  const dx = pt.x - c.x, dy = pt.y - c.y;
  const rot = ((opts.rotationDeg || 0) * Math.PI) / 180;
  const place = (x, y) => {
    const cos = Math.cos(rot), sin = Math.sin(rot);
    return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos };
  };
  if (mode === 'off') return [{ x: pt.x, y: pt.y }];
  if (mode === 'mirror-v') return [place(dx, dy), place(-dx, dy)];
  if (mode === 'mirror-h') return [place(dx, dy), place(dx, -dy)];
  if (mode === 'quad') {
    return [place(dx, dy), place(-dx, dy), place(dx, -dy), place(-dx, -dy)];
  }
  const seg = clampSeg(opts.segments);
  const r = Math.hypot(dx, dy);
  const a0 = Math.atan2(dy, dx);
  const out = [];
  for (let i = 0; i < seg; i += 1) {
    const wedge = (i * 2 * Math.PI) / seg;
    // Kaleidoscope mirror: odd wedges reflect the angle inside the wedge,
    // which is what makes mandalas look woven instead of stamped.
    const a = mode === 'kaleidoscope' && opts.mirror && i % 2 === 1
      ? wedge + (2 * Math.PI / seg) - (a0 - Math.floor(a0 / (2 * Math.PI / seg)) * (2 * Math.PI / seg))
      : a0 + wedge;
    out.push(place(r * Math.cos(a), r * Math.sin(a)));
  }
  return out;
}

/** Guide lines (axis endpoints) to draw as ghost preview. */
function symmetryGuides(opts = {}, radius = 420) {
  const mode = SYMMETRY_MODES.includes(opts.mode) ? opts.mode : 'off';
  if (mode === 'off') return [];
  const c = opts.centre || { x: 0, y: 0 };
  const rot = ((opts.rotationDeg || 0) * Math.PI) / 180;
  const line = (ang) => ({
    x1: c.x - radius * Math.cos(ang + rot), y1: c.y - radius * Math.sin(ang + rot),
    x2: c.x + radius * Math.cos(ang + rot), y2: c.y + radius * Math.sin(ang + rot),
  });
  if (mode === 'mirror-v') return [line(Math.PI / 2)];
  if (mode === 'mirror-h') return [line(0)];
  if (mode === 'quad') return [line(0), line(Math.PI / 2)];
  const seg = clampSeg(opts.segments);
  const lines = [];
  for (let i = 0; i < seg; i += 1) lines.push(line((i * Math.PI) / seg));
  return lines;
}

/**
 * Layer list from a CRDT snapshot. The implicit base layer always exists
 * (old boards have no layer elements) and sits at the bottom unless a
 * real layer orders below it. Real layers are elements of kind 'layer'.
 */
function layerList(items) {
  const layers = items.filter((i) => i.kind === 'layer').map((i) => ({
    id: i.id, name: i.text || 'Layer', z: i.z || 0,
    visible: i.visible !== false, locked: !!i.locked,
    opacity: i.opacity == null ? 1 : i.opacity,
    blend: BLEND_MODES.includes(i.blend) ? i.blend : 'normal',
  }));
  if (!layers.some((l) => l.id === BASE_LAYER_ID)) {
    layers.push({ id: BASE_LAYER_ID, name: 'Base layer', z: -100000,
      visible: true, locked: false, opacity: 1, blend: 'normal', implicit: true });
  }
  layers.sort((a, b) => (a.z - b.z) || (a.id < b.id ? -1 : 1));
  return layers;
}

/** Effective layer for an element (unknown/deleted layer -> base). */
function elementLayer(item, layers) {
  return layers.find((l) => l.id === item.layerId) ||
    layers.find((l) => l.id === BASE_LAYER_ID) || layers[0];
}

/**
 * Render order: layer order first, then element z, then id.
 * Layer elements themselves are excluded; hidden layers' elements too.
 */
function renderOrder(items) {
  const layers = layerList(items);
  const rank = new Map(layers.map((l, i) => [l.id, i]));
  return items
    .filter((i) => i.kind !== 'layer')
    .map((i) => ({ item: i, layer: elementLayer(i, layers) }))
    .filter(({ layer }) => layer && layer.visible)
    .sort((a, b) =>
      (rank.get(a.layer.id) - rank.get(b.layer.id)) ||
      ((a.item.z || 0) - (b.item.z || 0)) ||
      (a.item.id < b.item.id ? -1 : 1));
}

/** Next z for a new layer on top / reorder swap targets. */
function layerZFor(layers, where) {
  const zs = layers.map((l) => l.z);
  if (where === 'bottom') return Math.min(...zs, 0) - 10;
  return Math.max(...zs, 0) + 10;
}

/** Fractional index between two layer z values (midpoint; concurrent
    reorders converge via LWW on each layer's own z register). */
function layerZBetween(belowZ, aboveZ) {
  if (belowZ == null && aboveZ == null) return 0;
  if (belowZ == null) return aboveZ - 10;
  if (aboveZ == null) return belowZ + 10;
  return belowZ + (aboveZ - belowZ) / 2;
}

function isValidReaction(msg) {
  return !!msg && REACTIONS.includes(msg.emoji) &&
    msg.at && Number.isFinite(msg.at.x) && Number.isFinite(msg.at.y) &&
    Math.abs(msg.at.x) < 1e6 && Math.abs(msg.at.y) < 1e6;
}

/**
 * Time-lapse frame plan: group ops into at most maxFrames steps so a
 * 5,000-op board still replays smoothly. Returns cumulative op counts.
 */
function timelapseSteps(opCount, maxFrames = 240) {
  if (opCount <= 0) return [];
  const frames = Math.min(opCount, Math.max(1, maxFrames - 1));
  const steps = [0];
  for (let i = 1; i <= frames; i += 1) {
    steps.push(Math.round((i / frames) * opCount));
  }
  return [...new Set(steps)];
}

const PROMPTS = [
  'Draw a house on a floating island', 'A cat astronaut planting a flag',
  'Your mood today as weather', 'A robot learning to dance',
  'Underwater city at night', 'A dragon made of clouds',
  'The world’s tiniest café', 'A treehouse with a slide to the moon',
  'Draw with only circles', 'A superhero whose power is snacks',
  'Mandala from your initials', 'A train through the sky',
  'Your favourite song as a landscape', 'A penguin opening a bakery',
  'Kaleidoscope flower garden', 'A lighthouse for spaceships',
];
function surprisePrompt(rand = Math.random) {
  return PROMPTS[Math.floor(rand() * PROMPTS.length) % PROMPTS.length];
}

const Studio = { BLEND_MODES, REACTIONS, BASE_LAYER_ID, SYMMETRY_MODES,
  clampSeg, symmetryPoints, symmetryGuides, layerList, elementLayer,
  renderOrder, layerZFor, layerZBetween, isValidReaction, timelapseSteps,
  PROMPTS, surprisePrompt };

if (typeof module !== 'undefined' && module.exports) module.exports = Studio;
if (typeof window !== 'undefined') window.Studio = Studio;
