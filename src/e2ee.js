export const E2EE_PREFIX = 'e2ee:v1:';
const E2EE_STORAGE_KEY = 'pipinky_e2ee_keys_v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = String(str || '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(String(str || '').length / 4) * 4, '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getCryptoSubtle() {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('Web Crypto API nie je dostupné.');
  }
  return cryptoObj;
}

export function isValidE2eeKey(keyB64u) {
  if (typeof keyB64u !== 'string' || !keyB64u.trim()) return false;
  try {
    return fromBase64Url(keyB64u.trim()).length === KEY_BYTES;
  } catch {
    return false;
  }
}

export function generateE2eeKey() {
  const cryptoObj = getCryptoSubtle();
  const bytes = new Uint8Array(KEY_BYTES);
  cryptoObj.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function isEncryptedText(text) {
  return typeof text === 'string' && text.startsWith(E2EE_PREFIX);
}

async function importAesKey(keyB64u, usages) {
  const cryptoObj = getCryptoSubtle();
  const raw = fromBase64Url(keyB64u);
  if (raw.length !== KEY_BYTES) {
    throw new Error('Neplatný E2EE kľúč.');
  }
  return cryptoObj.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
}

export async function encryptMessageText(plaintext, keyB64u) {
  const text = String(plaintext ?? '');
  if (!keyB64u) return text;
  const cryptoObj = getCryptoSubtle();
  const key = await importAesKey(keyB64u, ['encrypt']);
  const iv = new Uint8Array(IV_BYTES);
  cryptoObj.getRandomValues(iv);
  const encoded = new TextEncoder().encode(text);
  const cipherBuffer = await cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return `${E2EE_PREFIX}${toBase64Url(iv)}:${toBase64Url(new Uint8Array(cipherBuffer))}`;
}

export async function decryptMessageText(payload, keyB64u) {
  const raw = String(payload ?? '');
  if (!isEncryptedText(raw)) {
    return { ok: true, text: raw, encrypted: false };
  }
  if (!isValidE2eeKey(keyB64u)) {
    return {
      ok: false,
      text: '🔒 Šifrovaná správa (chýba kľúč z pozývacieho odkazu)',
      encrypted: true,
    };
  }
  const rest = raw.slice(E2EE_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) {
    return {
      ok: false,
      text: '🔒 Šifrovaná správa sa nepodarila dešifrovať.',
      encrypted: true,
    };
  }
  try {
    const iv = fromBase64Url(rest.slice(0, sep));
    const cipherBytes = fromBase64Url(rest.slice(sep + 1));
    const cryptoObj = getCryptoSubtle();
    const key = await importAesKey(keyB64u, ['decrypt']);
    const plainBuffer = await cryptoObj.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return {
      ok: true,
      text: new TextDecoder().decode(plainBuffer),
      encrypted: true,
    };
  } catch {
    return {
      ok: false,
      text: '🔒 Šifrovaná správa (nesprávny kľúč)',
      encrypted: true,
    };
  }
}

function readKeysStore() {
  try {
    const raw = globalThis.localStorage?.getItem(E2EE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function loadRoomE2eeKey(caseId) {
  if (!caseId) return '';
  const map = readKeysStore();
  const candidate = map[String(caseId)];
  return isValidE2eeKey(candidate) ? String(candidate) : '';
}

export function saveRoomE2eeKey(caseId, keyB64u) {
  if (!caseId || !isValidE2eeKey(keyB64u)) return;
  try {
    const map = readKeysStore();
    map[String(caseId)] = String(keyB64u).trim();
    globalThis.localStorage?.setItem(E2EE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or restricted context errors.
  }
}
