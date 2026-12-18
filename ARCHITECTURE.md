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
