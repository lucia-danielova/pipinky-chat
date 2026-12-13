export const PHASE_ORDER = Object.freeze({
  intake: 0,
  exploration: 1,
  needs: 2,
  compromise: 3,
  resolved: 4,
});

/**
 * Deterministic Guarded Finite State Machine for mediation room phase transitions.
 * The LLM only proposes a phase; this guard enforces invariants so the room never
 * regresses from `resolved`, freezes on `stopMediation`, and does not jump to
 * `compromise` without captured participant needs.
 */
export function evaluatePhaseTransition({
  currentPhase = 'intake',
  proposedPhase = '',
  participants = [],
  mergedNeeds = {},
  hasAgreementProposal = false,
  messageCount = 0,
  stopMediation = false,
} = {}) {
  const safeCurrent = Object.prototype.hasOwnProperty.call(PHASE_ORDER, currentPhase)
    ? currentPhase
    : 'intake';

  if (stopMediation === true) {
    return { nextPhase: safeCurrent, transitioned: false, blockedReason: 'stop_mediation' };
  }
  if (safeCurrent === 'resolved') {
    return { nextPhase: 'resolved', transitioned: false, blockedReason: 'terminal_resolved' };
  }

  const capturedNeedsCount = Object.keys(mergedNeeds || {}).filter((k) => Boolean(mergedNeeds[k])).length;
  const participantCount = Array.isArray(participants) ? participants.filter(Boolean).length : 0;
  const requiredNeeds = Math.min(2, Math.max(1, participantCount || 2));

  let desired = safeCurrent;
  if (hasAgreementProposal) {
    desired = 'compromise';
  } else if (
    typeof proposedPhase === 'string' &&
    Object.prototype.hasOwnProperty.call(PHASE_ORDER, proposedPhase) &&
    proposedPhase !== 'resolved'
  ) {
    desired = proposedPhase;
  } else if (capturedNeedsCount > 0 || messageCount >= 2) {
    desired = 'needs';
  } else if (messageCount >= 1) {
    desired = 'exploration';
  }

  if (PHASE_ORDER[desired] <= PHASE_ORDER[safeCurrent]) {
    return { nextPhase: safeCurrent, transitioned: false, blockedReason: null };
  }

  let nextPhase = desired;
  let blockedReason = null;

  if (desired === 'compromise') {
    const needsSatisfied =
      capturedNeedsCount >= requiredNeeds ||
      (hasAgreementProposal && messageCount >= 2 && capturedNeedsCount >= 1);
    if (!needsSatisfied) {
      nextPhase = PHASE_ORDER[safeCurrent] >= PHASE_ORDER.needs ? safeCurrent : 'needs';
      blockedReason = 'missing_participant_needs';
    }
  }

  if (nextPhase === 'needs' && !(messageCount >= 2 || capturedNeedsCount >= 1)) {
    nextPhase = PHASE_ORDER[safeCurrent] >= PHASE_ORDER.exploration ? safeCurrent : 'exploration';
    blockedReason = 'insufficient_exploration';
  }

  return {
    nextPhase,
    transitioned: nextPhase !== safeCurrent,
    blockedReason,
  };
}
