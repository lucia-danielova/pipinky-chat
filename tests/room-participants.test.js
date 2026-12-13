import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ROOM_PARTICIPANTS,
  buildInitialParticipantSlots,
  clearInviteTarget,
  computeRoomParticipantStatus,
  formatParticipantCount,
  loadInviteTarget,
  markInviteSent,
  shouldAutoCloseShareBar,
} from '../src/room-participants.js';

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

test('buildInitialParticipantSlots creates 8 unique slots and avoids creator name collisions', () => {
  const slots = buildInitialParticipantSlots('Lucia');
  assert.equal(slots.length, MAX_ROOM_PARTICIPANTS);
  assert.equal(slots[0], 'Lucia');
  assert.equal(slots[1], 'Účastník 2');
  assert.equal(slots[7], 'Účastník 8');
  assert.equal(new Set(slots).size, MAX_ROOM_PARTICIPANTS);

  const collisionSlots = buildInitialParticipantSlots('Účastník 2');
  assert.equal(collisionSlots.length, MAX_ROOM_PARTICIPANTS);
  assert.equal(collisionSlots[0], 'Účastník 2');
  assert.equal(collisionSlots[1], 'Účastník 3');
  assert.equal(new Set(collisionSlots).size, MAX_ROOM_PARTICIPANTS);
});

test('formatParticipantCount formats Slovak singular and plural forms', () => {
  assert.equal(formatParticipantCount(1), '1 účastník');
  assert.equal(formatParticipantCount(2), '2 účastníci');
  assert.equal(formatParticipantCount(4), '4 účastníci');
  assert.equal(formatParticipantCount(5), '5 účastníkov');
  assert.equal(formatParticipantCount(8), '8 účastníkov');
});

test('invite lifecycle tracks 1st -> 2nd -> 3rd participant and caps at 8', () => {
  const storage = createMemoryStorage();
  const caseId = 'case-123';

  // Created: 1 participant, no invite sent yet
  let status = computeRoomParticipantStatus({
    joinedCount: 1,
    inviteTarget: loadInviteTarget(caseId, storage),
  });
  assert.equal(status.countLabel, '1 účastník');
  assert.equal(status.hasPendingInvite, false);
  assert.equal(status.canInviteMore, true);

  // Share link for 2nd participant
  const target2 = markInviteSent(caseId, 1, storage);
  assert.equal(target2, 2);
  status = computeRoomParticipantStatus({
    joinedCount: 1,
    inviteTarget: loadInviteTarget(caseId, storage),
  });
  assert.equal(status.countLabel, '1 účastník');
  assert.equal(status.hasPendingInvite, true);
  assert.equal(status.invitedOrdinal, 2);

  // 2nd participant joins -> clear pending invite when count >= target
  if (2 >= loadInviteTarget(caseId, storage)) {
    clearInviteTarget(caseId, storage);
  }
  status = computeRoomParticipantStatus({
    joinedCount: 2,
    inviteTarget: loadInviteTarget(caseId, storage),
  });
  assert.equal(status.countLabel, '2 účastníci');
  assert.equal(status.hasPendingInvite, false);
  assert.equal(status.canInviteMore, true);

  // Share link for 3rd participant
  const target3 = markInviteSent(caseId, 2, storage);
  assert.equal(target3, 3);
  status = computeRoomParticipantStatus({
    joinedCount: 2,
    inviteTarget: loadInviteTarget(caseId, storage),
  });
  assert.equal(status.countLabel, '2 účastníci');
  assert.equal(status.hasPendingInvite, true);
  assert.equal(status.invitedOrdinal, 3);

  // 3rd participant joins
  clearInviteTarget(caseId, storage);
  status = computeRoomParticipantStatus({
    joinedCount: 3,
    inviteTarget: loadInviteTarget(caseId, storage),
  });
  assert.equal(status.countLabel, '3 účastníci');
  assert.equal(status.hasPendingInvite, false);

  // At max 8 participants
  assert.equal(markInviteSent(caseId, 8, storage), null);
  const fullStatus = computeRoomParticipantStatus({ joinedCount: 8, inviteTarget: 9 });
  assert.equal(fullStatus.countLabel, '8 účastníkov');
  assert.equal(fullStatus.hasPendingInvite, false);
  assert.equal(fullStatus.canInviteMore, false);
});

test('shouldAutoCloseShareBar triggers when 2nd or subsequent participant joins', () => {
  assert.equal(shouldAutoCloseShareBar({ prevCount: 1, nextCount: 1 }), false);
  assert.equal(shouldAutoCloseShareBar({ prevCount: 1, nextCount: 2 }), true);
  assert.equal(shouldAutoCloseShareBar({ prevCount: 2, nextCount: 2 }), false);
  assert.equal(shouldAutoCloseShareBar({ prevCount: 2, nextCount: 3 }), true);
});
