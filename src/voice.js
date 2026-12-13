export const MAX_VOICE_SECONDS = 90;

export const MAX_VOICE_DATA_URL_LENGTH = 450_000;

export const VOICE_MIME_CANDIDATES = Object.freeze([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]);

export function formatVoiceDuration(seconds) {
  const total = Math.max(0, Math.min(3599, Math.round(Number(seconds) || 0)));
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function encodeVoiceLabel(durationSec) {
  const cleanSec = Math.max(1, Math.min(MAX_VOICE_SECONDS, Math.round(Number(durationSec) || 1)));
  return `🎤 Hlasová správa (${formatVoiceDuration(cleanSec)})`;
}

export function sanitizeVoiceStructuredData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind !== 'voice') return null;

  const dataUrl = typeof raw.audio_data_url === 'string' ? raw.audio_data_url.trim() : '';
  if (
    !dataUrl.startsWith('data:audio/') ||
    dataUrl.length < 32 ||
    dataUrl.length > MAX_VOICE_DATA_URL_LENGTH
  ) {
    return null;
  }

  const parsedDuration = Math.round(Number(raw.duration_sec) || 1);
  const durationSec = Math.max(1, Math.min(MAX_VOICE_SECONDS, parsedDuration));
  const mimeType = String(raw.mime_type || 'audio/webm')
    .trim()
    .slice(0, 64) || 'audio/webm';

  return {
    kind: 'voice',
    audio_data_url: dataUrl,
    duration_sec: durationSec,
    mime_type: mimeType,
  };
}

export function parseVoiceMessage(message) {
  return sanitizeVoiceStructuredData(message?.structured_data);
}

export function pickSupportedAudioMimeType(mediaRecorderClass = globalThis.MediaRecorder) {
  if (!mediaRecorderClass || typeof mediaRecorderClass.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of VOICE_MIME_CANDIDATES) {
    try {
      if (mediaRecorderClass.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore MIME check errors and keep scanning candidates.
    }
  }
  return '';
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Zvukovú nahrávku sa nepodarilo spracovať.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}
