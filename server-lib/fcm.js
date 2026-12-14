import crypto from 'node:crypto';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OAUTH_SCOPE =
  'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore';

const tokenCache = new Map();

/**
 * Parses a Firebase Service Account JSON from raw JSON or base64-encoded JSON.
 * Normalizes escaped newlines in `private_key` (common in Render/Docker env vars).
 */
export function parseServiceAccount(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    } catch {
      return null;
    }
  }
  if (!jsonText.startsWith('{')) return null;

  try {
    const parsed = JSON.parse(jsonText);
    const projectId = typeof parsed?.project_id === 'string' ? parsed.project_id.trim() : '';
    const clientEmail = typeof parsed?.client_email === 'string' ? parsed.client_email.trim() : '';
    const rawKey = typeof parsed?.private_key === 'string' ? parsed.private_key : '';
    const privateKey = rawKey.replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey.includes('BEGIN PRIVATE KEY')) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

export function isPushConfigured(env = process.env) {
  return Boolean(parseServiceAccount(env?.FIREBASE_SERVICE_ACCOUNT_JSON));
}

export function buildFcmPayload({ token, title, body, caseId }) {
  const safeTitle = String(title || 'Mediačný priestor').trim().slice(0, 80) || 'Mediačný priestor';
  const safeBody = String(body || 'Nová správa v rozhovore').trim().slice(0, 160) || 'Nová správa v rozhovore';
  return {
    token: String(token || '').trim(),
    notification: {
      title: safeTitle,
      body: safeBody,
    },
    data: {
      caseId: String(caseId || ''),
    },
    android: {
      priority: 'HIGH',
      notification: {
        channel_id: 'messages',
        sound: 'default',
        default_sound: true,
        default_vibrate_timings: true,
      },
    },
    webpush: {
      headers: {
        Urgency: 'high',
      },
      notification: {
        title: safeTitle,
        body: safeBody,
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        tag: 'mediacny-priestor-message',
      },
    },
  };
}

export function extractTokensFromFirestoreList(json, excludeUid = '') {
  const docs = Array.isArray(json?.documents) ? json.documents : [];
  const results = [];
  for (const doc of docs) {
    const name = typeof doc?.name === 'string' ? doc.name : '';
    const uid = name.split('/').pop() || '';
    if (!uid || (excludeUid && uid === excludeUid)) continue;
    const token = doc?.fields?.token?.stringValue;
    const platform = doc?.fields?.platform?.stringValue || 'android';
    if (typeof token === 'string' && token.trim().length >= 10) {
      results.push({ uid, token: token.trim(), platform });
    }
  }
  return results;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export async function getGoogleAccessToken(sa) {
  const cacheKey = `${sa.projectId}:${sa.clientEmail}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > nowSec + 120) {
    return cached.accessToken;
  }

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: OAUTH_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64Url(signer.sign(sa.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`OAuth token exchange failed (${response.status})`);
  }
  const data = await response.json();
  if (!data?.access_token) {
    throw new Error('OAuth token missing access_token');
  }
  const expiresIn = Number(data.expires_in) || 3600;
  tokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAt: nowSec + Math.min(expiresIn, 3000),
  });
  return data.access_token;
}

export function firestoreDocBase(projectId, databaseId) {
  const dbId = databaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

export async function isCaseMemberServer(sa, databaseId, caseId, uid) {
  const accessToken = await getGoogleAccessToken(sa);
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/members/${encodeURIComponent(uid)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return response.ok;
}

export async function savePushToken(sa, databaseId, caseId, uid, token, platform = 'android') {
  const accessToken = await getGoogleAccessToken(sa);
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/push_tokens/${encodeURIComponent(uid)}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        token: { stringValue: String(token) },
        platform: { stringValue: String(platform) },
        updatedAt: { timestampValue: new Date().toISOString() },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`Firestore savePushToken failed (${response.status})`);
  }
}

export async function listOtherPushTokens(sa, databaseId, caseId, excludeUid) {
  const accessToken = await getGoogleAccessToken(sa);
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/push_tokens?pageSize=20`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    if (response.status === 404) return [];
    throw new Error(`Firestore listOtherPushTokens failed (${response.status})`);
  }
  const json = await response.json();
  return extractTokensFromFirestoreList(json, excludeUid);
}

export async function deletePushToken(sa, databaseId, caseId, uid) {
  const accessToken = await getGoogleAccessToken(sa);
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/cases/${encodeURIComponent(caseId)}/push_tokens/${encodeURIComponent(uid)}`;
  await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => {});
}

export async function sendFcmNotification(sa, payload) {
  const accessToken = await getGoogleAccessToken(sa);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message: payload }),
  });
  if (response.ok) return { ok: true, unregistered: false };

  const errBody = await response.json().catch(() => null);
  const errorCode =
    errBody?.error?.details?.find?.((d) => typeof d?.errorCode === 'string')?.errorCode ||
    errBody?.error?.status ||
    '';
  const unregistered =
    response.status === 404 || errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT';
  return { ok: false, unregistered, status: response.status, errorCode };
}

export async function saveAiReport(sa, databaseId, report) {
  const accessToken = await getGoogleAccessToken(sa);
  const reportId = `rep_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const url = `${firestoreDocBase(sa.projectId, databaseId)}/ai_reports/${encodeURIComponent(reportId)}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        reporterUid: { stringValue: String(report?.reporterUid || '') },
        caseId: { stringValue: String(report?.caseId || '') },
        messageId: { stringValue: String(report?.messageId || '').slice(0, 64) },
        reason: { stringValue: String(report?.reason || 'other').slice(0, 40) },
        details: { stringValue: String(report?.details || '').slice(0, 400) },
        createdAt: { timestampValue: new Date().toISOString() },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`Firestore saveAiReport failed (${response.status})`);
  }
  return reportId;
}
