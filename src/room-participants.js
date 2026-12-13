export const MAX_ROOM_PARTICIPANTS = 8;

export const INVITE_TARGET_PREFIX = 'pipinky_invite_target:';

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function buildInitialParticipantSlots(creatorName, maxSlots = MAX_ROOM_PARTICIPANTS) {
  const limit = Math.max(2, Math.min(MAX_ROOM_PARTICIPANTS, Math.floor(Number(maxSlots) || MAX_ROOM_PARTICIPANTS)));
  const cleanCreator = String(creatorName ?? '')
    .trim()
    .slice(0, 60) || 'Ja';
  const slots = [cleanCreator];
  const seen = new Set(slots);
  let candidateIndex = 2;
  while (slots.length < limit) {
    const label = `Účastník ${candidateIndex}`;
    candidateIndex += 1;
    if (!seen.has(label)) {
      slots.push(label);
      seen.add(label);
    }
  }
  return slots;
}

export function formatParticipantCount(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 1) return '1 účastník';
  if (n >= 2 && n <= 4) return `${n} účastníci`;
  return `${n} účastníkov`;
}

export function loadInviteTarget(caseId, storage) {
  const cleanId = String(caseId || '').trim();
  const target = resolveStorage(storage);
  if (!cleanId || !target) return null;
  try {
    const raw = target.getItem(`${INVITE_TARGET_PREFIX}${cleanId}`);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function markInviteSent(caseId, currentJoinedCount = 1, storage) {
  const cleanId = String(caseId || '').trim();
  const count = Math.max(1, Math.floor(Number(currentJoinedCount) || 1));
  const nextTarget = count + 1;
  if (!cleanId || nextTarget > MAX_ROOM_PARTICIPANTS) return null;
  const target = resolveStorage(storage);
  if (target) {
    try {
      target.setItem(`${INVITE_TARGET_PREFIX}${cleanId}`, String(nextTarget));
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }
  return nextTarget;
}

export function clearInviteTarget(caseId, storage) {
  const cleanId = String(caseId || '').trim();
  const target = resolveStorage(storage);
  if (!cleanId || !target) return;
  try {
    target.removeItem?.(`${INVITE_TARGET_PREFIX}${cleanId}`);
  } catch {
    // Ignore storage removal errors.
  }
}

export function computeRoomParticipantStatus({
  joinedCount = 1,
  inviteTarget = null,
  maxSlots = MAX_ROOM_PARTICIPANTS,
} = {}) {
  const limit = Math.max(2, Math.floor(Number(maxSlots) || MAX_ROOM_PARTICIPANTS));
  const count = Math.max(1, Math.floor(Number(joinedCount) || 1));
  const target = Number(inviteTarget) || 0;
  const hasPendingInvite = Boolean(target > count && count < limit);
  const invitedOrdinal = count + 1;
  const invitedTitle =
    count === 1
      ? 'Odkaz bol odoslaný — čaká sa na 2. účastníka'
      : `Odkaz bol odoslaný — čaká sa na ${invitedOrdinal}. účastníka`;
  return {
    count,
    countLabel: formatParticipantCount(count),
    hasPendingInvite,
    invitedOrdinal,
    invitedTitle,
    canInviteMore: count < limit,
  };
}

export function shouldAutoCloseShareBar({ prevCount = 1, nextCount = 1 } = {}) {
  const prev = Math.max(0, Math.floor(Number(prevCount) || 0));
  const next = Math.max(0, Math.floor(Number(nextCount) || 0));
  return next >= 2 && next > prev;
}
