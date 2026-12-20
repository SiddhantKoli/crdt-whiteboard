# Changelog

## 2026-12-20 — studio loop
- ROADMAP.md + CHANGELOG.md added; loop plan recorded.
- Layers (CRDT elements, fractional reorder, visibility/lock/opacity/
  blend/thumbnails), symmetry + kaleidoscope (2–32, mirror weave,
  movable centre, rainbow copies), synced reactions, time-lapse replay
  of the op log + WebM export, command palette, shortcut cheat-sheet,
  surprise prompts + confetti, brush presets, recent/custom colours,
  eyedropper, copy-image, PWA manifest + service worker.
- Fixed: drag-op throttling could drop mirrored stroke points on peers
  (now queues, never overwrites); empty-state overlay blocked first
  stroke after "Start drawing". Tests 42/42; studio proof script asserts
  16 kaleidoscope strokes, layer panel, replay, palette, byte-identical
  peer replica.

## 2026-12-20 — designer brushes + stop-motion (main `047d41d`)
- Apple-Markup-style brush dock: pencil, pen, marker, brush, crayon,
  watercolor; size/opacity, pressure + tilt, speed-simulated pressure,
  stroke eraser. Brush data lives in the CRDT.
- Frames + presenter/follow mode; stop-motion animation with onion
  skin, FPS playback, WebM + PNG sprite-sheet export.
- Comments panel with resolve, design-sprint + mind-map templates,
  PDF export, click-to-jump minimap. Tests 36/36.

## Earlier
- From-scratch CRDT whiteboard: offline merge, live cursors, shapes,
  sticky notes, arrows, text, comment pins, 16 sticker packs (128
  stickers) + private custom packs with moderation safeguards,
  templates, dark mode, zoom/pan, localStorage persistence,
  server op-log persistence + validation, Render blueprint.
