const CASE_CODE_EXACT = /^MED-[A-F0-9]{6}$/;
const CASE_CODE_SEARCH = /\b(MED-[A-Fa-f0-9]{6})\b/i;

export const PUBLIC_APP_ORIGIN = 'https://lucia-danielova.github.io';
export const PUBLIC_APP_PATHNAME = '/pipinky-chat/';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', '10.0.2.2']);

export function isLocalOrAppOrigin(origin) {
  const raw = String(origin || '').trim();
  if (!raw || raw === 'null') return true;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    const host = parsed.hostname.toLowerCase();
    if (LOCAL_HOSTNAMES.has(host) || host.endsWith('.local')) return true;
    return false;
  } catch {
    return true;
  }
}

export function resolvePublicShareBase(origin, pathname, { publicBaseUrl = '' } = {}) {
  const explicit = String(publicBaseUrl || '').trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (!isLocalOrAppOrigin(parsed.origin)) {
        return { origin: parsed.origin, pathname: parsed.pathname || '/' };
      }
    } catch {
      // Ignore malformed explicit override and fall back cleanly.
    }
  }
  if (isLocalOrAppOrigin(origin)) {
    return { origin: PUBLIC_APP_ORIGIN, pathname: PUBLIC_APP_PATHNAME };
  }
  return { origin: String(origin), pathname: pathname || '/' };
}

export function buildInviteUrl(origin, pathname, code, password, meta = {}) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  const basePath = `${origin || ''}${pathname || '/'}`;
  const params = new URLSearchParams();
  params.set('invite', normalizedCode);
  const token = typeof meta?.token === 'string' ? meta.token.trim() : '';
  if (token) {
    params.set('tkn', token);
  } else if (password) {
    params.set('p', String(password));
  }
  const e2eeKey = typeof meta?.e2eeKey === 'string' ? meta.e2eeKey.trim() : '';
  if (e2eeKey) {
    params.set('k', e2eeKey);
  }
  const title = typeof meta?.title === 'string' ? meta.title.trim().slice(0, 80) : '';
  if (title) {
    params.set('t', title);
  }
  const inviter = typeof meta?.inviter === 'string' ? meta.inviter.trim().slice(0, 40) : '';
  if (inviter) {
    params.set('from', inviter);
  }
  return `${basePath}#${params.toString()}`;
}

export function parseInviteFromLocation(locationLike) {
  const hash = String(locationLike?.hash || '');
  if (hash.length > 1) {
    const hashParams = new URLSearchParams(hash.slice(1));
    const rawInvite = hashParams.get('invite');
    if (rawInvite !== null) {
      const code = rawInvite.trim().toUpperCase();
      if (CASE_CODE_EXACT.test(code)) {
        const title = (hashParams.get('t') || '').trim().slice(0, 80);
        const inviter = (hashParams.get('from') || '').trim().slice(0, 40);
        const token = (hashParams.get('tkn') || '').trim();
        const e2eeKey = (hashParams.get('k') || '').trim();
        return {
          code,
          password: hashParams.get('p') || '',
          ...(token ? { token } : {}),
          ...(e2eeKey ? { e2eeKey } : {}),
          ...(title ? { title } : {}),
          ...(inviter ? { inviter } : {}),
          source: 'hash',
        };
      }
    }
  }

  const search = String(locationLike?.search || '');
  if (search.length > 1) {
    const searchParams = new URLSearchParams(search);
    const rawCase = searchParams.get('case');
    if (rawCase !== null) {
      return {
        code: rawCase.trim().toUpperCase(),
        password: '',
        source: 'query',
      };
    }
  }

  return null;
}

export function parseInviteInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { code: '', password: '' };

  const hashIndex = text.indexOf('#');
  if (hashIndex !== -1) {
    const hashCandidate = text.slice(hashIndex).split(/\s/)[0];
    const parsedFromHash = parseInviteFromLocation({ hash: hashCandidate, search: '' });
    if (parsedFromHash?.code) {
      return {
        code: parsedFromHash.code,
        password: parsedFromHash.password,
        ...(parsedFromHash.token ? { token: parsedFromHash.token } : {}),
        ...(parsedFromHash.e2eeKey ? { e2eeKey: parsedFromHash.e2eeKey } : {}),
      };
    }
  }

  const codeMatch = CASE_CODE_SEARCH.exec(text);
  const pwMatch = /Heslo:\s*([^\r\n]+)/i.exec(text);
  return {
    code: codeMatch ? codeMatch[1].toUpperCase() : '',
    password: pwMatch ? pwMatch[1].trim() : '',
  };
}
