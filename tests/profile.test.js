import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROFILE,
  PROFILE_AVATAR_MODES,
  loadProfile,
  normalizeProfile,
  profileStorageKey,
  resolveProfileDisplay,
  saveProfile,
} from '../src/profile.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('normalizeProfile sanitizes invalid or out-of-range fields safely', () => {
  const normalized = normalizeProfile({
    displayName: '   Lucia   ',
    statusText: '  Všetko v pokoji  ',
    avatarColor: -1,
    avatarMode: 'not-valid',
    customPhoto: 'https://evil.example/logo.png',
    soundEnabled: false,
  });
  assert.deepEqual(normalized, {
    displayName: 'Lucia',
    statusText: 'Všetko v pokoji',
    avatarColor: 5,
    avatarMode: 'auto',
    customPhoto: '',
    soundEnabled: false,
  });
  assert.ok(PROFILE_AVATAR_MODES.includes('auto'));
  assert.ok(PROFILE_AVATAR_MODES.includes('custom'));
  assert.ok(PROFILE_AVATAR_MODES.includes('initials'));

  const withValidPhoto = normalizeProfile({
    customPhoto: 'data:image/jpeg;base64,/9j/4AAQ',
    avatarMode: 'custom',
  });
  assert.equal(withValidPhoto.customPhoto, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(withValidPhoto.avatarMode, 'custom');
  assert.equal(withValidPhoto.avatarColor, null);
});

test('loadProfile and saveProfile isolate profile storage per userId', () => {
  const storage = createMemoryStorage();
  assert.equal(profileStorageKey('user-a'), 'pipinky_profile:user-a');
  assert.deepEqual(loadProfile('user-a', storage), DEFAULT_PROFILE);

  saveProfile({ displayName: 'Lucia', avatarColor: 3, soundEnabled: false }, 'user-a', storage);
  saveProfile({ displayName: 'Peter', avatarMode: '🌿' }, 'user-b', storage);

  const profileA = loadProfile('user-a', storage);
  const profileB = loadProfile('user-b', storage);
  assert.equal(profileA.displayName, 'Lucia');
  assert.equal(profileA.avatarColor, 3);
  assert.equal(profileA.soundEnabled, false);
  assert.equal(profileB.displayName, 'Peter');
  assert.equal(profileB.avatarMode, '🌿');
  assert.equal(profileB.soundEnabled, true);
  assert.equal(profileB.avatarColor, null);
});

test('resolveProfileDisplay handles Google photo, custom uploaded logo, emoji, and user initials', () => {
  const userWithPhoto = {
    id: 'uid-lucia',
    email: 'lucia@example.com',
    user_metadata: {
      display_name: 'Lucia Danielová',
      avatar_url: 'https://example.com/photo.jpg',
    },
  };
  const autoDisplay = resolveProfileDisplay(userWithPhoto, DEFAULT_PROFILE);
  assert.equal(autoDisplay.usePhoto, true);
  assert.equal(autoDisplay.photoUrl, 'https://example.com/photo.jpg');
  assert.equal(autoDisplay.displayName, 'Lucia Danielová');
  assert.equal(autoDisplay.initials, 'LD');
  assert.ok(autoDisplay.avatarColor >= 0 && autoDisplay.avatarColor <= 5);

  const customLogoDisplay = resolveProfileDisplay(userWithPhoto, {
    avatarMode: 'custom',
    customPhoto: 'data:image/jpeg;base64,/9j/4AAQ',
  });
  assert.equal(customLogoDisplay.usePhoto, true);
  assert.equal(customLogoDisplay.photoUrl, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(customLogoDisplay.hasCustomPhoto, true);

  const emojiDisplay = resolveProfileDisplay(userWithPhoto, {
    displayName: 'Lucka',
    avatarMode: '🌸',
    avatarColor: 2,
  });
  assert.equal(emojiDisplay.usePhoto, false);
  assert.equal(emojiDisplay.photoUrl, '');
  assert.equal(emojiDisplay.label, '🌸');
  assert.equal(emojiDisplay.displayName, 'Lucka');
  assert.equal(emojiDisplay.avatarColor, 2);

  const noPhotoInitials = resolveProfileDisplay({ id: 'uid-peter', email: 'peter@example.com' }, DEFAULT_PROFILE);
  assert.equal(noPhotoInitials.usePhoto, false);
  assert.equal(noPhotoInitials.label, 'PE');
  assert.equal(noPhotoInitials.displayName, 'peter');
  assert.ok(noPhotoInitials.avatarColor >= 0 && noPhotoInitials.avatarColor <= 5);
});
