# Changelog

## 2026-12-21 — Pan / Hand tool
- Clear labelled ✋ Pan button in the toolbar (and pocket bar):
  drag the canvas with mouse or touch, grab/grabbing cursors,
  `H` shortcut, hold `Space` for temporary pan from any tool,
  middle-drag pans too. Spectators get a Pan button in the watch
  bar and auto-follow pauses for 30s after a manual pan. Zoom
  buttons and click-to-jump minimap share the same pan state.
  Panning is view-only: it writes zero CRDT ops.

## 2026-12-21 — Stream C bug fixes (animation/export/arcade/finale/playground)
- Stop-motion frames no longer shift/clip under pan-zoom; onion
  ghosts and portals stay out of exports; PNG/PDF/SVG exports get
  real dimensions; mixed frame sizes letterbox instead of stretching.
- Branch/remix seeding chunks long strokes, paces ops under the
  server rate bucket, uses deterministic point ids, and never
  discards the seed; restored boards keep their history in
  time-travel/branch/highlight; scrub reaches op 0.
- Highlight/time-lapse exports cannot wedge the board on failure,
  share no longer also downloads, exiting replay cancels export.
- Playground: gravity floor/scope/timer fixed (pocket mode, hidden
  and off-screen items, stale timers), Keep respects concurrent
  moves, pocket Colour never recolours your last stroke, audio
  voices cannot drone, light/audio only fire while really drawing.
- Arcade/finale/welcome: blind draw hides minimap/cursors too,
  scores count only your strokes, spectator keyboard pen rechecks,
  keyboard pen stays on screen, wheel cannot double-spin, timers
  keep keyboard focus, postcard bounds/caption fixed, tour does
  not interrupt, daily streak survives past 120 days.
- Tests 96/96 (3 new regression tests).

## 2026-12-20 — Finale (wheel / keyboard pen / zen / postcard)
- Prompt wheel 🎡: twelve colourful wedges (cat astronaut, popcorn
  volcano, chai-sharing moon…); spin for a drawing idea. Same room
  + spin number = same wedge, so friends can spin along. Reduced
  motion lands instantly with no spin animation.
- Keyboard drawing ⌨️: draw with no mouse at all — arrows/WASD move
  the pen ring (Shift strides), Space puts the pen down/up, C cycles
  colour, Esc finishes. Strokes are ordinary CRDT ops through the
  same path as the mouse, so friends and offline merge see no
  difference; watch-only guests are turned away kindly.
- Zen focus 🧘: every toolbar and header melts away, leaving just
  the drawing and a slow breathing ring (4s in, 4s out; still under
  reduced motion). Esc brings the world back.
- Keepsake postcard 🖼️: the whole board framed pink-to-blue with
  your caption, room and date — postcard 1600×1000, phone wallpaper
  1080×1920, or square. Fit, never cropped or stretched; made
  on-device, board untouched. Plus a confetti cannon 🎉 (rests
  under reduced motion, sprinkle on low quality).
- Whole layer behind `?finale=0`; wheel/zen/postcard/confetti write
  zero CRDT ops. Tests 93/93; `npm run screenshot:finale` proves the
  wheel landing on its prompt with a frozen op log, a keyboard
  stroke arriving on a second client, zen hiding the chrome, the
  phone postcard downloading, confetti, and the feature flag.

## 2026-12-20 — Arcade (games / colour lab / achievements / weather)
- Blind draw 🙈: 60-second challenge where the whole board hides
  while you draw (friends still watch your strokes appear live),
  then a reveal with a score for effort + speed and a remembered
  best. One-line 〰️: draw the prompt without lifting your hand —
  one stroke is perfection, every lift costs a little.
- Colour lab 🎨: five-colour harmony palettes (analogous,
  complementary, triadic, pastel, neon, sunset) derived from a seed
  so friends can match exactly; tap a swatch to load the pen, copy
  hex codes, save palettes, and pick from the colours already on
  this board (weighted by how much ink they cover).
- Achievements 🏆: eight badges (first stroke, sketcher, marathon
  hand, rainbow board, sticker fan, wordsmith, stop-motion
  director, board builder) with progress bars; earned badges are
  remembered on the device across boards.
- Ambience weather 🌦️: snow, rain, petals, fireflies or stars
  drifting over your screen only — never saved into the drawing.
  Reduced motion gets a still sprinkle, low quality fewer flakes.
- Whole layer behind `?arcade=0`; the layer itself writes zero
  CRDT ops (your game strokes are ordinary strokes you draw).
  Tests 86/86; `npm run screenshot:arcade` proves the board really
  hides during blind draw, reveal scoring, one-line lift counting,
  palette-to-pen, badge unlock + persistence, weather particles,
  frozen op log for the layer, and the feature flag.

## 2026-12-20 — Welcome (tour / share QR / daily challenge)
- Welcome tour 🌈: first-visit 4-step card (draw, invite, play,
  offline merge), skip/back/dots, replayable from the menu; never
  shown to watch-only guests; reduced-motion safe.
- Share panel 📷: the Share button now opens draw-together and
  watch-only links with a QR code for each — the QR encoder is
  written from scratch (byte mode, ECC M, versions 1-10, all 8
  masks scored) and drawn on-device, so inviting works offline.
  Verified by decoding rendered codes with a real QR reader across
  versions 1-10 and every mask.
