# Architecture

```
browser A ──ops──┐                ┌──ops── browser B
  CRDT replica   │  WebSocket     │   CRDT replica
  offline queue  ├─ relay server ─┤   offline queue
  presence       │  op log/room   │   presence
                 └─ .data/*.json ─┘
```

The server never merges. It appends ops to a per-room log, relays them,
and replays the log to joiners. Correctness (convergence) is a property
of `src/crdt.js`, proven by property tests, so the relay can stay dumb
and replaceable.

## Rendering & presence pipeline

- Keyed SVG rendering: unchanged elements keep their DOM node; only
  changed/new elements rebuild. Renders coalesce into one rAF.
- Dragging broadcasts throttled ops (~30/sec) with an exact final
  flush on pointer-up; local feedback is never throttled.
- Presence is sent at up to 60Hz and rendered by velocity-predicted
  interpolation with transform-only updates, so remote cursors stay
  smooth through network jitter without touching layout.
- Server hardening: deep op validation, per-client op/presence rate
  limits, sanitised peer identity, security headers, atomic debounced
  op-log persistence. Deploy: `render.yaml` (single Node service,
  static + WebSocket same origin).
