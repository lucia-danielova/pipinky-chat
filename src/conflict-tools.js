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

  if (
    mood === 'conflict' ||
    paceStatus === 'slow_down' ||
    (lastUserTone?.level === 'sharp' && prevUserTone?.level === 'sharp')
  ) {
    level = 'red';
    label = 'Vysoké napätie';
  } else if (
    lastUserTone?.level === 'sharp' ||
    lastUserTone?.level === 'defensive' ||
    paceStatus === 'active'
  ) {
    level = 'orange';
    label = 'Rastúce napätie';
  }

  return {
    level,
    label,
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
