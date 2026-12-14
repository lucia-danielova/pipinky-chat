export const SCENARIO_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'parenting',
    icon: '👨‍👩‍👧',
    label: 'Rodičovská dohoda & deti',
    defaultTitle: 'Rodičovská dohoda',
    starterPrompt:
      'Záleží nám obom na pokoji a istote detí. Poďme si pokojne nastaviť jasné pravidlá.',
  }),
  Object.freeze({
    id: 'finance',
    icon: '💶',
    label: 'Financie a náklady',
    defaultTitle: 'Financie a delenie nákladov',
    starterPrompt:
      'Chcem sa vecne a férovo dohodnúť na spoločných výdavkoch a rozpočte.',
  }),
  Object.freeze({
    id: 'relationship',
    icon: '💬',
    label: 'Partnerstvo & hranice',
    defaultTitle: 'Partnerské nedorozumenie',
    starterPrompt:
      'Záleží mi na našom vzťahu a chcem si v pokoji vypočuť obe strany bez výčitiek.',
  }),
  Object.freeze({
    id: 'work_neighbor',
    icon: '🤝',
    label: 'Práca / susedský spor',
    defaultTitle: 'Pracovná alebo susedská dohoda',
    starterPrompt:
      'Hľadám vecné a férové riešenie našej situácie, ktoré bude fungovať pre oboch.',
  }),
  Object.freeze({
    id: 'custom',
    icon: '✏️',
    label: 'Vlastná téma',
    defaultTitle: '',
    starterPrompt: '',
  }),
]);

export const QUICK_REACTIONS = Object.freeze([
  Object.freeze({ id: 'understand', short: '🤝 Rozumiem', label: 'Rozumiem tvojmu pohľadu' }),
  Object.freeze({ id: 'noted', short: '✓ Beriem na vedomie', label: 'Beriem na vedomie' }),
]);

const ALLOWED_REACTION_IDS = new Set(QUICK_REACTIONS.map((item) => item.id));

export function sanitizeReactionStructuredData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind !== 'reaction') return null;
  const targetId = typeof raw.target_message_id === 'string' ? raw.target_message_id.trim() : '';
  const reactionId = typeof raw.reaction_id === 'string' ? raw.reaction_id.trim() : '';
  if (!targetId || targetId.length > 64 || !ALLOWED_REACTION_IDS.has(reactionId)) return null;
  return {
    kind: 'reaction',
    target_message_id: targetId,
    reaction_id: reactionId,
  };
}

export function parseReactionMessage(message) {
  return sanitizeReactionStructuredData(message?.structured_data);
}

const SHARP_PATTERN =
  /(vždy len|vzdy len|nikdy ma|nikdy ne|tvoja vina|kvôli tebe|kvoli tebe|klameš|klames|hlúpy|hlupa|hlupák|neschopn|kašleš|kasles|dosť bolo|dost bolo|nenávid|nenavid|manipul|idiot)/i;
const DEFENSIVE_PATTERN =
  /(nie je pravda|ale ty|to si ty|ja za to nemôžem|ja za to nemozem|zase začínaš|zase zacinas|preháňaš|prehanas|čo odo mňa chceš|co odo mna chces|nič som neurobil|nic som neurobil|vymýšľaš si|vymyslas si)/i;
const VULNERABLE_PATTERN =
  /(cítim sa|citim sa|bolí ma|boli ma|bojím sa|bojim sa|mám obavu|mam obavu|je mi ťažko|je mi tazko|záleží mi|zalezi mi|potrebujem|mrzí ma|mrzi ma|prepáč|prepac|som unaven)/i;

export function analyzeMessageTone(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.length < 6) return null;

  const isLong = trimmed.length >= 280;
  const hasCapsShouting = /[A-ZÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ]{5,}/.test(trimmed);
  const hasExclamations = /!{2,}/.test(trimmed);

  if (hasCapsShouting || hasExclamations || SHARP_PATTERN.test(trimmed)) {
    return {
      level: 'sharp',
      label: 'Ostrá',
      hint: 'Môže pôsobiť útočne — skús zjemniť',
      isLong,
    };
  }
  if (DEFENSIVE_PATTERN.test(trimmed)) {
    return {
      level: 'defensive',
      label: 'Obranná',
      hint: 'Pôsobí napäto — pomôže Ja-výrok',
      isLong,
    };
  }
  if (VULNERABLE_PATTERN.test(trimmed)) {
    return {
      level: 'vulnerable',
      label: 'Zraniteľná',
      hint: 'Otvorený a úprimný tón',
      isLong,
    };
  }
  return {
    level: 'calm',
    label: 'Vecná',
    hint: 'Pokojný a zrozumiteľný tón',
    isLong,
  };
}

