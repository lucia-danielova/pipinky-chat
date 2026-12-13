import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSupabaseClient } from '../src/local-supabase.js';
import {
  MAX_ATTACHMENT_DATA_URL_LENGTH,
  dataUrlToBlob,
  encodeAttachmentLabel,
  formatFileSize,
  isAllowedDocumentFile,
  isDefaultAttachmentLabel,
  parseAttachmentMessage,
  sanitizeAttachmentStructuredData,
  sanitizeFileName,
} from '../src/attachments.js';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0XQAAAAASUVORK5CYII=';
const SAMPLE_PDF_DATA_URL =
  'data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PAo+PgplbmRvYmoKdHJhaWxlcgo8PAo+Pg==';

test('sanitizeFileName, formatFileSize, encodeAttachmentLabel and isAllowedDocumentFile behave safely', () => {
  assert.equal(sanitizeFileName('../../evil<script>.pdf'), '....evilscript.pdf');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(15_360), '15 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');

  assert.equal(encodeAttachmentLabel({ kind: 'image' }), '🖼️ Obrázok');
  assert.equal(encodeAttachmentLabel({ kind: 'file', fileName: 'zmluva.pdf' }), '📄 zmluva.pdf');
  assert.equal(
    isDefaultAttachmentLabel('🖼️ Obrázok', { kind: 'image', file_name: 'shot.png' }),
    true,
  );
  assert.equal(
    isDefaultAttachmentLabel('Pozri túto dohodu', { kind: 'file', file_name: 'dohoda.pdf' }),
    false,
  );

  assert.equal(isAllowedDocumentFile('dohoda.pdf', 'application/pdf'), true);
  assert.equal(isAllowedDocumentFile('poznamky.docx', ''), true);
  assert.equal(isAllowedDocumentFile('skript.html', 'text/html'), false);
  assert.equal(isAllowedDocumentFile('ikona.svg', 'image/svg+xml'), false);
  assert.equal(isAllowedDocumentFile('program.exe', 'application/octet-stream'), false);
});

test('sanitizeAttachmentStructuredData accepts safe images/docs and rejects dangerous or oversized payloads', () => {
  const validImg = sanitizeAttachmentStructuredData({
    kind: 'image',
    data_url: SAMPLE_PNG_DATA_URL,
    file_name: 'screenshot.png',
    width: 800,
    height: 600,
    size_bytes: 2048,
  });
  assert.equal(validImg.kind, 'image');
  assert.equal(validImg.mime_type, 'image/png');
  assert.equal(validImg.width, 800);
  assert.deepEqual(parseAttachmentMessage({ structured_data: validImg }), validImg);

  const validDoc = sanitizeAttachmentStructuredData({
    kind: 'file',
    data_url: SAMPLE_PDF_DATA_URL,
    file_name: 'rozpis.pdf',
    size_bytes: 1200,
  });
  assert.equal(validDoc.kind, 'file');
  assert.equal(validDoc.mime_type, 'application/pdf');
  assert.equal(dataUrlToBlob(SAMPLE_PDF_DATA_URL).type, 'application/pdf');

  // Reject SVG, HTML, URLs, and oversized data URLs
  assert.equal(
    sanitizeAttachmentStructuredData({
      kind: 'image',
      data_url: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      file_name: 'xss.svg',
    }),
    null,
  );
  assert.equal(
    sanitizeAttachmentStructuredData({
      kind: 'file',
      data_url: 'data:text/html;base64,PGh0bWw+PHNjcmlwdD48L3NjcmlwdD48L2h0bWw+',
      file_name: 'page.html',
    }),
    null,
  );
  assert.equal(
    sanitizeAttachmentStructuredData({
      kind: 'image',
      data_url: 'https://evil.example/a.png',
      file_name: 'remote.png',
    }),
    null,
  );
  assert.equal(
    sanitizeAttachmentStructuredData({
      kind: 'image',
      data_url: `data:image/jpeg;base64,${'A'.repeat(MAX_ATTACHMENT_DATA_URL_LENGTH)}`,
      file_name: 'huge.jpg',
    }),
    null,
  );
});

test('local backend stores and validates image and PDF attachments end-to-end', async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const session = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (session.has(k) ? session.get(k) : null),
    setItem: (k, v) => session.set(k, String(v)),
    removeItem: (k) => session.delete(k),
  };

  const client = createLocalSupabaseClient();
  const authRes = await client.auth.signInAnonymously({ options: { data: { display_name: 'Lucia' } } });
  const created = await client.rpc('create_conflict_case', {
    p_title: 'Test príloh',
    p_password: 'most-47',
    p_participants: ['Lucia', 'Účastník 2'],
    p_creator_name: 'Lucia',
  });
  assert.equal(created.error, null);

  const imgRes = await client.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authRes.data.user.id,
    message: encodeAttachmentLabel({ kind: 'image' }),
    structured_data: {
      kind: 'image',
      data_url: SAMPLE_PNG_DATA_URL,
      file_name: 'chat-screen.png',
      width: 400,
      height: 700,
    },
  });
  assert.equal(imgRes.error, null);
  assert.equal(imgRes.data.structured_data.kind, 'image');
  assert.equal(imgRes.data.structured_data.file_name, 'chat-screen.png');

  const badDocRes = await client.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authRes.data.user.id,
    message: 'HTML',
    structured_data: {
      kind: 'file',
      data_url: 'data:text/html;base64,PGh0bWw+PC9odG1sPg==',
      file_name: 'bad.html',
    },
  });
  assert.ok(badDocRes.error);
});
