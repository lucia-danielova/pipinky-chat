import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBlindSyncPrompt,
  computeTtlIso,
  hashInviteToken,
  isInviteTokenValid,
  parseBlindSynthesis,
} from '../server-lib/case-security.js';

test('hashInviteToken and isInviteTokenValid enforce single-use and 24h expiry', () => {
  const h1 = hashInviteToken('abc123');
  const h2 = hashInviteToken('abc123');
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);

  const now = Date.UTC(2026, 11, 14, 5, 0, 0);
  const validRec = {
    caseId: 'case-1',
    caseCode: 'MED-AABBCC',
    usedByUid: '',
    expiresAtMs: now + 3600_000,
  };
  assert.equal(isInviteTokenValid(validRec, now), true);
  assert.equal(isInviteTokenValid({ ...validRec, usedByUid: 'user-2' }, now), false);
  assert.equal(isInviteTokenValid({ ...validRec, expiresAtMs: now - 1000 }, now), false);
});

test('computeTtlIso adds expected days and parseBlindSynthesis handles JSON & fallbacks', () => {
  const base = Date.UTC(2026, 0, 1, 0, 0, 0);
  assert.equal(computeTtlIso(14, base), new Date(base + 14 * 86_400_000).toISOString());

  const prompt = buildBlindSyncPrompt('Víkend', [
    { senderName: 'Lucia', text: 'Potrebujem plán vopred.' },
    { senderName: 'Peter', text: 'Potrebujem trošku voľnosti.' },
  ]);
  assert.ok(prompt.includes('Víkend'));
  assert.ok(prompt.includes('Potrebujem plán vopred.'));

  const parsed = parseBlindSynthesis(
    JSON.stringify({
      shared_ground: 'Obaja chceme pokojný víkend.',
      core_difference: 'Plánovanie vs flexibilita.',
      first_compromise: 'Dohodneme sa vo štvrtok o 19:00.',
      summary: 'Máte dobrý základ.',
    }),
  );
  assert.equal(parsed.shared_ground, 'Obaja chceme pokojný víkend.');
  assert.equal(parsed.first_compromise, 'Dohodneme sa vo štvrtok o 19:00.');

  const fallback = parseBlindSynthesis('not-json');
  assert.ok(fallback.shared_ground.length > 10);
  assert.ok(fallback.first_compromise.length > 10);
});
