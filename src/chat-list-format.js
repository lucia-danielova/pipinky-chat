/** Formats a timestamp for the WhatsApp-style chat list row. */
export function formatChatTime(timestampMs, nowMs = Date.now()) {
  const ts = Number(timestampMs);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const date = new Date(ts);
  const now = new Date(nowMs);
  if (Number.isNaN(date.getTime()) || Number.isNaN(now.getTime())) return '';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (dayDiff === 0) {
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  if (dayDiff === 1) return 'Včera';
  return `${date.getDate()}. ${date.getMonth() + 1}.`;
}

/** Extracts 1-2 uppercase initials from a chat title for the circle avatar. */
export function getAvatarInitials(title) {
  const clean = String(title || '').trim();
  if (!clean) return 'MP';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0])[0] || ''}${Array.from(words[1])[0] || ''}`.toUpperCase();
  }
  const chars = Array.from(words[0]);
  return chars.slice(0, 2).join('').toUpperCase() || 'MP';
}

/** Deterministic colour variant index (0..5) for a chat avatar. */
export function getAvatarVariant(seed) {
  const str = String(seed || '');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 6;
}

/** Builds a clean single-line last-message preview for the chats list. */
export function summarizeLastMessage(message) {
  if (!message || typeof message !== 'object') return '';
  const isMediator = Boolean(message.is_mediator) || message.message_type === 'mediator';
  const sender = typeof message.sender_name === 'string' ? message.sender_name.trim() : '';
  const prefix = isMediator ? 'AI Mediátor: ' : sender ? `${sender}: ` : '';

  const rawText = String(message.message || '').trim();
  if (!rawText) return '';
  if (rawText.startsWith('[sticker:')) {
    return `${prefix}Poslal(a) nálepku`;
  }

  const flat = rawText.replace(/\s+/g, ' ').trim();
  const full = `${prefix}${flat}`;
  const chars = Array.from(full);
  if (chars.length <= 76) return full;
  return `${chars.slice(0, 75).join('')}…`;
}
