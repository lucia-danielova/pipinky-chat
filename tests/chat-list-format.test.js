import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatChatTime,
  getAvatarInitials,
  getAvatarVariant,
  summarizeLastMessage,
} from '../src/chat-list-format.js';

test('formatChatTime formats same day, yesterday, and older dates cleanly', () => {
  const now = new Date(2026, 11, 13, 15, 30, 0).getTime();
  const sameDay = new Date(2026, 11, 13, 9, 5, 0).getTime();
  const yesterday = new Date(2026, 11, 12, 22, 10, 0).getTime();
  const older = new Date(2026, 11, 1, 11, 0, 0).getTime();

  assert.equal(formatChatTime(sameDay, now), '09:05');
  assert.equal(formatChatTime(yesterday, now), 'Včera');
  assert.equal(formatChatTime(older, now), '1. 12.');
  assert.equal(formatChatTime(0, now), '');
  assert.equal(formatChatTime('bad', now), '');
});

test('getAvatarInitials handles multi-word, single-word, diacritics, and empty input', () => {
  assert.equal(getAvatarInitials('Spoločná domácnosť'), 'SD');
  assert.equal(getAvatarInitials('Rodina'), 'RO');
  assert.equal(getAvatarInitials('Čas na dohodu'), 'ČN');
  assert.equal(getAvatarInitials('A'), 'A');
  assert.equal(getAvatarInitials('   '), 'MP');
});

test('getAvatarVariant returns deterministic index in 0..5', () => {
  const v1 = getAvatarVariant('MED-123456');
  const v2 = getAvatarVariant('MED-123456');
  assert.equal(v1, v2);
  assert.ok(v1 >= 0 && v1 <= 5);
});

test('summarizeLastMessage formats text, truncation, mediator, and stickers', () => {
  assert.equal(
    summarizeLastMessage({ sender_name: 'Lucia', message: 'Ahoj,\nako sa máš?' }),
    'Lucia: Ahoj, ako sa máš?',
  );
  assert.equal(
    summarizeLastMessage({ sender_name: 'AI', message: 'Pokojný návrh', is_mediator: true }),
    'AI Mediátor: Pokojný návrh',
  );
  assert.equal(
    summarizeLastMessage({ sender_name: 'Boris', message: '[sticker:royal_psst_sukromne]' }),
    'Boris: Poslal(a) nálepku',
  );
  const longText = 'x'.repeat(120);
  const summarized = summarizeLastMessage({ sender_name: 'Anna', message: longText });
  assert.equal(Array.from(summarized).length, 76);
  assert.ok(summarized.endsWith('…'));
});
