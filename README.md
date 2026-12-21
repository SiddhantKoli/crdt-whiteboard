<p align="center"><img src="public/logo.png" alt="CRDT Whiteboard logo — pink and blue cursors forming a heart" width="180"></p>

# CRDT Whiteboard

A collaborative whiteboard built on a **from-scratch CRDT** — no Yjs, no
Automerge. Two people draw in the same room, see each other's cursors live,
go offline, keep editing, reconnect, and every replica converges to
identical state. The server is a dumb op relay; all merge logic is in the
data type.

![Two-client offline merge, verified](screenshot.png)

## Run it

```bash
npm install
npm start          # http://localhost:4173
npm test           # convergence property tests + server integration
npm run screenshot # two-browser offline-merge verification
npm run screenshot:stickers # packs + custom upload + report/remove proof
npm run screenshot:brushes # designer brushes + dock + presenter proof
npm run screenshot:animation # stop-motion onion skin + playback + export proof
npm run screenshot:studio    # layers + kaleidoscope + reactions + time-lapse proof
npm run screenshot:wow       # time-travel branch + pictionary + highlight reel proof
npm run screenshot:encore    # ghosts + merge viz + living + magic + moods + DNA proof
npm run screenshot:arcade    # blind draw + one-line + colour lab + badges + weather proof
npm run screenshot:finale    # prompt wheel + keyboard pen + zen + postcard proof
npm run fps        # frame times on a 600-element board
node scripts/cursor-fps.js  # two-client remote-cursor smoothness
```

Open the page in two windows (add `?room=demo&name=Alice` to share a room).
Hit **Go offline**, edit on both sides, reconnect — the queued ops replay
and merge.

## How the CRDT works

- Each element (rect / ellipse / line / text / stroke) has fields
  (`x`, `y`, `text`, `color`, `deleted`, …), and **each field is an
  independent last-writer-wins register** stamped `(lamportClock, actorId)`.
  Stamps are totally ordered, so concurrent writes resolve identically
  everywhere — while concurrent edits to *different* fields both survive.
- **Deletes are tombstones**: `deleted` is just another register, so a
  delete racing a move converges instead of flip-flopping.
- **Stroke points are a grow-only set** keyed by point id; two authors
  extending one stroke offline merge by union.
- `apply(op)` is **idempotent and commutative**: any delivery order, with
  duplicates, yields the same state. That single property is what makes
  offline editing safe.
- Presence (cursors, names, colours) is ephemeral and never enters the
  CRDT — the same split Figma/Canva use. Cursor colours are assigned by
  the server per room in join order: first person hot pink `#ff0fa3`,
  second electric blue `#007dff` (the logo cursors), then a distinct
  palette. Your colour stays yours while you're in the room.

## Deploy (Render)

`render.yaml` is a Render blueprint: one Node web service serves the
static client and the WebSocket relay on the same origin (`wss://` in
production), health-checked at `/health`. In Render: **New → Blueprint**,
pick this repo, deploy. Free plan sleeps when idle (first visit after
sleep ~30–60s) and its disk is ephemeral, so room op logs reset on
restart — clients persist locally and resync on reconnect.

## Performance

Measured headless Chromium, 600 elements on board, real pointer input
(`npm run fps`): drag / pen / pan / zoom all **median 16.7ms,
p95 ≤16.8ms frame time, zero dropped frames**. Remote cursor
(`scripts/cursor-fps.js`): presence at 60Hz, velocity-predicted
interpolation, transform-only updates — receiving client holds
16.7ms median frames with zero drops and the cursor settles within
~180ms of the peer stopping. Rendering is keyed (unchanged SVG nodes
are reused), drag ops are throttled to ~30/sec with an exact final
flush, and pen points are batched.

## Keyboard

`H` pan/hand (or hold `Space`, middle-drag) · `V` select · `R` rectangle · `O` ellipse · `L` line · `A` arrow · `K` stickers ·
`P` draw (designer brushes) · `E` stroke eraser · `[`/`]` brush size · `F` frame ·
`T` text · `S` sticky · `C` comment · `Del` delete ·
arrows nudge (Shift = ×10) · `Ctrl/Cmd+D` duplicate ·
`Ctrl/Cmd+Z` / `Shift+Ctrl/Cmd+Z` undo/redo · `Ctrl/Cmd +/-` zoom ·
Shift+wheel pan · `Esc` deselect/close.

## Verified, not claimed

- Property test: 3 actors × 120 random concurrent ops × 25 seeds,
  delivered to fresh replicas in different shuffled orders with
  duplicates — canonical state identical every time.
- WOW proof (`npm run screenshot:wow`): scrubbing the op log to any
  index equals replaying to it and a branched room's initial state
  equals the fork snapshot (unit-tested); browser proof branches into a
  seeded room, plays Telephone Pictionary to the reveal, and records a
  real highlight-reel WebM download.
