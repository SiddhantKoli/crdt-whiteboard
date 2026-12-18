'use strict';
/* Convergence throughput: 3 actors, 5000 ops, shuffled delivery. */
const { WhiteboardCRDT } = require('../src/crdt');
const actors = ['a', 'b', 'c'].map((n) => new WhiteboardCRDT(n));
const ops = [], ids = [];
for (let i = 0; i < 5000; i++) {
  const actor = actors[i % 3];
  if (i % 5 === 0 || !ids.length) {
    const op = actor.addElement('rect', { x: i % 800, y: i % 600 });
    ids.push(op.id); ops.push(op);
  } else ops.push(actor.move(ids[i % ids.length], i % 800, i % 600));
}
const replica = new WhiteboardCRDT('replica');
const t0 = process.hrtime.bigint();
for (const op of [...ops].reverse()) replica.apply(op);
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
console.log(`${ops.length} ops applied in ${ms.toFixed(1)}ms ` +
  `(${(ops.length / (ms / 1000)).toFixed(0)} ops/sec), ` +
  `${replica.snapshot().length} elements`);