export function computeTemperatureSignal({ mood = 'default', paceStatus = 'calm', messages = [] } = {}) {
  const relevant = [...(Array.isArray(messages) ? messages : [])]
    .filter((msg) => msg && msg.message_type !== 'system' && !parseReactionMessage(msg))
    .sort((a, b) => Number(a.id) - Number(b.id));

  const latestRelevant = relevant[relevant.length - 1] || null;
  const latestIsMediator = Boolean(
    latestRelevant &&
      (latestRelevant.is_mediator ||
        latestRelevant.message_type === 'mediator' ||
        latestRelevant.message_type === 'agreement'),
  );

  const userMessages = relevant.filter(
    (msg) => !msg.is_mediator && msg.message_type !== 'mediator' && msg.message_type !== 'agreement',
  );
  const lastTwoUser = userMessages.slice(-2);
  const lastUserTone = lastTwoUser.length
    ? analyzeMessageTone(lastTwoUser[lastTwoUser.length - 1]?.message)
    : null;
  const prevUserTone =
    lastTwoUser.length >= 2 ? analyzeMessageTone(lastTwoUser[0]?.message) : null;

  let level = 'green';
  let label = 'Konštruktívny tón';
  const gottman = detectGottmanHorsemen(userMessages);

  if (
    mood === 'conflict' ||
    paceStatus === 'slow_down' ||
    (lastUserTone?.level === 'sharp' && prevUserTone?.level === 'sharp') ||
    gottman.score >= 3
  ) {
    level = 'red';
    label = 'Vysoké napätie';
  } else if (
    lastUserTone?.level === 'sharp' ||
    lastUserTone?.level === 'defensive' ||
    paceStatus === 'active' ||
    gottman.score >= 2
  ) {
    level = 'orange';
    label = 'Rastúce napätie';
  }

  return {
    level,
    label,
    horsemen: gottman.detected,
    shouldNudge: level === 'red' && Boolean(latestRelevant) && !latestIsMediator,
    latestTriggerId: latestRelevant ? String(latestRelevant.id ?? '') : '',
  };
}

export function computeBridgeProgress(phase) {
  const stepMap = {
    intake: { completedStones: 1, phaseLabel: '1. Pohľady' },
    exploration: { completedStones: 1, phaseLabel: '1. Pohľady' },
    needs: { completedStones: 2, phaseLabel: '2. Potreby' },
    compromise: { completedStones: 3, phaseLabel: '3. Kompromis' },
    resolved: { completedStones: 4, phaseLabel: '4. Dohoda' },
  };
  const resolved = stepMap[phase] || stepMap.intake;
  return {
    completedStones: resolved.completedStones,
    totalStones: 4,
    phaseLabel: resolved.phaseLabel,
  };
}

export function formatPauseMinutesSk(minutes) {
  const m = Math.max(1, Math.min(15, Math.round(Number(minutes) || 1)));
  if (m === 1) return '1 minútu';
  if (m >= 2 && m <= 4) return `${m} minúty`;
  return `${m} minút`;
}

export function formatPauseAnnouncement(participantName, minutes) {
  const cleanName = String(participantName || 'Účastník').trim() || 'Účastník';
  return `${cleanName}: Potrebujem ${formatPauseMinutesSk(minutes)} na vydýchnutie, o chvíľu som späť.`;
}

const PAUSE_MESSAGE_PATTERN_A = /^([^:]+):\s*Potrebujem\s+(\d+)\s+minút/i;
const PAUSE_MESSAGE_PATTERN_B = /^(.+?)\s+si dáva krátku prestávku\s*\((\d+)\s*min\)/i;

export function detectActivePause(messages = [], currentParticipant = '', nowMs = Date.now()) {
  const selfName = String(currentParticipant || '').trim();
  const windowMs = 6 * 60 * 1000;
  const sorted = [...(Array.isArray(messages) ? messages : [])]
    .filter((msg) => msg && msg.message_type === 'system')
    .sort((a, b) => Number(a.id) - Number(b.id));

  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const msg = sorted[i];
    const createdMs = Date.parse(msg.created_at || '');
    if (Number.isFinite(createdMs) && nowMs - createdMs > windowMs) {
      continue;
    }
    const text = String(msg.message || '').trim();
    const match = text.match(PAUSE_MESSAGE_PATTERN_A) || text.match(PAUSE_MESSAGE_PATTERN_B);
    if (!match) continue;
    const participantName = String(match[1] || '').trim();
    const minutes = Math.max(1, Math.min(15, Number(match[2]) || 1));
    if (!participantName || (selfName && participantName === selfName)) continue;
    return { participantName, minutes };
  }
  return null;
}

