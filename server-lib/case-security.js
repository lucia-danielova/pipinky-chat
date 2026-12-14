import crypto from 'node:crypto';
import { firestoreDocBase, getGoogleAccessToken } from './fcm.js';

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

export function hashInviteToken(token) {
  return crypto.createHash('sha256').update(String(token || '').trim()).digest('hex');
}

export function isInviteTokenValid(record, nowMs = Date.now()) {
  if (!record || typeof record !== 'object') return false;
  if (record.usedByUid && String(record.usedByUid).trim()) return false;
  const expiresAtMs =
    typeof record.expiresAtMs === 'number'
      ? record.expiresAtMs
      : Date.parse(String(record.expiresAt || ''));
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) return false;
  return Boolean(record.caseId && record.caseCode);
}

export function computeTtlIso(days = 14, nowMs = Date.now()) {
  const safeDays = Math.max(1, Math.min(365, Math.round(Number(days) || 14)));
  return new Date(nowMs + safeDays * 24 * 60 * 60 * 1000).toISOString();
}

export function buildBlindSyncPrompt(topic, entries = []) {
  const cleanTopic = String(topic || 'Spoločná téma').trim().slice(0, 120);
  const formatted = entries
    .map(
      (entry, index) =>
        `<participant_view index="${index + 1}" name="${String(entry.senderName || `Účastník ${index + 1}`).replace(/"/g, "'")}">\n${String(entry.text || '').trim().slice(0, 1800)}\n</participant_view>`,
    )
    .join('\n\n');

  return [
    `Téma kyvadlovej diplomacie (oddelené vypočutie naslepo): "${cleanTopic}"`,
    'Obe strany napísali svoj pohľad nezávisle bez toho, aby videli text druhého.',
    'Syntetizuj ich vstupy do konštruktívnej, úplne nestrannej karty porozumenia v prirodzenej slovenčine.',
    formatted,
    'Vráť prísny JSON s poľami: shared_ground (kde sa zhodujú), core_difference (kde je jadro rozdielu bez obviňovania), first_compromise (konkrétny prvý obojstranný krok), summary (stručný sprievodný komentár v 2 vetách).',
  ].join('\n\n');
}

export function parseBlindSynthesis(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = null;
    }
  }
  const src = obj && typeof obj === 'object' ? obj : {};
  return {
    shared_ground:
      typeof src.shared_ground === 'string' && src.shared_ground.trim()
        ? src.shared_ground.trim().slice(0, 800)
        : 'Obaja chcete situáciu vyriešiť pokojne a nájsť jasné pravidlá do budúcna.',
    core_difference:
      typeof src.core_difference === 'string' && src.core_difference.trim()
        ? src.core_difference.trim().slice(0, 800)
        : 'Každá strana vníma inú prioritu v tom, čo je potrebné upraviť ako prvé.',
    first_compromise:
      typeof src.first_compromise === 'string' && src.first_compromise.trim()
        ? src.first_compromise.trim().slice(0, 800)
        : 'Dohodnite sa na jednom malom skúšobnom kroku na najbližších 7 dní a potom si overte, ako funguje.',
    summary:
      typeof src.summary === 'string' && src.summary.trim()
        ? src.summary.trim().slice(0, 800)
        : 'Pozrite si spoločný základ a vyberte prvý krok, ktorý je prijateľný pre obe strany.',
  };
}

function readFsString(fields, key) {
  return typeof fields?.[key]?.stringValue === 'string' ? fields[key].stringValue : '';
}

function readFsArrayStrings(fields, key) {
  const vals = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals.map((v) => v?.stringValue).filter((s) => typeof s === 'string' && s.trim());
}

