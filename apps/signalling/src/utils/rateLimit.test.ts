import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from './rateLimit.js';

test('allows `limit` hits per window, per key', () => {
  const limiter = createRateLimiter(3, 1000);
  for (let i = 0; i < 3; i++) assert.equal(limiter.take('a', 0), true);
  assert.equal(limiter.take('a', 10), false);
  assert.equal(limiter.take('b', 10), true); // other keys are separate
});

test('the window slides: old hits stop counting', () => {
  const limiter = createRateLimiter(2, 1000);
  assert.equal(limiter.take('a', 0), true);
  assert.equal(limiter.take('a', 500), true);
  assert.equal(limiter.take('a', 999), false);
  assert.equal(limiter.take('a', 1000), true); // the hit at 0 left the window
  assert.equal(limiter.take('a', 1001), false); // 500 and 1000 still count
});

test('refused hits are not recorded; forget resets a key', () => {
  const limiter = createRateLimiter(1, 1000);
  assert.equal(limiter.take('a', 0), true);
  for (let t = 1; t < 1000; t += 100) assert.equal(limiter.take('a', t), false);
  assert.equal(limiter.take('a', 1000), true); // spamming didn't extend it

  limiter.forget('a');
  assert.equal(limiter.take('a', 1001), true);
});