function stripAccents(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CLIENT_VIOLENCE_RE =
  /\b(udrel|udrela|udri|bije|zmlatil|zmlatila|facku|fackal|fackala|zbil|zbila|zbijem\s+ta|zmlatim\s+ta|rozbijem\s+ti|zlomim\s+ti|zabijem\s+ta|zabit\s+ta|zabije\s+ma|chce\s+ma\s+zabit|uskrtim|skrtil\s+ma|skrtila\s+ma|napadol\s+ma|napadla\s+ma|vyhraza\s+sa\s+mi|bojim\s+sa\s+o\s+zivot|fyzick\w*\s+nasil|domac\w*\s+nasil|uhodil\s+me|zabiju\s+te)\b/i;

const CLIENT_SELF_HARM_RE =
  /\b(chcem\s+sa\s+zabit|zabijem\s+sa|chci\s+se\s+zabit|zabiju\s+se|skoncujem\s+so\s+zivotom|ukoncim\s+zivot|samovrazd\w*|sebevrazd\w*|ublizim\s+si|chcem\s+si\s+ublizit|nechcem\s+uz\s+zit|nechcem\s+zit)\b/i;

export function detectClientCrisisSignal(text) {
  const normalized = stripAccents(text);
  if (!normalized.trim()) return { triggered: false, category: null };
  if (CLIENT_SELF_HARM_RE.test(normalized)) return { triggered: true, category: 'self_harm' };
  if (CLIENT_VIOLENCE_RE.test(normalized)) return { triggered: true, category: 'violence' };
  return { triggered: false, category: null };
}

const HORSEMAN_CRITICISM_RE = /\b(vzdycky|vzdy|nikdy|kazdy den|stale len|ty si tak|si sebeck|si neschopn)\b/i;
const HORSEMAN_CONTEMPT_RE = /\b(smiesny|smiesna|trapny|trapna|idiot|hlupak|hlupa|chudak|uboziak|na smiech)\b/i;
const HORSEMAN_DEFENSIVENESS_RE = /\b(nie je pravda|ale ty|ja za to nemozem|to je tvoja vina|kvôli tebe|kvoli tebe|prehanas|vymyslas si)\b/i;
const HORSEMAN_STONEWALLING_RE = /\b(nemam sa s tebou o com bavit|kaslem na to|koncim|nebudem odpisovat|odchadzam|dost bolo|nema to zmysel)\b/i;

export function detectGottmanHorsemen(messages = []) {
  const recent = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.is_mediator && m.message_type !== 'mediator' && m.message_type !== 'system')
    .slice(-4);
  const found = new Set();
  for (const msg of recent) {
    const clean = stripAccents(msg.message);
    if (!clean) continue;
    if (HORSEMAN_CRITICISM_RE.test(clean)) found.add('Kritika');
    if (HORSEMAN_CONTEMPT_RE.test(clean)) found.add('Pohŕdanie');
    if (HORSEMAN_DEFENSIVENESS_RE.test(clean)) found.add('Defenzíva');
    if (HORSEMAN_STONEWALLING_RE.test(clean)) found.add('Ignorovanie');
  }
  const detected = [...found];
  const score = detected.length + (found.has('Pohŕdanie') ? 1 : 0);
  return { detected, score, escalated: score >= 2 };
}

export function buildWarmInviteMessage({ title = '', inviterName = '', situationSummary = '', shareUrl = '' } = {}) {
  const cleanTitle = String(title || '').trim();
  const cleanInviter = String(inviterName || '').trim();
  const cleanSummary = String(situationSummary || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 140);
  const topic = cleanTitle && cleanTitle !== 'Súkromný rozhovor' ? `téme „${cleanTitle}“` : 'tom, čo riešime';
  const opener = cleanInviter ? `Ahoj, tu ${cleanInviter}. ` : 'Ahoj. ';
  const middle = cleanSummary
    ? `Nechcem sa hádať, záleží mi na tom, aby sme sa v pokoji pochopili (${topic}). Pripravil/a som nám neutrálny priestor na pár minút — môj východiskový pohľad: „${cleanSummary}“.`
    : `Nechcem sa hádať, záleží mi na tom, aby sme sa v ${topic} navzájom pochopili. Otvoril/a som nám na 10 minút neutrálny priestor bez zbytočných výčitiek.`;
  return shareUrl ? `${opener}${middle}\n\nStačí kliknúť sem: ${shareUrl}` : `${opener}${middle}`;
}

export function shouldApplySlowDownFriction({ paceStatus = 'calm', temperatureLevel = 'green', toneLevel = 'calm' } = {}) {
  const stressedRoom = paceStatus === 'slow_down' || temperatureLevel === 'red';
  const tenseDraft = toneLevel === 'sharp' || toneLevel === 'defensive';
  return stressedRoom && tenseDraft;
}

export function draftStorageKey(caseId) {
  return `pipinky-draft-v1:${String(caseId || '').trim()}`;
}

