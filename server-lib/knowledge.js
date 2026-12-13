import fs from 'node:fs';
import path from 'node:path';

const STOPWORDS = new Set([
  'ako',
  'ale',
  'aby',
  'ani',
  'pre',
  'pri',
  'pod',
  'nad',
  'som',
  'sme',
  'ste',
  'tie',
  'ten',
  'toto',
  'tato',
  'ktory',
  'ktora',
  'ktore',
  'vsetko',
  'velmi',
  'lebo',
  'ked',
  'tak',
  'len',
  'iba',
  'este',
  'tiez',
  'potom',
  'medzi',
  'jeho',
  'jej',
  'ich',
  'nas',
  'vas',
  'moj',
  'tvoj',
  'nie',
  'ano',
  'byt',
  'mat',
  'chce',
  'chcem',
  'ktorej',
  'ktorych',
  'ktorym',
  'alebo',
  'preto',
  'takze',
  'kedze',
  'ktori',
  'maju',
  'moze',
  'budu',
  'bolo',
  'bola',
  'boli',
  'bude',
  'ktorymi',
  'moje',
  'tvoje',
  'svoje',
  'pred',
  'bez',
  'cez',
  'kedy',
  'kde',
  'kto',
  'coho',
]);

export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenize(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const words = normalized.split(/\s+/);
  return words.filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

function stemToken(token) {
  return token.length >= 5 ? token.slice(0, 5) : token;
}

export function splitMarkdownIntoChunks(content, sourceFile = 'note.md') {
  const raw = String(content ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];

  const lines = raw.split('\n');
  let docTitle = path.basename(sourceFile, path.extname(sourceFile));
  const bodyLines = [];
  let titleCaptured = false;

  for (const line of lines) {
    const h1 = !titleCaptured && line.match(/^#\s+(.+)$/);
    if (h1) {
      docTitle = h1[1].trim();
      titleCaptured = true;
    } else {
      bodyLines.push(line);
    }
  }

  const sections = [];
  let currentHeading = docTitle;
  let currentLines = [];

  for (const line of bodyLines) {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      const prevBody = currentLines.join('\n').trim();
      if (prevBody) {
        sections.push({ heading: currentHeading, body: prevBody });
      }
      currentHeading = h2[1].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  const tailBody = currentLines.join('\n').trim();
  if (tailBody) {
    sections.push({ heading: currentHeading, body: tailBody });
  }

  return sections.map((sec, index) => {
    const headerLine = sec.heading === docTitle ? `[${docTitle}]` : `[${docTitle} — ${sec.heading}]`;
    const fullText = `${headerLine}\n${sec.body}`.trim();
    const bodyTokens = tokenize(`${docTitle} ${sec.heading} ${sec.body}`);
    const headingTokens = new Set(tokenize(`${docTitle} ${sec.heading}`));
    return {
      id: `${sourceFile}#${index + 1}`,
      source: sourceFile,
      title: docTitle,
      section: sec.heading,
      text: fullText,
      tokens: new Set(bodyTokens),
      stems: new Set(bodyTokens.map(stemToken)),
      headingTokens,
      headingStems: new Set([...headingTokens].map(stemToken)),
    };
  });
}

export function loadKnowledgeBase(dirPath) {
  if (!dirPath) return [];
  try {
    if (!fs.existsSync(dirPath)) return [];
    const entries = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => {
        const lower = name.toLowerCase();
        if (lower === 'readme.md') return false;
        return lower.endsWith('.md') || lower.endsWith('.txt');
      })
      .sort((a, b) => a.localeCompare(b));

    const allChunks = [];
    for (const fileName of entries) {
      const filePath = path.join(dirPath, fileName);
      const content = fs.readFileSync(filePath, 'utf8');
      allChunks.push(...splitMarkdownIntoChunks(content, fileName));
    }
    return allChunks;
  } catch {
    return [];
  }
}

function computeModeBonus(chunk, mode, action) {
  const hay = normalizeText(`${chunk.source} ${chunk.title} ${chunk.section}`);
  if (action === 'private_coach' || mode === 'reframe') {
    if (hay.includes('nenasil') || hay.includes('nvc') || hay.includes('preklad') || hay.includes('ja vyrok')) {
      return 4;
    }
  }
  if (mode === 'needs') {
    if (hay.includes('potreb') || hay.includes('nenasil') || hay.includes('pocuvan')) {
      return 4;
    }
  }
  if (mode === 'agreement' || mode === 'reality_check') {
    if (hay.includes('harvard') || hay.includes('dohod') || hay.includes('vyjednav') || hay.includes('smart')) {
      return 5;
    }
  }
  if (mode === 'facilitate') {
    if (hay.includes('mediac') || hay.includes('fazy') || hay.includes('pocuvan')) {
      return 4;
    }
  }
  return 0;
}

export function selectRelevantKnowledge(
  chunks,
  { queryText = '', mode = 'auto', action = 'mediate', maxChunks = 3, maxChars = 2800 } = {},
) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return { selected: [], formatted: '' };
  }

  const queryTokens = [...new Set(tokenize(queryText))];
  const scored = chunks.map((chunk, index) => {
    let score = 0;
    for (const token of queryTokens) {
      const stem = stemToken(token);
      if (chunk.tokens.has(token)) {
        score += 3;
        if (chunk.headingTokens.has(token)) score += 2;
      } else if (chunk.stems.has(stem)) {
        score += 2;
        if (chunk.headingStems.has(stem)) score += 1;
      }
    }
    const keywordScore = score;
    const bonus = computeModeBonus(chunk, mode, action);
    return {
      chunk,
      index,
      keywordScore,
      totalScore: keywordScore + bonus,
    };
  });

  scored.sort((a, b) => b.totalScore - a.totalScore || a.index - b.index);

  const selected = [];
  const sourceCounts = new Map();
  const limitCount = Math.max(1, Math.floor(Number(maxChunks) || 3));
  const limitChars = Math.max(200, Math.floor(Number(maxChars) || 2800));
  const anyPositive = scored.some((item) => item.totalScore > 0);

  const candidates = anyPositive
    ? scored.filter((item) => item.totalScore > 0)
    : scored.slice(0, Math.min(2, limitCount));

  // First pass: prefer source diversity (at most 1 chunk per source file if enough distinct sources exist).
  for (const item of candidates) {
    if (selected.length >= limitCount) break;
    const count = sourceCounts.get(item.chunk.source) || 0;
    if (count >= 1) continue;
    selected.push(item.chunk);
    sourceCounts.set(item.chunk.source, count + 1);
  }

  // Second pass: allow up to 2 from same source if fewer than limitCount selected.
  if (selected.length < limitCount) {
    for (const item of candidates) {
      if (selected.length >= limitCount) break;
      if (selected.includes(item.chunk)) continue;
      const count = sourceCounts.get(item.chunk.source) || 0;
      if (count >= 2) continue;
      selected.push(item.chunk);
      sourceCounts.set(item.chunk.source, count + 1);
    }
  }

  const header = 'Odborné mediačné a psychologické podklady (aplikuj vecne a ľudsky bez citovania súborov):';
  let output = header;
  const kept = [];

  for (const chunk of selected) {
    const addition = `\n\n${chunk.text}`;
    if (output.length + addition.length <= limitChars) {
      output += addition;
      kept.push(chunk);
    } else if (kept.length === 0) {
      const remaining = Math.max(80, limitChars - output.length - 3);
      output += `\n\n${chunk.text.slice(0, remaining).trimEnd()}…`;
      kept.push(chunk);
      break;
    }
  }

  return {
    selected: kept,
    formatted: kept.length > 0 ? output : '',
  };
}
