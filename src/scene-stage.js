import { isDefaultAttachmentLabel, parseAttachmentMessage } from './attachments.js';
import { parseReactionMessage } from './conflict-tools.js';
import { parseStickerMessage } from './stickers.js';
import { parseVoiceMessage } from './voice.js';

function truncateSnippet(text, maxLen = 44) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function summarizeSceneSnippet(message, maxLen = 44) {
  if (!message || typeof message !== 'object') return '';

  const voice = parseVoiceMessage(message);
  if (voice) return truncateSnippet('🎙 Hlasová správa', maxLen);

  const attachment = parseAttachmentMessage(message);
  if (attachment) {
    if (attachment.kind === 'image') {
      const caption =
        !isDefaultAttachmentLabel(message.message, attachment) && String(message.message || '').trim();
      return truncateSnippet(caption ? `📷 ${caption}` : '📷 Obrázok', maxLen);
    }
    return truncateSnippet(`📄 ${attachment.file_name || 'Dokument'}`, maxLen);
  }

  const sticker = parseStickerMessage(message.message);
  if (sticker) return truncateSnippet(`✨ ${sticker.label}`, maxLen);

  const data = message.structured_data;
  if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.summary === 'string' && data.summary.trim()) {
    return truncateSnippet(data.summary, maxLen);
  }

  return truncateSnippet(message.message, maxLen);
}

function normalizeParticipants(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const clean = String(raw || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function toOnlineSet(onlineParticipants) {
  const out = new Set();
  if (!onlineParticipants) return out;
  for (const item of onlineParticipants) {
    const clean = String(item || '').trim();
    if (clean) out.add(clean);
  }
  return out;
}

export function buildSceneStageModel({
  participants = [],
  onlineParticipants = new Set(),
  currentParticipant = '',
  currentUserId = '',
  messages = [],
  invitePending = false,
  mood = 'default',
  mediateInFlight = false,
} = {}) {
  const normalizedParticipants = normalizeParticipants(participants);
  const cleanCurrentParticipant = String(currentParticipant || '').trim();
  const cleanUserId = String(currentUserId || '').trim();
  const onlineSet = toOnlineSet(onlineParticipants);

  const selfName = cleanCurrentParticipant || normalizedParticipants[0] || 'Ja';
  const otherNames = normalizedParticipants.filter((name) => name !== selfName);
  const isOtherWaiting = otherNames.length === 0;
  const primaryOtherName = otherNames[0] || (invitePending ? 'Pozvaný účastník' : 'Druhá strana');
  const extraNames = otherNames.slice(1);

  const sortedMessages = [...(Array.isArray(messages) ? messages : [])]
    .filter((msg) => msg && msg.message_type !== 'system' && !parseReactionMessage(msg))
    .sort((a, b) => Number(a.id) - Number(b.id));

  let latestSelfMsg = null;
  let latestOtherMsg = null;
  let latestMediatorMsg = null;
  let latestSpeaker = null;

  for (const msg of sortedMessages) {
    const data = msg.structured_data;
    const isAttachmentOrVoice = Boolean(parseVoiceMessage(msg) || parseAttachmentMessage(msg));
    const hasStructuredCard =
      !isAttachmentOrVoice && data && typeof data === 'object' && !Array.isArray(data);
    const isMediator =
      Boolean(msg.is_mediator) ||
      msg.message_type === 'mediator' ||
      msg.message_type === 'agreement' ||
      hasStructuredCard;

    if (isMediator) {
      latestMediatorMsg = msg;
      latestSpeaker = 'mediator';
      continue;
    }

    const senderId = String(msg.sender_id || '').trim();
    const senderName = String(msg.sender_name || '').trim();
    const isSelf =
      (cleanUserId && senderId === cleanUserId) ||
      (cleanCurrentParticipant && senderName === cleanCurrentParticipant);

    if (isSelf) {
      latestSelfMsg = msg;
      latestSpeaker = 'self';
    } else {
      latestOtherMsg = msg;
      latestSpeaker = 'other';
    }
  }

  const normalizedMood = mood === 'conflict' || mood === 'harmony' ? mood : 'default';
  let statusLabel = 'Mediátor';
  if (mediateInFlight) statusLabel = 'Premýšľa…';
  else if (normalizedMood === 'conflict') statusLabel = 'Upokojuje';
  else if (normalizedMood === 'harmony') statusLabel = 'Harmónia';

  return {
    selfSeat: {
      name: selfName,
      isOnline: true,
      latestSnippet: latestSelfMsg ? summarizeSceneSnippet(latestSelfMsg) : '',
      isLatestSpeaker: latestSpeaker === 'self',
    },
    otherSeat: {
      name: primaryOtherName,
      displayLabel: extraNames.length > 0 ? `${primaryOtherName} +${extraNames.length}` : primaryOtherName,
      extraNames,
      extraCount: extraNames.length,
      isOnline: otherNames.some((name) => onlineSet.has(name)),
      isWaiting: isOtherWaiting,
      latestSnippet: latestOtherMsg
        ? summarizeSceneSnippet(latestOtherMsg)
        : isOtherWaiting
          ? invitePending
            ? 'Pozvánka odoslaná…'
            : 'Čaká na pripojenie'
          : '',
      isLatestSpeaker: latestSpeaker === 'other',
    },
    mediatorNode: {
      mood: normalizedMood,
      isThinking: Boolean(mediateInFlight),
      isLatestSpeaker: latestSpeaker === 'mediator',
      statusLabel,
      latestSnippet: latestMediatorMsg ? summarizeSceneSnippet(latestMediatorMsg, 52) : '',
    },
  };
}