export async function storeOneTimeInviteToken(
  sa,
  databaseId,
  { caseId, caseCode, title, creatorUid, expiresMs = INVITE_TTL_MS },
) {
  const token = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashInviteToken(token);
  const expiresAtIso = new Date(Date.now() + expiresMs).toISOString();
  const accessToken = await getGoogleAccessToken(sa);
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/case_invite_tokens/${encodeURIComponent(tokenHash)}`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        caseId: { stringValue: String(caseId) },
        caseCode: { stringValue: String(caseCode).toUpperCase() },
        title: { stringValue: String(title || 'Súkromný rozhovor').slice(0, 100) },
        creatorUid: { stringValue: String(creatorUid) },
        singleUse: { booleanValue: true },
        usedByUid: { stringValue: '' },
        expiresAt: { timestampValue: expiresAtIso },
        createdAt: { timestampValue: new Date().toISOString() },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`storeOneTimeInviteToken failed (${response.status})`);
  }
  return { token, expiresAt: expiresAtIso };
}

export async function claimOneTimeInviteToken(sa, databaseId, { token, uid, displayName = '' }) {
  const tokenHash = hashInviteToken(token);
  const accessToken = await getGoogleAccessToken(sa);
  const base = firestoreDocBase(sa.projectId, databaseId);

  const tokenUrl = `${base}/case_invite_tokens/${encodeURIComponent(tokenHash)}`;
  const tokenRes = await fetch(tokenUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!tokenRes.ok) {
    return { ok: false, status: 404, error: 'Pozývací odkaz je neplatný alebo vypršal.' };
  }
  const tokenDoc = await tokenRes.json();
  const fields = tokenDoc?.fields || {};
  const record = {
    caseId: readFsString(fields, 'caseId'),
    caseCode: readFsString(fields, 'caseCode'),
    title: readFsString(fields, 'title'),
    usedByUid: readFsString(fields, 'usedByUid'),
    expiresAt: fields?.expiresAt?.timestampValue || '',
  };

  if (record.usedByUid && record.usedByUid !== uid) {
    return { ok: false, status: 410, error: 'Tento jednorazový pozývací odkaz už bol použitý.' };
  }
  if (!isInviteTokenValid({ ...record, usedByUid: record.usedByUid === uid ? '' : record.usedByUid })) {
    return { ok: false, status: 410, error: 'Platnosť pozývacieho odkazu vypršala (24 hodín).' };
  }

  const caseUrl = `${base}/cases/${encodeURIComponent(record.caseId)}`;
  const [caseRes, membersRes] = await Promise.all([
    fetch(caseUrl, { headers: { Authorization: `Bearer ${accessToken}` } }),
    fetch(`${caseUrl}/members?pageSize=20`, { headers: { Authorization: `Bearer ${accessToken}` } }),
  ]);
  if (!caseRes.ok) {
    return { ok: false, status: 404, error: 'Miestnosť už neexistuje.' };
  }
  const caseDoc = await caseRes.json();
  const caseFields = caseDoc?.fields || {};
  const joinKey = readFsString(caseFields, 'joinKey');
  const participants = readFsArrayStrings(caseFields, 'participants');

  const membersJson = membersRes.ok ? await membersRes.json() : { documents: [] };
  const existingDocs = Array.isArray(membersJson?.documents) ? membersJson.documents : [];
  const existingSelf = existingDocs.find((d) => String(d.name || '').endsWith(`/${uid}`));
  const usedSlots = new Set(
    existingDocs.map((d) => readFsString(d.fields, 'participantName')).filter(Boolean),
  );

  const chosenSlot = existingSelf
    ? readFsString(existingSelf.fields, 'participantName')
    : participants.find((p) => !usedSlots.has(p)) || '';
  if (!chosenSlot) {
    return { ok: false, status: 409, error: 'Miestnosť je už plná (max. 8 účastníkov).' };
  }

  const cleanDisplay = String(displayName || '').trim().slice(0, 60);
  const nowIso = new Date().toISOString();

  if (!existingSelf) {
    const memberUrl = `${caseUrl}/members/${encodeURIComponent(uid)}`;
    const memberRes = await fetch(memberUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: String(uid) },
          caseId: { stringValue: String(record.caseId) },
          participantName: { stringValue: chosenSlot },
          joinProof: { stringValue: joinKey },
          online: { booleanValue: true },
          joinedAt: { timestampValue: nowIso },
          updatedAt: { timestampValue: nowIso },
        },
      }),
    });
    if (!memberRes.ok) {
      throw new Error(`Seat lock failed (${memberRes.status})`);
    }
  }

  await fetch(`${tokenUrl}?updateMask.fieldPaths=usedByUid&updateMask.fieldPaths=usedAt`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        usedByUid: { stringValue: String(uid) },
        usedAt: { timestampValue: nowIso },
      },
    }),
  });

  return {
    ok: true,
    caseId: record.caseId,
    caseCode: record.caseCode,
    title: record.title || readFsString(caseFields, 'title') || 'Súkromný rozhovor',
    slotName: chosenSlot,
    displayName: cleanDisplay || chosenSlot,
    joinKey,
  };
}

export async function applyCaseTtl(sa, databaseId, { caseId, caseCode = '', days = 14 }) {
  const accessToken = await getGoogleAccessToken(sa);
  const base = firestoreDocBase(sa.projectId, databaseId);
  const expiresAtIso = computeTtlIso(days);
  const nowIso = new Date().toISOString();

  const caseRes = await fetch(
    `${base}/cases/${encodeURIComponent(caseId)}?updateMask.fieldPaths=expiresAt&updateMask.fieldPaths=updatedAt`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          expiresAt: { timestampValue: expiresAtIso },
          updatedAt: { timestampValue: nowIso },
        },
      }),
    },
  );
  if (!caseRes.ok) {
    throw new Error(`applyCaseTtl failed (${caseRes.status})`);
  }

  if (caseCode) {
    await fetch(
      `${base}/case_invites/${encodeURIComponent(String(caseCode).toUpperCase())}?updateMask.fieldPaths=expiresAt`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: {
            expiresAt: { timestampValue: expiresAtIso },
          },
        }),
      },
    ).catch(() => {});
  }

  return { expiresAt: expiresAtIso };
}

export async function submitBlindEntry(
  sa,
  databaseId,
  { caseId, topic = '', uid, senderName, text },
) {
  const accessToken = await getGoogleAccessToken(sa);
  const base = firestoreDocBase(sa.projectId, databaseId);
  const roundDocUrl = `${base}/cases/${encodeURIComponent(caseId)}/blind_rounds/active`;

  const roundRes = await fetch(roundDocUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  let roundId = '';
  let existingTopic = '';
  if (roundRes.ok) {
    const roundDoc = await roundRes.json();
    const status = readFsString(roundDoc.fields, 'status');
    if (status === 'open') {
      roundId = readFsString(roundDoc.fields, 'roundId');
      existingTopic = readFsString(roundDoc.fields, 'topic');
    }
  }
  const nowIso = new Date().toISOString();
  if (!roundId) {
    roundId = `rnd_${Date.now()}`;
    await fetch(roundDocUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          roundId: { stringValue: roundId },
          topic: { stringValue: String(topic || 'Spoločná téma').slice(0, 120) },
          status: { stringValue: 'open' },
          createdAt: { timestampValue: nowIso },
        },
      }),
    });
  }

  const entryUrl = `${roundDocUrl}/entries/${encodeURIComponent(uid)}`;
  const entryRes = await fetch(entryUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        roundId: { stringValue: roundId },
        uid: { stringValue: String(uid) },
        senderName: { stringValue: String(senderName || 'Účastník').slice(0, 60) },
        text: { stringValue: String(text || '').slice(0, 1800) },
        createdAt: { timestampValue: nowIso },
      },
    }),
  });
  if (!entryRes.ok) {
    throw new Error(`submitBlindEntry failed (${entryRes.status})`);
  }

  const entriesRes = await fetch(`${roundDocUrl}/entries?pageSize=20`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const entriesJson = entriesRes.ok ? await entriesRes.json() : { documents: [] };
  const allDocs = Array.isArray(entriesJson?.documents) ? entriesJson.documents : [];
  const entries = allDocs
    .filter((d) => readFsString(d.fields, 'roundId') === roundId)
    .map((d) => ({
      uid: readFsString(d.fields, 'uid'),
      senderName: readFsString(d.fields, 'senderName'),
      text: readFsString(d.fields, 'text'),
    }))
    .filter((e) => e.uid && e.text);

  return {
    roundId,
    topic: existingTopic || topic || 'Spoločná téma',
    submittedCount: entries.length,
    entries,
  };
}

export async function closeBlindRound(sa, databaseId, caseId) {
  const accessToken = await getGoogleAccessToken(sa);
  const roundDocUrl = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/blind_rounds/active`;
  await fetch(`${roundDocUrl}?updateMask.fieldPaths=status&updateMask.fieldPaths=closedAt`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        status: { stringValue: 'revealed' },
        closedAt: { timestampValue: new Date().toISOString() },
      },
    }),
  }).catch(() => {});
}

