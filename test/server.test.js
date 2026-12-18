'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isValidOp } = require('../server');

test('isValidOp accepts well-formed ops, rejects junk', () => {
  const good = { opId: 'op:a:1', id: 'el:a:1', type: 'add', stamp: { clock: 1, actor: 'a' } };
  assert.equal(isValidOp(good, 100), true);
  assert.equal(isValidOp(null, 10), false);
  assert.equal(isValidOp({ ...good, type: 'drop-table' }, 100), false);
  assert.equal(isValidOp({ ...good, stamp: null }, 100), false);
  assert.equal(isValidOp(good, 999999), false);
});
