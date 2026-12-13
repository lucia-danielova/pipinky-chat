export const THEME_STORAGE_KEY = 'pipinky-theme-v1';

export const THEME_MODES = Object.freeze(['white', 'paper', 'dark']);

export const THEME_ACCENTS = Object.freeze([
  'rose',
  'teal',
  'indigo',
  'emerald',
  'amber',
  'slate',
]);

export const DEFAULT_THEME = Object.freeze({
  mode: 'white',
  accent: 'rose',
});

export const THEME_META_COLORS = Object.freeze({
  white: '#ffffff',
  paper: '#f6efe4',
  dark: '#151924',
});

export function normalizeTheme(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = THEME_MODES.includes(src.mode) ? src.mode : DEFAULT_THEME.mode;
  const accent = THEME_ACCENTS.includes(src.accent) ? src.accent : DEFAULT_THEME.accent;
  return { mode, accent };
}

function resolveStorage(explicit) {
  if (explicit) return explicit;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadTheme(storage) {
  const target = resolveStorage(storage);
  if (!target) return { ...DEFAULT_THEME };
  try {
    const raw = target.getItem(THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME };
    return normalizeTheme(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function saveTheme(patch = {}, storage) {
  const current = loadTheme(storage);
  const next = normalizeTheme({
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {}),
  });
  const target = resolveStorage(storage);
  if (target) {
    try {
      target.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / private-mode storage failures cleanly.
    }
  }
  return next;
}

export function applyThemeToDocument(theme, doc = globalThis.document) {
  const normalized = normalizeTheme(theme);
  if (doc?.documentElement?.dataset) {
    doc.documentElement.dataset.theme = normalized.mode;
    doc.documentElement.dataset.accent = normalized.accent;
  }
  const meta = doc?.querySelector?.('meta[name="theme-color"]');
  if (meta && typeof meta.setAttribute === 'function') {
    meta.setAttribute('content', THEME_META_COLORS[normalized.mode] || THEME_META_COLORS.white);
  }
  return normalized;
}
