# Sticker packs

The whiteboard ships 16 built-in packs (128 stickers): Christmas,
2000s/Y2K, Scrapbook, Anime-inspired, Gaming, Retro Tech, Space, Food,
Nature, Music, School, Birthday, Halloween, Animals, Travel and Sports.

## Provenance and licence

Every built-in sticker is original vector artwork drawn for this
repository in `scripts/generate-stickers.js`. No Pinterest or other
third-party artwork was copied, traced or hot-linked. The generated SVGs
in `public/stickers/` are covered by this repository's MIT licence.

Regenerate after editing a definition:

```bash
node scripts/generate-stickers.js
npm test
```

Each asset uses a padded 256×256 viewBox, a transparent background and a
white die-cut alpha halo, so the full subject stays visible at any size.

## Sync model

A placed built-in sticker is a normal CRDT element. Its op stores only
`stickerId`, `packId`, position, size, rotation and alt text; peers resolve
artwork from the bundled catalog. The server rejects URL/path sticker ids,
so a peer cannot make other clients fetch arbitrary remote artwork.

Custom user packs are private to the browser by default (IndexedDB).
Users can name a pack and upload multiple PNG/WebP/SVG files; the picker
reports accepted and rejected files with reasons. Limits: 20 packs, 64
stickers per pack, 24 files per batch, 8 MB per file, 4096px per side,
16 megapixels, and a bounded 512px transparent raster for sharing.
Active/external SVG content is rejected and raw SVG is never shared.

There is no public sharing path for unreviewed custom packs. A custom
sticker is shared through CRDT only when placed in a room. Reporting it
removes it from the room, blocklists its SHA-256 hash, records a
moderation report, and can notify `MODERATION_WEBHOOK_URL` with metadata
only.
