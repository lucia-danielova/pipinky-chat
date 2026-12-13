import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneStageModel, summarizeSceneSnippet } from '../src/scene-stage.js';
import { encodeStickerMessage } from '../src/stickers.js';

test('single participant waiting shows pending invite or waiting copy', () => {
  const idle = buildSceneStageModel({
    participants: ['Lucia'],
    currentParticipant: 'Lucia',
    currentUserId: 'u-1',
    invitePending: false,
  });
  assert.equal(idle.selfSeat.name, 'Lucia');
  assert.equal(idle.selfSeat.isOnline, true);
  assert.equal(idle.selfSeat.latestSnippet, '');
  assert.equal(idle.otherSeat.name, 'Druhá strana');
  assert.equal(idle.otherSeat.isWaiting, true);
  assert.equal(idle.otherSeat.isOnline, false);
  assert.equal(idle.otherSeat.latestSnippet, 'Čaká na pripojenie');

  const invited = buildSceneStageModel({
    participants: ['Lucia'],
    currentParticipant: 'Lucia',
    invitePending: true,
  });
  assert.equal(invited.otherSeat.name, 'Pozvaný účastník');
  assert.equal(invited.otherSeat.latestSnippet, 'Pozvánka odoslaná…');
});

test('two participants track latest snippets and latest active speaker', () => {
  const model = buildSceneStageModel({
    participants: ['Lucia', 'Peter'],
    onlineParticipants: new Set(['Lucia', 'Peter']),
    currentParticipant: 'Lucia',
    currentUserId: 'u-1',
    messages: [
      { id: 1, message_type: 'system', message: 'Chat vytvorený' },
      { id: 2, message_type: 'chat', sender_id: 'u-1', sender_name: 'Lucia', message: 'Ahoj, skúsme sa pokojne porozprávať.' },
      { id: 3, message_type: 'chat', sender_id: 'u-2', sender_name: 'Peter', message: 'Súhlasím, povedz mi svoj pohľad.' },
      {
        id: 4,
        message_type: 'mediator',
        is_mediator: true,
        sender_name: 'AI Mediátor',
        structured_data: { summary: 'Obaja hľadáte pokojný priestor na dohodu.' },
      },
    ],
  });

  assert.equal(model.selfSeat.latestSnippet, 'Ahoj, skúsme sa pokojne porozprávať.');
  assert.equal(model.otherSeat.name, 'Peter');
  assert.equal(model.otherSeat.displayLabel, 'Peter');
  assert.equal(model.otherSeat.isOnline, true);
  assert.equal(model.otherSeat.isWaiting, false);
  assert.equal(model.otherSeat.latestSnippet, 'Súhlasím, povedz mi svoj pohľad.');
  assert.equal(model.selfSeat.isLatestSpeaker, false);
  assert.equal(model.otherSeat.isLatestSpeaker, false);
  assert.equal(model.mediatorNode.isLatestSpeaker, true);
  assert.equal(model.mediatorNode.latestSnippet, 'Obaja hľadáte pokojný priestor na dohodu.');
});

test('multi-party room aggregates additional participants cleanly', () => {
  const model = buildSceneStageModel({
    participants: ['Lucia', 'Marek', 'Zuzana', 'Tomas'],
    onlineParticipants: ['Zuzana'],
    currentParticipant: 'Lucia',
    currentUserId: 'u-1',
    messages: [
      { id: 10, message_type: 'chat', sender_id: 'u-3', sender_name: 'Zuzana', message: 'Poďme sa dohodnúť na termíne.' },
    ],
  });

  assert.equal(model.otherSeat.name, 'Marek');
  assert.equal(model.otherSeat.displayLabel, 'Marek +2');
  assert.deepEqual(model.otherSeat.extraNames, ['Zuzana', 'Tomas']);
  assert.equal(model.otherSeat.extraCount, 2);
  assert.equal(model.otherSeat.isOnline, true);
  assert.equal(model.otherSeat.isLatestSpeaker, true);
  assert.equal(model.otherSeat.latestSnippet, 'Poďme sa dohodnúť na termíne.');
});

test('summarizeSceneSnippet handles voice, image, document, sticker, and long text', () => {
  assert.equal(
    summarizeSceneSnippet({
      message_type: 'chat',
      message: '🎤 Hlasová správa (0:12)',
      structured_data: {
        kind: 'voice',
        audio_data_url: 'data:audio/webm;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB',
        duration_sec: 12,
      },
    }),
    '🎙 Hlasová správa',
  );

  assert.equal(
    summarizeSceneSnippet({
      message_type: 'chat',
      message: '🖼️ Obrázok',
      structured_data: {
        kind: 'image',
        data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==',
        file_name: 'screen.jpg',
      },
    }),
    '📷 Obrázok',
  );

  assert.equal(
    summarizeSceneSnippet({
      message_type: 'chat',
      message: '📄 zmluva.pdf',
      structured_data: {
        kind: 'file',
        data_url: 'data:application/pdf;base64,JVBERi0xLjQKJcOkw7zDtsOfCjIgMCBvYmo=',
        file_name: 'zmluva.pdf',
      },
    }),
    '📄 zmluva.pdf',
  );

  assert.equal(
    summarizeSceneSnippet({
      message_type: 'chat',
      message: encodeStickerMessage('royal_ticho_prosim'),
    }),
    '✨ Ticho, prosím!',
  );

  const longText = summarizeSceneSnippet({
    message_type: 'chat',
    message: 'Tento text je zámerne veľmi dlhý aby sa v malej bubline skrátil na konci.',
  }, 30);
  assert.equal(longText.length <= 30, true);
  assert.equal(longText.endsWith('…'), true);
});

test('mediator node statusLabel reflects thinking and mood states', () => {
  assert.equal(
    buildSceneStageModel({ mediateInFlight: true, mood: 'conflict' }).mediatorNode.statusLabel,
    'Premýšľa…',
  );
  assert.equal(
    buildSceneStageModel({ mood: 'conflict' }).mediatorNode.statusLabel,
    'Upokojuje',
  );
  assert.equal(
    buildSceneStageModel({ mood: 'harmony' }).mediatorNode.statusLabel,
    'Harmónia',
  );
  assert.equal(
    buildSceneStageModel({ mood: 'default' }).mediatorNode.statusLabel,
    'Mediátor',
  );
});
