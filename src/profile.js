import { getAvatarInitials, getAvatarVariant } from './chat-list-format.js';

export const PROFILE_STORAGE_KEY = 'pipinky_profile';

export const PROFILE_AVATAR_MODES = Object.freeze([
  'auto',
  'custom',
  'initials',
  '✨',
  '🌸',
  '🌿',
  '🕊️',
  '💜',
  '☀️',
]);

export const DEFAULT_PROFILE = Object.freeze({
  displayName: '',
  statusText: '',
  avatarColor: null,
  avatarMode: 'auto',
  customPhoto: '',
  soundEnabled: true,
});

export function profileStorageKey(userId = '') {
  const cleanId = String(userId || '').trim();
  return cleanId ? `${PROFILE_STORAGE_KEY}:${cleanId}` : PROFILE_STORAGE_KEY;
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function normalizeProfile(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const displayName = String(src.displayName ?? '')
    .trim()
    .slice(0, 40);
  const statusText = String(src.statusText ?? '')
    .trim()
    .slice(0, 80);

  let avatarColor = null;
  if (src.avatarColor !== null && src.avatarColor !== undefined && src.avatarColor !== '') {
    const parsedColor = Number(src.avatarColor);
    if (Number.isInteger(parsedColor)) {
      avatarColor = ((parsedColor % 6) + 6) % 6;
    }
  }

  const rawPhoto = typeof src.customPhoto === 'string' ? src.customPhoto.trim() : '';
  const customPhoto = rawPhoto.startsWith('data:image/') && rawPhoto.length <= 180_000 ? rawPhoto : '';

  let avatarMode = PROFILE_AVATAR_MODES.includes(src.avatarMode) ? src.avatarMode : 'auto';
  if (avatarMode === 'custom' && !customPhoto) {
    avatarMode = 'auto';
  }

  const soundEnabled = src.soundEnabled === undefined ? true : Boolean(src.soundEnabled);
  return {
    displayName,
    statusText,
    avatarColor,
    avatarMode,
    customPhoto,
    soundEnabled,
  };
}

export function loadProfile(userId = '', storage) {
  const target = resolveStorage(storage);
  if (!target) return { ...DEFAULT_PROFILE };
  try {
    const raw = target.getItem(profileStorageKey(userId));
    if (!raw) return { ...DEFAULT_PROFILE };
    return normalizeProfile(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveProfile(patch = {}, userId = '', storage) {
  const current = loadProfile(userId, storage);
  const next = normalizeProfile({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  const target = resolveStorage(storage);
  if (target) {
    try {
      target.setItem(profileStorageKey(userId), JSON.stringify(next));
    } catch {
      // Ignore quota / private-mode storage errors cleanly.
    }
  }
  return next;
}

export function resolveProfileDisplay(user, profileInput) {
  const profile = normalizeProfile(profileInput);
  const accountName = String(
    user?.user_metadata?.display_name || user?.email?.split('@')[0] || '',
  ).trim();
  const displayName = profile.displayName || accountName || 'Účastník';
  const email = String(user?.email || '').trim();
  const avatarColor =
    profile.avatarColor !== null
      ? profile.avatarColor
      : getAvatarVariant(user?.id || user?.email || displayName);
  const googlePhoto = String(user?.user_metadata?.avatar_url || '').trim();

  let usePhoto = false;
  let photoUrl = '';
  if (profile.avatarMode === 'custom' && profile.customPhoto) {
    usePhoto = true;
    photoUrl = profile.customPhoto;
  } else if (profile.avatarMode === 'auto' && googlePhoto) {
    usePhoto = true;
    photoUrl = googlePhoto;
  }

  const isEmoji =
    PROFILE_AVATAR_MODES.includes(profile.avatarMode) &&
    profile.avatarMode !== 'auto' &&
    profile.avatarMode !== 'custom' &&
    profile.avatarMode !== 'initials';
  const initials = getAvatarInitials(displayName);
  const label = isEmoji ? profile.avatarMode : initials;

  return {
    displayName,
    email,
    statusText: profile.statusText,
    avatarColor,
    avatarMode: profile.avatarMode,
    hasCustomPhoto: Boolean(profile.customPhoto),
    hasGooglePhoto: Boolean(googlePhoto),
    photoUrl,
    usePhoto,
    label,
    initials,
    soundEnabled: profile.soundEnabled,
  };
}
