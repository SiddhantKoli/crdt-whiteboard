# Roadmap — creative studio loop (2026-12-20)

Goal: a stranger opens the Render link on a phone, draws instantly,
invites a friend by link, uses layers + symmetry/kaleidoscope, sends
reactions, watches a time-lapse, and exports — no confusion, lag, bugs.
Loop runs until 17:00 IST; feature freeze 16:30, then polish/README/deploy.

## Shipped before this loop
- From-scratch CRDT (per-field LWW, tombstones, grow-only stroke points),
  offline queue + merge, live cursors (pink/blue join-order colours).
- Designer brushes (pencil/pen/marker/brush/crayon/watercolor, pressure,
  taper, grain), stroke eraser, frames + presenter/follow, stop-motion
  (onion skin, playback, WebM + sprite export), comments + resolve,
  templates, minimap, PDF/PNG/SVG/JSON export, 16 sticker packs +
  private custom packs with moderation, dark mode, zoom/pan.

## This iteration (shipped, see CHANGELOG)
1. **Layers** — CRDT layer elements: add/rename/duplicate/merge-down/
   delete/reorder, visibility, lock, opacity, blend modes, thumbnails.
   Elements carry `layerId`; render order = layer order, then z.
2. **Symmetry + kaleidoscope** — mirror V/H, quad, radial 2–32,
   kaleidoscope mirror toggle + rotation, movable centre, ghost guides.
   Every brush; each mirrored copy is its own CRDT stroke.
3. **Reactions** — floating emoji bar + hotkeys, animated bursts at the
   cursor, synced to all users (ephemeral, rate-limited), presenter-safe.
4. **Time-lapse** — replay the CRDT op log with play/pause, scrubber,
   speed control, one-click "Replay my drawing", WebM export.
5. **Feel-good** — command palette (Ctrl/Cmd+K), shortcut cheat-sheet (?),
   surprise prompt + confetti, recent/custom colours, brush presets.

## WOW iteration (shipped, see CHANGELOG)
- A1 time-travel scrubber + branching, D1 highlight reel (WebM 9:16),
  C1 Telephone Pictionary — the top-3, finished rather than spread thin.
- Deferred honestly: highlight music/GIF/MP4, jam/spectator/portal
  rooms, remix family tree (branch parent is recorded in the seed +
  branchFrom link param, tree view not built).

## Encore iteration (shipped, see CHANGELOG)
- Ghost collaborators, merge visualizer + convergence fingerprint,
  living strokes, magic hold + haptics, mood themes, Drawing DNA —
  all render-only/local-only, `?encore=0` disables, reduced-motion
  and low-quality safe.
- Playground iteration (shipped, see CHANGELOG): light painting 🌠,
  physics stickers 🧲 (gravity/fling, keep-or-put-back commit),
  audio brushes 🎵 + play-my-drawing 🎶, pocket mode 📱 with
  haptics — `?playground=0` disables.
- Together iteration (shipped, see CHANGELOG): jam 🎸 (same prompt
  for friends starting together), spectator 👀 + watch-only links,
  portal 🌀 teleport, remix 🌿 + family tree, haptics 📳 toggle —
  `?together=0` disables. The wow list is now complete.

## Welcome iteration (shipped, see CHANGELOG)
- First-visit tour 🌈, Share panel with from-scratch QR encoder 📷
  (draw + watch-only links), daily challenge 📅 + streak —
  `?welcome=0` disables, zero CRDT writes.

## Arcade iteration (shipped, see CHANGELOG)
- Blind draw 🙈 + one-line 〰️ games with scores/bests, colour lab
  🎨 (seeded harmony palettes + board colours + saved palettes),
  achievements 🏆 (8 badges, remembered locally), ambience
  weather 🌦️ (snow/rain/petals/fireflies/stars, screen-only) —
  `?arcade=0` disables, layer writes zero CRDT ops.

## Finale iteration (shipped, see CHANGELOG)
- Prompt wheel 🎡 (seeded spins friends can match), keyboard
  drawing ⌨️ (arrows/WASD + Space, ordinary stroke ops), zen focus
  🧘 (chrome-free + breathing ring), keepsake postcard 🖼️
  (postcard/phone/square PNG, fit never cropped), confetti cannon
  🎉 — `?finale=0` disables, render-only except keyboard strokes.

## Next (priority order)
- Symmetry for shapes/text/stickers (currently strokes).
- Time-lapse GIF/MP4 export; per-user "my strokes only" replay filter.
- Presence follow-user; template gallery landing; more games.
- Pinch-zoom / two-finger pan/undo, palm rejection.
- Image upload elements + filters; gradient fills; text effects.
- Board persistence compaction; CI; bundle/lazy-load audit.
- E2E: draw → sync → export; 10-user load smoke.

## Guardrails
- Never leave main broken; tests + screenshot proof before merge.
- Actual granular commits, author Siddhant Koli, IST timestamps.
- Render live state verified as outside visitor; push ≠ live.
- Blocked >15 min: note it here and move on.
