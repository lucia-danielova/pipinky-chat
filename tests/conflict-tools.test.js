import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUICK_REACTIONS,
  SCENARIO_TEMPLATES,
  analyzeMessageTone,
  buildReplyQuotePrefix,
  buildWarmInviteMessage,
  clearLocalDraft,
  computeBridgeProgress,
  computeTemperatureSignal,
  detectActivePause,
  detectClientCrisisSignal,
  detectGottmanHorsemen,
  formatCharCounter,
  formatPauseAnnouncement,
  formatPauseMinutesSk,
  formatPhaseDividerLabel,
  formatRoomCodeInput,
  formatUnreadPillLabel,
  getPhaseMicrocopy,
  loadLocalDraft,
  parseReactionMessage,
  parseReplyQuote,
  sanitizeReactionStructuredData,
  saveLocalDraft,
  shouldApplySlowDownFriction,
  shouldCollapseLongMessage,
} from '../src/conflict-tools.js';
import { wrapCanvasLines } from '../src/agreement-card-png.js';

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

test('detectGottmanHorsemen escalates tension signal accurately', () => {
  const calm = detectGottmanHorsemen([
    { id: 1, is_mediator: false, message_type: 'chat', message: 'Dohodnime sa na utorku o 17:00.' },
  ]);
  assert.deepEqual(calm.detected, []);
  assert.equal(calm.escalated, false);

  const heated = detectGottmanHorsemen([
    { id: 1, is_mediator: false, message_type: 'chat', message: 'Ty vždy všetko kazíš a si smiešny!' },
    { id: 2, is_mediator: false, message_type: 'chat', message: 'Ja za to nemôžem, kašlem na to, končím.' },
  ]);
  assert.ok(heated.detected.includes('Kritika'));
  assert.ok(heated.detected.includes('Pohŕdanie'));
  assert.ok(heated.detected.includes('Defenzíva'));
  assert.ok(heated.detected.includes('Ignorovanie'));
  assert.equal(heated.escalated, true);

  const temp = computeTemperatureSignal({
    messages: [
      { id: 1, is_mediator: false, message_type: 'chat', message: 'Ty vždy všetko kazíš a si smiešny!' },
      { id: 2, is_mediator: false, message_type: 'chat', message: 'Ja za to nemôžem, kašlem na to.' },
    ],
  });
  assert.equal(temp.level, 'red');
  assert.ok(temp.horsemen.length >= 3);
});

test('detectClientCrisisSignal, warm invite builder, slow_down friction, and local draft helpers work reliably', () => {
  assert.equal(detectClientCrisisSignal('Včera ma udrel a vyhráža sa mi').triggered, true);
  assert.equal(detectClientCrisisSignal('Chcem sa zabiť').category, 'self_harm');
  assert.equal(detectClientCrisisSignal('Zabíja ma táto práca, nestíham').triggered, false);

  const warm = buildWarmInviteMessage({
    title: 'Domácnosť',
    inviterName: 'Lucia',
    situationSummary: 'Chcem pokojne nastaviť rozdelenie prác',
    shareUrl: 'https://lucia-danielova.github.io/pipinky-chat/#invite=MED-123456',
  });
  assert.ok(warm.includes('Ahoj, tu Lucia.'));
  assert.ok(warm.includes('Domácnosť'));
  assert.ok(warm.includes('MED-123456'));

  assert.equal(
    shouldApplySlowDownFriction({ paceStatus: 'slow_down', temperatureLevel: 'red', toneLevel: 'sharp' }),
    true,
  );
  assert.equal(
    shouldApplySlowDownFriction({ paceStatus: 'calm', temperatureLevel: 'green', toneLevel: 'calm' }),
    false,
  );

  const store = new Map();
  const mockStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  assert.equal(saveLocalDraft(mockStorage, 'case-1', 'Rozpísaná myšlienka'), true);
  assert.equal(loadLocalDraft(mockStorage, 'case-1'), 'Rozpísaná myšlienka');
  clearLocalDraft(mockStorage, 'case-1');
  assert.equal(loadLocalDraft(mockStorage, 'case-1'), '');
});

test('getPhaseMicrocopy and formatUnreadPillLabel return accurate Slovak microcopy', () => {
  assert.equal(getPhaseMicrocopy('intake').placeholder, 'Popíš za seba, ako to vidíš…');
  assert.equal(getPhaseMicrocopy('needs').mediatorCta, 'Pomenovať potreby');
  assert.equal(getPhaseMicrocopy('compromise').mediatorCta, 'Nájsť spoločný návrh');
  assert.equal(getPhaseMicrocopy('resolved').mediatorCta, 'Skontrolovať dohodu');
  assert.equal(getPhaseMicrocopy('unknown').thinkingLabel, 'Mediátor číta vaše pohľady…');

  assert.equal(formatUnreadPillLabel(1), '↓ 1 nová správa');
  assert.equal(formatUnreadPillLabel(3), '↓ 3 nové správy');
  assert.equal(formatUnreadPillLabel(6), '↓ 6 nových správ');
});

test('Phase 4+5 helpers handle quotes, counters, codes, dividers and PNG wrapping', () => {
  assert.equal(formatCharCounter(1599), null);
  assert.deepEqual(formatCharCounter(1780), { text: '1 780 / 2 000', level: 'warn' });
  assert.deepEqual(formatCharCounter(1920), { text: '1 920 / 2 000', level: 'danger' });

  assert.equal(shouldCollapseLongMessage('Krátka správa'), false);
  assert.equal(shouldCollapseLongMessage('1\n2\n3\n4\n5\n6\n7\n8'), true);

  assert.equal(formatRoomCodeInput('med12ab34'), 'MED-12AB34');
  assert.equal(formatRoomCodeInput('  ab12cd  '), 'MED-AB12CD');

  const prefix = buildReplyQuotePrefix('Lucia', 'Potrebujem pokoj na rozhovor.');
  const combined = `${prefix}Rozumiem, poďme si sadnúť v pokoji.`;
  const parsed = parseReplyQuote(combined);
  assert.equal(parsed.senderName, 'Lucia');
  assert.equal(parsed.snippet, 'Potrebujem pokoj na rozhovor.');
  assert.equal(parsed.body, 'Rozumiem, poďme si sadnúť v pokoji.');

  assert.equal(formatPhaseDividerLabel('needs'), 'Fáza 2 · Pomenovanie potrieb');

  const wrapped = wrapCanvasLines('Dohodli sme sa na pravidelnom striedaní starostlivosti každý druhý víkend.', 28);
  assert.ok(wrapped.length >= 2);
  assert.ok(wrapped.every((line) => line.length <= 28));
});
