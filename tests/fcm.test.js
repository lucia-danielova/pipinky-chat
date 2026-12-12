import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildFcmPayload,
  extractTokensFromFirestoreList,
  parseServiceAccount,
} from '../server-lib/fcm.js';

const SAMPLE_SA = {
  project_id: 'demo-project',
  client_email: 'fcm@demo-project.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n',
};

test('parseServiceAccount parses raw JSON, base64 JSON, and normalizes escaped newlines', () => {
  const raw = JSON.stringify(SAMPLE_SA);
  const parsedRaw = parseServiceAccount(raw);
  assert.equal(parsedRaw.projectId, 'demo-project');
  assert.equal(parsedRaw.clientEmail, 'fcm@demo-project.iam.gserviceaccount.com');
  assert.ok(parsedRaw.privateKey.includes('\nABC\n'));

  const b64 = Buffer.from(raw, 'utf8').toString('base64');
  const parsedB64 = parseServiceAccount(b64);
  assert.deepEqual(parsedB64, parsedRaw);

  assert.equal(parseServiceAccount(''), null);
  assert.equal(parseServiceAccount('not-json'), null);
  assert.equal(parseServiceAccount(JSON.stringify({ project_id: 'only' })), null);
});

test('buildFcmPayload truncates text and sets Android messages channel + sound', () => {
  const payload = buildFcmPayload({
    token: 'tok-1234567890',
    title: 'A'.repeat(120),
    body: 'B'.repeat(240),
    caseId: 'case-1',
  });
  assert.equal(payload.token, 'tok-1234567890');
  assert.equal(payload.notification.title.length, 80);
  assert.equal(payload.notification.body.length, 160);
  assert.equal(payload.data.caseId, 'case-1');
  assert.equal(payload.android.priority, 'HIGH');
  assert.equal(payload.android.notification.channel_id, 'messages');
  assert.equal(payload.android.notification.sound, 'default');
  assert.equal(payload.webpush.headers.Urgency, 'high');
});

test('extractTokensFromFirestoreList filters out sender UID and handles empty responses', () => {
  assert.deepEqual(extractTokensFromFirestoreList({}, 'u1'), []);
  const res = extractTokensFromFirestoreList(
    {
      documents: [
        {
          name: 'projects/p/databases/d/documents/cases/c1/push_tokens/u1',
          fields: { token: { stringValue: 'token-sender-123' }, platform: { stringValue: 'android' } },
        },
        {
          name: 'projects/p/databases/d/documents/cases/c1/push_tokens/u2',
          fields: { token: { stringValue: 'token-recipient-456' }, platform: { stringValue: 'web' } },
        },
      ],
    },
    'u1',
  );
  assert.deepEqual(res, [{ uid: 'u2', token: 'token-recipient-456', platform: 'web' }]);
});
