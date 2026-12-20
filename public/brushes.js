'use strict';
/* Designer brush engine — Apple Markup / Freeform inspired, from scratch.
   Pure geometry, no DOM: runs in the browser for rendering and in Node
   for tests. A stroke is stored in the CRDT as points {x, y, seq, p}
   (p = pressure 0..1) plus brush/size/opacity fields; every replica
   rebuilds the same filled outline deterministically from those points,
   so offline merge keeps the exact brush look. */

const BRUSHES = {
  pencil: {
    label: 'Pencil', hint: 'Graphite grain, light touch',
    defaultSize: 3, minSize: 1, maxSize: 24, defaultOpacity: 0.85,
    widthScale: 1, minPressureWidth: 0.35, pressureCurve: 0.8,
    taper: 0.55, jitter: 0.55, speedThinning: 0.25, blend: 'multiply',
  },
  pen: {
    label: 'Pen', hint: 'Fountain pen, smooth ink',
    defaultSize: 4, minSize: 1, maxSize: 28, defaultOpacity: 1,
    widthScale: 1.15, minPressureWidth: 0.22, pressureCurve: 1.15,
    taper: 0.85, jitter: 0, speedThinning: 0.55, blend: 'normal',
  },
  marker: {
    label: 'Marker', hint: 'Flat highlighter, translucent',
    defaultSize: 16, minSize: 4, maxSize: 48, defaultOpacity: 0.5,
    widthScale: 1, minPressureWidth: 0.8, pressureCurve: 0.5,
    taper: 0.05, jitter: 0, speedThinning: 0.05, blend: 'multiply',
  },
  brush: {
    label: 'Brush', hint: 'Paint brush, tapered ends',
    defaultSize: 10, minSize: 2, maxSize: 44, defaultOpacity: 0.95,
    widthScale: 1.25, minPressureWidth: 0.12, pressureCurve: 1.3,
    taper: 0.95, jitter: 0.15, speedThinning: 0.7, blend: 'normal',
  },
  crayon: {
    label: 'Crayon', hint: 'Waxy, rough edges',
    defaultSize: 9, minSize: 2, maxSize: 36, defaultOpacity: 0.85,
    widthScale: 1.1, minPressureWidth: 0.55, pressureCurve: 0.7,
    taper: 0.35, jitter: 1.1, speedThinning: 0.15, blend: 'multiply',
  },
  watercolor: {
    label: 'Watercolor', hint: 'Wet wash, pools at edges',
    defaultSize: 18, minSize: 4, maxSize: 56, defaultOpacity: 0.55,
    widthScale: 1.35, minPressureWidth: 0.45, pressureCurve: 0.9,
    taper: 0.45, jitter: 0.7, speedThinning: 0.35, blend: 'multiply',
  },
};
const BRUSH_IDS = Object.keys(BRUSHES);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const getBrush = (id) => BRUSHES[id] || BRUSHES.pen;

/* Real stylus pressure wins. Mouse/touch report a flat 0.5, so simulate
   pressure from speed instead: slow = pressed hard, fast = light —
   that is what makes mouse-drawn pen/brush strokes taper naturally. */
function pressureFromEvent(e, speedPxPerMs) {
  if (e && e.pointerType === 'pen' && e.pressure > 0) {
    let p = clamp(e.pressure, 0.03, 1);
    const tilt = Math.hypot(e.tiltX || 0, e.tiltY || 0);
    if (tilt > 25) p = clamp(p + (tilt - 25) / 220, 0.03, 1); // shading tilt
    return p;
  }
  const speed = Number.isFinite(speedPxPerMs) ? speedPxPerMs : 0.4;
  return clamp(0.92 - speed * 0.55, 0.18, 0.95);
}

function widthAt(brushId, size, pressure, distFromPrev, index, total) {
  const b = getBrush(brushId);
  const p = clamp(Number.isFinite(pressure) ? pressure : 0.5, 0, 1);
  let w = size * b.widthScale *
    (b.minPressureWidth + (1 - b.minPressureWidth) * Math.pow(p, b.pressureCurve));
  if (Number.isFinite(distFromPrev)) {
    w *= clamp(1.12 - (distFromPrev / 90) * b.speedThinning, 0.45, 1.12);
  }
  if (b.taper > 0 && total > 4) {
    const edge = Math.min(index, total - 1 - index, 4) / 4; // 0 at tips
    w *= 1 - b.taper * (1 - edge) * 0.82;
  }
  return Math.max(0.4, w);
}

