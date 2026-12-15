import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInAnonymously as firebaseSignInAnonymously,
  signInWithCredential,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile as firebaseUpdateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import firebaseConfig from '../firebase-applet-config.json';
import { describeStickerMessage } from './stickers.js';
import { sanitizeAttachmentStructuredData } from './attachments.js';
import { formatPauseAnnouncement, sanitizeReactionStructuredData } from './conflict-tools.js';
import { sanitizeVoiceStructuredData } from './voice.js';
import { decryptMessageText, encryptMessageText, isEncryptedText, loadRoomE2eeKey } from './e2ee.js';

const MEMBER_ALIAS_KEY = 'pipinky_member_aliases_v1';
let lastHealthWarmupAt = 0;

function readAliasMap() {
  try {
    const raw = globalThis.localStorage?.getItem(MEMBER_ALIAS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getMemberAlias(caseId, uid) {
  if (!caseId || !uid) return '';
  const map = readAliasMap();
  const val = map[`${caseId}:${uid}`];
  return typeof val === 'string' ? val.trim().slice(0, 60) : '';
}

export function saveMemberAlias(caseId, uid, displayName) {
  const clean = typeof displayName === 'string' ? displayName.trim().slice(0, 60) : '';
  if (!caseId || !uid || !clean) return;
  try {
    const map = readAliasMap();
    map[`${caseId}:${uid}`] = clean;
    globalThis.localStorage?.setItem(MEMBER_ALIAS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export function warmUpMediatorApi() {
  const now = Date.now();
  if (now - lastHealthWarmupAt < 60_000) return;
  lastHealthWarmupAt = now;
  const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
  const endpoint = apiBase ? `${apiBase}/api/health` : '/api/health';
  fetch(endpoint, { method: 'GET' }).catch(() => {});
}

function sanitizeSpecialStructuredData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.kind === 'member_alias') {
    const displayName = String(data.displayName || '').trim().slice(0, 60);
    const slotName = String(data.slotName || '').trim().slice(0, 60);
    const uid = String(data.uid || '').trim().slice(0, 128);
    if (!displayName || !uid) return null;
    return { kind: 'member_alias', slotName, displayName, uid };
  }
  if (data.kind === 'blind_entry') {
    const roundId = String(data.roundId || '').trim().slice(0, 64);
    const topic = String(data.topic || '').trim().slice(0, 120);
    const senderName = String(data.senderName || '').trim().slice(0, 60);
    const uid = String(data.uid || '').trim().slice(0, 128);
    if (!roundId || !uid) return null;
    return { kind: 'blind_entry', roundId, topic, senderName, uid };
  }
  return null;
}

async function decryptMappedMessage(mapped) {
  if (!mapped) return mapped;
  if (mapped.structured_data?.kind === 'member_alias' && mapped.structured_data.uid && mapped.structured_data.displayName) {
    saveMemberAlias(mapped.case_id, mapped.structured_data.uid, mapped.structured_data.displayName);
  }
  if (!isEncryptedText(mapped.message)) return mapped;
  const roomKey = loadRoomE2eeKey(mapped.case_id);
  const dec = await decryptMessageText(mapped.message, roomKey);
  return { ...mapped, message: dec.text, e2ee_encrypted: true, e2ee_locked: !dec.ok };
}

const app = initializeApp(firebaseConfig);
function createResilientDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}
export const db = createResilientDb();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const MODES = new Set(['auto', 'facilitate', 'reframe', 'needs', 'agreement', 'reality_check']);
const CASE_CODE_RE = /^MED-[A-F0-9]{6}$/;
export const CLIENT_CONTRACT_VERSION = '2026.12.1';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

let authReadyResolved = false;
let resolveAuthReady;
const authReadyPromise = new Promise((resolve) => {
  resolveAuthReady = resolve;
});
onAuthStateChanged(auth, (fbUser) => {
  if (!authReadyResolved) {
    authReadyResolved = true;
    resolveAuthReady(fbUser);
  }
});

let messageSeq = 0;
function nextMessageId() {
  messageSeq = (messageSeq + 1) % 100;
  return String(Date.now() * 100 + messageSeq);
}

function createUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const input = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashSecret(secret, salt = randomHex(12)) {
  const hex = await sha256Hex(`${salt}:${secret}`);
  return `${salt}$${hex}`;
}

async function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string' || !stored.includes('$')) return false;
  const [salt] = stored.split('$');
  const candidate = await hashSecret(secret, salt);
  return candidate === stored;
}

async function computeJoinKey(caseCode, password) {
  return sha256Hex(`join:${String(caseCode).trim().toUpperCase()}:${password}`);
}

function mapFirebaseUser(fbUser) {
  if (!fbUser) return null;
  return {
    id: fbUser.uid,
    email: fbUser.email || '',
    email_verified: Boolean(fbUser.emailVerified),
    is_anonymous: Boolean(fbUser.isAnonymous),
    user_metadata: {
      display_name: fbUser.displayName || fbUser.email || 'Účastník',
      avatar_url: fbUser.photoURL || '',
    },
  };
}

function toIso(ts, fallbackMs = Date.now()) {
  if (ts && typeof ts.toDate === 'function') return ts.toDate().toISOString();
  if (typeof ts === 'string') return ts;
  return new Date(fallbackMs).toISOString();
}

function mapCaseDoc(data) {
  return {
    id: data.id,
    case_code: data.caseCode,
    title: data.title,
    participants: Array.isArray(data.participants) ? [...data.participants] : [],
    phase: data.phase || 'intake',
    pace_status: data.paceStatus || 'calm',
    temperature_score: Number(data.temperatureScore ?? 20),
    case_memory: data.caseMemory || { facts: [], needs: {}, open_questions: [] },
    last_mediator_at: Number(data.lastMediatorAt ?? 0),
    created_at: toIso(data.createdAt),
    last_activity_at: toIso(data.updatedAt),
  };
}

function mapMessageDoc(data) {
  return {
    id: String(data.id),
    case_id: data.caseId,
    sender_id: data.senderId ?? null,
    sender_name: data.senderName,
    message: data.message,
    is_mediator: Boolean(data.isMediator),
    message_type: data.messageType || 'chat',
    structured_data: data.structuredData ?? null,
    agreement_id: data.agreementId ?? null,
    created_at: toIso(data.createdAt, Number(data.createdAtMs) || Date.now()),
  };
}

function mapAgreementDoc(data) {
  return {
    id: String(data.id),
    case_id: data.caseId,
    proposal_text: data.proposalText,
    accepted_by: Array.isArray(data.acceptedBy) ? [...data.acceptedBy] : [],
    status: data.status || 'pending',
    created_at: toIso(data.createdAt),
  };
}

function buildError(message) {
  return { message };
}

function buildFunctionError(message, status, extra = {}) {
  return {
    message: 'Edge Function returned a non-2xx status code',
    context: new Response(JSON.stringify({ error: message, ...extra }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  };
}

function isPermissionError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return code === 'permission-denied' || /missing or insufficient permissions/i.test(msg);
}

async function requestGeminiMediator({
  idToken,
  caseRecord = null,
  messages = [],
  mode = 'auto',
  action,
  userQuestion = '',
  draftMessage = '',
  transcriptText = '',
}) {
  const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
  const endpoint = !apiBase
    ? '/api/mediate'
    : /\/(api\/mediate|functions\/v1\/mediate)$/i.test(apiBase)
      ? apiBase
      : `${apiBase}/api/mediate`;
  const requestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      clientVersion: CLIENT_CONTRACT_VERSION,
      caseId: caseRecord?.id || '',
      action,
      mode,
      currentPhase: caseRecord?.phase || 'intake',
      title: caseRecord?.title || 'Skopírovaný rozhovor',
      participants: caseRecord?.participants || [],
      caseMemory: caseRecord?.case_memory || {},
      messages: messages.slice(-12).map((m) => ({
        sender_name: m.sender_name,
        message: describeStickerMessage(m.message),
        is_mediator: m.is_mediator,
      })),
      userQuestion,
      draftMessage,
      transcriptText,
    }),
  };

  let response;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetch(endpoint, requestInit);
      if (attempt === 0 && (response.status === 502 || response.status === 503 || response.status === 504)) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      break;
    } catch (err) {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      throw err;
    }
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok || !payload?.result) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      (response.status === 404
        ? 'AI mediátor vyžaduje serverovú časť aplikácie (spustite aplikáciu cez AI Studio alebo nastavte VITE_MEDIATOR_API_URL).'
        : 'AI mediátor momentálne neodpovedá. Skúste to znova o chvíľu.');
    const retryAfter = Number(payload?.retry_after || 0);
    return {
      result: null,
      fsmPhase: '',
      error: buildFunctionError(message, response.status || 502, retryAfter > 0 ? { retry_after: retryAfter } : {}),
    };
  }
  return {
    result: payload.result,
    fsmPhase: typeof payload.fsm_phase === 'string' ? payload.fsm_phase : '',
    error: null,
  };
}

