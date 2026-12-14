import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('privacy and demo guide dialogs have accessible names and descriptions', () => {
  assert.match(html, /<button id="privacy-button"[^>]*aria-label="Informácie o súkromí v tomto rozhovore"/);
  assert.match(html, /<dialog id="privacy-dialog"[^>]*aria-labelledby="privacy-title"/);
  assert.match(html, /<dialog id="demo-guide-dialog"[^>]*aria-labelledby="demo-guide-title"[^>]*aria-describedby="demo-guide-copy"/);
  assert.match(html, /<button id="demo-guide-close"[^>]*>Zavrieť<\/button>/);
});

test('offline messaging status and neutrality control are announced and named', () => {
  assert.match(html, /<div id="offline-status-banner"[^>]*role="status"/);
  assert.match(html, /<span id="offline-status-copy"/);
  assert.match(html, /<button id="offline-send-retry"[^>]*>Odoslať rozpísanú správu<\/button>/);
  assert.match(html, /<button id="neutrality-check-button"[^>]*aria-label="Požiadať AI mediátora o kontrolu nestrannosti"/);
});