/* Catmull-Rom sampling so sparse pointer points become a smooth curve;
   pressure interpolates with position. */
function smoothPoints(points) {
  if (!points || points.length < 3) return (points || []).slice();
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i];
    const p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = clamp(Math.round(dist / 7), 1, 6);
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t +
        (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({
        x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y),
        p: (p1.p ?? 0.5) + ((p2.p ?? 0.5) - (p1.p ?? 0.5)) * t,
        seq: (p1.seq ?? i) + t,
      });
    }
  }
  out.push({ ...points[points.length - 1] });
  return out;
}

const fmt = (n) => Math.round(n * 10) / 10;
/* Deterministic grain: same seed on every replica, no Math.random. */
const grain = (seq, amt) => amt ? Math.sin((seq + 1) * 12.9898) * amt : 0;

function outlinePath(points, brushId, size, widthMul = 1, offset = 0) {
  const b = getBrush(brushId);
  const pts = smoothPoints(points);
  if (!pts.length) return '';
  if (pts.length === 1) {
    const r = Math.max(0.6, widthAt(brushId, size, pts[0].p, 0, 0, 1) / 2 * widthMul);
    const { x, y } = pts[0];
    return `M${fmt(x - r)},${fmt(y)} a${fmt(r)},${fmt(r)} 0 1,0 ${fmt(r * 2)},0 ` +
      `a${fmt(r)},${fmt(r)} 0 1,0 ${fmt(-r * 2)},0 Z`;
  }
  const left = [], right = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    let dx = next.x - prev.x, dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const dist = i ? Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) : 0;
    const half = widthAt(brushId, size, pts[i].p, dist, i, pts.length) / 2 * widthMul;
    const g = grain(pts[i].seq ?? i, b.jitter) + offset;
    left.push([pts[i].x - dy * (half + g), pts[i].y + dx * (half + g)]);
    right.push([pts[i].x + dy * (half - g), pts[i].y - dx * (half - g)]);
  }
  const line = (arr) => arr.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' L');
  return `M${line(left)} L${line(right.reverse())} Z`;
}

function centerlinePath(points, offset = 0) {
  const pts = smoothPoints(points);
  if (!pts.length) return '';
  return 'M' + pts.map((p, i) => {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    let dx = next.x - prev.x, dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    return `${fmt(p.x - dy * offset)},${fmt(p.y + dx * offset)}`;
  }).join(' L');
}

/* Layer recipe per brush: filled outlines for body, dashed centreline
   strokes for grain/dry-brush streaks. Opacities multiply the stroke's
   own opacity field. */
function strokeLayers(points, brushId, size) {
  const id = BRUSHES[brushId] ? brushId : 'pen';
  const fill = (mul, opacity, offset = 0) =>
    ({ d: outlinePath(points, id, size, mul, offset), kind: 'fill', opacity });
  const grainStroke = (offset, width, opacity, dash) =>
    ({ d: centerlinePath(points, offset), kind: 'stroke', width, opacity, dash });
  switch (id) {
    case 'pencil':
      return [fill(1, 0.72), grainStroke(0.8, 1.1, 0.4, '2 3'),
        grainStroke(-0.9, 0.9, 0.3, '1.5 4')];
    case 'marker':
      return [fill(1, 0.62), fill(0.86, 0.3)];
    case 'brush':
      return [fill(1, 0.96), grainStroke(size * 0.22, Math.max(1, size * 0.14), 0.28, '7 9')];
    case 'crayon':
      return [fill(1, 0.78), grainStroke(size * 0.28, Math.max(1.2, size * 0.2), 0.42, '3 4'),
        grainStroke(-size * 0.3, Math.max(1, size * 0.16), 0.34, '2 5')];
    case 'watercolor':
      return [fill(1.3, 0.16, 1.2), fill(1, 0.24), fill(0.68, 0.3, -0.8),
        grainStroke(0, Math.max(1, size * 0.1), 0.35, '1 6')];
    default: // pen
      return [fill(1, 1)];
  }
}

const BrushEngine = { BRUSHES, BRUSH_IDS, getBrush, pressureFromEvent,
  widthAt, smoothPoints, outlinePath, centerlinePath, strokeLayers, clamp };
if (typeof module !== 'undefined' && module.exports) module.exports = BrushEngine;
if (typeof window !== 'undefined') window.BrushEngine = BrushEngine;