export function createFirebaseClient() {
  const agreementCaseMap = new Map();
  const warmApiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
  if (warmApiBase && typeof fetch === 'function' && !/\/functions\/v1\/mediate$/i.test(warmApiBase)) {
    const healthUrl = `${warmApiBase.replace(/\/api\/mediate$/i, '')}/api/health`;
    fetch(healthUrl, { method: 'GET', mode: 'cors' }).catch(() => {});
  }
  let lastOwnMessageAt = 0;
  let lastCoachAt = 0;

  async function requireVerifiedUser() {
    await authReadyPromise;
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Najprv vstúpte cez prezývku alebo Google účet.');
    }
    return mapFirebaseUser(fbUser);
  }

  async function generateUniqueCaseCode() {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const code = `MED-${randomHex(3).toUpperCase()}`;
      const path = `case_invites/${code}`;
      try {
        const snap = await getDoc(doc(db, 'case_invites', code));
        if (!snap.exists()) return code;
      } catch (error) {
        if (isPermissionError(error)) handleFirestoreError(error, OperationType.GET, path);
        throw error;
      }
    }
    throw new Error('Nepodarilo sa vygenerovať kód prípadu.');
  }

  const clientAuth = {
    async getSession() {
      await authReadyPromise;
      const user = mapFirebaseUser(auth.currentUser);
      return { data: { session: user ? { user } : null }, error: null };
    },
    async signInWithGoogle() {
      try {
        if (Capacitor?.isNativePlatform?.()) {
          const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
          let nativeResult;
          try {
            nativeResult = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: true });
          } catch (nativeErr) {
            const msg = String(nativeErr?.message || nativeErr || '');
            const isCanceled = /cancel|12501|GetCredentialCancellationException/i.test(msg);
            if (isCanceled) throw nativeErr;
            nativeResult = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false });
          }
          const idToken = nativeResult?.credential?.idToken;
          if (!idToken) {
            throw new Error('Prihlásenie cez Google nevrátilo overovací token.');
          }
          const credential = GoogleAuthProvider.credential(idToken);
          const result = await signInWithCredential(auth, credential);
          const user = mapFirebaseUser(result.user);
          return { data: { user, session: user ? { user } : null }, error: null };
        }

        const result = await signInWithPopup(auth, googleProvider);
        const user = mapFirebaseUser(result.user);
        return { data: { user, session: user ? { user } : null }, error: null };
      } catch (error) {
        const rawMessage = String(error?.message || '');
        if (
          error?.code === 'auth/popup-closed-by-user' ||
          error?.code === 'auth/cancelled-popup-request' ||
          /cancel|12501|GetCredentialCancellationException/i.test(rawMessage)
        ) {
          return { data: { user: null, session: null }, error: buildError('Prihlásenie cez Google bolo zrušené.') };
        }
        if (error?.code === 'auth/popup-blocked') {
          return {
            data: { user: null, session: null },
            error: buildError('Prehliadač zablokoval prihlasovacie okno Google. Kliknite na tlačidlo „Prihlásiť sa cez Google“.'),
          };
        }
        if (error?.code === 'auth/unauthorized-domain') {
          return {
            data: { user: null, session: null },
            error: buildError(
              `Doména ${window.location.hostname} zatiaľ nie je povolená vo Firebase Console (Authentication → Settings → Authorized domains).`,
            ),
          };
        }
        return { data: { user: null, session: null }, error: buildError(error?.message || 'Prihlásenie cez Google zlyhalo.') };
      }
    },
    async signInAnonymously({ options } = {}) {
      const preferredName = String(options?.data?.display_name || '').trim().slice(0, 40);
      try {
        const result = await firebaseSignInAnonymously(auth);
        if (preferredName && result?.user) {
          await firebaseUpdateProfile(result.user, { displayName: preferredName }).catch(() => {});
        }
        const user = mapFirebaseUser(auth.currentUser || result?.user);
        return { data: { user, session: user ? { user } : null }, error: null };
      } catch (error) {
        const code = String(error?.code || '');
        if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
          return {
            data: { user: null, session: null },
            error: buildError(
              'Rýchly vstup cez prezývku vyžaduje zapnúť Anonymous prihlásenie vo Firebase Console (Authentication → Sign-in method → Anonymous). Zatiaľ použite tlačidlo Google nižšie.',
            ),
          };
        }
        return {
          data: { user: null, session: null },
          error: buildError(error?.message || 'Vstup cez prezývku zlyhal.'),
        };
      }
    },
    async signOut() {
      await firebaseSignOut(auth);
      if (Capacitor?.isNativePlatform?.()) {
        try {
          const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
          await FirebaseAuthentication.signOut();
        } catch {
          /* Ignore native sign-out errors. */
        }
      }
      return { error: null };
    },
    onAuthStateChange(callback) {
      const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
        const user = mapFirebaseUser(fbUser);
        callback(user ? 'SIGNED_IN' : 'SIGNED_OUT', user ? { user } : null);
      });
      return { data: { subscription: { unsubscribe } } };
    },
  };

  async function rpc(name, params = {}) {
    try {
      const user = await requireVerifiedUser();

      if (name === 'create_conflict_case') {
        const title = typeof params.p_title === 'string' ? params.p_title.trim() : '';
        const password = typeof params.p_password === 'string' ? params.p_password : '';
        const participants = Array.isArray(params.p_participants)
          ? params.p_participants.map((n) => String(n || '').trim())
          : [];
        const creatorName = typeof params.p_creator_name === 'string' ? params.p_creator_name.trim() : '';
        const creatorPin = typeof params.p_creator_pin === 'string' ? params.p_creator_pin.trim() : '';

        if (title.length < 2 || title.length > 100) {
          return { data: null, error: buildError('Názov témy musí mať 2 až 100 znakov.') };
        }
        const pwBytes = new TextEncoder().encode(password).length;
        if (!password || pwBytes > 72) {
          return { data: null, error: buildError('Password must be between 1 and 72 bytes') };
        }
        if (creatorPin && (creatorPin.length < 4 || creatorPin.length > 12)) {
          return { data: null, error: buildError('PIN must be between 4 and 12 characters') };
        }
        const validParticipants =
          participants.length >= 2 &&
          participants.length <= 8 &&
          participants.every((n) => n.length >= 1 && n.length <= 60) &&
          new Set(participants).size === participants.length &&
          participants.includes(creatorName);
        if (!validParticipants) {
          return {
            data: null,
            error: buildError('Participants must have distinct, non-empty names and include the creator'),
          };
        }

        const caseId = createUuid();
        const caseCode = await generateUniqueCaseCode();
        const [joinKey, passwordHash, pinHash] = await Promise.all([
          computeJoinKey(caseCode, password),
          hashSecret(password),
          creatorPin ? hashSecret(creatorPin) : Promise.resolve(''),
        ]);

        const pinHashes = pinHash ? { [creatorName]: pinHash } : {};
        const protectedNames = pinHash ? [creatorName] : [];
        const batch = writeBatch(db);
        const nowTs = serverTimestamp();

        batch.set(doc(db, 'cases', caseId), {
          id: caseId,
          caseCode,
          title,
          joinKey,
          participants,
          phase: 'intake',
          paceStatus: 'calm',
          temperatureScore: 20,
          caseMemory: { facts: [], needs: {}, open_questions: [] },
          lastMediatorAt: 0,
          creatorUid: user.id,
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        batch.set(doc(db, 'case_invites', caseCode), {
          caseId,
          caseCode,
          title,
          passwordHash,
          participants,
          occupiedNames: [creatorName],
          protectedNames,
          pinHashes,
          creatorUid: user.id,
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        batch.set(doc(db, 'cases', caseId, 'members', user.id), {
          uid: user.id,
          caseId,
          participantName: creatorName,
          joinProof: joinKey,
          online: true,
          joinedAt: nowTs,
          updatedAt: nowTs,
        });

        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `cases/${caseId}`);
        }

        return {
          data: {
            id: caseId,
            case_code: caseCode,
            title,
            participants,
            phase: 'intake',
            temperature_score: 20,
            pace_status: 'calm',
          },
          error: null,
        };
      }

      if (name === 'join_conflict_case') {
        const code = typeof params.p_case_code === 'string' ? params.p_case_code.trim().toUpperCase() : '';
        const password = typeof params.p_password === 'string' ? params.p_password : '';
        const participantName = params.p_participant_name ?? null;
        const customDisplayName =
          typeof params.p_display_name === 'string'
            ? params.p_display_name.trim().slice(0, 60)
            : '';
        const memberDisplayName = customDisplayName || participantName;
        const participantPin = typeof params.p_participant_pin === 'string' ? params.p_participant_pin.trim() : '';
        const pwBytes = new TextEncoder().encode(password).length;

        if (!CASE_CODE_RE.test(code) || !password || pwBytes > 72) {
          return { data: null, error: buildError('Invalid case code or password') };
        }

        const invitePath = `case_invites/${code}`;
        let inviteSnap;
        try {
          inviteSnap = await getDoc(doc(db, 'case_invites', code));
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, invitePath);
        }
        if (!inviteSnap.exists()) {
          return { data: null, error: buildError('Invalid case code or password') };
        }

        const invite = inviteSnap.data();
        const passwordOk = await verifySecret(password, invite.passwordHash);
        if (!passwordOk) {
          return { data: null, error: buildError('Invalid case code or password') };
        }

        const baseResult = {
          id: invite.caseId,
          case_code: invite.caseCode,
          title: invite.title,
          participants: [...(invite.participants || [])],
          phase: 'intake',
          temperature_score: 20,
          pace_status: 'calm',
        };

        if (participantName === null) {
          return {
            data: {
              ...baseResult,
              occupied_names: [...(invite.occupiedNames || [])].sort(),
              protected_names: [...(invite.protectedNames || [])].sort(),
            },
            error: null,
          };
        }

        if (!baseResult.participants.includes(participantName)) {
          return { data: null, error: buildError('Participant name is not listed in this case') };
        }

        const existingPinHashes = { ...(invite.pinHashes || {}) };
        const existingPinHash = existingPinHashes[participantName];
        if (existingPinHash) {
          if (!participantPin || !(await verifySecret(participantPin, existingPinHash))) {
            return { data: null, error: buildError('Invalid personal PIN') };
          }
        } else if (participantPin) {
          if (participantPin.length < 4 || participantPin.length > 12) {
            return { data: null, error: buildError('PIN must be between 4 and 12 characters') };
          }
          existingPinHashes[participantName] = await hashSecret(participantPin);
        }

        const joinProof = await computeJoinKey(code, password);
        const memberRef = doc(db, 'cases', invite.caseId, 'members', user.id);

        let alreadyMember = false;
        let previousName = null;
        try {
          const existingMemberSnap = await getDoc(memberRef);
          if (existingMemberSnap.exists()) {
            alreadyMember = true;
            previousName = existingMemberSnap.data()?.participantName || null;
          }
        } catch (error) {
          if (!isPermissionError(error)) {
            handleFirestoreError(error, OperationType.GET, `cases/${invite.caseId}/members/${user.id}`);
          }
          alreadyMember = false;
        }

        const occupiedSet = new Set(Array.isArray(invite.occupiedNames) ? invite.occupiedNames : []);
        if (previousName && previousName !== participantName) occupiedSet.delete(previousName);
        occupiedSet.add(participantName);
        const nextOccupied = [...occupiedSet].slice(0, 8);
        const nextProtected = Object.keys(existingPinHashes).slice(0, 8);

        const batch = writeBatch(db);
        const nowTs = serverTimestamp();
        if (alreadyMember) {
          batch.update(memberRef, {
            participantName,
            online: true,
            updatedAt: nowTs,
          });
        } else {
          batch.set(memberRef, {
            uid: user.id,
            caseId: invite.caseId,
            participantName,
            joinProof,
            online: true,
            joinedAt: nowTs,
            updatedAt: nowTs,
          });
        }

        batch.update(doc(db, 'case_invites', code), {
          occupiedNames: nextOccupied,
          protectedNames: nextProtected,
          pinHashes: existingPinHashes,
          updatedAt: nowTs,
        });

        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `cases/${invite.caseId}/members/${user.id}`);
        }

        if (customDisplayName && customDisplayName !== participantName) {
          saveMemberAlias(invite.caseId, user.id, customDisplayName);
          const aliasMsgId = nextMessageId();
          const aliasBatch = writeBatch(db);
          aliasBatch.set(doc(db, 'cases', invite.caseId, 'messages', aliasMsgId), {
            id: aliasMsgId,
            caseId: invite.caseId,
            authorUid: user.id,
            senderId: user.id,
            senderName: customDisplayName,
            message: `${customDisplayName} sa pripojil/a do rozhovoru.`,
            isMediator: false,
            messageType: 'system',
            agreementId: null,
            structuredData: {
              kind: 'member_alias',
              slotName: participantName,
              displayName: customDisplayName,
              uid: user.id,
            },
            createdAtMs: Date.now(),
            createdAt: serverTimestamp(),
          });
          await aliasBatch.commit().catch(() => {});
        }

        return { data: { ...baseResult, display_name: memberDisplayName, slot_name: participantName }, error: null };
      }

      if (name === 'propose_agreement') {
        const caseId = params.p_case_id;
        const text = typeof params.p_proposal_text === 'string' ? params.p_proposal_text.trim() : '';
        if (text.length < 5 || text.length > 4000) {
          return {
            data: null,
            error: buildError('Agreement proposal must be between 5 and 4000 characters'),
          };
        }

        let caseSnap;
        let memberSnap;
        try {
          [caseSnap, memberSnap] = await Promise.all([
            getDoc(doc(db, 'cases', caseId)),
            getDoc(doc(db, 'cases', caseId, 'members', user.id)),
          ]);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `cases/${caseId}`);
        }
        if (!caseSnap.exists() || !memberSnap.exists()) {
          return { data: null, error: buildError('Case membership is required') };
        }

        const caseData = caseSnap.data();
        const participantName = memberSnap.data().participantName;
        const agreementId = createUuid();
        const messageId = nextMessageId();
        const nowMs = Date.now();
        const nowTs = serverTimestamp();

        const batch = writeBatch(db);
        batch.set(doc(db, 'cases', caseId, 'agreements', agreementId), {
          id: agreementId,
          caseId,
          authorUid: user.id,
          proposalText: text,
          acceptedBy: [participantName],
          status: 'pending',
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        batch.set(doc(db, 'cases', caseId, 'messages', messageId), {
          id: messageId,
          caseId,
          authorUid: user.id,
          senderId: null,
          senderName: participantName,
          message: `${participantName} navrhuje dohodu na spoločné posúdenie.`,
          isMediator: false,
          messageType: 'agreement',
          agreementId,
          structuredData: null,
          createdAtMs: nowMs,
          createdAt: nowTs,
        });

        batch.update(doc(db, 'cases', caseId), {
          phase: caseData.phase === 'resolved' ? 'resolved' : 'compromise',
          updatedAt: nowTs,
        });

        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `cases/${caseId}/agreements/${agreementId}`);
        }

        agreementCaseMap.set(agreementId, caseId);
        return {
          data: {
            id: agreementId,
            case_id: caseId,
            proposal_text: text,
            accepted_by: [participantName],
            status: 'pending',
            created_at: new Date(nowMs).toISOString(),
          },
          error: null,
        };
      }

      if (name === 'respond_to_agreement') {
        const agreementId = params.p_agreement_id;
        const accept = params.p_accept;
        const caseId = params.p_case_id || agreementCaseMap.get(agreementId);
        if (typeof accept !== 'boolean') {
          return { data: null, error: buildError('Agreement response is required') };
        }
        if (!caseId) {
          return { data: null, error: buildError('Agreement not found') };
        }

        let caseSnap;
        let memberSnap;
        let agreementSnap;
        try {
          [caseSnap, memberSnap, agreementSnap] = await Promise.all([
            getDoc(doc(db, 'cases', caseId)),
            getDoc(doc(db, 'cases', caseId, 'members', user.id)),
            getDoc(doc(db, 'cases', caseId, 'agreements', agreementId)),
          ]);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `cases/${caseId}/agreements/${agreementId}`);
        }

        if (!agreementSnap.exists()) return { data: null, error: buildError('Agreement not found') };
        if (!caseSnap.exists() || !memberSnap.exists()) {
          return { data: null, error: buildError('Case membership is required') };
        }

        const agreement = agreementSnap.data();
        if (agreement.status !== 'pending') {
          return { data: null, error: buildError('Agreement is no longer pending') };
        }

        const caseData = caseSnap.data();
        const participantName = memberSnap.data().participantName;
        const acceptedBy = Array.isArray(agreement.acceptedBy) ? [...agreement.acceptedBy] : [];
        let nextStatus = 'pending';
        let caseResolved = false;

        let joinedNames = [];
        try {
          const membersSnap = await getDocs(query(collection(db, 'cases', caseId, 'members'), limit(20)));
          joinedNames = [
            ...new Set(
              membersSnap.docs
                .map((d) => String(d.data()?.participantName || '').trim())
                .filter(Boolean),
            ),
          ];
        } catch {
          // Best-effort member listing; fall back cleanly if unavailable.
        }
        const requiredParticipants =
          joinedNames.length >= 2 ? joinedNames : (caseData.participants || []).slice(0, 2);

        if (accept) {
          if (!acceptedBy.includes(participantName)) acceptedBy.push(participantName);
          if (requiredParticipants.length > 0 && requiredParticipants.every((p) => acceptedBy.includes(p))) {
            nextStatus = 'accepted';
            caseResolved = true;
          }
        } else {
          nextStatus = 'rejected';
        }

        const batch = writeBatch(db);
        const nowTs = serverTimestamp();
        batch.update(doc(db, 'cases', caseId, 'agreements', agreementId), {
          acceptedBy: acceptedBy.slice(0, 8),
          status: nextStatus,
          updatedAt: nowTs,
        });
        if (caseResolved) {
          batch.update(doc(db, 'cases', caseId), {
            phase: 'resolved',
            updatedAt: nowTs,
          });
        } else {
          batch.update(doc(db, 'cases', caseId), {
            updatedAt: nowTs,
          });
        }

        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `cases/${caseId}/agreements/${agreementId}`);
        }

        return {
          data: {
            id: agreementId,
            case_id: caseId,
            proposal_text: agreement.proposalText,
            accepted_by: acceptedBy,
            status: nextStatus,
            created_at: toIso(agreement.createdAt),
          },
          error: null,
        };
      }

      if (name === 'announce_pause') {
        const caseId = params.p_case_id;
        const minutes = Math.max(1, Math.min(15, Number(params.p_minutes) || 1));
        let memberSnap;
        try {
          memberSnap = await getDoc(doc(db, 'cases', caseId, 'members', user.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `cases/${caseId}/members/${user.id}`);
        }
        if (!memberSnap.exists()) {
          return { data: null, error: buildError('Case membership is required') };
        }
        const participantName = memberSnap.data().participantName;
        const messageId = nextMessageId();
        const nowMs = Date.now();
        const nowTs = serverTimestamp();

        const batch = writeBatch(db);
        batch.set(doc(db, 'cases', caseId, 'messages', messageId), {
          id: messageId,
          caseId,
          authorUid: user.id,
          senderId: null,
          senderName: 'Systém',
          message: formatPauseAnnouncement(participantName, minutes),
          isMediator: false,
          messageType: 'system',
          agreementId: null,
          structuredData: null,
          createdAtMs: nowMs,
          createdAt: nowTs,
        });
        batch.update(doc(db, 'cases', caseId), { updatedAt: nowTs });

        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `cases/${caseId}/messages/${messageId}`);
        }
        return { data: null, error: null };
      }

      if (name === 'delete_conflict_case') {
        const caseId = params.p_case_id;
        let caseSnap;
        try {
          caseSnap = await getDoc(doc(db, 'cases', caseId));
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `cases/${caseId}`);
        }
        if (!caseSnap.exists()) return { data: false, error: null };
        const caseCode = caseSnap.data().caseCode;

        const [msgSnaps, agSnaps, memberSnaps] = await Promise.all([
          getDocs(query(collection(db, 'cases', caseId, 'messages'), limit(300))),
          getDocs(query(collection(db, 'cases', caseId, 'agreements'), limit(100))),
          getDocs(query(collection(db, 'cases', caseId, 'members'), limit(20))),
        ]).catch((error) => handleFirestoreError(error, OperationType.LIST, `cases/${caseId}`));

        const batch = writeBatch(db);
        msgSnaps.forEach((d) => batch.delete(d.ref));
        agSnaps.forEach((d) => batch.delete(d.ref));
        if (caseCode) batch.delete(doc(db, 'case_invites', caseCode));
        batch.delete(doc(db, 'cases', caseId));
        memberSnaps.forEach((d) => {
          if (d.id !== user.id) batch.delete(d.ref);
        });
        try {
          await batch.commit();
          // Delete self membership last so isCaseMember(caseId) stays true for the batch above.
          const selfMemberRef = doc(db, 'cases', caseId, 'members', user.id);
          const finalBatch = writeBatch(db);
          finalBatch.delete(selfMemberRef);
          await finalBatch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `cases/${caseId}`);
        }
        return { data: true, error: null };
      }

      return { data: null, error: buildError(`Neznáma funkcia: ${name}`) };
    } catch (error) {
      return { data: null, error: buildError(error?.message || 'Operácia zlyhala.') };
    }
  }

  function from(table) {
    const filters = [];
    let orderSpec = null;
    let maxRows = null;
    let singleMode = false;

    const getFilter = (col, op = 'eq') => filters.find((f) => f.col === col && f.op === op)?.val;

    const executeSelect = async () => {
      try {
        const user = await requireVerifiedUser();

        if (table === 'conflict_cases') {
          const caseId = getFilter('id');
          if (!caseId) return { data: singleMode ? null : [], error: null };
          const path = `cases/${caseId}`;
          let snap;
          try {
            snap = await getDoc(doc(db, 'cases', caseId));
          } catch (error) {
            if (isPermissionError(error)) return { data: singleMode ? null : [], error: null };
            handleFirestoreError(error, OperationType.GET, path);
          }
          const mapped = snap.exists() ? mapCaseDoc(snap.data()) : null;
          return { data: singleMode ? mapped : mapped ? [mapped] : [], error: null };
        }

        if (table === 'case_members') {
          const caseId = getFilter('case_id');
          const userId = getFilter('user_id') || user.id;
          if (!caseId) return { data: singleMode ? null : [], error: null };
          const path = `cases/${caseId}/members/${userId}`;
          let snap;
          try {
            snap = await getDoc(doc(db, 'cases', caseId, 'members', userId));
          } catch (error) {
            if (isPermissionError(error)) return { data: singleMode ? null : [], error: null };
            handleFirestoreError(error, OperationType.GET, path);
          }
          const rawSlotName = snap.exists() ? snap.data().participantName : '';
          const row = snap.exists()
            ? {
                case_id: snap.data().caseId,
                user_id: snap.data().uid,
                slot_name: rawSlotName,
                participant_name: getMemberAlias(caseId, userId) || rawSlotName,
                joined_at: toIso(snap.data().joinedAt),
              }
            : null;
          return { data: singleMode ? row : row ? [row] : [], error: null };
        }

        if (table === 'chat_messages') {
          const caseId = getFilter('case_id');
          if (!caseId) return { data: [], error: null };
          const path = `cases/${caseId}/messages`;
          const dir = orderSpec && orderSpec.ascending === false ? 'desc' : 'asc';
          const fetchLimit = Math.min(300, Math.max(1, maxRows || 150));
          let snaps;
          try {
            snaps = await getDocs(
              query(collection(db, 'cases', caseId, 'messages'), orderBy('createdAtMs', dir), limit(fetchLimit)),
            );
          } catch (error) {
            handleFirestoreError(error, OperationType.LIST, path);
          }
          let rows = snaps.docs.map((d) => mapMessageDoc(d.data()));
          for (const f of filters) {
            if (f.col === 'id' && f.op === 'lte') rows = rows.filter((r) => Number(r.id) <= Number(f.val));
            if (f.col === 'id' && f.op === 'gt') rows = rows.filter((r) => Number(r.id) > Number(f.val));
          }
          if (orderSpec?.col === 'id') {
            rows.sort((a, b) => (orderSpec.ascending ? Number(a.id) - Number(b.id) : Number(b.id) - Number(a.id)));
          }
          if (maxRows !== null) rows = rows.slice(0, maxRows);
          rows = await Promise.all(rows.map(decryptMappedMessage));
          return { data: singleMode ? rows[0] ?? null : rows, error: null };
        }

        if (table === 'case_agreements') {
          const caseId = getFilter('case_id');
          if (!caseId) return { data: [], error: null };
          const path = `cases/${caseId}/agreements`;
          const fetchLimit = Math.min(100, Math.max(1, maxRows || 50));
          let snaps;
          try {
            snaps = await getDocs(query(collection(db, 'cases', caseId, 'agreements'), limit(fetchLimit)));
          } catch (error) {
            handleFirestoreError(error, OperationType.LIST, path);
          }
          let rows = snaps.docs.map((d) => {
            const mapped = mapAgreementDoc(d.data());
            agreementCaseMap.set(mapped.id, mapped.case_id);
            return mapped;
          });
          for (const f of filters) {
            if (f.col === 'status' && f.op === 'eq') rows = rows.filter((r) => r.status === f.val);
            if (f.col === 'id' && f.op === 'gt') rows = rows.filter((r) => String(r.id) > String(f.val));
          }
          if (orderSpec?.col === 'id') {
            rows.sort((a, b) =>
              orderSpec.ascending
                ? String(a.id).localeCompare(String(b.id))
                : String(b.id).localeCompare(String(a.id)),
            );
          }
          if (maxRows !== null) rows = rows.slice(0, maxRows);
          return { data: singleMode ? rows[0] ?? null : rows, error: null };
        }

        return { data: singleMode ? null : [], error: null };
      } catch (error) {
        return { data: null, error: buildError(error?.message || 'Čítanie údajov zlyhalo.') };
      }
    };

    const builder = {
      select() {
        return builder;
      },
      eq(col, val) {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      lte(col, val) {
        filters.push({ op: 'lte', col, val });
        return builder;
      },
      gt(col, val) {
        filters.push({ op: 'gt', col, val });
        return builder;
      },
      order(col, { ascending = true } = {}) {
        orderSpec = { col, ascending };
        return builder;
      },
      limit(count) {
        maxRows = count;
        return builder;
      },
      maybeSingle() {
        singleMode = true;
        return executeSelect();
      },
      then(resolve, reject) {
        return executeSelect().then(resolve, reject);
      },
      async insert(payload) {
        try {
          const user = await requireVerifiedUser();
          if (table !== 'chat_messages') {
            return { data: null, error: buildError('Nepodporovaná operácia.') };
          }
          const text = typeof payload.message === 'string' ? payload.message.trim() : '';
          if (!text) return { data: null, error: buildError('Správa nemôže byť prázdna.') };
          if (text.length > 2000) return { data: null, error: buildError('Správa je príliš dlhá.') };

          const now = Date.now();
          if (now - lastOwnMessageAt < 1000) {
            return { data: null, error: buildError('Posielaš správy príliš rýchlo. Počkaj chvíľu.') };
          }

          const caseId = payload.case_id;
          let caseSnap;
          let memberSnap;
          try {
            [caseSnap, memberSnap] = await Promise.all([
              getDoc(doc(db, 'cases', caseId)),
              getDoc(doc(db, 'cases', caseId, 'members', user.id)),
            ]);
          } catch (error) {
            handleFirestoreError(error, OperationType.GET, `cases/${caseId}`);
          }
          if (!caseSnap.exists() || !memberSnap.exists() || payload.sender_id !== user.id) {
            return { data: null, error: buildError('Case membership is required to send messages') };
          }

          const validatedStructured = payload.structured_data
            ? sanitizeSpecialStructuredData(payload.structured_data) ||
              sanitizeVoiceStructuredData(payload.structured_data) ||
              sanitizeAttachmentStructuredData(payload.structured_data) ||
              sanitizeReactionStructuredData(payload.structured_data)
            : null;
          if (payload.structured_data && !validatedStructured) {
            return { data: null, error: buildError('Príloha je príliš veľká alebo má nepodporovaný formát.') };
          }

          const customSenderName =
            typeof payload.sender_name === 'string' ? payload.sender_name.trim().slice(0, 60) : '';
          const participantName =
            customSenderName || getMemberAlias(caseId, user.id) || memberSnap.data().participantName;
          const roomKey = loadRoomE2eeKey(caseId);
          let storedText = text;
          if (roomKey && !isEncryptedText(text)) {
            storedText = await encryptMessageText(text, roomKey);
            if (storedText.length > 2000) {
              return {
                data: null,
                error: buildError('Šifrovaná správa presiahla limit znakov — skráť text približne na 1 400 znakov.'),
              };
            }
          }
          const messageId = nextMessageId();
          const nowTs = serverTimestamp();

          const batch = writeBatch(db);
          batch.set(doc(db, 'cases', caseId, 'messages', messageId), {
            id: messageId,
            caseId,
            authorUid: user.id,
            senderId: user.id,
            senderName: participantName,
            message: storedText,
            isMediator: false,
            messageType: 'chat',
            agreementId: null,
            structuredData: validatedStructured,
            createdAtMs: now,
            createdAt: nowTs,
          });

          if (caseSnap.data().phase === 'intake') {
            batch.update(doc(db, 'cases', caseId), { phase: 'exploration', updatedAt: nowTs });
          } else {
            batch.update(doc(db, 'cases', caseId), { updatedAt: nowTs });
          }

          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, `cases/${caseId}/messages/${messageId}`);
          }

          lastOwnMessageAt = now;
          return {
            data: {
              id: messageId,
              case_id: caseId,
              sender_id: user.id,
              sender_name: participantName,
              message: text,
              is_mediator: false,
              message_type: 'chat',
              structured_data: validatedStructured,
              agreement_id: null,
              created_at: new Date(now).toISOString(),
            },
            error: null,
          };
        } catch (error) {
          return { data: null, error: buildError(error?.message || 'Správu sa nepodarilo odoslať.') };
        }
      },
    };
    return builder;
  }

  function channel(channelName) {
    const caseId = channelName.startsWith('case:') ? channelName.slice(5) : '';
    const dbHandlers = [];
    const presenceHandlers = [];
    const unsubscribers = [];
    let currentPeers = {};
    let currentMembers = [];
    const peerTypingMap = new Map();
    let initialMembersLoaded = false;
    let lastPulseSentAt = 0;
    let active = true;

    function clearPeerTyping(uid) {
      if (!uid || !peerTypingMap.has(uid)) return false;
      clearTimeout(peerTypingMap.get(uid));
      peerTypingMap.delete(uid);
      currentMembers = currentMembers.map((m) => (m.uid === uid ? { ...m, typing: false } : m));
      if (Array.isArray(currentPeers[uid])) {
        currentPeers[uid] = currentPeers[uid].map((p) => ({ ...p, typing: false }));
      }
      return true;
    }

    function dispatch(table, eventType, newRow, oldRow = null) {
      for (const { config, callback } of dbHandlers) {
        if (config.table !== table) continue;
        if (config.event !== '*' && config.event !== eventType) continue;
        callback({ eventType, new: newRow, old: oldRow });
      }
    }

    const ch = {
      on(type, config, callback) {
        if (type === 'postgres_changes') dbHandlers.push({ config, callback });
        else if (type === 'presence' && config?.event === 'sync') presenceHandlers.push(callback);
        return ch;
      },
      async track() {
        const uid = auth.currentUser?.uid;
        if (!uid || !caseId) return 'ok';
        const path = `cases/${caseId}/members/${uid}`;
        try {
          await updateDoc(doc(db, 'cases', caseId, 'members', uid), {
            online: true,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          if (!isPermissionError(error)) {
            handleFirestoreError(error, OperationType.UPDATE, path);
          }
        }
        return 'ok';
      },
      async sendTypingPulse() {
        const uid = auth.currentUser?.uid;
        if (!uid || !caseId || !active) return;
        const now = Date.now();
        if (now - lastPulseSentAt < 3500) return;
        lastPulseSentAt = now;
        try {
          await updateDoc(doc(db, 'cases', caseId, 'members', uid), {
            online: true,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-fatal typing presence pulse.
        }
      },
      presenceState() {
        return currentPeers;
      },
      membersState() {
        return [...currentMembers];
      },
      subscribe(statusCallback) {
        if (!caseId || !auth.currentUser) {
          if (typeof statusCallback === 'function') setTimeout(() => statusCallback('CHANNEL_ERROR'), 0);
          return ch;
        }

        let initialCaseSeen = false;
        const casePath = `cases/${caseId}`;
        unsubscribers.push(
          onSnapshot(
            doc(db, 'cases', caseId),
            (snap) => {
              if (!active) return;
              if (!snap.exists()) {
                if (initialCaseSeen) dispatch('conflict_cases', 'DELETE', null, { id: caseId });
                return;
              }
              initialCaseSeen = true;
              dispatch('conflict_cases', 'UPDATE', mapCaseDoc(snap.data()));
            },
            (error) => {
              if (!active) return;
              if (isPermissionError(error) && initialCaseSeen) {
                dispatch('conflict_cases', 'DELETE', null, { id: caseId });
                return;
              }
              handleFirestoreError(error, OperationType.GET, casePath);
            },
          ),
        );

        const messagesPath = `cases/${caseId}/messages`;
        unsubscribers.push(
          onSnapshot(
            query(collection(db, 'cases', caseId, 'messages'), orderBy('createdAtMs', 'asc'), limit(150)),
            (snapshot) => {
              if (!active) return;
              snapshot.docChanges().forEach((change) => {
                const mapped = mapMessageDoc(change.doc.data());
                if (change.type === 'added' && mapped.sender_id && clearPeerTyping(mapped.sender_id)) {
                  presenceHandlers.forEach((cb) => cb());
                }
                void decryptMappedMessage(mapped).then((decrypted) => {
                  if (!active) return;
                  if (change.type === 'added') dispatch('chat_messages', 'INSERT', decrypted);
                  else if (change.type === 'modified') dispatch('chat_messages', 'UPDATE', decrypted);
                  else if (change.type === 'removed') dispatch('chat_messages', 'DELETE', null, decrypted);
                });
              });
            },
            (error) => {
              if (!active) return;
              handleFirestoreError(error, OperationType.LIST, messagesPath);
            },
          ),
        );

        const agreementsPath = `cases/${caseId}/agreements`;
        unsubscribers.push(
          onSnapshot(
            query(collection(db, 'cases', caseId, 'agreements'), limit(50)),
            (snapshot) => {
              if (!active) return;
              snapshot.docChanges().forEach((change) => {
                const mapped = mapAgreementDoc(change.doc.data());
                agreementCaseMap.set(mapped.id, mapped.case_id);
                if (change.type === 'added') dispatch('case_agreements', 'INSERT', mapped);
                else if (change.type === 'modified') dispatch('case_agreements', 'UPDATE', mapped);
                else if (change.type === 'removed') dispatch('case_agreements', 'DELETE', null, mapped);
              });
            },
            (error) => {
              if (!active) return;
              handleFirestoreError(error, OperationType.LIST, agreementsPath);
            },
          ),
        );

        const membersPath = `cases/${caseId}/members`;
        unsubscribers.push(
          onSnapshot(
            query(collection(db, 'cases', caseId, 'members'), limit(20)),
            (snapshot) => {
              if (!active) return;
              const myUid = auth.currentUser?.uid;
              if (initialMembersLoaded) {
                for (const change of snapshot.docChanges()) {
                  if (change.type === 'modified' && change.doc.id !== myUid) {
                    const changedData = change.doc.data();
                    if (changedData?.online === true) {
                      const peerUid = change.doc.id;
                      if (peerTypingMap.has(peerUid)) clearTimeout(peerTypingMap.get(peerUid));
                      const timer = setTimeout(() => {
                        if (active && clearPeerTyping(peerUid)) {
                          presenceHandlers.forEach((cb) => cb());
                        }
                      }, 5000);
                      peerTypingMap.set(peerUid, timer);
                    } else if (changedData?.online === false) {
                      clearPeerTyping(change.doc.id);
                    }
                  }
                }
              }
              initialMembersLoaded = true;
              const peers = {};
              const membersList = [];
              snapshot.docs.forEach((d) => {
                const data = d.data();
                const isTyping = Boolean(data.online) && peerTypingMap.has(d.id);
                if (data.participantName) {
                  const display = getMemberAlias(caseId, d.id) || data.participantName;
                  membersList.push({
                    uid: d.id,
                    slot_name: data.participantName,
                    participant_name: display,
                    online: Boolean(data.online),
                    typing: isTyping,
                  });
                }
                if (data.online) {
                  const display = getMemberAlias(caseId, d.id) || data.participantName;
                  peers[d.id] = [{ participant_name: display, typing: isTyping }];
                }
              });
              currentPeers = peers;
              currentMembers = membersList;
              presenceHandlers.forEach((cb) => cb());
            },
            (error) => {
              if (!active) return;
              handleFirestoreError(error, OperationType.LIST, membersPath);
            },
          ),
        );

        if (typeof statusCallback === 'function') {
          setTimeout(() => {
            if (active) statusCallback('SUBSCRIBED');
          }, 0);
        }
        return ch;
      },
      async _cleanup() {
        active = false;
        for (const timer of peerTypingMap.values()) clearTimeout(timer);
        peerTypingMap.clear();
        while (unsubscribers.length) {
          const unsub = unsubscribers.pop();
          try {
            unsub();
          } catch {
            // Ignore unsubscribe cleanup errors.
          }
        }
        const uid = auth.currentUser?.uid;
        if (uid && caseId) {
          try {
            await updateDoc(doc(db, 'cases', caseId, 'members', uid), {
              online: false,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Best-effort offline mark when leaving or after deletion.
          }
        }
      },
    };
    return ch;
  }

  async function removeChannel(ch) {
    if (typeof ch?._cleanup === 'function') await ch._cleanup();
  }

  const functions = {
    async invoke(name, { body } = {}) {
      if (name !== 'mediate') {
        return { data: null, error: buildFunctionError('Neznáma funkcia.', 404) };
      }
      let user;
      try {
        user = await requireVerifiedUser();
      } catch {
        return { data: null, error: buildFunctionError('Prihláste sa do chatu.', 401) };
      }

      if (body?.action === 'analyze_transcript') {
        const transcriptText = typeof body.transcriptText === 'string' ? body.transcriptText.trim() : '';
        const userQuestion = typeof body.userQuestion === 'string' ? body.userQuestion.trim() : '';
        if (transcriptText.length < 10 || transcriptText.length > 12_000 || userQuestion.length > 500) {
          return {
            data: null,
            error: buildFunctionError('Vložte prosím text rozhovoru (10 až 12 000 znakov).', 400),
          };
        }
        const fbUser = auth.currentUser;
        const idToken = fbUser ? await fbUser.getIdToken() : '';
        if (!idToken) {
          return { data: null, error: buildFunctionError('Prihláste sa cez Google.', 401) };
        }
        try {
          const apiResponse = await requestGeminiMediator({
            idToken,
            mode: 'auto',
            action: 'analyze_transcript',
            transcriptText,
            userQuestion,
          });
          if (apiResponse.error || !apiResponse.result) {
            return { data: null, error: apiResponse.error };
          }
          return { data: { ok: true, analysis: apiResponse.result }, error: null };
        } catch {
          return {
            data: null,
            error: buildFunctionError('Nepodarilo sa spojiť so serverom AI mediátora. Skúste to znova.', 503),
          };
        }
      }

      if (
        !body ||
        typeof body.caseId !== 'string' ||
        !body.caseId ||
        (body.action !== 'mediate' && body.action !== 'private_coach') ||
        typeof body.mode !== 'string' ||
        !MODES.has(body.mode) ||
        (body.userQuestion !== undefined && (typeof body.userQuestion !== 'string' || body.userQuestion.length > 500)) ||
        (body.draftMessage !== undefined &&
          (body.action !== 'private_coach' || typeof body.draftMessage !== 'string' || body.draftMessage.length > 2000))
      ) {
        return { data: null, error: buildFunctionError('Neplatné údaje požiadavky mediátora.', 400) };
      }

      const fbUser = auth.currentUser;
      let caseSnap;
      let memberSnap;
      let membersSnap;
      let msgSnaps;
      let idToken = '';
      try {
        [caseSnap, memberSnap, membersSnap, msgSnaps, idToken] = await Promise.all([
          getDoc(doc(db, 'cases', body.caseId)),
          getDoc(doc(db, 'cases', body.caseId, 'members', user.id)),
          getDocs(query(collection(db, 'cases', body.caseId, 'members'), limit(20))).catch(() => null),
          getDocs(
            query(collection(db, 'cases', body.caseId, 'messages'), orderBy('createdAtMs', 'desc'), limit(12)),
          ),
          fbUser ? fbUser.getIdToken() : Promise.resolve(''),
        ]);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `cases/${body.caseId}`);
      }
      if (!caseSnap.exists() || !memberSnap.exists()) {
        return { data: null, error: buildFunctionError('Prípad nie je dostupný.', 404) };
      }
      if (!idToken) {
        return { data: null, error: buildFunctionError('Prihláste sa do chatu.', 401) };
      }

      const baseCaseRecord = mapCaseDoc(caseSnap.data());
      const joinedNames = membersSnap
        ? [
            ...new Set(
              membersSnap.docs
                .map((d) => getMemberAlias(body.caseId, d.id) || String(d.data()?.participantName || '').trim())
                .filter(Boolean),
            ),
          ]
        : [];
      const fallbackName = getMemberAlias(body.caseId, user.id) || memberSnap.data()?.participantName;
      const caseRecord = {
        ...baseCaseRecord,
        participants: joinedNames.length ? joinedNames : fallbackName ? [fallbackName] : [],
      };
      const now = Date.now();
      if (body.action === 'mediate') {
        const elapsed = now - Number(caseRecord.last_mediator_at || 0);
        if (elapsed < 20_000) {
          const retryAfter = Math.max(1, Math.ceil((20_000 - elapsed) / 1000));
          return {
            data: null,
            error: buildFunctionError('Mediátora môžete požiadať znova o chvíľu.', 429, {
              retry_after: retryAfter,
            }),
          };
        }
      } else {
        const elapsed = now - lastCoachAt;
        if (elapsed < 5_000) {
          const retryAfter = Math.max(1, Math.ceil((5_000 - elapsed) / 1000));
          return {
            data: null,
            error: buildFunctionError('Mediátora môžete požiadať znova o chvíľu.', 429, {
              retry_after: retryAfter,
            }),
          };
        }
        lastCoachAt = now;
      }

      const caseMessages = await Promise.all(
        msgSnaps.docs.map((d) => decryptMappedMessage(mapMessageDoc(d.data()))).reverse(),
      );

      let result;
      let fsmPhase;
      try {
        const apiResponse = await requestGeminiMediator({
          idToken,
          caseRecord,
          messages: caseMessages,
          mode: body.mode,
          action: body.action,
          userQuestion: typeof body.userQuestion === 'string' ? body.userQuestion.trim() : '',
          draftMessage: typeof body.draftMessage === 'string' ? body.draftMessage.trim() : '',
        });
        if (apiResponse.error || !apiResponse.result) {
          return { data: null, error: apiResponse.error };
        }
        result = apiResponse.result;
        fsmPhase = apiResponse.fsmPhase || '';
      } catch {
        return {
          data: null,
          error: buildFunctionError('Nepodarilo sa spojiť so serverom AI mediátora. Skúste to znova.', 503),
        };
      }

      if (body.action === 'private_coach') {
        return { data: { ok: true, coaching: result }, error: null };
      }

      const mergedNeeds = { ...(caseRecord.case_memory?.needs || {}) };
      for (const item of result.participant_perspectives || []) {
        if (item?.name && item?.underlying_need && Object.keys(mergedNeeds).length < 16) {
          mergedNeeds[item.name] = item.underlying_need;
        }
      }

      const phaseOrder = { intake: 0, exploration: 1, needs: 2, compromise: 3, resolved: 4 };
      let nextPhase = caseRecord.phase;
      const stopMediation = result.stop_mediation === true || result.safety_alert === true;
      if (nextPhase !== 'resolved' && !stopMediation) {
        if (
          fsmPhase &&
          Object.prototype.hasOwnProperty.call(phaseOrder, fsmPhase) &&
          phaseOrder[fsmPhase] > (phaseOrder[nextPhase] ?? 0) &&
          fsmPhase !== 'resolved'
        ) {
          nextPhase = fsmPhase;
        } else if (result.agreement_proposal) {
          nextPhase = 'compromise';
        } else if (
          typeof result.suggested_phase === 'string' &&
          Object.prototype.hasOwnProperty.call(phaseOrder, result.suggested_phase) &&
          phaseOrder[result.suggested_phase] > (phaseOrder[nextPhase] ?? 0) &&
          result.suggested_phase !== 'resolved'
        ) {
          nextPhase = result.suggested_phase;
        } else if (Object.keys(mergedNeeds).length > 0 || body.mode === 'needs' || caseMessages.length >= 2) {
          nextPhase = 'needs';
        }
      }

      const nextMemory = {
        facts: (result.updated_memory?.facts || []).filter(Boolean).slice(0, 20),
        needs: mergedNeeds,
        open_questions: (result.updated_memory?.open_questions || []).filter(Boolean).slice(0, 20),
      };

      const nowTs = serverTimestamp();
      const batch = writeBatch(db);
      let agreementId = null;

      if (result.agreement_proposal && !stopMediation) {
        agreementId = createUuid();
        agreementCaseMap.set(agreementId, body.caseId);
        batch.set(doc(db, 'cases', body.caseId, 'agreements', agreementId), {
          id: agreementId,
          caseId: body.caseId,
          authorUid: user.id,
          proposalText: result.agreement_proposal.slice(0, 4000),
          acceptedBy: [],
          status: 'pending',
          createdAt: nowTs,
          updatedAt: nowTs,
        });
      }

      const messageId = nextMessageId();
      batch.set(doc(db, 'cases', body.caseId, 'messages', messageId), {
        id: messageId,
        caseId: body.caseId,
        authorUid: user.id,
        senderId: null,
        senderName: 'Mediátor',
        message: result.summary.slice(0, 2000),
        isMediator: true,
        messageType: agreementId ? 'agreement' : 'mediator',
        agreementId,
        structuredData: result,
        createdAtMs: now,
        createdAt: nowTs,
      });

      const paceStatusValue = stopMediation ? 'slow_down' : result.pace_status;
      const paceScore = paceStatusValue === 'slow_down' ? 78 : paceStatusValue === 'active' ? 48 : 20;
      batch.update(doc(db, 'cases', body.caseId), {
        phase: nextPhase,
        paceStatus: paceStatusValue,
        temperatureScore: paceScore,
        caseMemory: nextMemory,
        lastMediatorAt: now,
        updatedAt: nowTs,
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `cases/${body.caseId}`);
      }

      return { data: { ok: true }, error: null };
    },
  };

  async function reportAiMessage({ caseId = '', messageId, reason, details = '' }) {
    await requireVerifiedUser();
    const fbUser = auth.currentUser;
    const idToken = fbUser ? await fbUser.getIdToken() : '';
    if (!idToken) {
      throw new Error('Najprv sa prihláste cez Google účet.');
    }
    const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
    const endpoint = apiBase ? `${apiBase}/api/report-ai` : '/api/report-ai';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        clientVersion: CLIENT_CONTRACT_VERSION,
        caseId: String(caseId || ''),
        messageId: String(messageId || ''),
        reason: String(reason || 'other'),
        details: String(details || ''),
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.error || 'Nepodarilo sa uložiť nahlásenie.');
    }
    return payload;
  }

  async function voiceToCalmText({ audioDataUrl, title = '' }) {
    await requireVerifiedUser();
    const fbUser = auth.currentUser;
    const idToken = fbUser ? await fbUser.getIdToken() : '';
    if (!idToken) {
      throw new Error('Najprv sa prihláste cez Google účet.');
    }
    const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
    const endpoint = apiBase ? `${apiBase}/api/voice-to-calm` : '/api/voice-to-calm';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        clientVersion: CLIENT_CONTRACT_VERSION,
        audioDataUrl: String(audioDataUrl || ''),
        title: String(title || '').slice(0, 120),
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok || typeof payload?.text !== 'string') {
      throw new Error(payload?.error || 'Hlasový prepis momentálne zlyhal.');
    }
    return payload;
  }

  async function authedJsonFetch(path, options = {}) {
    await requireVerifiedUser();
    const fbUser = auth.currentUser;
    const idToken = fbUser ? await fbUser.getIdToken() : '';
    if (!idToken) {
      throw new Error('Najprv sa prihláste cez Google účet.');
    }
    const apiBase = (import.meta.env?.VITE_MEDIATOR_API_URL || '').replace(/\/+$/, '');
    const endpoint = `${apiBase}${path}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = options.timeoutMs || 15_000;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(endpoint, {
        method: options.method || 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        ...(options.body ? { body: JSON.stringify({ clientVersion: CLIENT_CONTRACT_VERSION, ...options.body }) } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        const err = new Error(payload?.error || `Serverová požiadavka zlyhala (${response.status}).`);
        err.status = response.status;
        throw err;
      }
      return payload;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function requestInviteToken({ caseId, caseCode, title = '' }) {
    return authedJsonFetch('/api/invites/token', {
      timeoutMs: 2800,
      body: { caseId, caseCode, title },
    });
  }

  async function claimInviteToken({ token, displayName = '' }) {
    const payload = await authedJsonFetch('/api/invites/claim', {
      timeoutMs: 12_000,
      body: { token, displayName },
    });
    if (payload?.caseId && payload?.displayName && payload.displayName !== payload.slotName && auth.currentUser?.uid) {
      saveMemberAlias(payload.caseId, auth.currentUser.uid, payload.displayName);
    }
    return payload;
  }

  async function applyCaseTtl({ caseId, caseCode = '', days = 14 }) {
    return authedJsonFetch(`/api/cases/${encodeURIComponent(caseId)}/ttl`, {
      timeoutMs: 8_000,
      body: { caseCode, days },
    });
  }

  async function getBlindSyncState({ caseId }) {
    return authedJsonFetch(`/api/blind-sync/${encodeURIComponent(caseId)}`, {
      method: 'GET',
      timeoutMs: 8_000,
    });
  }

  async function submitBlindSync({ caseId, topic, senderName, text }) {
    return authedJsonFetch('/api/blind-sync/submit', {
      timeoutMs: 25_000,
      body: { caseId, topic, senderName, text },
    });
  }

  return {
    auth: clientAuth,
    rpc,
    from,
    channel,
    removeChannel,
    functions,
    reportAiMessage,
    voiceToCalmText,
    requestInviteToken,
    claimInviteToken,
    applyCaseTtl,
    getBlindSyncState,
    submitBlindSync,
  };
}
