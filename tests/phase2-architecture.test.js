import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAgreementSeal, shortSealHash } from '../src/agreement-seal.js';
import { evaluatePhaseTransition } from '../server-lib/mediator-fsm.js';
import { buildMediatorPrompt, computePowerDynamics } from '../server-lib/mediator-guard.js';
import { cooldownFor } from '../server-lib/rate-limit.js';

test('computeAgreementSeal is deterministic, order-independent for participants, and tamper-evident', async () => {
  const hashA = await computeAgreementSeal({
    caseCode: 'med-123456',
    agreementId: 'ag-1',
    proposalText: 'Akcia: Vynesiem smeti každý utorok.\nPlán B: Ak nestihnem, dohodneme sa na stredu.',
    acceptedBy: ['Peter', 'Lucia'],
    createdAt: '2026-12-13T20:00:00.000Z',
  });
  const hashB = await computeAgreementSeal({
    caseCode: 'MED-123456',
    agreementId: 'ag-1',
    proposalText: 'Akcia: Vynesiem smeti každý utorok.\r\nPlán B: Ak nestihnem, dohodneme sa na stredu.',
    acceptedBy: ['Lucia', 'Peter'],
    createdAt: '2026-12-13T20:00:00.000Z',
  });
  assert.equal(hashA.length, 64);
  assert.equal(hashA, hashB);
  assert.equal(shortSealHash(hashA), hashA.slice(0, 12).toUpperCase());

  const tampered = await computeAgreementSeal({
    caseCode: 'MED-123456',
    agreementId: 'ag-1',
    proposalText: 'Akcia: Vynesiem smeti každý štvrtok.\nPlán B: Ak nestihnem, dohodneme sa na stredu.',
    acceptedBy: ['Lucia', 'Peter'],
    createdAt: '2026-12-13T20:00:00.000Z',
  });
  assert.notEqual(tampered, hashA);
});

test('evaluatePhaseTransition enforces Guarded FSM invariants', () => {
  // stopMediation freezes phase completely
  assert.deepEqual(
    evaluatePhaseTransition({
      currentPhase: 'needs',
      proposedPhase: 'compromise',
      hasAgreementProposal: true,
      participants: ['Lucia', 'Peter'],
      mergedNeeds: { Lucia: 'pokoj', Peter: 'istota' },
      messageCount: 6,
      stopMediation: true,
    }),
    { nextPhase: 'needs', transitioned: false, blockedReason: 'stop_mediation' },
  );

  // resolved never regresses
  assert.deepEqual(
    evaluatePhaseTransition({
      currentPhase: 'resolved',
      proposedPhase: 'exploration',
      participants: ['Lucia', 'Peter'],
      messageCount: 8,
    }),
    { nextPhase: 'resolved', transitioned: false, blockedReason: 'terminal_resolved' },
  );

  // compromise is blocked when no participant needs are captured yet
  const blocked = evaluatePhaseTransition({
    currentPhase: 'exploration',
    proposedPhase: 'compromise',
    participants: ['Lucia', 'Peter'],
    mergedNeeds: {},
    hasAgreementProposal: false,
    messageCount: 3,
  });
  assert.equal(blocked.nextPhase, 'needs');
  assert.equal(blocked.blockedReason, 'missing_participant_needs');

  // compromise is allowed once both participants' needs are captured
  const allowed = evaluatePhaseTransition({
    currentPhase: 'needs',
    proposedPhase: 'compromise',
    participants: ['Lucia', 'Peter'],
    mergedNeeds: { Lucia: 'istota a rešpekt', Peter: 'jasné pravidlá' },
    hasAgreementProposal: true,
    messageCount: 4,
  });
  assert.deepEqual(allowed, { nextPhase: 'compromise', transitioned: true, blockedReason: null });
});

test('computePowerDynamics detects imbalance & 3-8 party coalitions and injects <group_dynamics>', () => {
  const balanced = computePowerDynamics(
    [
      { sender_name: 'Lucia', message: 'Ahoj, ako to vidíš?', is_mediator: false },
      { sender_name: 'Peter', message: 'Chcem sa pokojne dohodnúť.', is_mediator: false },
      { sender_name: 'Lucia', message: 'Aj ja hľadám férové riešenie.', is_mediator: false },
      { sender_name: 'Peter', message: 'Navrhujem utorok o 18:00.', is_mediator: false },
    ],
    ['Lucia', 'Peter'],
  );
  assert.equal(balanced.imbalanced, false);

  const dominated = computePowerDynamics(
    [
      { sender_name: 'Lucia', message: 'Prvá výčitka', is_mediator: false },
      { sender_name: 'Lucia', message: 'Druhá výčitka', is_mediator: false },
      { sender_name: 'Lucia', message: 'Tretia výčitka', is_mediator: false },
      { sender_name: 'Lucia', message: 'Štvrtá výčitka', is_mediator: false },
      { sender_name: 'Peter', message: 'Len jedna veta', is_mediator: false },
    ],
    ['Lucia', 'Peter'],
  );
  assert.equal(dominated.imbalanced, true);
  assert.equal(dominated.dominantSpeaker, 'Lucia');

  const coalitionMessages = [
    { sender_name: 'Anna', message: 'Všetci traja súhlasíme proti Marekovi', is_mediator: false },
    { sender_name: 'Boris', message: 'Presne tak, Marek musí ustúpiť', is_mediator: false },
    { sender_name: 'Cyril', message: 'Marek to zdržiava', is_mediator: false },
    { sender_name: 'Anna', message: 'Nemá zmysel čakať na Mareka', is_mediator: false },
  ];
  const coalition = computePowerDynamics(coalitionMessages, ['Anna', 'Boris', 'Cyril', 'Marek']);
  assert.equal(coalition.imbalanced, true);
  assert.ok(coalition.quietParticipants.includes('Marek'));

  const prompt = buildMediatorPrompt({
    action: 'mediate',
    title: 'Bytová schôdza',
    participants: ['Anna', 'Boris', 'Cyril', 'Marek'],
    messages: coalitionMessages,
  });
  assert.ok(prompt.includes('<group_dynamics'));
  assert.ok(prompt.includes('quiet="Marek"'));
});

test('cooldownFor enforces 6s cooldown on voice_to_calm endpoint', () => {
  assert.equal(cooldownFor('voice_to_calm'), 6_000);
});
