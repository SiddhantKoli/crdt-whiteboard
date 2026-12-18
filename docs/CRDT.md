# CRDT design notes

## Why per-field LWW registers

Whole-element LWW loses concurrent edits: Alice moves a rect while Bob
recolours it, one write wins, the other vanishes. Per-field registers
keep both, and only true same-field conflicts pick a deterministic
winner via `(lamportClock, actorId)` total order.

## Why tombstones

Deleting by removal breaks convergence when a concurrent move arrives
after the delete on one replica but before it on another. A tombstone
register makes delete just another field write.

## Why strokes are grow-only sets

A stroke is naturally append-only. Keying points by id makes merge a
set union — no ordering conflicts, duplicates harmless. Render order
comes from each point's `seq`.

## What is NOT in the CRDT

Presence (cursors, selections, reactions) is ephemeral awareness data,
relayed but never persisted or merged. Mixing it into the document
would bloat the op log with mouse moves.
