export const MAX_ATTACHMENT_DATA_URL_LENGTH = 680_000;

export const MAX_DOCUMENT_BYTES = 500 * 1024;

export const SAFE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const SAFE_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'txt',
  'csv',
  'md',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'odt',
  'rtf',
]);

export const SAFE_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
]);

const FORBIDDEN_DATA_MIMES = new Set([
  'text/html',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-msdownload',
  'application/vnd.android.package-archive',
]);

export function sanitizeFileName(name, fallback = 'subor') {
  const raw = String(name ?? '');
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const code = raw.charCodeAt(i);
    if (code < 32 || '/\\:*?"<>|'.includes(ch)) continue;
    cleaned += ch;
  }
  const trimmed = cleaned.trim().slice(0, 100);
  return trimmed || fallback;
}

export function formatFileSize(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExtension(fileName) {
  const clean = sanitizeFileName(fileName, '');
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

export function isAllowedDocumentFile(fileName, mimeType = '') {
  const ext = getFileExtension(fileName);
  if (!SAFE_DOCUMENT_EXTENSIONS.has(ext)) return false;
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (!cleanMime || cleanMime === 'application/octet-stream') return true;
  if (FORBIDDEN_DATA_MIMES.has(cleanMime)) return false;
  return SAFE_DOCUMENT_MIMES.has(cleanMime);
}

export function encodeAttachmentLabel({ kind, fileName } = {}) {
  if (kind === 'image') return '🖼️ Obrázok';
  return `📄 ${sanitizeFileName(fileName, 'Dokument')}`;
}

export function isDefaultAttachmentLabel(text, attachment) {
  if (!attachment || typeof attachment !== 'object') return false;
  return (
    String(text || '').trim() ===
    encodeAttachmentLabel({ kind: attachment.kind, fileName: attachment.file_name })
  );
}

function parseDataUrlHeader(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (
    !trimmed.startsWith('data:') ||
    trimmed.length < 32 ||
    trimmed.length > MAX_ATTACHMENT_DATA_URL_LENGTH
  ) {
    return null;
  }
  const markerIndex = trimmed.indexOf(';base64,');
  if (markerIndex <= 5) return null;
  const mime = trimmed.slice(5, markerIndex).trim().toLowerCase();
  return { trimmed, mime };
}

export function sanitizeAttachmentStructuredData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  if (raw.kind === 'image') {
    const parsed = parseDataUrlHeader(raw.data_url);
    if (!parsed || !SAFE_IMAGE_MIMES.has(parsed.mime)) return null;
    const width = Math.max(0, Math.min(4096, Math.round(Number(raw.width) || 0)));
    const height = Math.max(0, Math.min(4096, Math.round(Number(raw.height) || 0)));
    const sizeBytes = Math.max(
      0,
      Math.min(MAX_ATTACHMENT_DATA_URL_LENGTH, Math.round(Number(raw.size_bytes) || Math.round(parsed.trimmed.length * 0.75))),
    );
    return {
      kind: 'image',
      data_url: parsed.trimmed,
      file_name: sanitizeFileName(raw.file_name, 'screenshot.jpg'),
      mime_type: parsed.mime,
      width,
      height,
      size_bytes: sizeBytes,
    };
  }

  if (raw.kind === 'file') {
    const parsed = parseDataUrlHeader(raw.data_url);
    if (!parsed || FORBIDDEN_DATA_MIMES.has(parsed.mime)) return null;
    const fileName = sanitizeFileName(raw.file_name, 'dokument');
    if (!isAllowedDocumentFile(fileName, parsed.mime)) return null;
    const declaredMime = String(raw.mime_type || parsed.mime)
      .split(';')[0]
      .trim()
      .toLowerCase();
    const safeMime =
      declaredMime && !FORBIDDEN_DATA_MIMES.has(declaredMime) ? declaredMime.slice(0, 120) : parsed.mime;
    const sizeBytes = Math.max(
      0,
      Math.min(MAX_ATTACHMENT_DATA_URL_LENGTH, Math.round(Number(raw.size_bytes) || Math.round(parsed.trimmed.length * 0.75))),
    );
    return {
      kind: 'file',
      data_url: parsed.trimmed,
      file_name: fileName,
      mime_type: safeMime || 'application/octet-stream',
      size_bytes: sizeBytes,
    };
  }

  return null;
}

export function parseAttachmentMessage(message) {
  return sanitizeAttachmentStructuredData(message?.structured_data);
}

export function dataUrlToBlob(dataUrl) {
  const commaIdx = String(dataUrl || '').indexOf(',');
  if (commaIdx <= 0) return new Blob([], { type: 'application/octet-stream' });
  const header = dataUrl.slice(5, commaIdx);
  const mime = header.split(';')[0].trim() || 'application/octet-stream';
  const base64 = dataUrl.slice(commaIdx + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}
