import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_RECENT_CASES_KEY,
  canRestoreSessionCase,
  clearLegacyRecentCases,
  clearRecentCasesForUser,
  loadRecentCasesForUser,
  normalizeRecentCaseItem,
  readLegacyRecentCases,
  recentCasesStorageKey,
  saveRecentCasesForUser,
} from '../src/recent-cases.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test('isolates recent chat lists strictly per signed-in userId', () => {
  const storage = createMemoryStorage();
  const sampleA = [
    { id: 'case-1', case_code: 'MED-111111', title: 'Osobný rozhovor', participantName: 'Lucia', updatedAt: 1000 },
  ];

  saveRecentCasesForUser('user-a', sampleA, storage);
  assert.equal(loadRecentCasesForUser('', storage).length, 0);
  assert.equal(loadRecentCasesForUser(null, storage).length, 0);
  assert.equal(loadRecentCasesForUser('user-b', storage).length, 0);

  const loadedA = loadRecentCasesForUser('user-a', storage);
  assert.equal(loadedA.length, 1);
  assert.equal(loadedA[0].ownerUid, 'user-a');
  assert.equal(loadedA[0].case_code, 'MED-111111');

  clearRecentCasesForUser('user-a', storage);
  assert.equal(loadRecentCasesForUser('user-a', storage).length, 0);
});

test('rejects tampered items belonging to another ownerUid', () => {
  const storage = createMemoryStorage();
  storage.setItem(
    recentCasesStorageKey('user-b'),
    JSON.stringify([
      { id: 'case-stolen', case_code: 'MED-222222', title: 'Cudzí chat', ownerUid: 'user-a' },
      { id: 'case-own', case_code: 'MED-333333', title: 'Vlastný chat', ownerUid: 'user-b' },
    ]),
  );

  const loadedB = loadRecentCasesForUser('user-b', storage);
  assert.equal(loadedB.length, 1);
  assert.equal(loadedB[0].id, 'case-own');
  assert.equal(normalizeRecentCaseItem({ id: 'x', case_code: 'MED-000000', ownerUid: 'user-a' }, 'user-b'), null);
});

test('canRestoreSessionCase requires matching ownerUid and signed-in user', () => {
  assert.equal(canRestoreSessionCase({ id: 'case-1', ownerUid: 'user-a' }, 'user-a'), true);
  assert.equal(canRestoreSessionCase({ id: 'case-1', ownerUid: 'user-a' }, 'user-b'), false);
  assert.equal(canRestoreSessionCase({ id: 'case-1' }, 'user-a'), false);
  assert.equal(canRestoreSessionCase({ id: 'case-1', ownerUid: 'user-a' }, ''), false);
});

test('readLegacyRecentCases and clearLegacyRecentCases manage legacy cache cleanly', () => {
  const storage = createMemoryStorage();
  storage.setItem(
    LEGACY_RECENT_CASES_KEY,
    JSON.stringify([{ id: 'legacy-1', case_code: 'MED-AAAAAA', title: 'Starý chat' }]),
  );
  const legacy = readLegacyRecentCases(storage);
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].id, 'legacy-1');

  clearLegacyRecentCases(storage);
  assert.deepEqual(readLegacyRecentCases(storage), []);
});
