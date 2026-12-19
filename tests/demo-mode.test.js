import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDemoMediatorReply,
  buildDemoPartnerReply,
  buildDemoTranscriptAnalysis,
  createDemoScenario,
  softenDemoDraft,
} from '../src/demo-mode.js';

test('createDemoScenario creates a 2-participant Slovak demo case with starter messages', () => {
  const demo = createDemoScenario();
  assert.equal(demo.caseData.id, 'demo-case');
  assert.deepEqual(demo.caseData.participants, ['Lucia', 'Peter']);
  assert.equal(demo.messages.length, 3);
  assert.equal(demo.messages[2].is_mediator, true);
  assert.ok(demo.messages[2].structured_data.suggested_reframe.length > 10);
});

test('softenDemoDraft calms sharp messages and splits long drafts into 3 points', () => {
  const calmed = softenDemoDraft('Ty ma NIKDY nepočúvaš!!');
  assert.ok(calmed.includes('Cítim sa'));
  assert.equal(calmed.includes('!!'), false);

  const split = softenDemoDraft(
    'Zhrň prosím tento koncept do najviac 3 prehľadných, pokojných bodov:\n\nVeľa textu...',
  );
  assert.ok(split.includes('1.'));
  assert.ok(split.includes('2.'));
  assert.ok(split.includes('3.'));
});

test('buildDemoMediatorReply advances bridge phases and handles neutrality check', () => {
  const needs = buildDemoMediatorReply({ mode: 'auto', currentPhase: 'exploration' });
  assert.equal(needs.nextPhase, 'needs');

  const agreement = buildDemoMediatorReply({ mode: 'agreement', currentPhase: 'needs' });
  assert.equal(agreement.nextPhase, 'resolved');
  assert.ok(agreement.structured_data.agreement_proposal);

  const neutral = buildDemoMediatorReply({
    userQuestion: 'Pripadá mi to jednostranné',
    currentPhase: 'needs',
  });
  assert.equal(neutral.nextPhase, 'needs');
  assert.ok(neutral.structured_data.summary.includes('nestranný'));
});

test('buildDemoPartnerReply responds calmly to user messages', () => {
  assert.ok(buildDemoPartnerReply('Navrhujem dohodu na tento týždeň.').includes('Ďakujem'));
  assert.ok(buildDemoPartnerReply('Som unavená.').includes('Chápem'));
});

test('buildDemoTranscriptAnalysis stays local and flags crisis language', () => {
  const calm = buildDemoTranscriptAnalysis('Peter: Poďme si rozdeliť varenie.\nLucia: Súhlasím, v nedeľu si to zhrnieme.');
  assert.equal(calm.safety_alert, false);
  assert.ok(calm.summary.includes('pokojnejší'));
  assert.ok(calm.suggested_reframe.length > 20);

  const crisis = buildDemoTranscriptAnalysis('Vyhráža sa mi a bojím sa o život.');
  assert.equal(crisis.safety_alert, true);
  assert.ok(crisis.summary.includes('ohrozenia'));
});
