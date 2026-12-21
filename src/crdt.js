'use strict';
/**
 * crdt-whiteboard core — a from-scratch operation-based CRDT.
 * No Yjs, no Automerge. Runs identically in Node and the browser.
 *
 * Model
 * -----
 * The board is a set of elements (rect / ellipse / line / text / stroke /
 * sticker). Stickers store only catalog ids; artwork stays in static assets.
 * Every element field (x, y, w, h, text, color, deleted, ...) is an
 * independent last-writer-wins (LWW) register stamped with
 * (lamportClock, actorId). Stamps form a total order, so concurrent
 * writes to the same field resolve the same way on every replica.
 *
 * Stroke points are a grow-only set keyed by point id, so two people
 * extending the same stroke offline merge by union.
 *
 * Deletes are tombstones: `deleted` is just another LWW register, so a
 * delete racing a move converges instead of resurrecting unpredictably.
 *
 * Guarantees: apply(op) is idempotent and commutative — replicas that
 * have seen the same set of ops hold identical state, in any order,
 * with duplicates. That is what makes offline editing safe: queue ops
 * while disconnected, replay them on reconnect, everyone converges.
 */

function compareStamp(a, b) {
  if (a.clock !== b.clock) return a.clock - b.clock;
  if (a.actor === b.actor) return 0;
  return a.actor < b.actor ? -1 : 1;
}

class WhiteboardCRDT {
  constructor(actorId) {
    if (!actorId) throw new Error('actorId required');
    this.actor = String(actorId);
    this.clock = 0;
    this.counter = 0;
    /** id -> { id, kind, fields: {name:{value,clock,actor}}, points: Map } */
    this.elements = new Map();
    this.seenOps = new Set();
  }

  _nextStamp() {
    this.clock += 1;
    return { clock: this.clock, actor: this.actor };
  }

  _newId(prefix) {
    this.counter += 1;
    return `${prefix}:${this.actor}:${this.counter}`;
  }

  _ensure(id, kind) {
    let el = this.elements.get(id);
    if (!el) {
      el = { id, kind: kind || 'rect', fields: {}, points: new Map() };
      this.elements.set(id, el);
    }
    if (kind) el.kind = kind;
    return el;
  }

  _setField(el, name, value, stamp) {
    const cur = el.fields[name];
    if (!cur || compareStamp(stamp, cur) > 0) {
      el.fields[name] = { value, clock: stamp.clock, actor: stamp.actor };
      return true;
    }
    return false;
  }

  /** Create a local op, apply it, and return it for broadcast/queueing. */
  _emit(op) {
    this.apply(op);
    return op;
  }

  addElement(kind, props = {}) {
    const stamp = this._nextStamp();
    const id = this._newId('el');
    return this._emit({
      opId: this._newId('op'), type: 'add', id, kind,
      props: { deleted: false, ...props }, stamp,
    });
  }

  /** Add an element with a caller-chosen id (e.g. materialising the
      implicit base layer so it can be renamed/reordered like any layer). */
  addNamedElement(id, kind, props = {}) {
    const stamp = this._nextStamp();
    return this._emit({ opId: this._newId('op'), type: 'add', id, kind,
      props: { deleted: false, ...props }, stamp });
  }

  setProps(id, props) {
    const stamp = this._nextStamp();
    return this._emit({ opId: this._newId('op'), type: 'set', id, props, stamp });
  }

  move(id, x, y) { return this.setProps(id, { x, y }); }
  resize(id, w, h) { return this.setProps(id, { w, h }); }
  setText(id, text) { return this.setProps(id, { text }); }
  setColor(id, color) { return this.setProps(id, { color }); }
  clearBoard() {
    return this.snapshot().map((e) => this.deleteElement(e.id));
  }
  duplicateElement(id, dx = 24, dy = 24) {
    const src = this.snapshot().find((e) => e.id === id);
    if (!src) return null;
    const { id: _drop, points, ...props } = src;
    // Strokes: x/y is a render offset over absolute points, so offset
    // the points only — moving both would double-shift the copy.
    const op = this.addElement(src.kind, src.kind === 'stroke'
      ? { ...props, z: src.z + 1 }
      : { ...props, x: src.x + dx, y: src.y + dy,
          x2: src.x2 + dx, y2: src.y2 + dy, z: src.z + 1 });
    if (points && points.length) {
      const ptsOp = this.addPoints(op.id, points.map((p, i) => ({ x: p.x + dx, y: p.y + dy, seq: i, p: p.p })));
      return [op, ptsOp];
    }
    return [op];
  }
  bringForward(id) {
    const max = Math.max(0, ...this.snapshot().map((e) => e.z));
    return this.setProps(id, { z: max + 1 });
  }
  sendBackward(id) {
    const min = Math.min(0, ...this.snapshot().map((e) => e.z));
    return this.setProps(id, { z: min - 1 });
  }
  deleteElement(id) { return this.setProps(id, { deleted: true }); }
  restoreElement(id) { return this.setProps(id, { deleted: false }); }

