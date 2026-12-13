import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUICK_REACTIONS,
  SCENARIO_TEMPLATES,
  analyzeMessageTone,
  computeBridgeProgress,
  computeTemperatureSignal,
  detectActivePause,
  formatPauseAnnouncement,
  formatPauseMinutesSk,
  parseReactionMessage,
  sanitizeReactionStructuredData,
} from '../src/conflict-tools.js';

test('SCENARIO_TEMPLATES and QUICK_REACTIONS expose expected defaults', () => {
  assert.equal(SCENARIO_TEMPLATES.length, 5);
  assert.equal(QUICK_REACTIONS.length, 2);
  assert.ok(SCENARIO_TEMPLATES.some((s) => s.id === 'parenting' && s.defaultTitle));
  assert.ok(SCENARIO_TEMPLATES.some((s) => s.id === 'custom' && s.defaultTitle === ''));
});

test('sanitizeReactionStructuredData and parseReactionMessage validate reactions safely', () => {
  assert.deepEqual(
    sanitizeReactionStructuredData({
      kind: 'reaction',
      target_message_id: '101',
      reaction_id: 'understand',
    }),
    { kind: 'reaction', target_message_id: '101', reaction_id: 'understand' },
  );
  assert.equal(sanitizeReactionStructuredData({ kind: 'reaction', target_message_id: '', reaction_id: 'understand' }), null);
  assert.equal(sanitizeReactionStructuredData({ kind: 'reaction', target_message_id: '101', reaction_id: 'evil' }), null);
  assert.equal(parseReactionMessage({ structured_data: { kind: 'voice' } }), null);
});

test('analyzeMessageTone detects sharp, defensive, vulnerable, calm, and long messages', () => {
  assert.equal(analyzeMessageTone('Ahoj'), null);
  assert.equal(analyzeMessageTone('Ty ma NIKDY nepočúvaš!!')?.level, 'sharp');
  assert.equal(analyzeMessageTone('To nie je pravda, ale ty si začal prvý.')?.level, 'defensive');
  assert.equal(analyzeMessageTone('Cítim sa vyčerpane a potrebujem podporu.')?.level, 'vulnerable');
  assert.equal(analyzeMessageTone('Navrhujem stretnúť sa zajtra o 17:00.')?.level, 'calm');
  const longText = `${'Potrebujem pokojne dohodnúť rozvrh na celý týždeň. '.repeat(8)}`;
  assert.equal(analyzeMessageTone(longText)?.isLong, true);
});

test('computeTemperatureSignal computes semaphore level and nudge visibility', () => {
  const green = computeTemperatureSignal({
    mood: 'default',
    paceStatus: 'calm',
    messages: [{ id: 1, message_type: 'chat', message: 'Dohodnime sa na zajtrajšku v pokoji.' }],
  });
  assert.equal(green.level, 'green');
  assert.equal(green.shouldNudge, false);

  const redNudge = computeTemperatureSignal({
    mood: 'conflict',
    paceStatus: 'slow_down',
    messages: [
      { id: 1, message_type: 'chat', message: 'To je len tvoja vina!!' },
      { id: 2, message_type: 'system', message: 'Systémová poznámka' },
    ],
  });
  assert.equal(redNudge.level, 'red');
  assert.equal(redNudge.shouldNudge, true);

  const afterMediator = computeTemperatureSignal({
    mood: 'conflict',
    paceStatus: 'slow_down',
    messages: [
      { id: 1, message_type: 'chat', message: 'To je len tvoja vina!!' },
      { id: 2, message_type: 'mediator', is_mediator: true, message: 'Poďme spomaliť.' },
    ],
  });
  assert.equal(afterMediator.level, 'red');
  assert.equal(afterMediator.shouldNudge, false);
});

test('computeBridgeProgress maps case phases to 4 stones', () => {
  assert.deepEqual(computeBridgeProgress('intake'), { completedStones: 1, totalStones: 4, phaseLabel: '1. Pohľady' });
  assert.deepEqual(computeBridgeProgress('needs'), { completedStones: 2, totalStones: 4, phaseLabel: '2. Potreby' });
  assert.deepEqual(computeBridgeProgress('compromise'), { completedStones: 3, totalStones: 4, phaseLabel: '3. Kompromis' });
  assert.deepEqual(computeBridgeProgress('resolved'), { completedStones: 4, totalStones: 4, phaseLabel: '4. Dohoda' });
});

test('pause declension, announcement, and active pause detection work in Slovak', () => {
  assert.equal(formatPauseMinutesSk(1), '1 minútu');
  assert.equal(formatPauseMinutesSk(3), '3 minúty');
  assert.equal(formatPauseMinutesSk(5), '5 minút');
  assert.equal(
    formatPauseAnnouncement('Peter', 3),
    'Peter: Potrebujem 3 minúty na vydýchnutie, o chvíľu som späť.',
  );

  const now = Date.parse('2026-12-13T12:00:00Z');
  const active = detectActivePause(
    [
      {
        id: 1,
        message_type: 'system',
        created_at: '2026-12-13T11:58:00Z',
        message: 'Peter: Potrebujem 3 minúty na vydýchnutie, o chvíľu som späť.',
      },
    ],
    'Lucia',
    now,
  );
  assert.deepEqual(active, { participantName: 'Peter', minutes: 3 });

  assert.equal(
    detectActivePause(
      [
        {
          id: 1,
          message_type: 'system',
          created_at: '2026-12-13T11:58:00Z',
          message: 'Peter: Potrebujem 3 minúty na vydýchnutie, o chvíľu som späť.',
        },
      ],
      'Peter',
      now,
    ),
    null,
  );
});