export function saveLocalDraft(storage, caseId, text) {
  const key = draftStorageKey(caseId);
  if (!storage || !caseId) return false;
  try {
    const val = String(text || '');
    if (!val.trim()) storage.removeItem(key);
    else storage.setItem(key, val);
    return true;
  } catch {
    return false;
  }
}

export function loadLocalDraft(storage, caseId) {
  const key = draftStorageKey(caseId);
  if (!storage || !caseId) return '';
  try {
    return String(storage.getItem(key) || '');
  } catch {
    return '';
  }
}

export function clearLocalDraft(storage, caseId) {
  const key = draftStorageKey(caseId);
  if (!storage || !caseId) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors cleanly.
  }
}

const PHASE_MICROCOPY = Object.freeze({
  intake: Object.freeze({
    placeholder: 'Popíš za seba, ako to vidíš…',
    mediatorCta: 'Zhrnúť oba pohľady',
    thinkingLabel: 'Mediátor číta vaše pohľady…',
  }),
  exploration: Object.freeze({
    placeholder: 'Popíš za seba, ako to vidíš…',
    mediatorCta: 'Zhrnúť oba pohľady',
    thinkingLabel: 'Mediátor číta vaše pohľady…',
  }),
  needs: Object.freeze({
    placeholder: 'Čo teraz najviac potrebuješ?',
    mediatorCta: 'Pomenovať potreby',
    thinkingLabel: 'Mediátor hľadá spoločné potreby…',
  }),
  compromise: Object.freeze({
    placeholder: 'Navrhni krok, ktorý funguje pre oboch…',
    mediatorCta: 'Nájsť spoločný návrh',
    thinkingLabel: 'Mediátor pripravuje návrh…',
  }),
  resolved: Object.freeze({
    placeholder: 'Doplň poznámku k dohode…',
    mediatorCta: 'Skontrolovať dohodu',
    thinkingLabel: 'Mediátor kontroluje dohodu…',
  }),
});

export function getPhaseMicrocopy(phase) {
  return PHASE_MICROCOPY[phase] || PHASE_MICROCOPY.intake;
}

export function formatUnreadPillLabel(count) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  if (n === 1) return '↓ 1 nová správa';
  if (n <= 4) return `↓ ${n} nové správy`;
  return `↓ ${n} nových správ`;
}

export const MAX_MESSAGE_CHARS = 2000;
export const CHAR_COUNTER_THRESHOLD = 1600;

export function formatCharCounter(length) {
  const n = Math.max(0, Math.floor(Number(length) || 0));
  if (n < CHAR_COUNTER_THRESHOLD) return null;
  const formatted = n >= 1000 ? `${Math.floor(n / 1000)} ${String(n % 1000).padStart(3, '0')}` : String(n);
  return {
    text: `${formatted} / 2 000`,
    level: n >= 1900 ? 'danger' : 'warn',
  };
}

export function shouldCollapseLongMessage(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (trimmed.length > 420) return true;
  const lines = trimmed.split(/\r?\n/);
  return lines.length > 7;
}

export function formatRoomCodeInput(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value) || value.includes('#invite=') || /Heslo:/i.test(value)) {
    return value;
  }
  const compact = value.replace(/\s+/g, '').toUpperCase();
  if (/^MED[A-F0-9]{1,6}$/.test(compact)) {
    return `MED-${compact.slice(3)}`;
  }
  if (/^[A-F0-9]{6}$/.test(compact)) {
    return `MED-${compact}`;
  }
  return compact;
}

export function buildReplyQuotePrefix(senderName, snippet) {
  const cleanName = String(senderName || 'Účastník').trim().slice(0, 40) || 'Účastník';
  const flatSnippet = String(snippet || '')
    .replace(/^>\s*@[^:]+:\s*[^\r\n]+\r?\n*/u, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  if (!flatSnippet) return '';
  return `> @${cleanName}: ${flatSnippet}\n\n`;
}

export function parseReplyQuote(messageText) {
  const text = String(messageText || '');
  const match = text.match(/^>\s*@([^:\r\n]{1,45}):\s*([^\r\n]{1,120})\r?\n+(.*)$/s);
  if (!match) return null;
  return {
    senderName: match[1].trim(),
    snippet: match[2].trim(),
    body: match[3].trim(),
  };
}

export function formatPhaseDividerLabel(phase) {
  if (phase === 'needs') return 'Fáza 2 · Pomenovanie potrieb';
  if (phase === 'compromise') return 'Fáza 3 · Hľadanie kompromisu';
  if (phase === 'resolved') return 'Fáza 4 · Zapečatená dohoda';
  return '';
}

export const EMPTY_COMPOSER_STARTERS = Object.freeze([
  'Cítim sa teraz ',
  'Potreboval/a by som ',
  'Chápem, že pre teba je dôležité ',
]);
