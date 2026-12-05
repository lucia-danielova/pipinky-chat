const CASE_CODE_EXACT = /^MED-[A-F0-9]{6}$/;
const CASE_CODE_SEARCH = /\b(MED-[A-Fa-f0-9]{6})\b/i;

export function buildInviteUrl(origin, pathname, code, password) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  const basePath = `${origin || ''}${pathname || '/'}`;
  const params = new URLSearchParams();
  params.set('invite', normalizedCode);
  if (password) {
    params.set('p', String(password));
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
        return {
          code,
          password: hashParams.get('p') || '',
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
