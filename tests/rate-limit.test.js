import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cooldownFor, createRateLimiter } from '../server-lib/rate-limit.js';

test('cooldown depends on action', () => {
  assert.equal(cooldownFor('private_coach'), 4000);
  assert.equal(cooldownFor('analyze_transcript'), 6000);
  assert.equal(cooldownFor('push_notify'), 1500);
  assert.equal(cooldownFor('mediate'), 10000);
});

test('blocks repeated requests until cooldown passes', () => {
  let t = 1_000_000;
  const limiter = createRateLimiter(() => t);
  assert.equal(limiter.check('u1', 'mediate').allowed, true);
  limiter.mark('u1', 'mediate');
  t += 3000;
  const blocked = limiter.check('u1', 'mediate');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 7);
  t += 7000;
  assert.equal(limiter.check('u1', 'mediate').allowed, true);
});

test('users and actions are limited independently, release resets', () => {
  const limiter = createRateLimiter(() => 5_000_000);
  limiter.mark('u1', 'mediate');
  assert.equal(limiter.check('u2', 'mediate').allowed, true);
  assert.equal(limiter.check('u1', 'private_coach').allowed, true);
  limiter.release('u1', 'mediate');
  assert.equal(limiter.check('u1', 'mediate').allowed, true);
});