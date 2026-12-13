import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME,
  THEME_META_COLORS,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  loadTheme,
  normalizeTheme,
  saveTheme,
} from '../src/theme.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
  };
}

test('normalizeTheme falls back safely on invalid or partial inputs', () => {
  assert.deepEqual(normalizeTheme(null), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme({ mode: 'neon', accent: 'unknown' }), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme({ mode: 'paper', accent: 'teal' }), { mode: 'paper', accent: 'teal' });
  assert.deepEqual(normalizeTheme({ mode: 'dark' }), { mode: 'dark', accent: 'rose' });
});

test('loadTheme and saveTheme persist and merge partial patches safely', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadTheme(storage), DEFAULT_THEME);

  const afterMode = saveTheme({ mode: 'dark' }, storage);
  assert.deepEqual(afterMode, { mode: 'dark', accent: 'rose' });

  const afterAccent = saveTheme({ accent: 'teal' }, storage);
  assert.deepEqual(afterAccent, { mode: 'dark', accent: 'teal' });
  assert.deepEqual(loadTheme(storage), { mode: 'dark', accent: 'teal' });

  storage.setItem(THEME_STORAGE_KEY, '{broken-json');
  assert.deepEqual(loadTheme(storage), DEFAULT_THEME);
});

test('applyThemeToDocument updates dataset attributes and meta theme-color', () => {
  let metaContent = '';
  const mockDoc = {
    documentElement: { dataset: {} },
    querySelector: (selector) =>
      selector === 'meta[name="theme-color"]'
        ? { setAttribute: (name, value) => { if (name === 'content') metaContent = value; } }
        : null,
  };

  for (const mode of ['white', 'paper', 'dark']) {
    const applied = applyThemeToDocument({ mode, accent: 'indigo' }, mockDoc);
    assert.deepEqual(applied, { mode, accent: 'indigo' });
    assert.equal(mockDoc.documentElement.dataset.theme, mode);
    assert.equal(mockDoc.documentElement.dataset.accent, 'indigo');
    assert.equal(metaContent, THEME_META_COLORS[mode]);
  }
});
