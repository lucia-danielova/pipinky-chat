export function canonicalAgreementPayload({
  caseCode = '',
  agreementId = '',
  proposalText = '',
  acceptedBy = [],
  createdAt = '',
} = {}) {
  const cleanCode = String(caseCode || '').trim().toUpperCase();
  const cleanId = String(agreementId || '').trim();
  const cleanProposal = String(proposalText || '').replace(/\r\n/g, '\n').trim();
  const sortedNames = (Array.isArray(acceptedBy) ? acceptedBy : [])
    .map((n) => String(n || '').trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'sk'));
  const cleanCreatedAt = String(createdAt || '').trim();
  return JSON.stringify({
    v: 1,
    caseCode: cleanCode,
    agreementId: cleanId,
    proposalText: cleanProposal,
    acceptedBy: sortedNames,
    createdAt: cleanCreatedAt,
  });
}

export async function computeAgreementSeal(input) {
  const canonical = canonicalAgreementPayload(input);
  const encoded = new TextEncoder().encode(canonical);
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const digest = await subtle.digest('SHA-256', encoded);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(encoded).digest('hex');
}

export function shortSealHash(hex) {
  const clean = String(hex || '').trim().toUpperCase();
  return clean ? clean.slice(0, 12) : '';
}