  addPoints(id, points) {
    const stamp = this._nextStamp();
    const pts = points.map((p) => ({
      pid: p.pid || this._newId('pt'), x: p.x, y: p.y,
      seq: p.seq != null ? p.seq : this.counter,
      // Stylus/simulated pressure 0..1; old clients omit it (0.5 flat).
      p: Number.isFinite(p.p) ? Math.max(0, Math.min(1, p.p)) : 0.5,
    }));
    return this._emit({ opId: this._newId('op'), type: 'points', id, points: pts, stamp });
  }

  /** Apply a local or remote op. Returns true if state changed. */
  apply(op) {
    if (!op || !op.opId || this.seenOps.has(op.opId)) return false;
    this.seenOps.add(op.opId);
    if (op.stamp && op.stamp.clock > this.clock) this.clock = op.stamp.clock;
    let changed = false;
    const el = this._ensure(op.id, op.kind);
    if (op.type === 'add' || op.type === 'set') {
      for (const [name, value] of Object.entries(op.props || {})) {
        if (this._setField(el, name, value, op.stamp)) changed = true;
      }
    } else if (op.type === 'points') {
      for (const p of op.points || []) {
        if (!el.points.has(p.pid)) { el.points.set(p.pid, p); changed = true; }
      }
    }
    return changed;
  }

  /** Materialised, render-ready view: live elements only, sorted by z/id. */
  snapshot() {
    const out = [];
    for (const el of this.elements.values()) {
      const get = (n, d) => (el.fields[n] ? el.fields[n].value : d);
      if (get('deleted', false)) continue;
      const item = {
        id: el.id, kind: el.kind,
        x: get('x', 0), y: get('y', 0), w: get('w', 120), h: get('h', 80),
        x2: get('x2', 0), y2: get('y2', 0),
        text: get('text', ''), color: get('color', '#111111'),
        fill: get('fill', 'transparent'), z: get('z', 0),
        rotation: get('rotation', 0), opacity: get('opacity', 1),
        strokeWidth: get('strokeWidth', 3), fontSize: get('fontSize', 26),
        locked: get('locked', false),
        stickerId: get('stickerId', ''), packId: get('packId', ''),
        alt: get('alt', ''), assetData: get('assetData', ''),
        assetHash: get('assetHash', ''),
        brush: get('brush', 'pen'), brushSize: get('brushSize', 4),
        resolved: get('resolved', false),
        layerId: get('layerId', ''), blend: get('blend', 'normal'),
        visible: get('visible', true),
      };
      if (el.kind === 'stroke') {
        item.points = [...el.points.values()]
          .sort((a, b) => (a.seq - b.seq) || (a.pid < b.pid ? -1 : 1))
          .map((p) => ({ x: p.x, y: p.y, seq: p.seq, p: p.p != null ? p.p : 0.5 }));
      }
      out.push(item);
    }
    out.sort((a, b) => (a.z - b.z) || (a.id < b.id ? -1 : 1));
    return out;
  }

  serialize() {
    // Counter must survive a refresh: set/delete ops leave no element
    // id behind, so scanning elements alone can still reuse an opId
    // peers have seen (and dedupe would drop the new edit).
    return JSON.stringify({ v: 2, actor: this.actor,
      counter: this.counter, elements: JSON.parse(this.canonical()) });
  }
  static deserialize(actorId, json) {
    const doc = new WhiteboardCRDT(actorId);
    const parsed = JSON.parse(json);
    const elements = Array.isArray(parsed) ? parsed : (parsed.elements || []);
    if (!Array.isArray(parsed) && parsed.actor === doc.actor &&
        Number.isFinite(parsed.counter)) {
      doc.counter = Math.max(doc.counter, parsed.counter);
    }
    for (const el of elements) {
      const e = doc._ensure(el.id, el.kind);
      e.fields = el.fields;
      for (const p of el.points) e.points.set(p.pid, p);
      for (const f of Object.values(el.fields)) doc.clock = Math.max(doc.clock, f.clock);
      // Restore this actor's id counter too. Otherwise a refreshed tab
      // reuses el/op/pt ids peers have already seen, and their dedupe
      // silently drops the new edits.
      for (const id of [el.id, ...el.points.map((p) => p.pid)]) {
        const m = String(id).match(/:([^:]+):(\d+)$/);
        if (m && m[1] === doc.actor) {
          doc.counter = Math.max(doc.counter, Number(m[2]));
        }
      }
    }
    return doc;
  }
  /** Deterministic serialisation for convergence checks. */
  canonical() {
    const els = [...this.elements.values()]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((el) => ({
        id: el.id, kind: el.kind,
        fields: Object.fromEntries(
          Object.entries(el.fields).sort(([a], [b]) => (a < b ? -1 : 1))),
        points: [...el.points.values()]
          .sort((a, b) => (a.pid < b.pid ? -1 : 1)),
      }));
    return JSON.stringify(els);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WhiteboardCRDT, compareStamp };
}
if (typeof window !== 'undefined') {
  window.WhiteboardCRDT = WhiteboardCRDT;
}