export async function getBlindRoundState(sa, databaseId, caseId, uid) {
  const accessToken = await getGoogleAccessToken(sa);
  const roundDocUrl = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/blind_rounds/active`;
  const roundRes = await fetch(roundDocUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!roundRes.ok) {
    return { status: 'idle', submittedCount: 0, selfSubmitted: false, topic: '' };
  }
  const roundDoc = await roundRes.json();
  const status = readFsString(roundDoc.fields, 'status');
  const roundId = readFsString(roundDoc.fields, 'roundId');
  const topic = readFsString(roundDoc.fields, 'topic');
  if (status !== 'open' || !roundId) {
    return { status: 'idle', submittedCount: 0, selfSubmitted: false, topic: '' };
  }
  const entriesRes = await fetch(`${roundDocUrl}/entries?pageSize=20`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const entriesJson = entriesRes.ok ? await entriesRes.json() : { documents: [] };
  const allDocs = Array.isArray(entriesJson?.documents) ? entriesJson.documents : [];
  const activeEntries = allDocs.filter((d) => readFsString(d.fields, 'roundId') === roundId);
  return {
    status: 'open',
    roundId,
    topic,
    submittedCount: activeEntries.length,
    selfSubmitted: activeEntries.some((d) => readFsString(d.fields, 'uid') === uid),
  };
}
