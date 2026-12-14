import { sanitizeAttachmentStructuredData } from './attachments.js';
import { formatPauseAnnouncement, sanitizeReactionStructuredData } from './conflict-tools.js';
import { sanitizeVoiceStructuredData } from './voice.js';

const STORAGE_KEY = 'mediation-local-db-v1';
const USER_KEY = 'mediation-local-user-v1';
const CHANNEL_NAME = 'mediation-local-realtime-v1';
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MODES = new Set(['auto', 'facilitate', 'reframe', 'needs', 'agreement', 'reality_check']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

async function hashSecret(secret, salt = randomHex(12)) {
  const input = new TextEncoder().encode(`${salt}:${secret}`);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', input);
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${salt}$${hex}`;
  }
  let acc = 0;
  for (const byte of input) acc = (acc * 31 + byte) >>> 0;
  return `${salt}$${acc.toString(16)}`;
}

async function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  if (!stored.includes('$')) return secret === stored;
  const [salt] = stored.split('$');
  const candidate = await hashSecret(secret, salt);
  return candidate === stored;
}

function createCaseCode(existingCodes) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = `MED-${randomHex(3).toUpperCase()}`;
    if (!existingCodes.has(code)) return code;
  }
  throw new Error('Nepodarilo sa vygenerovať kód prípadu.');
}

function emptyDb() {
  return {
    nextMessageId: 1,
    conflict_cases: [],
    case_members: [],
    participant_pins: {},
    chat_messages: [],
    case_agreements: [],
    mediator_case_limits: {},
    mediator_coach_limits: {},
  };
}

function pruneInactiveCases(db) {
  const cutoff = Date.now() - RETENTION_MS;
  const expiredIds = new Set(
    db.conflict_cases
      .filter((c) => {
        const ts = new Date(c.last_activity_at || c.created_at || 0).getTime();
        return Number.isFinite(ts) && ts > 0 && ts < cutoff;
      })
      .map((c) => c.id),
  );
  if (!expiredIds.size) return false;
  db.conflict_cases = db.conflict_cases.filter((c) => !expiredIds.has(c.id));
  db.case_members = db.case_members.filter((m) => !expiredIds.has(m.case_id));
  db.chat_messages = db.chat_messages.filter((m) => !expiredIds.has(m.case_id));
  db.case_agreements = db.case_agreements.filter((a) => !expiredIds.has(a.case_id));
  for (const key of Object.keys(db.participant_pins)) {
    const [caseId] = key.split(':');
    if (expiredIds.has(caseId)) delete db.participant_pins[key];
  }
  for (const id of expiredIds) delete db.mediator_case_limits[id];
  return true;
}

const memoryLocalStore = new Map();
const memorySessionStore = new Map();

function safeLocalGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryLocalStore.get(key) ?? null;
  }
}

function safeLocalSet(key, value) {
  memoryLocalStore.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // Fall back to in-memory store when iframe storage is blocked.
  }
}

function safeSessionGet(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return memorySessionStore.get(key) ?? null;
  }
}

function safeSessionSet(key, value) {
  memorySessionStore.set(key, value);
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Fall back to in-memory store when iframe storage is blocked.
  }
}

function safeSessionRemove(key) {
  memorySessionStore.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage restriction errors.
  }
}

function loadDb() {
  try {
    const raw = safeLocalGet(STORAGE_KEY);
    if (!raw) return emptyDb();
    const parsed = JSON.parse(raw);
    const db = { ...emptyDb(), ...parsed };
    if (pruneInactiveCases(db)) saveDb(db);
    return db;
  } catch {
    return emptyDb();
  }
}

function saveDb(db) {
  safeLocalSet(STORAGE_KEY, JSON.stringify(db));
}

function getStoredUser() {
  try {
    const raw = safeSessionGet(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function storeUser(user) {
  if (user) safeSessionSet(USER_KEY, JSON.stringify(user));
  else safeSessionRemove(USER_KEY);
}

function pickColumns(row, columns) {
  if (!row || !columns || columns.trim() === '*') return structuredClone(row);
  const keys = columns.split(',').map((part) => part.trim()).filter(Boolean);
  const out = {};
  for (const key of keys) {
    if (Object.hasOwn(row, key)) out[key] = structuredClone(row[key]);
  }
  return out;
}

function matchesFilter(row, filter) {
  if (!filter) return true;
  const match = /^([a-z_]+)=eq\.(.+)$/i.exec(filter.trim());
  if (!match) return true;
  const [, col, expected] = match;
  return String(row?.[col]) === expected;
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

function detectSafetyAlert(texts) {
  const combined = texts.join(' ').toLowerCase();
  return /(násili|nasili|udrel|udrie|zbij|vyhráž|vyhraz|zabij|ublíž|ubliz|týran|tyran|ohrozen|bojím sa o život|bojim sa o zivot)/i.test(
    combined,
  );
}

function detectPatterns(texts) {
  const combined = texts.join(' ').toLowerCase();
  const patterns = [];
  if (/(vždy|vzdy|nikdy|stále|stale)/i.test(combined)) patterns.push('Zovšeobecňovanie');
  if (/(ty si|tvoja vina|kvôli tebe|kvoli tebe|si neschopn|len ty)/i.test(combined)) {
    patterns.push('Obviňovanie');
  }
  if (/!{2,}/.test(texts.join(' ')) || /[A-ZÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ]{6,}/.test(texts.join(' '))) {
    patterns.push('Zvýšené napätie v tóne');
  }
  if (/(musíš|musis|okamžite|okamzite)/i.test(combined)) patterns.push('Požiadavka namiesto prosby');
  return patterns;
}

function buildReframe(sourceText) {
  const cleaned = sourceText.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return 'Keď sa ocitneme v napätej situácii, cítim neistotu, pretože potrebujem vzájomný rešpekt a jasnú dohodu. Mohli by sme si pokojne povedať, čo je pre každého z nás najdôležitejšie?';
  }
  const snippet = cleaned.length > 90 ? `${cleaned.slice(0, 87).trim()}…` : cleaned;
  return `Keď vnímam situáciu okolo „${snippet}“, cítim napätie, pretože je pre mňa dôležité porozumenie a férová dohoda. Mohli by sme spoločne hľadať konkrétny krok, ktorý bude prijateľný pre oboch?`;
}

function buildLocalMediatorResult({ caseRecord, messages, mode, action, userQuestion, draftMessage }) {
  const recentTexts = messages.map((m) => m.message);
  if (userQuestion) recentTexts.push(userQuestion);
  if (draftMessage) recentTexts.push(draftMessage);

  const safetyAlert = detectSafetyAlert(recentTexts);
  const patterns = detectPatterns(action === 'private_coach' ? [draftMessage] : recentTexts.slice(-6));

  if (safetyAlert) {
    return {
      summary:
        'Vnímam signály možného ohrozenia alebo nátlaku, preto je teraz najdôležitejšie vaše bezpečie. Odporúčam rozhovor dobrovoľne prerušiť a v prípade potreby vyhľadať odbornú alebo tiesňovú pomoc.',
      pace_status: 'slow_down',
      safety_alert: true,
      detected_patterns: [],
      participant_perspectives: [],
      suggested_reframe: '',
      agreement_proposal: null,
      updated_memory: {
        facts: caseRecord.case_memory?.facts || [],
        open_questions: caseRecord.case_memory?.open_questions || [],
      },
    };
  }

  const participants = caseRecord.participants || [];
  const baseNeeds = [
    'Byť vypočutý bez prerušovania a cítiť rešpekt k svojmu pohľadu.',
    'Mať jasné, predvídateľné a spravodlivé pravidlá fungovania.',
    'Zachovať pokojný tón a dôveru v hľadaní riešenia.',
    'Nájsť realistický krok, ktorý bude dlhodobo udržateľný.',
  ];
  const perspectives = participants.map((name, index) => ({
    name,
    underlying_need: baseNeeds[index % baseNeeds.length],
  }));

  if (action === 'private_coach') {
    const summary = patterns.length
      ? `V koncepte sa objavujú prvky ako ${patterns.join(', ').toLowerCase()}, ktoré môžu u druhej strany vyvolať obrannú reakciu. Skúste formuláciu postaviť na vlastnom pozorovaní, pocite a konkrétnej prosbe.`
      : 'Váš koncept pôsobí vecne. Pre ešte väčšie porozumenie môžete doplniť, čo presne potrebujete a aký konkrétny krok navrhujete.';
    return {
      summary,
      pace_status: patterns.length ? 'active' : 'calm',
      safety_alert: false,
      detected_patterns: patterns,
      participant_perspectives: perspectives.slice(0, 2),
      suggested_reframe: buildReframe(draftMessage),
      agreement_proposal: null,
      updated_memory: {
        facts: caseRecord.case_memory?.facts || [],
        open_questions: caseRecord.case_memory?.open_questions || [],
      },
    };
  }

  const chatOnly = messages.filter((m) => !m.is_mediator && m.message_type === 'chat');
  const lastUserMessage = chatOnly[chatOnly.length - 1]?.message || '';
  const shouldProposeAgreement =
    mode === 'agreement' || (mode === 'auto' && chatOnly.length >= 4);

  let summary;
  let suggestedReframe = '';
  let agreementProposal = null;
  let paceStatus = patterns.length >= 2 ? 'slow_down' : chatOnly.length >= 2 ? 'active' : 'calm';

  switch (mode) {
    case 'reframe':
      summary =
        'Skúsme presunúť pozornosť od hodnotenia k tomu, čo každý z vás konkrétne vníma a potrebuje. Nižšie nájdete návrh formulácie v podobe Ja-výroku, ktorý môžete upraviť podľa seba.';
      suggestedReframe = buildReframe(userQuestion || lastUserMessage);
      break;
    case 'needs':
      summary =
        'Za rozdielnymi postojmi bývajú zrozumiteľné ľudské potreby. Pozrite sa na navrhované hypotézy potrieb a overte si navzájom, čo z nich najviac vystihuje vašu situáciu.';
      break;
    case 'reality_check':
      summary =
        'Pred uzavretím dohody je užitočné overiť, či sú navrhované kroky uskutočniteľné v bežnom dni. Skúste si spoločne pomenovať konkrétny termín, rozdelenie úloh a spôsob vyhodnotenia.';
      break;
    case 'agreement':
      summary =
        'Na základe doterajšieho rozhovoru predkladám pracovný návrh dohody na spoločné posúdenie. Každý účastník môže dohodu potvrdiť, odmietnuť alebo navrhnúť jej úpravu.';
      agreementProposal = [
        `Účastníci (${participants.join(', ')}) si k téme „${caseRecord.title}“ vyhradia pokojný čas na spoločné zhodnotenie bez prerušovania.`,
        'Každá strana pomenuje jeden konkrétny, uskutočniteľný krok, ku ktorému sa dobrovoľne zaviaže počas najbližšieho týždňa.',
        'Po siedmich dňoch si krátko overíte, čo fungovalo dobre a čo je potrebné doladiť.',
      ].join('\n');
      break;
    case 'facilitate':
      summary = userQuestion
        ? 'Ďakujem za otázku. Navrhujem, aby každý účastník stručne pomenoval jeden fakt, ktorý vníma ako dôležitý, a jednu konkrétnu vec, ktorá by mu teraz pomohla.'
        : 'Ďakujem za otvorenosť v doterajšom dialógu. Navrhujem, aby sa teraz vyjadril ďalší účastník k tomu, čo potrebuje pre posun vpred.';
      break;
    default: {
      if (shouldProposeAgreement) {
        summary =
          'V rozhovore už zaznelo viacero pohľadov, preto ponúkam nezáväzný pracovný návrh dohody na spoločné zváženie. Ak vám niektorý bod nesedí, môžete navrhnúť jeho úpravu.';
        agreementProposal = [
          `K téme „${caseRecord.title}“ budú účastníci komunikovať konkrétnymi prosbami namiesto hodnotení.`,
          'Každý účastník pomenuje jednu prioritnú potrebu a jeden realistický krok, ktorý vie urobiť hneď.',
          'O týždeň si spoločne skontrolujete, či dohodnuté kroky priniesli očakávanú úľavu.',
        ].join('\n');
      } else if (patterns.length) {
        summary =
          'V rozhovore cítiť silné emócie a napätie. Navrhujem mierne spomaliť a preložiť hlavnú výhradu do pokojného Ja-výroku, aby ju druhá strana dokázala vypočuť.';
        suggestedReframe = buildReframe(userQuestion || lastUserMessage);
        paceStatus = 'slow_down';
      } else {
        summary =
          'Ďakujem za príspevky k téme. Aby sme sa posunuli k spoločnému porozumeniu, skúste pomenovať, čo je pre vás v tejto situácii najdôležitejšie a aký prvý malý krok by pomohol.';
      }
      break;
    }
  }

  const prevFacts = Array.isArray(caseRecord.case_memory?.facts) ? caseRecord.case_memory.facts : [];
  const prevQuestions = Array.isArray(caseRecord.case_memory?.open_questions)
    ? caseRecord.case_memory.open_questions
    : [];
  const newFact = lastUserMessage
    ? `${chatOnly[chatOnly.length - 1].sender_name} zdieľal(a) pohľad k téme „${caseRecord.title}“.`
    : `Otvorená téma: ${caseRecord.title}.`;
  const facts = prevFacts.includes(newFact) ? prevFacts : [...prevFacts, newFact].slice(-10);
  const question = shouldProposeAgreement
    ? 'Sú navrhované body dohody realistické pre všetkých účastníkov?'
    : 'Aké konkrétne potreby sú pre každého z účastníkov najdôležitejšie?';
  const openQuestions = prevQuestions.includes(question)
    ? prevQuestions
    : [...prevQuestions, question].slice(-10);

  return {
    summary,
    pace_status: paceStatus,
    safety_alert: false,
    detected_patterns: patterns,
    participant_perspectives: perspectives,
    suggested_reframe: suggestedReframe,
    agreement_proposal: agreementProposal,
    updated_memory: {
      facts,
      open_questions: openQuestions,
    },
  };
}

export function createLocalSupabaseClient() {
  const authListeners = new Set();
  const activeChannels = new Set();
  const tabId = createUuid();
  let broadcast = null;
  if (typeof BroadcastChannel !== 'undefined' && typeof window !== 'undefined') {
    try {
      broadcast = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      broadcast = null;
    }
  }

  function dispatchRealtime(payload) {
    for (const ch of activeChannels) {
      ch._handleEvent(payload);
    }
  }

  if (broadcast) {
    broadcast.onmessage = (event) => {
      if (!event.data) return;
      if (event.data.kind === 'presence') {
        for (const ch of activeChannels) ch._handlePresence(event.data);
      } else {
        dispatchRealtime(event.data);
      }
    };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      for (const ch of activeChannels) ch._announceLeave();
    });
  }

  function emitChange(table, eventType, newRow, oldRow = null) {
    const payload = {
      table,
      eventType,
      new: newRow ? structuredClone(newRow) : null,
      old: oldRow ? structuredClone(oldRow) : null,
    };
    dispatchRealtime(payload);
    broadcast?.postMessage(payload);
  }

  function requireUser() {
    const user = getStoredUser();
    if (!user) throw new Error('Authentication required');
    return user;
  }

  function isMember(db, caseId, userId) {
    return db.case_members.some((m) => m.case_id === caseId && m.user_id === userId);
  }

  const auth = {
    async getSession() {
      const user = getStoredUser();
      return { data: { session: user ? { user } : null }, error: null };
    },
    async signInAnonymously({ options } = {}) {
      const displayName = options?.data?.display_name || 'Účastník';
      const user = {
        id: createUuid(),
        is_anonymous: true,
        user_metadata: { display_name: displayName },
      };
      storeUser(user);
      const session = { user };
      authListeners.forEach((cb) => cb('SIGNED_IN', session));
      return { data: { user, session }, error: null };
    },
    onAuthStateChange(callback) {
      authListeners.add(callback);
      return {
        data: {
          subscription: {
            unsubscribe() {
              authListeners.delete(callback);
            },
          },
        },
      };
    },
  };

  async function rpc(name, params = {}) {
    try {
      const user = requireUser();
      const db = loadDb();

      if (name === 'create_conflict_case') {
        const title = typeof params.p_title === 'string' ? params.p_title.trim() : '';
        const password = typeof params.p_password === 'string' ? params.p_password : '';
        const participants = Array.isArray(params.p_participants) ? params.p_participants : [];
        const creatorName = typeof params.p_creator_name === 'string' ? params.p_creator_name : '';
        const creatorPin = typeof params.p_creator_pin === 'string' ? params.p_creator_pin : '';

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
          participants.every((n) => typeof n === 'string' && n.length > 0 && n === n.trim()) &&
          new Set(participants).size === participants.length &&
          participants.includes(creatorName);
        if (!validParticipants) {
          return {
            data: null,
            error: buildError('Participants must have distinct, non-empty names and include the creator'),
          };
        }

        const existingCodes = new Set(db.conflict_cases.map((c) => c.case_code));
        const nowIso = new Date().toISOString();
        const newCase = {
          id: createUuid(),
          case_code: createCaseCode(existingCodes),
          title,
          password_hash: await hashSecret(password),
          participants: [...participants],
          phase: 'intake',
          pace_status: 'calm',
          temperature_score: 20,
          case_memory: { facts: [], needs: {}, open_questions: [] },
          created_at: nowIso,
          last_activity_at: nowIso,
        };
        db.conflict_cases.push(newCase);
        db.case_members.push({
          case_id: newCase.id,
          user_id: user.id,
          participant_name: creatorName,
          joined_at: nowIso,
        });
        if (creatorPin) {
          db.participant_pins[`${newCase.id}:${creatorName}`] = await hashSecret(creatorPin);
        }
        saveDb(db);
        return {
          data: {
            id: newCase.id,
            case_code: newCase.case_code,
            title: newCase.title,
            participants: [...newCase.participants],
            phase: newCase.phase,
            temperature_score: newCase.temperature_score,
            pace_status: newCase.pace_status,
          },
          error: null,
        };
      }

      if (name === 'join_conflict_case') {
        const code = typeof params.p_case_code === 'string' ? params.p_case_code.trim().toUpperCase() : '';
        const password = typeof params.p_password === 'string' ? params.p_password : '';
        const participantName = params.p_participant_name ?? null;
        const customDisplayName =
          typeof params.p_display_name === 'string' ? params.p_display_name.trim().slice(0, 60) : '';
        const memberDisplayName = customDisplayName || participantName;
        const participantPin = typeof params.p_participant_pin === 'string' ? params.p_participant_pin : '';
        const pwBytes = new TextEncoder().encode(password).length;
        const caseRecord = db.conflict_cases.find((c) => c.case_code === code);
        const storedSecret = caseRecord?.password_hash ?? caseRecord?.password;
        if (!password || pwBytes > 72 || !caseRecord || !(await verifySecret(password, storedSecret))) {
          return { data: null, error: buildError('Invalid case code or password') };
        }
        const baseResult = {
          id: caseRecord.id,
          case_code: caseRecord.case_code,
          title: caseRecord.title,
          participants: [...caseRecord.participants],
          phase: caseRecord.phase,
          temperature_score: caseRecord.temperature_score,
          pace_status: caseRecord.pace_status,
        };
        if (participantName === null) {
          const occupied = db.case_members
            .filter((m) => m.case_id === caseRecord.id)
            .map((m) => m.participant_name)
            .sort();
          const protectedNames = caseRecord.participants
            .filter((p) => Boolean(db.participant_pins[`${caseRecord.id}:${p}`]))
            .sort();
          return {
            data: { ...baseResult, occupied_names: occupied, protected_names: protectedNames },
            error: null,
          };
        }
        if (!caseRecord.participants.includes(participantName)) {
          return { data: null, error: buildError('Participant name is not listed in this case') };
        }

        const pinKey = `${caseRecord.id}:${participantName}`;
        const existingPinHash = db.participant_pins[pinKey];
        if (existingPinHash) {
          if (!participantPin || !(await verifySecret(participantPin, existingPinHash))) {
            return { data: null, error: buildError('Invalid personal PIN') };
          }
        } else if (participantPin) {
          if (participantPin.length < 4 || participantPin.length > 12) {
            return { data: null, error: buildError('PIN must be between 4 and 12 characters') };
          }
          db.participant_pins[pinKey] = await hashSecret(participantPin);
        }

        db.case_members = db.case_members.filter(
          (m) =>
            !(m.case_id === caseRecord.id && m.user_id === user.id && m.participant_name !== memberDisplayName) &&
            !(m.case_id === caseRecord.id && m.participant_name === memberDisplayName),
        );
        if (customDisplayName && customDisplayName !== participantName) {
          const slotIdx = caseRecord.participants.indexOf(participantName);
          if (slotIdx !== -1 && !caseRecord.participants.includes(customDisplayName)) {
            caseRecord.participants[slotIdx] = customDisplayName;
          }
        }
        const nowIso = new Date().toISOString();
        db.case_members.push({
          case_id: caseRecord.id,
          user_id: user.id,
          participant_name: memberDisplayName,
          joined_at: nowIso,
        });
        caseRecord.last_activity_at = nowIso;
        saveDb(db);
        return { data: { ...baseResult, display_name: memberDisplayName }, error: null };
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
        const member = db.case_members.find((m) => m.case_id === caseId && m.user_id === user.id);
        const caseRecord = db.conflict_cases.find((c) => c.id === caseId);
        if (!member || !caseRecord) {
          return { data: null, error: buildError('Case membership is required') };
        }
        const nowIso = new Date().toISOString();
        const agreement = {
          id: createUuid(),
          case_id: caseId,
          proposal_text: text,
          accepted_by: [member.participant_name],
          status: 'pending',
          created_at: nowIso,
        };
        db.case_agreements.push(agreement);
        const msg = {
          id: db.nextMessageId++,
          case_id: caseId,
          sender_id: null,
          sender_name: member.participant_name,
          message: `${member.participant_name} navrhuje dohodu na spoločné posúdenie.`,
          is_mediator: false,
          message_type: 'agreement',
          structured_data: null,
          agreement_id: agreement.id,
          created_at: nowIso,
        };
        db.chat_messages.push(msg);
        if (caseRecord.phase !== 'resolved') caseRecord.phase = 'compromise';
        caseRecord.last_activity_at = nowIso;
        saveDb(db);
        emitChange('case_agreements', 'INSERT', agreement);
        emitChange('chat_messages', 'INSERT', msg);
        emitChange('conflict_cases', 'UPDATE', caseRecord);
        return { data: structuredClone(agreement), error: null };
      }

      if (name === 'announce_pause') {
        const caseId = params.p_case_id;
        const minutes = Math.max(1, Math.min(15, Number(params.p_minutes) || 1));
        const member = db.case_members.find((m) => m.case_id === caseId && m.user_id === user.id);
        const caseRecord = db.conflict_cases.find((c) => c.id === caseId);
        if (!member || !caseRecord) {
          return { data: null, error: buildError('Case membership is required') };
        }
        const nowIso = new Date().toISOString();
        const msg = {
          id: db.nextMessageId++,
          case_id: caseId,
          sender_id: null,
          sender_name: 'Systém',
          message: formatPauseAnnouncement(member.participant_name, minutes),
          is_mediator: false,
          message_type: 'system',
          structured_data: null,
          agreement_id: null,
          created_at: nowIso,
        };
        db.chat_messages.push(msg);
        caseRecord.last_activity_at = nowIso;
        saveDb(db);
        emitChange('chat_messages', 'INSERT', msg);
        return { data: null, error: null };
      }

      if (name === 'delete_conflict_case') {
        const caseId = params.p_case_id;
        if (!isMember(db, caseId, user.id)) {
          return { data: null, error: buildError('Case membership is required') };
        }
        const existing = db.conflict_cases.find((c) => c.id === caseId);
        if (!existing) return { data: false, error: null };
        db.conflict_cases = db.conflict_cases.filter((c) => c.id !== caseId);
        db.case_members = db.case_members.filter((m) => m.case_id !== caseId);
        db.chat_messages = db.chat_messages.filter((m) => m.case_id !== caseId);
        db.case_agreements = db.case_agreements.filter((a) => a.case_id !== caseId);
        for (const key of Object.keys(db.participant_pins)) {
          if (key.startsWith(`${caseId}:`)) delete db.participant_pins[key];
        }
        delete db.mediator_case_limits[caseId];
        saveDb(db);
        emitChange('conflict_cases', 'DELETE', null, existing);
        return { data: true, error: null };
      }

      if (name === 'respond_to_agreement') {
        const agreementId = params.p_agreement_id;
        const accept = params.p_accept;
        if (typeof accept !== 'boolean') {
          return { data: null, error: buildError('Agreement response is required') };
        }
        const agreement = db.case_agreements.find((a) => a.id === agreementId);
        if (!agreement) return { data: null, error: buildError('Agreement not found') };
        const member = db.case_members.find(
          (m) => m.case_id === agreement.case_id && m.user_id === user.id,
        );
        if (!member) return { data: null, error: buildError('Case membership is required') };
        if (agreement.status !== 'pending') {
          return { data: null, error: buildError('Agreement is no longer pending') };
        }
        const caseRecord = db.conflict_cases.find((c) => c.id === agreement.case_id);
        let caseUpdated = false;
        if (accept) {
          if (!agreement.accepted_by.includes(member.participant_name)) {
            agreement.accepted_by.push(member.participant_name);
          }
          const joinedNames = [
            ...new Set(
              db.case_members
                .filter((m) => m.case_id === agreement.case_id)
                .map((m) => m.participant_name),
            ),
          ];
          const requiredParticipants =
            joinedNames.length >= 2 ? joinedNames : (caseRecord?.participants || []).slice(0, 2);
          if (caseRecord && requiredParticipants.length > 0 && requiredParticipants.every((p) => agreement.accepted_by.includes(p))) {
            agreement.status = 'accepted';
            caseRecord.phase = 'resolved';
            caseUpdated = true;
          }
        } else {
          agreement.status = 'rejected';
        }
        if (caseRecord) caseRecord.last_activity_at = new Date().toISOString();
        saveDb(db);
        emitChange('case_agreements', 'UPDATE', agreement);
        if (caseUpdated && caseRecord) emitChange('conflict_cases', 'UPDATE', caseRecord);
        return { data: structuredClone(agreement), error: null };
      }

      return { data: null, error: buildError(`Neznáma funkcia: ${name}`) };
    } catch (error) {
      return { data: null, error: buildError(error.message) };
    }
  }

  function from(table) {
    const filters = [];
    let selectedColumns = '*';
    let orderBy = null;
    let maxRows = null;
    let singleMode = false;

    const executeSelect = async () => {
      try {
        const user = requireUser();
        const db = loadDb();
        let rows = db[table] ? [...db[table]] : [];

        if (table === 'conflict_cases') {
          rows = rows.filter((row) => isMember(db, row.id, user.id));
        } else if (table === 'case_members' || table === 'chat_messages' || table === 'case_agreements') {
          rows = rows.filter((row) => isMember(db, row.case_id, user.id));
        }

        for (const f of filters) {
          if (f.op === 'eq') rows = rows.filter((r) => r[f.col] === f.val);
          else if (f.op === 'lte') rows = rows.filter((r) => Number(r[f.col]) <= Number(f.val));
          else if (f.op === 'gt') rows = rows.filter((r) => Number(r[f.col]) > Number(f.val));
        }

        if (orderBy) {
          rows.sort((a, b) => {
            const av = a[orderBy.col];
            const bv = b[orderBy.col];
            const cmp =
              typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av).localeCompare(String(bv));
            return orderBy.ascending ? cmp : -cmp;
          });
        }
        if (maxRows !== null) rows = rows.slice(0, maxRows);

        const mapped = rows.map((row) => pickColumns(row, selectedColumns));
        if (singleMode) {
          return { data: mapped[0] ?? null, error: null };
        }
        return { data: mapped, error: null };
      } catch (error) {
        return { data: null, error: buildError(error.message) };
      }
    };

    const builder = {
      select(columns = '*') {
        selectedColumns = columns;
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
        orderBy = { col, ascending };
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
          const user = requireUser();
          const db = loadDb();
          if (table !== 'chat_messages') {
            return { data: null, error: buildError('Nepodporovaná operácia.') };
          }
          const text = typeof payload.message === 'string' ? payload.message.trim() : '';
          if (!text) return { data: null, error: buildError('Správa nemôže byť prázdna.') };
          if (text.length > 2000) return { data: null, error: buildError('Správa je príliš dlhá.') };

          const member = db.case_members.find(
            (m) => m.case_id === payload.case_id && m.user_id === user.id,
          );
          if (!member || payload.sender_id !== user.id) {
            return { data: null, error: buildError('Case membership is required to send messages') };
          }
          const now = Date.now();
          const lastOwn = [...db.chat_messages]
            .reverse()
            .find((m) => m.sender_id === user.id && !m.is_mediator);
          if (lastOwn && now - new Date(lastOwn.created_at).getTime() < 1000) {
            return { data: null, error: buildError('Posielaš správy príliš rýchlo. Počkaj chvíľu.') };
          }

          const validatedStructured = payload.structured_data
            ? (payload.structured_data?.kind === 'blind_entry'
                ? {
                    kind: 'blind_entry',
                    roundId: String(payload.structured_data.roundId || '').slice(0, 64),
                    topic: String(payload.structured_data.topic || '').slice(0, 120),
                    senderName: String(payload.structured_data.senderName || '').slice(0, 60),
                    uid: String(payload.structured_data.uid || '').slice(0, 128),
                  }
                : null) ||
              sanitizeVoiceStructuredData(payload.structured_data) ||
              sanitizeAttachmentStructuredData(payload.structured_data) ||
              sanitizeReactionStructuredData(payload.structured_data)
            : null;
          if (payload.structured_data && !validatedStructured) {
            return { data: null, error: buildError('Príloha je príliš veľká alebo má nepodporovaný formát.') };
          }

          const customSenderName =
            typeof payload.sender_name === 'string' ? payload.sender_name.trim().slice(0, 60) : '';
          const nowIso = new Date(now).toISOString();
          const messageRow = {
            id: db.nextMessageId++,
            case_id: payload.case_id,
            sender_id: user.id,
            sender_name: customSenderName || member.participant_name,
            message: text,
            is_mediator: false,
            message_type: 'chat',
            structured_data: validatedStructured,
            agreement_id: null,
            created_at: nowIso,
          };
          db.chat_messages.push(messageRow);

          const caseRecord = db.conflict_cases.find((c) => c.id === payload.case_id);
          if (caseRecord) {
            caseRecord.last_activity_at = nowIso;
            if (caseRecord.phase === 'intake') {
              caseRecord.phase = 'exploration';
              saveDb(db);
              emitChange('conflict_cases', 'UPDATE', caseRecord);
            } else {
              saveDb(db);
            }
          } else {
            saveDb(db);
          }
          emitChange('chat_messages', 'INSERT', messageRow);
          return { data: structuredClone(messageRow), error: null };
        } catch (error) {
          return { data: null, error: buildError(error.message) };
        }
      },
    };
    return builder;
  }

  function channel(channelName) {
    const caseId = channelName.startsWith('case:') ? channelName.slice(5) : '';
    const dbHandlers = [];
    const presenceHandlers = [];
    const peers = new Map();
    let ownState = null;

    function notifyPresence() {
      for (const cb of presenceHandlers) cb();
    }

    const ch = {
      on(type, config, callback) {
        if (type === 'postgres_changes') dbHandlers.push({ config, callback });
        else if (type === 'presence' && config?.event === 'sync') presenceHandlers.push(callback);
        return ch;
      },
      async track(state) {
        ownState = { ...state, tabId };
        peers.set(tabId, ownState);
        notifyPresence();
        broadcast?.postMessage({ kind: 'presence', type: 'state', channelName, tabId, state: ownState });
        return 'ok';
      },
      presenceState() {
        const result = {};
        for (const [key, value] of peers.entries()) {
          result[key] = [structuredClone(value)];
        }
        return result;
      },
      membersState() {
        if (!caseId) return [];
        return loadDb()
          .case_members.filter((m) => m.case_id === caseId)
          .map((m) => ({
            uid: m.user_id,
            participant_name: m.participant_name,
            online: true,
          }));
      },
      subscribe(statusCallback) {
        activeChannels.add(ch);
        if (typeof statusCallback === 'function') {
          setTimeout(() => {
            if (activeChannels.has(ch)) {
              statusCallback('SUBSCRIBED');
              broadcast?.postMessage({ kind: 'presence', type: 'hello', channelName, tabId });
            }
          }, 0);
        }
        return ch;
      },
      _announceLeave() {
        if (!ownState) return;
        broadcast?.postMessage({ kind: 'presence', type: 'leave', channelName, tabId });
      },
      _handlePresence(msg) {
        if (msg.channelName !== channelName || msg.tabId === tabId) return;
        if (msg.type === 'hello' && ownState) {
          broadcast?.postMessage({ kind: 'presence', type: 'state', channelName, tabId, state: ownState });
        } else if (msg.type === 'state' && msg.state) {
          peers.set(msg.tabId, msg.state);
          notifyPresence();
        } else if (msg.type === 'leave') {
          if (peers.delete(msg.tabId)) notifyPresence();
        }
      },
      _handleEvent(payload) {
        for (const { config, callback } of dbHandlers) {
          if (config.table !== payload.table) continue;
          if (config.event !== '*' && config.event !== payload.eventType) continue;
          const targetRow = payload.eventType === 'DELETE' ? payload.old : payload.new;
          if (!matchesFilter(targetRow, config.filter)) continue;
          callback({ eventType: payload.eventType, new: payload.new, old: payload.old });
        }
      },
    };
    return ch;
  }

  async function removeChannel(ch) {
    ch?._announceLeave?.();
    activeChannels.delete(ch);
  }

  const functions = {
    async invoke(name, { body } = {}) {
      if (name !== 'mediate') {
        return { data: null, error: buildFunctionError('Neznáma funkcia.', 404) };
      }
      const user = getStoredUser();
      if (!user) {
        return { data: null, error: buildFunctionError('Prihláste sa do chatu.', 401) };
      }
      if (
        !body ||
        typeof body.caseId !== 'string' ||
        !UUID_RE.test(body.caseId) ||
        (body.action !== 'mediate' && body.action !== 'private_coach') ||
        typeof body.mode !== 'string' ||
        !MODES.has(body.mode) ||
        (body.userQuestion !== undefined &&
          (typeof body.userQuestion !== 'string' || body.userQuestion.length > 500)) ||
        (body.draftMessage !== undefined &&
          (body.action !== 'private_coach' ||
            typeof body.draftMessage !== 'string' ||
            body.draftMessage.length > 2000))
      ) {
        return { data: null, error: buildFunctionError('Neplatné údaje požiadavky mediátora.', 400) };
      }

      const db = loadDb();
      const caseRecord = db.conflict_cases.find((c) => c.id === body.caseId);
      const member = db.case_members.find(
        (m) => m.case_id === body.caseId && m.user_id === user.id,
      );
      if (!caseRecord || !member) {
        return { data: null, error: buildFunctionError('Prípad nie je dostupný.', 404) };
      }

      const now = Date.now();
      if (body.action === 'mediate') {
        const prev = db.mediator_case_limits[body.caseId] || 0;
        const elapsed = now - prev;
        if (elapsed < 20_000) {
          const retryAfter = Math.max(1, Math.ceil((20_000 - elapsed) / 1000));
          return {
            data: null,
            error: buildFunctionError('Mediátora môžete požiadať znova o chvíľu.', 429, {
              retry_after: retryAfter,
            }),
          };
        }
        db.mediator_case_limits[body.caseId] = now;
      } else {
        const prev = db.mediator_coach_limits[user.id] || 0;
        const elapsed = now - prev;
        if (elapsed < 5_000) {
          const retryAfter = Math.max(1, Math.ceil((5_000 - elapsed) / 1000));
          return {
            data: null,
            error: buildFunctionError('Mediátora môžete požiadať znova o chvíľu.', 429, {
              retry_after: retryAfter,
            }),
          };
        }
        db.mediator_coach_limits[user.id] = now;
      }

      const caseMessages = db.chat_messages
        .filter((m) => m.case_id === body.caseId)
        .slice(-40);

      const result = buildLocalMediatorResult({
        caseRecord,
        messages: caseMessages,
        mode: body.mode,
        action: body.action,
        userQuestion: typeof body.userQuestion === 'string' ? body.userQuestion.trim() : '',
        draftMessage: typeof body.draftMessage === 'string' ? body.draftMessage.trim() : '',
      });

      if (body.action === 'private_coach') {
        saveDb(db);
        return { data: { ok: true, coaching: result }, error: null };
      }

      const mergedNeeds = { ...(caseRecord.case_memory?.needs || {}) };
      for (const item of result.participant_perspectives || []) {
        if (item?.name && item?.underlying_need) mergedNeeds[item.name] = item.underlying_need;
      }
      const nowIso = new Date(now).toISOString();
      caseRecord.pace_status = result.pace_status;
      caseRecord.last_activity_at = nowIso;
      caseRecord.case_memory = {
        ...caseRecord.case_memory,
        ...result.updated_memory,
        needs: mergedNeeds,
      };
      if (caseRecord.phase !== 'resolved') {
        if (result.agreement_proposal) caseRecord.phase = 'compromise';
        else if (Object.keys(mergedNeeds).length > 0 || body.mode === 'needs' || caseMessages.length >= 2) {
          caseRecord.phase = 'needs';
        }
      }

      let agreement = null;
      if (result.agreement_proposal) {
        agreement = {
          id: createUuid(),
          case_id: body.caseId,
          proposal_text: result.agreement_proposal,
          accepted_by: [],
          status: 'pending',
          created_at: nowIso,
        };
        db.case_agreements.push(agreement);
      }

      const mediatorMessage = {
        id: db.nextMessageId++,
        case_id: body.caseId,
        sender_id: null,
        sender_name: 'Mediátor',
        message: result.summary,
        is_mediator: true,
        message_type: agreement ? 'agreement' : 'mediator',
        agreement_id: agreement ? agreement.id : null,
        structured_data: result,
        created_at: nowIso,
      };
      db.chat_messages.push(mediatorMessage);
      saveDb(db);

      emitChange('conflict_cases', 'UPDATE', caseRecord);
      if (agreement) emitChange('case_agreements', 'INSERT', agreement);
      emitChange('chat_messages', 'INSERT', mediatorMessage);
      return { data: { ok: true }, error: null };
    },
  };

  return {
    auth,
    rpc,
    from,
    channel,
    removeChannel,
    functions,
    async requestInviteToken() {
      const err = new Error('Lokálny režim používa klasický odkaz.');
      err.status = 404;
      throw err;
    },
    async claimInviteToken() {
      throw new Error('Jednorazové tokeny nie sú dostupné v lokálnom režime.');
    },
    async applyCaseTtl({ days = 14 } = {}) {
      return { ok: true, persisted: false, days };
    },
    async getBlindSyncState() {
      const err = new Error('Lokálny režim');
      err.status = 404;
      throw err;
    },
    async submitBlindSync() {
      const err = new Error('Lokálny režim');
      err.status = 404;
      throw err;
    },
  };
}