- Two real browser clients: Alice draws, Bob goes offline and moves her
  rectangle while she recolours it, Bob reconnects — both replicas'
  canonical serialisations are byte-identical (screenshot above is that
  exact moment, Bob's cursor included).

## Resume bullets

- Built a collaborative whiteboard on a from-scratch operation-based CRDT
  (per-field LWW registers, tombstone deletes, grow-only stroke sets) —
  no Yjs/Automerge; offline edits merge deterministically on reconnect.
- Proved convergence with randomized property tests (shuffled, duplicated
  op delivery across replicas) and a two-browser offline/reconnect
  end-to-end check asserting byte-identical replica state.
- Implemented live presence (cursors/selections) over WebSocket with a
  deliberately stateless relay server; merge correctness lives entirely
  in the data type.

## Layout

- `src/crdt.js` — the CRDT (~170 lines, runs in Node and browser)
- `server.js` — static host + WebSocket op relay + presence
- `public/` — SVG board UI, tools, offline queue
- `test/` — convergence tests · `scripts/screenshot.js` — two-client proof

## Features

**Creative studio** (2026-12-20): **Layers** — CRDT layer elements with
add/rename/duplicate/merge-down/delete, fractional-index reorder,
visibility, lock, opacity, blend modes and thumbnails; new drawing lands
on the active layer. **Symmetry studio** — mirror V/H, quad, radial
2–32 and kaleidoscope (mirror weave + rotation, movable centre, ghost
guides, rainbow copies) with every brush; each copy is an ordinary CRDT
stroke. **Reactions** — floating emoji bar + Shift+1…8, animated bursts
at your cursor, synced ephemerally to everyone. **Time-lapse** — replay
the CRDT op log with scrubber/speed and WebM export ("Replay my
drawing"). **WOW** — **Time travel ⏳** scrub + **⑂ Branch** forks any
moment into a new seeded room; **🎬 Highlight reel** auto-makes a
10-second 9:16 vertical WebM (interest-paced, Drawing DNA end card,
share sheet where supported); **📞 Telephone Pictionary** draw → guess
→ draw-the-guess chains in frames with timers and a reveal. Behind
`?wow=0` to disable. Command palette (Ctrl/Cmd+K), shortcut cheat-sheet (?),
surprise prompts + confetti, brush presets (Neon/Glow/Chalk/Sparkle/
Wash), recent + custom colours, eyedropper, copy-image, installable PWA.
**Encore** — **👻 Ghost collaborators** replay past authors' hands
from the op log; **🔀 Merge visualizer** flashes merged elements and
shows a convergence fingerprint (same fingerprint = same board);
**🌊 Living strokes** breathe render-only; **✨ Magic hold**
(press-and-hold still) bursts sparks + haptics; **🎨 Mood themes**
(paper/midnight/sunset/forest/neon/candy); **🧬 Drawing DNA** panel
with stroke distance, author shares and a copyable card. All
render-only/local-only, behind `?encore=0`, reduced-motion safe.
**Playground 🎪** — **🌠 Light painting**: the board goes dark, strokes
glow, and fast drawing leaves fading neon light trails (slow stays your
ink); **🧲 Gravity drop / Fling**: stickers and sticky notes fall,
bounce, spin and settle on your screen only — press *Keep them there*
to commit the new positions for everyone as ordinary CRDT moves, or
*Put them back* and nothing ever happened; **🎵 Audio brushes**: draw
music (height = pentatonic pitch, speed = loudness, x = stereo pan,
opt-in sound) and **🎶 Play my drawing** hears your strokes as a
left-to-right melody; **📱 Pocket mode**: a big one-thumb bar
(draw/select/colour/stickers/play) for phones, with haptics. Behind
`?playground=0`; reduced-motion and low-quality safe.
**Together 🎉** — **🎸 Jam**: a 90-second drawing sprint where friends
who start in the same minute get the same prompt (derived from the
room, no server state), with a countdown, confetti finish and a score
of what the jam added; **👀 Spectator**: a watch-only mode (share the
`?spectate=1` link) where tools hide, drawing is impossible, and the
view follows your friends' hands; **🌀 Portals**: pink/blue rings —
teleport the selected sticker or shape through as one ordinary CRDT
move everyone sees; **🌿 Remix**: fork the board into a new room and
walk the family tree back to the original; **📳 Haptics**: little
phone buzzes for taps, teleports and jam finishes, with an off switch.
Behind `?together=0`; reduced-motion safe.
**Welcome 🌈** — a 4-step **first-visit tour** (replayable from the
menu), a **Share panel 📷** with draw-together and watch-only links
plus a **QR code** for each (encoder written from scratch, drawn
on-device so it works offline), and a **daily drawing challenge 📅**
— same prompt + twist for everyone today, with a streak 🔥. Behind
`?welcome=0`; zero CRDT writes.
**Arcade 🎮** — **🙈 Blind draw**: the board hides for 60 seconds
while you draw the prompt (friends watch it appear live), then the
reveal scores your effort; **〰️ One-line**: never lift your hand;
**🎨 Colour lab**: seed-derived harmony palettes (tap to load the
pen), colours already on this board, saved palettes; **🏆
Achievements**: eight badges with progress, remembered across
boards; **🌦️ Ambience weather**: snow/rain/petals/fireflies/stars
over your screen only. Behind `?arcade=0`; the layer writes zero
CRDT ops, reduced-motion and low-quality safe.
**Finale 🎉** — **🎡 Prompt wheel**: spin twelve wedges for a drawing
idea (same room + spin = same wedge for friends); **⌨️ Keyboard
drawing**: arrows/WASD + Space draws real strokes with no mouse at
all, C cycles colour; **🧘 Zen focus**: all chrome melts away, just
the drawing and a breathing ring; **🖼️ Keepsake postcard**: the
board framed pink-to-blue with a caption, as a postcard, phone
wallpaper or square PNG; **🎉 Confetti cannon** for celebrations.
Behind `?finale=0`; wheel/zen/postcard write zero CRDT ops,
reduced-motion and low-quality safe.
See ROADMAP.md / CHANGELOG.md / DEMO.md.
![Prompt wheel landed on the unicorn wedge](screenshot-wheel.png)
![Keepsake postcard preview, framed pink-to-blue](screenshot-postcard.png)
![Colour lab: harmony palette loaded into the pen](screenshot-colourlab.png)
![Share panel with QR invite](screenshot-share.png)
![Welcome tour](screenshot-tour.png)
![Portal teleport: sticker whooshed pink to blue](screenshot-portal.png)
![Jam: 90-second prompt sprint](screenshot-jam.png)
![Light painting: neon glow strokes on a dark board](screenshot-lightpainting.png)
![Gravity drop: stickers settled, keep-or-put-back](screenshot-gravity.png)
![Encore: neon mood, ghosts, Drawing DNA](screenshot-encore.png)
![Kaleidoscope + reactions](screenshot-studio.png)

**Designer brushes** (Apple Markup style floating glass dock): pencil,
fountain pen, marker, paint brush, crayon and watercolor — each with its
own size range, opacity, pressure curve, taper and grain. Real stylus
pressure + tilt are used when present; mouse/touch pressure is simulated
from speed so strokes taper naturally. Brush, size, opacity and per-point
pressure live in the CRDT, so every replica (and offline merge) rebuilds
the identical stroke. Stroke eraser included.
**Frames + presenter**: labelled frames carry their contents when moved;
present frame-by-frame with animated viewport moves, and followers can
sync to the presenter's viewport live.
**Stop-motion animation**: frames are animation frames — onion skin
(previous/next frame ghosted), blank/duplicate frame, FPS playback
overlay, WebM video export and PNG sprite-sheet export.
Shapes, sticky notes, arrows, comment pins (with resolve + comments
panel), text;
16 built-in sticker packs (128 original transparent die-cut stickers:
Christmas, 2000s/Y2K, Scrapbook, Anime-inspired, Gaming, Retro Tech,
Space, Food, Nature, Music, School, Birthday, Halloween, Animals,
Travel, Sports) with search, drag/drop or tap-to-place, aspect-locked
resize and rotate handles; private custom packs from multiple
PNG/WebP/SVG uploads, persisted in IndexedDB and shared only when a
sticker is placed in a room; move/resize/rotate/duplicate/lock/z-order;
multi-select align; layers,
search, stats, op history; templates (flowchart, retro, design sprint, mind map);
export JSON/SVG/PNG/PDF and import;
dark mode, grid/snap, zoom/pan, click-to-jump minimap with viewport box; localStorage persistence;
room share links; server-side op-log persistence and validation.

## Custom sticker safeguards

Custom packs are **private by default** and stored only in the browser
(IndexedDB). There is no public gallery or public share link for
unreviewed uploads. Uploads are limited to 24 files per batch, 64 stickers
per pack, 20 packs, 8 MB per file, 4096px per side and 16 megapixels;
the picker shows an accept/reject report for every file. PNG/WebP/SVG
content is sniffed, active/external SVG content is rejected, and every
accepted image is rasterized locally to a bounded transparent WebP/PNG
(full image contained, never cropped) before storage or CRDT sharing.
Placed custom stickers carry a SHA-256 asset hash; the server validates
the raster type, size and hash.

Anyone in a room can report a custom sticker. Reporting removes it from
the room, blocks that image hash for future ops, stores a moderation
report, and optionally POSTs metadata (never image bytes) to
`MODERATION_WEBHOOK_URL` if that environment variable is set.
