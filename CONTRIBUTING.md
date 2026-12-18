# Contributing

```bash
npm install
npm test        # convergence property tests must stay green
npm start       # http://localhost:4173
```

Rules: no CRDT libraries (that is the point of the project), every
change keeps `apply()` idempotent and commutative, and new element
kinds need a render path plus a convergence test.
