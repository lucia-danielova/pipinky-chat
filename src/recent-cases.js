export const LEGACY_RECENT_CASES_KEY = 'mediation-recent-cases-v1';

export const RECENT_CASES_PREFIX = 'mediation-recent-cases-v2:';

function resolveStorage(storage) {
  if (
    storage &&
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function'
  ) {
    return storage;
  }
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function recentCasesStorageKey(userId = '') {
  const cleanId = String(userId || '').trim();
  return cleanId ? `${RECENT_CASES_PREFIX}${cleanId}` : '';
}

export function normalizeRecentCaseItem(item, userId = '') {
  const cleanId = String(userId || '').trim();
  if (!cleanId || !item || typeof item !== 'object') return null;
  if (typeof item.id !== 'string' || !item.id || typeof item.case_code !== 'string' || !item.case_code) {
    return null;
  }
  if (typeof item.ownerUid === 'string' && item.ownerUid.trim() && item.ownerUid.trim() !== cleanId) {
    return null;
  }
  return {
    id: item.id,
    case_code: item.case_code,
    title: typeof item.title === 'string' ? item.title : 'Súkromný rozhovor',
    participantName: typeof item.participantName === 'string' ? item.participantName : '',
    ...(typeof item.password === 'string' && item.password ? { password: item.password } : {}),
    ...(typeof item.lastMessage === 'string' && item.lastMessage ? { lastMessage: item.lastMessage } : {}),
    updatedAt: Number(item.updatedAt) || Date.now(),
    ownerUid: cleanId,
  };
}

export function loadRecentCasesForUser(userId = '', storage) {
  const key = recentCasesStorageKey(userId);
  const target = resolveStorage(storage);
  if (!key || !target) return [];
  try {
    const raw = target.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeRecentCaseItem(item, userId))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function saveRecentCasesForUser(userId = '', items = [], storage) {
  const key = recentCasesStorageKey(userId);
  const target = resolveStorage(storage);
  if (!key || !target || !Array.isArray(items)) return [];
  const normalized = items
    .map((item) => normalizeRecentCaseItem(item, userId))
    .filter(Boolean)
    .slice(0, 30);
  try {
    target.setItem(key, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
  return normalized;
}

export function clearRecentCasesForUser(userId = '', storage) {
  const key = recentCasesStorageKey(userId);
  const target = resolveStorage(storage);
  if (!key || !target) return;
  try {
    target.removeItem?.(key);
  } catch {
    // Ignore storage removal errors.
  }
}

export function readLegacyRecentCases(storage) {
  const target = resolveStorage(storage);
  if (!target) return [];
  try {
    const raw = target.getItem(LEGACY_RECENT_CASES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item && typeof item.id === 'string' && typeof item.case_code === 'string')
      : [];
  } catch {
    return [];
  }
}

export function clearLegacyRecentCases(storage) {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.removeItem?.(LEGACY_RECENT_CASES_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}

export function canRestoreSessionCase(saved, currentUserId = '') {
  const cleanId = String(currentUserId || '').trim();
  if (!cleanId || !saved || typeof saved !== 'object') return false;
  if (typeof saved.id !== 'string' || !saved.id) return false;
  return typeof saved.ownerUid === 'string' && saved.ownerUid.trim() === cleanId;
}
