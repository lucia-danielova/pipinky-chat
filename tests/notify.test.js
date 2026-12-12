import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldNotify } from '../src/notify.js';

const now = Date.parse('2026-01-01T12:00:30Z');

test('notifies for fresh messages from other users', () => {
  assert.equal(shouldNotify({ sender_id: 'b', created_at: '2026-01-01T12:00:25Z' }, 'a', now), true);
});

test('does not notify for own, old or malformed messages', () => {
  assert.equal(shouldNotify({ sender_id: 'a', created_at: '2026-01-01T12:00:25Z' }, 'a', now), false);
  assert.equal(shouldNotify({ sender_id: 'b', created_at: '2026-01-01T11:00:00Z' }, 'a', now), false);
  assert.equal(shouldNotify({ sender_id: 'b', created_at: 'nonsense' }, 'a', now), false);
  assert.equal(shouldNotify(null, 'a', now), false);
});
