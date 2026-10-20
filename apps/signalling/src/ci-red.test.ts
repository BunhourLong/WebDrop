import test from 'node:test';
import assert from 'node:assert/strict';

test('CI fails when a test fails', () => {
  assert.equal(1, 2);
});
