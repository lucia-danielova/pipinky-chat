import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSupabaseClient } from '../src/local-supabase.js';
import {
  MAX_VOICE_DATA_URL_LENGTH,
  MAX_VOICE_SECONDS,
  encodeVoiceLabel,
  formatVoiceDuration,
  parseVoiceMessage,
  pickSupportedAudioMimeType,
  sanitizeVoiceStructuredData,
} from '../src/voice.js';

const SAMPLE_AUDIO_DATA_URL = 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////';

test('formatVoiceDuration and encodeVoiceLabel format voice durations cleanly', () => {
  assert.equal(formatVoiceDuration(0), '0:00');
  assert.equal(formatVoiceDuration(5), '0:05');
  assert.equal(formatVoiceDuration(72), '1:12');
  assert.equal(encodeVoiceLabel(0), '🎤 Hlasová správa (0:01)');
  assert.equal(encodeVoiceLabel(12), '🎤 Hlasová správa (0:12)');
  assert.equal(encodeVoiceLabel(999), `🎤 Hlasová správa (${formatVoiceDuration(MAX_VOICE_SECONDS)})`);
});

test('sanitizeVoiceStructuredData and parseVoiceMessage validate audio payloads strictly', () => {
  const valid = sanitizeVoiceStructuredData({
    kind: 'voice',
    audio_data_url: SAMPLE_AUDIO_DATA_URL,
    duration_sec: 14.4,
    mime_type: 'audio/webm;codecs=opus',
    extra_field: 'ignored',
  });
  assert.deepEqual(valid, {
    kind: 'voice',
    audio_data_url: SAMPLE_AUDIO_DATA_URL,
    duration_sec: 14,
    mime_type: 'audio/webm;codecs=opus',
  });

  assert.deepEqual(parseVoiceMessage({ structured_data: valid }), valid);
  assert.equal(sanitizeVoiceStructuredData(null), null);
  assert.equal(sanitizeVoiceStructuredData({ kind: 'mediator', audio_data_url: SAMPLE_AUDIO_DATA_URL }), null);
  assert.equal(sanitizeVoiceStructuredData({ kind: 'voice', audio_data_url: 'https://example.com/a.mp3' }), null);
  assert.equal(sanitizeVoiceStructuredData({ kind: 'voice', audio_data_url: 'data:text/html;base64,PHNjcmlwdD4=' }), null);

  const oversized = `data:audio/webm;base64,${'A'.repeat(MAX_VOICE_DATA_URL_LENGTH)}`;
  assert.equal(sanitizeVoiceStructuredData({ kind: 'voice', audio_data_url: oversized, duration_sec: 5 }), null);
});

test('pickSupportedAudioMimeType picks first supported MIME type cleanly', () => {
  assert.equal(
    pickSupportedAudioMimeType({ isTypeSupported: (mime) => mime === 'audio/mp4' }),
    'audio/mp4',
  );
  assert.equal(pickSupportedAudioMimeType({ isTypeSupported: () => false }), '');
  assert.equal(pickSupportedAudioMimeType(null), '');
});

test('local backend persists and returns validated voice structured_data', async () => {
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
  assert.equal(authRes.error, null);

  const created = await client.rpc('create_conflict_case', {
    p_title: 'Hlasový test',
    p_password: 'most-47',
    p_participants: ['Lucia', 'Účastník 2'],
    p_creator_name: 'Lucia',
  });
  assert.equal(created.error, null);

  const payload = {
    kind: 'voice',
    audio_data_url: SAMPLE_AUDIO_DATA_URL,
    duration_sec: 8,
    mime_type: 'audio/webm;codecs=opus',
  };
  const inserted = await client.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authRes.data.user.id,
    message: encodeVoiceLabel(8),
    structured_data: payload,
  });
  assert.equal(inserted.error, null);
  assert.deepEqual(inserted.data.structured_data, payload);

  const rejected = await client.from('chat_messages').insert({
    case_id: created.data.id,
    sender_id: authRes.data.user.id,
    message: 'Bad payload',
    structured_data: { kind: 'voice', audio_data_url: 'https://bad.example/file.mp3' },
  });
  assert.ok(rejected.error);
});