- Daily challenge 📅: one prompt + twist per day, derived from the
  date so everyone today shares it (no server state); mark it done
  and keep a streak 🔥.
- Whole layer behind `?welcome=0`; zero CRDT writes. Tests 76/76;
  `npm run screenshot:welcome` proves the tour walk, QR module count
  matching the encoder, watch-link toggle, daily done + streak,
  frozen op log and the feature flag.

## 2026-12-20 — Together (jam / spectator / portal / remix / haptics)
- Jam 🎸: 90-second drawing sprint with a prompt derived from
  room + minute, so friends who start together get the same prompt
  with no server state; countdown bar, final-10s pulse, finish
  confetti + score of what the jam added. Local timer only.
- Spectator 👀: watch-only mode (`?spectate=1` link too) — tools
  hidden, board input swallowed so a spectator can never draw/move/
  delete, view glides after peer cursors + newest elements
  (jumps under reduced motion), one tap to join in.
- Portal 🌀: pink/blue spinning rings (render-only, still under
  reduced motion); teleporting the selected sticker/shape commits
  one ordinary CRDT move preserving its offset — teleport again and
  it lands exactly back home.
- Remix 🌿: fork the current board into a new seeded room, link
  copied; lineage remembered locally (bounded, cycle-safe) with a
  family-tree panel that walks back to the original board.
- Haptics 📳: one buzz vocabulary (tap/place/teleport/jam finish),
  throttled draw ticks, persisted on/off toggle — off is truly off.
- Whole layer behind `?together=0`. Tests 66/66;
  `npm run screenshot:together` proves matching jam prompts on two
  clients, portal teleport convergence, spectator drawing blocked
  with a frozen op log, remix lineage/seed, haptics off, flag.

## 2026-12-20 — Playground (light / gravity / audio / pocket)
- Light painting 🌠: dark board, glowing strokes, fading long-exposure
  trails while drawing (fast = neon palette, slow = your ink;
  render-only, no trail under reduced motion, capped on low quality).
- Physics stickers 🧲: Gravity drop + Fling — stickers/sticky notes
  fall, bounce off walls/floor (floor sits above the brush dock),
  spin, settle readable and sleep. Render-only until "Keep them
  there" commits final positions as ordinary CRDT move ops; "Put
  them back" writes nothing. Deterministic sim, substepped so a
  backgrounded tab cannot stretch the drop; reduced motion settles
  instantly.
- Audio brushes 🎵 (opt-in, created on tap): height = C-major
  pentatonic pitch, speed = loudness, x = stereo pan; "Play my
  drawing" 🎶 plays strokes left-to-right as a melody with rests.
- Pocket mode 📱: one-thumb bottom bar (draw/select/colour-cycle/
  stickers/play/exit, ≥52px targets, haptics), header/toolbar/
  minimap hidden, labels dropped on very narrow screens.
- Whole layer behind `?playground=0`. Tests 59/59;
  `npm run screenshot:playground` proves trail render, gravity
  settling with a frozen op log, keep-commit convergence
  (matching fingerprints on two clients), audio notes, pocket bar
  and the feature flag.

## 2026-12-20 — Encore (ghosts / merge viz / living / magic / moods / DNA)
- Ghost collaborators 👻: past authors replayed as translucent hands
  tracing their real stroke paths from the op log (render-only, capped;
  static under reduced motion / low quality).
- Merge visualizer 🔀: remote merge batches flash the elements they
  touched, log op counts by author/type, and show a convergence
  fingerprint — same fingerprint on two screens = same board.
- Living strokes 🌊: strokes breathe ±2.2px render-only (off under
  reduced motion / `?quality=low`); magic hold ✨: press-and-hold
  still with the select tool for a spark burst + haptics.
- Mood themes 🎨 (paper/midnight/sunset/forest/neon/candy, local-only,
  persisted) and a Drawing DNA 🧬 panel (stroke distance, longest
  stroke, top colours, author shares, fingerprint, copyable card).
- Whole layer behind `?encore=0`; zero CRDT writes. Tests 53/53;
  `npm run screenshot:encore` proves two-client merge + matching
  fingerprints, render-only ghosts/living (op log unchanged), mood,
  DNA, magic hold and the feature flag.

## 2026-12-20 — WOW features (A1/D1/C1)
- A1 Time-travel branching: scrub the op log (render-only), ⑂ Branch
  forks that exact moment into a new room seeded with ordinary CRDT
  ops; link copied + opened. Unit tests: scrub-to-index == replay-to-
  index for every index; branch initial state == fork snapshot.
- D1 Auto highlight reel: one tap → ~10s 9:16 vertical WebM, frames
  sampled in interest space (adds > stroke points > tweaks) so it
  lingers on real drawing, progress bar, Drawing DNA end card,
  Web Share where supported, download fallback. No music track yet.
- C1 Telephone Pictionary: lobby (players from room presence, invite
  link, turn timer, resume after refresh), draw/guess chain in
  labelled frames, skip, reveal with loose prompt matching, confetti
  + synced reaction. Host-driven pass-and-play / shared-room turns.
- What's-new modal + menu entry; feature flag ?wow=0. Tests 46/46;
  `npm run screenshot:wow` asserts branch seeding, pictionary reveal
  and a real highlight WebM download.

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
